import type { RuleList, UpdateMetadata } from '@web-content-scope/core'
import type { WcsFetcher, WcsHttpResponse, WcsSubscriptionState } from '../../../src/core/wcs/subscription'
import { describe, expect, it } from 'vitest'
import {
  checkForUpdate,
  compareSemver,
  downloadUpdate,
  fetchSubscription,
  isAllowedSubscriptionUrl,
  sha256Hex,
} from '../../../src/core/wcs/subscription'

const encoder = new TextEncoder()

function createRuleList(id = 'org.example.test', version = '1.0.0'): RuleList {
  return {
    format: 'wcs/1.0-draft',
    meta: {
      id,
      version,
      title: 'Example Rule List',
    },
    matches: [
      {
        id: 'example',
        include: [{ pathname: '/*' }],
      },
    ],
    rules: [
      {
        name: 'main',
        match: 'example',
        semantics: ['main-content'],
        locators: [{ name: 'main-css', type: 'css', value: 'main' }],
      },
    ],
  }
}

function fetcherFor(routes: Record<string, { status?: number, body?: string }>): WcsFetcher {
  return async (url: string): Promise<WcsHttpResponse> => {
    const route = routes[url]
    if (!route) {
      throw new Error(`Unexpected url: ${url}`)
    }
    return { status: route.status ?? 200, bytes: encoder.encode(route.body ?? '') }
  }
}

async function createUpdateFixture() {
  const ruleList = createRuleList('org.example.test', '1.1.0')
  const bytes = encoder.encode(JSON.stringify(ruleList))
  const sha256 = await sha256Hex(bytes)
  const metadata: UpdateMetadata = {
    format: 'wcs-update/1.0',
    meta: {
      id: 'org.example.test',
      version: '1.1.0',
      title: 'Example Rule List',
      download_url: 'https://rules.example.org/latest.json',
    },
    sha256,
  }
  return { ruleList, bytes, sha256, metadata }
}

