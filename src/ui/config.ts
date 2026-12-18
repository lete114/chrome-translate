import type { Mode } from '../utils/constant'
import type { UiLocale } from './i18n'
import { GM_getValue, GM_setValue } from '$'
import { STORAGE_CONFIG_KEY } from '../utils/constant'

export type ThemeMode = 'auto' | 'light' | 'dark'
export type Provider = 'chrome' | 'openai'
export type TextMode = 'text' | 'html'
export type BilingualStyle = 'accent' | 'plain' | 'card' | 'divider' | 'custom'

export const MAX_BILINGUAL_CUSTOM_CSS_LENGTH = 5000
export const DEFAULT_BILINGUAL_CUSTOM_CSS = 'color: #5b6470;\nborder-left-color: #7c3aed;'

export interface OpenAIConfig {
  apiKey: string
  baseUrl: string
  model: string
  prompt: string
  temperature: number
  maxTokens: number
}

export interface Config {
  position: { x: string, y: string }
  side: 'left' | 'right'
  language: { from: string, to: string }
  provider: Provider
  mode: TextMode
  displayMode: Mode
  bilingualStyle: BilingualStyle
  bilingualCustomCss: string
  selectionTranslate: boolean
  batchSize: number
  theme: ThemeMode
  uiLocale: UiLocale
  openai: OpenAIConfig
}

export const DEFAULT_CONFIG: Config = {
  position: { x: '', y: '' },
  side: 'right',
  language: { from: 'auto', to: '' },
  provider: 'chrome',
  mode: 'text',
  displayMode: 'bilingual',
  bilingualStyle: 'accent',
  bilingualCustomCss: DEFAULT_BILINGUAL_CUSTOM_CSS,
  selectionTranslate: true,
  batchSize: 6,
  theme: 'auto',
  uiLocale: 'auto',
  openai: {
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    prompt: 'You are a professional translator. Translate the following text from {from} to {to}. Return only the translated text, no explanation, no notes. The text contains critical markup tags like <c1>, <c2>, <c3> etc. Each tag\'s opening <cN> and closing </cN> wrap a single contiguous text span. You MUST preserve ALL of these tags exactly as-is, in the exact same order and position, and keep each tag\'s content as one continuous segment. Never split a tag\'s inner content across different parts of the sentence. Never remove, merge, reorder, or restructure any of these tags in any circumstance.',
    temperature: 0.3,
    maxTokens: 1024,
  },
}

function isTheme(value: unknown): value is ThemeMode {
  return value === 'auto' || value === 'light' || value === 'dark'
}

function isLocale(value: unknown): value is UiLocale {
  return value === 'auto' || value === 'en' || value === 'zh'
}

function isBilingualStyle(value: unknown): value is BilingualStyle {
  return value === 'accent' || value === 'plain' || value === 'card' || value === 'divider' || value === 'custom'
}

export function normalizeConfig(raw: Partial<Config> | undefined | null): Config {
  const input = raw ?? {}
  return {
    ...DEFAULT_CONFIG,
    ...input,
    position: { ...DEFAULT_CONFIG.position, ...input.position },
    language: { ...DEFAULT_CONFIG.language, ...input.language },
    openai: { ...DEFAULT_CONFIG.openai, ...input.openai },
    side: input.side === 'left' ? 'left' : 'right',
    provider: input.provider === 'openai' ? 'openai' : 'chrome',
    mode: input.mode === 'html' ? 'html' : 'text',
    displayMode: input.displayMode === 'replace' ? 'replace' : 'bilingual',
    bilingualStyle: isBilingualStyle(input.bilingualStyle) ? input.bilingualStyle : DEFAULT_CONFIG.bilingualStyle,
    bilingualCustomCss: typeof input.bilingualCustomCss === 'string' && input.bilingualCustomCss.trim()
      ? input.bilingualCustomCss.slice(0, MAX_BILINGUAL_CUSTOM_CSS_LENGTH)
      : DEFAULT_CONFIG.bilingualCustomCss,
    batchSize: typeof input.batchSize === 'number' && Number.isFinite(input.batchSize) ? input.batchSize : DEFAULT_CONFIG.batchSize,
    selectionTranslate: input.selectionTranslate !== false,
    theme: isTheme(input.theme) ? input.theme : DEFAULT_CONFIG.theme,
    uiLocale: isLocale(input.uiLocale) ? input.uiLocale : DEFAULT_CONFIG.uiLocale,
  }
}

export function loadConfig(): Config {
  return normalizeConfig(GM_getValue<Partial<Config>>(STORAGE_CONFIG_KEY, {}))
}

export function saveConfig(config: Config): void {
  GM_setValue(STORAGE_CONFIG_KEY, config)
}
