import type { ElementLocator, LocatorStatus, ResolvedLocator } from './selector'
import { resolveLocator } from './selector'

export type ScopeMode = 'all' | 'custom'

export interface ScopeEntry {
  id: string
  locator: ElementLocator
  label?: string
  sourcePath?: string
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

export type ResolvedEntryStatus = LocatorStatus | 'absent'

export interface ResolvedEntry {
  entry: ScopeEntry
  status: ResolvedEntryStatus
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
  status: 'ok' | 'partial' | 'lost' | 'absent'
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

export function createScopeEntry(locator: ElementLocator, label?: string, sourcePath?: string): ScopeEntry {
  const path = sourcePath ?? (typeof document !== 'undefined' ? currentPathOf(document) : undefined)
  return {
    id: createId(),
    locator,
    ...(label ? { label } : {}),
    ...(path ? { sourcePath: path } : {}),
    createdAt: Date.now(),
  }
}

function sanitizeString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string' || !value) {
    return undefined
  }
  return value.slice(0, maxLength)
}

function sanitizeStringArray(value: unknown, maxItems: number, maxLength: number): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !item || item.length > maxLength) {
      continue
    }
    result.push(item)
    if (result.length >= maxItems) {
      break
    }
  }
  return result.length > 0 ? result : undefined
}

