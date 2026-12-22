import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cdp } from 'vitest/browser'
import { loadWcsSubscriptions, upsertWcsSubscription } from '../../src/core/wcs/store'
import { createSubscriptionState, DEFAULT_WCS_SUBSCRIPTION_URL } from '../../src/core/wcs/subscription'
import { setGmRequestHandler } from '../mocks/gm'
import { mountFixture } from './fixture'

interface CDPSession {
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
}

async function setColorScheme(value: 'light' | 'dark'): Promise<void> {
  await (cdp() as unknown as CDPSession).send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  })
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function syncSubscriptions(controller: Awaited<ReturnType<typeof mountFixture>>['controller']) {
  controller.state.wcsRules = { ...controller.state.wcsRules, subscriptions: loadWcsSubscriptions() }
  controller.notify()
}

function makeRuleList(id: string, title: string, description: string) {
  return {
    format: 'wcs/1.0-draft',
    meta: { id, version: '1.0.0', title, description },
    matches: [{ id: 'all', include: [{ pathname: '/*' }] }],
    rules: [
      {
        name: 'main',
        match: 'all',
        semantics: ['main-content'],
        locators: [{ name: 'primary', type: 'css', value: 'main' }],
      },
    ],
  }
}

describe('translation scope settings UI', () => {
  let mounted: Awaited<ReturnType<typeof mountFixture>> | undefined

  beforeEach(async () => {
    await setColorScheme('light')
    document.body.innerHTML = '<div id="scope-fixture"><article id="scope-a"><p>Article</p></article><aside id="scope-b"><p>Aside</p></aside></div>'
  })

  afterEach(async () => {
    mounted?.destroy()
    mounted = undefined
    document.body.innerHTML = ''
    await setColorScheme('light')
  })

  async function setup() {
    mounted = await mountFixture()
    const root = mounted.host.shadowRoot!
    const q = <T extends Element = HTMLElement>(selector: string): T => {
      const el = root.querySelector(selector)
      if (!el) {
        throw new Error(`Missing element: ${selector}`)
      }
      return el as T
    }
    return { controller: mounted.controller, root, q }
  }

  async function openScopeTab(controller: Awaited<ReturnType<typeof setup>>['controller']) {
    controller.openSettings('translate')
    controller.setTranslateSubTab('scope')
    await wait(20)
  }

  it('renders built-in and third-party rule cards in order with switches', async () => {
    const { controller, q } = await setup()
    const third = createSubscriptionState(
      'https://rules.example.org/site.json',
      makeRuleList('org.example.site', 'Example site rules', 'Rules for example site'),
      'a'.repeat(64),
      true,
      30,
    )
    upsertWcsSubscription(third)
    syncSubscriptions(controller)
    await openScopeTab(controller)

    const cards = [...q('[data-scope-cards]').querySelectorAll<HTMLElement>('.ct-scope-card')]
    expect(cards).toHaveLength(2)
    expect(cards[0]!.dataset.scopeCard).toBe(`sub:${DEFAULT_WCS_SUBSCRIPTION_URL}`)
    expect(cards[0]!.querySelector('.ct-scope-card-title')?.textContent).toBe('Built-in rules')
    expect(cards[0]!.querySelector('.ct-scope-card-badge')?.textContent).toBe('Built-in')
    expect(cards[0]!.querySelector('.ct-scope-card-chevron')).not.toBeNull()
    expect(cards[1]!.dataset.scopeCard).toBe('sub:https://rules.example.org/site.json')
    expect(cards[1]!.querySelector('.ct-scope-card-title')?.textContent).toBe('Example site rules')
    expect(cards[1]!.querySelector('.ct-scope-card-desc')?.textContent).toBe('Rules for example site')
    expect(cards[1]!.querySelector('.ct-scope-card-meta')?.textContent).toBe('Just now')
    expect(cards[1]!.querySelector<HTMLButtonElement>('[data-scope-switch]')?.getAttribute('aria-checked')).toBe('true')
  })

  it('shows unloaded and failed subscription states without duplicate text', async () => {
    const { controller, q } = await setup()
    controller.state.wcsRules = {
      ...controller.state.wcsRules,
      subscriptions: [
        ...controller.state.wcsRules.subscriptions,
        {
          sourceUrl: 'https://rules.example.org/pending.json',
          enabled: true,
        },
        {
          sourceUrl: 'https://rules.example.org/failed.json',
          enabled: false,
          ruleList: makeRuleList('org.example.failed', 'Failed rules', 'Cached rules with failed refresh'),
          updatedAt: Date.now() - 2 * 60 * 60_000,
          error: 'fetch-failed',
        },
      ],
    }
    controller.notify()
    await openScopeTab(controller)

    const pending = q<HTMLElement>('[data-scope-card="sub:https://rules.example.org/pending.json"]')
    expect(pending.querySelector('.ct-scope-card-title')?.textContent).toBe('rules.example.org')
    expect(pending.querySelector('.ct-scope-card-desc')?.textContent).toBe('https://rules.example.org/pending.json')
    expect(pending.querySelector('.ct-scope-card-meta')?.textContent).toBe('Not loaded yet')

    const failed = q<HTMLElement>('[data-scope-card="sub:https://rules.example.org/failed.json"]')
    expect(failed.querySelector('.ct-scope-card-meta')?.textContent).toContain('2 hr ago')
    expect(failed.querySelector('.ct-scope-card-error')?.textContent).toContain('Failed to fetch rule list')
  })

  it('toggles subscription enabled state from card switches', async () => {
    const { controller, q } = await setup()
    await openScopeTab(controller)

    const builtinSwitch = q<HTMLButtonElement>(`[data-scope-card="sub:${DEFAULT_WCS_SUBSCRIPTION_URL}"] [data-scope-switch]`)
    builtinSwitch.click()
    await wait(20)
    expect(loadWcsSubscriptions()[0]?.enabled).toBe(false)
    expect(controller.state.scopeDialog.open).toBe(false)
  })

  it('opens the built-in subscription dialog with editable URL and name and saves them', async () => {
    const { controller, q } = await setup()
    const builtin = createSubscriptionState(
      DEFAULT_WCS_SUBSCRIPTION_URL,
      makeRuleList('org.web-content-scope.builtin', 'Built-in rules', 'Official built-in WCS rule list'),
      'b'.repeat(64),
      true,
      15,
    )
    upsertWcsSubscription(builtin)
    syncSubscriptions(controller)
    await openScopeTab(controller)

    q<HTMLElement>(`[data-scope-card="sub:${DEFAULT_WCS_SUBSCRIPTION_URL}"]`).click()
    await wait(20)
    expect(q('#ct-scope-dialog-title').textContent).toBe('Subscription rules')
    const nameInput = q<HTMLInputElement>('#ct-scope-sub-name')
    const urlInput = q<HTMLInputElement>('#ct-scope-sub-url')
    expect(nameInput.value).toBe('Built-in rules')
    expect(urlInput.value).toBe(DEFAULT_WCS_SUBSCRIPTION_URL)
    expect(urlInput.readOnly).toBe(false)
    expect(q<HTMLButtonElement>('[data-scope-dialog-delete]').classList.contains('hidden')).toBe(true)
    const intervalInput = q<HTMLInputElement>('#ct-scope-sub-interval')
    expect(intervalInput.value).toBe('15')
    expect(q('.ct-scope-label-row .ct-scope-field-hint')?.textContent).toContain('0')

    nameInput.value = 'My built-in note'
    intervalInput.value = '60'
    q<HTMLButtonElement>('[data-scope-dialog-save]').click()
    await wait(30)
    expect(controller.state.scopeDialog.open).toBe(false)
    const saved = loadWcsSubscriptions().find(item => item.sourceUrl === DEFAULT_WCS_SUBSCRIPTION_URL)
    expect(saved?.updateInterval).toBe(60)
    expect(saved?.name).toBe('My built-in note')
    const card = q<HTMLElement>(`[data-scope-card="sub:${DEFAULT_WCS_SUBSCRIPTION_URL}"]`)
    expect(card.querySelector('.ct-scope-card-title')?.textContent).toBe('My built-in note')
    expect(card.querySelector('.ct-scope-card-badge')?.textContent).toBe('Built-in')
  })

  it('edits and deletes a third-party subscription from the dialog', async () => {
    const { controller, q } = await setup()
    const third = createSubscriptionState(
      'https://rules.example.org/site.json',
      makeRuleList('org.example.site', 'Example site rules', 'Rules for example site'),
      'c'.repeat(64),
      true,
      10,
    )
    upsertWcsSubscription(third)
    syncSubscriptions(controller)
    await openScopeTab(controller)

    q<HTMLElement>('[data-scope-card="sub:https://rules.example.org/site.json"]').click()
    await wait(20)
    const urlInput = q<HTMLInputElement>('#ct-scope-sub-url')
    expect(urlInput.readOnly).toBe(false)
    expect(q<HTMLButtonElement>('[data-scope-dialog-delete]').classList.contains('hidden')).toBe(false)

    const intervalInput = q<HTMLInputElement>('#ct-scope-sub-interval')
    intervalInput.value = '120'
    q<HTMLButtonElement>('[data-scope-dialog-save]').click()
    await wait(30)
    expect(loadWcsSubscriptions().find(item => item.sourceUrl === 'https://rules.example.org/site.json')?.updateInterval).toBe(120)

    q<HTMLElement>('[data-scope-card="sub:https://rules.example.org/site.json"]').click()
    await wait(20)
    q<HTMLButtonElement>('[data-scope-dialog-delete]').click()
    await wait(20)
    expect(controller.state.confirm.open).toBe(true)
    controller.confirmOk()
    await wait(20)
    expect(controller.state.scopeDialog.open).toBe(false)
    expect(loadWcsSubscriptions().some(item => item.sourceUrl === 'https://rules.example.org/site.json')).toBe(false)
    expect(q('[data-scope-cards]').querySelector('[data-scope-card="sub:https://rules.example.org/site.json"]')).toBeNull()
  })

  it('does not store the old title as a custom name when only the subscription URL changes', async () => {
    const { controller, q } = await setup()
    const third = createSubscriptionState(
      'https://rules.example.org/old.json',
      makeRuleList('org.example.old', 'Old title', 'Old description'),
      'd'.repeat(64),
      true,
    )
    upsertWcsSubscription(third)
    syncSubscriptions(controller)
    await openScopeTab(controller)

    q<HTMLElement>('[data-scope-card="sub:https://rules.example.org/old.json"]').click()
    await wait(20)
    const urlInput = q<HTMLInputElement>('#ct-scope-sub-url')
    expect(urlInput.value).toBe('https://rules.example.org/old.json')
    urlInput.value = 'https://rules.example.org/new.json'

    setGmRequestHandler((options) => {
      const bytes = new TextEncoder().encode(JSON.stringify(
        makeRuleList('org.example.new', 'New title', 'New description'),
      ))
      options.onload({ status: 200, response: bytes.buffer, responseText: '' })
    })
    q<HTMLButtonElement>('[data-scope-dialog-save]').click()
    await wait(60)

    const saved = loadWcsSubscriptions().find(item => item.sourceUrl === 'https://rules.example.org/new.json')
    expect(saved?.ruleList?.meta.title).toBe('New title')
    expect(saved?.name).toBeUndefined()
    const card = q<HTMLElement>('[data-scope-card="sub:https://rules.example.org/new.json"]')
    expect(card.querySelector('.ct-scope-card-title')?.textContent).toBe('New title')
    setGmRequestHandler(undefined)
  })

  it('does not store the fallback hostname as a custom name when an unloaded subscription URL changes', async () => {
    const { controller, q } = await setup()
    const pending = {
      sourceUrl: 'https://rules.example.org/pending.json',
      enabled: true,
    }
    controller.state.wcsRules = {
      ...controller.state.wcsRules,
      subscriptions: [...controller.state.wcsRules.subscriptions, pending],
    }
    controller.notify()
    await openScopeTab(controller)

    q<HTMLElement>('[data-scope-card="sub:https://rules.example.org/pending.json"]').click()
    await wait(20)
    const nameInput = q<HTMLInputElement>('#ct-scope-sub-name')
    const urlInput = q<HTMLInputElement>('#ct-scope-sub-url')
    expect(nameInput.value).toBe('rules.example.org')
    urlInput.value = 'https://rules.example.org/new-unloaded.json'

    setGmRequestHandler((options) => {
      const bytes = new TextEncoder().encode(JSON.stringify(
        makeRuleList('org.example.unloaded', 'Unloaded new title', 'New description'),
      ))
      options.onload({ status: 200, response: bytes.buffer, responseText: '' })
    })
    q<HTMLButtonElement>('[data-scope-dialog-save]').click()
    await wait(60)

    const saved = loadWcsSubscriptions().find(item => item.sourceUrl === 'https://rules.example.org/new-unloaded.json')
    expect(saved?.ruleList?.meta.title).toBe('Unloaded new title')
    expect(saved?.name).toBeUndefined()
    expect(q<HTMLElement>('[data-scope-card="sub:https://rules.example.org/new-unloaded.json"]')
      .querySelector('.ct-scope-card-title')
      ?.textContent).toBe('Unloaded new title')
    setGmRequestHandler(undefined)
  })

  it('opens add subscription dialog and keeps it open on invalid URL with inline error', async () => {
    const { controller, q } = await setup()
    await openScopeTab(controller)
    const addBtn = q<HTMLButtonElement>('[data-scope-add]')
    addBtn.click()
    await wait(20)

    expect(q('#ct-scope-dialog-title').textContent).toBe('Subscription rules')
    expect(q<HTMLButtonElement>('[data-scope-dialog-refresh]').classList.contains('hidden')).toBe(true)
    expect(q<HTMLButtonElement>('[data-scope-dialog-delete]').classList.contains('hidden')).toBe(true)
    const urlInput = q<HTMLInputElement>('#ct-scope-sub-url')
    expect(urlInput.value).toBe('')
    urlInput.value = 'ftp://rules.example.org/rules.json'
    q<HTMLButtonElement>('[data-scope-dialog-save]').click()
    await wait(30)

    expect(controller.state.scopeDialog.open).toBe(true)
    expect(urlInput.value).toBe('ftp://rules.example.org/rules.json')
    expect(q('.ct-scope-dialog .ct-scope-warning').classList.contains('hidden')).toBe(false)
    expect(q('.ct-scope-dialog .ct-scope-warning').textContent).toContain('http://')
  })

  it('closes the dialog from cancel and backdrop', async () => {
    const { controller, q } = await setup()
    await openScopeTab(controller)
    q<HTMLButtonElement>('[data-scope-add]').click()
    await wait(20)
    q<HTMLButtonElement>('[data-scope-dialog-cancel]').click()
    await wait(20)
    expect(controller.state.scopeDialog.open).toBe(false)
    expect(q('.ct-scope-dialog').closest('.ct-backdrop')?.classList.contains('hidden')).toBe(true)
  })
})
