import type { ElementLocator } from '../core/scope/selector'
import { buildElementLabel, buildLocator, normalizeIncludeElement } from '../core/scope/selector'
import { t } from './i18n'
import { icon } from './icons'
import inspectorStyles from './inspector.css?inline'

export interface InspectorPick {
  element: Element
  role: 'include' | 'exclude'
  locator: ElementLocator
  label: string
}

export interface ScopeInspectorOptions {
  theme?: 'auto' | 'light' | 'dark'
  initialPicks?: InspectorPick[]
  invalidCount?: number
  onConfirm: (picks: InspectorPick[]) => void
  onCancel: () => void
}

interface PendingEntry {
  id: string
  rawElement: Element
  role: 'include' | 'exclude'
  pick: InspectorPick
}

const UI_HOST_TAG = 'chrome-translate-ui'

export class ScopeInspector {
  private options: ScopeInspectorOptions
  private theme: 'auto' | 'light' | 'dark'
  private _active = false
  private host: HTMLElement | null = null
  private shadow: ShadowRoot | null = null
  private toolbarEl: HTMLElement | null = null
  private highlight: HTMLElement | null = null
  private highlightTag: HTMLElement | null = null
  private selectedLayer: HTMLElement | null = null
  private notice: HTMLElement | null = null
  private noticeText: HTMLElement | null = null
  private countPill: HTMLElement | null = null
  private confirmBtn: HTMLButtonElement | null = null
  private pending: PendingEntry[] = []
  private invalidCount = 0
  private nextId = 1
  private hovered: Element | null = null
  private pointer: { x: number, y: number } | null = null
  private frameId: number | null = null
  private hintTimer: ReturnType<typeof setTimeout> | null = null

  constructor(options: ScopeInspectorOptions) {
    this.options = options
    this.theme = options.theme ?? 'auto'
  }

  get active(): boolean {
    return this._active
  }

