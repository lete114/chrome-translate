import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildElementLabel,
  buildWcsLocators,
  isStableClass,
  isStableId,
  normalizeIncludeElement,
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
    const locators = buildWcsLocators(el)

    expect(locators).not.toBeNull()
    expect(locators![0]).toEqual({ name: 'primary', type: 'css', value: '#article-main' })
    expect(locators!.every(locator => locator.type === 'css')).toBe(true)
    expect(isStableId('article-main')).toBe(true)
    expect(isStableId(':r1:')).toBe(false)
    expect(isStableId('12345')).toBe(false)
    expect(isStableId('550e8400-e29b-41d4-a716-446655440000')).toBe(false)
    expect(isStableId('a1b2c3d4e5f6')).toBe(false)
  })

  it('does not use an unstable id in the generated selector', () => {
    document.body.innerHTML = '<article id=":r1:"><p>Text</p></article>'
    const el = document.querySelector('article')!
    const locators = buildWcsLocators(el)!
    const primary = locators[0]!

    expect(primary.value).not.toContain(':r1:')
    expect(document.querySelectorAll(primary.value)).toHaveLength(1)
    expect(document.querySelector(primary.value)).toBe(el)
  })

  it('uses a unique data-testid and escapes attribute values', () => {
    document.body.innerHTML = '<div><section data-testid=\'hero"1\\2\'><p>Text</p></section></div>'
    const el = document.querySelector('section')!
    const locators = buildWcsLocators(el)!
    const primary = locators[0]!

    expect(primary.value.startsWith('[data-testid=')).toBe(true)
    expect(document.querySelectorAll(primary.value)).toHaveLength(1)
    expect(document.querySelector(primary.value)).toBe(el)
  })

  it('builds selectors from stable classes and filters hashed classes', () => {
    document.body.innerHTML = '<div class="css-1a2b3c sc-abc"><article class="article-body">Text</article></div>'
    const el = document.querySelector('article')!
    const locators = buildWcsLocators(el)!

    expect(locators[0]!.value).toBe('article.article-body')
    expect(isStableClass('article-body')).toBe(true)
    expect(isStableClass('css-1a2b3c')).toBe(false)
    expect(isStableClass('sc-abc')).toBe(false)
    expect(isStableClass('Card_root__a1b2c3')).toBe(false)

    document.body.innerHTML = '<div class="css-1a2b3c sc-abc">Only hashed</div>'
    const hashed = document.querySelector('div')!
    const hashedLocators = buildWcsLocators(hashed)!
    expect(hashedLocators[0]!.value).not.toContain('css-1a2b3c')
    expect(hashedLocators[0]!.value).not.toContain('sc-abc')
  })

  it('falls back to nth-of-type when duplicate siblings cannot be distinguished by class', () => {
    document.body.innerHTML = '<main><div class="card">first</div><div class="card">second</div></main>'
    const second = document.querySelectorAll('div.card')[1]!
    const locators = buildWcsLocators(second)!
    const primary = locators[0]!

    expect(primary.value).toContain(':nth-of-type(2)')
    expect(document.querySelectorAll(primary.value)).toHaveLength(1)
    expect(document.querySelector(primary.value)).toBe(second)
  })

  it('returns ordered primary and fallback locators', () => {
    document.body.innerHTML = '<main><article id="post" class="article-body"><p>Text</p></article></main>'
    const el = document.querySelector('article')!
    const locators = buildWcsLocators(el)!

    expect(locators.length).toBeGreaterThan(1)
    expect(locators.map(locator => locator.name)).toEqual(['primary', 'fallback-1', ...locators.slice(2).map((_, index) => `fallback-${index + 2}`)])
    expect(new Set(locators.map(locator => locator.value)).size).toBe(locators.length)
  })

  it('builds root-relative locators for shadow DOM elements without stable hints', () => {
    const host = document.createElement('div')
    host.id = 'shadow-host'
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<div><span><em>Text</em></span></div>'
    document.body.appendChild(host)
    const em = shadow.querySelector('em')!
    const locators = buildWcsLocators(em)
    expect(locators).not.toBeNull()
    expect(shadow.querySelectorAll(locators![0]!.value)).toHaveLength(1)
    expect(shadow.querySelector(locators![0]!.value)).toBe(em)
    host.remove()
  })

  it('builds locators for deeply nested elements beyond twelve levels', () => {
    const host = document.createElement('div')
    host.id = 'deep-host'
    const shadow = host.attachShadow({ mode: 'open' })
    let html = '<span>Deep text</span>'
    for (let i = 0; i < 20; i++) {
      html = `<div>${html}</div>`
    }
    shadow.innerHTML = html
    document.body.appendChild(host)
    const span = shadow.querySelector('span')!
    const locators = buildWcsLocators(span)
    expect(locators).not.toBeNull()
    expect(shadow.querySelectorAll(locators![0]!.value)).toHaveLength(1)
    expect(shadow.querySelector(locators![0]!.value)).toBe(span)

    document.body.innerHTML = html
    const mainSpan = document.querySelector('span')!
    const mainLocators = buildWcsLocators(mainSpan)
    expect(mainLocators).not.toBeNull()
    expect(document.querySelectorAll(mainLocators![0]!.value)).toHaveLength(1)
    expect(document.querySelector(mainLocators![0]!.value)).toBe(mainSpan)
    host.remove()
  })

  it('returns null for detached elements', () => {
    const el = document.createElement('article')
    expect(buildWcsLocators(el)).toBeNull()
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
