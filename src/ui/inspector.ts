import type { ElementLocator } from '../core/scope/selector'
import { buildElementLabel, buildLocator, normalizeIncludeElement } from '../core/scope/selector'
import { t } from './i18n'
import inspectorStyles from './inspector.css?inline'

export interface InspectorPick {
  element: Element
  role: 'include' | 'exclude'
  locator: ElementLocator
  label: string
}

export interface ScopeInspectorOptions {
  onConfirm: (picks: InspectorPick[]) => void
  onCancel: () => void
}

interface PendingEntry {
  rawElement: Element
  role: 'include' | 'exclude'
  pick: InspectorPick
}

const UI_HOST_TAG = 'chrome-translate-ui'

export class ScopeInspector {
  private options: ScopeInspectorOptions
  private _active = false
  private host: HTMLElement | null = null
  private shadow: ShadowRoot | null = null
  private toolbarEl: HTMLElement | null = null
  private panelEl: HTMLElement | null = null
  private highlight: HTMLElement | null = null
  private hint: HTMLElement | null = null
  private breadcrumb: HTMLElement | null = null
  private list: HTMLElement | null = null
  private confirmBtn: HTMLButtonElement | null = null
  private pending = new Map<Element, PendingEntry>()
  private pointer: { x: number, y: number } | null = null
  private frameId: number | null = null
  private hintTimer: ReturnType<typeof setTimeout> | null = null

  constructor(options: ScopeInspectorOptions) {
    this.options = options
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
    const shadow = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = inspectorStyles
    shadow.appendChild(style)

    const highlight = document.createElement('div')
    highlight.className = 'cti-highlight'

    const toolbar = document.createElement('div')
    toolbar.className = 'cti-toolbar'
    const title = document.createElement('div')
    title.className = 'cti-title'
    title.textContent = t('scope_inspector_title')
    const breadcrumb = document.createElement('div')
    breadcrumb.className = 'cti-breadcrumb'
    const hint = document.createElement('div')
    hint.className = 'cti-hint'
    const actions = document.createElement('div')
    actions.className = 'cti-actions'
    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'cti-btn cti-cancel'
    cancelBtn.textContent = t('scope_inspector_cancel')
    const confirmBtn = document.createElement('button')
    confirmBtn.type = 'button'
    confirmBtn.className = 'cti-btn cti-btn-primary cti-confirm'
    confirmBtn.textContent = t('scope_inspector_confirm')
    confirmBtn.disabled = true
    actions.append(cancelBtn, confirmBtn)
    toolbar.append(title, breadcrumb, hint, actions)

    const panel = document.createElement('div')
    panel.className = 'cti-panel'
    const panelHead = document.createElement('div')
    panelHead.className = 'cti-panel-head'
    panelHead.textContent = t('scope_inspector_title')
    const list = document.createElement('div')
    list.className = 'cti-list'
    panel.append(panelHead, list)

    shadow.append(highlight, toolbar, panel)
    document.documentElement.appendChild(host)

    this.host = host
    this.shadow = shadow
    this.toolbarEl = toolbar
    this.panelEl = panel
    this.highlight = highlight
    this.hint = hint
    this.breadcrumb = breadcrumb
    this.list = list
    this.confirmBtn = confirmBtn
    this.renderHint(t('scope_inspector_hint'))
    this.renderList()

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
    this.panelEl = null
    this.highlight = null
    this.hint = null
    this.breadcrumb = null
    this.list = null
    this.confirmBtn = null
    this.pending.clear()
    this.pointer = null
    this._active = false
  }

  private stopShadowEvent = (event: Event): void => {
    event.stopPropagation()
  }

  private isUiControlEvent(event: Event): boolean {
    if (!this.toolbarEl || !this.panelEl) {
      return false
    }
    const path = event.composedPath()
    return path.includes(this.toolbarEl) || path.includes(this.panelEl)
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
      this.setHovered(null)
      return
    }
    const target = this.resolveTargetAt(this.pointer.x, this.pointer.y)
    this.setHovered(target)
  }

  private setHovered(el: Element | null): void {
    if (!el || !this.highlight) {
      if (this.highlight) {
        this.highlight.style.display = 'none'
      }
      this.breadcrumb?.replaceChildren()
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
    this.renderBreadcrumb(el)
  }

  private renderBreadcrumb(el: Element): void {
    const container = this.breadcrumb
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
    for (const node of chain.slice(-6)) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'cti-crumb'
      button.textContent = buildElementLabel(node)
      button.addEventListener('click', () => {
        this.addElement(node)
      })
      container.appendChild(button)
    }
  }

  private renderHint(text: string): void {
    if (this.hint) {
      this.hint.textContent = text
    }
  }

  private showTransientHint(text: string): void {
    this.renderHint(text)
    if (this.hintTimer) {
      clearTimeout(this.hintTimer)
    }
    this.hintTimer = setTimeout(() => {
      this.hintTimer = null
      this.renderHint(t('scope_inspector_hint'))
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
    if (this.pending.has(raw)) {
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
    this.pending.set(raw, { rawElement: raw, role: 'include', pick })
    this.renderList()
  }

  private renderList(): void {
    const list = this.list
    if (!list) {
      return
    }
    list.replaceChildren()
    if (this.pending.size === 0) {
      const empty = document.createElement('div')
      empty.className = 'cti-empty'
      empty.textContent = t('scope_inspector_empty')
      list.appendChild(empty)
    }
    for (const [raw, entry] of this.pending) {
      const item = document.createElement('div')
      item.className = 'cti-item'
      item.dataset.role = entry.role
      const label = document.createElement('span')
      label.className = 'cti-item-label'
      label.textContent = entry.pick.label
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.dataset.roleToggle = ''
      toggle.textContent = entry.role === 'include' ? t('scope_inspector_include') : t('scope_inspector_exclude')
      toggle.addEventListener('click', () => {
        const nextRole = entry.role === 'include' ? 'exclude' : 'include'
        const nextPick = this.makePick(raw, nextRole)
        if (!nextPick) {
          this.showTransientHint(t('scope_inspector_unlocatable'))
          return
        }
        entry.role = nextRole
        entry.pick = nextPick
        this.renderList()
      })
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.dataset.remove = ''
      remove.setAttribute('aria-label', t('scope_inspector_remove'))
      remove.textContent = '×'
      remove.addEventListener('click', () => {
        this.pending.delete(raw)
        this.renderList()
      })
      item.append(label, toggle, remove)
      list.appendChild(item)
    }
    if (this.confirmBtn) {
      this.confirmBtn.disabled = this.pending.size === 0
    }
  }

  private confirm(): void {
    if (this.pending.size === 0) {
      return
    }
    const picks = [...this.pending.values()].map(entry => entry.pick)
    this.stop()
    this.options.onConfirm(picks)
  }

  private cancel(): void {
    this.stop()
    this.options.onCancel()
  }

  private onPointerMove = (event: PointerEvent): void => {
    if (this.isUiControlEvent(event)) {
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
    if (event.key === 'Enter' && !this.isUiControlEvent(event) && this.pending.size > 0) {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      this.confirm()
    }
  }

  private onScroll = (): void => {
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
