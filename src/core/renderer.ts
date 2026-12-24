import type { BilingualStyle } from '../ui/config'
import type { Mode } from '../utils/constant'
import type { LFUCache } from '../utils/LFUCache'
import type { ITextNodeInfo, ITextParagraph, TCombinedTextMap, TextExtractor } from './textExtractor'
import type { ITranslateOptions, Translator } from './translator'
import type { ElementRoot } from './wcs/elementContext'
import type { TranslationScope } from './wcs/translationScope'
import { getPageStyleText } from '../ui/injected'
import { BILINGUAL_CONTAINER, BILINGUAL_LOADING, BILINGUAL_PARAGRAPH, DOM_SELECTORS, GENERATED_ATTR, ORIGINAL_ATTR, PAGE_STYLE_ID, TRANSLATE_ATTR } from '../utils/constant'
import { logger } from '../utils/logger'
import { applySpaces, debounce, isExcludedElement } from '../utils/public'
import { trustedHTML } from '../utils/trustedHtml'
import { getElementRoot } from './wcs/elementContext'
import { isElementInScope } from './wcs/translationScope'

interface QueueItem {
  textParagraph: ITextParagraph
  cancelLoading: () => void
  isArea?: boolean
  areaElement?: Element
  areaToken?: symbol
  areaGeneration?: number
}

const AREA_BLOCK_TAGS = new Set([
  ...DOM_SELECTORS.BLOCK_ELEMENTS,
  'html',
  'body',
  'ul',
  'ol',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'figure',
  'figcaption',
  'details',
  'summary',
  'form',
  'fieldset',
  'address',
  'center',
  'hgroup',
  'menu',
  'search',
  'dialog',
])

function isInlineAreaRoot(el: Element): boolean {
  return el.nodeType === Node.ELEMENT_NODE && !AREA_BLOCK_TAGS.has(el.tagName.toLowerCase())
}

export interface IRendererOptions extends ITranslateOptions {
  el?: HTMLElement
  useHTML?: boolean
  bilingualStyle?: BilingualStyle
  bilingualCustomCss?: string
  textExtractor: TextExtractor
  translator: Translator
  LFUCache: LFUCache
}
export class Renderer {
  textExtractor: TextExtractor
  translator: Translator
  translateCache: LFUCache<string>
  language: ITranslateOptions
  el: HTMLElement
  useHTML = false
  mode: Mode = 'bilingual'
  bilingualStyle: BilingualStyle = 'accent'
  bilingualCustomCss = ''
  isRunning = false
  batchSize = 6
  onBusyChange?: (busy: boolean) => void
  private activeCount = 0
  private generation = 0
  private currentScope?: TranslationScope
  private pendingQueue: QueueItem[] = []
  private lastBusy = false
  private pageStyleEls = new Map<ElementRoot, HTMLStyleElement>()
  private areaElements: Element[] = []
  private groupedNodes = new Map<HTMLElement, ITextParagraph>()
  private observedRoots = new Set<ElementRoot>()
  private areaContainers = new WeakSet<HTMLElement>()
  private areaElementContainers = new WeakMap<Element, Set<HTMLElement>>()
  private areaTokens = new WeakMap<Element, symbol>()
  private areaGeneration = 0
  observer: IntersectionObserver | undefined
  mutationObserver: MutationObserver | undefined
  translateElements: HTMLElement[] = []
  translateContainers: HTMLElement[] = []
  translateLoadingElements: HTMLElement[] = []
  constructor(options: IRendererOptions) {
    this.textExtractor = options.textExtractor
    this.translator = options.translator
    this.translateCache = options.LFUCache
    this.language = { from: options.from, to: options.to }
    this.el = options.el || document.body
    this.useHTML = options.useHTML || false
    this.bilingualStyle = options.bilingualStyle ?? 'accent'
    this.bilingualCustomCss = options.bilingualCustomCss ?? ''
  }

