import type { RuleList } from '@web-content-scope/core'
import type { Config } from '../../src/ui/config'
import type { AppController } from '../../src/ui/controller'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cdp } from 'vitest/browser'
import { mountFixture } from './fixture'

vi.mock('../../src/ui/frame', () => ({ isTopFrame: () => true }))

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

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function createRuleList(rules: RuleList['rules']): RuleList {
  return {
    format: 'wcs/1.0-draft',
    meta: { id: 'org.example.rules', version: '1.0.0' },
    matches: [{ id: 'example', include: [{ pathname: '/*' }] }],
    rules: rules.map(rule => ({ ...rule, match: 'example' })),
  }
}

function installFakeRenderer(controller: AppController) {
  const state = { running: false }
  const starts: any[] = []
  const stops: number[] = []
  const clears: number[] = []
  const areaElements: Element[] = []
  const translated = new WeakSet<Element>()
  const instance = {
    language: { from: 'en', to: 'zh-CN' },
    translator: {
      detectPageLanguage: vi.fn(async () => 'en'),
      translate: vi.fn(async () => '译文'),
      registerProvider: vi.fn(),
      getProvider: vi.fn(() => undefined),
      setProvider: vi.fn(),
    },
    setLanguage: vi.fn(),
    clearElements: vi.fn(() => {
      clears.push(Date.now())
      for (const el of areaElements.splice(0)) {
        translated.delete(el)
      }
    }),
    isElementTranslated: vi.fn((el: Element) => {
      let current: Element | null = el
      while (current) {
        if (translated.has(current)) {
          return true
        }
        current = current.parentElement
      }
      return false
    }),
    addAreaElement: vi.fn((el: Element) => {
      if (areaElements.includes(el)) {
        return false
      }
      areaElements.push(el)
      translated.add(el)
      return true
    }),
    hasAreaTranslations: vi.fn(() => areaElements.length > 0),
    removeAreaElementTranslation: vi.fn((el: Element) => {
      const index = areaElements.indexOf(el)
      if (index !== -1) {
        areaElements.splice(index, 1)
      }
      translated.delete(el)
    }),
    clearAreaTranslations: vi.fn(() => {
      for (const el of areaElements.splice(0)) {
        translated.delete(el)
      }
    }),
    useHTML: false,
    batchSize: 6,
    mode: 'bilingual',
    translateCache: { has: () => false, get: () => undefined, set: () => {}, clear: () => {} },
    isRunning: false,
  }
  const fake = {
    instance,
    isTranslating: () => state.running,
    isBusy: () => false,
    start: vi.fn((scope?: any) => {
      starts.push(scope)
      state.running = true
      instance.isRunning = true
      for (const el of scope?.includeElements ?? []) {
        translated.add(el)
      }
    }),
    stop: vi.fn(() => {
      stops.push(Date.now())
      state.running = false
      instance.isRunning = false
    }),
  }
  ;(controller as any).renderer = fake
  return { fake, starts, stops, clears, state, translated, areaElements }
}

