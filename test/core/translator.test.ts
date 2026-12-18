import { afterEach, describe, expect, it, vi } from 'vitest'
import { DETECTOR_TASK_ID, DownloadManager, translatorTaskId } from '../../src/core/downloads'
import { ChromeTranslator } from '../../src/core/provider/chrome'
import { normalizeLanguageTag, Translator } from '../../src/core/translator'

function wait(ms = 0): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function waitFor(check: () => boolean, timeout = 500): Promise<void> {
  const start = Date.now()
  while (!check() && Date.now() - start < timeout) {
    await wait(5)
  }
}

function createMonitor(options: { monitor?: (monitor: EventTarget) => void } | undefined, loaded = 0.25): EventTarget {
  const monitor = new EventTarget()
  options?.monitor?.(monitor)
  monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded }))
  return monitor
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  document.head.innerHTML = ''
  document.documentElement.lang = ''
})

describe('normalizeLanguageTag', () => {
  it('normalizes Chinese variants and base language tags', () => {
    expect(normalizeLanguageTag('zh')).toBe('zh-CN')
    expect(normalizeLanguageTag('zh-Hans')).toBe('zh-CN')
    expect(normalizeLanguageTag('zh-Hans-CN')).toBe('zh-CN')
    expect(normalizeLanguageTag('zh-CN')).toBe('zh-CN')
    expect(normalizeLanguageTag('zh-SG')).toBe('zh-CN')
    expect(normalizeLanguageTag('zh-Hant')).toBe('zh-TW')
    expect(normalizeLanguageTag('zh-Hant-HK')).toBe('zh-TW')
    expect(normalizeLanguageTag('zh-TW')).toBe('zh-TW')
    expect(normalizeLanguageTag('zh_HK')).toBe('zh-TW')
    expect(normalizeLanguageTag('en-US')).toBe('en')
    expect(normalizeLanguageTag('FR')).toBe('fr')
    expect(normalizeLanguageTag('')).toBe('')
    expect(normalizeLanguageTag(undefined)).toBe('')
  })
})