describe('wcs subscription', () => {
  it('fetches a Rule List directly and verifies its digest', async () => {
    const ruleList = createRuleList()
    const bytes = encoder.encode(JSON.stringify(ruleList))
    const sha256 = await sha256Hex(bytes)
    const fetcher = fetcherFor({
      'https://rules.example.org/rules.json': { body: JSON.stringify(ruleList) },
    })

    const result = await fetchSubscription('https://rules.example.org/rules.json', fetcher)
    expect(result.ok).toBe(true)
    expect(result.ruleList?.meta.id).toBe('org.example.test')
    expect(result.sha256).toBe(sha256)
  })

  it('allows http and https subscription URLs and rejects other protocols', async () => {
    expect(isAllowedSubscriptionUrl('https://rules.example.org/rules.json')).toBe(true)
    expect(isAllowedSubscriptionUrl('http://localhost:3001/builtin.json')).toBe(true)
    expect(isAllowedSubscriptionUrl('ftp://example.com/rules.json')).toBe(false)
    expect(isAllowedSubscriptionUrl('not a url')).toBe(false)

    const ruleList = createRuleList()
    const localFetcher = fetcherFor({
      'http://localhost:3001/builtin.json': { body: JSON.stringify(ruleList) },
    })
    const httpUrl = await fetchSubscription('http://localhost:3001/builtin.json', localFetcher)
    expect(httpUrl.ok).toBe(true)
    expect(httpUrl.ruleList?.meta.id).toBe('org.example.test')

    const invalidProtocol = await fetchSubscription('ftp://rules.example.org/rules.json', fetcherFor({}))
    expect(invalidProtocol.ok).toBe(false)
    expect(invalidProtocol.diagnostics.some(item => item.code === 'invalid-rule-list')).toBe(true)
  })

  it('rejects HTTP errors, invalid JSON and invalid Rule Lists', async () => {
    const httpError = await fetchSubscription(
      'https://rules.example.org/rules.json',
      fetcherFor({ 'https://rules.example.org/rules.json': { status: 500 } }),
    )
    expect(httpError.ok).toBe(false)
    expect(httpError.diagnostics.some(item => item.code === 'fetch-failed')).toBe(true)

    const invalidJson = await fetchSubscription(
      'https://rules.example.org/rules.json',
      fetcherFor({ 'https://rules.example.org/rules.json': { body: '{' } }),
    )
    expect(invalidJson.ok).toBe(false)
    expect(invalidJson.diagnostics.some(item => item.code === 'invalid-rule-list')).toBe(true)

    const invalidRuleList = createRuleList()
    invalidRuleList.rules[0]!.semantics = ['Bad Semantic']
    const invalid = await fetchSubscription(
      'https://rules.example.org/rules.json',
      fetcherFor({ 'https://rules.example.org/rules.json': { body: JSON.stringify(invalidRuleList) } }),
    )
    expect(invalid.ok).toBe(false)
    expect(invalid.diagnostics.some(item => item.code === 'invalid-semantic')).toBe(true)
  })

  it('checks update metadata by version and rejects mismatched ids or invalid metadata', async () => {
    const fixture = await createUpdateFixture()
    const locked: WcsSubscriptionState = {
      sourceUrl: 'https://rules.example.org/rules.json',
      id: 'org.example.test',
      version: '1.0.0',
      sha256: 'a'.repeat(64),
      updateUrl: 'https://rules.example.org/update.json',
      downloadUrl: 'https://rules.example.org/rules.json',
      ruleList: createRuleList(),
      updatedAt: Date.now(),
    }

    const available = await checkForUpdate(locked, fetcherFor({
      'https://rules.example.org/update.json': { body: JSON.stringify(fixture.metadata) },
    }))
    expect(available.ok).toBe(true)
    expect(available.available).toBe(true)
    expect(available.version).toBe('1.1.0')

    const upToDate = await checkForUpdate({ ...locked, version: '1.1.0' }, fetcherFor({
      'https://rules.example.org/update.json': { body: JSON.stringify(fixture.metadata) },
    }))
    expect(upToDate.ok).toBe(true)
    expect(upToDate.available).toBe(false)

    const wrongId = { ...fixture.metadata, meta: { ...fixture.metadata.meta, id: 'org.example.other' } }
    const idMismatch = await checkForUpdate(locked, fetcherFor({
      'https://rules.example.org/update.json': { body: JSON.stringify(wrongId) },
    }))
    expect(idMismatch.ok).toBe(false)
    expect(idMismatch.diagnostics.some(item => item.code === 'invalid-update-metadata')).toBe(true)

    const badMetadata = { ...fixture.metadata, format: 'wcs-update/2.0' }
    const invalid = await checkForUpdate(locked, fetcherFor({
      'https://rules.example.org/update.json': { body: JSON.stringify(badMetadata) },
    }))
    expect(invalid.ok).toBe(false)
    expect(invalid.diagnostics.some(item => item.code === 'invalid-update-metadata')).toBe(true)
  })

  it('downloads an update, verifies sha256 and document identity', async () => {
    const fixture = await createUpdateFixture()
    const fetcher = fetcherFor({
      'https://rules.example.org/latest.json': { body: JSON.stringify(fixture.ruleList) },
    })

    const result = await downloadUpdate(fixture.metadata, fetcher)
    expect(result.ok).toBe(true)
    expect(result.ruleList?.meta.version).toBe('1.1.0')
    expect(result.sha256).toBe(fixture.sha256)

    const mismatch = await downloadUpdate({ ...fixture.metadata, sha256: 'b'.repeat(64) }, fetcher)
    expect(mismatch.ok).toBe(false)
    expect(mismatch.diagnostics.some(item => item.code === 'integrity-mismatch')).toBe(true)
  })

  it('compares SemVer versions including prereleases', () => {
    expect(compareSemver('1.1.0', '1.0.0')).toBeGreaterThan(0)
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0)
    expect(compareSemver('1.0.0-draft.1', '1.0.0-draft.2')).toBeLessThan(0)
    expect(compareSemver('1.0.0', '1.0.0-draft.2')).toBeGreaterThan(0)
  })
})
