import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScopeRule, createScopeEntry, resolveScope } from '../../../src/core/scope/rule'
import { buildLocator } from '../../../src/core/scope/selector'
import {
  deleteScopeRule,
  getCurrentScopeKey,
  loadScopeRule,
  loadScopeRuleStore,
  MAX_SCOPE_RULES,
  saveScopeRule,
} from '../../../src/core/scope/store'
import { STORAGE_SCOPE_RULES_KEY } from '../../../src/utils/constant'
import { GM_getValue, GM_setValue, resetGM } from '../../mocks/gm'

function sampleRule(key: string, mode: 'all' | 'custom' = 'all') {
  const rule = createEmptyScopeRule(key)
  if (mode === 'custom') {
    rule.mode = 'custom'
    rule.include = [createScopeEntry({ selector: '#article', fingerprint: { tag: 'article' } }, 'article')]
  }
  return rule
}

describe('scope rule store', () => {
  beforeEach(() => {
    resetGM()
    document.body.innerHTML = '<article id="article"><p>Text</p></article>'
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('derives the scope key from exact host and falls back to protocol', () => {
    expect(getCurrentScopeKey({ host: 'www.example.com:8080', protocol: 'https:' } as Location)).toBe('www.example.com:8080')
    expect(getCurrentScopeKey({ host: '', protocol: 'file:' } as Location)).toBe('file:')
  })

  it('saves, loads and deletes rules independently from config storage', () => {
    GM_setValue('ct-config', { theme: 'dark' })
    const saved = saveScopeRule(sampleRule('www.example.com', 'custom'))

    expect(saved.key).toBe('www.example.com')
    expect(loadScopeRule('www.example.com').include[0]?.locator.selector).toBe('#article')
    expect(loadScopeRule('other.example.com').mode).toBe('all')
    expect(GM_getValue('ct-config')).toEqual({ theme: 'dark' })

    deleteScopeRule('www.example.com')
    expect(loadScopeRule('www.example.com').include).toHaveLength(0)
    expect(loadScopeRuleStore().rules['www.example.com']).toBeUndefined()
  })

  it('sanitizes corrupted storage without throwing', () => {
    GM_setValue(STORAGE_SCOPE_RULES_KEY, 'not-an-object')
    expect(loadScopeRuleStore()).toEqual({ schemaVersion: 1, rules: {} })

    GM_setValue(STORAGE_SCOPE_RULES_KEY, { schemaVersion: 2, rules: {} })
    expect(loadScopeRuleStore().rules).toEqual({})

    GM_setValue(STORAGE_SCOPE_RULES_KEY, {
      schemaVersion: 1,
      rules: {
        'bad.example.com': 'nope',
        'good.example.com': {
          schemaVersion: 1,
          key: 'good.example.com',
          mode: 'custom',
          include: [
            { id: 'broken', locator: { selector: '', fingerprint: { tag: 'p' } } },
            { id: 'ok', locator: { selector: '#article', fingerprint: { tag: 'article' } }, label: 'article', createdAt: 1 },
          ],
          exclude: [],
          updatedAt: 10,
        },
      },
    })
    const store = loadScopeRuleStore()
    expect(store.rules['bad.example.com']).toBeUndefined()
    expect(store.rules['good.example.com']?.include).toHaveLength(1)
    expect(store.rules['good.example.com']?.include[0]?.id).toBe('ok')
  })

  it('caps stored rules at the limit while preserving the current key', () => {
    let now = 1000
    vi.spyOn(Date, 'now').mockImplementation(() => now++)
    for (let i = 0; i < MAX_SCOPE_RULES; i++) {
      const rule = sampleRule(`host-${i}.example.com`)
      saveScopeRule({ ...rule, updatedAt: i })
    }
    const current = sampleRule('current.example.com')
    saveScopeRule({ ...current, updatedAt: 999999 })

    const store = loadScopeRuleStore()
    expect(Object.keys(store.rules)).toHaveLength(MAX_SCOPE_RULES)
    expect(store.rules['current.example.com']).toBeDefined()
    expect(store.rules['host-0.example.com']).toBeUndefined()
    expect(store.rules['host-1.example.com']).toBeDefined()
    expect(store.rules[`host-${MAX_SCOPE_RULES - 1}.example.com`]).toBeDefined()
  })

  it('deep-sanitizes malformed fingerprint fields and fallbacks', () => {
    GM_setValue(STORAGE_SCOPE_RULES_KEY, {
      schemaVersion: 1,
      rules: {
        'bad.example.com': {
          schemaVersion: 1,
          key: 'bad.example.com',
          mode: 'custom',
          include: [{
            id: 'x',
            locator: {
              selector: '#article',
              fallbacks: ['#other', '', 123, 'y'.repeat(600)],
              fingerprint: {
                tag: 'article',
                id: 123,
                testId: {},
                attrs: { 'role': 123, 'aria-label': 'Article' },
                classes: { length: 1 },
                ancestors: [null, 'bad', { tag: 'body', id: 42, role: 'main' }],
                nthOfType: '2',
                siblingCount: Number.POSITIVE_INFINITY,
              },
            },
            label: 'bad',
            createdAt: 1,
          }],
          exclude: [{
            id: 'y',
            locator: {
              selector: '#article',
              fingerprint: { tag: 'article', ancestors: [null], classes: { length: 1 } },
            },
            createdAt: 2,
          }],
          updatedAt: 10,
        },
      },
    })

    const rule = loadScopeRule('bad.example.com')
    expect(rule.include).toHaveLength(1)
    const fp = rule.include[0]!.locator.fingerprint
    expect(fp.tag).toBe('article')
    expect(fp.id).toBeUndefined()
    expect(fp.testId).toBeUndefined()
    expect(fp.attrs).toEqual({ 'aria-label': 'Article' })
    expect(fp.classes).toBeUndefined()
    expect(fp.ancestors).toEqual([{ tag: 'body', role: 'main' }])
    expect(fp.nthOfType).toBeUndefined()
    expect(fp.siblingCount).toBeUndefined()
    expect(rule.include[0]!.locator.fallbacks).toEqual(['#other'])
    expect(() => resolveScope(rule, document)).not.toThrow()
  })

  it('supports locator selectors for custom entries when saving and reloading', () => {
    const article = document.querySelector('#article')!
    const locator = buildLocator(article)!
    const rule = createEmptyScopeRule('www.example.com')
    rule.mode = 'custom'
    rule.include = [createScopeEntry(locator, 'article')]
    saveScopeRule(rule)
    expect(loadScopeRule('www.example.com').include[0]?.locator.selector).toBe('#article')
  })
})