  async translate({ textNodes, from, to }: ITranslateOptions & { textNodes: ITextNodeInfo[] }) {
    const translationPromises = textNodes.map(async (node) => {
      if (node.translate) {
        return
      }
      const key = `${from}->${to}:${node.text}`

      if (this.translateCache.has(key)) {
        const text = this.translateCache.get(key)
        node.translate = text
        logger.info(`Cache hit: ${from}→${to}:${node.text.slice(0, 40)}`)
        return
      }
      logger.info(`Cache miss: ${key.slice(0, 60)}`)
      node.translate = node.originalText
      if (!isExcludedElement(node.parent)) {
        const options = { text: node.text, from, to }
        const translation = await this.translator.translate(options)
        this.translateCache.set(key, translation)
        node.translate = translation
        node.translate = applySpaces(node.spaces, node.translate)
      }
    })
    await Promise.all(translationPromises)
    return textNodes
  }

  async translateHTML({ from, to, map, text }: ITranslateOptions & { map: TCombinedTextMap, text: string }) {
    const key = `${from}->${to}:${text}`
    if (this.translateCache.has(key)) {
      logger.info(`Cache hit: ${key.slice(0, 60)}`)
      return this.translateCache.get(key)!
    }
    logger.info(`Cache miss: ${key.slice(0, 60)}`)
    const translate = await this.translator.translate({ text, from, to })
    const innerHTML = this.textExtractor.parseTextWithInlineTags(translate, map)
    this.translateCache.set(key, innerHTML)
    return innerHTML
  }

  setLanguage({ from, to }: ITranslateOptions) {
    if (from === this.language.from && to === this.language.to) {
      return
    }
    this.language = { from, to }
  }

  setMode(mode: Mode) {
    this.mode = mode
  }

  clear() {
    this.clearCache()
    this.clearElements()
    this.clearLoading()
  }

  clearCache() {
    this.translateCache.clear()
  }

  clearLoading() {
    this.translateLoadingElements.forEach((el) => {
      el.remove()
    })
    this.translateLoadingElements = []
  }

  clearElements() {
    this.translateElements.forEach((el) => {
      el.remove()
    })
    this.translateContainers.forEach((el) => {
      const original = el.getAttribute(ORIGINAL_ATTR)
      if (original) {
        el.innerHTML = trustedHTML(original)
        el.removeAttribute(ORIGINAL_ATTR)
      }
      el.classList.remove(BILINGUAL_CONTAINER)
      el.removeAttribute(TRANSLATE_ATTR)
    })
    this.translateElements = []
    this.translateContainers = []
    this.areaElements = []
    this.areaContainers = new WeakSet()
    this.areaElementContainers = new WeakMap()
    this.areaTokens = new WeakMap()
    this.areaGeneration++
    this.groupedNodes.clear()
    this.observedRoots.clear()
    this.clearLoading()
    logger.info('Translated elements cleared')
  }

  getGroupTextNodesByParagraph(rootElement: HTMLElement) {
    return this.textExtractor.groupTextNodesByParagraph(
      this.textExtractor.extractTextNodes(rootElement),
    )
  }

  private collectParagraphs(scope: TranslationScope) {
    const textNodes: ITextNodeInfo[] = []
    const seen = new Set<ITextNodeInfo['node']>()
    for (const root of scope.includeElements) {
      if (!root.isConnected) {
        continue
      }
      const nodes = this.textExtractor.extractTextNodes(
        root as HTMLElement,
        parent => isElementInScope(parent, scope),
      )
      for (const node of nodes) {
        if (!seen.has(node.node)) {
          seen.add(node.node)
          textNodes.push(node)
        }
      }
    }
    const paragraphs = this.textExtractor.groupTextNodesByParagraph(textNodes)
    if (scope.source === 'area' && scope.includeElements.length === 1 && paragraphs.length === 1) {
      const area = scope.includeElements[0]!
      if (isInlineAreaRoot(area)) {
        paragraphs[0]!.container = area as HTMLElement
      }
    }
    return paragraphs
  }

