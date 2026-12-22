import type { RuleList } from '@web-content-scope/core'
import { evaluatePage } from '@web-content-scope/core'
import { getRuleType } from './ruleTypes'

export const TRANSLATION_SCOPE_SELECTION = {
  includeSemantics: [
    'document-title',
    'main-content',
    'article',
    'heading',
    'paragraph',
    'list',
    'list-item',
    'quote',
    'code',
    'caption',
  ],
  excludeSemantics: [
    'navigation',
    'sidebar',
    'advertisement',
    'comments',
    'boilerplate',
    'related-content',
  ],
} as const

export interface WcsTranslationScopeInfo {
  ruleListId: string
  ruleListVersion: string
  matchId: string
  diagnostics: Array<{ code: string, message?: string }>
}

export interface TranslationScope {
  mode: 'all' | 'custom'
  includeElements: Element[]
  excludeElements: Element[]
  status: 'ok' | 'partial'
  source: 'wcs' | 'all' | 'area'
  wcs?: WcsTranslationScopeInfo
}

export interface ResolveTranslationScopeOptions {
  url?: string
  document?: Document
  wcsRuleLists?: RuleList[]
}

function uniqueElements(elements: Element[]): Element[] {
  const seen = new Set<Element>()
  const out: Element[] = []
  for (const element of elements) {
    if (!seen.has(element)) {
      seen.add(element)
      out.push(element)
    }
  }
  return out
}

function keepOutermost(elements: Element[]): Element[] {
  const unique = uniqueElements(elements)
  return unique.filter(element => !unique.some(other => other !== element && other.contains(element)))
}

function matchesAnySemantic(semantics: readonly string[], wanted: readonly string[]): boolean {
  return wanted.some(name => semantics.includes(name))
}

function isSelectedSubscriptionRule(rule: { type?: unknown, enabled?: boolean, semantics?: string[] }): boolean {
  if (getRuleType(rule) !== 'match' || rule.enabled === false) {
    return false
  }
  const semantics = rule.semantics ?? []
  if (!matchesAnySemantic(semantics, TRANSLATION_SCOPE_SELECTION.includeSemantics)) {
    return false
  }
  return !matchesAnySemantic(semantics, TRANSLATION_SCOPE_SELECTION.excludeSemantics)
}

interface SubscriptionEvaluationSummary {
  includeElements: Element[]
  ruleExcludedElements: Element[]
  pageExcludedElements: Element[]
  partial: boolean
  wcs?: WcsTranslationScopeInfo
}

function evaluateSubscriptionRules(
  wcsRuleLists: RuleList[],
  url: string,
  doc: Document,
): SubscriptionEvaluationSummary {
  const includeElements: Element[] = []
  const ruleExcludedElements: Element[] = []
  const pageExcludedElements: Element[] = []
  let partial = false
  let wcs: WcsTranslationScopeInfo | undefined

  for (const ruleList of wcsRuleLists) {
    const evaluation = evaluatePage(ruleList, { url, document: doc })
    if (!evaluation.valid || !evaluation.match_id) {
      continue
    }
    const rules = ruleList.rules.filter(rule => rule.match === evaluation.match_id)
    const selectedRules = rules.filter(rule => isSelectedSubscriptionRule(rule))
    const excludeRules = rules.filter(rule => getRuleType(rule) === 'exclude')
    const resultsByName = new Map(evaluation.results.map(result => [result.name, result]))

    let contributed = false
    for (const rule of selectedRules) {
      const result = resultsByName.get(rule.name)
      if (result?.status === 'matched') {
        const elements = evaluation.elements_by_rule.get(rule.name) ?? []
        if (elements.length > 0) {
          contributed = true
          includeElements.push(...elements)
          ruleExcludedElements.push(...(evaluation.excluded_by_rule.get(rule.name) ?? []))
        }
      }
      else if (result && result.status !== 'not-found') {
        partial = true
      }
    }
    if (contributed && !wcs) {
      wcs = {
        ruleListId: evaluation.id,
        ruleListVersion: evaluation.version,
        matchId: evaluation.match_id,
        diagnostics: evaluation.diagnostics.map(item => ({ code: item.code, message: item.message })),
      }
    }
    for (const rule of excludeRules) {
      const result = resultsByName.get(rule.name)
      if (!result || result.status === 'not-found') {
        continue
      }
      if (result.status === 'matched') {
        pageExcludedElements.push(...(evaluation.elements_by_rule.get(rule.name) ?? []))
      }
      else {
        partial = true
      }
    }
  }

  return { includeElements, ruleExcludedElements, pageExcludedElements, partial, wcs }
}

export function resolveTranslationScope(options: ResolveTranslationScopeOptions = {}): TranslationScope {
  const doc = options.document ?? document
  const url = options.url ?? doc.defaultView?.location.href ?? location.href
  const subscription = evaluateSubscriptionRules(options.wcsRuleLists ?? [], url, doc)

  const subscriptionIncludes = keepOutermost(subscription.includeElements)
  let includeElements: Element[]
  let mode: 'all' | 'custom'
  let source: 'wcs' | 'all'
  let wcs: WcsTranslationScopeInfo | undefined

  if (subscriptionIncludes.length > 0) {
    includeElements = subscriptionIncludes
    mode = 'custom'
    source = 'wcs'
    wcs = subscription.wcs
  }
  else {
    includeElements = doc.body ? [doc.body] : []
    mode = 'all'
    source = 'all'
  }

  const uniqueExcludes = uniqueElements([
    ...subscription.ruleExcludedElements,
    ...subscription.pageExcludedElements,
  ])
  includeElements = includeElements.filter(element =>
    !uniqueExcludes.some(excluded => excluded === element || excluded.contains(element)),
  )

  return {
    mode,
    includeElements,
    excludeElements: uniqueExcludes,
    status: subscription.partial ? 'partial' : 'ok',
    source,
    ...(wcs ? { wcs } : {}),
  }
}

export function isElementInScope(el: Element, scope: TranslationScope): boolean {
  if (scope.excludeElements.some(excluded => excluded === el || excluded.contains(el))) {
    return false
  }
  if (scope.mode === 'all') {
    return true
  }
  return scope.includeElements.some(included => included === el || included.contains(el))
}