function sanitizeFingerprint(raw: unknown): ElementLocator['fingerprint'] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const source = raw as Record<string, unknown>
  const tag = typeof source.tag === 'string' ? source.tag.trim() : ''
  if (!tag) {
    return null
  }
  const fingerprint: ElementLocator['fingerprint'] = { tag: tag.slice(0, 64) }

  const id = sanitizeString(source.id, 128)
  if (id) {
    fingerprint.id = id
  }
  const testId = sanitizeString(source.testId, 256)
  if (testId) {
    fingerprint.testId = testId
  }
  if (source.attrs && typeof source.attrs === 'object' && !Array.isArray(source.attrs)) {
    const attrs: Record<string, string> = {}
    for (const [key, value] of Object.entries(source.attrs as Record<string, unknown>)) {
      if (typeof value !== 'string' || !key || Object.keys(attrs).length >= 20) {
        continue
      }
      attrs[key.slice(0, 64)] = value.slice(0, 256)
    }
    if (Object.keys(attrs).length > 0) {
      fingerprint.attrs = attrs
    }
  }
  const classes = sanitizeStringArray(source.classes, 50, 128)
  if (classes) {
    fingerprint.classes = classes
  }
  if (Array.isArray(source.ancestors)) {
    const ancestors: NonNullable<ElementLocator['fingerprint']['ancestors']> = []
    for (const item of source.ancestors) {
      if (ancestors.length >= 10) {
        break
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        continue
      }
      const value = item as Record<string, unknown>
      const ancestorTag = typeof value.tag === 'string' ? value.tag.trim() : ''
      if (!ancestorTag) {
        continue
      }
      const ancestor: NonNullable<ElementLocator['fingerprint']['ancestors']>[number] = {
        tag: ancestorTag.slice(0, 64),
      }
      const ancestorId = sanitizeString(value.id, 128)
      if (ancestorId) {
        ancestor.id = ancestorId
      }
      const ancestorTestId = sanitizeString(value.testId, 256)
      if (ancestorTestId) {
        ancestor.testId = ancestorTestId
      }
      const ancestorRole = sanitizeString(value.role, 64)
      if (ancestorRole) {
        ancestor.role = ancestorRole
      }
      ancestors.push(ancestor)
    }
    if (ancestors.length > 0) {
      fingerprint.ancestors = ancestors
    }
  }
  if (typeof source.nthOfType === 'number' && Number.isFinite(source.nthOfType) && source.nthOfType > 0) {
    fingerprint.nthOfType = Math.floor(source.nthOfType)
  }
  if (typeof source.siblingCount === 'number' && Number.isFinite(source.siblingCount) && source.siblingCount > 0) {
    fingerprint.siblingCount = Math.floor(source.siblingCount)
  }
  return fingerprint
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
  ) {
    return null
  }
  const fingerprint = sanitizeFingerprint(locator.fingerprint)
  if (!fingerprint) {
    return null
  }
  const fallbacks = sanitizeStringArray(locator.fallbacks, 2, 512)
  const textHint = sanitizeString(locator.textHint, 40)
  const safeLocator: ElementLocator = {
    selector: locator.selector,
    fingerprint,
    ...(fallbacks ? { fallbacks } : {}),
    ...(textHint ? { textHint } : {}),
  }
  return {
    id: typeof value.id === 'string' && value.id ? value.id : createId(),
    locator: safeLocator,
    ...(typeof value.label === 'string' && value.label ? { label: value.label.slice(0, 200) } : {}),
    ...(typeof value.sourcePath === 'string' && value.sourcePath ? { sourcePath: value.sourcePath.slice(0, 512) } : {}),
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

function currentPathOf(doc: Document): string {
  const view = doc.defaultView
  if (view?.location?.pathname) {
    return view.location.pathname
  }
  return typeof location !== 'undefined' ? location.pathname : ''
}

function resolveEntry(entry: ScopeEntry, doc: Document, currentPath: string): ResolvedEntry {
  const resolved: ResolvedLocator = resolveLocator(entry.locator, doc)
  if (resolved.status !== 'ok' && entry.sourcePath && entry.sourcePath !== currentPath) {
    return { entry, status: 'absent' }
  }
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
  const resolved: ResolvedEntry[] = entries.map(entry => ({ entry, ...resolveLocator(entry.locator, doc) }))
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

  if (doc) {
    include = normalizeWithDocument(include, doc)
    exclude = normalizeWithDocument(exclude, doc)
  }

  const mode: ScopeMode = source.mode === 'custom' ? 'custom' : 'all'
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
  const currentPath = currentPathOf(doc)
  const mode = normalized.mode
  const includeEntries = mode === 'custom' ? normalized.include : []
  const includeResults = includeEntries.map(entry => resolveEntry(entry, doc, currentPath))
  const excludeResults = normalized.exclude.map(entry => resolveEntry(entry, doc, currentPath))

  const includeValid = keepOutermost(includeResults.filter(item => item.status === 'ok' && item.element))
  const excludeValid = keepOutermost(excludeResults.filter(item => item.status === 'ok' && item.element))
  const excludeElements = excludeValid.map(item => item.element!)
  const includeElements = includeValid
    .map(item => item.element!)
    .filter(element => !excludeElements.includes(element))
  const isInvalid = (item: ResolvedEntry): boolean => item.status !== 'ok' && item.status !== 'absent'

  let status: ResolvedScope['status'] = 'ok'
  if (mode === 'custom') {
    if (includeElements.length === 0) {
      const allAbsent = includeResults.length > 0 && includeResults.every(item => item.status === 'absent')
      status = allAbsent ? 'absent' : 'lost'
    }
    else if (includeResults.some(isInvalid) || excludeResults.some(isInvalid)) {
      status = 'partial'
    }
  }
  else if (excludeResults.some(isInvalid)) {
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
  const include = [...normalized.include]
  let exclude = [...normalized.exclude]
  const incoming = entries
    .map(sanitizeEntry)
    .filter((entry): entry is ScopeEntry => entry !== null)

  if (role === 'include') {
    const includeSelectors = new Set(include.map(entry => entry.locator.selector))
    const additions = incoming.filter((entry) => {
      if (includeSelectors.has(entry.locator.selector)) {
        return false
      }
      includeSelectors.add(entry.locator.selector)
      return true
    })
    include.push(...additions)
  }
  else {
    const excludeSelectors = new Set(exclude.map(entry => entry.locator.selector))
    const additions = incoming.filter((entry) => {
      if (excludeSelectors.has(entry.locator.selector)) {
        return false
      }
      excludeSelectors.add(entry.locator.selector)
      return true
    })
    exclude = [...exclude, ...additions]
  }

  return normalizeScopeRule(
    {
      ...normalized,
      mode: include.length > 0 || normalized.mode === 'custom' ? 'custom' : 'all',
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
