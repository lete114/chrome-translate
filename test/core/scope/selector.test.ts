import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildElementLabel,
  buildLocator,
  isStableClass,
  isStableId,
  normalizeIncludeElement,
  resolveLocator,
  scoreFingerprint,
} from '../../../src/core/scope/selector'

describe('scope selector', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('prefers a unique stable id and skips unstable ids', () => {
    document.body.innerHTML = '<main><article id="article-main"><p>Text</p></article></main>'
    const el = document.querySelector('#article-main')!
    const locator = buildLocator(el)

    expect(locator).not.toBeNull()
    expect(locator!.selector).toBe('#article-main')
    expect(locator!.fingerprint.tag).toBe('article')
    expect(locator!.fingerprint.id).toBe('article-main')
    expect(isStableId('article-main')).toBe(true)
    expect(isStableId(':r1:')).toBe(false)
    expect(isStableId('12345')).toBe(false)
    expect(isStableId('550e8400-e29b-41d4-a716-446655440000')).toBe(false)
    expect(isStableId('a1b2c3d4e5f6')).toBe(false)
  })

  it('does not use an unstable id in the generated selector', () => {
    document.body.innerHTML = '<article id=":r1:"><p>Text</p></article>'
    const el = document.querySelector('article')!
    const locator = buildLocator(el)!

    expect(locator.selector).not.toContain(':r1:')
    expect(document.querySelectorAll(locator.selector)).toHaveLength(1)
    expect(document.querySelector(locator.selector)).toBe(el)
  })

  it('uses a unique data-testid and escapes attribute values', () => {
    document.body.innerHTML = '<div><section data-testid=\'hero"1\\2\'><p>Text</p></section></div>'
    const el = document.querySelector('section')!
    const locator = buildLocator(el)!

    expect(locator.selector.startsWith('[data-testid=')).toBe(true)
    expect(locator.fingerprint.testId).toBe('hero"1\\2')
    expect(document.querySelectorAll(locator.selector)).toHaveLength(1)
    expect(document.querySelector(locator.selector)).toBe(el)
  })

  it('builds selectors from stable classes and filters hashed classes', () => {
    document.body.innerHTML = '<div class="css-1a2b3c sc-abc"><article class="article-body">Text</article></div>'
    const el = document.querySelector('article')!
    const locator = buildLocator(el)!

    expect(locator.selector).toBe('article.article-body')
    expect(locator.fingerprint.classes).toEqual(['article-body'])
    expect(isStableClass('article-body')).toBe(true)
    expect(isStableClass('css-1a2b3c')).toBe(false)
    expect(isStableClass('sc-abc')).toBe(false)
    expect(isStableClass('Card_root__a1b2c3')).toBe(false)

    document.body.innerHTML = '<div class="css-1a2b3c sc-abc">Only hashed</div>'
    const hashed = document.querySelector('div')!
    const hashedLocator = buildLocator(hashed)!
    expect(hashedLocator.selector).not.toContain('css-1a2b3c')
    expect(hashedLocator.selector).not.toContain('sc-abc')
  })

  it('falls back to nth-of-type when duplicate siblings cannot be distinguished by class', () => {
    document.body.innerHTML = '<main><div class="card">first</div><div class="card">second</div></main>'
    const second = document.querySelectorAll('div.card')[1]!
    const locator = buildLocator(second)!

    expect(locator.selector).toContain(':nth-of-type(2)')
    expect(document.querySelectorAll(locator.selector)).toHaveLength(1)
    expect(document.querySelector(locator.selector)).toBe(second)
  })

  it('resolves ok, moved, ambiguous, lost and invalid selectors', () => {
    document.body.innerHTML = '<article id="original" class="post"><p>Hello</p></article>'
    const original = document.querySelector('article')!
    const locator = buildLocator(original)!
    expect(resolveLocator(locator).status).toBe('ok')
    expect(resolveLocator(locator).element).toBe(original)
    expect(scoreFingerprint(original, locator.fingerprint)).toBeGreaterThanOrEqual(0.7)

    document.body.innerHTML = '<section id="original" class="other"><p>Hello</p></section>'
    const moved = resolveLocator(locator)
    expect(moved.status).toBe('moved')
    expect(moved.score).toBe(0)

    document.body.innerHTML = '<p class="dup">one</p><p class="dup">two</p>'
    expect(resolveLocator({ selector: '.dup', fingerprint: { tag: 'p' } }).status).toBe('ambiguous')
    expect(resolveLocator({ selector: '.missing', fingerprint: { tag: 'p' } }).status).toBe('lost')
    expect(resolveLocator({ selector: 'div[', fingerprint: { tag: 'div' } }).status).toBe('invalid-selector')
  })

  it('tries fallback selectors when the primary selector no longer matches', () => {
    document.body.innerHTML = '<article class="post fallback">Text</article>'
    const el = document.querySelector('article')!
    const result = resolveLocator({
      selector: '#gone',
      fallbacks: ['article.post.fallback'],
      fingerprint: { tag: 'article' },
    })

    expect(result.status).toBe('ok')
    expect(result.element).toBe(el)
  })

  it('reports ambiguous when the primary selector matches multiple elements even if a fallback is unique', () => {
    document.body.innerHTML = '<article id="target" class="post">A</article>'
    const el = document.querySelector('#target')!
    const locator = buildLocator(el)!
    expect(locator.fallbacks?.length).toBeGreaterThan(0)

    document.body.innerHTML = '<article id="target" class="post">A</article><article id="target" class="post">B</article>'
    expect(resolveLocator(locator).status).toBe('ambiguous')
  })

  it('normalizes inline include targets to the nearest block container', () => {
    document.body.innerHTML = '<article><div class="content"><p><span id="inline">Text</span></p></div></article>'
    const span = document.querySelector('#inline')!
    const p = span.closest('p')!
    const div = document.querySelector('div')!
    const article = document.querySelector('article')!

    expect(normalizeIncludeElement(span)).toBe(p)
    expect(normalizeIncludeElement(p)).toBe(p)
    expect(normalizeIncludeElement(div)).toBe(div)
    expect(normalizeIncludeElement(article)).toBe(article)
    expect(normalizeIncludeElement(document.body)).toBe(document.body)
  })

  it('builds concise labels for the inspector and settings list', () => {
    document.body.innerHTML = '<article id="main"><p>Hello</p><div class="content">Body</div></article>'
    expect(buildElementLabel(document.querySelector('article')!)).toBe('article#main')
    expect(buildElementLabel(document.querySelector('p')!)).toBe('p "Hello"')
    expect(buildElementLabel(document.querySelector('div')!)).toBe('div.content')
  })
})
