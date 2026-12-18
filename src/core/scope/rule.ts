import type { ElementLocator, LocatorStatus, ResolvedLocator } from './selector'
import { resolveLocator } from './selector'

export type ScopeMode = 'all' | 'custom'

export interface ScopeEntry {
  id: string
  locator: ElementLocator
  label?: string
  createdAt: number
}

export interface ScopeRule {
  schemaVersion: 1
  key: string
  mode: ScopeMode
  include: ScopeEntry[]
  exclude: ScopeEntry[]
  updatedAt: number
}

export interface ResolvedEntry {
  entry: ScopeEntry
  status: LocatorStatus
  element?: Element
  score?: number
}

export interface ResolvedScope {
  mode: ScopeMode
  includeElements: Element[]
  excludeElements: Element[]
  entries: {
    include: ResolvedEntry[]
    exclude: ResolvedEntry[]
  }
  status: 'ok' | 'partial' | 'lost'
  ruleUpdatedAt: number
}

let entryCounter = 0

function createId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  entryCounter++
  return `scope-${Date.now()}-${entryCounter}`
}

export function createEmptyScopeRule(key: string): ScopeRule {
  return {
    schemaVersion: 1,
    key,
    mode: 'all',
    include: [],
    exclude: [],
    updatedAt: Date.now(),
  }
}

export function isScopeRuleEmpty(rule: ScopeRule): boolean {
  return rule.mode === 'all' && rule.include.length === 0 && rule.exclude.length === 0
}

export function createScopeEntry(locator: ElementLocator, label?: string): ScopeEntry {
  return {
    id: createId(),
    locator,
    ...(label ? { label } : {}),
    createdAt: Date.now(),
  }
}

function sanitizeEntry(raw: unknown): ScopeEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const value = raw as Partial<ScopeEntry>
  const locator = value.locator
  if (
    !locator
    || typeof locator !== 'object'
    || typeof locator.selector !== 'string'
    || !locator.selector
    || locator.selector.length > 512
    || !locator.fingerprint
    || typeof locator.fingerprint !== 'object'
    || typeof locator.fingerprint.tag !== 'string'
    || !locator.fingerprint.tag
  ) {
    return null
  }
  const fallbacks = Array.isArray(locator.fallbacks)
    ? locator.fallbacks.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : undefined
  const safeLocator: ElementLocator = {
    selector: locator.selector,
    fingerprint: locator.fingerprint,
    ...(fallbacks && fallbacks.length > 0 ? { fallbacks } : {}),
    ...(typeof locator.textHint === 'string' && locator.textHint ? { textHint: locator.textHint } : {}),
  }
  return {
    id: typeof value.id === 'string' && value.id ? value.id : createId(),
    locator: safeLocator,
    ...(typeof value.label === 'string' && value.label ? { label: value.label } : {}),
    createdAt: typeof value.createdAt === 'number' && Number.isFinite(value.createdAt) ? value.createdAt : Date.now(),
  }
}

function dedupeEntries(entries: ScopeEntry[]): ScopeEntry[] {
  const result: ScopeEntry[] = []
  const ids = new Set<string>()
  const selectors = new Set<string>()
  for (const entry of entries) {
    if (ids.has(entry.id) || selectors.has(entry.locator.selector)) {
      continue
    }
    ids.add(entry.id)
    selectors.add(entry.locator.selector)
    result.push(entry)
  }
  return result
}

function resolveEntry(entry: ScopeEntry, doc: Document): ResolvedEntry {
  const resolved: ResolvedLocator = resolveLocator(entry.locator, doc)
  return {
    entry,
    status: resolved.status,
    ...(resolved.element ? { element: resolved.element } : {}),
    ...(resolved.score !== undefined ? { score: resolved.score } : {}),
  }
}

function keepOutermost(resolved: ResolvedEntry[]): ResolvedEntry[] {
  const seen = new Set<Element>()
  const unique = resolved.filter((item) => {
    if (!item.element) {
      return false
    }
    if (seen.has(item.element)) {
      return false
    }
    seen.add(item.element)
    return true
  })
  return unique.filter((item) => {
    const element = item.element!
    return !unique.some((other) => {
      return other.element && other.element !== element && other.element.contains(element)
    })
  })
}

function normalizeWithDocument(entries: ScopeEntry[], doc: Document): ScopeEntry[] {
  const resolved = entries.map(entry => ({ entry, ...resolveLocator(entry.locator, doc) }))
  const valid = resolved.filter((item): item is ResolvedEntry & { element: Element } => item.status === 'ok' && !!item.element)
  const outermost = keepOutermost(valid)
  const keep = new Set(outermost.map(item => item.entry.id))
  return entries.filter((entry, index) => {
    const result = resolved[index]!
    if (result.status === 'ok' && result.element) {
      return keep.has(entry.id)
    }
    return true
  })
}

export function normalizeScopeRule(rule: ScopeRule, doc?: Document): ScopeRule {
  const source = (rule ?? {}) as Partial<ScopeRule>
  let include = dedupeEntries(
    (Array.isArray(source.include) ? source.include : [])
      .map(sanitizeEntry)
      .filter((entry): entry is ScopeEntry => entry !== null),
  )
  let exclude = dedupeEntries(
    (Array.isArray(source.exclude) ? source.exclude : [])
      .map(sanitizeEntry)
      .filter((entry): entry is ScopeEntry => entry !== null),
  )

  const excludeSelectors = new Set(exclude.map(entry => entry.locator.selector))
  include = include.filter(entry => !excludeSelectors.has(entry.locator.selector))

  if (doc) {
    include = normalizeWithDocument(include, doc)
    exclude = normalizeWithDocument(exclude, doc)
    const excludeElements = exclude
      .map(entry => resolveLocator(entry.locator, doc))
      .filter((item): item is ResolvedLocator & { element: Element } => item.status === 'ok' && !!item.element)
      .map(item => item.element)
    include = include.filter((entry) => {
      const result = resolveLocator(entry.locator, doc)
      if (result.status !== 'ok' || !result.element) {
        return true
      }
      return !excludeElements.includes(result.element)
    })
  }

  const mode: ScopeMode = source.mode === 'custom' && include.length > 0 ? 'custom' : 'all'
  return {
    schemaVersion: 1,
    key: typeof source.key === 'string' ? source.key : '',
    mode,
    include,
    exclude,
    updatedAt: typeof source.updatedAt === 'number' && Number.isFinite(source.updatedAt)
      ? source.updatedAt
      : Date.now(),
  }
}

