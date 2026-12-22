import type { RuleList } from '@web-content-scope/core'
import type { Config } from '../../src/ui/config'
import type { LFUCache } from '../../src/utils/LFUCache'
import { downloadManager } from '../../src/core/downloads'
import { mountUI } from '../../src/ui/app'
import { DEFAULT_CONFIG, normalizeConfig } from '../../src/ui/config'
import { logger } from '../../src/utils/logger'
import { resetGM } from '../mocks/gm'

export const PROTO_CACHE_ITEMS = [
  { key: 'en->zh-CN:The best browser utilities behave like a clean window: they offer clarity only when you look through them.', value: '最好的浏览器实用工具就像一扇擦拭干净的窗户：它们只在你需要时提供清晰的视野。', freq: 14, timestamp: 1734350000 },
  { key: 'en->zh-CN:Shadow DOM encapsulation prevents host stylesheets from leaking into injected components.', value: 'Shadow DOM 封装可防止宿主页面的样式表泄漏到注入的组件中。', freq: 9, timestamp: 1734348200 },
  { key: 'en->zh-CN:Restrained neutral surfaces with a single semantic accent.', value: '克制的中性灰阶表面搭配单一语义强调色。', freq: 5, timestamp: 1734340000 },
  { key: 'en->zh-CN:Request timed out while reaching endpoint.', value: '请求接口时连接超时。', freq: 2, timestamp: 1734332000 },
]

export const PROTO_LOGS = [
  { level: 'info' as const, msg: 'Initialized Shadow DOM host and loaded 4 cached entries.' },
  { level: 'info' as const, msg: 'Page scan complete: 3 translatable blocks queued (batchSize=10).' },
  { level: 'warn' as const, msg: 'Chrome Built-in AI model warming up; falling back to OpenAI provider.' },
  { level: 'error' as const, msg: 'Selection request failed: 429 Too Many Requests (retried in 800ms).' },
  { level: 'info' as const, msg: 'Batch #1 translated in 412ms via gpt-4o-mini.' },
]

export function createFakeCache(initialItems = PROTO_CACHE_ITEMS): LFUCache<string> {
  let items = [...initialItems]
  const find = (key: string) => items.find(item => item.key === key)
  return {
    info: () => ({
      totalItems: items.length,
      maxSize: '512 KB',
      usedSize: '1.2 KB',
      freeSize: '510.8 KB',
      usedBytes: 1229,
      maxBytes: 524288,
      items: [...items],
    }),
    remove: (key: string) => {
      items = items.filter(item => item.key !== key)
    },
    clear: () => {
      items = []
    },
    set: (key: string, value: string, initialFreq?: number) => {
      const existing = find(key)
      if (existing) {
        existing.value = value
        existing.freq = initialFreq ?? existing.freq + 1
      }
      else {
        items.push({ key, value, freq: initialFreq ?? 1, timestamp: Date.now() })
      }
    },
    get: (key: string) => find(key)?.value,
    has: (key: string) => !!find(key),
    size: () => items.length,
  } as unknown as LFUCache<string>
}

export const PROTO_CONFIG: Partial<Config> = {
  language: { from: 'en', to: 'zh-CN' },
  provider: 'openai',
  mode: 'text',
  displayMode: 'bilingual',
  selectionTranslate: true,
  batchSize: 10,
  theme: 'auto',
  uiLocale: 'en',
  openai: {
    ...DEFAULT_CONFIG.openai,
    apiKey: 'sk-demo-9f8a7b6c5d4e3f2a1b',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    temperature: 0.2,
    maxTokens: 2048,
    prompt: 'Translate the provided text accurately into {target_lang}. Preserve technical terms and tone. Output only the translation.',
  },
}

export async function mountFixture(overrides: Partial<Config> = {}, options: { wcsRuleLists?: RuleList[] } = {}) {
  resetGM()
  downloadManager.clear()
  logger.clear()
  document.documentElement.lang = 'en'
  const config = normalizeConfig({ ...PROTO_CONFIG, ...overrides })
  const mounted = mountUI({ config, wcsRuleLists: options.wcsRuleLists })
  await new Promise(resolve => setTimeout(resolve, 20))
  const { controller } = mounted
  controller.state.cache = createFakeCache()
  controller.state.models.list = ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o']
  logger.clear()
  for (const log of PROTO_LOGS) {
    logger[log.level](log.msg)
  }
  const times = ['04:36:12', '04:36:40', '04:37:02', '04:37:15', '04:37:18']
  ;(logger.getAll() as Array<{ formattedTime: string }>).forEach((entry, index) => {
    entry.formattedTime = times[index] ?? entry.formattedTime
  })
  controller.state.cacheVersion++
  controller.state.logVersion++
  controller.notify()
  return mounted
}
