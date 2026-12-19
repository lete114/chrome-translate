import type { Config } from '../../src/ui/config'
import type { AppController } from '../../src/ui/controller'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cdp } from 'vitest/browser'
import { createEmptyScopeRule, createScopeEntry, mergeScopeEntries } from '../../src/core/scope/rule'
import { buildLocator } from '../../src/core/scope/selector'
import { getCurrentScopeKey, loadScopeRule, saveScopeRule } from '../../src/core/scope/store'
import { mountFixture } from './fixture'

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

function missingEntry() {
  return createScopeEntry({ selector: '.missing', fingerprint: { tag: 'p' } }, 'missing')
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

  async function setup(overrides?: Partial<Config>) {
    mounted = await mountFixture(overrides)
    document.body.append(mounted.host)
    return { controller: mounted.controller, host: mounted.host }
  }

  function addFixture() {
    const wrapper = document.createElement('div')
    wrapper.id = 'scope-fixture'
    wrapper.innerHTML = '<article id="scope-a"><p>Article text</p></article><aside id="scope-b"><p>Sidebar text</p></aside>'
    document.body.appendChild(wrapper)
    return wrapper
  }

  it('starts translation with the resolved custom include scope', async () => {
    const { controller } = await setup()
    addFixture()
    const { fake, starts } = installFakeRenderer(controller)
    const rule = mergeScopeEntries(createEmptyScopeRule(getCurrentScopeKey()), [entryFor('#scope-a')], 'include', document)
    controller.state.scope.rule = rule

    controller.toggleTranslate()
    await wait(40)

    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.mode).toBe('custom')
    expect(starts[0]?.includeElements).toEqual([document.querySelector('#scope-a')])
    expect(controller.state.ball.translated).toBe(true)
  })

  it('blocks lost rules and offers reselect, global, and cancel actions', async () => {
    const { controller } = await setup()
    addFixture()
    const { fake, starts } = installFakeRenderer(controller)
    controller.state.scope.rule = {
      ...createEmptyScopeRule(getCurrentScopeKey()),
      mode: 'custom',
      include: [missingEntry()],
    }

    controller.toggleTranslate()
    await wait(40)

    expect(fake.start).not.toHaveBeenCalled()
    expect(controller.state.ball.translated).toBe(false)
    expect(controller.state.confirm.open).toBe(true)
    expect(controller.state.confirm.tone).toBe('warning')
    expect(controller.state.confirm.icon).toBe('alertTriangle')
    expect(controller.state.confirm.extraText).toBeTruthy()
    expect(controller.state.confirm.cancelText).toBeTruthy()
    expect(controller.state.confirm.confirmText).toBeTruthy()
    expect(starts).toHaveLength(0)
  })

  it('silently skips entries that only belong to another path', async () => {
    const { controller } = await setup()
    addFixture()
    const { fake } = installFakeRenderer(controller)
    const otherPath = `${location.pathname}/other`
    controller.state.scope.rule = {
      ...createEmptyScopeRule(getCurrentScopeKey()),
      mode: 'custom',
      include: [createScopeEntry({ selector: '.missing', fingerprint: { tag: 'p' } }, 'missing', otherPath)],
    }

    controller.toggleTranslate()
    await wait(40)

    expect(fake.start).not.toHaveBeenCalled()
    expect(controller.state.ball.translated).toBe(false)
    expect(controller.state.confirm.open).toBe(false)
  })

  it('switches a lost rule to whole-page translation from the extra action', async () => {
    const { controller } = await setup()
    addFixture()
    const { fake, starts } = installFakeRenderer(controller)
    const key = getCurrentScopeKey()
    controller.state.scope.rule = {
      ...createEmptyScopeRule(key),
      mode: 'custom',
      include: [missingEntry()],
      exclude: [entryFor('#scope-b')],
    }
    saveScopeRule(controller.state.scope.rule)

    controller.toggleTranslate()
    await wait(40)
    controller.confirmExtra()
    await wait(40)

    const stored = loadScopeRule(key)
    expect(stored.mode).toBe('all')
    expect(stored.include).toHaveLength(0)
    expect(stored.exclude).toHaveLength(1)
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.mode).toBe('all')
    expect(controller.state.ball.translated).toBe(true)
  })

  it('continues with valid includes and shows a toast for partial rules', async () => {
    const { controller } = await setup()
    addFixture()
    const { fake, starts } = installFakeRenderer(controller)
    controller.state.scope.rule = {
      ...createEmptyScopeRule(getCurrentScopeKey()),
      mode: 'custom',
      include: [entryFor('#scope-a'), missingEntry()],
    }

    controller.toggleTranslate()
    await wait(40)

    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.status).toBe('partial')
    expect(starts[0]?.includeElements).toEqual([document.querySelector('#scope-a')])
    expect(controller.state.toast.visible).toBe(true)
    expect(controller.state.toast.message).toBeTruthy()
  })

  it('restarts active translation when applying a new rule', async () => {
    const { controller } = await setup()
    addFixture()
    const { fake, starts, stops, clears } = installFakeRenderer(controller)
    const key = getCurrentScopeKey()
    controller.state.scope.rule = mergeScopeEntries(createEmptyScopeRule(key), [entryFor('#scope-a')], 'include', document)
    controller.toggleTranslate()
    await wait(40)
    expect(starts).toHaveLength(1)

    const nextRule = mergeScopeEntries(createEmptyScopeRule(key), [entryFor('#scope-b')], 'include', document)
    controller.applyScopeRule(nextRule, true)
    await wait(40)

    expect(stops.length).toBeGreaterThanOrEqual(1)
    expect(clears.length).toBeGreaterThanOrEqual(1)
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(starts[1]?.includeElements).toEqual([document.querySelector('#scope-b')])
    expect(controller.state.ball.translated).toBe(true)
  })

  it('does not clear stored scope rules when resetting config to defaults', async () => {
    const { controller } = await setup()
    addFixture()
    const key = getCurrentScopeKey()
    const rule = mergeScopeEntries(createEmptyScopeRule(key), [entryFor('#scope-a')], 'include', document)
    saveScopeRule(rule)
    controller.state.scope.rule = rule

    controller.resetToDefault()
    controller.confirmOk()
    await wait(40)

    expect(loadScopeRule(key).mode).toBe('custom')
    expect(loadScopeRule(key).include).toHaveLength(1)
  })

  it('removing the last include returns to all mode and keeps excludes', async () => {
    const { controller } = await setup()
    addFixture()
    const key = getCurrentScopeKey()
    const include = entryFor('#scope-a')
    const exclude = entryFor('#scope-b')
    const rule = mergeScopeEntries(
      mergeScopeEntries(createEmptyScopeRule(key), [include], 'include', document),
      [exclude],
      'exclude',
      document,
    )
    saveScopeRule(rule)
    controller.state.scope.rule = rule

    controller.removeScopeRuleEntry('include', include.id)

    expect(controller.state.scope.rule.mode).toBe('all')
    expect(controller.state.scope.rule.include).toHaveLength(0)
    expect(controller.state.scope.rule.exclude).toHaveLength(1)
    expect(loadScopeRule(key).mode).toBe('all')
    expect(loadScopeRule(key).exclude).toHaveLength(1)
  })
})