export function resolveScope(rule: ScopeRule, doc: Document = document): ResolvedScope {
  const normalized = normalizeScopeRule(rule)
  const mode = normalized.mode
  const includeEntries = mode === 'custom' ? normalized.include : []
  const includeResults = includeEntries.map(entry => resolveEntry(entry, doc))
  const excludeResults = normalized.exclude.map(entry => resolveEntry(entry, doc))

  const includeValid = keepOutermost(includeResults.filter(item => item.status === 'ok' && item.element))
  const excludeValid = keepOutermost(excludeResults.filter(item => item.status === 'ok' && item.element))
  const excludeElements = excludeValid.map(item => item.element!)
  const includeElements = includeValid
    .map(item => item.element!)
    .filter(element => !excludeElements.includes(element))

  let status: ResolvedScope['status'] = 'ok'
  if (mode === 'custom') {
    if (includeElements.length === 0) {
      status = 'lost'
    }
    else if (includeResults.some(item => item.status !== 'ok') || excludeResults.some(item => item.status !== 'ok')) {
      status = 'partial'
    }
  }
  else if (excludeResults.some(item => item.status !== 'ok')) {
    status = 'partial'
  }

  return {
    mode,
    includeElements: mode === 'all' ? [doc.body].filter(Boolean) as Element[] : includeElements,
    excludeElements,
    entries: {
      include: includeResults,
      exclude: excludeResults,
    },
    status,
    ruleUpdatedAt: normalized.updatedAt,
  }
}

export function isElementInScope(el: Element, scope: ResolvedScope): boolean {
  if (scope.excludeElements.some(excluded => excluded.contains(el))) {
    return false
  }
  if (scope.mode === 'all') {
    return true
  }
  return scope.includeElements.some(included => included.contains(el))
}

export function mergeScopeEntries(
  rule: ScopeRule,
  entries: ScopeEntry[],
  role: 'include' | 'exclude',
  doc: Document = document,
): ScopeRule {
  const normalized = normalizeScopeRule(rule, doc)
  let include = [...normalized.include]
  let exclude = [...normalized.exclude]
  const incoming = entries
    .map(sanitizeEntry)
    .filter((entry): entry is ScopeEntry => entry !== null)

  const existingSelectors = (list: ScopeEntry[]): Set<string> => new Set(list.map(entry => entry.locator.selector))
  const removeSelectorMatches = (list: ScopeEntry[], selectors: Set<string>): ScopeEntry[] => {
    return list.filter(entry => !selectors.has(entry.locator.selector))
  }

  if (role === 'include') {
    const excludeSelectors = existingSelectors(exclude)
    const includeSelectors = existingSelectors(include)
    const additions = incoming.filter((entry) => {
      if (excludeSelectors.has(entry.locator.selector) || includeSelectors.has(entry.locator.selector)) {
        return false
      }
      includeSelectors.add(entry.locator.selector)
      return true
    })
    include = [...include, ...additions]
  }
  else {
    const excludeSelectors = existingSelectors(exclude)
    const additions = incoming.filter((entry) => {
      if (excludeSelectors.has(entry.locator.selector)) {
        return false
      }
      excludeSelectors.add(entry.locator.selector)
      return true
    })
    const incomingSelectors = new Set(additions.map(entry => entry.locator.selector))
    include = removeSelectorMatches(include, incomingSelectors)
    if (additions.length > 0 && doc) {
      const excludedElements = additions
        .map(entry => resolveLocator(entry.locator, doc))
        .filter((item): item is ResolvedLocator & { element: Element } => item.status === 'ok' && !!item.element)
        .map(item => item.element)
      if (excludedElements.length > 0) {
        include = include.filter((entry) => {
          const result = resolveLocator(entry.locator, doc)
          if (result.status !== 'ok' || !result.element) {
            return true
          }
          return !excludedElements.some(excluded => excluded === result.element || excluded.contains(result.element!))
        })
      }
    }
    exclude = [...exclude, ...additions]
  }

  return normalizeScopeRule(
    {
      ...normalized,
      mode: include.length > 0 ? 'custom' : 'all',
      include,
      exclude,
      updatedAt: Date.now(),
    },
    doc,
  )
}

export function removeScopeEntry(
  rule: ScopeRule,
  role: 'include' | 'exclude',
  id: string,
  doc: Document = document,
): ScopeRule {
  const normalized = normalizeScopeRule(rule, doc)
  const include = role === 'include'
    ? normalized.include.filter(entry => entry.id !== id)
    : normalized.include
  const exclude = role === 'exclude'
    ? normalized.exclude.filter(entry => entry.id !== id)
    : normalized.exclude
  return normalizeScopeRule(
    {
      ...normalized,
      mode: include.length > 0 ? normalized.mode : 'all',
      include,
      exclude,
      updatedAt: Date.now(),
    },
    doc,
  )
}
