import { getElementTopRect, getEventTopPoint, isSameOriginIframe, resolveDeepTargetAt } from '../core/wcs/elementContext'
import { t } from './i18n'
import { icon } from './icons'
import pickerStyles from './inspector.css?inline'

export interface AreaPickerOptions {
  theme?: 'auto' | 'light' | 'dark'
  isTranslated: (element: Element) => boolean
  canPrev: () => boolean
  canNext: () => boolean
  canClearArea: () => boolean
  onPick: (element: Element) => void
  onPrev: () => void
  onNext: () => void
  onClearArea: () => void
  onExit: () => void
}

const UI_HOST_TAG = 'chrome-translate-ui'

export class AreaPicker {
  private options: AreaPickerOptions
  private theme: 'auto' | 'light' | 'dark'
  private active = false
  private host: HTMLElement | null = null
  private toolbarEl: HTMLElement | null = null
  private highlight: HTMLElement | null = null
  private highlightTag: HTMLElement | null = null
  private notice: HTMLElement | null = null
  private noticeText: HTMLElement | null = null
  private prevBtn: HTMLButtonElement | null = null
  private nextBtn: HTMLButtonElement | null = null
  private clearAreaBtn: HTMLButtonElement | null = null
  private pointer: { x: number, y: number } | null = null
  private frameId: number | null = null
  private hintTimer: ReturnType<typeof setTimeout> | null = null
  private closeTimer: ReturnType<typeof setTimeout> | null = null
  private closing = false
  private frameCleanups: Array<(() => void) & { frame?: Element }> = []
  private frameObserver: MutationObserver | null = null
  private observedDocs = new WeakSet<Document>()

  constructor(options: AreaPickerOptions) {
    this.options = options
    this.theme = options.theme ?? 'auto'
  }

  get isActive(): boolean {
    return this.active
  }

