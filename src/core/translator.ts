import type { DownloadManager } from './downloads'
import type { ChromeAvailability } from './provider/chrome'
import { logger } from '../utils/logger'
import { DETECTOR_TASK_ID, downloadManager } from './downloads'

export interface ITranslateOptions {
  from: string
  to: string
}

export interface ITranslationProvider {
  translate: (options: ITranslateOptions & { text: string }) => Promise<string>
}

export interface ILanguageDetectionResult {
  detectedLanguage: string
  confidence: number
}

const LANGUAGE_TAG_ALIASES: Record<string, string> = {
  'zh': 'zh-CN',
  'zh-hans': 'zh-CN',
  'zh-hans-cn': 'zh-CN',
  'zh-cn': 'zh-CN',
  'zh-sg': 'zh-CN',
  'zh-hant': 'zh-TW',
  'zh-hant-tw': 'zh-TW',
  'zh-tw': 'zh-TW',
  'zh-hk': 'zh-TW',
  'zh-mo': 'zh-TW',
}

export function normalizeLanguageTag(tag: string | null | undefined): string {
  const raw = (tag ?? '').trim()
  if (!raw) {
    return ''
  }
  const lower = raw.toLowerCase().replace(/_/g, '-')
  if (LANGUAGE_TAG_ALIASES[lower]) {
    return LANGUAGE_TAG_ALIASES[lower]
  }
  const base = lower.split('-')[0]
  if (base === 'zh') {
    if (lower.includes('hant') || lower.includes('-tw') || lower.includes('-hk') || lower.includes('-mo')) {
      return 'zh-TW'
    }
    return 'zh-CN'
  }
  return base || raw
}

function collectPageSample(): string {
  const root = document.querySelector('main, article') ?? document.body
  if (!root) {
    return ''
  }
  // Use visible text (excludes script/style and hidden nodes) for better detection accuracy.
  // eslint-disable-next-line unicorn/prefer-dom-node-text-content
  const text = (root instanceof HTMLElement ? root.innerText : root.textContent) ?? ''
  return text.replace(/\s+/g, ' ').trim().slice(0, 3000)
}

export class Translator {
  private providers = new Map<string, ITranslationProvider>()
  private current = 'chrome'
  private downloads: DownloadManager
  private detectorPromise: Promise<any> | null = null

  constructor(options: { downloads?: DownloadManager } = {}) {
    this.downloads = options.downloads ?? downloadManager
  }

  registerProvider(name: string, provider: ITranslationProvider): void {
    this.providers.set(name, provider)
  }

  setProvider(name: string): void {
    if (!this.providers.has(name)) {
      throw new Error(`Provider "${name}" not registered`)
    }
    this.current = name
  }

  get providerName(): string {
    return this.current
  }

  getProvider(name: string): ITranslationProvider | undefined {
    return this.providers.get(name)
  }

  private get currentProvider(): ITranslationProvider {
    const provider = this.providers.get(this.current)
    if (!provider) {
      throw new Error(`Current provider "${this.current}" not found`)
    }
    return provider
  }

  async translate(options: ITranslateOptions & { text: string }): Promise<string> {
    return this.currentProvider.translate(options)
  }

  async getDetectorAvailability(): Promise<ChromeAvailability> {
    const api = (window as any).LanguageDetector
    if (!api) {
      return 'unsupported'
    }
    try {
      const availability = await api.availability()
      return (availability ?? 'unavailable') as ChromeAvailability
    }
    catch {
      return 'unavailable'
    }
  }

  async prepareLanguageDetector(): Promise<void> {
    await this.getDetector()
  }

  private async createDetector(): Promise<any> {
    const api = (window as any).LanguageDetector
    if (!api) {
      throw new Error('LanguageDetector is not available')
    }
    const availability = await this.getDetectorAvailability()
    if (availability === 'unavailable' || availability === 'unsupported') {
      throw new Error('LanguageDetector is not available')
    }
    if (availability === 'available') {
      return api.create({})
    }

    const task = this.downloads.start(DETECTOR_TASK_ID, { type: 'detector' })
    try {
      const detector = await api.create({
        monitor: (monitor: any) => {
          monitor.addEventListener('downloadprogress', (e: any) => {
            task.update(Math.round(e.loaded * 100))
          })
        },
      })
      task.complete()
      return detector
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      task.fail(msg)
      throw err
    }
  }

  private async getDetector(): Promise<any> {
    if (!this.detectorPromise) {
      this.detectorPromise = this.createDetector().catch((err) => {
        this.detectorPromise = null
        throw err
      })
    }
    return this.detectorPromise
  }

  async detectLanguageDetailed(text: string): Promise<ILanguageDetectionResult[]> {
    const detector = await this.getDetector()
    const results = await detector.detect(text) as ILanguageDetectionResult[]
    return Array.isArray(results) ? results : []
  }

  async detectLanguage(text: string): Promise<string> {
    const results = await this.detectLanguageDetailed(text)
    const top = results[0]
    if (!top?.detectedLanguage) {
      throw new Error('Language detection returned no result')
    }
    return normalizeLanguageTag(top.detectedLanguage)
  }

  getFallbackPageLanguage(): string {
    const lang = normalizeLanguageTag(document.documentElement.lang)
    if (lang) {
      return lang
    }
    const meta = document.querySelector<HTMLMetaElement>('meta[http-equiv="content-language"], meta[name="content-language"]')
    const content = normalizeLanguageTag(meta?.content?.split(',')[0])
    if (content) {
      return content
    }
    return 'en'
  }

  async detectPageLanguage(options: { allowDownload?: boolean } = {}): Promise<string> {
    const sample = collectPageSample()
    if (sample) {
      try {
        if (options.allowDownload === false) {
          const availability = await this.getDetectorAvailability()
          if (availability !== 'available') {
            logger.info(`Language detector is ${availability}, using page metadata fallback`)
            return this.getFallbackPageLanguage()
          }
        }
        const results = await this.detectLanguageDetailed(sample)
        const top = results[0]
        if (top?.detectedLanguage && (top.confidence ?? 0) >= 0.5) {
          return normalizeLanguageTag(top.detectedLanguage)
        }
        if (top?.detectedLanguage) {
          logger.info(`Language detector confidence low (${top.confidence ?? 0}), using page metadata fallback`)
        }
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        logger.info(`Language detector unavailable, using page metadata fallback: ${msg}`)
      }
    }
    return this.getFallbackPageLanguage()
  }
}
