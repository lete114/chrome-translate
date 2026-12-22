import type { RuleList } from '@web-content-scope/core'
import type { AppController } from '../../src/ui/controller'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import builtinRuleList from '../../rules/builtin.json'
import { upsertWcsSubscription } from '../../src/core/wcs/store'
import { resolveTranslationScope } from '../../src/core/wcs/translationScope'
import { resetGM } from '../mocks/gm'
import { mountFixture } from './fixture'

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function installFakeRenderer(controller: AppController) {
  const state = { running: false }
  const starts: any[] = []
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
    clearElements: vi.fn(),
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
      state.running = false
      instance.isRunning = false
    }),
  }
  ;(controller as any).renderer = fake
  return { fake, starts }
}

function createWcsRuleList(id = 'org.example.rules', selector = 'article'): RuleList {
  return {
    format: 'wcs/1.0-draft',
    meta: {
      id,
      version: '1.0.0',
      title: 'Example Rule List',
    },
    matches: [
      {
        id: 'example',
        include: [{ pathname: '/*' }],
      },
    ],
    rules: [
      {
        name: 'article-title',
        match: 'example',
        semantics: ['document-title'],
        locators: [{ name: 'title-css', type: 'css', value: 'h1' }],
      },
      {
        name: 'article',
        match: 'example',
        semantics: ['article'],
        locators: [{ name: 'body-css', type: 'css', value: selector }],
      },
    ],
  }
}

