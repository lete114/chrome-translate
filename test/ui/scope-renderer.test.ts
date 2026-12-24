import type { RuleList } from '@web-content-scope/core'
import type { ITranslateOptions, ITranslationProvider } from '../../src/core/translator'
import type { TranslationScope } from '../../src/core/wcs/translationScope'
import type { LFUCache } from '../../src/utils/LFUCache'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import builtinRuleList from '../../rules/builtin.json'
import { Renderer } from '../../src/core/renderer'
import { TextExtractor } from '../../src/core/textExtractor'
import { Translator } from '../../src/core/translator'
import { isElementInScope, resolveTranslationScope } from '../../src/core/wcs/translationScope'
import { BILINGUAL_CONTAINER, BILINGUAL_LOADING, BILINGUAL_PARAGRAPH, GENERATED_ATTR, ORIGINAL_ATTR, PAGE_STYLE_ID, TRANSLATE_ATTR } from '../../src/utils/constant'

class RecordingProvider implements ITranslationProvider {
  requested: string[] = []
  hooks = new Map<string, () => Promise<void>>()

  async translate(options: ITranslateOptions & { text: string }): Promise<string> {
    this.requested.push(options.text)
    const hook = this.hooks.get(options.text)
    if (hook) {
      await hook()
    }
    return `译:${options.text}`
  }
}

function createCache(): LFUCache<string> {
  const values = new Map<string, string>()
  return {
    has: (key: string) => values.has(key),
    get: (key: string) => values.get(key),
    set: (key: string, value: string) => {
      values.set(key, value)
    },
    clear: () => values.clear(),
  } as unknown as LFUCache<string>
}

