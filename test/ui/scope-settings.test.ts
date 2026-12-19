import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cdp } from 'vitest/browser'
import { createEmptyScopeRule, createScopeEntry, mergeScopeEntries } from '../../src/core/scope/rule'
import { buildLocator } from '../../src/core/scope/selector'
import { getCurrentScopeKey, loadScopeRule, saveScopeRule } from '../../src/core/scope/store'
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

function entryFor(selector: string, label?: string) {
  const el = document.querySelector(selector)
  if (!el) {
    throw new Error(`Missing selector: ${selector}`)
  }
  const locator = buildLocator(el)
  if (!locator) {
    throw new Error(`Cannot build locator: ${selector}`)
  }
  return createScopeEntry(locator, label)
}

function missingEntry(label = 'missing') {
  return createScopeEntry({ selector: '.missing', fingerprint: { tag: 'p' } }, label)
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

  it('shows the current host, whole-page mode, and select/reset controls', async () => {
    const { controller, root, q } = await setup()
    controller.openSettings('translate')
    controller.setTranslateSubTab('scope')
    await wait(20)

    expect(q('.ct-scope-block')).toBeTruthy()
    expect(q('[data-scope-key]').textContent).toBe(getCurrentScopeKey())
    expect(q('[data-scope-mode]').textContent).toBe('Whole page')
    expect(q('[data-scope-count-include]').textContent).toBe('0')
    expect(q('[data-scope-count-exclude]').textContent).toBe('0')
    expect(root.querySelector('.ct-scope-list .ct-scope-row')).toBeNull()
    expect(q('.ct-scope-empty')).toBeTruthy()
    expect(q('.ct-scope-empty-title').textContent).toBe('Whole page translation is active')
    expect(q('.ct-scope-warning').classList.contains('hidden')).toBe(true)
    expect(q('.ct-scope-reset').classList.contains('hidden')).toBe(true)

    const spy = vi.spyOn(controller, 'enterScopeInspector').mockImplementation(() => {})
    q<HTMLButtonElement>('.ct-scope-select').click()
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('renders include, exclude, labels and invalid status entries', async () => {
    const { controller, q } = await setup()
    const key = getCurrentScopeKey()
    let rule = createEmptyScopeRule(key)
    rule = mergeScopeEntries(rule, [entryFor('#scope-a', 'Article body')], 'include', document)
    rule = mergeScopeEntries(rule, [missingEntry('Missing area')], 'include', document)
    rule = mergeScopeEntries(rule, [entryFor('#scope-b', 'Sidebar')], 'exclude', document)
    controller.applyScopeRule(rule, false)
    controller.openSettings('translate')
    controller.setTranslateSubTab('scope')
    await wait(20)

    expect(q('[data-scope-mode]').textContent).toBe('Custom areas')
    expect(q('[data-scope-count-include]').textContent).toBe('2')
    expect(q('[data-scope-count-exclude]').textContent).toBe('1')
    expect(q('.ct-scope-warning').classList.contains('hidden')).toBe(false)
    expect(q('.ct-scope-warning').textContent).toContain('1')
    const items = [...q('.ct-scope-list').querySelectorAll('.ct-scope-row')]
    expect(items).toHaveLength(3)

    const articleItem = items.find(item => item.textContent?.includes('Article body'))!
    expect(articleItem.querySelector('.ct-scope-badge')?.textContent).toBe('Include')
    expect(articleItem.querySelector('.ct-scope-badge-invalid')).toBeNull()
    expect(articleItem.querySelector('.ct-scope-selector')?.textContent).toBe('#scope-a')
    expect(articleItem.querySelector('[data-scope-role]')?.getAttribute('data-scope-role')).toBe('include')

    const missingItem = items.find(item => item.textContent?.includes('Missing area'))!
    expect(missingItem.classList.contains('is-invalid')).toBe(true)
    expect(missingItem.querySelector('.ct-scope-badge')?.textContent).toBe('Include')
    expect(missingItem.querySelector('.ct-scope-badge-invalid')?.textContent).toBe('Invalid')

    const excludeItem = items.find(item => item.textContent?.includes('Sidebar'))!
    expect(excludeItem.querySelector('.ct-scope-badge')?.textContent).toBe('Exclude')
    expect(excludeItem.querySelector('[data-scope-role]')?.getAttribute('data-scope-role')).toBe('exclude')
  })

  it('removes entries from the list and keeps excludes after removing the last include', async () => {
    const { controller, q } = await setup()
    const key = getCurrentScopeKey()
    const include = entryFor('#scope-a', 'Article body')
    const exclude = entryFor('#scope-b', 'Sidebar')
    let rule = createEmptyScopeRule(key)
    rule = mergeScopeEntries(rule, [include], 'include', document)
    rule = mergeScopeEntries(rule, [exclude], 'exclude', document)
    controller.applyScopeRule(rule, false)
    controller.openSettings('translate')
    controller.setTranslateSubTab('scope')
    await wait(20)

    const removeInclude = q('.ct-scope-list').querySelector(`[data-scope-role="include"][data-scope-id="${include.id}"]`) as HTMLButtonElement
    removeInclude.click()
    await wait(20)

    expect(controller.state.scope.rule.mode).toBe('all')
    expect(controller.state.scope.rule.include).toHaveLength(0)
    expect(controller.state.scope.rule.exclude).toHaveLength(1)
    expect(q('[data-scope-mode]').textContent).toBe('Whole page')
    expect(q('[data-scope-count-include]').textContent).toBe('0')
    expect(q('[data-scope-count-exclude]').textContent).toBe('1')
    expect(q('.ct-scope-list').querySelector(`[data-scope-role="exclude"][data-scope-id="${exclude.id}"]`)).toBeTruthy()
  })

  it('lists all saved site rules and deletes another site rule', async () => {
    const { controller, q } = await setup()
    const key = getCurrentScopeKey()
    let rule = createEmptyScopeRule(key)
    rule = mergeScopeEntries(rule, [entryFor('#scope-a', 'Article')], 'include', document)
    controller.applyScopeRule(rule, false)
    const other = createEmptyScopeRule('other.example.com')
    other.mode = 'custom'
    other.include = [createScopeEntry({ selector: '#other', fingerprint: { tag: 'div' } }, 'Other area')]
    saveScopeRule(other)

    controller.openSettings('translate')
    controller.setTranslateSubTab('scope')
    await wait(20)

    expect(q('.ct-scope-sites-count').textContent).toBe('2')
    const rows = [...q('.ct-scope-sites-list').querySelectorAll('.ct-scope-site-row')]
    expect(rows).toHaveLength(2)
    const otherRow = rows.find(row => row.textContent?.includes('other.example.com'))!
    expect(otherRow.querySelector('.ct-scope-mode-pill')?.textContent).toBe('Custom areas')
    expect(otherRow.textContent).toContain('Include 1')
    expect(otherRow.textContent).toContain('Exclude 0')

    q<HTMLButtonElement>('.ct-scope-sites-list [data-scope-site-delete="other.example.com"]').click()
    await wait(20)
    expect(loadScopeRule('other.example.com').include).toHaveLength(0)
    expect(q('.ct-scope-sites-count').textContent).toBe('1')
    expect(q('.ct-scope-sites-list').textContent).not.toContain('other.example.com')
  })

  it('scrolls the scope list with the wheel inside settings', async () => {
    const { controller, q } = await setup()
    const key = getCurrentScopeKey()
    let rule = createEmptyScopeRule(key)
    for (let i = 0; i < 16; i++) {
      rule = mergeScopeEntries(rule, [createScopeEntry({ selector: `.item-${i}`, fingerprint: { tag: 'div' } }, `Item ${i}`)], 'include', document)
    }
    controller.applyScopeRule(rule, false)
    controller.openSettings('translate')
    controller.setTranslateSubTab('scope')
    await wait(30)
    const list = q<HTMLElement>('.ct-scope-list')
    list.scrollIntoView({ block: 'center' })
    await wait(30)
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
    const rect = list.getBoundingClientRect()
    const session = cdp() as unknown as CDPSession
    await session.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: rect.left + rect.width / 2, y: rect.top + 40, deltaX: 0, deltaY: 300 })
    await wait(120)
    expect(list.scrollTop).toBeGreaterThan(0)
  })

  it('asks for confirmation before resetting the site rule', async () => {
    const { controller, root, q } = await setup()
    const key = getCurrentScopeKey()
    let rule = createEmptyScopeRule(key)
    rule = mergeScopeEntries(rule, [entryFor('#scope-a', 'Article body')], 'include', document)
    controller.applyScopeRule(rule, false)
    controller.openSettings('translate')
    controller.setTranslateSubTab('scope')
    await wait(20)

    expect(q('.ct-scope-reset').classList.contains('hidden')).toBe(false)
    q<HTMLButtonElement>('.ct-scope-reset').click()
    await wait(20)
    expect(controller.state.confirm.open).toBe(true)
    expect(controller.state.confirm.title).toBe('Reset site translation rule')
    expect(controller.state.confirm.tone).toBe('danger')
    expect(controller.state.confirm.icon).toBe('trash')
    expect(controller.state.scope.rule.include).toHaveLength(1)

    controller.confirmOk()
    await wait(20)

    expect(controller.state.scope.rule.mode).toBe('all')
    expect(controller.state.scope.rule.include).toHaveLength(0)
    expect(controller.state.scope.rule.exclude).toHaveLength(0)
    expect(loadScopeRule(key).include).toHaveLength(0)
    expect(q('[data-scope-mode]').textContent).toBe('Whole page')
    expect(root.querySelector('.ct-scope-list .ct-scope-row')).toBeNull()
    expect(q('.ct-scope-reset').classList.contains('hidden')).toBe(true)
  })
})
