import type { RuleList } from '@web-content-scope/core'
import type { DownloadTask } from '../core/downloads'
import type { ChromeAvailability } from '../core/provider/chrome'
import type { ITranslateOptions } from '../core/translator'
import type { WcsSubscriptionEntry } from '../core/wcs/subscription'
import type { TranslationScope, WcsTranslationScopeInfo } from '../core/wcs/translationScope'
import type { LFUCache } from '../utils/LFUCache'
import type { LogEntry } from '../utils/logger'
import type { BilingualStyle, Config, ThemeMode } from './config'
import type { UiLocale } from './i18n'
import { GM_setClipboard } from '$'
import { downloadManager, requiredPackLanguages } from '../core/downloads'
import { LANGUAGE_PACK_CODES } from '../core/languagePacks'
import { ChromeTranslator } from '../core/provider/chrome'
import { OpenAITranslator } from '../core/provider/openai'
import { normalizeLanguageTag } from '../core/translator'
import { isBuiltinSubscriptionEntry, loadWcsRuleLists, loadWcsStore, removeWcsSubscription as removeWcsSubscriptionFromStore, setWcsSubscriptionEnabled as setWcsSubscriptionEnabledInStore, setWcsSubscriptionMeta, upsertWcsSubscription } from '../core/wcs/store'
import { createSubscriptionState, fetchSubscription, isAllowedSubscriptionUrl } from '../core/wcs/subscription'
import { resolveTranslationScope } from '../core/wcs/translationScope'
import { useTranslate } from '../hooks/useTranslate'
import { useWatchUrlChange } from '../hooks/useWatchUrlChange'
import { logger } from '../utils/logger'
import { clamp, parseCacheKey } from '../utils/public'
import { AreaPicker } from './areaPicker'
import { DEFAULT_BILINGUAL_CUSTOM_CSS, DEFAULT_CONFIG, loadConfig, MAX_BILINGUAL_CUSTOM_CSS_LENGTH, saveConfig } from './config'
import { isTopFrame } from './frame'
import { resolveLocale, setLocale, t } from './i18n'

function subscriptionFallbackTitle(sourceUrl: string): string {
  try {
    return new URL(sourceUrl).hostname
  }
  catch {
    return sourceUrl
  }
}

export type SettingsTab = 'translate' | 'general' | 'downloads' | 'cache' | 'logs'
export type TranslateSubTab = 'basic' | 'bilingual' | 'scope' | 'provider'

export type ModelAvailability = ChromeAvailability | 'unknown'
export type PackFilter = 'all' | 'downloaded' | 'not_downloaded'
export type SelectionPhase = 'hidden' | 'button' | 'popover'
export type LogFilter = 'ALL' | 'INFO' | 'WARN' | 'ERROR'

export interface EditState {
  open: boolean
  key: string
  from: string
  to: string
  text: string
  value: string
  freq: number
}

export interface ConfirmState {
  open: boolean
  title: string
  message: string
  confirmText: string
  cancelText: string
  danger: boolean
  tone?: 'danger' | 'warning'
  icon?: 'alert' | 'alertTriangle' | 'trash'
  extraText?: string
  onConfirm?: () => void
  onExtra?: () => void
}

export interface ScopeState {
  resolved: TranslationScope | null
  source: 'wcs' | 'all' | 'area' | null
  wcs?: WcsTranslationScopeInfo
}

export type ScopeDialogState
  = | { open: false }
    | { open: true, sourceUrl?: string }

export interface SelectionState {
  phase: SelectionPhase
  selectedText: string
  translatedText: string
  loading: boolean
  error: string
  posX: number
  posY: number
  cached: boolean
  from: string
  to: string
}

export interface ModelStatus {
  loading: boolean
  provider: 'chrome' | 'openai'
  from: string
  to: string
  availability: ModelAvailability
  detectorAvailability?: ChromeAvailability
  error?: string
}

export interface PackAvailabilityState {
  loading: boolean
  checked: boolean
  byLang: Record<string, ModelAvailability>
  detectorAvailability?: ChromeAvailability
}

export interface WcsRulesState {
  loading: boolean
  error: string
  subscriptions: WcsSubscriptionEntry[]
}

export interface AppState {
  config: Config
  uiLocale: UiLocale
  activeTab: SettingsTab
  translateSubTab: TranslateSubTab
  settingsOpen: boolean
  cacheSearch: string
  cacheSort: 'freq' | 'recent'
  packSearch: string
  packFilter: PackFilter
  logFilter: LogFilter
  edit: EditState
  confirm: ConfirmState
  toast: { visible: boolean, message: string }
  ball: { busy: boolean, translated: boolean, disabled: boolean, downloading: boolean, downloadPercent: number, translationSource: 'wcs' | 'all' | 'area' | null }
  selection: SelectionState
  models: { list: string[], loading: boolean, error: string, custom?: boolean }
  apiKeyVisible: boolean
  cacheVersion: number
  logVersion: number
  cache?: LFUCache<string>
  downloads: DownloadTask[]
  modelStatus: ModelStatus
  packAvailability: PackAvailabilityState
  scope: ScopeState
  wcsRules: WcsRulesState
  scopeDialog: ScopeDialogState
  areaMode: boolean
}

export class AppController {
  readonly state: AppState
  private openaiProvider = new OpenAITranslator()
  private renderer?: Awaited<ReturnType<typeof useTranslate>>
  private areaPicker?: AreaPicker
  private areaUndoStack: Element[] = []
  private areaRedoStack: Element[] = []
  private areaSession = 0
  private modelsRequestId = 0
  private listeners = new Set<() => void>()
  private toastTimer?: ReturnType<typeof setTimeout>
  private selectionTimer?: ReturnType<typeof setTimeout>
  private detectedFrom: string | null = null
  private detectionPromise: Promise<string> | null = null
  private cleanupUrlWatch?: () => void
  private unsubscribeDownloads?: () => void
  private host?: HTMLElement
  private destroyed = false
  private lastDownloadSignature = ''
  private modelStatusRequestId = 0
  private packStatusRequestId = 0
  private wcsRuleLists?: RuleList[]
  private wcsRefreshPromise?: Promise<void>
  private wcsAutoRefreshTimer?: ReturnType<typeof setInterval>
  private wcsAutoRefreshing = false