  private collectAllParagraphs(): ITextParagraph[] {
    const scopes: TranslationScope[] = []
    if (this.currentScope) {
      scopes.push(this.currentScope)
    }
    const currentIncludes = new Set(this.currentScope?.includeElements ?? [])
    for (const element of this.areaElements) {
      if (currentIncludes.has(element)) {
        continue
      }
      scopes.push({
        mode: 'custom',
        includeElements: [element],
        excludeElements: [],
        status: 'ok',
        source: 'area',
      })
    }
    const textNodes: ITextNodeInfo[] = []
    const seen = new Set<ITextNodeInfo['node']>()
    for (const scope of scopes) {
      for (const root of scope.includeElements) {
        if (!root.isConnected) {
          continue
        }
        const nodes = this.textExtractor.extractTextNodes(
          root as HTMLElement,
          parent => isElementInScope(parent, scope),
        )
        for (const node of nodes) {
          if (!seen.has(node.node)) {
            seen.add(node.node)
            textNodes.push(node)
          }
        }
      }
    }
    return this.textExtractor.groupTextNodesByParagraph(textNodes)
  }

  isElementTranslated(el: Element): boolean {
    if (this.isRunning && this.currentScope && this.currentScope.source !== 'area') {
      const scope = this.currentScope
      if (isElementInScope(el, scope)) {
        return true
      }
      if (scope.includeElements.some(root => el === root || el.contains(root))) {
        return true
      }
    }
    return this.areaElements.some(area => area === el || area.contains(el) || el.contains(area))
  }

  hasAreaTranslations(): boolean {
    return this.areaElements.length > 0
  }

  removeAreaElementTranslation(element: Element): void {
    if (!this.areaElements.includes(element)) {
      return
    }
    this.areaElements = this.areaElements.filter(el => el !== element)
    this.cleanupAreaTranslations([element])
    this.areaElementContainers.delete(element)
    this.areaTokens.delete(element)
  }

  clearAreaTranslations(): void {
    if (this.areaElements.length === 0) {
      return
    }
    this.areaGeneration++
    const areas = [...this.areaElements]
    this.areaElements = []
    this.pendingQueue = this.pendingQueue.filter(item => !item.isArea)
    this.cleanupAreaTranslations(areas)
    this.areaContainers = new WeakSet()
    this.areaElementContainers = new WeakMap()
    this.areaTokens = new WeakMap()
  }

  private trackAreaContainer(area: Element, container: HTMLElement): void {
    this.areaContainers.add(container)
    let containers = this.areaElementContainers.get(area)
    if (!containers) {
      containers = new Set()
      this.areaElementContainers.set(area, containers)
    }
    containers.add(container)
  }

  private cleanupAreaTranslations(areas: Element[]): void {
    this.pendingQueue = this.pendingQueue.filter((item) => {
      if (!item.isArea) {
        return true
      }
      if (item.areaElement && areas.includes(item.areaElement)) {
        return false
      }
      const container = item.textParagraph.container
      return !areas.some(area => area === container || area.contains(container))
    })
    const containers = new Set<HTMLElement>()
    for (const area of areas) {
      for (const container of this.areaElementContainers.get(area) ?? []) {
        containers.add(container)
        this.areaContainers.delete(container)
      }
      if (area.nodeType === Node.ELEMENT_NODE && area.hasAttribute(TRANSLATE_ATTR)) {
        containers.add(area as HTMLElement)
      }
      area.querySelectorAll(`[${TRANSLATE_ATTR}]`).forEach((el) => {
        if (el.nodeType === Node.ELEMENT_NODE) {
          containers.add(el as HTMLElement)
        }
      })
    }
    for (const container of containers) {
      container.querySelectorAll(`[${GENERATED_ATTR}]`).forEach(el => el.remove())
      const original = container.getAttribute(ORIGINAL_ATTR)
      if (original !== null) {
        container.innerHTML = trustedHTML(original)
        container.removeAttribute(ORIGINAL_ATTR)
      }
      container.classList.remove(BILINGUAL_CONTAINER)
      container.removeAttribute(TRANSLATE_ATTR)
      this.areaContainers.delete(container)
      this.groupedNodes.delete(container)
    }
    this.translateElements = this.translateElements.filter(el =>
      !containers.has(el) && ![...containers].some(container => container.contains(el)) && !areas.some(area => area === el || area.contains(el)),
    )
    this.translateContainers = this.translateContainers.filter(el => !containers.has(el) && !areas.some(area => area === el || area.contains(el)))
    this.translateLoadingElements = this.translateLoadingElements.filter((el) => {
      const remove = areas.some(area => area === el || area.contains(el))
        || [...containers].some(container => container === el || container.contains(el))
      if (remove) {
        el.remove()
      }
      return !remove
    })
    this.notifyBusy()
  }

