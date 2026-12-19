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
  private panelEl: HTMLElement | null = null
  private highlight: HTMLElement | null = null
  private highlightTag: HTMLElement | null = null
  private selectedLayer: HTMLElement | null = null
  private notice: HTMLElement | null = null
  private hovered: Element | null = null
  private noticeText: HTMLElement | null = null
  private breadcrumb: HTMLElement | null = null
  private list: HTMLElement | null = null
  private countPill: HTMLElement | null = null
  private clearBtn: HTMLButtonElement | null = null
  private confirmBtn: HTMLButtonElement | null = null
  private pending = new Map<Element, PendingEntry>()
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
    titleWrap.append(icon('scopePick'), title, hint)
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

    const crumbRow = document.createElement('div')
    crumbRow.className = 'cti-crumb-row'
    const crumbPrefix = document.createElement('span')
    crumbPrefix.className = 'cti-crumb-prefix'
    crumbPrefix.textContent = t('scope_inspector_level')
    const breadcrumb = document.createElement('div')
    breadcrumb.className = 'cti-breadcrumb'
    crumbRow.append(crumbPrefix, breadcrumb)

    const noticeText = document.createElement('span')
    const notice = document.createElement('div')
    notice.className = 'cti-notice cti-hidden'
    notice.append(icon('alertTriangle'), noticeText)
    toolbar.append(toolbarTop, crumbRow, notice)

    const panel = document.createElement('div')
    panel.className = 'cti-panel'
    const panelHead = document.createElement('div')
    panelHead.className = 'cti-panel-head'
    const panelTitle = document.createElement('span')
    panelTitle.className = 'cti-panel-title'
    panelTitle.append(t('scope_inspector_panel'))
    const countPill = document.createElement('span')
    countPill.className = 'cti-count-pill'
    countPill.textContent = '0'
    panelTitle.appendChild(countPill)
    const clearBtn = document.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'cti-clear cti-hidden'
    clearBtn.textContent = t('scope_inspector_clear')
    panelHead.append(panelTitle, clearBtn)
    const list = document.createElement('div')
    list.className = 'cti-list'
    panel.append(panelHead, list)

    shadow.append(selectedLayer, highlight, toolbar, panel)
    document.documentElement.appendChild(host)

    this.host = host
    this.shadow = shadow
    this.toolbarEl = toolbar
    this.panelEl = panel
    this.highlight = highlight
    this.highlightTag = highlightTag
    this.selectedLayer = selectedLayer
    this.notice = notice
    this.noticeText = noticeText
    this.breadcrumb = breadcrumb
    this.list = list
    this.countPill = countPill
    this.clearBtn = clearBtn
    this.confirmBtn = confirmBtn
    this.renderList()

    cancelBtn.addEventListener('click', () => this.cancel())
    confirmBtn.addEventListener('click', () => this.confirm())
    clearBtn.addEventListener('click', () => {
      this.pending.clear()
      this.renderList()
    })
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
    this.highlightTag = null
    this.selectedLayer = null
    this.notice = null
    this.noticeText = null
    this.hovered = null
    this.breadcrumb = null
    this.list = null
    this.countPill = null
    this.clearBtn = null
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
      this.renderSelectedBoxes()
      return
    }
    const target = this.resolveTargetAt(this.pointer.x, this.pointer.y)
    this.setHovered(target)
    this.renderSelectedBoxes()
  }

  private setHovered(el: Element | null): void {
    this.hovered = el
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
    if (this.highlightTag) {
      const tag = el.tagName.toLowerCase()
      this.highlightTag.textContent = `${t('scope_inspector_hover_tag')} · ${tag}`
    }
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
        this.addElement(node)
      })
      container.appendChild(button)
    })
  }

  private renderSelectedBoxes(): void {
    const layer = this.selectedLayer
    if (!layer) {
      return
    }
    layer.replaceChildren()
    for (const entry of this.pending.values()) {
      const element = entry.pick.element
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) {
        continue
      }
      const box = document.createElement('div')
      box.className = 'cti-selected-box'
      box.dataset.role = entry.role
      box.style.left = `${rect.left}px`
      box.style.top = `${rect.top}px`
      box.style.width = `${rect.width}px`
      box.style.height = `${rect.height}px`
      const tag = document.createElement('span')
      tag.className = 'cti-selected-tag'
      const roleLabel = t(entry.role === 'include' ? 'scope_inspector_include' : 'scope_inspector_exclude')
      tag.textContent = `${roleLabel} · ${element.tagName.toLowerCase()}`
      box.appendChild(tag)
      layer.appendChild(box)
    }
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
    const size = this.pending.size
    if (size === 0) {
      const empty = document.createElement('div')
      empty.className = 'cti-empty'
      empty.textContent = t('scope_inspector_empty')
      list.appendChild(empty)
    }
    for (const [raw, entry] of this.pending) {
      const item = document.createElement('div')
      item.className = 'cti-item'
      item.dataset.role = entry.role

      const main = document.createElement('div')
      main.className = 'cti-item-main'
      const label = document.createElement('div')
      label.className = 'cti-item-label'
      label.textContent = entry.pick.label
      const selector = document.createElement('div')
      selector.className = 'cti-item-sel'
      selector.textContent = entry.pick.locator.selector
      main.append(label, selector)

      const controls = document.createElement('div')
      controls.className = 'cti-item-controls'
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = `cti-role-toggle is-${entry.role}`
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
      remove.className = 'cti-remove'
      remove.dataset.remove = ''
      remove.setAttribute('aria-label', t('scope_inspector_remove'))
      remove.appendChild(icon('close'))
      remove.addEventListener('click', () => {
        this.pending.delete(raw)
        this.renderList()
      })
      controls.append(toggle, remove)
      item.append(main, controls)
      list.appendChild(item)
    }
    if (this.countPill) {
      this.countPill.textContent = String(size)
    }
    this.clearBtn?.classList.toggle('cti-hidden', size === 0)
    if (this.confirmBtn) {
      this.confirmBtn.disabled = size === 0
      this.confirmBtn.textContent = size > 0
        ? `${t('scope_inspector_confirm')} (${size})`
        : t('scope_inspector_confirm')
    }
    this.renderSelectedBoxes()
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
    if (event.key === 'Enter' && !this.isUiControlEvent(event) && this.pending.size > 0) {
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
