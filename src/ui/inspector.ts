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
  private floatingBarEl: HTMLElement | null = null
  private barCrumbs: HTMLElement | null = null
  private barIncludeBtn: HTMLButtonElement | null = null
  private barExcludeBtn: HTMLButtonElement | null = null
  private highlight: HTMLElement | null = null
  private highlightTag: HTMLElement | null = null
  private selectedLayer: HTMLElement | null = null
  private notice: HTMLElement | null = null
  private noticeText: HTMLElement | null = null
  private countPill: HTMLElement | null = null
  private confirmBtn: HTMLButtonElement | null = null
  private pending: PendingEntry[] = []
  private activeId: string | null = null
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

    const floatingBar = document.createElement('div')
    floatingBar.className = 'cti-floating-bar cti-hidden'
    const barCrumbs = document.createElement('div')
    barCrumbs.className = 'cti-breadcrumb'
    const barActions = document.createElement('div')
    barActions.className = 'cti-bar-actions'
    const includeBtn = document.createElement('button')
    includeBtn.type = 'button'
    includeBtn.className = 'cti-role-toggle is-include cti-bar-include'
    includeBtn.textContent = t('scope_inspector_include')
    const excludeBtn = document.createElement('button')
    excludeBtn.type = 'button'
    excludeBtn.className = 'cti-role-toggle cti-bar-exclude'
    excludeBtn.textContent = t('scope_inspector_exclude')
    const removeBtn = document.createElement('button')
    removeBtn.type = 'button'
    removeBtn.className = 'cti-remove cti-bar-remove'
    removeBtn.title = t('scope_inspector_remove')
    removeBtn.setAttribute('aria-label', t('scope_inspector_remove'))
    removeBtn.appendChild(icon('close'))
    barActions.append(includeBtn, excludeBtn, removeBtn)
    floatingBar.append(barCrumbs, barActions)

    shadow.append(selectedLayer, highlight, toolbar, floatingBar)
    document.documentElement.appendChild(host)

    this.host = host
    this.shadow = shadow
    this.toolbarEl = toolbar
    this.floatingBarEl = floatingBar
    this.barCrumbs = barCrumbs
    this.barIncludeBtn = includeBtn
    this.barExcludeBtn = excludeBtn
    this.highlight = highlight
    this.highlightTag = highlightTag
    this.selectedLayer = selectedLayer
    this.notice = notice
    this.noticeText = noticeText
    this.countPill = countPill
    this.confirmBtn = confirmBtn
    this.render()

    cancelBtn.addEventListener('click', () => this.cancel())
    confirmBtn.addEventListener('click', () => this.confirm())
    includeBtn.addEventListener('click', () => this.setActiveRole('include'))
    excludeBtn.addEventListener('click', () => this.setActiveRole('exclude'))
    removeBtn.addEventListener('click', () => this.removeActive())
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
    this.floatingBarEl = null
    this.barCrumbs = null
    this.barIncludeBtn = null
    this.barExcludeBtn = null
    this.highlight = null
    this.highlightTag = null
    this.selectedLayer = null
    this.notice = null
    this.noticeText = null
    this.countPill = null
    this.confirmBtn = null
    this.pending = []
    this.activeId = null
    this.hovered = null
    this.pointer = null
    this._active = false
  }

  private stopShadowEvent = (event: Event): void => {
    event.stopPropagation()
  }

  private isUiControlEvent(event: Event): boolean {
    if (!this.toolbarEl || !this.floatingBarEl || !this.selectedLayer) {
      return false
    }
    const path = event.composedPath()
    return path.includes(this.toolbarEl) || path.includes(this.floatingBarEl) || path.includes(this.selectedLayer)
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

  private updateHoverFromPointer(): void {
    if (!this.pointer) {
      return
    }
    const target = this.resolveTargetAt(this.pointer.x, this.pointer.y)
    this.setHovered(target)
    this.renderSelectedBoxes()
    this.renderFloatingBar()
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
      if (entry.id === this.activeId) {
        box.classList.add('is-active')
      }
      box.style.left = `${rect.left}px`
      box.style.top = `${rect.top}px`
      box.style.width = `${rect.width}px`
      box.style.height = `${rect.height}px`
      const tag = document.createElement('button')
      tag.type = 'button'
      tag.className = 'cti-selected-tag'
      const roleLabel = t(entry.role === 'include' ? 'scope_inspector_include' : 'scope_inspector_exclude')
      tag.textContent = `${roleLabel} · ${element.tagName.toLowerCase()}`
      tag.addEventListener('click', () => {
        this.activate(entry.id)
      })
      box.appendChild(tag)
      layer.appendChild(box)
    }
  }

  private getActive(): PendingEntry | null {
    if (!this.activeId) {
      return null
    }
    return this.pending.find(entry => entry.id === this.activeId) ?? null
  }

  private activate(id: string): void {
    if (!this.pending.some(entry => entry.id === id)) {
      return
    }
    this.activeId = id
    this.render()
  }

  private renderFloatingBar(): void {
    const bar = this.floatingBarEl
    if (!bar) {
      return
    }
    const active = this.getActive()
    if (!active) {
      bar.classList.add('cti-hidden')
      return
    }
    const element = active.pick.element
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      bar.classList.add('cti-hidden')
      return
    }
    this.renderBreadcrumb(element)
    if (this.barIncludeBtn) {
      this.barIncludeBtn.className = `cti-role-toggle cti-bar-include${active.role === 'include' ? ' is-include is-active' : ''}`
      this.barIncludeBtn.setAttribute('aria-pressed', String(active.role === 'include'))
    }
    if (this.barExcludeBtn) {
      this.barExcludeBtn.className = `cti-role-toggle cti-bar-exclude${active.role === 'exclude' ? ' is-exclude is-active' : ''}`
      this.barExcludeBtn.setAttribute('aria-pressed', String(active.role === 'exclude'))
    }
    bar.classList.remove('cti-hidden')
    bar.style.visibility = 'hidden'
    bar.style.left = '0px'
    bar.style.top = '0px'
    const barRect = bar.getBoundingClientRect()
    const width = barRect.width || 320
    const height = barRect.height || 40
    const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12))
    let top = rect.top - height - 10
    if (top < 12) {
      top = Math.min(window.innerHeight - height - 12, rect.bottom + 10)
    }
    bar.style.left = `${left}px`
    bar.style.top = `${Math.max(12, top)}px`
    bar.style.visibility = 'visible'
  }

  private renderBreadcrumb(el: Element): void {
    const container = this.barCrumbs
    if (!container) {
      return
    }
    container.replaceChildren()
    const chain: Element[] = []
    let current: Element | null = el
    while (current && current !== document.documentElement) {
      chain.unshift(current)
      current = current.parentElement
    }
    const visible = chain.slice(-6)
    visible.forEach((node, index) => {
      if (index > 0) {
        const sep = document.createElement('span')
        sep.className = 'cti-crumb-sep'
        sep.textContent = '›'
        container.appendChild(sep)
      }
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `cti-crumb${node === el ? ' is-active' : ''}`
      button.textContent = buildElementLabel(node)
      button.addEventListener('click', () => {
        this.replaceActiveWith(node)
      })
      container.appendChild(button)
    })
  }

  private render(): void {
    const size = this.pending.length
    if (this.countPill) {
      this.countPill.textContent = String(size)
    }
    if (this.confirmBtn) {
      this.confirmBtn.disabled = size === 0
      this.confirmBtn.textContent = size > 0
        ? `${t('scope_inspector_confirm')} (${size})`
        : t('scope_inspector_confirm')
    }
    this.renderSelectedBoxes()
    this.renderFloatingBar()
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
      this.notice?.classList.add('cti-hidden')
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
      this.activate(existing.id)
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
    const entry: PendingEntry = {
      id: `pick-${this.nextId++}`,
      rawElement: raw,
      role: 'include',
      pick,
    }
    this.pending.push(entry)
    this.activeId = entry.id
    this.render()
  }

  private replaceActiveWith(raw: Element): void {
    const active = this.getActive()
    if (!active) {
      return
    }
    const nextPick = this.makePick(raw, active.role)
    if (!nextPick) {
      this.showTransientHint(t('scope_inspector_unlocatable'))
      return
    }
    const duplicate = this.pending.find(entry => entry.id !== active.id && entry.pick.element === nextPick.element)
    if (duplicate) {
      this.pending = this.pending.filter(entry => entry.id !== active.id)
      this.activeId = duplicate.id
      this.render()
      return
    }
    active.rawElement = raw
    active.pick = nextPick
    this.render()
  }

  private setActiveRole(role: 'include' | 'exclude'): void {
    const active = this.getActive()
    if (!active || active.role === role) {
      return
    }
    const nextPick = this.makePick(active.rawElement, role)
    if (!nextPick) {
      this.showTransientHint(t('scope_inspector_unlocatable'))
      return
    }
    active.role = role
    active.pick = nextPick
    this.render()
  }

  private removeActive(): void {
    const active = this.getActive()
    if (!active) {
      return
    }
    this.pending = this.pending.filter(entry => entry.id !== active.id)
    this.activeId = this.pending.at(-1)?.id ?? null
    this.render()
  }

  private confirm(): void {
    if (this.pending.length === 0) {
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
    this.renderFloatingBar()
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