  addAreaElement(element: Element): boolean {
    if (!this.isRunning || !element.isConnected) {
      return false
    }
    if (this.areaElements.includes(element)) {
      return false
    }
    this.areaElements.push(element)
    this.areaTokens.set(element, Symbol('area'))
    const scope: TranslationScope = {
      mode: 'custom',
      includeElements: [element],
      excludeElements: [],
      status: 'ok',
      source: 'area',
    }
    this.ensurePageStyle(scope)
    this.observeScope(scope)
    return true
  }

  private observeScope(scope: TranslationScope): void {
    const paragraphs = this.collectParagraphs(scope)
    for (const group of paragraphs) {
      if (scope.source === 'area') {
        for (const area of scope.includeElements) {
          this.trackAreaContainer(area, group.container)
        }
      }
      if (!this.groupedNodes.has(group.container)) {
        this.groupedNodes.set(group.container, group)
        this.observer?.observe(group.container)
      }
    }
    if (this.mutationObserver) {
      const roots = new Set<ElementRoot>()
      for (const element of scope.includeElements) {
        roots.add(getElementRoot(element))
      }
      for (const root of roots) {
        if (this.observedRoots.has(root)) {
          continue
        }
        this.observedRoots.add(root)
        this.mutationObserver.observe(root, { childList: true, subtree: true })
      }
    }
  }

  get isBusy(): boolean {
    return this.pendingQueue.length > 0 || this.activeCount > 0
  }

  private notifyBusy(): void {
    const busy = this.isBusy
    if (busy === this.lastBusy) {
      return
    }
    this.lastBusy = busy
    this.onBusyChange?.(busy)
  }

  setBilingualStyle(style: BilingualStyle, customCss = ''): void {
    this.bilingualStyle = style
    this.bilingualCustomCss = customCss
    const text = getPageStyleText(style, customCss)
    for (const [root, el] of this.pageStyleEls) {
      if (!el.isConnected) {
        this.pageStyleEls.delete(root)
        continue
      }
      el.textContent = text
    }
    if (this.pageStyleEls.size === 0) {
      this.ensurePageStyleFor(document)
    }
  }

  private ensurePageStyleFor(root: ElementRoot): void {
    const existing = this.pageStyleEls.get(root)
    if (existing?.isConnected) {
      existing.textContent = getPageStyleText(this.bilingualStyle, this.bilingualCustomCss)
      return
    }
    const text = getPageStyleText(this.bilingualStyle, this.bilingualCustomCss)
    if (root.nodeType === Node.DOCUMENT_NODE) {
      const doc = root as Document
      const found = doc.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null
      if (found) {
        found.textContent = text
        this.pageStyleEls.set(root, found)
        return
      }
      const el = doc.createElement('style')
      el.id = PAGE_STYLE_ID
      el.textContent = text
      doc.head?.appendChild(el)
      this.pageStyleEls.set(root, el)
      return
    }
    const shadowRoot = root as ShadowRoot
    const doc = shadowRoot.ownerDocument ?? document
    const el = doc.createElement('style')
    el.id = PAGE_STYLE_ID
    el.textContent = text
    shadowRoot.appendChild(el)
    this.pageStyleEls.set(root, el)
  }

  private ensurePageStyle(scope?: TranslationScope): void {
    const roots = new Set<ElementRoot>()
    roots.add(getElementRoot(this.el))
    for (const element of scope?.includeElements ?? []) {
      roots.add(getElementRoot(element))
    }
    for (const root of roots) {
      this.ensurePageStyleFor(root)
    }
  }

