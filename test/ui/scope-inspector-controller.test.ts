import type { Config } from '../../src/ui/config'
import type { AppController } from '../../src/ui/controller'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cdp } from 'vitest/browser'
import { buildLocator } from '../../src/core/scope/selector'
import { getCurrentScopeKey, loadScopeRule, loadScopeRuleStore } from '../../src/core/scope/store'
import { isTopFrame } from '../../src/ui/frame'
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

async function clickAt(x: number, y: number): Promise<void> {
  const session = cdp() as unknown as CDPSession
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function locatorFor(selector: string) {
  const el = document.querySelector(selector)
  if (!el) {
    throw new Error(`Missing selector: ${selector}`)
  }
  const locator = buildLocator(el)
  if (!locator) {
    throw new Error(`Cannot build locator: ${selector}`)
  }
  return locator
}

function installFakeRenderer(controller: AppController) {
  const state = { running: false }
  const starts: any[] = []
  const stops: number[] = []
  const clears: number[] = []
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
    }),
    stop: vi.fn(() => {
      stops.push(Date.now())
      state.running = false
      instance.isRunning = false
    }),
  }
  ;(controller as any).renderer = fake
  return { fake, starts, stops, clears, state }
}

describe('controller scope inspector integration', () => {
  let mounted: Awaited<ReturnType<typeof mountFixture>> | undefined
  let fixture: HTMLElement

  beforeEach(async () => {
    await setColorScheme('light')
    document.body.innerHTML = ''
    document.body.style.margin = '0'
    fixture = document.createElement('div')
    fixture.style.cssText = 'position:absolute;left:40px;top:180px;width:360px;font-size:16px;'
    fixture.innerHTML = '<article id="scope-a"><p id="scope-para">Article text</p></article><aside id="scope-b">Sidebar text</aside>'
    document.body.appendChild(fixture)
  })

  afterEach(async () => {
    mounted?.destroy()
    mounted = undefined
    document.querySelector('chrome-translate-inspector')?.remove()
    fixture.remove()
    document.body.innerHTML = ''
    await setColorScheme('light')
  })

  async function setup(overrides?: Partial<Config>) {
    mounted = await mountFixture(overrides)
    return { controller: mounted.controller, host: mounted.host }
  }

  it('enters inspector from settings, creates the overlay and closes dialogs', async () => {
    const { controller } = await setup()
    controller.openSettings('translate')
    controller.state.selection.phase = 'button'

    controller.enterScopeInspector()
    await wait(20)

    expect(isTopFrame()).toBe(true)
    expect(controller.state.settingsOpen).toBe(false)
    expect(controller.state.selection.phase).toBe('hidden')
    expect(document.querySelector('chrome-translate-inspector')).not.toBeNull()
    expect(controller.state.scope.wasTranslatedBeforeInspector).toBe(false)
  })

  it('stops active translation on enter and restores it on cancel', async () => {
    const { controller } = await setup()
    const { fake, starts, stops, clears, state } = installFakeRenderer(controller)
    state.running = true
    controller.state.ball.translated = true
    controller.enterScopeInspector()
    await wait(20)

    expect(fake.stop).toHaveBeenCalled()
    expect(clears).toHaveLength(1)
    expect(controller.state.ball.translated).toBe(false)
    expect(controller.state.scope.wasTranslatedBeforeInspector).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await wait(30)

    expect(document.querySelector('chrome-translate-inspector')).toBeNull()
    expect(stops.length).toBeGreaterThanOrEqual(1)
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.mode).toBe('all')
    expect(controller.state.ball.translated).toBe(true)
    expect(controller.state.scope.wasTranslatedBeforeInspector).toBe(false)
  })

  it('saves inspected picks, restarts translation if needed, and shows saved toast', async () => {
    const { controller } = await setup()
    const { fake, starts } = installFakeRenderer(controller)
    controller.state.ball.translated = true
    controller.enterScopeInspector()
    await wait(20)

    controller.confirmInspectorSelection([{ locator: locatorFor('#scope-a'), label: 'Article', role: 'include' }])
    await wait(30)

    const key = getCurrentScopeKey()
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.mode).toBe('custom')
    expect(starts[0]?.includeElements).toEqual([document.querySelector('#scope-a')])
    expect(controller.state.toast.visible).toBe(true)
    expect(loadScopeRule(key).mode).toBe('custom')
    expect(loadScopeRule(key).include[0]?.label).toBe('Article')
    expect(controller.state.scope.wasTranslatedBeforeInspector).toBe(false)
  })

  it('saves include-only as custom and exclude-only as all mode, persisting by host', async () => {
    const { controller } = await setup()
    const key = getCurrentScopeKey()
    controller.confirmInspectorSelection([{ locator: locatorFor('#scope-a'), label: 'Article', role: 'include' }])
    expect(controller.state.scope.rule.mode).toBe('custom')
    expect(controller.state.scope.rule.include).toHaveLength(1)
    expect(controller.state.scope.resolved?.includeElements).toEqual([document.querySelector('#scope-a')])
    expect(loadScopeRule(key).include).toHaveLength(1)
    expect(loadScopeRuleStore().rules[key]?.mode).toBe('custom')

    controller.resetScopeRule()
    controller.confirmInspectorSelection([{ locator: locatorFor('#scope-b'), label: 'Sidebar', role: 'exclude' }])
    expect(controller.state.scope.rule.mode).toBe('all')
    expect(controller.state.scope.rule.include).toHaveLength(0)
    expect(controller.state.scope.rule.exclude).toHaveLength(1)
    expect(loadScopeRule(key).mode).toBe('all')
    expect(loadScopeRule(key).exclude).toHaveLength(1)
  })

  it('completes a full visual pick through the inspector overlay and persists it', async () => {
    const { controller } = await setup()
    controller.openSettings('translate')
    controller.enterScopeInspector()
    await wait(20)
    const inspectorHost = document.querySelector('chrome-translate-inspector') as HTMLElement
    const shadow = inspectorHost.shadowRoot!
    const article = document.querySelector('#scope-a') as HTMLElement
    const rect = article.getBoundingClientRect()
    await clickAt(rect.left + rect.width / 2, rect.top + rect.height / 2)
    await wait(60)
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(1)
    ;(shadow.querySelector('.cti-confirm') as HTMLButtonElement).click()
    await wait(30)

    const key = getCurrentScopeKey()
    expect(document.querySelector('chrome-translate-inspector')).toBeNull()
    const stored = loadScopeRule(key)
    expect(stored.mode).toBe('custom')
    expect(stored.include).toHaveLength(1)
    expect(controller.state.scope.rule.mode).toBe('custom')
    expect(controller.state.scope.rule.include).toHaveLength(1)
  })
})