  start(): void {
    if (this._active) {
      return
    }
    this._active = true
    const host = document.createElement('chrome-translate-inspector')
    host.dataset.theme = this.theme
    const shadow = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = inspectorStyles
    shadow.appendChild(style)

    const selectedLayer = document.createElement('div')
    selectedLayer.className = 'cti-selected-layer'

    const highlight = document.createElement('div')
    highlight.className = 'cti-highlight'
    const highlightTag = document.createElement('span')
    highlightTag.className = 'cti-highlight-tag'
    highlight.appendChild(highlightTag)

    const toolbar = document.createElement('div')
    toolbar.className = 'cti-toolbar'
    const toolbarTop = document.createElement('div')
    toolbarTop.className = 'cti-toolbar-top'
    const titleWrap = document.createElement('div')
    titleWrap.className = 'cti-title-wrap'
    const title = document.createElement('span')
    title.className = 'cti-title'
    title.textContent = t('scope_inspector_title')
    const hint = document.createElement('span')
    hint.className = 'cti-hint'
    hint.textContent = t('scope_inspector_hint')
    const countPill = document.createElement('span')
    countPill.className = 'cti-count-pill'
    countPill.textContent = '0'
    titleWrap.append(icon('scopePick'), title, hint, countPill)
    const actions = document.createElement('div')
    actions.className = 'cti-actions'
    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'cti-btn cti-btn-ghost cti-btn-sm cti-cancel'
    cancelBtn.textContent = t('scope_inspector_cancel')
    const confirmBtn = document.createElement('button')
    confirmBtn.type = 'button'
    confirmBtn.className = 'cti-btn cti-btn-primary cti-btn-sm cti-confirm'
    confirmBtn.textContent = t('scope_inspector_confirm')
    confirmBtn.disabled = true
    actions.append(cancelBtn, confirmBtn)
    toolbarTop.append(titleWrap, actions)

    const noticeText = document.createElement('span')
    const notice = document.createElement('div')
    notice.className = 'cti-notice cti-hidden'
    notice.append(icon('alertTriangle'), noticeText)
    toolbar.append(toolbarTop, notice)

    shadow.append(selectedLayer, highlight, toolbar)
    document.documentElement.appendChild(host)

    this.host = host
    this.shadow = shadow
    this.toolbarEl = toolbar
    this.highlight = highlight
    this.highlightTag = highlightTag
    this.selectedLayer = selectedLayer
    this.notice = notice
    this.noticeText = noticeText
    this.countPill = countPill
    this.confirmBtn = confirmBtn
    this.invalidCount = this.options.invalidCount ?? 0
    this.pending = (this.options.initialPicks ?? []).map(pick => ({
      id: `pick-${this.nextId++}`,
      rawElement: pick.element,
      role: pick.role,
      pick,
    }))
    this.renderPersistentNotice()
    this.render()

    cancelBtn.addEventListener('click', () => this.cancel())
    confirmBtn.addEventListener('click', () => this.confirm())
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'contextmenu']) {
      shadow.addEventListener(type, this.stopShadowEvent)
    }

    window.addEventListener('pointermove', this.onPointerMove, true)
    window.addEventListener('pointerdown', this.onPointerDown, true)
    window.addEventListener('mousedown', this.onInterceptEvent, true)
    window.addEventListener('mouseup', this.onInterceptEvent, true)
    window.addEventListener('click', this.onInterceptEvent, true)
    window.addEventListener('contextmenu', this.onInterceptEvent, true)
    window.addEventListener('keydown', this.onKeyDown, true)
    window.addEventListener('scroll', this.onScroll, true)
    window.addEventListener('resize', this.onScroll, true)
    window.addEventListener('wheel', this.onWheel, { capture: true, passive: false })
  }

  stop(): void {
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId)
      this.frameId = null
    }
    if (this.hintTimer) {
      clearTimeout(this.hintTimer)
      this.hintTimer = null
    }
    window.removeEventListener('pointermove', this.onPointerMove, true)
    window.removeEventListener('pointerdown', this.onPointerDown, true)
    window.removeEventListener('mousedown', this.onInterceptEvent, true)
    window.removeEventListener('mouseup', this.onInterceptEvent, true)
    window.removeEventListener('click', this.onInterceptEvent, true)
    window.removeEventListener('contextmenu', this.onInterceptEvent, true)
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.removeEventListener('scroll', this.onScroll, true)
    window.removeEventListener('resize', this.onScroll, true)
    window.removeEventListener('wheel', this.onWheel, true)
    if (this.shadow) {
      for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'contextmenu']) {
        this.shadow.removeEventListener(type, this.stopShadowEvent)
      }
    }
    this.host?.remove()
    this.host = null
    this.shadow = null
    this.toolbarEl = null
    this.highlight = null
    this.highlightTag = null
    this.selectedLayer = null
    this.notice = null
    this.noticeText = null
    this.countPill = null
    this.confirmBtn = null
    this.pending = []
    this.invalidCount = 0
    this.hovered = null
    this.pointer = null
    this._active = false
  }

  private stopShadowEvent = (event: Event): void => {
    event.stopPropagation()
  }

  private isUiControlEvent(event: Event): boolean {
    if (!this.toolbarEl || !this.selectedLayer) {
      return false
    }
    const path = event.composedPath()
    return path.includes(this.toolbarEl) || path.includes(this.selectedLayer)
  }

  private isOwnElement(el: Element): boolean {
    if (!this.host) {
      return false
    }
    if (el === this.host || this.host.contains(el)) {
      return true
    }
    const tag = el.tagName.toLowerCase()
    return tag === 'chrome-translate-inspector' || tag === UI_HOST_TAG || !!el.closest(UI_HOST_TAG)
  }

  private resolveTargetAt(x: number, y: number): Element | null {
    const elements = document.elementsFromPoint(x, y)
    for (const el of elements) {
      if (this.isOwnElement(el)) {
        continue
      }
      if (el === document.documentElement) {
        continue
      }
      if (el.closest('[data-translation-generated]')) {
        continue
      }
      return el
    }
    return null
  }

  private scheduleFrame(): void {
    if (this.frameId !== null) {
      return
    }
    this.frameId = requestAnimationFrame(() => {
      this.frameId = null
      this.updateHoverFromPointer()
    })
  }

  private isSelectedElement(el: Element): boolean {
    return this.pending.some(entry => entry.pick.element === el || entry.rawElement === el)
  }

  private updateHoverFromPointer(): void {
    if (!this.pointer) {
      return
    }
    const target = this.resolveTargetAt(this.pointer.x, this.pointer.y)
    this.setHovered(target && !this.isSelectedElement(target) ? target : null)
    this.renderSelectedBoxes()
  }

  private setHovered(el: Element | null): void {
    this.hovered = el
    if (!el || !this.highlight) {
      if (this.highlight) {
        this.highlight.style.display = 'none'
      }
      return
    }
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      this.highlight.style.display = 'none'
      return
    }
    this.highlight.style.display = 'block'
    this.highlight.style.left = `${rect.left}px`
    this.highlight.style.top = `${rect.top}px`
    this.highlight.style.width = `${rect.width}px`
    this.highlight.style.height = `${rect.height}px`
    if (this.highlightTag) {
      this.highlightTag.textContent = `${t('scope_inspector_hover_tag')} · ${el.tagName.toLowerCase()}`
    }
  }

  private renderSelectedBoxes(): void {
    const layer = this.selectedLayer
    if (!layer) {
      return
    }
    layer.replaceChildren()
    for (const entry of this.pending) {
      const element = entry.pick.element
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) {
        continue
      }
      const box = document.createElement('div')
      box.className = 'cti-selected-box'
      box.dataset.role = entry.role
      box.dataset.entryId = entry.id
      box.style.left = `${rect.left}px`
      box.style.top = `${rect.top}px`
      box.style.width = `${rect.width}px`
      box.style.height = `${rect.height}px`

      const actions = document.createElement('div')
      actions.className = 'cti-box-actions'
      const roleGroup = document.createElement('div')
      roleGroup.className = 'cti-box-seg'
      roleGroup.setAttribute('role', 'radiogroup')
      roleGroup.setAttribute('aria-label', t('scope_inspector_title'))
      const includeBtn = document.createElement('button')
      includeBtn.type = 'button'
      includeBtn.className = `cti-seg-btn cti-box-include${entry.role === 'include' ? ' is-active' : ''}`
      includeBtn.setAttribute('role', 'radio')
      includeBtn.setAttribute('aria-checked', String(entry.role === 'include'))
      includeBtn.textContent = t('scope_inspector_include')
      includeBtn.addEventListener('click', (event) => {
        event.stopPropagation()
        this.setEntryRole(entry, 'include')
      })
      const excludeBtn = document.createElement('button')
      excludeBtn.type = 'button'
      excludeBtn.className = `cti-seg-btn cti-box-exclude${entry.role === 'exclude' ? ' is-active' : ''}`
      excludeBtn.setAttribute('role', 'radio')
      excludeBtn.setAttribute('aria-checked', String(entry.role === 'exclude'))
      excludeBtn.textContent = t('scope_inspector_exclude')
      excludeBtn.addEventListener('click', (event) => {
        event.stopPropagation()
        this.setEntryRole(entry, 'exclude')
      })
      roleGroup.append(includeBtn, excludeBtn)
      const removeBtn = document.createElement('button')
      removeBtn.type = 'button'
      removeBtn.className = 'cti-remove cti-box-remove'
      removeBtn.title = t('scope_inspector_remove')
      removeBtn.setAttribute('aria-label', t('scope_inspector_remove'))
      removeBtn.appendChild(icon('close'))
      removeBtn.addEventListener('click', (event) => {
        event.stopPropagation()
        this.removeEntry(entry.id)
      })
      actions.append(roleGroup, removeBtn)
      box.appendChild(actions)
      layer.appendChild(box)
    }
  }

  private render(): void {
    const size = this.pending.length
    if (this.countPill) {
      this.countPill.textContent = String(size)
    }
    if (this.confirmBtn) {
      this.confirmBtn.disabled = size === 0 && this.invalidCount === 0
      this.confirmBtn.textContent = size > 0
        ? `${t('scope_inspector_confirm')} (${size})`
        : t('scope_inspector_confirm')
    }
    this.renderSelectedBoxes()
  }

  private renderPersistentNotice(): void {
    if (this.invalidCount > 0) {
      if (this.noticeText) {
        this.noticeText.textContent = t('scope_inspector_invalid_saved', { n: this.invalidCount })
      }
      this.notice?.classList.remove('cti-hidden')
      return
    }
    this.notice?.classList.add('cti-hidden')
  }

  private showTransientHint(text: string): void {
    if (this.noticeText) {
      this.noticeText.textContent = text
    }
    this.notice?.classList.remove('cti-hidden')
    if (this.hintTimer) {
      clearTimeout(this.hintTimer)
    }
    this.hintTimer = setTimeout(() => {
      this.hintTimer = null
      this.renderPersistentNotice()
    }, 2500)
  }

  private makePick(raw: Element, role: 'include' | 'exclude'): InspectorPick | null {
    const element = role === 'include' ? normalizeIncludeElement(raw) : raw
    const locator = buildLocator(element, document)
    if (!locator) {
      return null
    }
    return {
      element,
      role,
      locator,
      label: buildElementLabel(element),
    }
  }

  private addElement(raw: Element): void {
    if (raw.tagName.toLowerCase() === 'iframe') {
      this.showTransientHint(t('scope_inspector_iframe'))
      return
    }
    const existing = this.pending.find(entry => entry.rawElement === raw || entry.pick.element === raw)
    if (existing) {
      return
    }
    const pick = this.makePick(raw, 'include')
    if (!pick) {
      this.showTransientHint(t('scope_inspector_unlocatable'))
      return
    }
    if (raw.shadowRoot) {
      this.showTransientHint(t('scope_inspector_shadow'))
    }
    this.pending.push({
      id: `pick-${this.nextId++}`,
      rawElement: raw,
      role: 'include',
      pick,
    })
    this.render()
  }

  private setEntryRole(entry: PendingEntry, role: 'include' | 'exclude'): void {
    if (entry.role === role) {
      return
    }
    const nextPick = this.makePick(entry.rawElement, role)
    if (!nextPick) {
      this.showTransientHint(t('scope_inspector_unlocatable'))
      return
    }
    entry.role = role
    entry.pick = nextPick
    this.render()
  }

  private removeEntry(id: string): void {
    this.pending = this.pending.filter(entry => entry.id !== id)
    this.render()
  }

  private confirm(): void {
    if (this.pending.length === 0 && this.invalidCount === 0) {
      return
    }
    const picks = this.pending.map(entry => entry.pick)
    this.stop()
    this.options.onConfirm(picks)
  }

  private cancel(): void {
    this.stop()
    this.options.onCancel()
  }

  private onPointerMove = (event: PointerEvent): void => {
    if (this.isUiControlEvent(event)) {
      this.pointer = null
      this.setHovered(null)
      return
    }
    this.pointer = { x: event.clientX, y: event.clientY }
    this.scheduleFrame()
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.isUiControlEvent(event)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    if (event.button !== 0) {
      return
    }
    const target = this.resolveTargetAt(event.clientX, event.clientY)
    if (!target) {
      return
    }
    this.setHovered(target)
    this.addElement(target)
  }

  private onInterceptEvent = (event: Event): void => {
    if (this.isUiControlEvent(event)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      this.cancel()
      return
    }
    if (event.key === 'Enter' && !this.isUiControlEvent(event) && this.pending.length > 0) {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      this.confirm()
    }
  }

  private onScroll = (): void => {
    if (this.hovered) {
      this.setHovered(this.hovered)
    }
    this.renderSelectedBoxes()
    if (this.pointer) {
      this.scheduleFrame()
    }
  }

  private onWheel = (event: WheelEvent): void => {
    if (this.isUiControlEvent(event)) {
      return
    }
    event.preventDefault()
    window.scrollBy(event.deltaX, event.deltaY)
    if (this.pointer) {
      this.scheduleFrame()
    }
  }
}