  constructor(options: { config?: Config, host?: HTMLElement, wcsRuleLists?: RuleList[] } = {}) {
    const config = options.config ?? loadConfig()
    this.host = options.host
    this.wcsRuleLists = options.wcsRuleLists
    const initialDownloads = downloadManager.getTasks()
    const activeDownloads = initialDownloads.filter(task => task.status === 'downloading')
    this.lastDownloadSignature = initialDownloads.map(task => `${task.id}:${task.status}`).join('|')
    const wcsStore = loadWcsStore()
    this.state = {
      config,
      uiLocale: config.uiLocale,
      activeTab: 'translate',
      translateSubTab: 'basic',
      settingsOpen: false,
      cacheSearch: '',
      cacheSort: 'freq',
      packSearch: '',
      packFilter: 'all',
      logFilter: 'ALL',
      edit: { open: false, key: '', from: '', to: '', text: '', value: '', freq: 0 },
      confirm: { open: false, title: '', message: '', confirmText: '', cancelText: '', danger: false, extraText: '', onExtra: undefined },
      toast: { visible: false, message: '' },
      ball: {
        busy: false,
        translated: false,
        disabled: false,
        downloading: activeDownloads.length > 0,
        downloadPercent: activeDownloads.length > 0 ? Math.max(...activeDownloads.map(task => task.percent)) : 0,
        translationSource: null,
      },
      selection: {
        phase: 'hidden',
        selectedText: '',
        translatedText: '',
        loading: false,
        error: '',
        posX: 0,
        posY: 0,
        cached: false,
        from: '',
        to: '',
      },
      models: { list: [], loading: false, error: '' },
      apiKeyVisible: false,
      cacheVersion: 0,
      logVersion: 0,
      downloads: initialDownloads,
      modelStatus: {
        loading: false,
        provider: config.provider,
        from: config.language.from,
        to: config.language.to,
        availability: 'unknown',
      },
      packAvailability: {
        loading: false,
        checked: false,
        byLang: {},
      },
      scope: {
        resolved: null,
        source: null,
      },
      wcsRules: {
        loading: false,
        error: '',
        subscriptions: wcsStore.subscriptions,
      },
      scopeDialog: { open: false },
      areaMode: false,
    }
    setLocale(config.uiLocale)
    this.openaiProvider.updateConfig(config.openai)
    this.bindDocumentEvents()
    this.unsubscribeDownloads = downloadManager.subscribe(() => this.onDownloadsChange())
    void this.initTranslate()
    if (!options.wcsRuleLists) {
      void this.refreshWcsRules()
    }
    this.wcsAutoRefreshTimer = setInterval(() => {
      void this.checkWcsAutoRefresh()
    }, 60_000)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  notify(): void {
    if (this.destroyed) {
      return
    }
    for (const listener of this.listeners) {
      listener()
    }
  }

  private save(): void {
    saveConfig(this.state.config)
  }

  private get translator() {
    return this.renderer?.instance.translator
  }

  private async initTranslate(): Promise<void> {
    const options: Partial<ITranslateOptions> = {
      from: this.state.config.language.from || 'auto',
      to: this.state.config.language.to || normalizeLanguageTag(navigator.languages[0]) || 'en',
    }
    const ctrl = await useTranslate(options)
    if (this.destroyed) {
      return
    }
    this.renderer = ctrl
    this.state.cache = ctrl.instance.translateCache
    ctrl.instance.useHTML = this.state.config.mode === 'html'
    ctrl.instance.batchSize = this.state.config.batchSize
    ctrl.instance.mode = this.state.config.displayMode
    ctrl.instance.bilingualStyle = this.state.config.bilingualStyle
    ctrl.instance.bilingualCustomCss = this.state.config.bilingualCustomCss
    ctrl.instance.onBusyChange = (busy) => {
      const wasBusy = this.state.ball.busy
      this.state.ball.busy = busy
      if (wasBusy && !busy && this.state.ball.translated) {
        this.showToast(t('toast_page_translated'))
      }
      this.notify()
    }

    const translator = ctrl.instance.translator
    translator.registerProvider('openai', this.openaiProvider)
    if (this.state.config.provider === 'openai') {
      translator.setProvider('openai')
    }

    if (!this.state.config.language.to) {
      this.state.config.language = { ...this.state.config.language, to: ctrl.instance.language.to }
    }

    this.updateDisabled()
    this.state.ball.busy = ctrl.isBusy()
    this.cleanupUrlWatch = useWatchUrlChange((newUrl, oldUrl) => {
      if (newUrl === oldUrl) {
        return
      }
      this.detectedFrom = null
      if (this.state.areaMode) {
        this.exitAreaMode(false)
      }
      if (!this.state.ball.translated) {
        return
      }
      void (async () => {
        if (this.state.config.language.from === 'auto') {
          const detected = await this.resolvePageLanguage(false)
          if (!detected || this.destroyed || !this.state.ball.translated) {
            return
          }
        }
        ctrl.instance.clearElements()
        this.startPageTranslation()
        this.state.ball.busy = ctrl.isBusy()
        this.notify()
      })()
    })
    logger.info(`Translation engine initialized, from=${options.from ?? 'auto'}, to=${options.to}`)
    this.notify()
  }

  private updateDisabled(): void {
    const language = this.renderer?.instance.language
    const from = language?.from ?? this.state.config.language.from
    const to = language?.to ?? this.state.config.language.to
    this.state.ball.disabled = !to || (!!from && from !== 'auto' && from === to)
  }

  private getChromeTranslator(): ChromeTranslator | undefined {
    const provider = this.translator?.getProvider('chrome')
    return provider instanceof ChromeTranslator ? provider : undefined
  }

  private detectPageLanguage(allowDownload: boolean): Promise<string> {
    const translator = this.translator
    if (!translator) {
      return Promise.reject(new Error('Translation engine not initialized'))
    }
    if (this.detectedFrom) {
      return Promise.resolve(this.detectedFrom)
    }
    if (!this.detectionPromise) {
      this.detectionPromise = translator.detectPageLanguage({ allowDownload })
        .then((language) => {
          this.detectedFrom = language
          return language
        })
        .finally(() => {
          this.detectionPromise = null
        })
    }
    return this.detectionPromise
  }

  private bindDocumentEvents(): void {
    document.addEventListener('mousedown', this.onDocumentMouseDown)
    document.addEventListener('mouseup', this.onDocumentMouseUp)
    document.addEventListener('keydown', this.onDocumentKeyDown)
    window.addEventListener('scroll', this.onViewportChange, true)
    window.addEventListener('resize', this.onViewportChange)
  }

  destroy(): void {
    this.destroyed = true
    this.areaPicker?.stop()
    this.areaPicker = undefined
    this.unsubscribeDownloads?.()
    document.removeEventListener('mousedown', this.onDocumentMouseDown)
    document.removeEventListener('mouseup', this.onDocumentMouseUp)
    document.removeEventListener('keydown', this.onDocumentKeyDown)
    window.removeEventListener('scroll', this.onViewportChange, true)
    window.removeEventListener('resize', this.onViewportChange)
    clearTimeout(this.toastTimer)
    clearTimeout(this.selectionTimer)
    if (this.wcsAutoRefreshTimer) {
      clearInterval(this.wcsAutoRefreshTimer)
      this.wcsAutoRefreshTimer = undefined
    }
    this.cleanupUrlWatch?.()
    this.listeners.clear()
  }

  private isEventInsideHost(e: Event): boolean {
    return !!this.host && e.composedPath().includes(this.host)
  }

  private onDocumentMouseDown = (e: MouseEvent): void => {
    clearTimeout(this.selectionTimer)
    if (this.state.selection.phase === 'hidden') {
      return
    }
    if (this.isEventInsideHost(e)) {
      return
    }
    this.hideSelection()
  }

  private onDocumentMouseUp = (e: MouseEvent): void => {
    if (this.state.selection.phase !== 'hidden') {
      return
    }
    if (!this.state.config.selectionTranslate) {
      return
    }
    if (this.isEventInsideHost(e)) {
      return
    }
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      return
    }
    const text = sel.toString().trim()
    if (!text || text.length > 2000) {
      return
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      return
    }
    const cursorX = e.clientX
    const cursorY = e.clientY
    clearTimeout(this.selectionTimer)
    this.selectionTimer = setTimeout(() => {
      this.state.selection.selectedText = text
      const vw = document.documentElement.clientWidth || window.innerWidth
      const vh = document.documentElement.clientHeight || window.innerHeight
      const buttonSize = 40
      const margin = 6
      const offset = 8
      this.state.selection.posX = clamp(cursorX + offset, margin, Math.max(margin, vw - buttonSize - margin))
      this.state.selection.posY = clamp(cursorY + offset, margin, Math.max(margin, vh - buttonSize - margin))
      this.state.selection.phase = 'button'
      logger.info(`Selection translate button shown (${text.length} chars)`)
      this.notify()
    }, 500)
  }

