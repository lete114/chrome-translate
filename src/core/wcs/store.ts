import type { RuleList } from '@web-content-scope/core'
import type { WcsSubscriptionEntry, WcsSubscriptionState } from './subscription'
import { GM_getValue, GM_setValue } from '$'
import { validateRuleList } from '@web-content-scope/core'
import { STORAGE_WCS_RULES_KEY } from '../../utils/constant'
import { DEFAULT_WCS_SUBSCRIPTION_URL } from './subscription'

export interface WcsStoreData {
  schemaVersion: 3
  subscriptions: WcsSubscriptionEntry[]
}

export const WCS_STORE_SCHEMA_VERSION = 3

export function isBuiltinSubscription(sourceUrl: string): boolean {
  return sourceUrl === DEFAULT_WCS_SUBSCRIPTION_URL
}

export function isBuiltinSubscriptionEntry(entry: Pick<WcsSubscriptionEntry, 'sourceUrl' | 'builtin'>): boolean {
  return entry.builtin === true || isBuiltinSubscription(entry.sourceUrl)
}

function defaultSubscription(): WcsSubscriptionEntry {
  return { sourceUrl: DEFAULT_WCS_SUBSCRIPTION_URL, enabled: true, builtin: true }
}

function ensureDefaultSubscription(subscriptions: WcsSubscriptionEntry[]): WcsSubscriptionEntry[] {
  if (subscriptions.some(item => isBuiltinSubscriptionEntry(item))) {
    return subscriptions
  }
  return [defaultSubscription(), ...subscriptions]
}

function emptyStore(): WcsStoreData {
  return {
    schemaVersion: WCS_STORE_SCHEMA_VERSION,
    subscriptions: [defaultSubscription()],
  }
}

function sanitizeSubscriptionEntry(raw: unknown): WcsSubscriptionEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const source = raw as Partial<WcsSubscriptionEntry>
  if (typeof source.sourceUrl !== 'string' || source.sourceUrl.length === 0) {
    return null
  }
  const entry: WcsSubscriptionEntry = {
    sourceUrl: source.sourceUrl,
    enabled: source.enabled !== false,
  }
  if (typeof source.updateInterval === 'number' && Number.isFinite(source.updateInterval) && source.updateInterval > 0) {
    entry.updateInterval = Math.floor(source.updateInterval)
  }
  if (typeof source.error === 'string' && source.error.length > 0) {
    entry.error = source.error
  }
  if (typeof source.name === 'string' && source.name.trim().length > 0) {
    entry.name = source.name.trim()
  }
  if (source.builtin === true || isBuiltinSubscription(source.sourceUrl)) {
    entry.builtin = true
  }
  const ruleList = source.ruleList
  const hasCachedRuleList = ruleList
    && typeof ruleList === 'object'
    && validateRuleList(ruleList).valid
    && typeof source.id === 'string'
    && typeof source.version === 'string'
    && typeof source.sha256 === 'string'
    && typeof source.updatedAt === 'number'
  if (hasCachedRuleList) {
    entry.id = source.id
    entry.version = source.version
    entry.sha256 = source.sha256
    entry.ruleList = ruleList
    entry.updatedAt = source.updatedAt
    if (typeof source.updateUrl === 'string') {
      entry.updateUrl = source.updateUrl
    }
    if (typeof source.downloadUrl === 'string') {
      entry.downloadUrl = source.downloadUrl
    }
  }
  return entry
}

function sanitizeSubscriptions(raw: unknown): WcsSubscriptionEntry[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: WcsSubscriptionEntry[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const entry = sanitizeSubscriptionEntry(item)
    if (!entry || seen.has(entry.sourceUrl)) {
      continue
    }
    seen.add(entry.sourceUrl)
    result.push(entry)
  }
  return result
}

