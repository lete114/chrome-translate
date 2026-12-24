import type { RuleList } from '@web-content-scope/core'
import type { AppController } from '../../src/ui/controller'
import { evaluatePage, validateRuleList } from '@web-content-scope/core'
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

  it('keeps the built-in rule list at version 1.0.0 and registers all site rules', () => {
    const validation = validateRuleList(builtinRuleList as RuleList)
    expect(validation.valid).toBe(true)
    expect(builtinRuleList.meta.version).toBe('1.0.0')
    expect(builtinRuleList.matches.map(match => match.id)).toEqual([
      'github',
      'wikipedia',
      'stackexchange',
      'hackernews',
      'reddit-post',
      'reddit-list',
      'reddit-old',
      'youtube',
    ])
    const matchIds = new Set(builtinRuleList.matches.map(match => match.id))
    expect(builtinRuleList.rules.every(rule => matchIds.has(rule.match))).toBe(true)
  })

  it('falls back to whole-page scope for sites without built-in rules', () => {
    document.body.innerHTML = '<main><h1>Example title</h1><p>Example body</p></main>'
    const resolution = resolveTranslationScope({
      document,
      url: 'https://example.com/article',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('all')
    expect(resolution.mode).toBe('all')
    expect(resolution.includeElements).toEqual([document.body])
  })

  it('resolves built-in Wikipedia title and content with UI/formula exclusions', () => {
    document.body.innerHTML = `
      <h1 id="firstHeading" class="firstHeading mw-first-heading">Web browser</h1>
      <div id="bodyContent">
        <div id="mw-content-text">
          <p>Article body</p>
          <span class="mw-editsection">[edit]</span>
          <span class="mw-cite-backlink">^</span>
          <div class="navbox">Navigation box</div>
          <span class="mwe-math-element">x + y</span>
          <span class="chemf">H2O</span>
        </div>
      </div>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://en.wikipedia.org/wiki/Web_browser',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.wcs?.matchId).toBe('wikipedia')
    expect(resolution.includeElements).toEqual([
      document.querySelector('#firstHeading'),
      document.querySelector('#mw-content-text'),
    ])
    expect(resolution.excludeElements).toEqual(expect.arrayContaining([
      document.querySelector('.mw-editsection'),
      document.querySelector('.mw-cite-backlink'),
      document.querySelector('.navbox'),
      document.querySelector('.mwe-math-element'),
      document.querySelector('.chemf'),
    ]))
  })

  it('resolves Stack Overflow title, post bodies, and comments without UI metadata', () => {
    document.body.innerHTML = `
      <div id="question-header"><h1 class="question-header-title">Question title</h1></div>
      <div class="votecell">27550</div>
      <div class="post-taglist">java</div>
      <div id="question"><div class="s-prose js-post-body"><p>Question body</p></div></div>
      <div class="answer"><div class="s-prose js-post-body"><p>Answer body</p></div></div>
      <div class="comments">
        <span class="comment-copy">Comment text</span>
        <a class="comment-user">User</a>
        <span class="comment-date">Commented today</span>
      </div>
      <div class="js-post-menu">Share</div>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://stackoverflow.com/questions/1/example',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.wcs?.matchId).toBe('stackexchange')
    expect(resolution.includeElements).toEqual([
      document.querySelector('#question-header h1'),
      document.querySelector('#question .js-post-body'),
      document.querySelector('.answer .js-post-body'),
      document.querySelector('.comment-copy'),
    ])
    expect(resolution.includeElements).not.toContain(document.querySelector('.comment-user'))
    expect(resolution.includeElements).not.toContain(document.querySelector('.comment-date'))
    expect(resolution.includeElements).not.toContain(document.querySelector('.votecell'))
    expect(resolution.includeElements).not.toContain(document.querySelector('.post-taglist'))
  })

  it('resolves Hacker News item titles, self text, and comments without metadata', () => {
    document.body.innerHTML = `
      <table class="fatitem">
        <tr><td><span class="titleline"><a href="https://example.com">Story title</a></span></td></tr>
      </table>
      <div class="toptext"><p>Ask HN body</p></div>
      <div class="comment">
        <span class="comhead">user on Oct 9</span>
        <div class="commtext c00">Comment body</div>
        <div class="reply">reply</div>
      </div>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://news.ycombinator.com/item?id=51032133',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.wcs?.matchId).toBe('hackernews')
    expect(resolution.includeElements).toEqual([
      document.querySelector('.fatitem .titleline > a'),
      document.querySelector('.toptext'),
      document.querySelector('.commtext'),
    ])
    expect(resolution.includeElements).not.toContain(document.querySelector('.comhead'))
    expect(resolution.includeElements).not.toContain(document.querySelector('.reply'))
  })

  it('resolves Hacker News list story titles without page metadata', () => {
    document.body.innerHTML = `
      <table>
        <tr class="athing"><td><span class="titleline"><a href="https://a.example">First story</a></span></td></tr>
        <tr class="athing"><td><span class="titleline"><a href="https://b.example">Second story</a></span></td></tr>
      </table>
      <span class="subtext">313 comments</span>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://news.ycombinator.com/',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.wcs?.matchId).toBe('hackernews')
    expect(resolution.includeElements).toEqual([
      document.querySelectorAll('.titleline > a')[0],
      document.querySelectorAll('.titleline > a')[1],
    ])
    expect(resolution.includeElements).not.toContain(document.querySelector('.subtext'))
  })

  it('resolves new Reddit post title, body, and comments while leaving UI metadata out', () => {
    document.body.innerHTML = `
      <h1 slot="title" id="post-title-t3_1ys2dta">Reddit post title</h1>
      <div slot="text-body"><div class="md"><p>Post body</p></div></div>
      <shreddit-comment>
        <div class="md" slot="comment"><p>Comment body</p></div>
        <span slot="commentMeta">user</span>
        <shreddit-comment-action-row>actions</shreddit-comment-action-row>
      </shreddit-comment>
      <a slot="title" href="https://www.reddit.com/r/programming/comments/1yscqgx/">Recommended post</a>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://www.reddit.com/r/AskReddit/comments/1ys2dta/example/',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.wcs?.matchId).toBe('reddit-post')
    expect(resolution.includeElements).toEqual([
      document.querySelector('h1[slot="title"]'),
      document.querySelector('[slot="text-body"]'),
      document.querySelector('.md[slot="comment"]'),
    ])
    expect(resolution.includeElements).not.toContain(document.querySelector('a[slot="title"]'))
    expect(resolution.includeElements).not.toContain(document.querySelector('[slot="commentMeta"]'))
  })

  it('resolves Reddit list titles and old Reddit content', () => {
    document.body.innerHTML = `
      <h1>r/programming</h1>
      <a slot="title" href="https://www.reddit.com/r/programming/comments/1yscqgx/">History of lambda syntax</a>
      <shreddit-post-id>1yscqgx</shreddit-post-id>
    `
    const listResolution = resolveTranslationScope({
      document,
      url: 'https://www.reddit.com/r/programming/',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(listResolution.source).toBe('wcs')
    expect(listResolution.wcs?.matchId).toBe('reddit-list')
    expect(listResolution.includeElements).toEqual([document.querySelector('a[slot="title"]')])

    document.body.innerHTML = `
      <p class="title"><a class="title may-blank" href="https://example.com">Old Reddit title</a></p>
      <div class="usertext-body"><div class="md"><p>Old Reddit comment</p></div></div>
      <span class="comhead">user</span>
    `
    const oldResolution = resolveTranslationScope({
      document,
      url: 'https://old.reddit.com/r/programming/comments/1yscqgx/history_of_lambda_syntax/',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(oldResolution.source).toBe('wcs')
    expect(oldResolution.wcs?.matchId).toBe('reddit-old')
    expect(oldResolution.includeElements).toEqual([
      document.querySelector('a.title'),
      document.querySelector('.usertext-body .md'),
    ])
  })

  it('resolves YouTube title, description, comments, and related titles without player UI', () => {
    document.body.innerHTML = `
      <ytd-watch-metadata>
        <h1 class="style-scope ytd-watch-metadata"><yt-formatted-string>Video title</yt-formatted-string></h1>
        <div id="description-inline-expander">
          <span>The official video description</span>
          <button>Show more</button>
        </div>
      </ytd-watch-metadata>
      <div id="comments">
        <ytd-comment-view-model>
          <yt-attributed-string slot="content">Comment text</yt-attributed-string>
        </ytd-comment-view-model>
      </div>
      <div class="ytLockupMetadataViewModelTitle">Related video title</div>
      <div id="metadata-line">1M views</div>
      <ytd-comment-action-buttons-renderer>Like</ytd-comment-action-buttons-renderer>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.wcs?.matchId).toBe('youtube')
    expect(resolution.includeElements).toEqual([
      document.querySelector('ytd-watch-metadata h1 yt-formatted-string'),
      document.querySelector('#description-inline-expander'),
      document.querySelector('yt-attributed-string[slot="content"]'),
      document.querySelector('.ytLockupMetadataViewModelTitle'),
    ])
    expect(resolution.excludeElements).toContain(document.querySelector('#description-inline-expander button'))
    expect(resolution.includeElements).not.toContain(document.querySelector('#metadata-line'))
    expect(resolution.includeElements).not.toContain(document.querySelector('ytd-comment-action-buttons-renderer'))
  })

  it('resolves built-in GitHub README rule', () => {
    document.body.innerHTML = `
      <article class="markdown-body entry-content">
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
    expect(resolution.includeElements).toEqual([document.querySelector('article.markdown-body')])
  })

  it('resolves all GitHub markdown containers when article and comment bodies coexist', () => {
    document.body.innerHTML = `
      <article class="markdown-body"><p>Issue body</p></article>
      <div class="markdown-body"><p>Issue comment</p></div>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://github.com/facebook/react/issues/1000',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.includeElements).toEqual([
      document.querySelector('article.markdown-body'),
      document.querySelector('div.markdown-body'),
    ])
  })

  it('resolves new GitHub issue titles and markdown bodies without using body headings as titles', () => {
    document.body.innerHTML = `
      <h1 data-component="PH_Title"><span>Issue title</span></h1>
      <div class="markdown-body"><p>Issue body</p></div>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://github.com/facebook/react/issues/1000',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.includeElements).toEqual([
      document.querySelector('h1[data-component="PH_Title"]'),
      document.querySelector('.markdown-body'),
    ])

    document.body.innerHTML = `
      <article class="markdown-body"><h1>Body heading</h1><p>Body text</p></article>
    `
    const evaluation = evaluatePage(builtinRuleList as RuleList, {
      url: 'https://github.com/facebook/react/issues/1000',
      document,
    })
    const titleResult = evaluation.results.find(result => result.name === 'github-title')
    expect(titleResult?.status).toBe('not-found')
  })

  it('resolves GitHub pull request titles and comments', () => {
    document.body.innerHTML = `
      <h1 data-component="Heading"><span>Pull request title</span></h1>
      <div class="comment-body markdown-body"><p>Review comment</p></div>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://github.com/react/react/pull/1',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.includeElements).toEqual([
      document.querySelector('h1[data-component="Heading"]'),
      document.querySelector('.markdown-body'),
    ])
  })

  it('resolves GitHub discussion titles and markdown bodies', () => {
    document.body.innerHTML = `
      <h1 class="gh-header-title"><span>Discussion title</span></h1>
      <div class="markdown-body"><p>Discussion post</p></div>
    `
    const resolution = resolveTranslationScope({
      document,
      url: 'https://github.com/orgs/community/discussions/1',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.includeElements).toEqual([
      document.querySelector('h1.gh-header-title'),
      document.querySelector('.markdown-body'),
    ])
  })

  it('resolves GitHub wiki content and excludes its custom sidebar', () => {
    document.body.innerHTML = `
      <h1 class="gh-header-title">Home</h1>
      <div class="markdown-body"><p>Wiki content</p></div>
      <div class="Box-body markdown-body wiki-custom-sidebar"><p>Wiki navigation</p></div>
    `
    const sidebar = document.querySelector('.wiki-custom-sidebar')
    const resolution = resolveTranslationScope({
      document,
      url: 'https://github.com/microsoft/vscode/wiki',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.includeElements).toEqual([
      document.querySelector('h1.gh-header-title'),
      document.querySelector('.markdown-body:not(.wiki-custom-sidebar)'),
    ])
    expect(resolution.includeElements).not.toContain(sidebar)
    expect(resolution.excludeElements).toContain(sidebar)
  })

  it('resolves GitHub issue, pull request, and discussion list titles', () => {
    document.body.innerHTML = `
      <h3><a data-testid="issue-listitem-title-link" href="/react/react/issues/1">Issue list title</a></h3>
      <h3><a data-testid="listitem-title-link" href="/react/react/pull/2">Pull request list title</a></h3>
      <h3><a class="discussion-title" href="/orgs/community/discussions/3">Discussion title</a></h3>
      <h3><a class="markdown-title" href="/orgs/community/discussions/4">Another discussion title</a></h3>
    `
    const titles = [...document.querySelectorAll('h3 a')]
    const resolution = resolveTranslationScope({
      document,
      url: 'https://github.com/react/react/issues',
      wcsRuleLists: [builtinRuleList as RuleList],
    })

    expect(resolution.source).toBe('wcs')
    expect(resolution.includeElements).toEqual(titles)
  })
})