  start(): void {
    if (this.active) {
      return
    }
    this.active = true
    const host = document.createElement('chrome-translate-area-picker')
    host.dataset.theme = this.theme
    const shadow = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = pickerStyles
    shadow.appendChild(style)

    const highlight = document.createElement('div')
    highlight.className = 'cti-highlight'
    const highlightTag = document.createElement('span')
    highlightTag.className = 'cti-highlight-tag'
    highlight.appendChild(highlightTag)

    const noticeText = document.createElement('span')
    const notice = document.createElement('div')
    notice.className = 'cti-notice cti-hidden'
    notice.append(icon('alertTriangle'), noticeText)

    const title = document.createElement('span')
    title.className = 'cti-title'
    title.textContent = t('area_mode_title')
    const hint = document.createElement('span')
    hint.className = 'cti-hint'
    hint.textContent = t('area_mode_hint')
    const prevBtn = document.createElement('button')
    prevBtn.type = 'button'
    prevBtn.className = 'cti-btn cti-btn-ghost cti-btn-sm ct-area-icon-btn ct-area-prev'
    prevBtn.title = t('area_mode_prev')
    prevBtn.setAttribute('aria-label', t('area_mode_prev'))
    prevBtn.appendChild(icon('undo'))
    prevBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      this.options.onPrev()
      this.refresh()
    })
    const nextBtn = document.createElement('button')
    nextBtn.type = 'button'
    nextBtn.className = 'cti-btn cti-btn-ghost cti-btn-sm ct-area-icon-btn ct-area-next'
    nextBtn.title = t('area_mode_next')
    nextBtn.setAttribute('aria-label', t('area_mode_next'))
    nextBtn.appendChild(icon('redo'))
    nextBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      this.options.onNext()
      this.refresh()
    })
    const clearAreaBtn = document.createElement('button')
    clearAreaBtn.type = 'button'
    clearAreaBtn.className = 'cti-btn cti-btn-ghost cti-btn-sm ct-area-clear'
    clearAreaBtn.textContent = t('area_mode_clear_area')
    clearAreaBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      this.options.onClearArea()
      this.refresh()
    })
    const exitBtn = document.createElement('button')
    exitBtn.type = 'button'
    exitBtn.className = 'cti-btn cti-btn-ghost cti-btn-sm cti-cancel'
    exitBtn.textContent = t('area_mode_exit')
    exitBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      this.exit()
    })
    const actions = document.createElement('div')
    actions.className = 'cti-actions ct-area-actions'
    actions.append(prevBtn, nextBtn, clearAreaBtn, exitBtn)
    const toolbar = document.createElement('div')
    toolbar.className = 'cti-toolbar ct-area-toolbar'
    const top = document.createElement('div')
    top.className = 'cti-toolbar-top'
    const titleWrap = document.createElement('div')
    titleWrap.className = 'cti-title-wrap'
    titleWrap.append(icon('scopePick'), title, hint)
    top.append(titleWrap, actions)
    toolbar.replaceChildren(top, notice)

    shadow.append(highlight, toolbar)
    document.documentElement.appendChild(host)

    this.host = host
    this.toolbarEl = toolbar
    this.highlight = highlight
    this.highlightTag = highlightTag
    this.notice = notice
    this.noticeText = noticeText
    this.prevBtn = prevBtn
    this.nextBtn = nextBtn
    this.clearAreaBtn = clearAreaBtn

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

    requestAnimationFrame(() => {
      if (this.active && !this.closing) {
        this.toolbarEl?.classList.add('is-visible')
      }
    })

    this.refresh()
    this.scanFrames(document)
    this.frameObserver = new MutationObserver(() => this.scanFrames(document))
    this.frameObserver.observe(document.documentElement, { childList: true, subtree: true })
  }

  refresh(): void {
    if (this.prevBtn) {
      this.prevBtn.disabled = !this.options.canPrev()
    }
    if (this.nextBtn) {
      this.nextBtn.disabled = !this.options.canNext()
    }
    if (this.clearAreaBtn) {
      this.clearAreaBtn.disabled = !this.options.canClearArea()
    }
  }

  stop(): void {
    if (!this.active) {
      return
    }
    this.active = false
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId)
      this.frameId = null
    }
    if (this.hintTimer) {
      clearTimeout(this.hintTimer)
      this.hintTimer = null
    }
    if (this.closeTimer) {
      clearTimeout(this.closeTimer)
      this.closeTimer = null
    }
    this.closing = false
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
    this.frameObserver?.disconnect()
    this.frameObserver = null
    for (const cleanup of this.frameCleanups) {
      cleanup()
    }
    this.frameCleanups = []
    this.host?.remove()
    this.host = null
    this.toolbarEl = null
    this.highlight = null
    this.highlightTag = null
    this.notice = null
    this.noticeText = null
    this.prevBtn = null
    this.nextBtn = null
    this.clearAreaBtn = null
    this.pointer = null
  }

  private exit(): void {
    if (!this.active || this.closing) {
      return
    }
    this.closing = true
    this.toolbarEl?.classList.remove('is-visible')
    if (this.highlight) {
      this.highlight.style.display = 'none'
    }
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null
      this.stop()
      this.options.onExit()
    }, 180)
  }

  private isUiControlEvent(event: Event): boolean {
    if (!this.toolbarEl) {
      return false
    }
    return event.composedPath().includes(this.toolbarEl)
  }

  private isOwnElement(el: Element): boolean {
    if (!this.host) {
      return false
    }
    if (el === this.host || this.host.contains(el)) {
      return true
    }
    const tag = el.tagName.toLowerCase()
    return tag === 'chrome-translate-area-picker' || tag === UI_HOST_TAG || !!el.closest(UI_HOST_TAG)
  }

  private isSkippable = (el: Element, doc: Document): boolean => {
    if (this.isOwnElement(el)) {
      return true
    }
    if (el === doc.documentElement) {
      return true
    }
    if (el.closest('[data-translation-generated]')) {
      return true
    }
    return false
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
    if (!this.pointer || this.closing) {
      return
    }
    const result = resolveDeepTargetAt(document, this.pointer.x, this.pointer.y, this.isSkippable)
    if (result.crossOrigin) {
      this.setHovered(null)
      return
    }
    const target = result.element
    if (!target || this.options.isTranslated(target)) {
      this.setHovered(null)
      return
    }
    this.setHovered(target)
  }

  private setHovered(el: Element | null): void {
    if (!el || !this.highlight) {
      if (this.highlight) {
        this.highlight.style.display = 'none'
      }
      return
    }
    const rect = getElementTopRect(el)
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

  private showHint(text: string): void {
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

  private pickAt(x: number, y: number): void {
    if (this.closing) {
      return
    }
    const result = resolveDeepTargetAt(document, x, y, this.isSkippable)
    if (result.crossOrigin) {
      this.showHint(t('scope_inspector_cross_origin'))
      return
    }
    const target = result.element
    if (!target || this.options.isTranslated(target)) {
      return
    }
    this.setHovered(null)
    this.options.onPick(target)
  }

  private scanFrames(doc: Document): void {
    if (this.observedDocs.has(doc)) {
      return
    }
    this.observedDocs.add(doc)
    let frames: HTMLIFrameElement[] = []
    try {
      frames = Array.from(doc.querySelectorAll('iframe'))
    }
    catch {
      return
    }
    for (const frame of frames) {
      this.bindFrame(frame)
    }
  }

  private bindFrame(frame: HTMLIFrameElement): void {
    if (!isSameOriginIframe(frame)) {
      return
    }
    const frameDoc = frame.contentDocument
    const win = frameDoc?.defaultView
    if (!frameDoc || !win) {
      return
    }
    if (this.frameCleanups.some(cleanup => cleanup.frame === frame)) {
      return
    }
    const onMove = (event: PointerEvent): void => {
      this.pointer = getEventTopPoint(event)
      this.scheduleFrame()
    }
    const onDown = (event: PointerEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.button !== 0) {
        return
      }
      const point = getEventTopPoint(event)
      this.pickAt(point.x, point.y)
    }
    const intercept = (event: Event): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        this.exit()
      }
    }
    const onScroll = (): void => {
      if (this.pointer) {
        this.scheduleFrame()
      }
    }
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      win.scrollBy(event.deltaX, event.deltaY)
      if (this.pointer) {
        this.scheduleFrame()
      }
    }
    win.addEventListener('pointermove', onMove, true)
    win.addEventListener('pointerdown', onDown, true)
    win.addEventListener('mousedown', intercept, true)
    win.addEventListener('mouseup', intercept, true)
    win.addEventListener('click', intercept, true)
    win.addEventListener('contextmenu', intercept, true)
    win.addEventListener('keydown', onKey, true)
    win.addEventListener('scroll', onScroll, true)
    win.addEventListener('wheel', onWheel, { capture: true, passive: false })
    const cleanup = (() => {
      win.removeEventListener('pointermove', onMove, true)
      win.removeEventListener('pointerdown', onDown, true)
      win.removeEventListener('mousedown', intercept, true)
      win.removeEventListener('mouseup', intercept, true)
      win.removeEventListener('click', intercept, true)
      win.removeEventListener('contextmenu', intercept, true)
      win.removeEventListener('keydown', onKey, true)
      win.removeEventListener('scroll', onScroll, true)
      win.removeEventListener('wheel', onWheel, true)
    }) as (() => void) & { frame?: Element }
    cleanup.frame = frame
    this.frameCleanups.push(cleanup)
    this.scanFrames(frameDoc)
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
    this.pickAt(event.clientX, event.clientY)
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
      this.exit()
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
