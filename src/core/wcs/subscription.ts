import type { Diagnostic, RuleList, UpdateMetadata } from '@web-content-scope/core'
import { GM_xmlhttpRequest } from '$'
import { validateRuleList, validateUpdateMetadata } from '@web-content-scope/core'

export const DEFAULT_WCS_SUBSCRIPTION_URL = 'https://raw.githubusercontent.com/lete114/chrome-translate/main/rules/builtin.json'

export function isAllowedSubscriptionUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  }
  catch {
    return false
  }
}

export interface WcsHttpResponse {
  status: number
  bytes: Uint8Array
}

export type WcsFetcher = (url: string) => Promise<WcsHttpResponse>

export interface WcsSubscriptionConfig {
  sourceUrl: string
  enabled: boolean
}

export interface WcsSubscriptionState extends WcsSubscriptionConfig {
  id: string
  version: string
  sha256: string
  updateUrl?: string
  downloadUrl?: string
  ruleList: RuleList
  updatedAt: number
  updateInterval?: number
  name?: string
  builtin?: boolean
}

/** Subscription entry stored in GM storage: config is always present; cached RuleList fields are optional until fetched. */
export type WcsSubscriptionEntry = WcsSubscriptionConfig & Partial<Omit<WcsSubscriptionState, 'sourceUrl' | 'enabled'>> & { error?: string }

export interface FetchSubscriptionResult {
  ok: boolean
  ruleList?: RuleList
  sha256?: string
  diagnostics: Diagnostic[]
}

export interface CheckUpdateResult {
  ok: boolean
  available: boolean
  version?: string
  metadata?: UpdateMetadata
  ruleList?: RuleList
  sha256?: string
  diagnostics: Diagnostic[]
}

export interface DownloadUpdateResult {
  ok: boolean
  ruleList?: RuleList
  sha256?: string
  diagnostics: Diagnostic[]
}

function diagnostic(code: string, message?: string, path?: string): Diagnostic {
  return { code, severity: 'error', message, path }
}

export function gmFetch(url: string): Promise<WcsHttpResponse> {
  return new Promise<WcsHttpResponse>((resolve, reject) => {
    GM_xmlhttpRequest({
      method: 'GET',
      url,
      responseType: 'arraybuffer',
      onload: (response) => {
        const raw = response.response
        const bytes = raw instanceof ArrayBuffer
          ? new Uint8Array(raw)
          : new TextEncoder().encode(response.responseText ?? '')
        resolve({ status: response.status, bytes })
      },
      onerror: () => {
        reject(new Error(`Failed to fetch ${url}`))
      },
    })
  })
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')
}

async function fetchBytes(url: string, fetcher: WcsFetcher): Promise<{ ok: boolean, bytes?: Uint8Array, diagnostics: Diagnostic[] }> {
  if (!isAllowedSubscriptionUrl(url)) {
    return { ok: false, diagnostics: [diagnostic('invalid-rule-list', 'URL must use http:// or https://')] }
  }
  let response: WcsHttpResponse
  try {
    response = await fetcher(url)
  }
  catch (err) {
    return { ok: false, diagnostics: [diagnostic('fetch-failed', err instanceof Error ? err.message : String(err))] }
  }
  if (response.status < 200 || response.status >= 300) {
    return { ok: false, diagnostics: [diagnostic('fetch-failed', `HTTP ${response.status}`)] }
  }
  return { ok: true, bytes: response.bytes, diagnostics: [] }
}

function parseJson(bytes: Uint8Array): { ok: boolean, value?: unknown } {
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) as unknown }
  }
  catch {
    return { ok: false }
  }
}

function parseSemver(version: string): { core: [number, number, number], prerelease: string[] } | null {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9a-z.-]+))?(?:\+[0-9a-z.-]+)?$/i.exec(version)
  if (!match) {
    return null
  }
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split('.') : [],
  }
}

export function compareSemver(a: string, b: string): number {
  const left = parseSemver(a)
  const right = parseSemver(b)
  if (!left || !right) {
    return a === b ? 0 : 1
  }
  for (let i = 0; i < 3; i++) {
    const diff = left.core[i]! - right.core[i]!
    if (diff !== 0) {
      return diff
    }
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) {
    return 0
  }
  if (left.prerelease.length === 0) {
    return 1
  }
  if (right.prerelease.length === 0) {
    return -1
  }
  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let i = 0; i < length; i++) {
    const l = left.prerelease[i]
    const r = right.prerelease[i]
    if (l === undefined) {
      return -1
    }
    if (r === undefined) {
      return 1
    }
    if (l === r) {
      continue
    }
    const lnum = /^\d+$/.test(l)
    const rnum = /^\d+$/.test(r)
    if (lnum && rnum) {
      return Number(l) - Number(r)
    }
    if (lnum) {
      return -1
    }
    if (rnum) {
      return 1
    }
    return l < r ? -1 : 1
  }
  return 0
}