describe('translation scope controller lifecycle', () => {
  let mounted: Awaited<ReturnType<typeof mountFixture>> | undefined

  beforeEach(async () => {
    await setColorScheme('light')
    document.body.innerHTML = ''
    document.body.style.margin = '0'
  })

  afterEach(async () => {
    mounted?.destroy()
    mounted = undefined
    document.body.innerHTML = ''
    await setColorScheme('light')
  })

  async function setup(overrides?: Partial<Config>, wcsRuleLists: RuleList[] = []) {
    mounted = await mountFixture(overrides, { wcsRuleLists })
    document.body.append(mounted.host)
    return { controller: mounted.controller, host: mounted.host }
  }

  function addFixture() {
    const wrapper = document.createElement('div')
    wrapper.id = 'scope-fixture'
    wrapper.style.cssText = 'position:absolute;left:40px;top:160px;width:320px;font-size:16px;'
    wrapper.innerHTML = '<article id="scope-a"><p>Article text</p></article><aside id="scope-b"><p>Sidebar text</p></aside>'
    document.body.appendChild(wrapper)
    return wrapper
  }

  it('starts rule translation when WCS rules match and marks source as wcs', async () => {
    const rules = createRuleList([
      {
        name: 'article',
        match: '',
        semantics: ['article'],
        locators: [{ name: 'primary', type: 'css', value: '#scope-a' }],
      },
    ])
    const { controller } = await setup({}, [rules])
    addFixture()
    const { fake, starts } = installFakeRenderer(controller)

    controller.toggleTranslate()
    await wait(40)

    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.mode).toBe('custom')
    expect(starts[0]?.includeElements).toEqual([document.querySelector('#scope-a')])
    expect(starts[0]?.source).toBe('wcs')
    expect(controller.state.ball.translated).toBe(true)
    expect(controller.state.ball.translationSource).toBe('wcs')
  })

  it('falls back to whole page when no WCS rule matches and disables area mode', async () => {
    const { controller } = await setup({}, [])
    addFixture()
    const { starts } = installFakeRenderer(controller)

    controller.toggleTranslate()
    await wait(40)

    expect(starts[0]?.mode).toBe('all')
    expect(starts[0]?.source).toBe('all')
    expect(starts[0]?.includeElements).toEqual([document.body])
    expect(controller.state.ball.translationSource).toBe('all')

    controller.enterAreaMode()
    expect(controller.state.areaMode).toBe(false)
    expect(controller.state.toast.visible).toBe(true)
    expect(document.querySelector('chrome-translate-area-picker')).toBeNull()
  })

  it('continues with valid rules and shows a toast for partial rules', async () => {
    const rules = createRuleList([
      {
        name: 'article',
        match: '',
        semantics: ['article'],
        locators: [{ name: 'primary', type: 'css', value: '#scope-a' }],
      },
      {
        name: 'broken',
        match: '',
        semantics: ['article'],
        locators: [{ name: 'primary', type: 'css', value: 'div[' }],
      },
    ])
    const { controller } = await setup({}, [rules])
    addFixture()
    const { fake, starts } = installFakeRenderer(controller)

    controller.toggleTranslate()
    await wait(40)

    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.status).toBe('partial')
    expect(starts[0]?.includeElements).toEqual([document.querySelector('#scope-a')])
    expect(controller.state.toast.visible).toBe(true)
  })

  it('stops and clears translation on second ball click and resets source', async () => {
    const rules = createRuleList([
      {
        name: 'article',
        match: '',
        semantics: ['article'],
        locators: [{ name: 'primary', type: 'css', value: '#scope-a' }],
      },
    ])
    const { controller } = await setup({}, [rules])
    addFixture()
    const { stops, clears } = installFakeRenderer(controller)

    controller.toggleTranslate()
    await wait(40)
    expect(controller.state.ball.translated).toBe(true)

    controller.toggleTranslate()
    await wait(40)

    expect(stops.length).toBeGreaterThanOrEqual(1)
    expect(clears.length).toBeGreaterThanOrEqual(1)
    expect(controller.state.ball.translated).toBe(false)
    expect(controller.state.ball.translationSource).toBeNull()
  })

  it('enters area mode from the floating ball action and exits on Escape', async () => {
    const { controller } = await setup({}, [])
    addFixture()
    installFakeRenderer(controller)

    controller.toggleAreaMode()
    await wait(20)
    expect(controller.state.areaMode).toBe(true)
    expect(document.querySelector('chrome-translate-area-picker')).not.toBeNull()
    expect(mounted!.host.shadowRoot!.querySelector<HTMLElement>('.ct-fab')?.dataset.areaHidden).toBe('true')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await wait(220)
    expect(controller.state.areaMode).toBe(false)
    expect(document.querySelector('chrome-translate-area-picker')).toBeNull()
    expect(mounted!.host.shadowRoot!.querySelector<HTMLElement>('.ct-fab')?.dataset.areaHidden).toBe('false')
  })

  it('exits area mode and clears history when the URL changes', async () => {
    const { controller } = await setup({}, [])
    addFixture()
    installFakeRenderer(controller)
    const originalUrl = location.href

    controller.enterAreaMode()
    expect(controller.state.areaMode).toBe(true)
    controller.state.ball.translated = true
    controller.state.ball.translationSource = 'area'
    ;(controller as any).areaUndoStack.push(document.querySelector('#scope-a'))

    history.pushState({}, '', `${location.pathname}?spa-route=1`)
    await wait(650)

    expect(controller.state.areaMode).toBe(false)
    expect(document.querySelector('chrome-translate-area-picker')).toBeNull()
    expect((controller as any).areaUndoStack).toEqual([])
    history.replaceState({}, '', originalUrl)
    await wait(50)
  })

  it('translates area elements incrementally and skips already translated elements', async () => {
    const rules = createRuleList([
      {
        name: 'article',
        match: '',
        semantics: ['article'],
        locators: [{ name: 'primary', type: 'css', value: '#scope-a' }],
      },
    ])
    const { controller } = await setup({}, [rules])
    addFixture()
    const { fake, starts, translated } = installFakeRenderer(controller)
    const aside = document.querySelector('#scope-b') as Element
    const para = document.querySelector('#scope-a p') as Element

    controller.toggleTranslate()
    await wait(40)
    expect(fake.start).toHaveBeenCalledTimes(1)

    await (controller as any).translateAreaElement(aside)
    expect(fake.instance.addAreaElement).toHaveBeenCalledWith(aside)
    expect(controller.state.ball.translated).toBe(true)
    expect(controller.state.ball.translationSource).toBe('wcs')

    await (controller as any).translateAreaElement(para)
    expect(fake.instance.addAreaElement).toHaveBeenCalledTimes(1)
    expect(starts).toHaveLength(1)
    expect(fake.instance.isElementTranslated).toHaveBeenCalledWith(para)
    expect(translated.has(para)).toBe(false)
    expect(translated.has(document.querySelector('#scope-a')!)).toBe(true)
  })

  it('undoes and redoes area translation steps in order', async () => {
    const rules = createRuleList([
      {
        name: 'article',
        match: '',
        semantics: ['article'],
        locators: [{ name: 'primary', type: 'css', value: '#scope-a' }],
      },
    ])
    const { controller } = await setup({}, [rules])
    addFixture()
    const { fake } = installFakeRenderer(controller)
    const aside = document.querySelector('#scope-b') as Element

    controller.toggleTranslate()
    await wait(40)
    await (controller as any).translateAreaElement(aside)
    expect(fake.instance.addAreaElement).toHaveBeenCalledTimes(1)

    ;(controller as any).undoAreaTranslation()
    expect(fake.instance.removeAreaElementTranslation).toHaveBeenCalledWith(aside)
    expect(controller.state.ball.translated).toBe(true)
    expect(controller.state.ball.translationSource).toBe('wcs')

    await (controller as any).redoAreaTranslation()
    expect(fake.instance.addAreaElement).toHaveBeenCalledTimes(2)
    expect((controller as any).areaUndoStack).toEqual([aside])
    expect((controller as any).areaRedoStack).toEqual([])
  })

  it('does not push duplicate area history when the same element is added twice', async () => {
    const { controller } = await setup({}, [])
    addFixture()
    installFakeRenderer(controller)
    const aside = document.querySelector('#scope-b') as Element

    const first = await (controller as any).translateAreaElement(aside)
    const second = await (controller as any).translateAreaElement(aside)

    expect(first).toBe(true)
    expect(second).toBe(false)
    expect((controller as any).areaUndoStack).toEqual([aside])
  })

  it('drops an in-flight area pick after exiting area mode', async () => {
    const { controller } = await setup({ provider: 'chrome' }, [])
    addFixture()
    const { fake } = installFakeRenderer(controller)
    const aside = document.querySelector('#scope-b') as Element

    controller.enterAreaMode()
    expect(controller.state.areaMode).toBe(true)
    const pending = (controller as any).translateAreaElement(aside) as Promise<boolean>
    controller.exitAreaMode(false)

    await expect(pending).resolves.toBe(false)
    expect(fake.start).not.toHaveBeenCalled()
    expect(fake.instance.addAreaElement).not.toHaveBeenCalled()
    expect((controller as any).areaUndoStack).toEqual([])
  })

  it('starts area-only translation when no page translation is active', async () => {
    const { controller } = await setup({}, [])
    addFixture()
    const { fake, starts } = installFakeRenderer(controller)
    const aside = document.querySelector('#scope-b') as Element

    await (controller as any).translateAreaElement(aside)

    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.source).toBe('area')
    expect(starts[0]?.includeElements).toEqual([aside])
    expect(controller.state.ball.translated).toBe(true)
    expect(controller.state.ball.translationSource).toBe('area')
  })
})
