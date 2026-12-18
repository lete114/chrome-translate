import type { DownloadManager } from '../downloads'
import type { ITranslateOptions, ITranslationProvider } from '../translator'
import { logger } from '../../utils/logger'
import { canonicalLanguagePair, downloadManager, translatorTaskId } from '../downloads'

export interface IChromeTranslatorOptions {
  downloads?: DownloadManager
}

export type ChromeAvailability = AIAvailability | 'unsupported'

export class ChromeTranslator implements ITranslationProvider {
  private translatorCacheMap = new Map<string, Promise<any>>()
  private downloads: DownloadManager

  constructor(options: IChromeTranslatorOptions = {}) {
    this.downloads = options.downloads ?? downloadManager
  }

  async availability(from: string, to: string): Promise<ChromeAvailability> {
    const api = (window as any).Translator
    if (!api) {
      return 'unsupported'
    }
    try {
      const availability = await api.availability({
        sourceLanguage: from,
        targetLanguage: to,
      })
      return (availability ?? 'unavailable') as ChromeAvailability
    }
    catch {
      return 'unavailable'
    }
  }

  async prepare(from: string, to: string): Promise<void> {
    await this.getTranslator({ from, to })
  }

  async translate(options: ITranslateOptions & { text: string }): Promise<string> {
    const translator = await this.getTranslator({ from: options.from, to: options.to })
    return translator.translate(options.text)
  }

  private async createTranslator(options: ITranslateOptions) {
    const api = (window as any).Translator
    if (!api) {
      throw new Error('Translator API is not available (requires Chrome 138+)')
    }

    const languages = {
      sourceLanguage: options.from,
      targetLanguage: options.to,
    }

    const availability = await this.availability(options.from, options.to)
    logger.info(`Chrome translator: availability=${availability} (${options.from}→${options.to})`)

    if (availability === 'unavailable' || availability === 'unsupported') {
      throw new Error(`Translation from ${options.from} to ${options.to} is not supported by Chrome API`)
    }

    if (availability === 'available') {
      return api.create(languages)
    }

    const [pairFrom, pairTo] = canonicalLanguagePair(options.from, options.to)
    const task = this.downloads.start(translatorTaskId(options.from, options.to), {
      type: 'translator',
      from: pairFrom,
      to: pairTo,
    })

    try {
      const translator = await api.create({
        ...languages,
        monitor: (monitor: any) => {
          monitor.addEventListener('downloadprogress', (e: any) => {
            task.update(Math.round(e.loaded * 100))
          })
        },
      })
      task.complete()
      return translator
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      task.fail(msg)
      throw err
    }
  }

  private async getTranslator(options: ITranslateOptions): Promise<any> {
    const key = Object.values(options).join('-')
    let translatorPromise = this.translatorCacheMap.get(key)

    if (!translatorPromise) {
      translatorPromise = this.createTranslator(options).catch((err) => {
        this.translatorCacheMap.delete(key)
        throw err
      })
      this.translatorCacheMap.set(key, translatorPromise)
    }

    return translatorPromise
  }
}
