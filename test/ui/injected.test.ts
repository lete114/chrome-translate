import type { ITranslateOptions, ITranslationProvider } from '../../src/core/translator'
import type { LFUCache } from '../../src/utils/LFUCache'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cdp } from 'vitest/browser'
import { Renderer } from '../../src/core/renderer'
import { TextExtractor } from '../../src/core/textExtractor'
import { Translator } from '../../src/core/translator'
import { BILINGUAL_LOADING, BILINGUAL_PARAGRAPH, PAGE_STYLE_ID } from '../../src/utils/constant'

interface CDPSession {
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
}

async function setColorScheme(value: 'light' | 'dark'): Promise<void> {
  await (cdp() as unknown as CDPSession).send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  })
}

class MockTranslator implements ITranslationProvider {
  async translate(options: ITranslateOptions & { text: string }): Promise<string> {
    return `[${options.to}] ${options.text}`
  }
}

function createRenderer(el: HTMLElement): Renderer {
  const translator = new Translator()
  translator.registerProvider('chrome', new MockTranslator())
  const cache = { has: () => false, get: () => undefined, set: () => {} } as unknown as LFUCache<string>
  return new Renderer({
    textExtractor: new TextExtractor(),
    translator,
    LFUCache: cache,
    from: 'en',
    to: 'zh-CN',
    el,
  })
}