function sanitizeStore(raw: unknown): WcsStoreData {
  if (!raw || typeof raw !== 'object') {
    return emptyStore()
  }
  const source = raw as {
    schemaVersion?: number
    subscriptions?: unknown
  }
  if (source.schemaVersion !== WCS_STORE_SCHEMA_VERSION) {
    return emptyStore()
  }
  return {
    schemaVersion: WCS_STORE_SCHEMA_VERSION,
    subscriptions: ensureDefaultSubscription(sanitizeSubscriptions(source.subscriptions)),
  }
}

export function loadWcsStore(): WcsStoreData {
  const raw = GM_getValue<unknown>(STORAGE_WCS_RULES_KEY, undefined)
  return structuredClone(sanitizeStore(raw))
}

function saveWcsStore(store: WcsStoreData): void {
  GM_setValue(STORAGE_WCS_RULES_KEY, store)
}

export function loadWcsRuleLists(): RuleList[] {
  const store = loadWcsStore()
  return structuredClone(
    store.subscriptions
      .filter(item => item.enabled !== false && item.ruleList)
      .map(item => item.ruleList as RuleList),
  )
}

export function loadWcsSubscriptions(): WcsSubscriptionEntry[] {
  return loadWcsStore().subscriptions
}

export function saveWcsSubscriptions(subscriptions: WcsSubscriptionEntry[]): void {
  const store = loadWcsStore()
  store.subscriptions = ensureDefaultSubscription(sanitizeSubscriptions(subscriptions))
  saveWcsStore(store)
}

export function upsertWcsSubscription(entry: WcsSubscriptionEntry | WcsSubscriptionState): void {
  const store = loadWcsStore()
  const existing = store.subscriptions.find(item => item.sourceUrl === entry.sourceUrl)
  const merged: WcsSubscriptionEntry = {
    ...(existing ?? {}),
    ...entry,
    sourceUrl: entry.sourceUrl,
    enabled: entry.enabled !== false,
  }
  store.subscriptions = existing
    ? store.subscriptions.map(item => item.sourceUrl === entry.sourceUrl ? merged : item)
    : [...store.subscriptions, merged]
  saveWcsStore(store)
}

export function removeWcsSubscription(sourceUrl: string, force = false): void {
  const store = loadWcsStore()
  const target = store.subscriptions.find(item => item.sourceUrl === sourceUrl)
  if (!force && target && isBuiltinSubscriptionEntry(target)) {
    return
  }
  store.subscriptions = store.subscriptions.filter(item => item.sourceUrl !== sourceUrl)
  saveWcsStore(store)
}

export function setWcsSubscriptionEnabled(sourceUrl: string, enabled: boolean): void {
  const store = loadWcsStore()
  store.subscriptions = store.subscriptions.map(item =>
    item.sourceUrl === sourceUrl ? { ...item, enabled } : item,
  )
  saveWcsStore(store)
}

export function setWcsSubscriptionMeta(
  sourceUrl: string,
  patch: { updateInterval?: number, name?: string },
): void {
  const store = loadWcsStore()
  const interval = typeof patch.updateInterval === 'number' && Number.isFinite(patch.updateInterval) && patch.updateInterval > 0
    ? Math.floor(patch.updateInterval)
    : 0
  store.subscriptions = store.subscriptions.map((item) => {
    if (item.sourceUrl !== sourceUrl) {
      return item
    }
    const { updateInterval: _removedInterval, ...rest } = item
    const next: WcsSubscriptionEntry = { ...rest }
    if (interval > 0) {
      next.updateInterval = interval
    }
    if (patch.name !== undefined) {
      if (patch.name.trim().length > 0) {
        next.name = patch.name.trim()
      }
      else {
        delete next.name
      }
    }
    return next
  })
  saveWcsStore(store)
}

export function setWcsSubscriptionUpdateInterval(sourceUrl: string, minutes: number): void {
  setWcsSubscriptionMeta(sourceUrl, { updateInterval: minutes })
}
