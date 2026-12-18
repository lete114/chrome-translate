import type { BilingualStyle } from '../ui/config'
import type { Mode } from '../utils/constant'
import type { LFUCache } from '../utils/LFUCache'
import type { ResolvedScope } from './scope/rule'
import type { ITextNodeInfo, ITextParagraph, TCombinedTextMap, TextExtractor } from './textExtractor'
import type { ITranslateOptions, Translator } from './translator'
import { getPageStyleText } from '../ui/injected'
import { BILINGUAL_CONTAINER, BILINGUAL_LOADING, BILINGUAL_PARAGRAPH, DOM_SELECTORS, GENERATED_ATTR, ORIGINAL_ATTR, PAGE_STYLE_ID, TRANSLATE_ATTR } from '../utils/constant'
import { logger } from '../utils/logger'
import { applySpaces, debounce, isExcludedElement } from '../utils/public'
import { isElementInScope } from './scope/rule'

interface QueueItem {
  textParagraph: ITextParagraph
  cancelLoading: () => void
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
  private currentScope?: ResolvedScope
  private pendingQueue: QueueItem[] = []
  private lastBusy = false
  private pageStyleEl: HTMLStyleElement | null = null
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
        el.innerHTML = original
        el.removeAttribute(ORIGINAL_ATTR)
      }
      el.classList.remove(BILINGUAL_CONTAINER)
      el.removeAttribute(TRANSLATE_ATTR)
    })
    this.translateElements = []
    this.translateContainers = []
    this.clearLoading()
    logger.info('Translated elements cleared')
  }

  getGroupTextNodesByParagraph(rootElement: HTMLElement) {
    return this.textExtractor.groupTextNodesByParagraph(
      this.textExtractor.extractTextNodes(rootElement),
    )
  }

  private collectParagraphs(scope: ResolvedScope) {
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
    return this.textExtractor.groupTextNodesByParagraph(textNodes)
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
    if (this.pageStyleEl?.isConnected) {
      this.pageStyleEl.textContent = text
      return
    }
    const existing = document.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null
    if (existing) {
      existing.textContent = text
      this.pageStyleEl = existing
    }
  }

  private ensurePageStyle(): void {
    let el = document.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null
    if (!el) {
      el = document.createElement('style')
      el.id = PAGE_STYLE_ID
      document.head.appendChild(el)
    }
    el.textContent = getPageStyleText(this.bilingualStyle, this.bilingualCustomCss)
    this.pageStyleEl = el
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

  start(scope?: ResolvedScope) {
    if (this.language.from === this.language.to) {
      return
    }
    this.stop()
    const generation = ++this.generation
    const currentScope: ResolvedScope = scope ?? {
      mode: 'all',
      includeElements: [this.el],
      excludeElements: [],
      entries: { include: [], exclude: [] },
      status: 'ok',
      ruleUpdatedAt: 0,
    }
    this.currentScope = currentScope
    this.ensurePageStyle()

    this.isRunning = true
    const groupedNodes = new Map<HTMLElement, ITextParagraph>()

    const paragraphs = this.collectParagraphs(currentScope)
    logger.info(`Translation started, ${paragraphs.length} paragraphs found`)

    const observerCallback: IntersectionObserverCallback = (entries, observer) => {
      entries.forEach(async (entry) => {
        if (this.isRunning && this.generation === generation && entry.isIntersecting) {
          const node = entry.target as HTMLElement

          if (node.hasAttribute(TRANSLATE_ATTR)) {
            return
          }

          const textParagraph = groupedNodes.get(node)
          if (!textParagraph) {
            return
          }

          node.setAttribute(TRANSLATE_ATTR, '')
          const cancelLoading = this.createLodingDisplay(node)
          this.enqueueTranslation({ textParagraph, cancelLoading })
          observer.unobserve(node)
        }
      })
    }
    this.observer = new IntersectionObserver(observerCallback, { root: null, rootMargin: '50px', threshold: 0.1 /* 只要出现10%就开始翻译 */ })
    paragraphs.forEach((group) => {
      groupedNodes.set(group.container, group)
      this.observer?.observe(group.container)
    })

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
      this.collectParagraphs(this.currentScope ?? currentScope).forEach((group) => {
        if (!groupedNodes.has(group.container)) {
          groupedNodes.set(group.container, group)
          this.observer?.observe(group.container)
        }
      })
    }
    this.mutationObserver = new MutationObserver(debounce(mutationCallback, 500))
    this.mutationObserver.observe(this.el, { childList: true, subtree: true })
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
    this.ensurePageStyle()
    const loading = document.createElement('span')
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
    let wrap: HTMLElement = document.createElement('div')
    const node = textParagraph.textNodes[0]

    // 如果是内联元素，则弃用 div 改用 font 并插入 (同时插入两个空格符号避免原内容与翻译贴合)
    if (
      DOM_SELECTORS.INLINE_ELEMENTS.includes(
        node.parent.tagName.toLocaleLowerCase(),
      )
    ) {
      wrap = document.createElement('font')
      const nbsp = '\u00A0' // Unicode 空格
      const text = document.createTextNode(nbsp + nbsp)
      wrap.appendChild(text)
    }
    wrap.classList.add(BILINGUAL_PARAGRAPH)
    wrap.setAttribute(GENERATED_ATTR, 'true')
    this.translateElements.push(wrap)
    return wrap
  }

  createParagraphBilingualWrapper(textParagraph: ITextParagraph) {
    const wrap: HTMLElement = document.createElement('div')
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
      wrap.appendChild(document.createTextNode(translate))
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
    const walker = document.createTreeWalker(cloneEl, NodeFilter.SHOW_TEXT)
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

    const el = document.createElement('div')
    el.innerHTML = textParagraph.translate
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
    const el = document.createElement('div')
    el.innerHTML = textParagraph.translate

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
      container.innerHTML = textParagraph.translate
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
