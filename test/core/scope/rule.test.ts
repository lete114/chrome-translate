import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createEmptyScopeRule,
  createScopeEntry,
  isElementInScope,
  isScopeRuleEmpty,
  mergeScopeEntries,
  normalizeScopeRule,
  removeScopeEntry,
  resolveScope,
} from '../../../src/core/scope/rule'
import { buildLocator } from '../../../src/core/scope/selector'

function entryFor(doc: Document, selector: string) {
  const el = doc.querySelector(selector)
  if (!el) {
    throw new Error(`Missing fixture element: ${selector}`)
  }
  const locator = buildLocator(el, doc)
  if (!locator) {
    throw new Error(`Cannot build locator: ${selector}`)
  }
  return createScopeEntry(locator, selector)
}

function missingEntry() {
  return createScopeEntry({ selector: '.missing', fingerprint: { tag: 'p' } }, 'missing')
}

describe('scope rule', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('resolves whole document in all mode and still applies excludes', () => {
    document.body.innerHTML = '<article><p id="a">A</p></article><aside id="b"><p id="bp">B</p></aside>'
    const rule = createEmptyScopeRule('example.com')
    const scope = resolveScope(rule)

    expect(scope.mode).toBe('all')
    expect(scope.includeElements).toEqual([document.body])
    expect(scope.status).toBe('ok')
    expect(isElementInScope(document.querySelector('#a')!, scope)).toBe(true)

    rule.exclude.push(entryFor(document, 'aside'))
    const scoped = resolveScope(rule)
    expect(scoped.excludeElements).toEqual([document.querySelector('aside')])
    expect(isElementInScope(document.querySelector('#a')!, scoped)).toBe(true)
    expect(isElementInScope(document.querySelector('#bp')!, scoped)).toBe(false)
  })

  it('reports lost and partial custom scopes without falling back to body', () => {
    document.body.innerHTML = '<article id="a"><p>Valid</p></article><aside id="b"><p>B</p></aside>'

    const lostRule = {
      ...createEmptyScopeRule('example.com'),
      mode: 'custom' as const,
      include: [missingEntry()],
    }
    const lost = resolveScope(lostRule, document)
    expect(lost.status).toBe('lost')
    expect(lost.includeElements).toEqual([])
    expect(isElementInScope(document.querySelector('#a')!, lost)).toBe(false)

    const partialRule = {
      ...createEmptyScopeRule('example.com'),
      mode: 'custom' as const,
      include: [missingEntry(), entryFor(document, '#a')],
    }
    const partial = resolveScope(partialRule, document)
    expect(partial.status).toBe('partial')
    expect(partial.includeElements).toEqual([document.querySelector('#a')])
    expect(isElementInScope(document.querySelector('#a p')!, partial)).toBe(true)
    expect(isElementInScope(document.querySelector('#b')!, partial)).toBe(false)
  })

  it('deduplicates nested and repeated entries and lets exclude win on the same element', () => {
    document.body.innerHTML = '<article id="a"><section id="inner"><p>Text</p></section></article>'
    const outer = entryFor(document, '#a')
    const inner = entryFor(document, '#inner')
    const rule = {
      ...createEmptyScopeRule('example.com'),
      mode: 'custom' as const,
      include: [outer, inner, outer],
      exclude: [],
    }

    const normalized = normalizeScopeRule(rule, document)
    expect(normalized.include).toHaveLength(1)
    expect(normalized.include[0]!.locator.selector).toBe('#a')

    const scope = resolveScope(rule, document)
    expect(scope.includeElements).toEqual([document.querySelector('#a')])

    const conflict = {
      ...createEmptyScopeRule('example.com'),
      mode: 'custom' as const,
      include: [outer],
      exclude: [entryFor(document, '#a')],
    }
    const normalizedConflict = normalizeScopeRule(conflict, document)
    expect(normalizedConflict.include).toHaveLength(0)
    expect(normalizedConflict.exclude).toHaveLength(1)
    expect(normalizedConflict.mode).toBe('all')
  })

  it('merges include and exclude entries according to scope semantics', () => {
    document.body.innerHTML = '<article id="a"><p>A</p></article><aside id="b"><p>B</p></aside><div class="ad">Ad</div>'
    const empty = createEmptyScopeRule('example.com')
    const article = entryFor(document, '#a')
    const aside = entryFor(document, '#b')
    const ad = entryFor(document, '.ad')

    const withInclude = mergeScopeEntries(empty, [article], 'include', document)
    expect(withInclude.mode).toBe('custom')
    expect(withInclude.include).toHaveLength(1)

    const withExclude = mergeScopeEntries(withInclude, [ad], 'exclude', document)
    expect(withExclude.mode).toBe('custom')
    expect(withExclude.include).toHaveLength(1)
    expect(withExclude.exclude).toHaveLength(1)

    const excludeOnly = mergeScopeEntries(empty, [aside], 'exclude', document)
    expect(excludeOnly.mode).toBe('all')
    expect(excludeOnly.include).toHaveLength(0)
    expect(excludeOnly.exclude).toHaveLength(1)

    const conflict = mergeScopeEntries(withInclude, [article], 'exclude', document)
    expect(conflict.include).toHaveLength(0)
    expect(conflict.exclude).toHaveLength(1)
    expect(conflict.mode).toBe('all')
  })

  it('deleting the last include returns to all mode while keeping excludes', () => {
    document.body.innerHTML = '<article id="a"><p>A</p></article><aside id="b"><p>B</p></aside><div class="ad">Ad</div>'
    const article = entryFor(document, '#a')
    const aside = entryFor(document, '#b')
    const ad = entryFor(document, '.ad')
    let rule = {
      ...createEmptyScopeRule('example.com'),
      mode: 'custom' as const,
      include: [article, aside],
      exclude: [ad],
    }

    rule = removeScopeEntry(rule, 'include', article.id, document)
    expect(rule.mode).toBe('custom')
    expect(rule.include).toHaveLength(1)

    rule = removeScopeEntry(rule, 'include', aside.id, document)
    expect(rule.mode).toBe('all')
    expect(rule.include).toHaveLength(0)
    expect(rule.exclude).toHaveLength(1)
  })

  it('detects empty rules and evaluates include/exclude membership', () => {
    document.body.innerHTML = '<article id="a"><p id="ap">A</p><div class="ad">Ad</div></article><aside id="b"><p>B</p></aside>'
    const empty = createEmptyScopeRule('example.com')
    expect(isScopeRuleEmpty(empty)).toBe(true)
    expect(isScopeRuleEmpty({ ...empty, exclude: [entryFor(document, 'aside')] })).toBe(false)
    expect(isScopeRuleEmpty({ ...empty, mode: 'custom', include: [entryFor(document, '#a')] })).toBe(false)

    const rule = {
      ...empty,
      mode: 'custom' as const,
      include: [entryFor(document, '#a')],
      exclude: [entryFor(document, '.ad')],
    }
    const scope = resolveScope(rule, document)
    expect(isElementInScope(document.querySelector('#ap')!, scope)).toBe(true)
    expect(isElementInScope(document.querySelector('.ad')!, scope)).toBe(false)
    expect(isElementInScope(document.querySelector('aside')!, scope)).toBe(false)
  })
})
