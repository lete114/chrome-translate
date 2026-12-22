import type { RuleList } from '@web-content-scope/core'
import { evaluatePage } from '@web-content-scope/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

function createRuleList(): RuleList {
  return {
    format: 'wcs/1.0-draft',
    meta: {
      id: 'org.example.rules',
      version: '1.0.0',
      title: 'Example Rule List',
    },
    matches: [
      {
        id: 'example',
        include: [{ protocol: 'https', hostname: 'example.org', pathname: '/story/*' }],
      },
    ],
    rules: [
      {
        name: 'article-title',
        match: 'example',
        semantics: ['document-title'],
        locators: [
          { name: 'title-missing', type: 'css', value: '.missing' },
          { name: 'title-fallback', type: 'css', value: 'h1.title' },
        ],
      },
      {
        name: 'article',
        match: 'example',
        semantics: ['article'],
        locators: [{ name: 'body-css', type: 'css', value: 'article.content' }],
      },
      {
        name: 'navigation',
        match: 'example',
        semantics: ['navigation'],
        locators: [{ name: 'nav-css', type: 'css', value: 'nav' }],
      },
    ],
  }
}

describe('wcs evaluate integration', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('matches URL and returns per-rule results', () => {
    document.body.innerHTML = `
      <nav>Navigation</nav>
      <h1 class="title">Article title</h1>
      <article class="content"><p>Article body</p></article>
    `
    const result = evaluatePage(createRuleList(), {
      url: 'https://example.org/story/123',
      document,
    })

    expect(result.valid).toBe(true)
    expect(result.match_id).toBe('example')
    expect(result.results.map(item => `${item.name}:${item.status}`)).toEqual([
      'article-title:matched',
      'article:matched',
      'navigation:matched',
    ])
    expect(result.elements_by_rule.get('article-title')).toEqual([document.querySelector('h1.title')])
    expect(result.elements_by_rule.get('article')).toEqual([document.querySelector('article.content')])
    expect(result.results.find(item => item.name === 'article-title')?.matched_locator).toBe('title-fallback')
  })

  it('returns no match_id and empty results for non-matching URLs', () => {
    const result = evaluatePage(createRuleList(), {
      url: 'https://other.org/story/123',
      document,
    })

    expect(result.valid).toBe(true)
    expect(result.match_id).toBeUndefined()
    expect(result.results).toEqual([])
  })

  it('resolves a shadow context chain and matches content inside it', () => {
    document.body.innerHTML = '<div id="comments-host"></div>'
    const host = document.querySelector('#comments-host') as HTMLElement
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<div class="comment-body">Shadow comment</div>'

    const ruleList = createRuleList()
    ruleList.rules = [
      {
        name: 'comments',
        match: 'example',
        semantics: ['comments'],
        context: [
          {
            type: 'shadow',
            find: [{ name: 'host-css', type: 'css', value: '#comments-host' }],
          },
        ],
        locators: [{ name: 'comment-css', type: 'css', value: '.comment-body' }],
      },
    ]

    const result = evaluatePage(ruleList, {
      url: 'https://example.org/story/123',
      document,
    })

    expect(result.valid).toBe(true)
    expect(result.results.find(item => item.name === 'comments')?.status).toBe('matched')
    const matched = result.elements_by_rule.get('comments')?.[0]
    expect(matched?.textContent).toBe('Shadow comment')
  })

  it('returns element-level excluded elements inside matched elements', () => {
    document.body.innerHTML = `
      <article class="profile">
        <p class="description">Description</p>
        <span class="username">Alice</span>
      </article>
    `
    const ruleList = createRuleList()
    ruleList.rules = [
      {
        name: 'profile',
        match: 'example',
        semantics: ['main-content'],
        locators: [{ name: 'profile-css', type: 'css', value: '.profile' }],
        exclude: [{ name: 'username-css', type: 'css', value: '.username' }],
      },
    ]

    const result = evaluatePage(ruleList, {
      url: 'https://example.org/story/123',
      document,
    })

    expect(result.results[0]).toMatchObject({ name: 'profile', status: 'matched', matched_count: 1 })
    expect(result.elements_by_rule.get('profile')).toEqual([document.querySelector('article.profile')])
    expect(result.excluded_by_rule.get('profile')).toEqual([document.querySelector('.username')])
  })

  it('rejects invalid semantics', () => {
    const invalid = createRuleList()
    invalid.rules[0]!.semantics = ['Article']
    const result = evaluatePage(invalid, {
      url: 'https://example.org/story/123',
      document,
    })
    expect(result.valid).toBe(false)
    expect(result.diagnostics.some(item => item.code === 'invalid-semantic')).toBe(true)
  })
})
