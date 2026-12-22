import type { AppController } from '../../src/ui/controller'
import type { LFUCache } from '../../src/utils/LFUCache'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cdp, page } from 'vitest/browser'
import { logger } from '../../src/utils/logger'
import { gmStore } from '../mocks/gm'
import { createFakeCache, mountFixture, PROTO_CACHE_ITEMS } from './fixture'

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

async function moveMouse(x: number, y: number): Promise<void> {
  await (cdp() as unknown as CDPSession).send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
}

async function clickAt(x: number, y: number): Promise<void> {
  const session = cdp() as unknown as CDPSession
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function waitFor(check: () => boolean, timeout = 800): Promise<void> {
  const start = Date.now()
  while (!check() && Date.now() - start < timeout) {
    await wait(16)
  }
}

function setPageBackground(color: string): void {
  document.documentElement.style.background = color
  document.body.style.background = color
}

function changeValue(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string, eventName: 'input' | 'change' = 'change'): void {
  el.value = value
  el.dispatchEvent(new Event(eventName, { bubbles: true }))
}

function makeFakeRenderer(controller: AppController) {
  const state = { running: false, busy: false }
  const instance = {
    language: { from: 'en', to: 'zh-CN' },
    translator: {
      detectPageLanguage: vi.fn(async () => 'en'),
      translate: vi.fn(async () => '译文'),
      registerProvider: vi.fn(),
      getProvider: vi.fn(() => undefined),
      setProvider: vi.fn(),
    },
    setLanguage: vi.fn((lang: { from: string, to: string }) => {
      instance.language = lang
    }),
    clearElements: vi.fn(),
    useHTML: false,
    batchSize: 6,
    mode: 'bilingual',
    translateCache: createFakeCache([]),
    isRunning: false,
  }
  const fake = {
    instance,
    isTranslating: () => state.running,
    isBusy: () => state.busy,
    start: vi.fn(() => {
      state.running = true
      instance.isRunning = true
    }),
    stop: vi.fn(() => {
      state.running = false
      instance.isRunning = false
    }),
  }
  ;(controller as any).renderer = fake
  return { fake, state, instance }
}

describe('ui interactions', () => {
  let mounted: Awaited<ReturnType<typeof mountFixture>> | undefined

  beforeEach(async () => {
    await setColorScheme('light')
    document.body.style.margin = '0'
    setPageBackground('#fafbfc')
  })

  afterEach(async () => {
    mounted?.destroy()
    mounted = undefined
    await moveMouse(1, 1)
    document.body.style.margin = ''
    document.documentElement.style.background = ''
    document.body.style.background = ''
    document.body.innerHTML = ''
    logger.clear()
    await page.viewport(900, 640)
    await setColorScheme('light')
  })

  async function setup(overrides?: Parameters<typeof mountFixture>[0]) {
    mounted = await mountFixture(overrides)
    const root = mounted.host.shadowRoot!
    const q = <T extends Element = HTMLElement>(selector: string): T => {
      const el = root.querySelector(selector)
      if (!el) {
        throw new Error(`Missing element: ${selector}`)
      }
      return el as T
    }
    const qa = <T extends Element = HTMLElement>(selector: string): T[] => [...root.querySelectorAll(selector)] as T[]
    return { mounted, controller: mounted.controller, root, q, qa }
  }

  it('opens/closes settings and switches tabs via click and keyboard', async () => {
    const { controller, q, qa } = await setup()
    q('.ct-fab-settings').click()
    await wait(20)
    expect(controller.state.settingsOpen).toBe(true)
    expect(q('.ct-backdrop').classList.contains('hidden')).toBe(false)
    expect(q('.ct-main-title').textContent).toBe('Translate')
    expect(q('.ct-backdrop').classList.contains('hidden')).toBe(false)

    q('#ct-tab-cache').click()
    expect(controller.state.activeTab).toBe('cache')
    expect(q('.ct-main-title').textContent).toBe('Cache')
    expect(q('#ct-panel-cache').classList.contains('hidden')).toBe(false)
    expect(q('#ct-panel-translate').classList.contains('hidden')).toBe(true)

    const tabs = qa<HTMLButtonElement>('.ct-tab')
    expect(tabs).toHaveLength(5)
    tabs[0].focus()
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(controller.state.activeTab).toBe('general')
    expect(q('#ct-tab-general').getAttribute('aria-selected')).toBe('true')
    expect(q('#ct-tab-general').tabIndex).toBe(0)
    expect(q('#ct-tab-translate').tabIndex).toBe(-1)
    expect(q('.ct-main-title').textContent).toBe('General')
    expect(q('#ct-panel-general').classList.contains('hidden')).toBe(false)

    tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
    expect(controller.state.activeTab).toBe('logs')
    tabs[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
    expect(controller.state.activeTab).toBe('translate')

    q('.ct-main-head .ct-btn').click()
    expect(controller.state.settingsOpen).toBe(false)
    expect(q('.ct-backdrop').classList.contains('hidden')).toBe(true)
  })

  it('switches translate internal tabs via click and keyboard', async () => {
    const { controller, q, qa } = await setup()
    controller.state.settingsOpen = true
    controller.setTab('translate')
    await wait(20)

    const subtabs = qa<HTMLButtonElement>('.ct-subtab')
    expect(subtabs).toHaveLength(4)
    expect(controller.state.translateSubTab).toBe('basic')
    expect(q('#ct-subpanel-basic').classList.contains('hidden')).toBe(false)
    expect(q('#ct-subpanel-bilingual').classList.contains('hidden')).toBe(true)
    expect(q('#ct-subpanel-scope').classList.contains('hidden')).toBe(true)
    expect(q('#ct-subpanel-provider').classList.contains('hidden')).toBe(true)

    q('#ct-subtab-provider').click()
    await wait(20)
    expect(controller.state.translateSubTab).toBe('provider')
    expect(q('#ct-subpanel-provider').classList.contains('hidden')).toBe(false)
    expect(q('#ct-subpanel-basic').classList.contains('hidden')).toBe(true)
    expect(q('#ct-subtab-provider').getAttribute('aria-selected')).toBe('true')
    expect(q('#ct-subtab-provider').tabIndex).toBe(0)
    expect(q('#ct-subtab-basic').tabIndex).toBe(-1)

    q('#ct-subtab-provider').focus()
    q('#ct-subtab-provider').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    expect(controller.state.translateSubTab).toBe('basic')
    expect(q('#ct-subtab-basic').getAttribute('aria-selected')).toBe('true')
    q('#ct-subtab-basic').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
    expect(controller.state.translateSubTab).toBe('provider')
    expect(q('#ct-subtab-provider').getAttribute('aria-selected')).toBe('true')
  })

  it('switches theme and interface language from General settings and persists config', async () => {
    const { mounted, controller, q } = await setup()
    controller.state.settingsOpen = true
    controller.setTab('general')
    await wait(20)

    const darkBtn = q<HTMLButtonElement>('.ct-panel-general [data-theme-val="dark"]')
    darkBtn.click()
    expect(controller.state.config.theme).toBe('dark')
    expect(mounted.host.getAttribute('data-theme')).toBe('dark')
    expect(darkBtn.getAttribute('aria-checked')).toBe('true')
    expect((gmStore.get('ct-config') as any).theme).toBe('dark')

    q('.ct-sidebar-foot .ct-btn').click()
    expect(controller.state.config.theme).toBe('auto')
    expect(mounted.host.getAttribute('data-theme')).toBe('auto')
    expect(controller.state.toast.message).toBe('Appearance: Follow System')

    const localeSelect = q<HTMLSelectElement>('.ct-panel-general select[aria-label="Interface Language"]')
    expect(Array.from(localeSelect.options).map(option => option.value)).toEqual(['auto', 'en', 'zh'])
    changeValue(localeSelect, 'zh')
    expect(controller.state.uiLocale).toBe('zh')
    expect(q('#ct-tab-translate span').textContent).toBe('翻译设置')
    expect(q('#ct-tab-general span').textContent).toBe('通用设置')
    expect(q('.ct-main-title').textContent).toBe('通用设置')
    expect(q('.ct-panel-translate .ct-section-title').textContent).toBe('翻译')

    const labelOf = (select: HTMLSelectElement, value: string): string | undefined =>
      Array.from(select.options).find(option => option.value === value)?.textContent ?? undefined
    expect(labelOf(q<HTMLSelectElement>('#ct-src-lang'), 'auto')).toBe('自动检测')
    expect(labelOf(q<HTMLSelectElement>('#ct-src-lang'), 'en')).toBe('英语')
    expect(labelOf(q<HTMLSelectElement>('#ct-dst-lang'), 'zh-CN')).toBe('简体中文')
    expect(labelOf(q<HTMLSelectElement>('#ct-dst-lang'), 'zh-TW')).toBe('繁体中文')
    expect(labelOf(q<HTMLSelectElement>('#ct-dst-lang'), 'ja')).toBe('日语')
    expect(q('.ct-panel-translate [data-val="text"]').textContent).toBe('纯文本')
    expect(q('.ct-panel-translate [data-val="bilingual"]').textContent).toBe('双语')
    expect(q('.ct-panel-translate [data-val="replace"]').textContent).toBe('替换')
    expect(q('.ct-panel-translate [data-val="chrome"]').textContent).toBe('Chrome 内置 AI')
    expect(q('.ct-panel-translate [data-val="openai"]').textContent).toBe('OpenAI Responses API')

    // Unknown configured language codes also fall back to localized display names
    controller.state.config.language.to = 'en-US'
    controller.notify()
    await wait(10)
    expect(labelOf(q<HTMLSelectElement>('#ct-dst-lang'), 'en-US')).toBe('美国英语')
    controller.state.config.language.to = 'zh-CN'
    controller.notify()
    await wait(10)

    changeValue(localeSelect, 'en')
    expect(q('#ct-tab-translate span').textContent).toBe('Translate')
    expect(q('#ct-tab-general span').textContent).toBe('General')
    expect(labelOf(q<HTMLSelectElement>('#ct-src-lang'), 'en')).toBe('English')
    expect(labelOf(q<HTMLSelectElement>('#ct-dst-lang'), 'zh-CN')).toBe('Chinese (Simplified)')
    expect(labelOf(q<HTMLSelectElement>('#ct-dst-lang'), 'zh-TW')).toBe('Chinese (Traditional)')
    expect(q('.ct-panel-translate [data-val="text"]').textContent).toBe('Text')
    expect(q('.ct-panel-translate [data-val="bilingual"]').textContent).toBe('Bilingual')
    expect(q('.ct-panel-translate [data-val="replace"]').textContent).toBe('Replace')
    expect(q('.ct-panel-translate [data-val="chrome"]').textContent).toBe('Chrome Built-in AI')
  })

  it('switches bilingual style presets, custom CSS, preview and visibility', async () => {
    const { controller, q, qa } = await setup()
    controller.state.settingsOpen = true
    controller.setTranslateSubTab('bilingual')
    await wait(20)
    const { instance } = makeFakeRenderer(controller)
    ;(instance as any).setBilingualStyle = vi.fn()

    const styleBtns = qa<HTMLButtonElement>('.ct-panel-translate [data-bstyle]')
    expect(styleBtns.map(btn => btn.dataset.bstyle)).toEqual(['accent', 'plain', 'card', 'divider', 'custom'])
    expect(styleBtns[0].getAttribute('aria-checked')).toBe('true')
    expect(q('.ct-bilingual-preview-translation').dataset.previewStyle).toBe('accent')
    expect(q('.ct-bilingual-custom').classList.contains('hidden')).toBe(true)

    styleBtns[2].click()
    expect(controller.state.config.bilingualStyle).toBe('card')
    expect(styleBtns[2].getAttribute('aria-checked')).toBe('true')
    expect(q('.ct-bilingual-preview-translation').dataset.previewStyle).toBe('card')
    expect((instance as any).setBilingualStyle).toHaveBeenLastCalledWith('card', 'color: #5b6470;\nborder-left-color: #7c3aed;')
    expect((gmStore.get('ct-config') as any).bilingualStyle).toBe('card')

    styleBtns[4].click()
    expect(controller.state.config.bilingualStyle).toBe('custom')
    expect(q('.ct-bilingual-custom').classList.contains('hidden')).toBe(false)
    expect(q('.ct-bilingual-preview-translation').dataset.previewStyle).toBe('accent')
    const textarea = q<HTMLTextAreaElement>('#ct-bilingual-custom-css')
    expect(textarea.maxLength).toBe(5000)
    expect(textarea.value).toBe('color: #5b6470;\nborder-left-color: #7c3aed;')
    changeValue(textarea, 'color: #123456;\nborder-left-color: #7c3aed;', 'input')
    expect(controller.state.config.bilingualCustomCss).toBe('color: #123456;\nborder-left-color: #7c3aed;')
    expect((instance as any).setBilingualStyle).toHaveBeenLastCalledWith('custom', 'color: #123456;\nborder-left-color: #7c3aed;')
    expect((gmStore.get('ct-config') as any).bilingualCustomCss).toBe('color: #123456;\nborder-left-color: #7c3aed;')
    await waitFor(() => getComputedStyle(q('.ct-bilingual-preview-translation')).color === 'rgb(18, 52, 86)')
    expect(getComputedStyle(q('.ct-bilingual-preview-translation')).color).toBe('rgb(18, 52, 86)')
    expect(getComputedStyle(q('.ct-bilingual-preview-translation')).borderLeftColor).toBe('rgb(124, 58, 237)')

    // Clearing and selecting custom again restores the default declaration block.
    changeValue(textarea, 'color: red;', 'input')
    await waitFor(() => getComputedStyle(q('.ct-bilingual-preview-translation')).color === 'rgb(255, 0, 0)')
    expect(getComputedStyle(q('.ct-bilingual-preview-translation')).color).toBe('rgb(255, 0, 0)')
    changeValue(textarea, '', 'input')
    expect(controller.state.config.bilingualCustomCss).toBe('')
    styleBtns[2].click()
    expect(q('.ct-bilingual-preview-translation').getAttribute('style')).toBeNull()
    styleBtns[4].click()
    expect(textarea.value).toBe('color: #5b6470;\nborder-left-color: #7c3aed;')
    expect(controller.state.config.bilingualCustomCss).toBe('color: #5b6470;\nborder-left-color: #7c3aed;')
    await waitFor(() => getComputedStyle(q('.ct-bilingual-preview-translation')).color === 'rgb(91, 100, 112)')
    expect(getComputedStyle(q('.ct-bilingual-preview-translation')).color).toBe('rgb(91, 100, 112)')

    controller.setDisplayMode('replace')
    await wait(10)
    expect(q('.ct-bilingual-settings').classList.contains('hidden')).toBe(true)
    controller.setDisplayMode('bilingual')
    await wait(10)
    expect(q('.ct-bilingual-settings').classList.contains('hidden')).toBe(false)
  })

  it('applies explicit light/dark themes regardless of system preference', async () => {
    const { mounted, controller, q } = await setup()
    await setColorScheme('dark')
    controller.setTheme('light')
    await wait(20)
    expect(mounted.host.getAttribute('data-theme')).toBe('light')
    expect(getComputedStyle(q('.ct-dialog')).backgroundColor).toBe('rgb(255, 255, 255)')

    await setColorScheme('light')
    controller.setTheme('dark')
    await wait(20)
    expect(mounted.host.getAttribute('data-theme')).toBe('dark')
    expect(getComputedStyle(q('.ct-dialog')).backgroundColor).toBe('rgb(26, 28, 30)')

    controller.setTheme('auto')
    await wait(20)
    expect(getComputedStyle(q('.ct-dialog')).backgroundColor).toBe('rgb(255, 255, 255)')
  })

  it('updates translate settings and disables translation when languages match', async () => {
    const { controller, q, qa } = await setup()
    const { fake, instance } = makeFakeRenderer(controller)
    controller.state.ball.disabled = false

    qa<HTMLButtonElement>('.ct-panel-translate [data-val="html"]')[0].click()
    expect(controller.state.config.mode).toBe('html')
    expect(instance.useHTML).toBe(true)

    const displayBtns = qa<HTMLButtonElement>('.ct-panel-translate [data-val="replace"]')
    displayBtns[0].click()
    expect(controller.state.config.displayMode).toBe('replace')
    expect(instance.mode).toBe('replace')

    const sw = q<HTMLButtonElement>('.ct-switch')
    sw.click()
    expect(controller.state.config.selectionTranslate).toBe(false)
    expect(sw.getAttribute('aria-checked')).toBe('false')
    sw.click()
    expect(controller.state.config.selectionTranslate).toBe(true)

    const batch = q<HTMLInputElement>('#ct-batch-size')
    changeValue(batch, '12')
    expect(controller.state.config.batchSize).toBe(12)
    expect(instance.batchSize).toBe(12)

    const src = q<HTMLSelectElement>('#ct-src-lang')
    const dst = q<HTMLSelectElement>('#ct-dst-lang')
    changeValue(src, 'ja')
    await wait(10)
    expect(controller.state.config.language.from).toBe('ja')
    changeValue(dst, 'en')
    await wait(10)
    expect(controller.state.config.language.to).toBe('en')
    expect(controller.state.ball.disabled).toBe(false)
    expect(fake.instance.language.to).toBe('en')

    changeValue(src, 'en')
    await wait(10)
    expect(controller.state.ball.disabled).toBe(true)
    q('.ct-fab-main').click()
    expect(controller.state.toast.message).toBe('Translation is disabled on this page')
  })

  it('handles provider, OpenAI fields, API key visibility and model fetch', async () => {
    const { controller, q, qa } = await setup({ provider: 'chrome' })
    controller.state.settingsOpen = true
    controller.setTranslateSubTab('provider')
    await wait(20)
    const providerBtns = qa<HTMLButtonElement>('.ct-provider-card ~ * [data-val]').length ? [] : qa<HTMLButtonElement>('.ct-row [data-val="openai"]')
    providerBtns[0].click()
    expect(controller.state.config.provider).toBe('openai')
    expect(q('.ct-provider-card').classList.contains('hidden')).toBe(false)
    await wait(20)
    expect(controller.state.models.loading).toBe(false)

    const apiKey = q<HTMLInputElement>('#ct-api-key')
    expect(apiKey.type).toBe('password')
    q('.ct-input-suffix-btn').click()
    expect(apiKey.type).toBe('text')
    q('.ct-input-suffix-btn').click()
    expect(apiKey.type).toBe('password')

    changeValue(apiKey, 'sk-test', 'input')
    changeValue(q<HTMLInputElement>('#ct-base-url'), 'https://example.com/v1', 'input')
    changeValue(q<HTMLInputElement>('#ct-temp'), '0.7')
    changeValue(q<HTMLInputElement>('#ct-max-tokens'), '2048')
    changeValue(q<HTMLTextAreaElement>('#ct-prompt'), 'Custom prompt', 'input')
    changeValue(q<HTMLSelectElement>('#ct-model'), 'gpt-4o')
    expect(controller.state.config.openai.apiKey).toBe('sk-test')
    expect(controller.state.config.openai.baseUrl).toBe('https://example.com/v1')
    expect(controller.state.config.openai.temperature).toBe(0.7)
    expect(controller.state.config.openai.maxTokens).toBe(2048)
    expect(controller.state.config.openai.prompt).toBe('Custom prompt')
    expect(controller.state.config.openai.model).toBe('gpt-4o')
    expect((gmStore.get('ct-config') as any).openai.apiKey).toBe('sk-test')

    qa<HTMLButtonElement>('.ct-row [data-val="chrome"]')[0].click()
    expect(controller.state.config.provider).toBe('chrome')
    expect(q('.ct-provider-card').classList.contains('hidden')).toBe(true)
  })

  it('applies a translucent blurred header only while settings content is scrolled', async () => {
    const { controller, q } = await setup()
    controller.state.settingsOpen = true
    controller.setTranslateSubTab('provider')
    controller.notify()
    await wait(30)

    const main = q('.ct-main')
    const head = q('.ct-main-head')
    expect(head.classList.contains('is-scrolled')).toBe(false)
    expect(getComputedStyle(head).backdropFilter).toBe('none')

    main.scrollTop = 120
    await waitFor(() => head.classList.contains('is-scrolled'))
    await waitFor(() => getComputedStyle(head).backgroundColor === 'rgba(255, 255, 255, 0.74)')
    expect(head.classList.contains('is-scrolled')).toBe(true)
    const scrolledStyle = getComputedStyle(head)
    expect(scrolledStyle.backdropFilter).toContain('blur(12px)')
    expect(scrolledStyle.backgroundColor).toBe('rgba(255, 255, 255, 0.74)')
    expect(scrolledStyle.boxShadow).not.toBe('none')

    main.scrollTop = 0
    await waitFor(() => !head.classList.contains('is-scrolled'))
    expect(main.scrollTop).toBe(0)
    expect(head.classList.contains('is-scrolled')).toBe(false)

    // Switching tabs resets scroll and clears the glass state.
    main.scrollTop = 120
    await waitFor(() => head.classList.contains('is-scrolled'))
    expect(head.classList.contains('is-scrolled')).toBe(true)
    controller.setTab('cache')
    await wait(40)
    expect(main.scrollTop).toBe(0)
    expect(head.classList.contains('is-scrolled')).toBe(false)

    // Dark theme glass surface
    controller.setTheme('dark')
    controller.setTab('translate')
    await wait(40)
    main.scrollTop = 120
    await waitFor(() => head.classList.contains('is-scrolled'))
    await waitFor(() => getComputedStyle(head).backgroundColor === 'rgba(26, 28, 30, 0.74)')
    expect(getComputedStyle(head).backgroundColor).toBe('rgba(26, 28, 30, 0.74)')
  })

  it('keeps cache and logs toolbars pinned while their lists scroll', async () => {
    const { controller, q } = await setup()
    const many = Array.from({ length: 20 }, (_, index) => ({
      key: `en->zh-CN:Source text ${index}`,
      value: `译文 ${index}`,
      freq: 20 - index,
      timestamp: Date.now() - index,
    }))
    controller.state.cache = createFakeCache(many) as unknown as LFUCache<string>
    controller.state.settingsOpen = true
    controller.notify()
    await wait(30)
    controller.setTab('cache')
    await wait(40)

    const main = q('.ct-main')
    const head = q('.ct-main-head')
    const cacheToolbar = q('.ct-panel-cache > .ct-toolbar')
    const headBottom = head.getBoundingClientRect().bottom
    const initialToolbarTop = cacheToolbar.getBoundingClientRect().top
    expect(initialToolbarTop).toBeCloseTo(headBottom, 0)
    expect(Number.parseFloat(getComputedStyle(cacheToolbar).paddingTop)).toBeGreaterThanOrEqual(8)
    main.scrollTop = 200
    await waitFor(() => main.classList.contains('is-scrolled'))
    await wait(30)
    expect(main.scrollTop).toBeGreaterThan(0)
    expect(getComputedStyle(cacheToolbar).position).toBe('sticky')
    expect(getComputedStyle(cacheToolbar).backgroundColor).toBe('rgb(255, 255, 255)')
    expect(cacheToolbar.getBoundingClientRect().top).toBeCloseTo(initialToolbarTop, 0)

    // Logs toolbar stays pinned as well
    controller.setTab('logs')
    await wait(40)
    for (let i = 0; i < 30; i++) {
      logger.info(`Log entry ${i}`)
    }
    controller.notify()
    await wait(40)
    const logsMain = q('.ct-main')
    const logsHead = q('.ct-main-head')
    const logsToolbar = q('.ct-panel-logs > .ct-toolbar')
    const logsHeadBottom = logsHead.getBoundingClientRect().bottom
    const initialLogsToolbarTop = logsToolbar.getBoundingClientRect().top
    expect(initialLogsToolbarTop).toBeCloseTo(logsHeadBottom, 0)
    logsMain.scrollTop = 200
    await waitFor(() => logsMain.classList.contains('is-scrolled'))
    await wait(30)
    expect(logsMain.scrollTop).toBeGreaterThan(0)
    expect(logsToolbar.getBoundingClientRect().top).toBeCloseTo(initialLogsToolbarTop, 0)
  })

  it('renders a centered themed toast with plugin icon and smooth enter/exit', async () => {
    const { controller, q } = await setup()
    const layer = q('.ct-toast-layer')
    const toast = q('.ct-toast')
    expect(layer.dataset.visible).toBe('false')
    expect(toast.getAttribute('role')).toBe('status')
    expect(toast.getAttribute('aria-live')).toBe('polite')
    expect(q('.ct-toast-icon svg')).not.toBeNull()
    expect(getComputedStyle(toast).visibility).toBe('hidden')

    controller.cycleTheme()
    await waitFor(() => layer.dataset.visible === 'true')
    await waitFor(() => getComputedStyle(toast).opacity === '1')
    expect(q('.ct-toast-text').textContent).toBe('Appearance: Light')
    expect(toast.getAttribute('aria-live')).toBe('polite')
    expect(getComputedStyle(toast).visibility).toBe('visible')

    const rect = toast.getBoundingClientRect()
    const contentWidth = document.documentElement.clientWidth
    expect(Math.abs(rect.left + rect.width / 2 - contentWidth / 2)).toBeLessThanOrEqual(1)
    expect(rect.bottom).toBeCloseTo(document.documentElement.clientHeight - 24, 0)
    expect(getComputedStyle(q('.ct-toast-icon')).width).toBe('24px')
    expect(getComputedStyle(q('.ct-toast-icon svg')).width).toBe('14px')

    controller.setTheme('dark')
    await waitFor(() => getComputedStyle(toast).backgroundColor === 'rgb(26, 28, 30)')
    controller.setTheme('light')
    await waitFor(() => getComputedStyle(toast).backgroundColor === 'rgb(255, 255, 255)')

    controller.state.toast.visible = false
    controller.notify()
    await waitFor(() => getComputedStyle(toast).visibility === 'hidden')
    expect(getComputedStyle(toast).opacity).toBe('0')
  })

  it('prevents background page scroll while wheeling inside or outside the settings scroll area', async () => {
    const { controller, q } = await setup()
    const filler = document.createElement('div')
    filler.style.height = '3000px'
    document.body.appendChild(filler)
    window.scrollTo(0, 0)

    const many = Array.from({ length: 24 }, (_, index) => ({
      key: `en->zh-CN:Source text ${index}`,
      value: `译文 ${index}`,
      freq: 24 - index,
      timestamp: Date.now() - index,
    }))
    controller.state.cache = createFakeCache(many) as unknown as LFUCache<string>
    controller.openSettings('cache')
    await wait(40)

    const main = q<HTMLElement>('.ct-main')
    const sidebar = q('.ct-sidebar')
    expect(getComputedStyle(main).overscrollBehavior).toBe('contain')
    await waitFor(() => main.scrollHeight > main.clientHeight)
    expect(main.scrollHeight).toBeGreaterThan(main.clientHeight)
    const session = cdp() as unknown as CDPSession
    const wheel = async (x: number, y: number, deltaY: number): Promise<void> => {
      await session.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
    }
    const wheelAt = async (x: number, y: number, deltaY: number): Promise<void> => {
      await wheel(x, y, deltaY)
      await wait(60)
    }
    const wheelUntil = async (
      x: number,
      y: number,
      deltaY: number,
      check: () => boolean,
      timeout = 2000,
    ): Promise<void> => {
      const start = Date.now()
      do {
        await wheel(x, y, deltaY)
        await wait(60)
      } while (!check() && Date.now() - start < timeout)
    }
    const mainRect = main.getBoundingClientRect()
    const sidebarRect = sidebar.getBoundingClientRect()

    await wheelUntil(mainRect.left + 80, mainRect.top + 120, 400, () => main.scrollTop > 0)
    expect(main.scrollTop).toBeGreaterThan(0)
    expect(window.scrollY).toBe(0)

    await wheelUntil(
      mainRect.left + 80,
      mainRect.top + 120,
      500,
      () => main.scrollTop + main.clientHeight >= main.scrollHeight - 1,
    )
    expect(main.scrollTop + main.clientHeight).toBeGreaterThanOrEqual(main.scrollHeight - 1)
    expect(window.scrollY).toBe(0)

    // Wheel outside the scroll container is blocked too.
    await wheelAt(sidebarRect.left + 30, sidebarRect.top + 30, 500)
    expect(window.scrollY).toBe(0)

    // Wheeling up at the top edge must not chain to the page.
    main.scrollTop = 0
    await wheelAt(mainRect.left + 80, mainRect.top + 120, -400)
    expect(main.scrollTop).toBe(0)
    expect(window.scrollY).toBe(0)
  })

  it('resets settings to defaults after confirmation', async () => {
    const { controller, q } = await setup()
    controller.state.settingsOpen = true
    controller.setTheme('dark')
    controller.notify()
    await wait(20)

    controller.setTab('general')
    await wait(20)
    const resetBtn = q<HTMLButtonElement>('.ct-panel-general .ct-btn-danger')
    resetBtn.click()
    await wait(20)
    expect(q('#ct-confirm-title').textContent).toBe('Reset Settings')
    expect(q('.ct-backdrop-high:not(.hidden)')).toBeTruthy()
    const cancel = [...q('.ct-backdrop-high:not(.hidden)').querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Cancel')!
    cancel.click()
    expect(controller.state.config.theme).toBe('dark')
    expect(q('#ct-confirm-title').closest('.ct-backdrop')?.classList.contains('hidden')).toBe(true)

    resetBtn.click()
    await wait(20)
    const ok = [...q('.ct-backdrop-high:not(.hidden)').querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Reset')!
    ok.click()
    await wait(20)
    expect(controller.state.config.theme).toBe('auto')
    expect(controller.state.config.provider).toBe('chrome')
    expect(controller.state.config.batchSize).toBe(6)
    expect(controller.state.config.bilingualStyle).toBe('accent')
    expect(controller.state.config.bilingualCustomCss).toBe('color: #5b6470;\nborder-left-color: #7c3aed;')
    expect(controller.state.settingsOpen).toBe(false)
    expect(controller.state.toast.message).toBe('Settings reset to default')
  })

  it('renders, filters, edits, deletes and clears cache entries', async () => {
    const { controller, q, qa } = await setup()
    controller.state.settingsOpen = true
    controller.setTab('cache')
    await wait(30)

    expect(q('.ct-panel-cache .ct-count-pill').textContent).toBe('4 entries')
    expect(qa('.ct-cache-item')).toHaveLength(4)
    const first = qa('.ct-cache-item')[0]
    expect(first.querySelector('.ct-cache-src')?.textContent).toContain('The best browser utilities')
    expect(first.querySelector('.ct-lang-badge')?.textContent).toBe('EN → ZH-CN')
    expect(first.querySelector('.ct-freq-badge')?.textContent).toBe('14×')
    expect(first.querySelector('.ct-cache-dst')?.textContent).toContain('最好的浏览器')

    const search = q<HTMLInputElement>('.ct-panel-cache .ct-input-with-prefix')
    changeValue(search, 'shadow', 'input')
    expect(qa('.ct-cache-item')).toHaveLength(1)
    changeValue(search, 'zzz', 'input')
    expect(qa('.ct-cache-item')).toHaveLength(0)
    expect(q('.ct-empty-title').textContent).toBe('No matching entries')
    q<HTMLButtonElement>('.ct-clear-search').click()
    expect(qa('.ct-cache-item')).toHaveLength(4)
    expect(search.value).toBe('')

    // Sort select updates state
    const sort = q<HTMLSelectElement>('.ct-panel-cache select[aria-label="Sort cache"]')
    changeValue(sort, 'recent')
    expect(controller.state.cacheSort).toBe('recent')

    // Edit first entry
    qa<HTMLButtonElement>('.ct-edit-cache')[0].click()
    await wait(20)
    expect(q('#ct-edit-title').textContent).toBe('Edit Cache Entry')
    expect(q('.ct-backdrop-high:not(.hidden) .ct-lang-badge').textContent).toBe('EN → ZH-CN')
    expect(q('.ct-backdrop-high:not(.hidden) .ct-freq-badge').textContent).toBe('Used 14 times')
    const dst = q<HTMLTextAreaElement>('#ct-edit-dst')
    expect(dst.value).toContain('最好的浏览器')
    changeValue(dst, '新的译文')
    q('.ct-backdrop-high:not(.hidden) .ct-btn-primary').click()
    await wait(20)
    expect(controller.state.edit.open).toBe(false)
    expect(controller.state.cache!.get(PROTO_CACHE_ITEMS[0].key)).toBe('新的译文')
    expect(qa('.ct-cache-item')[0].querySelector('.ct-cache-dst')?.textContent).toBe('新的译文')
    expect(controller.state.toast.message).toBe('Cache entry updated')

    // Delete one entry
    qa<HTMLButtonElement>('.ct-del-cache')[1].click()
    await wait(20)
    expect(qa('.ct-cache-item')).toHaveLength(3)
    expect(q('.ct-panel-cache .ct-count-pill').textContent).toBe('3 entries')
    expect(controller.state.toast.message).toBe('Cache entry removed')

    // Clear all with confirmation
    q('.ct-panel-cache .ct-btn-danger').click()
    await wait(20)
    expect(q('#ct-confirm-title').textContent).toBe('Clear all cached entries?')
    const cancel = [...q('.ct-backdrop-high:not(.hidden)').querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Cancel')!
    cancel.click()
    expect(controller.state.cache!.info().totalItems).toBe(3)

    q('.ct-panel-cache .ct-btn-danger').click()
    await wait(20)
    const ok = [...q('.ct-backdrop-high:not(.hidden)').querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Clear All')!
    ok.click()
    await wait(20)
    expect(controller.state.cache!.info().totalItems).toBe(0)
    expect(q('.ct-panel-cache .ct-count-pill').textContent).toBe('0 entries')
    expect(q('.ct-panel-cache .ct-empty-title').textContent).toBe('No cached translations yet')
    expect(controller.state.toast.message).toBe('Cache cleared')
  })

  it('filters, refreshes and clears logs', async () => {
    const { controller, q, qa } = await setup()
    controller.state.settingsOpen = true
    controller.setTab('logs')
    await wait(30)

    expect(q('.ct-panel-logs .ct-count-pill').textContent).toBe('5 logs')
    expect(qa('.ct-log-item')).toHaveLength(5)
    expect(qa('.ct-log-item')[0].querySelector('.ct-log-msg')?.textContent).toContain('Initialized Shadow DOM')

    const filterBtns = qa<HTMLButtonElement>('.ct-panel-logs [data-level]')
    filterBtns.find(b => b.dataset.level === 'WARN')!.click()
    expect(controller.state.logFilter).toBe('WARN')
    expect(qa('.ct-log-item')).toHaveLength(1)
    expect(qa('.ct-log-item')[0].querySelector('.ct-log-level')?.textContent).toBe('WARN')
    expect(q('.ct-panel-logs .ct-count-pill').textContent).toBe('1 log')

    filterBtns.find(b => b.dataset.level === 'ERROR')!.click()
    expect(qa('.ct-log-item')[0].querySelector('.ct-log-msg')?.textContent).toContain('Selection request failed')

    filterBtns.find(b => b.dataset.level === 'ALL')!.click()
    expect(qa('.ct-log-item')).toHaveLength(5)

    logger.info('Fresh log entry')
    q('.ct-panel-logs .ct-btn-secondary').click()
    await wait(10)
    expect(qa('.ct-log-item')).toHaveLength(6)

    q('.ct-panel-logs .ct-btn-danger').click()
    await wait(10)
    expect(qa('.ct-log-item')).toHaveLength(0)
    expect(q('.ct-panel-logs .ct-empty-title').textContent).toBe('No logs recorded')
    expect(controller.state.toast.message).toBe('Logs cleared')
  })

  it('shows selection button, translates with loading/error/cache, copies and closes', async () => {
    const { controller, q } = await setup()
    const { instance } = makeFakeRenderer(controller)
    controller.state.cache = createFakeCache([]) as unknown as LFUCache<string>

    const p = document.createElement('p')
    p.textContent = 'Hello world'
    document.body.appendChild(p)
    const range = document.createRange()
    range.selectNodeContents(p)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 30, clientY: 90 }))
    await wait(520)
    expect(controller.state.selection.phase).toBe('button')
    expect(controller.state.selection.posX).toBe(38)
    expect(controller.state.selection.posY).toBe(98)
    const selBtn = q<HTMLButtonElement>('.ct-sel-btn')
    expect(selBtn.classList.contains('hidden')).toBe(false)
    expect(selBtn.style.left).toBe('38px')
    expect(selBtn.style.top).toBe('98px')
    expect(selBtn.querySelector('svg')?.getAttribute('width')).toBe('20')

    const selCore = selBtn.querySelector<HTMLElement>('.ct-sel-btn-core')!
    const fab = q<HTMLButtonElement>('.ct-fab')
    const fabMain = q<HTMLButtonElement>('.ct-fab-main')
    const selStyle = getComputedStyle(selBtn)
    const coreStyle = getComputedStyle(selCore)
    const fabStyle = getComputedStyle(fab)
    const fabMainStyle = getComputedStyle(fabMain)
    expect(selStyle.width).toBe(fabStyle.width)
    expect(selStyle.height).toBe(fabStyle.height)
    expect(selStyle.backgroundColor).toBe(fabStyle.backgroundColor)
    expect(selStyle.borderTopWidth).toBe('0px')
    expect(coreStyle.width).toBe(fabMainStyle.width)
    expect(coreStyle.height).toBe(fabMainStyle.height)
    expect(coreStyle.backgroundColor).toBe(fabMainStyle.backgroundColor)
    expect(coreStyle.color).toBe(fabMainStyle.color)
    expect(coreStyle.borderRadius).toBe(fabMainStyle.borderRadius)
    const selRect = selBtn.getBoundingClientRect()
    await moveMouse(selRect.left + selRect.width / 2, selRect.top + selRect.height / 2)
    await wait(160)
    expect(getComputedStyle(selCore).backgroundColor).toBe('rgb(0, 176, 163)')
    await moveMouse(1, 1)

    // The outer ring follows the interface theme.
    controller.setTheme('dark')
    await waitFor(() => getComputedStyle(selBtn).backgroundColor === 'rgb(26, 28, 30)')
    expect(getComputedStyle(selBtn).backgroundColor).toBe('rgb(26, 28, 30)')
    controller.setTheme('light')
    await waitFor(() => getComputedStyle(selBtn).backgroundColor === 'rgb(255, 255, 255)')
    expect(getComputedStyle(selBtn).backgroundColor).toBe('rgb(255, 255, 255)')

    let resolveTranslate!: (value: string) => void
    instance.translator.translate.mockReturnValueOnce(new Promise<string>((resolve) => {
      resolveTranslate = resolve
    }))
    selBtn.click()
    await wait(20)
    expect(controller.state.selection.phase).toBe('popover')
    expect(controller.state.selection.loading).toBe(true)
    expect(q('.ct-popover').classList.contains('hidden')).toBe(false)
    expect(q('.ct-popover-body .ct-skeleton')).not.toBeNull()
    expect(q('.ct-popover-foot').textContent).toContain('OpenAI Responses API · gpt-4o-mini')
    expect(q('.ct-popover-foot').textContent).toContain('Cached')

    resolveTranslate('你好，世界')
    await wait(20)
    expect(controller.state.selection.loading).toBe(false)
    expect(controller.state.selection.translatedText).toBe('你好，世界')
    expect(controller.state.selection.cached).toBe(false)
    expect(q('.ct-popover-body').textContent).toBe('你好，世界')
    expect(q('.ct-popover-lang').textContent).toBe('EN → ZH-CN')
    expect(q('.ct-popover-foot').textContent).toContain('Translated')

    q('.ct-popover-head .ct-btn').click()
    expect(controller.state.toast.message).toBe('Copied to clipboard')
    expect(await import('../mocks/gm').then(m => m.getClipboard())).toBe('你好，世界')

    q('.ct-popover-head .ct-btn:last-child').click()
    expect(controller.state.selection.phase).toBe('hidden')

    // Cache hit path
    const cache = createFakeCache([{ key: 'en->zh-CN:Hello world', value: '缓存译文', freq: 1, timestamp: Date.now() }])
    controller.state.cache = cache as unknown as LFUCache<string>
    controller.state.selection.selectedText = 'Hello world'
    controller.openSelectionPopover({ left: 100, bottom: 100 })
    await wait(20)
    expect(controller.state.selection.loading).toBe(false)
    expect(controller.state.selection.cached).toBe(true)
    expect(q('.ct-popover-body').textContent).toBe('缓存译文')
    expect(q('.ct-popover-foot').textContent).toContain('Cached')
    q('.ct-popover-head .ct-btn:last-child').click()

    // Error then retry success
    controller.state.cache = createFakeCache([]) as unknown as LFUCache<string>
    instance.translator.translate.mockRejectedValueOnce(new Error('Request timed out. Check your connection and try again.'))
    controller.state.selection.selectedText = 'Hello again'
    controller.openSelectionPopover({ left: 120, bottom: 120 })
    await wait(20)
    expect(controller.state.selection.error).toBe('Request timed out. Check your connection and try again.')
    expect(q('.ct-notice-error').textContent).toContain('Request timed out')
    expect(q('.ct-popover-foot').classList.contains('hidden')).toBe(true)
    instance.translator.translate.mockResolvedValueOnce('再次你好')
    q('.ct-notice-error .ct-btn').click()
    await wait(20)
    expect(controller.state.selection.error).toBe('')
    expect(q('.ct-popover-body').textContent).toBe('再次你好')
    expect(q('.ct-popover-foot').classList.contains('hidden')).toBe(false)

    window.dispatchEvent(new Event('scroll'))
    expect(controller.state.selection.phase).toBe('hidden')
  })

  it('toggles translation states and animates pointer drag snapping', async () => {
    await page.viewport(900, 640)
    const { controller, q } = await setup()
    const { fake } = makeFakeRenderer(controller)
    controller.state.ball.disabled = false
    controller.notify()
    await wait(20)

    const ball = q('.ct-fab')
    const main = q<HTMLButtonElement>('.ct-fab-main')
    const settings = q<HTMLButtonElement>('.ct-fab-settings')
    expect(ball.dataset.state).toBe('ready')
    expect(ball.dataset.vdir).toBe('down')

    main.click()
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(controller.state.ball.translated).toBe(true)
    expect(ball.dataset.state).toBe('translated')
    expect(main.getAttribute('aria-label')).toBe('Restore original')
    expect(q('.ct-fab-main svg')?.classList.contains('ct-icon-check')).toBe(true)

    controller.state.ball.busy = true
    controller.notify()
    await wait(20)
    expect(ball.dataset.state).toBe('translating')
    expect(main.getAttribute('aria-busy')).toBe('true')
    expect(main.getAttribute('aria-label')).toBe('Translating page...')
    expect(q('.ct-fab-main svg')?.classList.contains('ct-icon-spin')).toBe(true)

    controller.state.ball.busy = false
    controller.notify()
    await wait(20)
    expect(ball.dataset.state).toBe('translated')
    expect(main.getAttribute('aria-busy')).toBe('false')
    expect(q('.ct-fab-main svg')?.classList.contains('ct-icon-check')).toBe(true)

    main.click()
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.instance.clearElements).toHaveBeenCalledTimes(1)
    expect(controller.state.ball.translated).toBe(false)
    expect(ball.dataset.state).toBe('ready')
    expect(controller.state.toast.message).toBe('Restored original text')

    // Drag to left side with pointer events
    const pointerDown = new PointerEvent('pointerdown', { bubbles: true, composed: true, button: 0, pointerId: 1, clientX: 866, clientY: 350 })
    ball.dispatchEvent(pointerDown)
    ball.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 420, clientY: 300 }))
    await wait(20)
    expect(ball.dataset.dragging).toBe('true')
    expect(ball.dataset.state).toBe('ready')

    ball.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 100, clientY: 200 }))
    ball.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 100, clientY: 200 }))
    expect(ball.dataset.snapping).toBe('true')
    expect(ball.style.left).toBe('0px')
    await wait(320)
    expect(ball.dataset.snapping).toBeUndefined()
    expect(ball.dataset.dragging).toBeUndefined()
    expect(controller.state.config.side).toBe('left')
    expect(controller.state.config.position.y).toBe('29%')
    expect(ball.dataset.side).toBe('left')
    expect(ball.style.left).toBe('')
    expect(ball.style.top).toBe('29%')
    expect((gmStore.get('ct-config') as any).side).toBe('left')

    // Hover expands vertically on the left side, main stays above scope above settings
    await moveMouse(20, 206)
    await wait(260)
    const scope = q<HTMLButtonElement>('.ct-fab-scope')
    expect(getComputedStyle(ball).width).toBe('40px')
    expect(getComputedStyle(ball).height).toBe('109px')
    expect(getComputedStyle(settings).opacity).toBe('1')
    expect(getComputedStyle(scope).opacity).toBe('1')
    const ballRect = ball.getBoundingClientRect()
    const mainRect = main.getBoundingClientRect()
    const settingsRect = settings.getBoundingClientRect()
    const scopeRect = scope.getBoundingClientRect()
    expect(ballRect.left).toBeCloseTo(0, 0)
    expect(mainRect.top).toBeGreaterThanOrEqual(ballRect.top)
    expect(scopeRect.bottom).toBeLessThanOrEqual(ballRect.bottom)
    expect(mainRect.bottom).toBeLessThanOrEqual(scopeRect.top)
    expect(scopeRect.bottom).toBeLessThanOrEqual(settingsRect.top)
  })

  it('keeps the capsule collapsed after drag release until the next pointer move', async () => {
    await page.viewport(900, 640)
    const { controller, root, q } = await setup()
    const ball = q('.ct-fab')
    const main = q<HTMLButtonElement>('.ct-fab-main')
    const settings = q<HTMLButtonElement>('.ct-fab-settings')
    main.focus()
    expect(root.activeElement).toBe(main)

    ball.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, button: 0, pointerId: 1, clientX: 880, clientY: 350 }))
    ball.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 880, clientY: 400 }))
    await wait(20)
    expect(ball.dataset.dragging).toBe('true')
    ball.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 880, clientY: 400 }))
    expect(ball.dataset.hoverSuppressed).toBe('true')
    expect(root.activeElement).toBeNull()

    await wait(320)
    expect(ball.dataset.snapping).toBeUndefined()
    expect(controller.state.config.side).toBe('right')
    // Pointer still sits over the docked ball, but hover is suppressed until it moves.
    expect(getComputedStyle(ball).height).toBe('40px')
    expect(getComputedStyle(settings).opacity).toBe('0')
    expect(getComputedStyle(q('.ct-fab-scope')).opacity).toBe('0')

    await moveMouse(880, 400)
    await wait(260)
    expect(ball.dataset.hoverSuppressed).toBeUndefined()
    expect(getComputedStyle(ball).height).toBe('109px')
    expect(getComputedStyle(settings).opacity).toBe('1')
    expect(getComputedStyle(q('.ct-fab-scope')).opacity).toBe('1')
  })

  it('opens the scope inspector from the floating ball quick action', async () => {
    await page.viewport(900, 640)
    const { controller, q } = await setup()
    const spy = vi.spyOn(controller, 'toggleAreaMode').mockImplementation(() => {})
    q<HTMLButtonElement>('.ct-fab-scope').click()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(q('.ct-fab-scope').getAttribute('aria-label')).toBe('Select areas')
  })

  it('opens settings and toggles translation with real pointer clicks', async () => {
    await page.viewport(900, 640)
    const { controller, root, q } = await setup()
    const { fake } = makeFakeRenderer(controller)
    controller.state.ball.disabled = false
    controller.notify()
    await wait(20)

    await moveMouse(880, 350)
    await wait(260)
    const settings = q<HTMLButtonElement>('.ct-fab-settings')
    expect(getComputedStyle(settings).opacity).toBe('1')
    const settingsRect = settings.getBoundingClientRect()
    await clickAt(settingsRect.left + settingsRect.width / 2, settingsRect.top + settingsRect.height / 2)
    await wait(50)
    expect(controller.state.settingsOpen).toBe(true)
    expect(q('.ct-backdrop').classList.contains('hidden')).toBe(false)

    q('.ct-main-head .ct-btn').click()
    await wait(20)
    expect(controller.state.settingsOpen).toBe(false)

    await moveMouse(1, 1)
    await wait(200)
    const main = q<HTMLButtonElement>('.ct-fab-main')
    const mainRect = main.getBoundingClientRect()
    await clickAt(mainRect.left + mainRect.width / 2, mainRect.top + mainRect.height / 2)
    await wait(50)
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(controller.state.ball.translated).toBe(true)
    expect(root.activeElement).toBeNull()

    // Leaving the ball after a mouse click collapses it again; focus must not pin it open.
    await moveMouse(1, 1)
    await wait(260)
    expect(getComputedStyle(q('.ct-fab')).height).toBe('40px')
    expect(getComputedStyle(q('.ct-fab-settings')).opacity).toBe('0')
  })

  it('expands upward when docked near the bottom edge', async () => {
    await page.viewport(900, 640)
    const { controller, q } = await setup()
    controller.state.config.position = { x: '', y: '88%' }
    controller.notify()
    await wait(30)

    const ball = q('.ct-fab')
    const main = q<HTMLButtonElement>('.ct-fab-main')
    const settings = q<HTMLButtonElement>('.ct-fab-settings')
    expect(ball.dataset.vdir).toBe('up')
    const baseRect = ball.getBoundingClientRect()
    expect(baseRect.top).toBeCloseTo(563.2, 0)
    expect(baseRect.bottom).toBeCloseTo(603.2, 0)

    await moveMouse(880, 583)
    await wait(260)
    const scope = q<HTMLButtonElement>('.ct-fab-scope')
    expect(getComputedStyle(ball).height).toBe('109px')
    expect(getComputedStyle(settings).opacity).toBe('1')
    expect(getComputedStyle(scope).opacity).toBe('1')
    const expandedRect = ball.getBoundingClientRect()
    expect(expandedRect.bottom).toBeCloseTo(baseRect.bottom, 0)
    const mainRect = main.getBoundingClientRect()
    const settingsRect = settings.getBoundingClientRect()
    const scopeRect = scope.getBoundingClientRect()
    expect(settingsRect.bottom).toBeLessThanOrEqual(scopeRect.top)
    expect(scopeRect.bottom).toBeLessThanOrEqual(mainRect.top)
    expect(mainRect.bottom).toBeLessThanOrEqual(expandedRect.bottom)
  })

  it('docks flush to the content edge with square outer corners', async () => {
    await page.viewport(900, 640)
    const { controller, q } = await setup()
    const ball = q('.ct-fab')
    await wait(30)
    const contentWidth = document.documentElement.clientWidth

    // Right dock: outer (right) corners square, inner corners rounded, no border
    expect(getComputedStyle(ball).borderTopWidth).toBe('0px')
    expect(getComputedStyle(ball).borderTopRightRadius).toBe('0px')
    expect(getComputedStyle(ball).borderBottomRightRadius).toBe('0px')
    expect(getComputedStyle(ball).borderTopLeftRadius).toBe('20px')
    expect(getComputedStyle(ball).borderBottomLeftRadius).toBe('20px')
    expect(getComputedStyle(ball).right).toBe('0px')
    expect(ball.getBoundingClientRect().right).toBeCloseTo(contentWidth, 0)

    // Left dock: outer (left) corners square, inner corners rounded
    controller.state.config.side = 'left'
    controller.notify()
    await wait(30)
    expect(getComputedStyle(ball).borderTopLeftRadius).toBe('0px')
    expect(getComputedStyle(ball).borderBottomLeftRadius).toBe('0px')
    expect(getComputedStyle(ball).borderTopRightRadius).toBe('20px')
    expect(getComputedStyle(ball).borderBottomRightRadius).toBe('20px')
    expect(getComputedStyle(ball).left).toBe('0px')
    expect(ball.getBoundingClientRect().left).toBeCloseTo(0, 0)
  })
})
