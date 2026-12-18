import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cdp, page } from 'vitest/browser'
import { DETECTOR_TASK_ID, translatorTaskId } from '../../src/core/downloads'
import { LANGUAGE_PACK_CODES } from '../../src/core/languagePacks'
import { ChromeTranslator } from '../../src/core/provider/chrome'
import { Translator } from '../../src/core/translator'
import { logger } from '../../src/utils/logger'
import { createFakeCache, mountFixture } from './fixture'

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

async function waitFor(check: () => boolean, timeout = 1200): Promise<void> {
  const start = Date.now()
  while (!check() && Date.now() - start < timeout) {
    await wait(8)
  }
}

function installFakeRenderer(controller: Awaited<ReturnType<typeof mountFixture>>['controller']) {
  const translator = new Translator()
  const chrome = new ChromeTranslator()
  translator.registerProvider('chrome', chrome)
  const state = { running: false, busy: false }
  const instance = {
    language: { from: controller.state.config.language.from, to: controller.state.config.language.to },
    translator,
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
  return { fake, instance, translator, chrome }
}

describe('downloads and language packs ui', () => {
  let mounted: Awaited<ReturnType<typeof mountFixture>> | undefined

  beforeEach(async () => {
    await setColorScheme('light')
    await page.viewport(900, 640)
    document.body.style.margin = '0'
    document.body.style.background = '#fafbfc'
    document.documentElement.style.background = '#fafbfc'
  })

  afterEach(async () => {
    mounted?.destroy()
    mounted = undefined
    vi.unstubAllGlobals()
    logger.clear()
    document.body.innerHTML = ''
    document.body.style.margin = ''
    document.body.style.background = ''
    document.documentElement.style.background = ''
    document.documentElement.lang = ''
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

  it('opens settings directly and lists language packs with search and pre-download', async () => {
    let availability: AIAvailability = 'downloadable'
    let monitor!: EventTarget
    let finishCreate!: () => void
    const api = {
      availability: vi.fn(async () => availability),
      create: vi.fn((options: { sourceLanguage: string, targetLanguage: string, monitor?: (monitor: EventTarget) => void }) => {
        monitor = new EventTarget()
        options.monitor?.(monitor)
        monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.4 }))
        return new Promise<{ sourceLanguage: string, targetLanguage: string, translate: (text: string) => Promise<string> }>((resolve) => {
          finishCreate = () => {
            resolve({
              sourceLanguage: options.sourceLanguage,
              targetLanguage: options.targetLanguage,
              translate: async text => text,
            })
          }
        })
      }),
    }
    vi.stubGlobal('Translator', api)

    const { controller, root, q, qa } = await setup({ provider: 'chrome', language: { from: 'en', to: 'zh-CN' } })
    const { fake } = installFakeRenderer(controller)

    q('.ct-fab-settings').click()
    await wait(20)
    expect(controller.state.settingsOpen).toBe(true)
    expect(controller.state.activeTab).toBe('translate')

    q('#ct-tab-downloads').click()
    await waitFor(() => q('.ct-downloads-status').textContent === 'Language pack needs to be downloaded or initialized')
    await waitFor(() => q('.ct-pack-row[data-pack-key="ja"] .ct-pack-status').textContent === 'Not ready')
    expect(controller.state.activeTab).toBe('downloads')
    expect(q('.ct-downloads-card .ct-lang-badge').textContent).toBe('Chinese (Simplified) language pack')
    expect(q('.ct-downloads-note').classList.contains('hidden')).toBe(true)
    expect(qa('.ct-pack-row[data-pack-kind="language"]')).toHaveLength(LANGUAGE_PACK_CODES.length)

    const zhRow = q('.ct-pack-row[data-pack-key="zh-CN"]')
    expect(zhRow.querySelector('.ct-pack-name')?.textContent).toBe('Chinese (Simplified) language pack')
    expect(zhRow.querySelector('.ct-pack-badge')?.textContent).toBe('Target language')
    expect(zhRow.querySelector('.ct-pack-status')?.textContent).toBe('Not ready')
    const jaRow = q('.ct-pack-row[data-pack-key="ja"]')
    expect(jaRow.querySelector('.ct-pack-badge')).toBeNull()
    expect(jaRow.querySelector('.ct-pack-download')?.textContent).toBe('Download')

    // Search filters the list by localized name or code.
    const search = q<HTMLInputElement>('.ct-downloads-toolbar input')
    search.value = 'jap'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(10)
    const filtered = qa('.ct-pack-row[data-pack-kind="language"]')
    expect(filtered).toHaveLength(1)
    expect(filtered[0].getAttribute('data-pack-key')).toBe('ja')
    search.value = 'zzz'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(10)
    expect(qa('.ct-pack-row[data-pack-kind="language"]')).toHaveLength(0)
    expect(q('.ct-pack-list .ct-empty-title').textContent).toBe('No matching language packs')
    search.value = ''
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(10)

    q<HTMLButtonElement>('.ct-pack-row[data-pack-key="ja"] .ct-pack-download').click()
    await waitFor(() => controller.state.downloads.some(task => task.id === translatorTaskId('en', 'ja') && task.percent === 40))
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'en', targetLanguage: 'ja' }))
    await waitFor(() => q('.ct-pack-row[data-pack-key="ja"] .ct-pack-status').textContent === 'Downloading 40%')
    expect(root.querySelector('.ct-pack-row[data-pack-key="ja"] .ct-pack-download')).toBeNull()
    expect(q('.ct-pack-row[data-pack-key="ja"] .ct-pack-bar .ct-download-fill').style.width).toBe('40%')
    expect(controller.state.ball.downloading).toBe(true)
    expect(q('.ct-fab').dataset.state).toBe('downloading')
    expect(q('.ct-fab-main').getAttribute('aria-label')).toBe('Downloading language pack...')

    monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.8 }))
    await waitFor(() => controller.state.downloads.find(task => task.id === translatorTaskId('en', 'ja'))?.percent === 80)
    await waitFor(() => q('.ct-pack-row[data-pack-key="ja"] .ct-pack-status').textContent === 'Downloading 80%')

    finishCreate()
    await waitFor(() => q('.ct-pack-row[data-pack-key="ja"] .ct-pack-status').textContent === 'Ready')
    expect(controller.state.ball.downloading).toBe(false)
    expect(q('.ct-fab').dataset.state).toBe('ready')
    expect(root.querySelector('.ct-pack-row[data-pack-key="ja"] .ct-pack-download')).toBeNull()
    expect(controller.state.toast.message).toBe('Language pack downloaded. Click translate to start.')
    expect(fake.start).not.toHaveBeenCalled()

    // Filter classification: all / downloaded / not downloaded.
    const filterButtons = qa<HTMLButtonElement>('.ct-downloads-toolbar [data-filter]')
    expect(filterButtons.map(button => button.dataset.filter)).toEqual(['all', 'downloaded', 'not_downloaded'])
    expect(filterButtons[0].getAttribute('aria-checked')).toBe('true')
    filterButtons[1].click()
    await wait(10)
    expect(filterButtons[1].getAttribute('aria-checked')).toBe('true')
    let rows = qa<HTMLElement>('.ct-pack-row[data-pack-kind="language"]')
    expect(rows).toHaveLength(1)
    expect(rows[0].dataset.packKey).toBe('ja')
    filterButtons[2].click()
    await wait(10)
    rows = qa<HTMLElement>('.ct-pack-row[data-pack-kind="language"]')
    expect(rows.some(row => row.dataset.packKey === 'ja')).toBe(false)
    expect(rows.some(row => row.dataset.packKey === 'zh-CN')).toBe(true)
    filterButtons[0].click()
    await wait(10)
    expect(qa('.ct-pack-row[data-pack-kind="language"]')).toHaveLength(LANGUAGE_PACK_CODES.length)

    // Availability may stay downloadable due to Chrome privacy; the completed task still marks it ready.
    availability = 'available'
    expect(q('.ct-pack-row[data-pack-key="ja"] .ct-pack-status').textContent).toBe('Ready')
  })

  it('downloads current required pack from card, updates ball state and routes clicks to downloads', async () => {
    let availability: AIAvailability = 'downloadable'
    let monitor!: EventTarget
    let finishCreate!: () => void
    const api = {
      availability: vi.fn(async () => availability),
      create: vi.fn((options: { sourceLanguage: string, targetLanguage: string, monitor?: (monitor: EventTarget) => void }) => {
        monitor = new EventTarget()
        options.monitor?.(monitor)
        monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.35 }))
        return new Promise<{ sourceLanguage: string, targetLanguage: string, translate: (text: string) => Promise<string> }>((resolve) => {
          finishCreate = () => {
            availability = 'available'
            resolve({
              sourceLanguage: options.sourceLanguage,
              targetLanguage: options.targetLanguage,
              translate: async text => text,
            })
          }
        })
      }),
    }
    vi.stubGlobal('Translator', api)

    const { controller, root, q } = await setup({ provider: 'chrome', language: { from: 'en', to: 'zh-CN' } })
    const { fake } = installFakeRenderer(controller)

    q('.ct-fab-settings').click()
    await wait(20)
    q('#ct-tab-downloads').click()
    await waitFor(() => q('.ct-downloads-status').textContent === 'Language pack needs to be downloaded or initialized')
    const actionBtn = q<HTMLButtonElement>('.ct-downloads-actions .ct-btn-primary')
    expect(actionBtn.classList.contains('hidden')).toBe(false)
    expect(actionBtn.textContent).toBe('Download language pack')

    actionBtn.click()
    await waitFor(() => controller.state.downloads.length === 1 && controller.state.downloads[0].percent === 35)
    expect(controller.state.downloads[0]).toMatchObject({
      id: translatorTaskId('en', 'zh-CN'),
      type: 'translator',
      status: 'downloading',
      percent: 35,
    })
    expect(controller.state.ball.downloading).toBe(true)
    expect(q('.ct-fab').dataset.state).toBe('downloading')
    expect(q('.ct-fab-main').getAttribute('aria-label')).toBe('Downloading language pack...')
    expect(q('.ct-downloads-card .ct-download-item').classList.contains('hidden')).toBe(false)
    expect(q('.ct-downloads-card .ct-download-item').textContent).toContain('35%')
    expect(q('.ct-downloads-status').textContent).toBe('Downloading language pack...')
    expect(q('.ct-downloads-card .ct-download-fill').style.width).toBe('35%')
    const zhRow = q('.ct-pack-row[data-pack-key="zh-CN"]')
    expect(zhRow.querySelector('.ct-pack-status')?.textContent).toBe('Downloading 35%')
    expect(zhRow.querySelector('.ct-pack-download')).toBeNull()
    monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.75 }))
    await waitFor(() => controller.state.downloads[0].percent === 75)
    expect(q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-status').textContent).toBe('Downloading 75%')

    // The reverse direction reuses the same language pack task and badge.
    controller.state.modelStatus = {
      ...controller.state.modelStatus,
      from: 'zh-CN',
      to: 'en',
      availability: 'downloading',
    }
    controller.notify()
    await wait(10)
    expect(q('.ct-downloads-card .ct-download-fill').style.width).toBe('75%')
    expect(q('.ct-downloads-status').textContent).toBe('Downloading language pack...')
    expect(q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-badge').textContent).toBe('Source language')
    controller.state.modelStatus = {
      ...controller.state.modelStatus,
      from: 'en',
      to: 'zh-CN',
    }
    controller.notify()
    await wait(10)

    // During download, clicking the main ball or settings button opens Downloads.
    q('.ct-main-head .ct-btn').click()
    await wait(20)
    expect(controller.state.settingsOpen).toBe(false)
    q('.ct-fab-main').click()
    await wait(20)
    expect(controller.state.settingsOpen).toBe(true)
    expect(controller.state.activeTab).toBe('downloads')
    expect(fake.start).not.toHaveBeenCalled()

    q('.ct-main-head .ct-btn').click()
    await wait(20)
    q('.ct-fab-settings').click()
    await wait(20)
    expect(controller.state.settingsOpen).toBe(true)
    expect(controller.state.activeTab).toBe('downloads')

    finishCreate()
    await waitFor(() => controller.state.downloads[0]?.status === 'done')
    await waitFor(() => q('.ct-downloads-status').textContent === 'Language pack ready')
    await waitFor(() => q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-status').textContent === 'Ready')
    expect(controller.state.ball.downloading).toBe(false)
    expect(q('.ct-fab').dataset.state).toBe('ready')
    expect(controller.state.toast.message).toBe('Language pack downloaded. Click translate to start.')
    expect(q('.ct-downloads-actions .ct-btn-primary').classList.contains('hidden')).toBe(true)
    expect(root.querySelector('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-download')).toBeNull()
    expect(fake.start).not.toHaveBeenCalled()
  })

  it('translates in one click after the required language pack was pre-downloaded', async () => {
    const availability: AIAvailability = 'downloadable'
    const translate = vi.fn(async (text: string) => `zh:${text}`)
    const create = vi.fn(async (options: { sourceLanguage: string, targetLanguage: string }) => ({
      sourceLanguage: options.sourceLanguage,
      targetLanguage: options.targetLanguage,
      translate,
    }))
    vi.stubGlobal('Translator', {
      availability: vi.fn(async () => availability),
      create,
    })

    const { controller, q } = await setup({ provider: 'chrome', language: { from: 'en', to: 'zh-CN' } })
    const { fake } = installFakeRenderer(controller)
    controller.openSettings('downloads')
    await waitFor(() => q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-status').textContent === 'Not ready')
    q<HTMLButtonElement>('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-download').click()
    await waitFor(() => q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-status').textContent === 'Ready')
    expect(create).toHaveBeenCalledTimes(1)

    q('.ct-main-head .ct-btn').click()
    await wait(20)
    q('.ct-fab-main').click()
    await waitFor(() => fake.start.mock.calls.length === 1)
    expect(controller.state.ball.translated).toBe(true)
    expect(fake.instance.language).toEqual({ from: 'en', to: 'zh-CN' })
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('shows a failed language pack download in its row and retries', async () => {
    let availability: AIAvailability = 'downloadable'
    const create = vi.fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockImplementationOnce(async () => {
        availability = 'available'
        return { translate: async (text: string) => text }
      })
    vi.stubGlobal('Translator', {
      availability: vi.fn(async () => availability),
      create,
    })

    const { controller, q } = await setup({ provider: 'chrome', language: { from: 'en', to: 'zh-CN' } })
    installFakeRenderer(controller)
    controller.openSettings('downloads')
    await waitFor(() => q('.ct-downloads-status').textContent === 'Language pack needs to be downloaded or initialized')
    await waitFor(() => q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-status').textContent === 'Not ready')
    const zhRow = q('.ct-pack-row[data-pack-key="zh-CN"]')
    zhRow.querySelector<HTMLButtonElement>('.ct-pack-download')!.click()
    await waitFor(() => q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-status').textContent === 'Download failed: network down')
    expect(controller.state.toast.message).toBe('Language pack download failed. Open Downloads to retry.')
    expect(controller.state.ball.downloading).toBe(false)
    const retryBtn = q<HTMLButtonElement>('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-retry')
    expect(retryBtn.textContent).toBe('Retry')

    retryBtn.click()
    await waitFor(() => q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-status').textContent === 'Ready')
    expect(create).toHaveBeenCalledTimes(2)
    expect(controller.state.downloads).toHaveLength(1)
  })

  it('shows OpenAI no-pack notice in downloads tab', async () => {
    const { controller, q } = await setup({ provider: 'openai', language: { from: 'en', to: 'zh-CN' } })
    controller.openSettings('downloads')
    await waitFor(() => q('.ct-downloads-status').textContent === 'OpenAI does not require local language packs')
    expect(q('.ct-downloads-card .ct-lang-badge').textContent).toBe('No language pack needed')
    expect(q('.ct-downloads-actions .ct-btn-primary').classList.contains('hidden')).toBe(true)
  })

  it('falls back to page metadata when LanguageDetector is unavailable', async () => {
    vi.stubGlobal('LanguageDetector', {
      availability: vi.fn(async () => 'unavailable'),
      create: vi.fn(),
    })
    let availability: AIAvailability = 'downloadable'
    const create = vi.fn(async (options: { sourceLanguage: string, targetLanguage: string }) => {
      availability = 'available'
      return {
        sourceLanguage: options.sourceLanguage,
        targetLanguage: options.targetLanguage,
        translate: async (text: string) => text,
      }
    })
    vi.stubGlobal('Translator', {
      availability: vi.fn(async () => availability),
      create,
    })

    const { controller, q } = await setup({ provider: 'chrome', language: { from: 'auto', to: 'en' } })
    installFakeRenderer(controller)
    document.documentElement.lang = 'fr-CA'
    controller.openSettings('downloads')
    await waitFor(() => q('.ct-downloads-status').textContent === 'Language pack needs to be downloaded or initialized')
    await waitFor(() => q('.ct-pack-row[data-pack-key="fr"] .ct-pack-status').textContent === 'Not ready')
    expect(q('.ct-downloads-card .ct-lang-badge').textContent).toBe('French language pack')
    expect(q('.ct-pack-row[data-pack-key="fr"] .ct-pack-badge').textContent).toBe('Source language')
    q<HTMLButtonElement>('.ct-downloads-actions .ct-btn-primary').click()
    await waitFor(() => create.mock.calls.length === 1)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'fr', targetLanguage: 'en' }))
    await waitFor(() => q('.ct-pack-row[data-pack-key="fr"] .ct-pack-status').textContent === 'Ready')
  })

  it('pre-downloads the language detector model from other models list', async () => {
    document.body.insertAdjacentHTML('afterbegin', '<main><p>Hello page content for detection.</p></main>')
    let detectorAvailability: AIAvailability = 'downloadable'
    let finishDetector!: () => void
    const detect = vi.fn(async () => [{ detectedLanguage: 'en', confidence: 0.99 }])
    const detectorCreate = vi.fn((options: { monitor?: (monitor: EventTarget) => void }) => {
      const monitor = new EventTarget()
      options.monitor?.(monitor)
      monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.5 }))
      return new Promise<{ detect: typeof detect }>((resolve) => {
        finishDetector = () => {
          detectorAvailability = 'available'
          resolve({ detect })
        }
      })
    })
    vi.stubGlobal('LanguageDetector', {
      availability: vi.fn(async () => detectorAvailability),
      create: detectorCreate,
    })
    const translatorCreate = vi.fn()
    vi.stubGlobal('Translator', {
      availability: vi.fn(async () => 'downloadable'),
      create: translatorCreate,
    })

    const { controller, q } = await setup({ provider: 'chrome', language: { from: 'auto', to: 'zh-CN' } })
    installFakeRenderer(controller)
    controller.openSettings('downloads')
    await waitFor(() => q('.ct-downloads-status').textContent === 'Language detector model not downloaded')
    await waitFor(() => q('.ct-pack-row[data-pack-kind="detector"] .ct-pack-status').textContent === 'Not ready')
    const detectorRow = q('.ct-pack-row[data-pack-kind="detector"]')
    expect(detectorRow.querySelector('.ct-pack-name')?.textContent).toBe('Language detector model')
    expect(detectorRow.querySelector('.ct-pack-status')?.textContent).toBe('Not ready')
    expect(detectorRow.querySelector('.ct-pack-download')?.textContent).toBe('Download detector')

    detectorRow.querySelector<HTMLButtonElement>('.ct-pack-download')!.click()
    await waitFor(() => controller.state.downloads.some(task => task.id === DETECTOR_TASK_ID && task.status === 'downloading'))
    expect(q('.ct-fab').dataset.state).toBe('downloading')
    expect(q('.ct-pack-row[data-pack-kind="detector"] .ct-pack-status').textContent).toBe('Downloading 50%')
    expect(q('.ct-downloads-status').textContent).toBe('Downloading language detector model...')
    expect(q('.ct-downloads-card .ct-download-fill').style.width).toBe('50%')

    finishDetector()
    await waitFor(() => q('.ct-pack-row[data-pack-kind="detector"] .ct-pack-status').textContent === 'Ready')
    await waitFor(() => q('.ct-downloads-status').textContent === 'Language pack needs to be downloaded or initialized')
    expect(translatorCreate).not.toHaveBeenCalled()
    expect(detect).toHaveBeenCalledTimes(1)
    expect(controller.state.ball.downloading).toBe(false)
    expect(q('.ct-downloads-actions .ct-btn-primary').textContent).toBe('Download language pack')
    expect(q('.ct-downloads-card .ct-lang-badge').textContent).toBe('Chinese (Simplified) language pack')
  })

  it('shows two required packs without pair arrows for non-English translation pairs', async () => {
    vi.stubGlobal('Translator', {
      availability: vi.fn(async () => 'downloadable'),
      create: vi.fn(),
    })
    const { controller, q } = await setup({ provider: 'chrome', language: { from: 'zh-CN', to: 'ja' } })
    installFakeRenderer(controller)
    controller.openSettings('downloads')
    await waitFor(() => q('.ct-downloads-status').textContent === 'Language pack needs to be downloaded or initialized')
    const badge = q('.ct-downloads-card .ct-lang-badge').textContent ?? ''
    expect(badge).toBe('Chinese (Simplified) language pack, Japanese language pack')
    expect(badge).not.toContain('→')
    expect(badge).not.toContain('↔')
    expect(q('.ct-downloads-note').classList.contains('hidden')).toBe(false)
    expect(q('.ct-downloads-note').textContent).toBe('Non-English language pairs are translated via English, so both language packs are required.')
    expect(q('.ct-pack-row[data-pack-key="zh-CN"] .ct-pack-badge').textContent).toBe('Source language')
    expect(q('.ct-pack-row[data-pack-key="ja"] .ct-pack-badge').textContent).toBe('Target language')
  })
})
