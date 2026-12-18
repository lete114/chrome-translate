import type { ITranslateOptions, ITranslationProvider } from '../../src/core/translator'
import type { LFUCache } from '../../src/utils/LFUCache'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Renderer } from '../../src/core/renderer'
import { createEmptyScopeRule, createScopeEntry, isElementInScope, mergeScopeEntries, resolveScope } from '../../src/core/scope/rule'
import { buildLocator } from '../../src/core/scope/selector'
import { TextExtractor } from '../../src/core/textExtractor'
import { Translator } from '../../src/core/translator'
import { BILINGUAL_LOADING, BILINGUAL_PARAGRAPH, GENERATED_ATTR, ORIGINAL_ATTR, PAGE_STYLE_ID } from '../../src/utils/constant'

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

function entryFor(selector: string) {
  const el = document.querySelector(selector)
  if (!el) {
    throw new Error(`Missing selector: ${selector}`)
  }
  const locator = buildLocator(el)
  if (!locator) {
    throw new Error(`Cannot build locator: ${selector}`)
  }
  return createScopeEntry(locator, selector)
}

function scopeFrom(include: string[], exclude: string[] = []) {
  let rule = createEmptyScopeRule('test.example.com')
  for (const selector of include) {
    rule = mergeScopeEntries(rule, [entryFor(selector)], 'include', document)
  }
  for (const selector of exclude) {
    rule = mergeScopeEntries(rule, [entryFor(selector)], 'exclude', document)
  }
  return resolveScope(rule, document)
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
    let rule = mergeScopeEntries(createEmptyScopeRule('test.example.com'), [entryFor('#b')], 'exclude', document)
    const firstScope = resolveScope(rule, document)
    const asideEntry = rule.exclude[0]!

    renderer.start(firstScope)
    await waitUntil(() => !!document.querySelector('#a .ct-bilingual-paragraph'))
    await wait(80)
    expect(provider.requested).toContain('Article text')
    expect(provider.requested).not.toContain('Sidebar text')

    renderer.stop()
    renderer.clearElements()
    rule = { ...rule, exclude: rule.exclude.filter(entry => entry.id !== asideEntry.id) }
    const secondScope = resolveScope(rule, document)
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
})