describe('chromeTranslator', () => {
  it('reports unsupported or unavailable when the API is missing or throws', async () => {
    vi.stubGlobal('Translator', undefined)
    const chrome = new ChromeTranslator({ downloads: new DownloadManager() })
    expect(await chrome.availability('en', 'zh-CN')).toBe('unsupported')
    await expect(chrome.prepare('en', 'zh-CN')).rejects.toThrow('Translator API is not available')

    vi.stubGlobal('Translator', {
      availability: vi.fn(async () => {
        throw new Error('nope')
      }),
      create: vi.fn(),
    })
    expect(await chrome.availability('en', 'zh-CN')).toBe('unavailable')
  })

  it('tracks download progress and completes the task on prepare', async () => {
    const manager = new DownloadManager()
    const translate = vi.fn(async (text: string) => `zh:${text}`)
    let finish!: (value: { translate: typeof translate }) => void
    let monitor!: EventTarget
    const api = {
      availability: vi.fn(async () => 'downloadable'),
      create: vi.fn((options: { monitor?: (monitor: EventTarget) => void }) => {
        monitor = createMonitor(options)
        return new Promise<{ translate: typeof translate }>((resolve) => {
          finish = resolve
        })
      }),
    }
    vi.stubGlobal('Translator', api)

    const chrome = new ChromeTranslator({ downloads: manager })
    const pending = chrome.prepare('en', 'zh-CN')
    const id = translatorTaskId('en', 'zh-CN')
    await waitFor(() => manager.getTask(id)?.percent === 25)
    expect(manager.getTask(id)).toMatchObject({
      id,
      type: 'translator',
      from: 'en',
      to: 'zh-CN',
      percent: 25,
      status: 'downloading',
    })

    monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.75 }))
    expect(manager.getTask(id)?.percent).toBe(75)

    finish({ translate })
    await pending
    expect(manager.getTask(id)).toMatchObject({ status: 'done', percent: 100 })
    expect(await chrome.translate({ from: 'en', to: 'zh-CN', text: 'hello' })).toBe('zh:hello')
    expect(api.create).toHaveBeenCalledTimes(1)
  })

  it('skips task creation when the model is already available', async () => {
    const manager = new DownloadManager()
    const translate = vi.fn(async () => 'ok')
    const api = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ translate })),
    }
    vi.stubGlobal('Translator', api)

    const chrome = new ChromeTranslator({ downloads: manager })
    await chrome.prepare('en', 'zh-CN')
    expect(manager.getTasks()).toHaveLength(0)
    expect(api.create).toHaveBeenCalledWith({ sourceLanguage: 'en', targetLanguage: 'zh-CN' })
    expect(await chrome.translate({ from: 'en', to: 'zh-CN', text: 'hi' })).toBe('ok')
  })

  it('marks failed downloads as errors and allows a retry', async () => {
    const manager = new DownloadManager()
    const api = {
      availability: vi.fn(async () => 'downloadable'),
      create: vi.fn()
        .mockRejectedValueOnce(new Error('network down'))
        .mockResolvedValueOnce({ translate: async () => 'done' }),
    }
    vi.stubGlobal('Translator', api)

    const chrome = new ChromeTranslator({ downloads: manager })
    const id = translatorTaskId('fr', 'en')
    await expect(chrome.prepare('fr', 'en')).rejects.toThrow('network down')
    expect(manager.getTask(id)).toMatchObject({ status: 'error', error: 'network down' })

    await chrome.prepare('fr', 'en')
    expect(manager.getTask(id)).toMatchObject({ status: 'done', percent: 100 })
    expect(api.create).toHaveBeenCalledTimes(2)
  })

  it('maps reverse direction translations onto the same language-pair task', async () => {
    const manager = new DownloadManager()
    const api = {
      availability: vi.fn(async () => 'downloadable'),
      create: vi.fn(async () => ({ translate: async () => 'ok' })),
    }
    vi.stubGlobal('Translator', api)
    const chrome = new ChromeTranslator({ downloads: manager })
    await chrome.prepare('zh-CN', 'en')
    const tasks = manager.getTasks()
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({
      id: translatorTaskId('en', 'zh-CN'),
      from: 'en',
      to: 'zh-CN',
      status: 'done',
    })
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'zh-CN', targetLanguage: 'en' }))
  })

  it('rejects unsupported language pairs', async () => {
    const manager = new DownloadManager()
    vi.stubGlobal('Translator', {
      availability: vi.fn(async () => 'unavailable'),
      create: vi.fn(),
    })
    const chrome = new ChromeTranslator({ downloads: manager })
    await expect(chrome.prepare('xx', 'en')).rejects.toThrow('not supported')
    expect(manager.getTasks()).toHaveLength(0)
  })
})