export function createSubscriptionState(
  sourceUrl: string,
  ruleList: RuleList,
  sha256: string,
  enabled = true,
  updateInterval?: number,
  name?: string,
  builtin?: boolean,
): WcsSubscriptionState {
  return {
    sourceUrl,
    enabled,
    id: ruleList.meta.id,
    version: ruleList.meta.version,
    sha256,
    ...(ruleList.meta.update_url ? { updateUrl: ruleList.meta.update_url } : {}),
    ...(ruleList.meta.download_url ? { downloadUrl: ruleList.meta.download_url } : {}),
    ...(updateInterval && updateInterval > 0 ? { updateInterval } : {}),
    ...(name && name.trim() ? { name: name.trim() } : {}),
    ...(builtin ? { builtin: true } : {}),
    ruleList,
    updatedAt: Date.now(),
  }
}

export async function fetchSubscription(
  sourceUrl: string,
  fetcher: WcsFetcher = gmFetch,
): Promise<FetchSubscriptionResult> {
  const fetched = await fetchBytes(sourceUrl, fetcher)
  if (!fetched.ok || !fetched.bytes) {
    return { ok: false, diagnostics: fetched.diagnostics }
  }
  const parsed = parseJson(fetched.bytes)
  if (!parsed.ok) {
    return { ok: false, diagnostics: [diagnostic('invalid-rule-list', 'Rule List is not valid JSON')] }
  }
  const check = validateRuleList(parsed.value as RuleList)
  if (!check.valid) {
    return { ok: false, diagnostics: check.diagnostics }
  }
  return {
    ok: true,
    ruleList: parsed.value as RuleList,
    sha256: await sha256Hex(fetched.bytes),
    diagnostics: [],
  }
}

export async function fetchUpdateMetadata(
  updateUrl: string,
  fetcher: WcsFetcher = gmFetch,
): Promise<{ ok: boolean, metadata?: UpdateMetadata, diagnostics: Diagnostic[] }> {
  const fetched = await fetchBytes(updateUrl, fetcher)
  if (!fetched.ok || !fetched.bytes) {
    return { ok: false, diagnostics: fetched.diagnostics }
  }
  const parsed = parseJson(fetched.bytes)
  if (!parsed.ok) {
    return { ok: false, diagnostics: [diagnostic('invalid-update-metadata', 'update metadata is not valid JSON')] }
  }
  const check = validateUpdateMetadata(parsed.value)
  if (!check.valid) {
    return { ok: false, diagnostics: check.diagnostics }
  }
  return { ok: true, metadata: parsed.value as UpdateMetadata, diagnostics: [] }
}

export async function downloadUpdate(
  metadata: UpdateMetadata,
  fetcher: WcsFetcher = gmFetch,
): Promise<DownloadUpdateResult> {
  const fetched = await fetchBytes(metadata.meta.download_url ?? '', fetcher)
  if (!fetched.ok || !fetched.bytes) {
    return { ok: false, diagnostics: fetched.diagnostics }
  }
  const sha256 = await sha256Hex(fetched.bytes)
  if (sha256 !== metadata.sha256) {
    return { ok: false, diagnostics: [diagnostic('integrity-mismatch', 'sha256 does not match update metadata')] }
  }
  const parsed = parseJson(fetched.bytes)
  if (!parsed.ok) {
    return { ok: false, diagnostics: [diagnostic('invalid-rule-list', 'Rule List is not valid JSON')] }
  }
  const check = validateRuleList(parsed.value as RuleList)
  if (!check.valid) {
    return { ok: false, diagnostics: check.diagnostics }
  }
  const ruleList = parsed.value as RuleList
  if (ruleList.meta.id !== metadata.meta.id || ruleList.meta.version !== metadata.meta.version) {
    return { ok: false, diagnostics: [diagnostic('invalid-rule-list', 'Rule List id/version does not match update metadata')] }
  }
  return { ok: true, ruleList, sha256, diagnostics: [] }
}

export async function checkForUpdate(
  locked: WcsSubscriptionState,
  fetcher: WcsFetcher = gmFetch,
): Promise<CheckUpdateResult> {
  if (!locked.updateUrl) {
    const fetched = await fetchSubscription(locked.sourceUrl, fetcher)
    if (!fetched.ok || !fetched.ruleList || !fetched.sha256) {
      return { ok: false, available: false, diagnostics: fetched.diagnostics }
    }
    if (fetched.ruleList.meta.version === locked.version && fetched.sha256 !== locked.sha256) {
      return {
        ok: false,
        available: false,
        diagnostics: [diagnostic('integrity-mismatch', 'same version has a different digest')],
      }
    }
    return {
      ok: true,
      available: compareSemver(fetched.ruleList.meta.version, locked.version) > 0,
      version: fetched.ruleList.meta.version,
      ruleList: fetched.ruleList,
      sha256: fetched.sha256,
      diagnostics: [],
    }
  }

  const metadataResult = await fetchUpdateMetadata(locked.updateUrl, fetcher)
  if (!metadataResult.ok || !metadataResult.metadata) {
    return { ok: false, available: false, diagnostics: metadataResult.diagnostics }
  }
  const metadata = metadataResult.metadata
  if (metadata.meta.id !== locked.id) {
    return {
      ok: false,
      available: false,
      metadata,
      diagnostics: [diagnostic('invalid-update-metadata', 'update id does not match the installed Rule List', 'meta.id')],
    }
  }
  return {
    ok: true,
    available: compareSemver(metadata.meta.version, locked.version) > 0,
    version: metadata.meta.version,
    metadata,
    diagnostics: [],
  }
}
