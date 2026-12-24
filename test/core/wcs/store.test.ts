import type { RuleList } from '@web-content-scope/core'
import type { WcsSubscriptionState } from '../../../src/core/wcs/subscription'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  isBuiltinSubscription,
  isBuiltinSubscriptionEntry,
  loadWcsRuleLists,
  loadWcsSubscriptions,
  removeWcsSubscription,
  saveWcsSubscriptions,
  setWcsSubscriptionEnabled,
  setWcsSubscriptionMeta,
  setWcsSubscriptionUpdateInterval,
  upsertWcsSubscription,
} from '../../../src/core/wcs/store'
import { DEFAULT_WCS_SUBSCRIPTION_URL } from '../../../src/core/wcs/subscription'
import { STORAGE_WCS_RULES_KEY } from '../../../src/utils/constant'
import { GM_setValue, resetGM } from '../../mocks/gm'

function createRuleList(id = 'org.example.subscription'): RuleList {
  return {
    format: 'wcs/1.0-draft',
    meta: {
      id,
      version: '1.0.0',
      title: 'Subscribed Rule List',
    },
    matches: [
      {
        id: 'subscription',
        include: [{ pathname: '/*' }],
      },
    ],
    rules: [
      {
        name: 'main',
        match: 'subscription',
        semantics: ['main-content'],
        locators: [{ name: 'main-css', type: 'css', value: 'main' }],
      },
    ],
  }
}

function createSubscription(sourceUrl: string, id: string, enabled = true): WcsSubscriptionState {
  const ruleList = createRuleList(id)
  return {
    sourceUrl,
    enabled,
    id,
    version: '1.0.0',
    sha256: 'a'.repeat(64),
    ruleList,
    updatedAt: Date.now(),
  }
}

