import type { DownloadTask } from '../core/downloads'
import type { ChromeAvailability } from '../core/provider/chrome'
import type { ResolvedScope, ScopeEntry, ScopeRule } from '../core/scope/rule'
import type { ElementLocator } from '../core/scope/selector'
import type { ITranslateOptions } from '../core/translator'
import type { LFUCache } from '../utils/LFUCache'
import type { LogEntry } from '../utils/logger'
import type { BilingualStyle, Config, ThemeMode } from './config'
import type { UiLocale } from './i18n'
import type { InspectorPick } from './inspector'
import { GM_setClipboard } from '$'
import { downloadManager, requiredPackLanguages } from '../core/downloads'
import { LANGUAGE_PACK_CODES } from '../core/languagePacks'
import { ChromeTranslator } from '../core/provider/chrome'
import { OpenAITranslator } from '../core/provider/openai'
import { createEmptyScopeRule, createScopeEntry, isScopeRuleEmpty, normalizeScopeRule, removeScopeEntry, resolveScope } from '../core/scope/rule'
import { deleteScopeRule, getCurrentScopeKey, loadScopeRule, loadScopeRuleStore, saveScopeRule } from '../core/scope/store'
import { normalizeLanguageTag } from '../core/translator'
import { useTranslate } from '../hooks/useTranslate'
import { useWatchUrlChange } from '../hooks/useWatchUrlChange'
import { logger } from '../utils/logger'
import { clamp, parseCacheKey } from '../utils/public'
import { DEFAULT_BILINGUAL_CUSTOM_CSS, DEFAULT_CONFIG, loadConfig, MAX_BILINGUAL_CUSTOM_CSS_LENGTH, saveConfig } from './config'
import { isTopFrame } from './frame'
import { resolveLocale, setLocale, t } from './i18n'
import { ScopeInspector } from './inspector'

export type SettingsTab = 'translate' | 'general' | 'downloads' | 'cache' | 'logs'
export type TranslateSubTab = 'basic' | 'bilingual' | 'scope' | 'provider'

function loadSavedScopeRules(): ScopeRule[] {
  return Object.values(loadScopeRuleStore().rules)
    .filter(rule => !isScopeRuleEmpty(rule))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}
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
  key: string
  rule: ScopeRule
  resolved: ResolvedScope | null
  allRules: ScopeRule[]
  wasTranslatedBeforeInspector: boolean
}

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
  ball: { busy: boolean, translated: boolean, disabled: boolean, downloading: boolean, downloadPercent: number }
  selection: SelectionState
  models: { list: string[], loading: boolean, error: string }
  apiKeyVisible: boolean
  cacheVersion: number
  logVersion: number
  cache?: LFUCache<string>
  downloads: DownloadTask[]
  modelStatus: ModelStatus
  packAvailability: PackAvailabilityState
  scope: ScopeState
}

export class AppController {
  readonly state: AppState
  private openaiProvider = new OpenAITranslator()
  private renderer?: Awaited<ReturnType<typeof useTranslate>>
  private scopeInspector?: ScopeInspector
  private scopePreservedEntries: Array<{ role: 'include' | 'exclude', entry: ScopeEntry }> = []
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