describe('translation scope WCS integration', () => {
  let mounted: Awaited<ReturnType<typeof mountFixture>> | undefined

  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    mounted?.destroy()
    mounted = undefined
    document.body.innerHTML = ''
    resetGM()
  })

  function addFixture() {
    const wrapper = document.createElement('div')
    wrapper.id = 'wcs-fixture'
    wrapper.innerHTML = `
      <h1>Article title</h1>
      <article><p>Article text</p><span class="ad">Ad text</span></article>
      <aside><p>Sidebar text</p></aside>
    `
    document.body.appendChild(wrapper)
    return wrapper
  }

  it('uses WCS selection when subscription rules match', async () => {
    mounted = await mountFixture({}, { wcsRuleLists: [createWcsRuleList()] })
    addFixture()
    const { fake, starts } = installFakeRenderer(mounted.controller)

    mounted.controller.toggleTranslate()
    await wait(40)

    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(starts[0]?.mode).toBe('custom')
    expect(starts[0]?.source).toBe('wcs')
    expect(starts[0]?.includeElements).toEqual([
      document.querySelector('#wcs-fixture h1'),
      document.querySelector('#wcs-fixture article'),
    ])
    expect(starts[0]?.includeElements).not.toContain(document.querySelector('#wcs-fixture aside'))
  })

  it('unions multiple subscription RuleLists and applies subscription type excludes', async () => {
    const second = createWcsRuleList('org.example.two', '#wcs-fixture aside')
    second.rules.push({
      name: 'ad-exclude',
      match: 'example',
      type: 'exclude',
      locators: [{ name: 'ad-css', type: 'css', value: '#wcs-fixture .ad' }],
    })
    mounted = await mountFixture({}, {
      wcsRuleLists: [
        createWcsRuleList('org.example.one', 'article'),
        second,
      ],
    })
    addFixture()
    const { starts } = installFakeRenderer(mounted.controller)

    mounted.controller.toggleTranslate()
    await wait(40)

    expect(starts[0]?.includeElements).toEqual(expect.arrayContaining([
      document.querySelector('#wcs-fixture h1'),
      document.querySelector('#wcs-fixture article'),
      document.querySelector('#wcs-fixture aside'),
    ]))
    expect(starts[0]?.excludeElements).toContain(document.querySelector('#wcs-fixture .ad'))
  })

  it('accepts http subscription URLs in controller validation and rejects other protocols', async () => {
    mounted = await mountFixture()
    const { controller } = mounted
    expect(await controller.addWcsSubscription('ftp://rules.example.org/rules.json')).toBe(false)
    expect(controller.state.wcsRules.error).toBe('wcs_error_invalid_url')
    expect(await controller.addWcsSubscription('http://localhost:3001/builtin.json')).toBe(false)
    expect(controller.state.wcsRules.error).not.toBe('wcs_error_invalid_url')
  })

  it('falls back to whole-page scope when no WCS rule matches', async () => {
    mounted = await mountFixture({}, { wcsRuleLists: [] })
    addFixture()
    const { starts } = installFakeRenderer(mounted.controller)

    mounted.controller.toggleTranslate()
    await wait(40)

    expect(starts[0]?.mode).toBe('all')
    expect(starts[0]?.source).toBe('all')
    expect(starts[0]?.includeElements).toEqual([document.body])
  })

  it('loads stored WCS subscription Rule Lists from GM storage by default', async () => {
    mounted = await mountFixture()
    const ruleList = createWcsRuleList()
    upsertWcsSubscription({
      sourceUrl: 'https://rules.example.org/rules.json',
      enabled: true,
      id: ruleList.meta.id,
      version: ruleList.meta.version,
      sha256: 'a'.repeat(64),
      ruleList,
      updatedAt: Date.now(),
    })
    addFixture()
    const { starts } = installFakeRenderer(mounted.controller)

    mounted.controller.toggleTranslate()
    await wait(40)

    expect(starts[0]?.mode).toBe('custom')
    expect(starts[0]?.includeElements).toEqual([
      document.querySelector('#wcs-fixture h1'),
      document.querySelector('#wcs-fixture article'),
    ])
  })

  it('passes WCS excluded elements to the resolved scope excludeElements', async () => {
    const ruleList = createWcsRuleList()
    ;(ruleList.rules.find(rule => rule.name === 'article') as any).exclude = [
      { name: 'ad-css', type: 'css', value: '.ad' },
    ]
    mounted = await mountFixture({}, { wcsRuleLists: [ruleList] })
    addFixture()
    const { starts } = installFakeRenderer(mounted.controller)

    mounted.controller.toggleTranslate()
    await wait(40)

    expect(starts[0]?.mode).toBe('custom')
    expect(starts[0]?.excludeElements).toContain(document.querySelector('#wcs-fixture .ad'))
  })

  it('auto refreshes only enabled subscriptions whose update interval is due', async () => {
    mounted = await mountFixture({}, { wcsRuleLists: [] })
    const now = Date.now()
    mounted.controller.state.wcsRules = {
      ...mounted.controller.state.wcsRules,
      subscriptions: [
        {
          sourceUrl: 'https://rules.example.org/due.json',
          enabled: true,
          updateInterval: 1,
          updatedAt: now - 120_000,
        },
        {
          sourceUrl: 'https://rules.example.org/fresh.json',
          enabled: true,
          updateInterval: 60,
          updatedAt: now,
        },
        {
          sourceUrl: 'https://rules.example.org/disabled.json',
          enabled: false,
          updateInterval: 1,
          updatedAt: now - 120_000,
        },
      ],
      error: '',
    }
    await mounted.controller.checkWcsAutoRefresh(now)
    expect(mounted.controller.state.wcsRules.subscriptions[0]?.updatedAt).toBe(now - 120_000)
    expect(mounted.controller.state.wcsRules.error).toContain('fetch-failed')
  })

  it('resolves built-in GitHub README rule', () => {
    document.body.innerHTML = `
      <article class="markdown-body">
        <h1>Chrome Translate</h1>
        <p>Hello GitHub</p>
      </article>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://github.com/lete114/chrome-translate',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.wcs?.matchId).toBe('github')
    expect(resolution.includeElements).toContain(document.querySelector('article.markdown-body'))
  })

  it('resolves built-in GitHub issue title and discussion body rules', () => {
    document.body.innerHTML = `
      <h1 data-component="Heading"><span>Run each test in its own iframe</span></h1>
      <div class="comment-body markdown-body"><p>Issue body</p></div>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://github.com/facebook/react/issues/1',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.wcs?.matchId).toBe('github')
    expect(resolution.includeElements).toHaveLength(2)
    expect(resolution.includeElements).toEqual(expect.arrayContaining([
      document.querySelector('h1[data-component="Heading"]'),
      document.querySelector('.comment-body.markdown-body'),
    ]))
  })
})