  private onDocumentKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') {
      return
    }
    if (this.state.confirm.open) {
      this.closeConfirm()
    }
    else if (this.state.edit.open) {
      this.closeEdit()
    }
    else if (this.state.settingsOpen) {
      this.closeSettings()
    }
    else if (this.state.selection.phase !== 'hidden') {
      this.hideSelection()
    }
  }

  private onViewportChange = (): void => {
    clearTimeout(this.selectionTimer)
    if (this.state.selection.phase !== 'hidden') {
      this.hideSelection()
    }
  }

  private hideSelection(): void {
    clearTimeout(this.selectionTimer)
    this.state.selection.phase = 'hidden'
    this.notify()
  }

  // ---------------------------------------------------------------------------
  // Translation & ball
  // ---------------------------------------------------------------------------
  toggleTranslate(): void {
    void this.handleBallClick()
  }

  private async handleBallClick(): Promise<void> {
    if (this.state.ball.disabled) {
      this.showToast(t('toast_disabled'))
      return
    }
    if (this.state.ball.downloading) {
      this.openSettings('downloads')
      return
    }
    const ctrl = this.renderer
    if (!ctrl) {
      return
    }
    if (ctrl.isTranslating()) {
      ctrl.stop()
      ctrl.instance.clearElements()
      this.state.ball.translated = false
      this.state.ball.busy = false
      this.state.ball.translationSource = null
      this.exitAreaMode(false)
      this.showToast(t('toast_restored'))
      logger.info('Translate stopped (toggle off)')
      this.notify()
      return
    }

    if (this.state.config.provider === 'chrome') {
      const ready = await this.ensureModelForTranslation()
      if (!ready) {
        return
      }
    }
    else if (this.state.config.language.from === 'auto') {
      const detected = await this.resolvePageLanguage(false)
      if (!detected) {
        return
      }
      if (this.state.ball.disabled) {
        this.showToast(t('toast_disabled'))
        return
      }
    }
    if (!this.validateOpenAIConfig()) {
      return
    }
    this.exitAreaMode(false)
    this.startPageTranslation()
  }

  private async resolvePageLanguage(allowDownload: boolean): Promise<string | null> {
    const ctrl = this.renderer
    const translator = this.translator
    if (!ctrl || !translator) {
      return null
    }
    try {
      const detected = await this.detectPageLanguage(allowDownload)
      this.detectedFrom = detected
      const to = this.state.config.language.to
      if (to) {
        ctrl.instance.setLanguage({ from: detected, to })
      }
      this.updateDisabled()
      this.notify()
      return detected
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`Language detection failed: ${msg}`)
      this.showToast(t('toast_download_failed'))
      return null
    }
  }

  private currentWcsRuleLists(): RuleList[] {
    return this.wcsRuleLists ?? loadWcsRuleLists()
  }

  private startPageTranslation(): void {
    const ctrl = this.renderer
    if (!ctrl) {
      return
    }
    this.refreshScopeState(true)
    const resolved = this.state.scope.resolved
    if (!resolved) {
      return
    }
    if (resolved.status === 'partial') {
      this.showToast(t('scope_partial'))
    }
    ctrl.start(resolved)
    this.state.ball.translated = true
    this.state.ball.busy = ctrl.isBusy()
    this.state.ball.translationSource = resolved.source === 'wcs' ? 'wcs' : 'all'
    logger.info(`Translate started (${ctrl.instance.language.from}→${ctrl.instance.language.to})`)
    this.notify()
  }

  refreshScopeState(resolve = true): void {
    if (resolve) {
      const resolved = resolveTranslationScope({
        url: location.href,
        document,
        wcsRuleLists: this.currentWcsRuleLists(),
      })
      this.state.scope.resolved = resolved
      this.state.scope.source = resolved.source
      this.state.scope.wcs = resolved.wcs
    }
    else {
      this.state.scope.resolved = null
      this.state.scope.source = null
      this.state.scope.wcs = undefined
    }
    this.notify()
  }

  toggleAreaMode(): void {
    if (this.state.areaMode) {
      this.exitAreaMode(true)
      return
    }
    this.enterAreaMode()
  }

  enterAreaMode(): void {
    if (!isTopFrame()) {
      this.showToast(t('scope_top_only'))
      return
    }
    if (this.state.ball.translated && this.state.ball.translationSource === 'all') {
      this.showToast(t('area_mode_full_page'))
      return
    }
    if (this.areaPicker?.isActive) {
      return
    }
    this.state.settingsOpen = false
    this.state.edit = { ...this.state.edit, open: false }
    this.state.selection.phase = 'hidden'
    clearTimeout(this.selectionTimer)
    this.state.confirm = { ...this.state.confirm, open: false, onConfirm: undefined, onExtra: undefined }
    this.state.areaMode = true
    this.areaSession++
    this.areaUndoStack = []
    this.areaRedoStack = []
    this.areaPicker = new AreaPicker({
      theme: this.state.config.theme,
      isTranslated: element => this.renderer?.instance.isElementTranslated(element) ?? false,
      canPrev: () => this.areaUndoStack.length > 0,
      canNext: () => this.areaRedoStack.length > 0,
      canClearArea: () => this.renderer?.instance.hasAreaTranslations() ?? false,
      onPick: (element) => {
        void this.translateAreaElement(element)
      },
      onPrev: () => {
        this.undoAreaTranslation()
      },
      onNext: () => {
        void this.redoAreaTranslation()
      },
      onClearArea: () => {
        this.clearAreaTranslations()
      },
      onExit: () => {
        this.areaPicker = undefined
        this.areaUndoStack = []
        this.areaRedoStack = []
        if (this.state.areaMode) {
          this.areaSession++
          this.state.areaMode = false
        }
        this.notify()
      },
    })
    this.areaPicker.start()
    logger.info('Area translation mode started')
    this.notify()
  }

  exitAreaMode(notify = true): void {
    this.areaPicker?.stop()
    this.areaPicker = undefined
    this.areaUndoStack = []
    this.areaRedoStack = []
    if (this.state.areaMode) {
      this.areaSession++
      this.state.areaMode = false
    }
    if (notify) {
      this.notify()
    }
  }

  private async translateAreaElement(element: Element, options: { fromHistory?: boolean } = {}): Promise<boolean> {
    if (this.state.ball.disabled) {
      this.showToast(t('toast_disabled'))
      return false
    }
    const ctrl = this.renderer
    if (!ctrl) {
      return false
    }
    const session = this.areaSession
    if (!this.validateOpenAIConfig()) {
      return false
    }
    if (this.state.config.provider === 'chrome') {
      const ready = await this.ensureModelForTranslation()
      if (!ready) {
        return false
      }
    }
    else if (this.state.config.language.from === 'auto') {
      const detected = await this.resolvePageLanguage(false)
      if (!detected) {
        return false
      }
    }
    if (session !== this.areaSession || !element.isConnected || ctrl.instance.isElementTranslated(element)) {
      return false
    }
    if (ctrl.isTranslating()) {
      if (!ctrl.instance.addAreaElement(element)) {
        return false
      }
    }
    else {
      ctrl.start({
        mode: 'custom',
        includeElements: [element],
        excludeElements: [],
        status: 'ok',
        source: 'area',
      })
    }
    if (session !== this.areaSession) {
      return false
    }
    this.state.ball.translated = true
    this.state.ball.busy = ctrl.isBusy()
    if (this.state.ball.translationSource !== 'wcs') {
      this.state.ball.translationSource = 'area'
    }
    if (options.fromHistory) {
      this.areaUndoStack.push(element)
    }
    else {
      this.areaUndoStack.push(element)
      this.areaRedoStack = []
    }
    this.notify()
    this.areaPicker?.refresh()
    return true
  }

  private undoAreaTranslation(): void {
    const ctrl = this.renderer
    if (!ctrl || this.areaUndoStack.length === 0) {
      return
    }
    const element = this.areaUndoStack.pop()!
    ctrl.instance.removeAreaElementTranslation(element)
    this.areaRedoStack.push(element)
    if (!ctrl.instance.hasAreaTranslations() && this.state.ball.translationSource === 'area') {
      ctrl.stop()
      this.state.ball.translated = false
      this.state.ball.busy = false
      this.state.ball.translationSource = null
    }
    this.notify()
    this.areaPicker?.refresh()
  }

  private async redoAreaTranslation(): Promise<void> {
    if (this.areaRedoStack.length === 0) {
      return
    }
    const session = this.areaSession
    const element = this.areaRedoStack.pop()!
    const ok = await this.translateAreaElement(element, { fromHistory: true })
    if (!ok && session === this.areaSession) {
      if (element.isConnected && !this.renderer?.instance.isElementTranslated(element)) {
        this.areaRedoStack.push(element)
      }
    }
    this.areaPicker?.refresh()
  }

  private clearAreaTranslations(): void {
    const ctrl = this.renderer
    if (!ctrl) {
      return
    }
    ctrl.instance.clearAreaTranslations()
    this.areaUndoStack = []
    this.areaRedoStack = []
    if (this.state.ball.translationSource === 'area') {
      ctrl.stop()
      this.state.ball.translated = false
      this.state.ball.busy = false
      this.state.ball.translationSource = null
    }
    this.notify()
    this.areaPicker?.refresh()
  }

  private async ensureModelForTranslation(): Promise<boolean> {
    const ctrl = this.renderer
    const translator = this.translator
    if (!ctrl || !translator) {
      return false
    }
    const to = this.state.config.language.to
    if (!to) {
      return false
    }
    let from = this.state.config.language.from

    if (from === 'auto') {
      const detectorAvailability = await translator.getDetectorAvailability()
      const needsDetectorDownload = detectorAvailability === 'downloadable' || detectorAvailability === 'downloading'
      const detected = await this.resolvePageLanguage(true)
      if (!detected) {
        return false
      }
      from = detected
      if (needsDetectorDownload) {
        this.showToast(t('toast_language_detected', { lang: from.toUpperCase() }))
        void this.refreshModelStatus()
        this.notify()
        return false
      }
      if (this.state.ball.disabled) {
        this.showToast(t('toast_disabled'))
        return false
      }
    }

    const chrome = this.getChromeTranslator()
    if (!chrome) {
      return true
    }
    const availability = await chrome.availability(from, to)
    if (availability === 'available') {
      return true
    }
    if (availability === 'downloadable' || availability === 'downloading') {
      const requiredPacks = requiredPackLanguages(from, to)
      const packsReady = requiredPacks.length > 0
        && requiredPacks.every(language => this.state.packAvailability.byLang[language] === 'available')
      if (packsReady) {
        try {
          await chrome.prepare(from, to)
          return true
        }
        catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          logger.error(`Preparing translator failed: ${msg}`)
          return false
        }
      }
      void chrome.prepare(from, to).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        logger.error(`Model download failed: ${msg}`)
      })
      this.showToast(t('toast_download_started'))
      void this.refreshModelStatus()
      return false
    }
    this.showToast(t('toast_pair_unsupported'))
    return false
  }

  private onDownloadsChange(): void {
    if (this.destroyed) {
      return
    }
    const previous = this.state.downloads
    const tasks = downloadManager.getTasks()
    const active = tasks.filter(task => task.status === 'downloading')
    this.state.downloads = tasks
    this.state.ball.downloading = active.length > 0
    this.state.ball.downloadPercent = active.length > 0 ? Math.max(...active.map(task => task.percent)) : 0

    const signature = tasks.map(task => `${task.id}:${task.status}`).join('|')
    if (signature !== this.lastDownloadSignature) {
      const previousById = new Map(previous.map(task => [task.id, task]))
      this.lastDownloadSignature = signature
      for (const task of tasks) {
        const old = previousById.get(task.id)
        const wasActive = !old || old.status === 'downloading'
        if (wasActive && task.status === 'done') {
          if (task.type === 'translator') {
            const byLang = { ...this.state.packAvailability.byLang }
            for (const language of requiredPackLanguages(task.from, task.to)) {
              byLang[language] = 'available'
            }
            this.state.packAvailability = { ...this.state.packAvailability, byLang }
            this.showToast(t('toast_model_ready'))
          }
          else {
            this.state.packAvailability = { ...this.state.packAvailability, detectorAvailability: 'available' }
          }
          void this.refreshModelStatus()
        }
        else if (wasActive && task.status === 'error') {
          this.showToast(t('toast_download_failed'))
          void this.refreshModelStatus()
        }
      }
    }
    this.notify()
  }

  async refreshModelStatus(): Promise<void> {
    const translator = this.translator
    if (!translator || this.destroyed) {
      return
    }
    const config = this.state.config
    const fromConfig = config.language.from
    const to = config.language.to
    const provider = config.provider
    const requestId = ++this.modelStatusRequestId
    let effectiveFrom = fromConfig
    let detectorAvailability: ChromeAvailability | undefined

    this.state.modelStatus = {
      loading: true,
      provider,
      from: fromConfig,
      to,
      availability: this.state.modelStatus.availability,
      detectorAvailability: this.state.modelStatus.detectorAvailability,
    }
    this.notify()

    try {
      if (provider === 'chrome' && fromConfig === 'auto') {
        detectorAvailability = await translator.getDetectorAvailability()
        if (detectorAvailability === 'downloadable' || detectorAvailability === 'downloading') {
          effectiveFrom = this.detectedFrom ?? ''
        }
        else {
          effectiveFrom = await this.detectPageLanguage(false)
        }
      }

      let availability: ModelAvailability = 'unknown'
      if (provider === 'openai') {
        availability = 'unsupported'
      }
      else if (effectiveFrom && to) {
        const chrome = this.getChromeTranslator()
        availability = chrome ? await chrome.availability(effectiveFrom, to) : 'unsupported'
      }
      if (requestId !== this.modelStatusRequestId || this.destroyed) {
        return
      }
      this.state.modelStatus = {
        loading: false,
        provider,
        from: effectiveFrom || fromConfig,
        to,
        availability,
        detectorAvailability,
      }
    }
    catch (err) {
      if (requestId !== this.modelStatusRequestId || this.destroyed) {
        return
      }
      this.state.modelStatus = {
        loading: false,
        provider,
        from: effectiveFrom || fromConfig,
        to,
        availability: 'unavailable',
        detectorAvailability,
        error: err instanceof Error ? err.message : String(err),
      }
    }
    this.notify()
  }

  private maybeRefreshModelStatus(): void {
    if (this.state.settingsOpen && this.state.activeTab === 'downloads') {
      void this.refreshModelStatus()
      void this.refreshPackStatus()
    }
  }

  async refreshPackStatus(): Promise<void> {
    const translator = this.translator
    if (!translator || this.destroyed) {
      return
    }
    const chrome = this.getChromeTranslator()
    const requestId = ++this.packStatusRequestId
    this.state.packAvailability = { ...this.state.packAvailability, loading: true }
    this.notify()

    try {
      const results = await Promise.all(LANGUAGE_PACK_CODES.map(async (language) => {
        const availability: ModelAvailability = chrome ? await chrome.availability('en', language) : 'unsupported'
        return [language, availability] as const
      }))
      const detectorAvailability = await translator.getDetectorAvailability()
      if (requestId !== this.packStatusRequestId || this.destroyed) {
        return
      }
      const byLang = { ...this.state.packAvailability.byLang }
      for (const [language, availability] of results) {
        if (availability !== 'downloadable' || byLang[language] !== 'available') {
          byLang[language] = availability
        }
      }
      this.state.packAvailability = {
        loading: false,
        checked: true,
        byLang,
        detectorAvailability,
      }
    }
    catch (err) {
      if (requestId !== this.packStatusRequestId || this.destroyed) {
        return
      }
      logger.error(`Pack status check failed: ${err instanceof Error ? err.message : String(err)}`)
      this.state.packAvailability = { ...this.state.packAvailability, loading: false, checked: true }
    }
    this.notify()
  }

  async downloadLanguagePack(language: string): Promise<void> {
    const chrome = this.getChromeTranslator()
    if (!chrome) {
      return
    }
    try {
      await chrome.prepare('en', language)
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`Language pack download failed (${language}): ${msg}`)
    }
    await this.refreshModelStatus()
    this.maybeRefreshModelStatus()
  }

  async downloadDetector(): Promise<void> {
    const translator = this.translator
    if (!translator) {
      return
    }
    try {
      await translator.prepareLanguageDetector()
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`Language detector download failed: ${msg}`)
    }
    await this.refreshModelStatus()
    this.maybeRefreshModelStatus()
  }

  async downloadCurrentModel(): Promise<void> {
    const translator = this.translator
    if (!translator) {
      return
    }
    const config = this.state.config
    const status = this.state.modelStatus
    try {
      if (config.provider !== 'chrome') {
        return
      }
      const needsDetectorDownload = status.detectorAvailability === 'downloadable' || status.detectorAvailability === 'downloading'
      if (config.language.from === 'auto' && needsDetectorDownload) {
        await translator.prepareLanguageDetector()
        this.detectedFrom = null
        await this.refreshModelStatus()
        if (!this.detectedFrom) {
          this.detectedFrom = await this.detectPageLanguage(false)
        }
        return
      }
      const from = status.from && status.from !== 'auto' ? status.from : (this.detectedFrom ?? '')
      const chrome = this.getChromeTranslator()
      if (from && config.language.to && chrome) {
        await chrome.prepare(from, config.language.to)
      }
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`Download failed: ${msg}`)
      this.showToast(t('toast_download_failed'))
    }
    await this.refreshModelStatus()
  }

  async retryDownload(task: DownloadTask): Promise<void> {
    const operator = task.type === 'detector' ? 'Language detector' : 'Language pack'
    try {
      if (task.type === 'detector') {
        await this.translator?.prepareLanguageDetector()
        this.detectedFrom = null
      }
      else if (task.from && task.to) {
        await this.getChromeTranslator()?.prepare(task.from, task.to)
      }
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`${operator} retry failed: ${msg}`)
      this.showToast(t('toast_download_failed'))
    }
    await this.refreshModelStatus()
    this.maybeRefreshModelStatus()
  }

  setBallDock(side: 'left' | 'right', topPct: number): void {
    const pct = clamp(Math.round(topPct), 8, 92)
    this.state.config.side = side
    this.state.config.position = { x: '', y: `${pct}%` }
    this.save()
    this.notify()
  }

  // ---------------------------------------------------------------------------
  // Theme / locale
  // ---------------------------------------------------------------------------
  setTheme(theme: ThemeMode): void {
    this.state.config.theme = theme
    this.save()
    this.notify()
  }

  cycleTheme(): void {
    const order: ThemeMode[] = ['auto', 'light', 'dark']
    const next = order[(order.indexOf(this.state.config.theme) + 1) % order.length]
    this.setTheme(next)
    const key = next === 'auto' ? 'theme_toast_auto' : next === 'light' ? 'theme_toast_light' : 'theme_toast_dark'
    this.showToast(t(key))
  }

  setLocale(locale: UiLocale): void {
    this.state.uiLocale = locale
    this.state.config.uiLocale = locale
    saveConfig(this.state.config)
    setLocale(locale)
    this.notify()
  }

  get resolvedLocale() {
    return resolveLocale(this.state.uiLocale)
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------
  openSettings(tab?: SettingsTab): void {
    if (tab) {
      this.state.activeTab = tab
    }
    this.state.settingsOpen = true
    this.state.cacheVersion++
    this.state.logVersion++
    this.refreshScopeState(true)
    if (this.state.activeTab === 'downloads') {
      void this.refreshModelStatus()
      void this.refreshPackStatus()
    }
  }

  closeSettings(): void {
    this.state.settingsOpen = false
    this.notify()
  }

  setTab(tab: SettingsTab): void {
    this.state.activeTab = tab
    if (tab === 'cache') {
      this.state.cacheVersion++
    }
    if (tab === 'logs') {
      this.state.logVersion++
    }
    this.notify()
    if (tab === 'downloads') {
      void this.refreshModelStatus()
      void this.refreshPackStatus()
    }
  }

  setTranslateSubTab(tab: TranslateSubTab): void {
    this.state.translateSubTab = tab
    this.notify()
  }

  async refreshWcsRules(): Promise<void> {
    if (this.wcsRefreshPromise) {
      return this.wcsRefreshPromise
    }
    this.wcsRefreshPromise = this.doRefreshWcsRules().finally(() => {
      this.wcsRefreshPromise = undefined
    })
    return this.wcsRefreshPromise
  }

  private async doRefreshWcsRules(): Promise<void> {
    this.state.wcsRules = { ...this.state.wcsRules, loading: true, error: '' }
    this.notify()
    const errors: string[] = []
    const errorsByUrl = new Map<string, string>()

    for (const subscription of [...this.state.wcsRules.subscriptions]) {
      if (subscription.enabled === false) {
        continue
      }
      const result = await fetchSubscription(subscription.sourceUrl)
      if (result.ok && result.ruleList && result.sha256) {
        const state = createSubscriptionState(
          subscription.sourceUrl,
          result.ruleList,
          result.sha256,
          subscription.enabled,
          subscription.updateInterval,
          subscription.name,
          subscription.builtin,
        )
        upsertWcsSubscription(state)
        this.state.wcsRules = {
          ...this.state.wcsRules,
          subscriptions: this.state.wcsRules.subscriptions.map(item =>
            item.sourceUrl === state.sourceUrl ? state : item,
          ),
        }
      }
      else {
        const code = result.diagnostics.map(item => item.code).join(', ') || 'fetch failed'
        errorsByUrl.set(subscription.sourceUrl, code)
        errors.push(`${subscription.sourceUrl}: ${code}`)
      }
    }

    this.state.wcsRules = {
      ...this.state.wcsRules,
      loading: false,
      error: errors.join('; '),
      subscriptions: this.state.wcsRules.subscriptions.map((item) => {
        const error = errorsByUrl.get(item.sourceUrl)
        if (error) {
          return { ...item, error }
        }
        if (item.error) {
          const { error: _removed, ...rest } = item
          return rest
        }
        return item
      }),
    }
    this.notify()
  }

  async checkWcsAutoRefresh(now = Date.now()): Promise<void> {
    if (this.wcsRefreshPromise || this.wcsAutoRefreshing) {
      return
    }
    const due = this.state.wcsRules.subscriptions.filter((subscription) => {
      if (subscription.enabled === false) {
        return false
      }
      const interval = subscription.updateInterval ?? 0
      if (interval <= 0) {
        return false
      }
      return !subscription.updatedAt || now - subscription.updatedAt >= interval * 60_000
    })
    if (due.length === 0) {
      return
    }
    this.wcsAutoRefreshing = true
    try {
      for (const subscription of due) {
        await this.refreshWcsSubscription(subscription.sourceUrl)
      }
    }
    finally {
      this.wcsAutoRefreshing = false
    }
  }

  setWcsSubscriptionEnabled(sourceUrl: string, enabled: boolean): void {
    setWcsSubscriptionEnabledInStore(sourceUrl, enabled)
    const subscriptions = this.state.wcsRules.subscriptions.map(item =>
      item.sourceUrl === sourceUrl ? { ...item, enabled } : item,
    )
    this.state.wcsRules = { ...this.state.wcsRules, subscriptions }
    this.notify()
    if (enabled && !subscriptions.find(item => item.sourceUrl === sourceUrl)?.ruleList) {
      void this.refreshWcsSubscription(sourceUrl)
    }
  }

  setWcsSubscriptionUpdateInterval(sourceUrl: string, minutes: number): void {
    const interval = Number.isFinite(minutes) && minutes > 0 ? Math.floor(minutes) : 0
    setWcsSubscriptionMeta(sourceUrl, { updateInterval: interval })
    const subscriptions = this.state.wcsRules.subscriptions.map((item) => {
      if (item.sourceUrl !== sourceUrl) {
        return item
      }
      const { updateInterval: _removed, ...rest } = item
      return interval > 0 ? { ...rest, updateInterval: interval } : rest
    })
    this.state.wcsRules = { ...this.state.wcsRules, subscriptions }
    this.notify()
    if (interval > 0) {
      void this.checkWcsAutoRefresh()
    }
  }

  async addWcsSubscription(url: string, updateInterval = 0, name = ''): Promise<boolean> {
    const sourceUrl = url.trim()
    const interval = Number.isFinite(updateInterval) && updateInterval > 0 ? Math.floor(updateInterval) : 0
    if (!isAllowedSubscriptionUrl(sourceUrl)) {
      this.state.wcsRules = { ...this.state.wcsRules, error: 'wcs_error_invalid_url' }
      this.notify()
      return false
    }
    if (this.state.wcsRules.subscriptions.some(item => item.sourceUrl === sourceUrl)) {
      this.state.wcsRules = { ...this.state.wcsRules, error: 'wcs_error_duplicate_url' }
      this.notify()
      return false
    }
    const result = await fetchSubscription(sourceUrl)
    if (!result.ok || !result.ruleList || !result.sha256) {
      this.state.wcsRules = {
        ...this.state.wcsRules,
        error: result.diagnostics.map(item => item.code).join(', ') || 'fetch failed',
      }
      this.notify()
      return false
    }
    const state = createSubscriptionState(sourceUrl, result.ruleList, result.sha256, true, interval, name)
    upsertWcsSubscription(state)
    this.state.wcsRules = {
      ...this.state.wcsRules,
      subscriptions: [...this.state.wcsRules.subscriptions, state],
      error: '',
    }
    this.notify()
    return true
  }

  async saveWcsSubscription(oldUrl: string | null, url: string, updateInterval: number, name = ''): Promise<boolean> {
    const sourceUrl = url.trim()
    const interval = Number.isFinite(updateInterval) && updateInterval > 0 ? Math.floor(updateInterval) : 0
    const trimmedName = name.trim()

    if (!oldUrl) {
      return this.addWcsSubscription(sourceUrl, interval, trimmedName)
    }
    const existing = this.state.wcsRules.subscriptions.find(item => item.sourceUrl === oldUrl)
    const oldFallback = existing ? subscriptionFallbackTitle(existing.sourceUrl) : undefined
    const normalizeName = (title?: string, oldTitle?: string, fallback?: string): string => {
      if (!trimmedName) {
        return ''
      }
      if ((title && trimmedName === title)
        || (oldTitle && trimmedName === oldTitle)
        || (fallback && trimmedName === fallback)) {
        return ''
      }
      return trimmedName
    }
    if (sourceUrl === oldUrl) {
      const customName = normalizeName(existing?.ruleList?.meta.title, existing?.ruleList?.meta.title, oldFallback)
      setWcsSubscriptionMeta(oldUrl, { updateInterval: interval, name: customName })
      const subscriptions = this.state.wcsRules.subscriptions.map((item) => {
        if (item.sourceUrl !== oldUrl) {
          return item
        }
        const { updateInterval: _removedInterval, name: _removedName, ...rest } = item
        return {
          ...rest,
          ...(interval > 0 ? { updateInterval: interval } : {}),
          ...(customName ? { name: customName } : {}),
        }
      })
      this.state.wcsRules = { ...this.state.wcsRules, subscriptions, error: '' }
      this.notify()
      if (interval > 0) {
        void this.checkWcsAutoRefresh()
      }
      return true
    }
    if (!isAllowedSubscriptionUrl(sourceUrl)) {
      this.state.wcsRules = { ...this.state.wcsRules, error: 'wcs_error_invalid_url' }
      this.notify()
      return false
    }
    if (this.state.wcsRules.subscriptions.some(item => item.sourceUrl === sourceUrl)) {
      this.state.wcsRules = { ...this.state.wcsRules, error: 'wcs_error_duplicate_url' }
      this.notify()
      return false
    }
    const result = await fetchSubscription(sourceUrl)
    if (!result.ok || !result.ruleList || !result.sha256) {
      this.state.wcsRules = {
        ...this.state.wcsRules,
        error: result.diagnostics.map(item => item.code).join(', ') || 'fetch failed',
      }
      this.notify()
      return false
    }
    const builtin = existing ? isBuiltinSubscriptionEntry(existing) : false
    const customName = normalizeName(result.ruleList.meta.title, existing?.ruleList?.meta.title, oldFallback)
    const state = createSubscriptionState(
      sourceUrl,
      result.ruleList,
      result.sha256,
      existing?.enabled !== false,
      interval,
      customName,
      builtin,
    )
    upsertWcsSubscription(state)
    removeWcsSubscriptionFromStore(oldUrl, true)
    const subscriptions = this.state.wcsRules.subscriptions.map(item =>
      item.sourceUrl === oldUrl ? state : item,
    )
    this.state.wcsRules = { ...this.state.wcsRules, subscriptions, error: '' }
    this.notify()
    return true
  }

  removeWcsSubscription(sourceUrl: string): void {
    const existing = this.state.wcsRules.subscriptions.find(item => item.sourceUrl === sourceUrl)
    if (existing && isBuiltinSubscriptionEntry(existing)) {
      return
    }
    removeWcsSubscriptionFromStore(sourceUrl)
    const subscriptions = this.state.wcsRules.subscriptions.filter(item => item.sourceUrl !== sourceUrl)
    this.state.wcsRules = { ...this.state.wcsRules, subscriptions }
    if (this.state.scopeDialog.open && this.state.scopeDialog.sourceUrl === sourceUrl) {
      this.state.scopeDialog = { open: false }
    }
    this.notify()
  }

  async refreshWcsSubscription(sourceUrl: string): Promise<void> {
    this.state.wcsRules = { ...this.state.wcsRules, loading: true, error: '' }
    this.notify()
    const existing = this.state.wcsRules.subscriptions.find(item => item.sourceUrl === sourceUrl)
    const result = await fetchSubscription(sourceUrl)
    if (result.ok && result.ruleList && result.sha256) {
      const state = createSubscriptionState(
        sourceUrl,
        result.ruleList,
        result.sha256,
        existing?.enabled !== false,
        existing?.updateInterval,
        existing?.name,
        existing?.builtin,
      )
      upsertWcsSubscription(state)
      this.state.wcsRules = {
        ...this.state.wcsRules,
        subscriptions: this.state.wcsRules.subscriptions.map(item =>
          item.sourceUrl === sourceUrl ? state : item,
        ),
      }
    }
    else {
      const code = result.diagnostics.map(item => item.code).join(', ') || 'fetch failed'
      this.state.wcsRules = {
        ...this.state.wcsRules,
        error: code,
        subscriptions: this.state.wcsRules.subscriptions.map(item =>
          item.sourceUrl === sourceUrl ? { ...item, error: code } : item,
        ),
      }
    }
    this.state.wcsRules = { ...this.state.wcsRules, loading: false }
    this.notify()
  }

  openSubscriptionDialog(sourceUrl?: string): void {
    this.state.wcsRules = { ...this.state.wcsRules, error: '' }
    this.state.scopeDialog = { open: true, ...(sourceUrl ? { sourceUrl } : {}) }
    this.notify()
  }

  closeScopeDialog(): void {
    this.state.scopeDialog = { open: false }
    this.notify()
  }

  async setLanguage(target: 'from' | 'to', value: string): Promise<void> {
    this.state.config.language = { ...this.state.config.language, [target]: value }
    if (target === 'from') {
      this.detectedFrom = value === 'auto' ? null : value
    }
    this.save()
    logger.info(`Language changed: ${target}=${value}`)
    const ctrl = this.renderer
    if (!ctrl) {
      this.updateDisabled()
      this.notify()
      return
    }
    const fromConfig = this.state.config.language.from
    const to = target === 'to' ? value : this.state.config.language.to
    const from = fromConfig === 'auto' ? (this.detectedFrom ?? 'auto') : fromConfig
    if (target === 'to' && fromConfig === 'auto' && !this.detectedFrom) {
      this.detectedFrom = null
    }
    ctrl.instance.setLanguage({ from, to })
    this.updateDisabled()
    this.notify()
    this.maybeRefreshModelStatus()
  }

  setMode(mode: 'text' | 'html'): void {
    this.state.config.mode = mode
    if (this.renderer) {
      this.renderer.instance.useHTML = mode === 'html'
    }
    this.save()
    this.notify()
  }

  setDisplayMode(mode: 'bilingual' | 'replace'): void {
    this.state.config.displayMode = mode
    if (this.renderer) {
      this.renderer.instance.mode = mode
    }
    this.save()
    this.notify()
  }

  setBilingualStyle(style: BilingualStyle): void {
    if (style === 'custom' && !this.state.config.bilingualCustomCss.trim()) {
      this.state.config.bilingualCustomCss = DEFAULT_BILINGUAL_CUSTOM_CSS
    }
    this.state.config.bilingualStyle = style
    this.renderer?.instance.setBilingualStyle(style, this.state.config.bilingualCustomCss)
    this.save()
    this.notify()
  }

  setBilingualCustomCss(css: string): void {
    const value = css.slice(0, MAX_BILINGUAL_CUSTOM_CSS_LENGTH)
    this.state.config.bilingualCustomCss = value
    this.renderer?.instance.setBilingualStyle(this.state.config.bilingualStyle, value)
    this.save()
    this.notify()
  }

  setBatchSize(value: number): void {
    const size = clamp(Math.round(value || 1), 1, 50)
    this.state.config.batchSize = size
    if (this.renderer) {
      this.renderer.instance.batchSize = size
    }
    this.save()
    this.notify()
  }

  setSelectionTranslate(value: boolean): void {
    this.state.config.selectionTranslate = value
    if (!value) {
      this.hideSelection()
    }
    this.save()
    this.notify()
  }

  setProvider(value: 'chrome' | 'openai'): void {
    this.state.config.provider = value
    this.translator?.setProvider(value)
    this.save()
    this.notify()
    this.maybeRefreshModelStatus()
  }

  setModelSelection(value: string): void {
    if (value === '__custom__') {
      this.state.models.custom = true
      this.state.config.openai.model = ''
      this.openaiProvider.updateConfig(this.state.config.openai)
      this.save()
      this.notify()
      return
    }
    this.state.models.custom = false
    this.setOpenAIField('model', value)
  }

  setOpenAIField(field: 'apiKey' | 'baseUrl' | 'model' | 'prompt' | 'temperature' | 'maxTokens', value: string): void {
    const openai = this.state.config.openai
    if (field === 'temperature' || field === 'maxTokens') {
      const num = Number(value)
      if (Number.isFinite(num)) {
        openai[field] = num
      }
    }
    else {
      openai[field] = value
    }
    this.openaiProvider.updateConfig(openai)
    this.save()
    this.notify()
  }

  toggleApiKeyVisible(): void {
    this.state.apiKeyVisible = !this.state.apiKeyVisible
    this.notify()
  }

  private hasOpenAIConfig(): boolean {
    return this.state.config.openai.baseUrl.trim().length > 0 && this.state.config.openai.model.trim().length > 0
  }

  private validateOpenAIConfig(): boolean {
    if (this.state.config.provider !== 'openai') {
      return true
    }
    if (!this.state.config.openai.baseUrl.trim()) {
      this.showToast(t('provider_base_url_required'))
      return false
    }
    if (!this.state.config.openai.model.trim()) {
      this.showToast(t('provider_model_required'))
      return false
    }
    return true
  }

  async fetchModels(): Promise<void> {
    if (this.state.models.loading) {
      return
    }
    const requestedBaseUrl = this.state.config.openai.baseUrl.trim()
    if (!requestedBaseUrl) {
      this.state.models.error = t('provider_base_url_required')
      this.notify()
      return
    }
    const requestId = ++this.modelsRequestId
    this.state.models.loading = true
    this.state.models.error = ''
    this.notify()
    try {
      const list = await this.openaiProvider.fetchModels()
      if (requestId !== this.modelsRequestId || this.state.config.openai.baseUrl.trim() !== requestedBaseUrl) {
        return
      }
      this.state.models.list = list
    }
    catch (err) {
      if (requestId !== this.modelsRequestId || this.state.config.openai.baseUrl.trim() !== requestedBaseUrl) {
        return
      }
      this.state.models.error = err instanceof Error ? err.message : 'Unknown error'
    }
    finally {
      if (requestId === this.modelsRequestId) {
        this.state.models.loading = false
        this.notify()
      }
    }
  }

  resetToDefault(): void {
    this.showConfirm({
      title: t('reset_title'),
      message: t('reset_message'),
      confirmText: t('reset_confirm'),
      cancelText: t('cancel'),
      danger: true,
      onConfirm: () => {
        const defaults = structuredClone(DEFAULT_CONFIG)
        defaults.language.to = defaults.language.to || normalizeLanguageTag(navigator.languages[0]) || 'en'
        this.state.config = defaults
        this.state.models.custom = false
        saveConfig(defaults)
        this.openaiProvider.updateConfig(defaults.openai)
        this.detectedFrom = null
        const ctrl = this.renderer
        if (ctrl) {
          ctrl.instance.useHTML = defaults.mode === 'html'
          ctrl.instance.batchSize = defaults.batchSize
          ctrl.instance.mode = defaults.displayMode
          ctrl.instance.setBilingualStyle(defaults.bilingualStyle, defaults.bilingualCustomCss)
          ctrl.instance.translator.setProvider('chrome')
          if (ctrl.isTranslating()) {
            ctrl.stop()
            ctrl.instance.clearElements()
          }
          ctrl.instance.setLanguage({ from: defaults.language.from, to: defaults.language.to })
        }
        this.state.ball.translated = false
        this.state.ball.busy = false
        this.state.translateSubTab = 'basic'
        this.state.models = { list: [], loading: false, error: '' }
        this.state.apiKeyVisible = false
        this.state.uiLocale = defaults.uiLocale
        this.state.packSearch = ''
        this.state.packFilter = 'all'
        this.state.modelStatus = {
          loading: false,
          provider: defaults.provider,
          from: defaults.language.from,
          to: defaults.language.to,
          availability: 'unknown',
        }
        setLocale(defaults.uiLocale)
        this.state.settingsOpen = false
        this.updateDisabled()
        this.showToast(t('reset_done'))
        logger.info('Settings reset to default')
        this.notify()
      },
    })
  }

  // ---------------------------------------------------------------------------
  // Confirm / edit / toast
  // ---------------------------------------------------------------------------
  showConfirm(options: Omit<ConfirmState, 'open'>): void {
    this.state.confirm = { ...options, open: true }
    this.notify()
  }

  closeConfirm(): void {
    this.state.confirm = { ...this.state.confirm, open: false, onConfirm: undefined, onExtra: undefined }
    this.notify()
  }

  confirmOk(): void {
    const callback = this.state.confirm.onConfirm
    this.state.confirm = { ...this.state.confirm, open: false, onConfirm: undefined, onExtra: undefined }
    this.notify()
    callback?.()
  }

  confirmExtra(): void {
    const callback = this.state.confirm.onExtra
    this.state.confirm = { ...this.state.confirm, open: false, onConfirm: undefined, onExtra: undefined }
    this.notify()
    callback?.()
  }

  showToast(message: string): void {
    this.state.toast = { visible: true, message }
    clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => {
      this.state.toast.visible = false
      this.notify()
    }, 2400)
    this.notify()
  }

  openEdit(key: string): void {
    const cache = this.state.cache
    if (!cache) {
      return
    }
    const item = cache.info().items.find(entry => entry.key === key)
    const parsed = parseCacheKey(key)
    if (!item || !parsed) {
      return
    }
    this.state.edit = {
      open: true,
      key,
      from: parsed.from,
      to: parsed.to,
      text: parsed.text,
      value: item.value,
      freq: item.freq,
    }
    this.notify()
  }

  closeEdit(): void {
    this.state.edit = { ...this.state.edit, open: false }
    this.notify()
  }

  saveEdit(value: string): void {
    const cache = this.state.cache
    const edit = this.state.edit
    if (!cache || !edit.open) {
      return
    }
    const nextValue = value.trim() || edit.value
    cache.set(edit.key, nextValue, edit.freq)
    this.state.edit = { ...edit, open: false }
    this.state.cacheVersion++
    this.showToast(t('cache_updated'))
    this.notify()
  }

  deleteCacheEntry(key: string): void {
    const cache = this.state.cache
    if (!cache) {
      return
    }
    cache.remove(key)
    this.state.cacheVersion++
    this.showToast(t('cache_removed'))
    this.notify()
  }

  clearCache(): void {
    const cache = this.state.cache
    if (!cache || cache.info().totalItems === 0) {
      return
    }
    this.showConfirm({
      title: t('confirm_clear_title'),
      message: t('confirm_clear_message'),
      confirmText: t('clear_all'),
      cancelText: t('cancel'),
      danger: true,
      onConfirm: () => {
        cache.clear()
        this.state.cacheVersion++
        this.showToast(t('cache_cleared'))
        this.notify()
      },
    })
  }

  clearLogs(): void {
    logger.clear()
    this.state.logVersion++
    this.showToast(t('logs_cleared'))
    this.notify()
  }

  refreshLogs(): void {
    this.state.logVersion++
    this.notify()
  }

  // ---------------------------------------------------------------------------
  // Selection translate
  // ---------------------------------------------------------------------------
  openSelectionPopover(anchor: { left: number, bottom: number }): void {
    const vw = document.documentElement.clientWidth || window.innerWidth
    const vh = document.documentElement.clientHeight || window.innerHeight
    this.state.selection.posX = clamp(anchor.left, 12, Math.max(12, vw - 356))
    this.state.selection.posY = clamp(anchor.bottom + 8, 64, Math.max(64, vh - 220))
    this.state.selection.phase = 'popover'
    this.state.selection.loading = true
    this.state.selection.error = ''
    this.state.selection.translatedText = ''
    this.state.selection.cached = false
    this.notify()
    void this.performSelectionTranslate()
  }

  retrySelection(): void {
    this.state.selection.loading = true
    this.state.selection.error = ''
    this.notify()
    void this.performSelectionTranslate()
  }

  private async performSelectionTranslate(): Promise<void> {
    const selection = this.state.selection
    const language = this.state.config.language
    if (!language?.to) {
      selection.loading = false
      selection.error = t('selection_error')
      this.notify()
      return
    }
    if (this.state.config.provider === 'openai' && !this.hasOpenAIConfig()) {
      selection.loading = false
      selection.error = t('provider_config_required')
      this.notify()
      return
    }
    try {
      let from = language.from
      if (from === 'auto') {
        from = this.detectedFrom ?? await this.detectPageLanguage(this.state.config.provider === 'chrome')
      }
      selection.from = from ?? ''
      selection.to = language.to
      if (from && from === language.to) {
        selection.translatedText = selection.selectedText
        selection.loading = false
        this.notify()
        return
      }

      logger.info(`Selection translate started (${from}→${language.to})`)
      const translator = this.translator!
      let openaiProvider = translator.getProvider('openai') as OpenAITranslator | undefined
      if (!openaiProvider) {
        openaiProvider = new OpenAITranslator()
        translator.registerProvider('openai', openaiProvider)
      }
      openaiProvider.updateConfig(this.state.config.openai)
      translator.setProvider(this.state.config.provider)

      const cache = this.state.cache
      const cacheKey = `${from}->${language.to}:${selection.selectedText}`
      const cached = cache?.get(cacheKey)
      if (cached) {
        selection.translatedText = cached
        selection.cached = true
        selection.loading = false
        logger.info(`Selection translate cache hit (${from}→${language.to})`)
        this.notify()
        return
      }

      const result = await translator.translate({
        from,
        to: language.to,
        text: selection.selectedText,
      })
      cache?.set(cacheKey, result)
      this.state.cacheVersion++
      selection.translatedText = result
      selection.cached = false
      selection.loading = false
      logger.info(`Selection translate completed (${from}→${language.to})`)
      this.notify()
    }
    catch (e: any) {
      const msg = typeof e === 'string' ? e : e?.message ?? ''
      selection.loading = false
      selection.error = msg || t('selection_error')
      logger.error(`Selection translate failed: ${msg}`)
      this.notify()
    }
  }

  copySelection(): void {
    const text = this.state.selection.translatedText
    if (!text) {
      return
    }
    try {
      GM_setClipboard(text, 'text')
    }
    catch {
      void navigator.clipboard?.writeText(text).catch(() => {})
    }
    this.showToast(t('toast_copied'))
  }

  closeSelection(): void {
    this.state.selection.phase = 'hidden'
    this.notify()
  }

  // ---------------------------------------------------------------------------
  // Read helpers for the view
  // ---------------------------------------------------------------------------
  getLogs(): readonly LogEntry[] {
    return logger.getAll()
  }
}