describe('translator language detection', () => {
  it('prefers LanguageDetector, uses visible page sample and tracks detector download', async () => {
    document.body.innerHTML = `<main><p>Hello visible text</p><script>hiddenScript()</script><span style="display:none">hidden span</span><p>${'x'.repeat(4000)}</p></main>`
    const detect = vi.fn(async () => [{ detectedLanguage: 'zh-Hant', confidence: 0.93 }])
    let finish!: () => void
    const api = {
      availability: vi.fn(async () => 'downloadable'),
      create: vi.fn((options: { monitor?: (monitor: EventTarget) => void }) => {
        createMonitor(options, 0.4)
        return new Promise<{ detect: typeof detect }>((resolve) => {
          finish = () => resolve({ detect })
        })
      }),
    }
    vi.stubGlobal('LanguageDetector', api)

    const manager = new DownloadManager()
    const translator = new Translator({ downloads: manager })
    const pending = translator.detectPageLanguage()
    await waitFor(() => manager.getTask(DETECTOR_TASK_ID)?.percent === 40)
    expect(manager.getTask(DETECTOR_TASK_ID)).toMatchObject({ type: 'detector', status: 'downloading' })
    finish()
    expect(await pending).toBe('zh-TW')
    expect(manager.getTask(DETECTOR_TASK_ID)).toMatchObject({ status: 'done', percent: 100 })
    expect(detect).toHaveBeenCalledTimes(1)

    const sample = detect.mock.calls[0][0] as unknown as string
    expect(sample).toContain('Hello visible text')
    expect(sample).not.toContain('hiddenScript')
    expect(sample).not.toContain('hidden span')
    expect(sample.length).toBeLessThanOrEqual(3000)
    expect(api.create).toHaveBeenCalledTimes(1)
  })

  it('falls back to low confidence metadata chain: html lang, content-language meta, then en', async () => {
    document.body.innerHTML = '<p>Some page content</p>'
    document.documentElement.lang = 'fr-CA'
    const detect = vi.fn(async () => [{ detectedLanguage: 'de', confidence: 0.2 }])
    vi.stubGlobal('LanguageDetector', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ detect })),
    })
    const translator = new Translator({ downloads: new DownloadManager() })
    expect(await translator.detectPageLanguage()).toBe('fr')

    document.documentElement.lang = ''
    document.head.innerHTML = '<meta http-equiv="content-language" content="de-DE, en">'
    expect(await translator.detectPageLanguage()).toBe('de')

    document.head.innerHTML = ''
    expect(await translator.detectPageLanguage()).toBe('en')
    expect(detect).toHaveBeenCalledTimes(3)
  })

  it('falls back to page metadata when LanguageDetector is unavailable', async () => {
    document.body.innerHTML = '<p>Some page content</p>'
    document.documentElement.lang = 'es-MX'
    const create = vi.fn()
    vi.stubGlobal('LanguageDetector', {
      availability: vi.fn(async () => 'unavailable'),
      create,
    })
    const translator = new Translator({ downloads: new DownloadManager() })
    expect(await translator.detectPageLanguage()).toBe('es')
    expect(create).not.toHaveBeenCalled()
    await expect(translator.detectLanguage('hello')).rejects.toThrow('not available')
  })

  it('does not trigger detector downloads when allowDownload is false', async () => {
    document.body.innerHTML = '<p>Some page content</p>'
    document.documentElement.lang = 'it'
    const create = vi.fn()
    vi.stubGlobal('LanguageDetector', {
      availability: vi.fn(async () => 'downloadable'),
      create,
    })
    const manager = new DownloadManager()
    const translator = new Translator({ downloads: manager })
    expect(await translator.detectPageLanguage({ allowDownload: false })).toBe('it')
    expect(create).not.toHaveBeenCalled()
    expect(manager.getTasks()).toHaveLength(0)
  })

  it('resets the cached detector promise after a failed download and reports the task error', async () => {
    document.body.innerHTML = '<p>Hello world</p>'
    const detect = vi.fn(async () => [{ detectedLanguage: 'en', confidence: 0.99 }])
    const create = vi.fn()
      .mockRejectedValueOnce(new Error('disk full'))
      .mockResolvedValueOnce({ detect })
    vi.stubGlobal('LanguageDetector', {
      availability: vi.fn(async () => 'downloadable'),
      create,
    })
    const manager = new DownloadManager()
    const translator = new Translator({ downloads: manager })
    await expect(translator.prepareLanguageDetector()).rejects.toThrow('disk full')
    expect(manager.getTask(DETECTOR_TASK_ID)).toMatchObject({ status: 'error', error: 'disk full' })

    expect(await translator.detectLanguage('Hello world')).toBe('en')
    expect(manager.getTask(DETECTOR_TASK_ID)).toMatchObject({ status: 'done', percent: 100 })
    expect(create).toHaveBeenCalledTimes(2)
  })
})