  constructor(options: { config?: Config, host?: HTMLElement } = {}) {
    const config = options.config ?? loadConfig()
    this.host = options.host
    const initialDownloads = downloadManager.getTasks()
    const activeDownloads = initialDownloads.filter(task => task.status === 'downloading')
    this.lastDownloadSignature = initialDownloads.map(task => `${task.id}:${task.status}`).join('|')
    const scopeKey = getCurrentScopeKey()
    const scopeRule = loadScopeRule(scopeKey)
    const allScopeRules = loadSavedScopeRules()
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
        key: scopeKey,
        rule: scopeRule,
        resolved: null,
        allRules: allScopeRules,
        wasTranslatedBeforeInspector: false,
      },
    }
    setLocale(config.uiLocale)
    this.openaiProvider.updateConfig(config.openai)
    this.bindDocumentEvents()
    this.unsubscribeDownloads = downloadManager.subscribe(() => this.onDownloadsChange())
    void this.initTranslate()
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
    this.scopePreservedEntries = []
    this.scopeInspector?.stop()
    this.scopeInspector = undefined
    this.unsubscribeDownloads?.()
    document.removeEventListener('mousedown', this.onDocumentMouseDown)
    document.removeEventListener('mouseup', this.onDocumentMouseUp)
    document.removeEventListener('keydown', this.onDocumentKeyDown)
    window.removeEventListener('scroll', this.onViewportChange, true)
    window.removeEventListener('resize', this.onViewportChange)
    clearTimeout(this.toastTimer)
    clearTimeout(this.selectionTimer)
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

  private startPageTranslation(): void {
    const ctrl = this.renderer
    if (!ctrl) {
      return
    }
    const resolved = resolveScope(normalizeScopeRule(this.state.scope.rule, document), document)
    this.state.scope.resolved = resolved
    if (resolved.status === 'lost') {
      this.handleLostScope()
      return
    }
    if (resolved.status === 'absent') {
      this.state.ball.translated = false
      this.state.ball.busy = false
      logger.info('No saved translation scope matches the current page path')
      this.notify()
      return
    }
    if (resolved.status === 'partial') {
      this.showToast(t('scope_partial'))
    }
    ctrl.start(resolved)
    this.state.ball.translated = true
    this.state.ball.busy = ctrl.isBusy()
    logger.info(`Translate started (${ctrl.instance.language.from}→${ctrl.instance.language.to})`)
    this.notify()
  }

  private handleLostScope(): void {
    const ctrl = this.renderer
    if (ctrl?.isTranslating()) {
      ctrl.stop()
      ctrl.instance.clearElements()
    }
    this.state.ball.translated = false
    this.state.ball.busy = false
    this.showConfirm({
      title: t('scope_lost_title'),
      message: t('scope_lost_message'),
      confirmText: t('scope_lost_reselect'),
      extraText: t('scope_lost_global'),
      cancelText: t('cancel'),
      danger: false,
      tone: 'warning',
      icon: 'alertTriangle',
      onConfirm: () => {
        this.enterScopeInspector()
      },
      onExtra: () => {
        const next = normalizeScopeRule({
          ...this.state.scope.rule,
          key: this.state.scope.key || getCurrentScopeKey(),
          mode: 'all',
          include: [],
        }, document)
        this.applyScopeRule(next, false)
        this.startPageTranslation()
      },
    })
  }

  private restartTranslationIfActive(): void {
    const ctrl = this.renderer
    if (!ctrl || !this.state.ball.translated) {
      return
    }
    ctrl.stop()
    ctrl.instance.clearElements()
    this.state.ball.busy = false
    this.startPageTranslation()
  }

  refreshScopeRule(resolve = true): void {
    const key = getCurrentScopeKey()
    const rule = loadScopeRule(key)
    this.state.scope.key = key
    this.state.scope.rule = rule
    this.state.scope.resolved = resolve ? resolveScope(normalizeScopeRule(rule, document), document) : null
    this.state.scope.allRules = loadSavedScopeRules()
    this.notify()
  }

  applyScopeRule(rule: ScopeRule, restart = false): boolean {
    const key = this.state.scope.key || getCurrentScopeKey()
    const normalized = normalizeScopeRule({ ...rule, key }, document)
    try {
      const saved = saveScopeRule(normalized)
      this.state.scope.rule = saved
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`Failed to save scope rule: ${msg}`)
      this.showToast(t('scope_save_failed'))
      return false
    }
    this.state.scope.resolved = resolveScope(this.state.scope.rule, document)
    this.state.scope.allRules = loadSavedScopeRules()
    this.notify()
    if (restart) {
      this.restartTranslationIfActive()
    }
    return true
  }

  deleteScopeRuleForHost(key: string): void {
    try {
      deleteScopeRule(key)
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`Failed to delete scope rule: ${msg}`)
      this.showToast(t('scope_save_failed'))
      return
    }
    this.state.scope.allRules = loadSavedScopeRules()
    const currentKey = this.state.scope.key || getCurrentScopeKey()
    if (key === currentKey) {
      const empty = createEmptyScopeRule(currentKey)
      this.state.scope.rule = empty
      this.state.scope.resolved = resolveScope(empty, document)
      this.notify()
      this.restartTranslationIfActive()
      return
    }
    this.notify()
  }

  removeScopeRuleEntry(role: 'include' | 'exclude', id: string): void {
    const key = this.state.scope.key || getCurrentScopeKey()
    const next = removeScopeEntry(this.state.scope.rule, role, id, document)
    this.applyScopeRule({ ...next, key }, this.state.ball.translated)
  }

  requestResetScopeRule(): void {
    this.showConfirm({
      title: t('scope_confirm_reset_title'),
      message: t('scope_confirm_reset_message'),
      confirmText: t('scope_confirm_reset_ok'),
      cancelText: t('cancel'),
      danger: true,
      tone: 'danger',
      icon: 'trash',
      onConfirm: () => {
        this.resetScopeRule()
      },
    })
  }

  resetScopeRule(): void {
    const key = this.state.scope.key || getCurrentScopeKey()
    try {
      deleteScopeRule(key)
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`Failed to reset scope rule: ${msg}`)
      this.showToast(t('scope_save_failed'))
      return
    }
    const empty = createEmptyScopeRule(key)
    this.state.scope.rule = empty
    this.state.scope.resolved = resolveScope(empty, document)
    this.state.scope.allRules = loadSavedScopeRules()
    this.notify()
    this.restartTranslationIfActive()
  }

  confirmInspectorSelection(picks: Array<{ locator: ElementLocator, label?: string, role: 'include' | 'exclude' }>): void {
    const key = this.state.scope.key || getCurrentScopeKey()
    const current = normalizeScopeRule({ ...this.state.scope.rule, key }, document)
    const includeEntries = picks.filter(pick => pick.role === 'include').map(pick => createScopeEntry(pick.locator, pick.label))
    const excludeEntries = picks.filter(pick => pick.role === 'exclude').map(pick => createScopeEntry(pick.locator, pick.label))
    const preservedInclude = this.scopePreservedEntries.filter(item => item.role === 'include').map(item => item.entry)
    const preservedExclude = this.scopePreservedEntries.filter(item => item.role === 'exclude').map(item => item.entry)
    this.scopePreservedEntries = []
    const include = [...includeEntries, ...preservedInclude]
    const exclude = [...excludeEntries, ...preservedExclude]
    const rule = normalizeScopeRule({
      ...current,
      key,
      mode: include.length > 0 ? 'custom' : 'all',
      include,
      exclude,
      updatedAt: Date.now(),
    }, document)
    const wasTranslated = this.state.scope.wasTranslatedBeforeInspector
    this.state.scope.wasTranslatedBeforeInspector = false
    if (!this.applyScopeRule(rule, false)) {
      if (wasTranslated) {
        this.startPageTranslation()
      }
      return
    }
    this.showToast(t('scope_saved'))
    if (wasTranslated) {
      this.startPageTranslation()
    }
  }

  cancelScopeInspector(): void {
    this.scopePreservedEntries = []
    if (this.state.scope.wasTranslatedBeforeInspector) {
      this.state.scope.wasTranslatedBeforeInspector = false
      this.startPageTranslation()
    }
    this.notify()
  }

  enterScopeInspector(): void {
    if (!isTopFrame()) {
      this.showToast(t('scope_top_only'))
      return
    }
    if (this.scopeInspector?.active) {
      return
    }
    this.state.scope.wasTranslatedBeforeInspector = this.state.ball.translated
    const ctrl = this.renderer
    if (this.state.ball.translated && ctrl) {
      ctrl.stop()
      ctrl.instance.clearElements()
    }
    this.state.ball.translated = false
    this.state.ball.busy = false
    this.state.settingsOpen = false
    this.state.edit = { ...this.state.edit, open: false }
    this.state.selection.phase = 'hidden'
    clearTimeout(this.selectionTimer)
    this.state.confirm = { ...this.state.confirm, open: false, onConfirm: undefined, onExtra: undefined }
    this.scopeInspector?.stop()
    const resolved = resolveScope(normalizeScopeRule(this.state.scope.rule, document), document)
    this.state.scope.resolved = resolved
    const initialPicks: InspectorPick[] = []
    const preserved: Array<{ role: 'include' | 'exclude', entry: ScopeEntry }> = []
    let invalidCount = 0
    for (const role of ['include', 'exclude'] as const) {
      for (const item of resolved.entries[role]) {
        if (item.status === 'ok' && item.element) {
          initialPicks.push({
            element: item.element,
            role,
            locator: item.entry.locator,
            label: item.entry.label ?? item.entry.locator.selector,
          })
        }
        else if (item.status === 'absent') {
          preserved.push({ role, entry: item.entry })
        }
        else {
          invalidCount++
        }
      }
    }
    this.scopePreservedEntries = preserved
    this.scopeInspector = new ScopeInspector({
      theme: this.state.config.theme,
      initialPicks,
      invalidCount,
      onConfirm: (picks: InspectorPick[]) => {
        this.handleInspectorConfirm(picks)
      },
      onCancel: () => {
        this.handleInspectorCancel()
      },
    })
    this.scopeInspector.start()
    logger.info('Scope inspector started')
    this.notify()
  }

  private handleInspectorConfirm(picks: InspectorPick[]): void {
    this.scopeInspector = undefined
    this.confirmInspectorSelection(picks)
  }

  private handleInspectorCancel(): void {
    this.scopeInspector = undefined
    this.cancelScopeInspector()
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
    const key = getCurrentScopeKey()
    const rule = loadScopeRule(key)
    this.state.scope.key = key
    this.state.scope.rule = rule
    this.state.scope.resolved = resolveScope(normalizeScopeRule(rule, document), document)
    this.state.scope.allRules = loadSavedScopeRules()
    this.notify()
    if (this.state.activeTab === 'downloads') {
      void this.refreshModelStatus()
      void this.refreshPackStatus()
    }
    if (this.state.config.provider === 'openai' && this.state.models.list.length === 0) {
      void this.fetchModels()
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
    if (value === 'openai') {
      void this.fetchModels()
    }
    this.notify()
    this.maybeRefreshModelStatus()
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

  async fetchModels(): Promise<void> {
    if (this.state.models.loading) {
      return
    }
    this.state.models.loading = true
    this.state.models.error = ''
    this.notify()
    try {
      const list = await this.openaiProvider.fetchModels()
      this.state.models.list = list
      if (list.length > 0 && !list.includes(this.state.config.openai.model)) {
        this.setOpenAIField('model', list[0])
      }
    }
    catch (err) {
      this.state.models.error = err instanceof Error ? err.message : 'Unknown error'
    }
    finally {
      this.state.models.loading = false
      this.notify()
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
