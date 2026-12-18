import type { ITranslateOptions } from '../core/translator'
import { downloadManager } from '../core/downloads'
import { ChromeTranslator } from '../core/provider/chrome'
import { Renderer } from '../core/renderer'
import { TextExtractor } from '../core/textExtractor'
import { normalizeLanguageTag, Translator } from '../core/translator'
import { LFUCache } from '../utils/LFUCache'

const textExtractorInstance = new TextExtractor()
const translatorInstance = new Translator({ downloads: downloadManager })
translatorInstance.registerProvider('chrome', new ChromeTranslator({ downloads: downloadManager }))
const cache = new LFUCache()

let rendererInstance: Renderer | null = null

export async function useTranslate(options: Partial<ITranslateOptions> = {}): Promise<{ instance: Renderer, isTranslating: () => boolean, isBusy: () => boolean, start: () => void, stop: () => void }> {
  if (rendererInstance) {
    return {
      instance: rendererInstance,
      isTranslating: () => !!rendererInstance?.isRunning,
      isBusy: () => !!rendererInstance?.isBusy,
      start: () => rendererInstance?.start(),
      stop: () => rendererInstance?.stop?.(),
    }
  }

  if (!options.from) {
    options.from = 'auto'
  }
  if (!options.to) {
    options.to = normalizeLanguageTag(navigator.languages[0]) || 'en'
  }

  rendererInstance = new Renderer({
    textExtractor: textExtractorInstance,
    translator: translatorInstance,
    LFUCache: cache,
    from: options.from,
    to: options.to,
  })

  const start = () => {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        rendererInstance?.start()
      })
    }
    else {
      rendererInstance?.start()
    }
  }

  return {
    instance: rendererInstance,
    isTranslating: () => !!rendererInstance?.isRunning,
    isBusy: () => !!rendererInstance?.isBusy,
    start,
    stop: () => rendererInstance?.stop?.(),
  }
}

export { cache, translatorInstance }
