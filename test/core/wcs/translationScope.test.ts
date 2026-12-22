import type { Rule, RuleList } from '@web-content-scope/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isElementInScope, resolveTranslationScope } from '../../../src/core/wcs/translationScope'

const url = 'https://example.com/blog/post'

function subscriptionList(id: string, rules: Rule[]): RuleList {
  return {
    format: 'wcs/1.0-draft',
    meta: { id, version: '1.0.0' },
    matches: [{ id: 'example', include: [{ protocol: 'https', hostname: 'example.com', pathname: '/blog/post' }] }],
    rules: rules.map(rule => ({ ...rule, match: 'example' })),
  }
}

function matchRule(name: string, semantics: string[], selector: string, extra: Partial<Rule> = {}): Rule {
  return {
    name,
    match: '',
    semantics,
    locators: [{ name: 'primary', type: 'css', value: selector }],
    ...extra,
  } as Rule
}

function excludeRule(name: string, selector: string): Rule {
  return {
    name,
    match: '',
    type: 'exclude',
    locators: [{ name: 'primary', type: 'css', value: selector }],
  } as Rule
}

describe('translation scope resolution', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <nav id="nav">Nav</nav>
      <main id="main">
        <article id="post"><p>Post</p><aside id="ad">Ad</aside></article>
      </main>
      <aside id="sidebar">Side</aside>
    `
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('selects subscription rules by translation semantics profile and skips excluded semantics', () => {
    const list = subscriptionList('org.example.rules', [
      matchRule('article', ['article'], '#post'),
      matchRule('nav', ['navigation'], '#nav'),
      matchRule('mixed', ['article', 'navigation'], '#main'),
    ])
    const scope = resolveTranslationScope({ url, document, wcsRuleLists: [list] })
    expect(scope.source).toBe('wcs')
    expect(scope.mode).toBe('custom')
    expect(scope.includeElements).toEqual([document.querySelector('#post')])
    expect(scope.status).toBe('ok')
    expect(scope.wcs?.ruleListId).toBe('org.example.rules')
    expect(scope.wcs?.matchId).toBe('example')
  })

  it('unions selected rules across multiple subscription RuleLists', () => {
    const first = subscriptionList('org.example.one', [matchRule('article', ['article'], '#post')])
    const second = subscriptionList('org.example.two', [matchRule('title', ['document-title'], '#main')])
    const scope = resolveTranslationScope({ url, document, wcsRuleLists: [first, second] })
    expect(scope.source).toBe('wcs')
    expect(scope.includeElements).toEqual([document.querySelector('#main')])
    expect(scope.includeElements).toHaveLength(1)
  })

  it('applies subscription type exclude rules and rule.exclude with exclude precedence', () => {
    const subscription = subscriptionList('org.example.rules', [
      matchRule('main', ['main-content'], '#main', {
        exclude: [{ name: 'primary', type: 'css', value: '#ad' }],
      } as Partial<Rule>),
      excludeRule('sub-ex', '#sidebar'),
    ])
    const scope = resolveTranslationScope({ url, document, wcsRuleLists: [subscription] })
    expect(scope.source).toBe('wcs')
    expect(scope.includeElements).toEqual([document.querySelector('#main')])
    expect(scope.excludeElements).toHaveLength(2)
    expect(scope.excludeElements).toContain(document.querySelector('#ad'))
    expect(scope.excludeElements).toContain(document.querySelector('#sidebar'))
    expect(isElementInScope(document.querySelector('#ad')!, scope)).toBe(false)
    expect(isElementInScope(document.querySelector('#post')!, scope)).toBe(true)
  })

  it('removes an include root when a page-level exclude is its ancestor or itself', () => {
    const subscription = subscriptionList('org.example.rules', [
      matchRule('article', ['article'], '#post'),
      excludeRule('sub-ex', '#main'),
    ])
    const scope = resolveTranslationScope({ url, document, wcsRuleLists: [subscription] })
    expect(scope.includeElements).toEqual([])
  })

  it('falls back to whole body when no subscription rule matches', () => {
    const scope = resolveTranslationScope({ url, document, wcsRuleLists: [] })
    expect(scope.source).toBe('all')
    expect(scope.mode).toBe('all')
    expect(scope.includeElements).toEqual([document.body])
    expect(scope.excludeElements).toEqual([])
    expect(isElementInScope(document.querySelector('#post')!, scope)).toBe(true)
  })

  it('falls back to whole body when subscription exists but has no matching rule', () => {
    const subscription = subscriptionList('org.example.rules', [
      matchRule('nav', ['navigation'], '#nav'),
    ])
    const scope = resolveTranslationScope({ url, document, wcsRuleLists: [subscription] })
    expect(scope.source).toBe('all')
    expect(scope.includeElements).toEqual([document.body])
  })

  it('returns partial when a selected subscription rule is invalid', () => {
    const subscription = subscriptionList('org.example.rules', [
      matchRule('article', ['article'], '#post'),
      matchRule('broken', ['article'], 'div['),
    ])
    const scope = resolveTranslationScope({ url, document, wcsRuleLists: [subscription] })
    expect(scope.status).toBe('partial')
    expect(scope.includeElements).toEqual([document.querySelector('#post')])
  })

  it('returns partial when a subscription exclude rule is invalid', () => {
    const subscription = subscriptionList('org.example.rules', [
      matchRule('article', ['article'], '#post'),
      {
        name: 'broken-ex',
        match: '',
        type: 'exclude',
        locators: [{ name: 'primary', type: 'css', value: 'div[' }],
      } as Rule,
    ])
    const scope = resolveTranslationScope({ url, document, wcsRuleLists: [subscription] })
    expect(scope.status).toBe('partial')
  })
})