describe('wcs store', () => {
  beforeEach(() => {
    resetGM()
  })

  afterEach(() => {
    resetGM()
  })

  it('sanitizes corrupt or outdated store data back to the default subscription', () => {
    GM_setValue(STORAGE_WCS_RULES_KEY, { schemaVersion: 999, subscriptions: [] })
    const subscriptions = loadWcsSubscriptions()
    expect(subscriptions).toHaveLength(1)
    expect(subscriptions[0]).toMatchObject({
      sourceUrl: DEFAULT_WCS_SUBSCRIPTION_URL,
      enabled: true,
    })
  })

  it('drops invalid cached Rule Lists and duplicate subscription URLs', () => {
    const invalid = createRuleList()
    invalid.rules[0]!.semantics = ['Bad Semantic']
    const broken = { ...createSubscription('https://rules.example.org/broken.json', 'org.example.broken'), ruleList: invalid }
    const valid = createSubscription('https://rules.example.org/valid.json', 'org.example.valid')
    saveWcsSubscriptions([broken, valid, { ...valid }])
    const subscriptions = loadWcsSubscriptions()
    expect(subscriptions.map(item => item.sourceUrl)).toEqual([
      DEFAULT_WCS_SUBSCRIPTION_URL,
      'https://rules.example.org/broken.json',
      'https://rules.example.org/valid.json',
    ])
    expect(subscriptions[1]?.ruleList).toBeUndefined()
    expect(subscriptions[2]?.ruleList?.meta.id).toBe('org.example.valid')
  })

  it('starts with the editable default subscription', () => {
    const subscriptions = loadWcsSubscriptions()
    expect(subscriptions).toHaveLength(1)
    expect(subscriptions[0]).toMatchObject({
      sourceUrl: DEFAULT_WCS_SUBSCRIPTION_URL,
      enabled: true,
    })
    expect(subscriptions[0]?.ruleList).toBeUndefined()
  })

  it('stores multiple subscriptions with per-subscription enabled state', () => {
    const a = createSubscription('https://rules.example.org/a.json', 'org.example.a')
    const b = createSubscription('https://rules.example.org/b.json', 'org.example.b')
    upsertWcsSubscription(a)
    upsertWcsSubscription(b)
    expect(loadWcsSubscriptions().map(item => item.sourceUrl)).toEqual([
      DEFAULT_WCS_SUBSCRIPTION_URL,
      'https://rules.example.org/a.json',
      'https://rules.example.org/b.json',
    ])

    const updatedA = createSubscription('https://rules.example.org/a.json', 'org.example.a')
    updatedA.version = '1.2.0'
    upsertWcsSubscription(updatedA)
    expect(loadWcsSubscriptions()).toHaveLength(3)
    expect(loadWcsSubscriptions()[1]?.version).toBe('1.2.0')

    setWcsSubscriptionEnabled('https://rules.example.org/a.json', false)
    expect(loadWcsSubscriptions()[1]?.enabled).toBe(false)
    const enabledForRules = loadWcsRuleLists()
    expect(enabledForRules.some(list => list.meta.id === 'org.example.a')).toBe(false)
    expect(enabledForRules.some(list => list.meta.id === 'org.example.b')).toBe(true)

    setWcsSubscriptionEnabled('https://rules.example.org/a.json', true)
    expect(loadWcsRuleLists().some(list => list.meta.id === 'org.example.a')).toBe(true)

    saveWcsSubscriptions([b])
    expect(loadWcsSubscriptions().map(item => item.sourceUrl)).toEqual([
      DEFAULT_WCS_SUBSCRIPTION_URL,
      'https://rules.example.org/b.json',
    ])

    removeWcsSubscription('https://rules.example.org/b.json')
    expect(loadWcsSubscriptions().map(item => item.sourceUrl)).toEqual([DEFAULT_WCS_SUBSCRIPTION_URL])
  })

  it('keeps the built-in default subscription non-removable and stores auto update intervals', () => {
    expect(isBuiltinSubscription(DEFAULT_WCS_SUBSCRIPTION_URL)).toBe(true)
    removeWcsSubscription(DEFAULT_WCS_SUBSCRIPTION_URL)
    expect(loadWcsSubscriptions()).toHaveLength(1)
    expect(loadWcsSubscriptions()[0]?.sourceUrl).toBe(DEFAULT_WCS_SUBSCRIPTION_URL)

    setWcsSubscriptionUpdateInterval(DEFAULT_WCS_SUBSCRIPTION_URL, 60)
    expect(loadWcsSubscriptions()[0]?.updateInterval).toBe(60)
    setWcsSubscriptionUpdateInterval(DEFAULT_WCS_SUBSCRIPTION_URL, 0)
    expect(loadWcsSubscriptions()[0]?.updateInterval).toBeUndefined()
  })

  it('keeps built-in identity and custom name when the built-in URL changes', () => {
    setWcsSubscriptionMeta(DEFAULT_WCS_SUBSCRIPTION_URL, { name: 'My note', updateInterval: 30 })
    const builtin = loadWcsSubscriptions()[0]!
    expect(builtin.name).toBe('My note')
    expect(builtin.updateInterval).toBe(30)
    expect(isBuiltinSubscriptionEntry(builtin)).toBe(true)

    const moved = { ...builtin, sourceUrl: 'https://mirror.example.org/builtin.json' }
    saveWcsSubscriptions([moved])
    const subscriptions = loadWcsSubscriptions()
    expect(subscriptions).toHaveLength(1)
    expect(subscriptions[0]).toMatchObject({
      sourceUrl: 'https://mirror.example.org/builtin.json',
      builtin: true,
      name: 'My note',
    })
    removeWcsSubscription('https://mirror.example.org/builtin.json')
    expect(loadWcsSubscriptions()).toHaveLength(1)
    removeWcsSubscription('https://mirror.example.org/builtin.json', true)
    expect(loadWcsSubscriptions()[0]?.sourceUrl).toBe(DEFAULT_WCS_SUBSCRIPTION_URL)
  })

  it('restores the default subscription when saved data omits it', () => {
    GM_setValue(STORAGE_WCS_RULES_KEY, {
      schemaVersion: 3,
      subscriptions: [{ sourceUrl: 'https://rules.example.org/only.json', enabled: true }],
    })
    expect(loadWcsSubscriptions().map(item => item.sourceUrl)).toEqual([
      DEFAULT_WCS_SUBSCRIPTION_URL,
      'https://rules.example.org/only.json',
    ])
  })
})
