import type { ScopeRule } from './rule'
import { GM_getValue, GM_setValue } from '$'
import { STORAGE_SCOPE_RULES_KEY } from '../../utils/constant'
import { createEmptyScopeRule, normalizeScopeRule } from './rule'

export interface ScopeRuleStoreData {
  schemaVersion: 1
  rules: Record<string, ScopeRule>
}

export const SCOPE_RULES_SCHEMA_VERSION = 1
export const MAX_SCOPE_RULES = 200

function emptyStore(): ScopeRuleStoreData {
  return { schemaVersion: SCOPE_RULES_SCHEMA_VERSION, rules: {} }
}

export function getCurrentScopeKey(loc: Location = location): string {
  return loc.host || loc.protocol || 'unknown'
}

function sanitizeStore(raw: unknown): ScopeRuleStoreData {
  if (!raw || typeof raw !== 'object') {
    return emptyStore()
  }
  const source = raw as Partial<ScopeRuleStoreData>
  if (source.schemaVersion !== SCOPE_RULES_SCHEMA_VERSION || !source.rules || typeof source.rules !== 'object' || Array.isArray(source.rules)) {
    return emptyStore()
  }
  const rules: Record<string, ScopeRule> = {}
  for (const [key, value] of Object.entries(source.rules)) {
    if (!key || !value || typeof value !== 'object') {
      continue
    }
    const rule = normalizeScopeRule({ ...(value as ScopeRule), key })
    if (rule.key) {
      rules[rule.key] = rule
    }
  }
  return { schemaVersion: SCOPE_RULES_SCHEMA_VERSION, rules }
}

export function loadScopeRuleStore(): ScopeRuleStoreData {
  const raw = GM_getValue<unknown>(STORAGE_SCOPE_RULES_KEY, undefined)
  return structuredClone(sanitizeStore(raw))
}

export function loadScopeRule(key: string): ScopeRule {
  const store = loadScopeRuleStore()
  const rule = store.rules[key]
  return rule ? normalizeScopeRule(rule) : createEmptyScopeRule(key)
}

export function saveScopeRule(rule: ScopeRule): ScopeRule {
  const normalized = normalizeScopeRule({
    ...rule,
    key: rule.key,
    updatedAt: Date.now(),
  })
  if (!normalized.key) {
    throw new Error('Scope rule key is required')
  }
  const store = loadScopeRuleStore()
  store.rules[normalized.key] = normalized

  const keys = Object.keys(store.rules)
  if (keys.length > MAX_SCOPE_RULES) {
    const removable = keys
      .filter(key => key !== normalized.key)
      .sort((a, b) => (store.rules[a]!.updatedAt ?? 0) - (store.rules[b]!.updatedAt ?? 0))
    for (const key of removable) {
      if (Object.keys(store.rules).length <= MAX_SCOPE_RULES) {
        break
      }
      delete store.rules[key]
    }
  }

  GM_setValue(STORAGE_SCOPE_RULES_KEY, store)
  return structuredClone(normalized)
}

export function deleteScopeRule(key: string): void {
  const store = loadScopeRuleStore()
  if (!(key in store.rules)) {
    return
  }
  delete store.rules[key]
  GM_setValue(STORAGE_SCOPE_RULES_KEY, store)
}