  stop() {
    this.isRunning = false
    this.pendingQueue = []
    this.notifyBusy()

    this.observer?.disconnect()
    this.mutationObserver?.disconnect()
    this.observer = undefined
    this.mutationObserver = undefined
    logger.info('Translation stopped')
  }

  start(scope?: TranslationScope) {
    if (this.language.from === this.language.to) {
      return
    }
    this.stop()
    const generation = ++this.generation
    const currentScope: TranslationScope = scope ?? {
      mode: 'all',
      includeElements: [this.el],
      excludeElements: [],
      status: 'ok',
      source: 'all',
    }
    this.currentScope = currentScope
    this.areaElements = currentScope.source === 'area' ? [...currentScope.includeElements] : []
    this.areaContainers = new WeakSet()
    this.areaElementContainers = new WeakMap()
    this.areaTokens = new WeakMap()
    if (currentScope.source === 'area') {
      for (const area of currentScope.includeElements) {
        this.areaTokens.set(area, Symbol('area'))
      }
    }
    this.areaGeneration++
    this.groupedNodes = new Map()
    this.observedRoots = new Set()
    this.ensurePageStyle(currentScope)

    this.isRunning = true

    const observerCallback: IntersectionObserverCallback = (entries, observer) => {
      entries.forEach(async (entry) => {
        if (this.isRunning && this.generation === generation && entry.isIntersecting) {
          const node = entry.target as HTMLElement

          if (node.hasAttribute(TRANSLATE_ATTR)) {
            return
          }

          const textParagraph = this.groupedNodes.get(node)
          if (!textParagraph) {
            return
          }

          node.setAttribute(TRANSLATE_ATTR, '')
          const cancelLoading = this.createLodingDisplay(node)
          const areaElement = this.areaElements.find(area => area === node || area.contains(node))
          if (areaElement) {
            this.trackAreaContainer(areaElement, node)
          }
          const areaToken = areaElement ? this.areaTokens.get(areaElement) : undefined
          this.enqueueTranslation({
            textParagraph,
            cancelLoading,
            ...(areaElement ? { isArea: true, areaElement, ...(areaToken ? { areaToken } : {}), areaGeneration: this.areaGeneration } : {}),
          })
          observer.unobserve(node)
        }
      })
    }
    this.observer = new IntersectionObserver(observerCallback, { root: null, rootMargin: '50px', threshold: 0.1 /* 只要出现10%就开始翻译 */ })

    const mutationCallback: MutationCallback = (mutations, _observer) => {
      if (!this.isRunning || this.generation !== generation) {
        return
      }
      let hasNewElement = false
      for (const mutation of mutations) {
        for (const node of Array.from(mutation.addedNodes)) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            hasNewElement = true
            break
          }
        }
        if (hasNewElement) {
          break
        }
      }
      if (!hasNewElement) {
        return
      }
      this.collectAllParagraphs().forEach((group) => {
        if (!this.groupedNodes.has(group.container)) {
          this.groupedNodes.set(group.container, group)
          const areaElement = this.areaElements.find(area => area === group.container || area.contains(group.container))
          if (areaElement) {
            this.trackAreaContainer(areaElement, group.container)
          }
          this.observer?.observe(group.container)
        }
      })
    }
    this.mutationObserver = new MutationObserver(debounce(mutationCallback, 500))
    this.observedRoots.add(getElementRoot(this.el))
    for (const element of currentScope.includeElements) {
      this.observedRoots.add(getElementRoot(element))
    }
    for (const root of this.observedRoots) {
      this.mutationObserver.observe(root, { childList: true, subtree: true })
    }

    const paragraphs = this.collectParagraphs(currentScope)
    logger.info(`Translation started, ${paragraphs.length} paragraphs found`)
    for (const group of paragraphs) {
      if (currentScope.source === 'area') {
        for (const area of currentScope.includeElements) {
          this.trackAreaContainer(area, group.container)
        }
      }
      this.groupedNodes.set(group.container, group)
      this.observer.observe(group.container)
    }
  }

  private enqueueTranslation(item: QueueItem): void {
    this.pendingQueue.push(item)
    this.notifyBusy()
    this.processQueue()
  }

  private processQueue(): void {
    while (this.isRunning && this.activeCount < this.batchSize && this.pendingQueue.length > 0) {
      const item = this.pendingQueue.shift()!
      const generation = this.generation
      this.activeCount++
      this.processItem(item, generation).finally(() => {
        this.activeCount--
        this.notifyBusy()
        if (this.isRunning && generation === this.generation) {
          this.processQueue()
        }
      })
    }
  }

  private async processItem(item: QueueItem, generation: number): Promise<void> {
    const { textParagraph, cancelLoading } = item

    try {
      if (this.useHTML) {
        const translateOptions = { from: this.language.from, to: this.language.to, map: textParagraph.combinedTextMap, text: textParagraph.combinedText }
        textParagraph.translate = await this.translateHTML(translateOptions)
        cancelLoading()
        if (generation !== this.generation || !this.isRunning) {
          return
        }
        if (item.isArea && (item.areaGeneration !== this.areaGeneration || !item.areaElement || this.areaTokens.get(item.areaElement) !== item.areaToken)) {
          return
        }
        if (this.mode === 'bilingual') {
          this.createParagraphBilingualDisplayHTML(textParagraph)
        }
        else {
          this.createParagraphReplaceDisplay(textParagraph)
        }
      }
      else {
        const translateOptions = { textNodes: textParagraph.textNodes, from: this.language.from, to: this.language.to }
        textParagraph.textNodes = await this.translate(translateOptions)
        cancelLoading()
        if (generation !== this.generation || !this.isRunning) {
          return
        }
        if (item.isArea && (item.areaGeneration !== this.areaGeneration || !item.areaElement || this.areaTokens.get(item.areaElement) !== item.areaToken)) {
          return
        }
        if (this.mode === 'bilingual') {
          this.createParagraphBilingualDisplay(textParagraph)
        }
        else {
          this.createParagraphReplaceDisplay(textParagraph)
        }
      }
      const preview = (textParagraph.combinedText ?? textParagraph.textNodes[0]?.text ?? '').slice(0, 50)
      logger.info(`Translated: ${preview}...`)
    }
    catch (error) {
      cancelLoading()
      const msg = error instanceof Error ? error.message : String(error)
      logger.error(`Translation error: ${msg}`)
      console.error('Translation error:', error)
    }
  }

  createLodingDisplay(el: HTMLElement) {
    const doc = el.ownerDocument ?? document
    this.ensurePageStyleFor(getElementRoot(el))
    const loading = doc.createElement('span')
    loading.className = BILINGUAL_LOADING
    loading.setAttribute('aria-hidden', 'true')
    loading.setAttribute(GENERATED_ATTR, 'true')
    el.appendChild(loading)
    this.translateLoadingElements.push(loading)

    return () => {
      loading.remove()
      const index = this.translateLoadingElements.indexOf(loading)
      if (index !== -1) {
        this.translateLoadingElements.splice(index, 1)
      }
    }
  }

  createInlineBilingualWrapper(textParagraph: ITextParagraph) {
    const node = textParagraph.textNodes[0]
    const doc = node.parent.ownerDocument ?? document
    let wrap: HTMLElement = doc.createElement('div')

    // 如果是内联元素，则弃用 div 改用 font 并插入 (同时插入两个空格符号避免原内容与翻译贴合)
    if (
      DOM_SELECTORS.INLINE_ELEMENTS.includes(
        node.parent.tagName.toLocaleLowerCase(),
      )
    ) {
      wrap = doc.createElement('font')
      const nbsp = '\u00A0' // Unicode 空格
      const text = doc.createTextNode(nbsp + nbsp)
      wrap.appendChild(text)
    }
    wrap.classList.add(BILINGUAL_PARAGRAPH)
    wrap.setAttribute(GENERATED_ATTR, 'true')
    this.translateElements.push(wrap)
    return wrap
  }

  createParagraphBilingualWrapper(textParagraph: ITextParagraph) {
    const doc = textParagraph.container.ownerDocument ?? document
    const wrap: HTMLElement = doc.createElement('div')
    wrap.classList.add(BILINGUAL_PARAGRAPH)
    wrap.setAttribute(GENERATED_ATTR, 'true')
    this.translateElements.push(wrap)

    const container = textParagraph.container
    container.classList.add(BILINGUAL_CONTAINER)
    this.translateContainers.push(container)

    // 跳过非内容区域的容器
    if (isExcludedElement(container)) {
      return
    }

    return wrap
  }

  createInlineBilingualDisplay(textParagraph: ITextParagraph) {
    const wrap = this.createInlineBilingualWrapper(textParagraph)
    const node = textParagraph.textNodes[0]
    const translate = node.translate
    if (
      translate
      && translate.toLocaleLowerCase() === node.originalText?.toLocaleLowerCase()
    ) {
      return
    }

    if (translate) {
      const doc = node.parent.ownerDocument ?? document
      wrap.appendChild(doc.createTextNode(translate))
      node.parent.appendChild(wrap)
    }
  }

  async createParagraphBilingualDisplay(textParagraph: ITextParagraph) {
    const wrap = this.createParagraphBilingualWrapper(textParagraph)
    if (!wrap) {
      return
    }

    // 如果只有一个文本节点，直接翻译
    if (textParagraph.textNodes.length === 1) {
      this.createInlineBilingualDisplay(textParagraph)
      return
    }

    const container = textParagraph.container
    const cloneEl = container.cloneNode(true) as HTMLElement
    const walker = (cloneEl.ownerDocument ?? document).createTreeWalker(cloneEl, NodeFilter.SHOW_TEXT)
    let textNode = walker.nextNode() as Text
    while (textNode) {
      const matchEl = textParagraph.textNodes.find(
        info => info.originalText === textNode.textContent,
      )
      if (
        matchEl?.translate
        && matchEl.translate.toLocaleLowerCase()
        !== matchEl.originalText.toLocaleLowerCase()
      ) {
        textNode.textContent = matchEl.translate
      }
      textNode = walker.nextNode() as Text
    }

    while (cloneEl.firstChild) {
      wrap.appendChild(cloneEl.firstChild)
    }

    container.appendChild(wrap)
  }

  createInlineBilingualDisplayHTML(textParagraph: ITextParagraph) {
    const wrap = this.createInlineBilingualWrapper(textParagraph)
    const node = textParagraph.textNodes[0]

    if (
      textParagraph.translate?.toLocaleLowerCase()
      === textParagraph.combinedText?.toLocaleLowerCase()
    ) {
      return
    }

    const doc = node.parent.ownerDocument ?? document
    const el = doc.createElement('div')
    el.innerHTML = trustedHTML(textParagraph.translate)
    while (el.firstChild) {
      wrap.appendChild(el.firstChild)
    }

    node.parent.appendChild(wrap)
  }

  async createParagraphBilingualDisplayHTML(textParagraph: ITextParagraph) {
    const wrap = this.createParagraphBilingualWrapper(textParagraph)
    if (!wrap) {
      return
    }

    // 如果只有一个文本节点，直接翻译
    if (textParagraph.textNodes.length === 1) {
      this.createInlineBilingualDisplayHTML(textParagraph)
      return
    }

    const container = textParagraph.container
    const doc = container.ownerDocument ?? document
    const el = doc.createElement('div')
    el.innerHTML = trustedHTML(textParagraph.translate)

    while (el.firstChild) {
      wrap.appendChild(el.firstChild)
    }

    container.appendChild(wrap)
  }

  createParagraphReplaceDisplay(textParagraph: ITextParagraph) {
    const container = textParagraph.container
    if (!container.hasAttribute(ORIGINAL_ATTR)) {
      container.setAttribute(ORIGINAL_ATTR, container.innerHTML)
    }

    if (textParagraph.translate) {
      container.innerHTML = trustedHTML(textParagraph.translate)
    }
    else {
      for (const info of textParagraph.textNodes) {
        const { node, translate, originalText } = info
        if (translate && translate !== originalText) {
          node.textContent = translate
        }
      }
    }

    this.translateContainers.push(container)
  }
}