describe('injected translation styles', () => {
  let article: HTMLElement

  beforeEach(async () => {
    await setColorScheme('light')
    article = document.createElement('article')
    article.innerHTML = '<p id="p1">The best browser utilities behave like a clean window.</p><p id="p2"><span id="inline">Inline text</span></p>'
    document.body.append(article)
  })

  afterEach(async () => {
    article.remove()
    document.getElementById(PAGE_STYLE_ID)?.remove()
    document.body.style.margin = ''
    await setColorScheme('light')
  })

  it('injects page styles, styles loading indicator and bilingual paragraphs', () => {
    const renderer = createRenderer(article)
    renderer.start()
    const style = document.getElementById(PAGE_STYLE_ID)
    expect(style).not.toBeNull()
    expect(style?.tagName).toBe('STYLE')
    expect(style?.textContent).toContain(`.${BILINGUAL_LOADING}`)
    expect(style?.textContent).toContain('.ct-bilingual-paragraph')

    const p2 = article.querySelector('#p2') as HTMLElement
    const cancel = renderer.createLodingDisplay(p2)
    const spinner = p2.querySelector(`.${BILINGUAL_LOADING}`) as HTMLElement
    expect(spinner).not.toBeNull()
    expect(spinner.tagName).toBe('SPAN')
    expect(spinner.getAttribute('aria-hidden')).toBe('true')
    expect(getComputedStyle(spinner).display).toBe('inline-flex')
    cancel()
    expect(p2.querySelector(`.${BILINGUAL_LOADING}`)).toBeNull()

    const p1 = article.querySelector('#p1') as HTMLElement
    const wrap = renderer.createParagraphBilingualWrapper({
      container: p1,
      textNodes: [],
      combinedText: '',
      combinedTextMap: new Map(),
    } as any)
    wrap!.textContent = '最好的浏览器实用工具就像一扇擦拭干净的窗户。'
    p1.appendChild(wrap!)
    const computed = getComputedStyle(wrap!)
    expect(computed.borderLeftWidth).toBe('2px')
    expect(computed.borderLeftColor).toBe('rgb(0, 196, 182)')
    expect(computed.paddingLeft).toBe('12px')
    expect(computed.fontSize).toBe('15px')
    expect(computed.color).toBe('rgb(89, 99, 110)')

    const inline = article.querySelector('#inline') as HTMLElement
    const inlineWrap = renderer.createInlineBilingualWrapper({
      container: inline,
      textNodes: [{ parent: inline, text: 'Inline text' }],
      combinedText: '',
      combinedTextMap: new Map(),
    } as any)
    inline.appendChild(inlineWrap)
    const inlineStyle = getComputedStyle(inlineWrap)
    expect(inlineWrap.tagName).toBe('FONT')
    expect(inlineStyle.borderLeftWidth).toBe('0px')
    expect(inlineStyle.paddingLeft).toBe('0px')

    renderer.stop()
    renderer.clearElements()
    expect(article.querySelector(`.${BILINGUAL_PARAGRAPH}`)).toBeNull()
    expect(style?.isConnected).toBe(true)
  })

  it('switches bilingual style presets and applies custom CSS on page wrappers', () => {
    const renderer = createRenderer(article)
    renderer.start()
    const style = document.getElementById(PAGE_STYLE_ID)
    const p1 = article.querySelector('#p1') as HTMLElement
    const wrap = renderer.createParagraphBilingualWrapper({
      container: p1,
      textNodes: [],
      combinedText: '',
      combinedTextMap: new Map(),
    } as any)!
    wrap.textContent = '译文'
    p1.appendChild(wrap)

    renderer.setBilingualStyle('card')
    let computed = getComputedStyle(wrap)
    expect(computed.borderLeftWidth).toBe('0px')
    expect(computed.paddingLeft).toBe('10px')
    expect(computed.paddingTop).toBe('8px')
    expect(computed.backgroundColor).toBe('rgb(242, 244, 246)')
    expect(computed.borderRadius).toBe('6px')
    expect(computed.fontSize).toBe('14px')

    renderer.setBilingualStyle('divider')
    computed = getComputedStyle(wrap)
    expect(computed.borderLeftWidth).toBe('0px')
    expect(computed.borderTopStyle).toBe('dashed')
    expect(computed.borderTopWidth).toBe('1px')
    expect(computed.paddingTop).toBe('6px')
    expect(computed.paddingLeft).toBe('0px')

    renderer.setBilingualStyle('plain')
    computed = getComputedStyle(wrap)
    expect(computed.borderLeftWidth).toBe('0px')
    expect(computed.borderTopWidth).toBe('0px')
    expect(computed.paddingLeft).toBe('0px')
    expect(computed.color).toBe('rgb(107, 114, 128)')

    renderer.setBilingualStyle('custom', 'color: rgb(12, 34, 56); border-left: 3px solid rgb(255, 0, 0); padding-left: 20px;')
    computed = getComputedStyle(wrap)
    expect(computed.color).toBe('rgb(12, 34, 56)')
    expect(computed.borderLeftWidth).toBe('3px')
    expect(computed.borderLeftColor).toBe('rgb(255, 0, 0)')
    expect(computed.paddingLeft).toBe('20px')
    expect(style?.textContent).toContain('rgb(12, 34, 56)')

    const inline = article.querySelector('#inline') as HTMLElement
    const inlineWrap = renderer.createInlineBilingualWrapper({
      container: inline,
      textNodes: [{ parent: inline, text: 'Inline text' }],
      combinedText: '',
      combinedTextMap: new Map(),
    } as any)
    inline.appendChild(inlineWrap)
    const inlineStyle = getComputedStyle(inlineWrap)
    expect(inlineStyle.borderLeftWidth).toBe('0px')
    expect(inlineStyle.paddingLeft).toBe('0px')

    // Raw selectors/braces are ignored so custom CSS cannot escape the bilingual wrapper scope.
    renderer.setBilingualStyle('custom', 'color: red; } body { display: none; } .x {')
    expect(style?.textContent).not.toContain('body')
    expect(getComputedStyle(document.body).display).not.toBe('none')

    renderer.stop()
    renderer.clearElements()
  })

  it('uses the dark host-muted color in dark scheme and tracks busy state', async () => {
    const renderer = createRenderer(article)
    const p1 = article.querySelector('#p1') as HTMLElement
    const wrap = renderer.createParagraphBilingualWrapper({
      container: p1,
      textNodes: [],
      combinedText: '',
      combinedTextMap: new Map(),
    } as any)
    p1.appendChild(wrap!)
    renderer.start()

    await setColorScheme('dark')
    expect(getComputedStyle(wrap!).color).toBe('rgb(139, 148, 158)')
    await setColorScheme('light')

    const changes: boolean[] = []
    renderer.onBusyChange = busy => changes.push(busy)
    expect(renderer.isBusy).toBe(false)
    ;(renderer as any).activeCount = 1
    ;(renderer as any).notifyBusy()
    expect(renderer.isBusy).toBe(true)
    ;(renderer as any).activeCount = 0
    ;(renderer as any).notifyBusy()
    expect(renderer.isBusy).toBe(false)
    expect(changes).toEqual([true, false])

    renderer.stop()
    renderer.clearElements()
  })
})