function createRenderer(provider: RecordingProvider): Renderer {
  const translator = new Translator()
  translator.registerProvider('chrome', provider)
  return new Renderer({
    textExtractor: new TextExtractor(),
    translator,
    LFUCache: createCache(),
    from: 'en',
    to: 'zh-CN',
    el: document.body,
  })
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function waitUntil(check: () => boolean, timeout = 2500): Promise<void> {
  const start = Date.now()
  while (!check() && Date.now() - start < timeout) {
    await wait(20)
  }
}

function scopeFrom(include: string[], exclude: string[] = []): TranslationScope {
  const elements = (selectors: string[]) => selectors.map((selector) => {
    const el = document.querySelector(selector)
    if (!el) {
      throw new Error(`Missing selector: ${selector}`)
    }
    return el
  })
  return {
    mode: 'custom',
    includeElements: elements(include),
    excludeElements: elements(exclude),
    status: 'ok',
    source: 'area',
  }
}

describe('renderer translation scope', () => {
  let renderer: Renderer | undefined
  let fixture: HTMLElement

  beforeEach(() => {
    document.body.innerHTML = '<div id="fixture"></div>'
    fixture = document.querySelector('#fixture') as HTMLElement
  })

  afterEach(() => {
    renderer?.stop()
    renderer?.clearElements()
    renderer = undefined
    fixture.remove()
    document.getElementById(PAGE_STYLE_ID)?.remove()
    document.body.innerHTML = ''
  })

  it('requests and renders only text inside custom include roots', async () => {
    fixture.innerHTML = `
      <article id="a"><p>Hello article</p></article>
      <aside id="b"><p>Sidebar text</p></aside>
      <div class="ad">Ad text</div>
    `
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const scope = scopeFrom(['#a'])

    renderer.start(scope)
    await waitUntil(() => !!document.querySelector('#a .ct-bilingual-paragraph'))
    await wait(80)

    expect(provider.requested).toContain('Hello article')
    expect(provider.requested).not.toContain('Sidebar text')
    expect(provider.requested).not.toContain('Ad text')
    expect(document.querySelector('#b .ct-bilingual-paragraph')).toBeNull()
    expect(document.querySelector('.ad .ct-bilingual-paragraph')).toBeNull()
  })

  it('skips excluded descendants inside an included root', async () => {
    fixture.innerHTML = `
      <article id="a"><p>Hello article</p><div class="ad">Ad text</div></article>
      <aside id="b"><p>Sidebar text</p></aside>
    `
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const scope = scopeFrom(['#a'], ['.ad'])

    renderer.start(scope)
    await waitUntil(() => !!document.querySelector('#a p .ct-bilingual-paragraph'))
    await wait(80)

    expect(provider.requested).toContain('Hello article')
    expect(provider.requested).not.toContain('Ad text')
    expect(provider.requested).not.toContain('Sidebar text')
    expect(document.querySelector('.ad .ct-bilingual-paragraph')).toBeNull()
  })

  it('deduplicates nested includes and translates a single time', async () => {
    fixture.innerHTML = '<article id="a"><section id="inner"><p>Inner text</p></section></article>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const scope = scopeFrom(['#a', '#inner'])

    renderer.start(scope)
    await waitUntil(() => !!document.querySelector('#a .ct-bilingual-paragraph'))
    await wait(80)

    expect(provider.requested.filter(text => text === 'Inner text')).toHaveLength(1)
    expect(document.querySelectorAll('#a .ct-bilingual-paragraph')).toHaveLength(1)
  })

  it('keeps excludes active in all mode and translates them after removal', async () => {
    fixture.innerHTML = '<article id="a"><p>Article text</p></article><aside id="b"><p>Sidebar text</p></aside>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const firstScope: TranslationScope = {
      mode: 'all',
      includeElements: [document.body],
      excludeElements: [document.querySelector('#b')!],
      status: 'ok',
      source: 'all',
    }

    renderer.start(firstScope)
    await waitUntil(() => !!document.querySelector('#a .ct-bilingual-paragraph'))
    await wait(80)
    expect(provider.requested).toContain('Article text')
    expect(provider.requested).not.toContain('Sidebar text')

    renderer.stop()
    renderer.clearElements()
    const secondScope: TranslationScope = {
      mode: 'all',
      includeElements: [document.body],
      excludeElements: [],
      status: 'ok',
      source: 'all',
    }
    renderer.start(secondScope)
    await waitUntil(() => !!document.querySelector('#b .ct-bilingual-paragraph'))
    expect(provider.requested).toContain('Sidebar text')
  })

  it('translates dynamic additions inside scope and ignores outside or excluded additions', async () => {
    fixture.innerHTML = '<article id="a"><p>Initial text</p><div class="ad">Ad text</div></article><aside id="b"><p>Sidebar text</p></aside>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const scope = scopeFrom(['#a'], ['.ad'])

    renderer.start(scope)
    await waitUntil(() => !!document.querySelector('#a p .ct-bilingual-paragraph'))

    const later = document.createElement('p')
    later.textContent = 'Later text'
    document.querySelector('#a')!.appendChild(later)
    const excludedLater = document.createElement('p')
    excludedLater.textContent = 'Excluded later'
    document.querySelector('.ad')!.appendChild(excludedLater)
    const outsideLater = document.createElement('p')
    outsideLater.textContent = 'Outside later'
    document.querySelector('#b')!.appendChild(outsideLater)

    await waitUntil(() => provider.requested.includes('Later text'))
    await wait(700)

    expect(provider.requested).toContain('Later text')
    expect(provider.requested).not.toContain('Excluded later')
    expect(provider.requested).not.toContain('Outside later')
    expect(later.querySelector(`.${BILINGUAL_PARAGRAPH}`)).not.toBeNull()
    expect(excludedLater.querySelector(`.${BILINGUAL_PARAGRAPH}`)).toBeNull()
    expect(outsideLater.querySelector(`.${BILINGUAL_PARAGRAPH}`)).toBeNull()
  })

  it('discards stale results after restarting with a new scope', async () => {
    fixture.innerHTML = '<article id="a"><p>A text</p></article><aside id="b"><p>B text</p></aside>'
    const provider = new RecordingProvider()
    let resolveSlow: () => void = () => {}
    provider.hooks.set('A text', () => new Promise<void>((resolve) => {
      resolveSlow = resolve
    }))
    renderer = createRenderer(provider)

    renderer.start(scopeFrom(['#a']))
    await waitUntil(() => provider.requested.includes('A text'))

    renderer.start(scopeFrom(['#b']))
    await waitUntil(() => !!document.querySelector('#b .ct-bilingual-paragraph'))

    resolveSlow()
    await wait(120)

    expect(document.querySelector('#a .ct-bilingual-paragraph')).toBeNull()
    expect(document.querySelector('#b .ct-bilingual-paragraph')).not.toBeNull()
  })

  it('translates inside open shadow roots and same-origin iframes', async () => {
    const host = document.createElement('div')
    host.id = 'shadow-host'
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<article id="shadow-article"><p>Shadow paragraph</p></article>'
    const frame = document.createElement('iframe')
    frame.id = 'frame'
    fixture.append(host, frame)
    frame.contentDocument!.body.innerHTML = '<article id="frame-article"><p>Frame paragraph</p></article>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const scope: TranslationScope = {
      mode: 'custom',
      includeElements: [
        shadow.querySelector('#shadow-article')!,
        frame.contentDocument!.querySelector('#frame-article')!,
      ],
      excludeElements: [],
      status: 'ok',
      source: 'area',
    }

    renderer.start(scope)
    await waitUntil(() => !!shadow.querySelector('.ct-bilingual-paragraph') && !!frame.contentDocument!.querySelector('.ct-bilingual-paragraph'))
    await wait(80)

    expect(provider.requested).toContain('Shadow paragraph')
    expect(provider.requested).toContain('Frame paragraph')
    expect(shadow.querySelector('#ct-page-style')).not.toBeNull()
    expect(frame.contentDocument!.getElementById('ct-page-style')).not.toBeNull()
  })

  it('adds area elements incrementally without clearing rule translations', async () => {
    fixture.innerHTML = '<article id="a"><p>Article text</p></article><aside id="b"><p>Sidebar text</p></aside>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const article = document.querySelector('#a') as HTMLElement
    const aside = document.querySelector('#b') as HTMLElement
    const ruleScope: TranslationScope = {
      mode: 'custom',
      includeElements: [article],
      excludeElements: [],
      status: 'ok',
      source: 'wcs',
    }

    renderer.start(ruleScope)
    await waitUntil(() => !!document.querySelector('#a .ct-bilingual-paragraph'))
    expect(renderer.isElementTranslated(article)).toBe(true)
    expect(renderer.isElementTranslated(document.querySelector('#a p')!)).toBe(true)
    expect(renderer.isElementTranslated(aside)).toBe(false)

    renderer.addAreaElement(aside)
    await waitUntil(() => !!document.querySelector('#b .ct-bilingual-paragraph'))
    await wait(80)

    expect(provider.requested).toContain('Article text')
    expect(provider.requested).toContain('Sidebar text')
    expect(document.querySelector('#a .ct-bilingual-paragraph')).not.toBeNull()
    expect(document.querySelector('#b .ct-bilingual-paragraph')).not.toBeNull()
  })

  it('clears only area translations while keeping rule translations', async () => {
    fixture.innerHTML = '<article id="a"><p>Article text</p></article><aside id="b"><p>Sidebar text</p></aside>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const article = document.querySelector('#a') as HTMLElement
    const aside = document.querySelector('#b') as HTMLElement
    renderer.start({
      mode: 'custom',
      includeElements: [article],
      excludeElements: [],
      status: 'ok',
      source: 'wcs',
    })
    await waitUntil(() => !!document.querySelector('#a .ct-bilingual-paragraph'))
    renderer.addAreaElement(aside)
    await waitUntil(() => !!document.querySelector('#b .ct-bilingual-paragraph'))
    expect(renderer.hasAreaTranslations()).toBe(true)

    renderer.clearAreaTranslations()
    await wait(40)

    expect(renderer.hasAreaTranslations()).toBe(false)
    expect(document.querySelector('#b .ct-bilingual-paragraph')).toBeNull()
    expect(document.querySelector('#b').classList.contains('ct-bilingual-container')).toBe(false)
    expect(document.querySelector('#a .ct-bilingual-paragraph')).not.toBeNull()
    expect(renderer.isElementTranslated(aside)).toBe(false)
    expect(renderer.isElementTranslated(article)).toBe(true)
  })

  it('cleans inline area translations on the inline root without marking the paragraph', async () => {
    fixture.innerHTML = '<article id="a"><p id="p">Hello <span id="span">World</span></p></article>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const span = document.querySelector('#span') as HTMLElement
    const p = document.querySelector('#p') as HTMLElement

    renderer.start({
      mode: 'custom',
      includeElements: [span],
      excludeElements: [],
      status: 'ok',
      source: 'area',
    })
    await waitUntil(() => !!span.querySelector(`.${BILINGUAL_PARAGRAPH}`))
    expect(span.classList.contains(BILINGUAL_CONTAINER)).toBe(true)
    expect(span.hasAttribute(TRANSLATE_ATTR)).toBe(true)
    expect(p.classList.contains(BILINGUAL_CONTAINER)).toBe(false)
    expect(p.hasAttribute(TRANSLATE_ATTR)).toBe(false)
    expect(renderer.isElementTranslated(span)).toBe(true)

    renderer.removeAreaElementTranslation(span)
    await wait(30)

    expect(span.querySelector(`.${BILINGUAL_PARAGRAPH}`)).toBeNull()
    expect(span.classList.contains(BILINGUAL_CONTAINER)).toBe(false)
    expect(span.hasAttribute(TRANSLATE_ATTR)).toBe(false)
    expect(p.classList.contains(BILINGUAL_CONTAINER)).toBe(false)
    expect(renderer.isElementTranslated(span)).toBe(false)
    expect(renderer.isElementTranslated(p)).toBe(false)
    expect(renderer.translateContainers).not.toContain(span)
    expect(renderer.translateElements.filter(el => el.isConnected)).toHaveLength(0)
  })

  it('translates multiple inline elements in the same paragraph independently', async () => {
    fixture.innerHTML = '<article id="a"><p id="p"><span id="first">First</span> and <span id="second">Second</span></p></article>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const first = document.querySelector('#first') as HTMLElement
    const second = document.querySelector('#second') as HTMLElement
    const p = document.querySelector('#p') as HTMLElement

    renderer.start({
      mode: 'custom',
      includeElements: [first],
      excludeElements: [],
      status: 'ok',
      source: 'area',
    })
    await waitUntil(() => !!first.querySelector(`.${BILINGUAL_PARAGRAPH}`))
    expect(renderer.isElementTranslated(first)).toBe(true)
    expect(renderer.isElementTranslated(second)).toBe(false)
    expect(renderer.addAreaElement(second)).toBe(true)
    await waitUntil(() => !!second.querySelector(`.${BILINGUAL_PARAGRAPH}`))
    await wait(60)

    expect(provider.requested).toContain('First')
    expect(provider.requested).toContain('Second')
    expect(p.classList.contains(BILINGUAL_CONTAINER)).toBe(false)
    expect(p.hasAttribute(TRANSLATE_ATTR)).toBe(false)

    renderer.clearAreaTranslations()
    await wait(30)
    expect(first.querySelector(`.${BILINGUAL_PARAGRAPH}`)).toBeNull()
    expect(second.querySelector(`.${BILINGUAL_PARAGRAPH}`)).toBeNull()
    expect(renderer.isElementTranslated(first)).toBe(false)
    expect(renderer.isElementTranslated(second)).toBe(false)
  })

  it('translates multiple block paragraphs inside an inline root link', async () => {
    fixture.innerHTML = '<a id="card" href="#"><div><p>This is card one</p></div><div><p>This is card two</p></div></a>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const card = document.querySelector('#card') as HTMLElement

    renderer.start({
      mode: 'custom',
      includeElements: [card],
      excludeElements: [],
      status: 'ok',
      source: 'area',
    })
    await waitUntil(() => document.querySelectorAll('#card .ct-bilingual-paragraph').length >= 2)
    await wait(60)

    expect(provider.requested).toContain('This is card one')
    expect(provider.requested).toContain('This is card two')
    renderer.clearAreaTranslations()
    await wait(30)
    expect(document.querySelectorAll('#card .ct-bilingual-paragraph')).toHaveLength(0)
  })

  it('cancels pending dynamic area translations when clearing area', async () => {
    fixture.innerHTML = '<article id="a"><p>Initial area</p></article>'
    const provider = new RecordingProvider()
    let resolvePending!: () => void
    provider.hooks.set('Dynamic pending', () => new Promise<void>((resolve) => {
      resolvePending = resolve
    }))
    renderer = createRenderer(provider)
    const a = document.querySelector('#a') as HTMLElement
    const dynamic = document.createElement('p')
    dynamic.textContent = 'Dynamic pending'

    renderer.start({
      mode: 'custom',
      includeElements: [a],
      excludeElements: [],
      status: 'ok',
      source: 'area',
    })
    await waitUntil(() => !!document.querySelector('#a .ct-bilingual-paragraph'))
    a.appendChild(dynamic)
    await waitUntil(() => provider.requested.includes('Dynamic pending'), 3500)

    renderer.clearAreaTranslations()
    resolvePending()
    await wait(80)

    expect(dynamic.querySelector(`.${BILINGUAL_PARAGRAPH}`)).toBeNull()
    expect(dynamic.hasAttribute(TRANSLATE_ATTR)).toBe(false)
  })

  it('translates dynamic additions in every area element after an area-only start', async () => {
    fixture.innerHTML = '<article id="a"><p>Area A</p></article><aside id="b"><p>Area B</p></aside>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const a = document.querySelector('#a') as HTMLElement
    const b = document.querySelector('#b') as HTMLElement

    renderer.start({
      mode: 'custom',
      includeElements: [a],
      excludeElements: [],
      status: 'ok',
      source: 'area',
    })
    await waitUntil(() => !!document.querySelector('#a .ct-bilingual-paragraph'))
    expect(renderer.addAreaElement(b)).toBe(true)
    expect(renderer.addAreaElement(b)).toBe(false)
    await waitUntil(() => !!document.querySelector('#b .ct-bilingual-paragraph'))

    const added = document.createElement('p')
    added.textContent = 'Dynamic B'
    b.appendChild(added)
    await waitUntil(() => provider.requested.includes('Dynamic B'), 3500)
    await wait(60)

    expect(provider.requested).toContain('Dynamic B')
    expect(added.querySelector(`.${BILINGUAL_PARAGRAPH}`)).not.toBeNull()
  })

  it('does not overwrite the stored original HTML when replace mode renders twice', async () => {
    fixture.innerHTML = '<article id="a"><p>Hello article</p></article>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    renderer.mode = 'replace'

    renderer.start(scopeFrom(['#a']))
    const p = document.querySelector('#a p') as HTMLElement
    await waitUntil(() => !!p.getAttribute(ORIGINAL_ATTR))
    const original = p.getAttribute(ORIGINAL_ATTR)
    expect(original).toBe('Hello article')

    renderer.createParagraphReplaceDisplay({
      container: p,
      textNodes: [],
      translate: 'Replaced again',
      combinedText: '',
      combinedTextMap: new Map(),
      htmlContent: '',
      id: '',
    })
    expect(p.getAttribute(ORIGINAL_ATTR)).toBe(original)
    expect(p.innerHTML).toBe('Replaced again')
  })

  it('marks generated nodes and ignores them during extraction', async () => {
    fixture.innerHTML = '<article id="a"><p>Hello article</p></article>'
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const scope = scopeFrom(['#a'])

    renderer.start(scope)
    const p = document.querySelector('#a p') as HTMLElement
    await waitUntil(() => !!p.querySelector(`.${BILINGUAL_PARAGRAPH}`))
    const wrapper = p.querySelector(`.${BILINGUAL_PARAGRAPH}`) as HTMLElement
    expect(wrapper.getAttribute(GENERATED_ATTR)).toBe('true')

    const cancel = renderer.createLodingDisplay(p)
    const loading = p.querySelector(`.${BILINGUAL_LOADING}`) as HTMLElement
    expect(loading.getAttribute(GENERATED_ATTR)).toBe('true')
    cancel()

    const extractor = new TextExtractor()
    const nodes = extractor.extractTextNodes(
      document.querySelector('#a') as HTMLElement,
      parent => isElementInScope(parent, scope),
    )
    expect(nodes.every(node => !node.parent.closest(`[${GENERATED_ATTR}]`))).toBe(true)
    expect(nodes.some(node => node.text.includes('译:'))).toBe(false)
  })

  it('translates GitHub list title links without translating surrounding list UI', async () => {
    fixture.innerHTML = `
      <ul>
        <li>
          <h3><a data-testid="issue-listitem-title-link" href="/react/react/issues/1">Issue list title</a></h3>
          <span class="metadata">opened today</span>
        </li>
      </ul>
    `
    const provider = new RecordingProvider()
    renderer = createRenderer(provider)
    const scope = resolveTranslationScope({
      document,
      url: 'https://github.com/react/react/issues',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    renderer.start(scope)
    await waitUntil(() => !!document.querySelector('a .ct-bilingual-paragraph'))
    await wait(80)

    expect(provider.requested).toContain('Issue list title')
    expect(provider.requested).not.toContain('opened today')
    expect(document.querySelector('a .ct-bilingual-paragraph')).not.toBeNull()
    expect(document.querySelector('.metadata .ct-bilingual-paragraph')).toBeNull()
  })
})
