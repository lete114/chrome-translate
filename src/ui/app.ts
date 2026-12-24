import type { RuleList } from '@web-content-scope/core'
import type { DownloadTask } from '../core/downloads'
import type { BilingualStyle, Config } from './config'
import type { LogFilter, PackFilter, SettingsTab, TranslateSubTab } from './controller'
import type { ResolvedLocale, UiLocale } from './i18n'
import { requiredPackLanguages, translatorTaskId } from '../core/downloads'
import { LANGUAGE_PACK_CODES } from '../core/languagePacks'
import { isBuiltinSubscriptionEntry } from '../core/wcs/store'
import { SCROLLBAR_INFO } from '../utils/constant'
import { LANGUAGES } from '../utils/languages'
import { parseCacheKey, watchScrollbarChange } from '../utils/public'
import { getRelativeTime } from '../utils/relativeTime'
import { MAX_BILINGUAL_CUSTOM_CSS_LENGTH } from './config'
import { AppController } from './controller'
import { appendChildren, clear, h, setHidden, setText } from './dom'
import { applyI18n, getLocale, resolveLocale, setLocale, t } from './i18n'
import { icon } from './icons'
import styles from './styles.css?inline'

const LANGUAGE_NAME_OVERRIDES: Record<ResolvedLocale, Record<string, string>> = {
  en: {
    'zh-CN': 'Chinese (Simplified)',
    'zh-TW': 'Chinese (Traditional)',
    'fil': 'Filipino',
  },
  zh: {
    'zh-CN': '简体中文',
    'zh-TW': '繁体中文',
    'fil': '菲律宾语',
  },
}

const displayNamesCache = new Map<ResolvedLocale, Intl.DisplayNames | null>()

function getDisplayNames(locale: ResolvedLocale): Intl.DisplayNames | null {
  if (displayNamesCache.has(locale)) {
    return displayNamesCache.get(locale) ?? null
  }
  let instance: Intl.DisplayNames | null = null
  if (typeof Intl !== 'undefined' && 'DisplayNames' in Intl) {
    try {
      instance = new Intl.DisplayNames([locale], { type: 'language', fallback: 'code' })
    }
    catch {
      instance = null
    }
  }
  displayNamesCache.set(locale, instance)
  return instance
}

function languageName(code: string, locale: ResolvedLocale = resolveLocale(getLocale())): string {
  if (!code) {
    return ''
  }
  const override = LANGUAGE_NAME_OVERRIDES[locale]?.[code]
  if (override) {
    return override
  }
  try {
    return getDisplayNames(locale)?.of(code) ?? code.toUpperCase()
  }
  catch {
    return code.toUpperCase()
  }
}

function relativeTimeText(timestamp: number | null | undefined): string {
  const result = getRelativeTime(timestamp)
  return t(result.key, result.n !== undefined ? { n: result.n } : undefined)
}

function subscriptionFallbackTitle(sourceUrl: string): string {
  try {
    return new URL(sourceUrl).hostname
  }
  catch {
    return sourceUrl
  }
}

function formatWcsError(error: string): string {
  if (!error) {
    return ''
  }
  if (error.startsWith('wcs_error_')) {
    return t(error)
  }
  if (error.includes('fetch-failed')) {
    return t('wcs_error_fetch_failed')
  }
  if (error.includes('invalid-rule-list') || error.includes('invalid-semantic') || error.includes('invalid-locator') || error.includes('invalid-url-pattern')) {
    return t('wcs_error_invalid_rule_list')
  }
  return error
}

function optionList(
  select: HTMLSelectElement,
  options: Array<{ label: string, value: string, disabled?: boolean }>,
  value: string,
  formatExtra?: (value: string) => string,
): void {
  const signature = options.map(o => `${o.value}:${o.label}:${o.disabled ? 1 : 0}`).join('|')
  if (select.dataset.signature !== signature) {
    clear(select)
    for (const option of options) {
      select.appendChild(h('option', { value: option.value, disabled: option.disabled }, option.label))
    }
    select.dataset.signature = signature
  }
  if (value && !options.some(o => o.value === value) && !Array.from(select.options).some(o => o.value === value)) {
    select.appendChild(h('option', { value }, formatExtra ? formatExtra(value) : value))
  }
  if (select.value !== value) {
    select.value = value
  }
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  if (el.value !== value) {
    el.value = value
  }
}

interface TranslateRefs {
  el: HTMLElement
  srcSelect: HTMLSelectElement
  dstSelect: HTMLSelectElement
  modeGroup: HTMLDivElement
  displayGroup: HTMLDivElement
  bilingualBlock: HTMLElement
  bilingualStyleGroup: HTMLDivElement
  bilingualPreviewTranslation: HTMLElement
  bilingualCustomWrap: HTMLElement
  bilingualCustomInput: HTMLTextAreaElement
  selectionSwitch: HTMLButtonElement
  batchInput: HTMLInputElement
  scopeAddBtn: HTMLButtonElement
  scopeCardsList: HTMLElement
  translateSubtabs: Map<TranslateSubTab, HTMLButtonElement>
  translateSubPanels: Record<TranslateSubTab, HTMLElement>
  providerGroup: HTMLDivElement
  providerCard: HTMLDivElement
  apiKeyInput: HTMLInputElement
  toggleKeyBtn: HTMLButtonElement
  baseUrlInput: HTMLInputElement
  modelSelect: HTMLSelectElement
  modelInput: HTMLInputElement
  fetchModelsBtn: HTMLButtonElement
  modelError: HTMLElement
  temperatureInput: HTMLInputElement
  maxTokensInput: HTMLInputElement
  promptInput: HTMLTextAreaElement
}

function buildSegGroup(name: string, items: Array<{ value: string, label?: string, i18n?: string, attr: string }>): { el: HTMLDivElement, buttons: Map<string, HTMLButtonElement> } {
  const buttons = new Map<string, HTMLButtonElement>()
  const el = h('div', { 'class': 'ct-seg', 'role': 'radiogroup', 'aria-label': name })
  for (const item of items) {
    const button = h('button', {
      'type': 'button',
      'class': 'ct-seg-btn',
      'role': 'radio',
      'aria-checked': 'false',
      [item.attr]: item.value,
      ...(item.i18n ? { 'data-i18n': item.i18n } : {}),
    }, item.label ?? '')
    buttons.set(item.value, button)
    el.appendChild(button)
  }
  return { el, buttons }
}

function buildSelectWrap(select: HTMLSelectElement, width?: string): HTMLDivElement {
  return h('div', { class: 'ct-select-wrap', ...(width ? { style: `width:${width};` } : {}) }, select, icon('chevron'))
}

function buildTranslatePanel(controller: AppController): TranslateRefs {
  const srcSelect = h('select', { class: 'ct-select', id: 'ct-src-lang' })
  srcSelect.addEventListener('change', () => void controller.setLanguage('from', srcSelect.value))
  const dstSelect = h('select', { class: 'ct-select', id: 'ct-dst-lang' })
  dstSelect.addEventListener('change', () => void controller.setLanguage('to', dstSelect.value))

  const modeGroup = buildSegGroup('Translation Mode', [
    { value: 'text', i18n: 'mode_text', attr: 'data-val' },
    { value: 'html', i18n: 'mode_html', attr: 'data-val' },
  ])
  modeGroup.el.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-val]')
    if (btn?.dataset.val) {
      controller.setMode(btn.dataset.val as Config['mode'])
    }
  })

  const displayGroup = buildSegGroup('Display Mode', [
    { value: 'bilingual', i18n: 'display_bilingual', attr: 'data-val' },
    { value: 'replace', i18n: 'display_replace', attr: 'data-val' },
  ])
  displayGroup.el.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-val]')
    if (btn?.dataset.val) {
      controller.setDisplayMode(btn.dataset.val as Config['displayMode'])
    }
  })

  const bilingualStyleGroup = buildSegGroup('Bilingual Style', [
    { value: 'accent', i18n: 'bilingual_style_accent', attr: 'data-bstyle' },
    { value: 'plain', i18n: 'bilingual_style_plain', attr: 'data-bstyle' },
    { value: 'card', i18n: 'bilingual_style_card', attr: 'data-bstyle' },
    { value: 'divider', i18n: 'bilingual_style_divider', attr: 'data-bstyle' },
    { value: 'custom', i18n: 'bilingual_style_custom', attr: 'data-bstyle' },
  ])
  bilingualStyleGroup.el.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-bstyle]')
    if (btn?.dataset.bstyle) {
      controller.setBilingualStyle(btn.dataset.bstyle as BilingualStyle)
    }
  })
  const bilingualPreviewTranslation = h('div', {
    'class': 'ct-bilingual-preview-translation',
    'data-preview-style': 'accent',
    'data-i18n': 'bilingual_preview_translated',
  })
  const bilingualPreview = h('div', { class: 'ct-bilingual-preview' }, h('div', { 'class': 'ct-bilingual-preview-label', 'data-i18n': 'bilingual_preview' }), h('div', { 'class': 'ct-bilingual-preview-original', 'data-i18n': 'bilingual_preview_original' }), bilingualPreviewTranslation)
  const bilingualCustomInput = h('textarea', {
    'class': 'ct-textarea',
    'id': 'ct-bilingual-custom-css',
    'maxlength': String(MAX_BILINGUAL_CUSTOM_CSS_LENGTH),
    'data-i18n-placeholder': 'bilingual_custom_css_placeholder',
    'aria-label': 'Custom CSS',
  })
  bilingualCustomInput.addEventListener('input', () => controller.setBilingualCustomCss(bilingualCustomInput.value))
  const bilingualCustomWrap = h('div', { class: 'ct-bilingual-custom hidden' }, h('label', { 'class': 'ct-field-label', 'for': 'ct-bilingual-custom-css', 'data-i18n': 'bilingual_custom_css' }), bilingualCustomInput, h('div', { 'class': 'ct-bilingual-custom-hint', 'data-i18n': 'bilingual_custom_css_desc' }))
  const bilingualBlock = h('div', { class: 'ct-bilingual-settings' }, h('div', { class: 'ct-row' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'bilingual_style' }), h('div', { 'class': 'ct-row-sub', 'data-i18n': 'bilingual_style_desc' })), bilingualStyleGroup.el), bilingualPreview, bilingualCustomWrap)

  const selectionSwitch = h('button', {
    'type': 'button',
    'class': 'ct-switch',
    'role': 'switch',
    'aria-checked': 'true',
    'aria-label': 'Selection Translate',
  }, h('span', { class: 'ct-switch-thumb' }))
  selectionSwitch.addEventListener('click', () => {
    controller.setSelectionTranslate(selectionSwitch.getAttribute('aria-checked') !== 'true')
  })

  const batchInput = h('input', {
    'type': 'number',
    'class': 'ct-input',
    'id': 'ct-batch-size',
    'min': '1',
    'max': '50',
    'style': 'width:84px;text-align:center;',
    'aria-label': 'Batch Size',
  })
  batchInput.addEventListener('change', () => controller.setBatchSize(Number(batchInput.value)))

  const providerGroup = buildSegGroup('Active Provider', [
    { value: 'chrome', i18n: 'provider_chrome', attr: 'data-val' },
    { value: 'openai', i18n: 'provider_openai', attr: 'data-val' },
  ])
  providerGroup.el.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-val]')
    if (btn?.dataset.val) {
      controller.setProvider(btn.dataset.val as Config['provider'])
    }
  })

  const apiKeyInput = h('input', {
    type: 'password',
    class: 'ct-input',
    id: 'ct-api-key',
    style: 'padding-right:34px;',
  })
  apiKeyInput.addEventListener('input', () => controller.setOpenAIField('apiKey', apiKeyInput.value))
  const toggleKeyBtn = h('button', {
    'type': 'button',
    'class': 'ct-btn ct-btn-ghost ct-btn-icon ct-input-suffix-btn',
    'data-i18n-title': 'show_key',
    'aria-label': 'Show/Hide API Key',
  }, icon('eye'))
  toggleKeyBtn.addEventListener('click', () => controller.toggleApiKeyVisible())

  const baseUrlInput = h('input', {
    'type': 'text',
    'class': 'ct-input',
    'id': 'ct-base-url',
    'data-i18n-placeholder': 'provider_base_url_placeholder',
  })
  baseUrlInput.addEventListener('input', () => controller.setOpenAIField('baseUrl', baseUrlInput.value))

  const modelSelect = h('select', {
    class: 'ct-select',
    id: 'ct-model',
  })
  modelSelect.addEventListener('change', () => controller.setModelSelection(modelSelect.value))
  const modelInput = h('input', {
    'type': 'text',
    'class': 'ct-input',
    'id': 'ct-model-custom',
    'autocomplete': 'off',
    'data-i18n-placeholder': 'provider_model_placeholder',
  })
  modelInput.addEventListener('input', () => controller.setOpenAIField('model', modelInput.value))
  const fetchModelsBtn = h('button', {
    type: 'button',
    class: 'ct-btn ct-btn-secondary ct-btn-sm ct-provider-fetch',
  }, icon('refresh'), h('span', { 'data-i18n': 'fetch_models' }))
  fetchModelsBtn.addEventListener('click', () => void controller.fetchModels())
  const modelError = h('div', { class: 'ct-scope-field-hint ct-provider-model-error hidden' })

  const temperatureInput = h('input', { type: 'number', class: 'ct-input', id: 'ct-temp', step: '0.1', min: '0', max: '2' })
  temperatureInput.addEventListener('change', () => controller.setOpenAIField('temperature', temperatureInput.value))
  const maxTokensInput = h('input', { type: 'number', class: 'ct-input', id: 'ct-max-tokens', step: '128', min: '128' })
  maxTokensInput.addEventListener('change', () => controller.setOpenAIField('maxTokens', maxTokensInput.value))

  const promptInput = h('textarea', { class: 'ct-textarea', id: 'ct-prompt' })
  promptInput.addEventListener('input', () => controller.setOpenAIField('prompt', promptInput.value))

  const providerCard = h('div', { class: 'ct-provider-card' }, h('div', { class: 'ct-grid-2' }, h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-api-key', 'data-i18n': 'api_key' }), h('div', { class: 'ct-input-icon-wrap' }, apiKeyInput, toggleKeyBtn)), h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-base-url', 'data-i18n': 'base_url' }), baseUrlInput)), h('div', { class: 'ct-grid-2' }, h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-model', 'data-i18n': 'model' }), h('div', { class: 'ct-model-row' }, modelSelect, modelInput, fetchModelsBtn), modelError), h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px;' }, h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-temp', 'data-i18n': 'temperature' }), temperatureInput), h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-max-tokens', 'data-i18n': 'max_tokens' }), maxTokensInput)),
  ), h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-prompt', 'data-i18n': 'system_prompt' }), promptInput))

  const scopeAddBtn = h('button', {
    'type': 'button',
    'class': 'ct-btn ct-btn-primary ct-btn-sm ct-scope-add',
    'data-scope-add': '',
  }, h('span', { 'aria-hidden': 'true' }, '+'), h('span', { 'data-i18n': 'wcs_add_subscription' }))
  scopeAddBtn.addEventListener('click', () => controller.openSubscriptionDialog())
  const scopeCardsList = h('div', { 'class': 'ct-scope-cards', 'data-scope-cards': '' })
  scopeCardsList.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    const switchBtn = target.closest<HTMLButtonElement>('[data-scope-switch]')
    if (switchBtn) {
      e.stopPropagation()
      const value = switchBtn.dataset.scopeSwitch ?? ''
      const enabled = switchBtn.getAttribute('aria-checked') !== 'true'
      if (value) {
        controller.setWcsSubscriptionEnabled(value, enabled)
      }
      return
    }
    const card = target.closest<HTMLElement>('[data-scope-card]')
    if (!card) {
      return
    }
    const value = card.dataset.scopeCard ?? ''
    if (value.startsWith('sub:')) {
      controller.openSubscriptionDialog(value.slice(4))
    }
  })
  scopeCardsList.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') {
      return
    }
    const target = e.target as HTMLElement
    if (target.closest('[data-scope-switch]')) {
      return
    }
    const card = target.closest<HTMLElement>('[data-scope-card]')
    if (!card) {
      return
    }
    e.preventDefault()
    card.click()
  })
  const scopePanel = h(
    'div',
    { 'class': 'ct-subpanel hidden', 'id': 'ct-subpanel-scope', 'role': 'tabpanel', 'aria-labelledby': 'ct-subtab-scope' },
    h(
      'div',
      { class: 'ct-scope-page-head' },
      h('h3', { 'class': 'ct-section-title', 'data-i18n': 'subtab_scope' }),
      scopeAddBtn,
    ),
    scopeCardsList,
  )

  const subtabDefs: Array<{ value: TranslateSubTab, i18n: string }> = [
    { value: 'basic', i18n: 'subtab_basic' },
    { value: 'bilingual', i18n: 'subtab_bilingual' },
    { value: 'scope', i18n: 'subtab_scope' },
    { value: 'provider', i18n: 'subtab_provider' },
  ]
  const translateSubtabs = new Map<TranslateSubTab, HTMLButtonElement>()
  const subtabBar = h('div', { 'class': 'ct-subtabs', 'role': 'tablist', 'aria-label': 'Translate Sections' })
  for (const item of subtabDefs) {
    const button = h('button', {
      'type': 'button',
      'class': 'ct-subtab',
      'role': 'tab',
      'id': `ct-subtab-${item.value}`,
      'aria-selected': item.value === 'basic' ? 'true' : 'false',
      'aria-controls': `ct-subpanel-${item.value}`,
      'tabIndex': item.value === 'basic' ? 0 : -1,
      'data-translate-tab': item.value,
      'data-i18n': item.i18n,
    })
    button.addEventListener('click', () => controller.setTranslateSubTab(item.value))
    translateSubtabs.set(item.value, button)
    subtabBar.appendChild(button)
  }
  subtabBar.addEventListener('keydown', (e) => {
    const buttons = Array.from(subtabBar.querySelectorAll<HTMLButtonElement>('.ct-subtab'))
    const rootNode = subtabBar.getRootNode() as ShadowRoot
    const active = (rootNode.activeElement ?? document.activeElement) as HTMLButtonElement | null
    const idx = active ? buttons.indexOf(active) : -1
    if (idx === -1) {
      return
    }
    let next = -1
    if (e.key === 'ArrowRight') {
      next = (idx + 1) % buttons.length
    }
    else if (e.key === 'ArrowLeft') {
      next = (idx - 1 + buttons.length) % buttons.length
    }
    else if (e.key === 'Home') {
      next = 0
    }
    else if (e.key === 'End') {
      next = buttons.length - 1
    }
    if (next !== -1) {
      e.preventDefault()
      buttons[next].focus()
      controller.setTranslateSubTab(buttons[next].dataset.translateTab as TranslateSubTab)
    }
  })

  const basicPanel = h(
    'div',
    { 'class': 'ct-subpanel', 'id': 'ct-subpanel-basic', 'role': 'tabpanel', 'aria-labelledby': 'ct-subtab-basic' },
    h('div', { class: 'ct-grid-2' }, h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-src-lang', 'data-i18n': 'src_lang' }), buildSelectWrap(srcSelect)), h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-dst-lang', 'data-i18n': 'dst_lang' }), buildSelectWrap(dstSelect))),
    h('div', { class: 'ct-row' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'trans_mode' }), h('div', { 'class': 'ct-row-sub', 'data-i18n': 'trans_mode_desc' })), modeGroup.el),
    h('div', { class: 'ct-row' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'disp_mode' }), h('div', { 'class': 'ct-row-sub', 'data-i18n': 'disp_mode_desc' })), displayGroup.el),
    h('div', { class: 'ct-row' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'sel_trans' }), h('div', { 'class': 'ct-row-sub', 'data-i18n': 'sel_trans_desc' })), selectionSwitch),
    h('div', { class: 'ct-row' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'batch_size' }), h('div', { 'class': 'ct-row-sub', 'data-i18n': 'batch_size_desc' })), batchInput),
  )
  const bilingualPanel = h(
    'div',
    { 'class': 'ct-subpanel hidden', 'id': 'ct-subpanel-bilingual', 'role': 'tabpanel', 'aria-labelledby': 'ct-subtab-bilingual' },
    bilingualBlock,
  )
  const providerPanel = h(
    'div',
    { 'class': 'ct-subpanel hidden', 'id': 'ct-subpanel-provider', 'role': 'tabpanel', 'aria-labelledby': 'ct-subtab-provider' },
    h('div', { class: 'ct-section-head' }, h('h3', { 'class': 'ct-section-title', 'data-i18n': 'sec_provider' }), h('p', { 'class': 'ct-section-desc', 'data-i18n': 'sec_provider_desc' })),
    h('div', { class: 'ct-row', style: 'margin-bottom:0;' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'active_provider' })), providerGroup.el),
    providerCard,
  )

  const el = h(
    'div',
    { 'class': 'ct-panel-translate', 'role': 'tabpanel', 'aria-labelledby': 'ct-tab-translate' },
    h('div', { class: 'ct-section-head' }, h('h3', { 'class': 'ct-section-title', 'data-i18n': 'sec_translation' }), h('p', { 'class': 'ct-section-desc', 'data-i18n': 'sec_translation_desc' })),
    subtabBar,
    basicPanel,
    bilingualPanel,
    scopePanel,
    providerPanel,
  )

  return {
    el,
    srcSelect,
    dstSelect,
    modeGroup: modeGroup.el,
    displayGroup: displayGroup.el,
    bilingualBlock,
    bilingualStyleGroup: bilingualStyleGroup.el,
    bilingualPreviewTranslation,
    bilingualCustomWrap,
    bilingualCustomInput,
    selectionSwitch,
    batchInput,
    scopeAddBtn,
    scopeCardsList,
    translateSubtabs,
    translateSubPanels: { basic: basicPanel, bilingual: bilingualPanel, scope: scopePanel, provider: providerPanel },
    providerGroup: providerGroup.el,
    providerCard,
    apiKeyInput,
    toggleKeyBtn,
    baseUrlInput,
    modelSelect,
    modelInput,
    fetchModelsBtn,
    modelError,
    temperatureInput,
    maxTokensInput,
    promptInput,
  }
}

interface GeneralRefs {
  el: HTMLElement
  themeGroup: HTMLDivElement
  localeSelect: HTMLSelectElement
  resetBtn: HTMLButtonElement
}

function buildGeneralPanel(controller: AppController): GeneralRefs {
  const themeGroup = buildSegGroup('Appearance', [
    { value: 'auto', i18n: 'theme_auto', attr: 'data-theme-val' },
    { value: 'light', i18n: 'theme_light', attr: 'data-theme-val' },
    { value: 'dark', i18n: 'theme_dark', attr: 'data-theme-val' },
  ])
  themeGroup.el.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-theme-val]')
    if (btn?.dataset.themeVal) {
      controller.setTheme(btn.dataset.themeVal as Config['theme'])
    }
  })

  const localeSelect = h('select', { 'class': 'ct-select', 'aria-label': 'Interface Language' }, h('option', { value: 'auto' }, 'Auto (Browser)'), h('option', { value: 'en' }, 'English'), h('option', { value: 'zh' }, '简体中文'))
  localeSelect.addEventListener('change', () => controller.setLocale(localeSelect.value as UiLocale))

  const resetBtn = h('button', {
    'type': 'button',
    'class': 'ct-btn ct-btn-danger ct-btn-sm',
    'data-i18n': 'reset_config',
  })
  resetBtn.addEventListener('click', () => controller.resetToDefault())

  const el = h('div', { 'class': 'ct-panel-general hidden', 'role': 'tabpanel', 'aria-labelledby': 'ct-tab-general' }, h('div', { class: 'ct-section-head' }, h('h3', { 'class': 'ct-section-title', 'data-i18n': 'sec_general' }), h('p', { 'class': 'ct-section-desc', 'data-i18n': 'sec_general_desc' })), h('div', { class: 'ct-row' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'ui_theme' }), h('div', { 'class': 'ct-row-sub', 'data-i18n': 'ui_theme_desc' })), themeGroup.el), h('div', { class: 'ct-row' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'ui_lang' }), h('div', { 'class': 'ct-row-sub', 'data-i18n': 'ui_lang_desc' })), buildSelectWrap(localeSelect, '168px')), h('div', { class: 'ct-divider' }), h('div', { class: 'ct-row', style: 'margin-bottom:0;' }, h('div', { class: 'ct-row-info' }, h('div', { 'class': 'ct-row-title', 'data-i18n': 'reset_title' }), h('div', { 'class': 'ct-row-sub', 'data-i18n': 'reset_desc' })), resetBtn))

  return { el, themeGroup: themeGroup.el, localeSelect, resetBtn }
}

function formatPackList(languages: string[], locale: ResolvedLocale): string {
  return languages
    .map(language => t('pack_name', { lang: languageName(language, locale) || language }))
    .join(t('list_separator'))
}

function downloadTaskTitle(task: DownloadTask, locale: ResolvedLocale): string {
  if (task.type === 'detector') {
    return t('downloads_task_detector')
  }
  const packs = requiredPackLanguages(task.from, task.to)
  if (packs.length > 0) {
    return formatPackList(packs, locale)
  }
  const fallback = task.to ?? task.from ?? ''
  return t('pack_name', { lang: languageName(fallback, locale) || fallback })
}

interface PackRowOptions {
  key: string
  kind: 'language' | 'detector'
  title: string
  badge?: string
  status: string
  statusClass?: string
  percent?: number
  actionLabel?: string
  actionType?: 'download' | 'retry'
  onAction?: () => void
}

function buildPackRow(options: PackRowOptions): HTMLElement {
  const titleLine = h('div', { class: 'ct-pack-title-line' }, h('span', { class: 'ct-pack-name' }, options.title), options.badge ? h('span', { class: 'ct-lang-badge ct-pack-badge' }, options.badge) : null)
  const status = h('div', {
    class: `ct-pack-status${options.statusClass ? ` ${options.statusClass}` : ''}`,
  }, options.status)
  const bar = typeof options.percent === 'number'
    ? h('div', { class: 'ct-download-bar ct-pack-bar' }, h('div', { class: 'ct-download-fill', style: `width:${options.percent}%` }))
    : null
  const actionBtn = options.actionLabel && options.onAction
    ? h('button', {
        type: 'button',
        class: `ct-btn ct-btn-secondary ct-btn-sm ct-pack-action${options.actionType === 'retry' ? ' ct-pack-retry' : ' ct-pack-download'}`,
      }, options.actionLabel)
    : null
  actionBtn?.addEventListener('click', () => options.onAction?.())
  return h('div', {
    'class': 'ct-pack-row',
    'data-pack-key': options.key,
    'data-pack-kind': options.kind,
  }, h('div', { class: 'ct-pack-main' }, titleLine, status, bar), actionBtn)
}

interface DownloadsRefs {
  el: HTMLElement
  packLabel: HTMLElement
  packHint: HTMLElement
  statusText: HTMLElement
  progressRow: HTMLElement
  progressFill: HTMLElement
  percentText: HTMLElement
  actionBtn: HTMLButtonElement
  searchInput: HTMLInputElement
  filterGroup: HTMLDivElement
  listBox: HTMLElement
  detectorBox: HTMLElement
}

function buildDownloadsPanel(controller: AppController): DownloadsRefs {
  const packLabel = h('span', { class: 'ct-lang-badge' })
  const packHint = h('div', { 'class': 'ct-downloads-note hidden', 'data-i18n': 'downloads_pivot_note' })
  const statusText = h('div', { class: 'ct-downloads-status' })
  const progressFill = h('div', { class: 'ct-download-fill', style: 'width:0%;' })
  const progressBar = h('div', { class: 'ct-download-bar' }, progressFill)
  const percentText = h('span', { class: 'ct-download-item-meta' })
  const progressRow = h('div', { class: 'ct-download-item hidden' }, h('div', { class: 'ct-download-item-head' }, h('span', { class: 'ct-download-item-title' }), percentText), progressBar)
  const actionBtn = h('button', { type: 'button', class: 'ct-btn ct-btn-primary ct-btn-sm hidden' })
  actionBtn.addEventListener('click', () => void controller.downloadCurrentModel())
  const searchInput = h('input', {
    'type': 'text',
    'class': 'ct-input ct-input-with-prefix',
    'data-i18n-placeholder': 'downloads_pack_search_placeholder',
    'aria-label': 'Search language packs',
  })
  searchInput.addEventListener('input', () => {
    controller.state.packSearch = searchInput.value
    controller.notify()
  })
  const listBox = h('div', { class: 'ct-list-box ct-pack-list' })
  const detectorBox = h('div', { class: 'ct-list-box ct-detector-list' })
  const filterGroup = buildSegGroup('Language pack filter', [
    { value: 'all', i18n: 'pack_filter_all', attr: 'data-filter' },
    { value: 'downloaded', i18n: 'pack_filter_downloaded', attr: 'data-filter' },
    { value: 'not_downloaded', i18n: 'pack_filter_not_downloaded', attr: 'data-filter' },
  ])
  filterGroup.el.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-filter]')
    if (btn?.dataset.filter) {
      controller.state.packFilter = btn.dataset.filter as PackFilter
      controller.notify()
    }
  })
  const el = h('div', { 'class': 'ct-panel-downloads hidden', 'role': 'tabpanel', 'aria-labelledby': 'ct-tab-downloads' }, h('div', { class: 'ct-section-head' }, h('h3', { 'class': 'ct-section-title', 'data-i18n': 'downloads_sec' }), h('p', { 'class': 'ct-section-desc', 'data-i18n': 'downloads_sec_desc' })), h('div', { class: 'ct-downloads-card' }, h('div', { class: 'ct-downloads-card-head' }, h('span', { 'class': 'ct-downloads-card-title', 'data-i18n': 'downloads_required_packs' }), packLabel), packHint, statusText, progressRow, h('div', { class: 'ct-downloads-actions' }, actionBtn)), h('div', { class: 'ct-section-head ct-section-head-spaced' }, h('h3', { 'class': 'ct-section-title', 'data-i18n': 'downloads_packs_title' }), h('p', { 'class': 'ct-section-desc', 'data-i18n': 'downloads_packs_desc' })), h('div', { class: 'ct-downloads-toolbar' }, h('div', { class: 'ct-input-icon-wrap' }, icon('search'), searchInput), filterGroup.el), listBox, h('div', { class: 'ct-section-head ct-section-head-spaced' }, h('h3', { 'class': 'ct-section-title', 'data-i18n': 'downloads_other_models' })), detectorBox)
  return { el, packLabel, packHint, statusText, progressRow, progressFill, percentText, actionBtn, searchInput, filterGroup: filterGroup.el, listBox, detectorBox }
}

interface CacheRefs {
  el: HTMLElement
  countPill: HTMLElement
  searchInput: HTMLInputElement
  sortSelect: HTMLSelectElement
  clearBtn: HTMLButtonElement
  listBox: HTMLElement
}

function buildCachePanel(controller: AppController): CacheRefs {
  const countPill = h('span', { class: 'ct-count-pill' })
  const searchInput = h('input', {
    'type': 'text',
    'class': 'ct-input ct-input-with-prefix',
    'data-i18n-placeholder': 'search_placeholder',
    'aria-label': 'Search cache',
  })
  searchInput.addEventListener('input', () => {
    controller.state.cacheSearch = searchInput.value
    controller.notify()
  })
  const sortSelect = h('select', { 'class': 'ct-select', 'aria-label': 'Sort cache' }, h('option', { 'value': 'freq', 'data-i18n': 'sort_freq' }), h('option', { 'value': 'recent', 'data-i18n': 'sort_recent' }))
  sortSelect.addEventListener('change', () => {
    controller.state.cacheSort = sortSelect.value === 'recent' ? 'recent' : 'freq'
    controller.notify()
  })
  const clearBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-danger ct-btn-sm', 'data-i18n': 'clear_all' })
  clearBtn.addEventListener('click', () => controller.clearCache())
  const listBox = h('div', { class: 'ct-list-box' })
  listBox.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    if (target.closest('.ct-clear-search')) {
      controller.state.cacheSearch = ''
      controller.notify()
      return
    }
    const row = target.closest<HTMLElement>('.ct-cache-item')
    if (!row?.dataset.key) {
      return
    }
    if (target.closest('.ct-del-cache')) {
      controller.deleteCacheEntry(row.dataset.key)
    }
    else if (target.closest('.ct-edit-cache')) {
      controller.openEdit(row.dataset.key)
    }
  })

  const el = h('div', { 'class': 'ct-panel-cache hidden', 'role': 'tabpanel', 'aria-labelledby': 'ct-tab-cache' }, h('div', { class: 'ct-toolbar' }, countPill, h('div', { class: 'ct-input-icon-wrap' }, icon('search'), searchInput), buildSelectWrap(sortSelect, '128px'), clearBtn), listBox)
  return { el, countPill, searchInput, sortSelect, clearBtn, listBox }
}

interface LogsRefs {
  el: HTMLElement
  filterGroup: HTMLDivElement
  filterButtons: Map<string, HTMLButtonElement>
  countPill: HTMLElement
  refreshBtn: HTMLButtonElement
  clearBtn: HTMLButtonElement
  listBox: HTMLElement
}

function buildLogsPanel(controller: AppController): LogsRefs {
  const filter = buildSegGroup('Log Level Filter', [
    { value: 'ALL', i18n: 'log_all', attr: 'data-level' },
    { value: 'INFO', i18n: 'log_info', attr: 'data-level' },
    { value: 'WARN', i18n: 'log_warn', attr: 'data-level' },
    { value: 'ERROR', i18n: 'log_error', attr: 'data-level' },
  ])
  filter.el.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-level]')
    if (btn?.dataset.level) {
      controller.state.logFilter = btn.dataset.level as LogFilter
      controller.notify()
    }
  })
  const countPill = h('span', { class: 'ct-count-pill' })
  const refreshBtn = h('button', { type: 'button', class: 'ct-btn ct-btn-secondary ct-btn-sm' }, icon('refresh'), h('span', { 'data-i18n': 'refresh' }))
  refreshBtn.addEventListener('click', () => controller.refreshLogs())
  const clearBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-danger ct-btn-sm', 'data-i18n': 'clear' })
  clearBtn.addEventListener('click', () => controller.clearLogs())
  const listBox = h('div', { class: 'ct-list-box' })
  const el = h('div', { 'class': 'ct-panel-logs hidden', 'role': 'tabpanel', 'aria-labelledby': 'ct-tab-logs' }, h('div', { class: 'ct-toolbar', style: 'justify-content:space-between;' }, h('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, filter.el, countPill), h('div', { style: 'display:flex;align-items:center;gap:6px;' }, refreshBtn, clearBtn)), listBox)
  return { el, filterGroup: filter.el, filterButtons: filter.buttons, countPill, refreshBtn, clearBtn, listBox }
}

interface SettingsRefs {
  backdrop: HTMLDivElement
  closeBtn: HTMLButtonElement
  title: HTMLHeadingElement
  tabs: Map<SettingsTab, HTMLButtonElement>
  tablist: HTMLDivElement
  themeCycleBtn: HTMLButtonElement
  version: HTMLSpanElement
  translate: TranslateRefs
  general: GeneralRefs
  downloads: DownloadsRefs
  cache: CacheRefs
  logs: LogsRefs
  main: HTMLElement
  head: HTMLElement
  cleanup: () => void
}

function buildSettings(controller: AppController): SettingsRefs {
  const title = h('h2', { class: 'ct-main-title', id: 'ct-settings-title' })
  const closeBtn = h('button', {
    'type': 'button',
    'class': 'ct-btn ct-btn-ghost ct-btn-icon-md',
    'data-i18n-title': 'close_settings',
    'aria-label': 'Close Settings',
  }, icon('closeMd'))
  closeBtn.addEventListener('click', () => controller.closeSettings())

  const tabItems: Array<{ tab: SettingsTab, i18n: string, iconName: 'tabTranslate' | 'tabGeneral' | 'tabDownloads' | 'tabCache' | 'tabLogs' }> = [
    { tab: 'translate', i18n: 'tab_translate', iconName: 'tabTranslate' },
    { tab: 'general', i18n: 'tab_general', iconName: 'tabGeneral' },
    { tab: 'downloads', i18n: 'tab_downloads', iconName: 'tabDownloads' },
    { tab: 'cache', i18n: 'tab_cache', iconName: 'tabCache' },
    { tab: 'logs', i18n: 'tab_logs', iconName: 'tabLogs' },
  ]
  const tabs = new Map<SettingsTab, HTMLButtonElement>()
  const tablist = h('div', { 'class': 'ct-tablist', 'role': 'tablist', 'aria-orientation': 'vertical' })
  for (const item of tabItems) {
    const button = h('button', {
      'type': 'button',
      'class': 'ct-tab',
      'role': 'tab',
      'id': `ct-tab-${item.tab}`,
      'aria-selected': item.tab === 'translate' ? 'true' : 'false',
      'aria-controls': `ct-panel-${item.tab}`,
      'tabIndex': item.tab === 'translate' ? 0 : -1,
      'data-tab': item.tab,
    }, icon(item.iconName), h('span', { 'data-i18n': item.i18n }))
    button.addEventListener('click', () => controller.setTab(item.tab))
    tabs.set(item.tab, button)
    tablist.appendChild(button)
  }
  tablist.addEventListener('keydown', (e) => {
    const buttons = Array.from(tablist.querySelectorAll<HTMLButtonElement>('.ct-tab'))
    const rootNode = tablist.getRootNode() as ShadowRoot
    const active = (rootNode.activeElement ?? document.activeElement) as HTMLButtonElement | null
    const idx = active ? buttons.indexOf(active) : -1
    if (idx === -1) {
      return
    }
    let next = -1
    if (e.key === 'ArrowDown') {
      next = (idx + 1) % buttons.length
    }
    else if (e.key === 'ArrowUp') {
      next = (idx - 1 + buttons.length) % buttons.length
    }
    else if (e.key === 'Home') {
      next = 0
    }
    else if (e.key === 'End') {
      next = buttons.length - 1
    }
    if (next !== -1) {
      e.preventDefault()
      buttons[next].focus()
      controller.setTab(buttons[next].dataset.tab as SettingsTab)
    }
  })

  const themeCycleBtn = h('button', {
    'type': 'button',
    'class': 'ct-btn ct-btn-ghost ct-btn-icon',
    'data-i18n-title': 'toggle_theme',
    'aria-label': 'Toggle Theme',
  }, icon('moon'))
  themeCycleBtn.addEventListener('click', () => controller.cycleTheme())

  const version = h('span', { class: 'ct-version' }, `v${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.4'}`)

  const translate = buildTranslatePanel(controller)
  const general = buildGeneralPanel(controller)
  const downloads = buildDownloadsPanel(controller)
  const cache = buildCachePanel(controller)
  const logs = buildLogsPanel(controller)
  translate.el.id = 'ct-panel-translate'
  general.el.id = 'ct-panel-general'
  downloads.el.id = 'ct-panel-downloads'
  cache.el.id = 'ct-panel-cache'
  logs.el.id = 'ct-panel-logs'

  const head = h('div', { class: 'ct-main-head' }, title, closeBtn)
  const main = h('section', { class: 'ct-main' }, head, h('div', { class: 'ct-main-body' }, translate.el, general.el, downloads.el, cache.el, logs.el))
  let scrollRaf = 0
  const onScroll = (): void => {
    if (scrollRaf) {
      return
    }
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0
      const scrolled = main.scrollTop > 4
      head.classList.toggle('is-scrolled', scrolled)
      main.classList.toggle('is-scrolled', scrolled)
    })
  }
  main.addEventListener('scroll', onScroll, { passive: true })
  const cleanup = (): void => {
    main.removeEventListener('scroll', onScroll)
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf)
      scrollRaf = 0
    }
  }

  const backdrop = h('div', { class: 'ct-backdrop hidden', role: 'presentation' }, h('div', { 'class': 'ct-dialog', 'role': 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ct-settings-title' }, h('aside', { class: 'ct-sidebar' }, h('div', { class: 'ct-brand' }, 'Chrome Translate'), tablist, h('div', { class: 'ct-sidebar-foot' }, version, themeCycleBtn),
  ), main))
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      controller.closeSettings()
    }
  })

  return { backdrop, closeBtn, title, tabs, tablist, themeCycleBtn, version, translate, general, downloads, cache, logs, main, head, cleanup }
}

interface EditRefs {
  backdrop: HTMLDivElement
  title: HTMLHeadingElement
  closeBtn: HTMLButtonElement
  lang: HTMLSpanElement
  freq: HTMLSpanElement
  src: HTMLTextAreaElement
  dst: HTMLTextAreaElement
  cancelBtn: HTMLButtonElement
  saveBtn: HTMLButtonElement
}

function buildEditDialog(controller: AppController): EditRefs {
  const title = h('h3', { 'style': 'margin:0;font-size:16px;font-weight:600;', 'id': 'ct-edit-title', 'data-i18n': 'edit_cache_title' })
  const closeBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-ghost ct-btn-icon', 'aria-label': 'Close' }, icon('close'))
  const lang = h('span', { class: 'ct-lang-badge' })
  const freq = h('span', { class: 'ct-freq-badge' })
  const src = h('textarea', { class: 'ct-textarea', id: 'ct-edit-src', readOnly: true, style: 'min-height:68px;' })
  const dst = h('textarea', { class: 'ct-textarea', id: 'ct-edit-dst', style: 'min-height:96px;' })
  const cancelBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-secondary', 'data-i18n': 'cancel' })
  const saveBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-primary', 'data-i18n': 'save_changes' })
  closeBtn.addEventListener('click', () => controller.closeEdit())
  cancelBtn.addEventListener('click', () => controller.closeEdit())
  saveBtn.addEventListener('click', () => controller.saveEdit(dst.value))

  const backdrop = h('div', { class: 'ct-backdrop ct-backdrop-high hidden', role: 'presentation' }, h('div', { 'class': 'ct-dialog ct-dialog-sm', 'role': 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ct-edit-title' }, h('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;' }, title, closeBtn), h('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:14px;' }, lang, freq), h('div', { style: 'margin-bottom:12px;' }, h('label', { 'class': 'ct-field-label', 'for': 'ct-edit-src', 'data-i18n': 'edit_source' }), src), h('div', null, h('label', { 'class': 'ct-field-label', 'for': 'ct-edit-dst', 'data-i18n': 'edit_translated' }), dst), h('div', { style: 'display:flex;justify-content:flex-end;gap:8px;margin-top:18px;' }, cancelBtn, saveBtn)),
  )
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      controller.closeEdit()
    }
  })
  return { backdrop, title, closeBtn, lang, freq, src, dst, cancelBtn, saveBtn }
}

interface ConfirmRefs {
  backdrop: HTMLDivElement
  icon: HTMLElement
  title: HTMLHeadingElement
  message: HTMLParagraphElement
  cancelBtn: HTMLButtonElement
  extraBtn: HTMLButtonElement
  okBtn: HTMLButtonElement
}

function buildConfirmDialog(controller: AppController): ConfirmRefs {
  const iconEl = h('span', { 'class': 'ct-confirm-icon is-danger', 'aria-hidden': 'true' }, icon('alert'))
  const title = h('h3', { style: 'margin:0;font-size:16px;font-weight:600;', id: 'ct-confirm-title' })
  const message = h('p', { style: 'margin:0 0 18px;font-size:13px;color:var(--ct-text-secondary);' })
  const cancelBtn = h('button', { type: 'button', class: 'ct-btn ct-btn-ghost' })
  const extraBtn = h('button', { type: 'button', class: 'ct-btn ct-btn-secondary hidden' })
  const okBtn = h('button', { type: 'button', class: 'ct-btn ct-btn-primary' })
  cancelBtn.addEventListener('click', () => controller.closeConfirm())
  extraBtn.addEventListener('click', () => controller.confirmExtra())
  okBtn.addEventListener('click', () => controller.confirmOk())
  const backdrop = h('div', { class: 'ct-backdrop ct-backdrop-high hidden', role: 'presentation' }, h('div', { 'class': 'ct-dialog ct-dialog-sm', 'role': 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ct-confirm-title' }, h('div', { style: 'display:flex;align-items:center;gap:10px;margin-bottom:8px;' }, iconEl, title), message, h('div', { style: 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;' }, cancelBtn, extraBtn, okBtn)),
  )
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      controller.closeConfirm()
    }
  })
  return { backdrop, icon: iconEl, title, message, cancelBtn, extraBtn, okBtn }
}

interface ScopeDialogRefs {
  backdrop: HTMLDivElement
  title: HTMLHeadingElement
  closeBtn: HTMLButtonElement
  subSection: HTMLElement
  subNameRow: HTMLElement
  subNameInput: HTMLInputElement
  subUrlInput: HTMLInputElement
  subIntervalInput: HTMLInputElement
  subUpdatedCard: HTMLElement
  subUpdated: HTMLElement
  subError: HTMLElement
  subErrorText: HTMLElement
  refreshNowBtn: HTMLButtonElement
  deleteBtn: HTMLButtonElement
  cancelBtn: HTMLButtonElement
  saveBtn: HTMLButtonElement
}

function buildScopeDialog(controller: AppController): ScopeDialogRefs {
  const title = h('h3', { style: 'margin:0;font-size:16px;font-weight:600;', id: 'ct-scope-dialog-title' })
  const closeBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-ghost ct-btn-icon', 'aria-label': 'Close', 'data-scope-dialog-close': '' }, icon('close'))
  closeBtn.addEventListener('click', () => controller.closeScopeDialog())

  const subNameInput = h('input', {
    'type': 'text',
    'class': 'ct-input',
    'id': 'ct-scope-sub-name',
    'data-i18n-placeholder': 'wcs_name_placeholder',
  })
  const subNameRow = h('div', { class: 'ct-scope-dialog-field' }, h('label', { 'class': 'ct-field-label', 'for': 'ct-scope-sub-name', 'data-i18n': 'wcs_name_label' }), subNameInput)
  const subUrlInput = h('input', {
    'type': 'url',
    'class': 'ct-input',
    'id': 'ct-scope-sub-url',
    'placeholder': 'http(s)://rules.example.org/rules.json',
    'data-i18n-placeholder': 'wcs_subscription_placeholder',
  })
  const subIntervalInput = h('input', {
    type: 'number',
    class: 'ct-input',
    id: 'ct-scope-sub-interval',
    min: '0',
    step: '1',
    placeholder: '0',
  })
  const subUpdated = h('span', { class: 'ct-scope-dialog-value' })
  const subErrorText = h('span')
  const subError = h('div', { class: 'ct-scope-warning hidden' }, icon('alertTriangle'), subErrorText)
  const refreshNowBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-ghost ct-btn-sm ct-scope-refresh-now', 'data-scope-dialog-refresh': '' }, icon('refresh'), h('span', { 'data-i18n': 'wcs_refresh_now' }))
  const subUpdatedCard = h('div', { class: 'ct-scope-updated-card' }, h('div', { class: 'ct-scope-updated-main' }, h('span', { 'class': 'ct-field-label', 'data-i18n': 'wcs_last_updated' }), subUpdated), refreshNowBtn)
  const deleteBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-danger-ghost ct-btn-sm ct-scope-delete-btn', 'data-i18n': 'wcs_delete', 'data-scope-dialog-delete': '' })
  const cancelBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-secondary', 'data-i18n': 'cancel', 'data-scope-dialog-cancel': '' })
  const saveBtn = h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-primary', 'data-i18n': 'save_changes', 'data-scope-dialog-save': '' })

  refreshNowBtn.addEventListener('click', () => {
    const dialog = controller.state.scopeDialog
    if (dialog.open && dialog.sourceUrl) {
      void controller.refreshWcsSubscription(dialog.sourceUrl)
    }
  })
  deleteBtn.addEventListener('click', () => {
    const dialog = controller.state.scopeDialog
    if (!dialog.open || !dialog.sourceUrl) {
      return
    }
    const sourceUrl = dialog.sourceUrl
    controller.showConfirm({
      title: t('wcs_confirm_delete_title'),
      message: t('wcs_confirm_delete_message'),
      confirmText: t('wcs_delete'),
      cancelText: t('cancel'),
      danger: true,
      tone: 'danger',
      icon: 'trash',
      onConfirm: () => {
        controller.removeWcsSubscription(sourceUrl)
        controller.closeScopeDialog()
      },
    })
  })
  cancelBtn.addEventListener('click', () => controller.closeScopeDialog())
  saveBtn.addEventListener('click', () => {
    void (async () => {
      const dialog = controller.state.scopeDialog
      if (!dialog.open) {
        return
      }
      saveBtn.disabled = true
      try {
        const ok = await controller.saveWcsSubscription(
          dialog.sourceUrl ?? null,
          subUrlInput.value,
          Number(subIntervalInput.value),
          subNameInput.value,
        )
        if (ok) {
          controller.closeScopeDialog()
        }
      }
      finally {
        saveBtn.disabled = false
      }
    })()
  })

  const subSection = h('div', { class: 'ct-scope-dialog-section' }, subNameRow, h('div', { class: 'ct-scope-dialog-field' }, h('label', { 'class': 'ct-field-label', 'for': 'ct-scope-sub-url', 'data-i18n': 'wcs_url_label' }), subUrlInput), h('div', { class: 'ct-scope-dialog-field' }, h('div', { class: 'ct-scope-label-row' }, h('label', { 'class': 'ct-field-label', 'for': 'ct-scope-sub-interval', 'data-i18n': 'wcs_auto_update' }), h('span', { 'class': 'ct-scope-field-hint', 'data-i18n': 'wcs_auto_update_hint' })), subIntervalInput), subUpdatedCard, subError, h('div', { class: 'ct-scope-dialog-actions ct-scope-dialog-footer' }, deleteBtn, h('span', { class: 'ct-scope-dialog-spacer' }), cancelBtn, saveBtn))

  const backdrop = h('div', { class: 'ct-backdrop ct-backdrop-high hidden', role: 'presentation' }, h('div', { 'class': 'ct-dialog ct-dialog-sm ct-scope-dialog', 'role': 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ct-scope-dialog-title' }, h('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;' }, title, closeBtn), subSection),
  )
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      controller.closeScopeDialog()
    }
  })
  return {
    backdrop,
    title,
    closeBtn,
    subSection,
    subNameRow,
    subNameInput,
    subUrlInput,
    subIntervalInput,
    subUpdatedCard,
    subUpdated,
    subError,
    subErrorText,
    refreshNowBtn,
    deleteBtn,
    cancelBtn,
    saveBtn,
  }
}

export class AppView {
  private controller: AppController
  private root: HTMLElement
  private host: HTMLElement
  private ballWrap: HTMLDivElement
  private ballMain: HTMLButtonElement
  private ballIconSlot: HTMLSpanElement
  private ballSettings: HTMLButtonElement
  private ballScope: HTMLButtonElement
  private selBtn: HTMLButtonElement
  private popover: HTMLDivElement
  private popoverLang: HTMLSpanElement
  private popoverCopyBtn: HTMLButtonElement
  private popoverCloseBtn: HTMLButtonElement
  private popoverBody: HTMLDivElement
  private popoverFoot: HTMLDivElement
  private popoverProvider: HTMLSpanElement
  private popoverStatus: HTMLSpanElement
  private settings: SettingsRefs
  private edit: EditRefs
  private confirm: ConfirmRefs
  private scopeDialog: ScopeDialogRefs
  private toastLayer: HTMLDivElement
  private toastText: HTMLSpanElement

  private lastSettingsOpen = false
  private lastActiveTab?: SettingsTab
  private lastEditOpen = false
  private lastEditKey = ''
  private lastScopeDialogKey = ''
  private lastCacheSignature = ''
  private lastLogSignature = ''
  private lastDownloadsSignature = ''
  private lastIconState = ''
  private dragState: { pointerId: number, startX: number, startY: number, offsetX: number, offsetY: number, moved: boolean } | null = null
  private snapTimer?: ReturnType<typeof setTimeout>
  private snapping = false
  private suppressClick = false
  private hoverSuppressed = false
  private cleanupScrollbarWatch?: () => void

  constructor(host: HTMLElement, root: HTMLElement, controller: AppController) {
    this.host = host
    this.root = root
    this.controller = controller

    // Ball
    this.ballIconSlot = h('span', null, icon('translate'))
    this.ballMain = h('button', {
      'type': 'button',
      'class': 'ct-fab-main',
      'title': 'Translate Page',
      'aria-label': 'Translate Page',
    }, this.ballIconSlot)
    this.ballSettings = h('button', {
      'type': 'button',
      'class': 'ct-fab-settings',
      'title': 'Open Settings',
      'aria-label': 'Open Settings',
    }, icon('setting'))
    this.ballScope = h('button', {
      'type': 'button',
      'class': 'ct-fab-scope',
      'data-i18n-title': 'scope_select',
      'title': 'Select areas',
      'aria-label': 'Select areas',
    }, icon('scopePick'))
    this.ballWrap = h('div', {
      'class': 'ct-fab ct-fab-live',
      'data-state': 'ready',
      'data-side': 'right',
      'data-vdir': 'down',
      'role': 'region',
      'aria-label': 'Chrome Translate Floating Controls',
    }, this.ballMain, h('span', { 'class': 'ct-fab-divider', 'aria-hidden': 'true' }), this.ballScope, this.ballSettings)
    this.bindBallEvents()
    window.addEventListener('resize', this.onWindowResize)
    this.cleanupScrollbarWatch = watchScrollbarChange((info) => {
      Object.assign(SCROLLBAR_INFO, info)
      this.updateBall()
    })

    // Selection
    const selCore = h('span', { class: 'ct-sel-btn-core' }, icon('translate'))
    this.selBtn = h('button', {
      'type': 'button',
      'class': 'ct-sel-btn hidden',
      'title': 'Translate Selection',
      'aria-label': 'Translate Selection',
    }, selCore)
    this.selBtn.addEventListener('click', () => {
      const rect = this.selBtn.getBoundingClientRect()
      this.controller.openSelectionPopover({ left: rect.left, bottom: rect.bottom })
    })

    this.popoverLang = h('span', { class: 'ct-popover-lang' })
    this.popoverCopyBtn = h('button', {
      'type': 'button',
      'class': 'ct-btn ct-btn-ghost ct-btn-icon',
      'title': 'Copy translation',
      'aria-label': 'Copy translation',
    }, icon('copy'))
    this.popoverCopyBtn.addEventListener('click', () => this.controller.copySelection())
    this.popoverCloseBtn = h('button', {
      'type': 'button',
      'class': 'ct-btn ct-btn-ghost ct-btn-icon',
      'title': 'Close',
      'aria-label': 'Close',
    }, icon('close'))
    this.popoverCloseBtn.addEventListener('click', () => this.controller.closeSelection())
    this.popoverBody = h('div', { class: 'ct-popover-body' })
    this.popoverProvider = h('span')
    this.popoverStatus = h('span')
    this.popoverFoot = h('div', { class: 'ct-popover-foot' }, this.popoverProvider, this.popoverStatus)
    this.popover = h('div', {
      'class': 'ct-popover hidden',
      'role': 'dialog',
      'aria-label': 'Translation Result',
    }, h('div', { class: 'ct-popover-head' }, this.popoverLang, h('div', { style: 'display:flex;gap:2px;' }, this.popoverCopyBtn, this.popoverCloseBtn)), this.popoverBody, this.popoverFoot)

    // Settings
    this.settings = buildSettings(controller)
    this.settings.backdrop.addEventListener('wheel', this.onSettingsWheel, { passive: false })
    this.edit = buildEditDialog(controller)
    this.confirm = buildConfirmDialog(controller)
    this.scopeDialog = buildScopeDialog(controller)
    this.toastText = h('span', { class: 'ct-toast-text' })
    this.toastLayer = h('div', { 'class': 'ct-toast-layer', 'data-visible': 'false' }, h('div', { 'class': 'ct-toast', 'role': 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, h('span', { 'class': 'ct-toast-icon', 'aria-hidden': 'true' }, icon('translate')), this.toastText),
    )

    appendChildren(this.root, [
      this.ballWrap,
      this.selBtn,
      this.popover,
      this.settings.backdrop,
      this.edit.backdrop,
      this.scopeDialog.backdrop,
      this.confirm.backdrop,
      this.toastLayer,
    ])
  }

  private onWindowResize = (): void => {
    if (!this.dragState && !this.snapping) {
      this.updateBall()
    }
  }

  private onSettingsWheel = (e: WheelEvent): void => {
    if (!this.controller.state.settingsOpen) {
      return
    }
    const main = this.settings.main
    const path = e.composedPath()
    if (!path.includes(main)) {
      e.preventDefault()
      return
    }
    const innerScrollable = path.find((node): node is HTMLElement => {
      if (!(node instanceof HTMLElement) || node === main) {
        return false
      }
      const overflowY = getComputedStyle(node).overflowY
      if (overflowY !== 'auto' && overflowY !== 'scroll') {
        return false
      }
      return node.scrollHeight > node.clientHeight + 1
    })
    if (innerScrollable) {
      const innerAtTop = innerScrollable.scrollTop <= 0
      const innerAtBottom = innerScrollable.scrollTop + innerScrollable.clientHeight >= innerScrollable.scrollHeight - 1
      if ((e.deltaY < 0 && !innerAtTop) || (e.deltaY > 0 && !innerAtBottom)) {
        return
      }
    }
    const noScroll = main.scrollHeight <= main.clientHeight
    const atTop = main.scrollTop <= 0
    const atBottom = main.scrollTop + main.clientHeight >= main.scrollHeight - 1
    if (noScroll || (e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom)) {
      e.preventDefault()
    }
  }

  private setHoverSuppressed(value: boolean): void {
    this.hoverSuppressed = value
    if (value) {
      this.ballWrap.dataset.hoverSuppressed = 'true'
    }
    else {
      delete this.ballWrap.dataset.hoverSuppressed
    }
  }

  private onDocumentPointerMove = (): void => {
    document.removeEventListener('pointermove', this.onDocumentPointerMove)
    if (this.hoverSuppressed && !this.dragState) {
      this.setHoverSuppressed(false)
    }
  }

  private blurBallFocus(): void {
    const root = this.ballWrap.getRootNode() as ShadowRoot
    const active = root.activeElement as HTMLElement | null
    active?.blur()
  }

  private getViewportSize(): { width: number, height: number } {
    const doc = document.documentElement
    return {
      width: doc.clientWidth || window.innerWidth,
      height: doc.clientHeight || window.innerHeight,
    }
  }

  destroy(): void {
    window.removeEventListener('resize', this.onWindowResize)
    document.removeEventListener('pointermove', this.onDocumentPointerMove)
    this.settings.backdrop.removeEventListener('wheel', this.onSettingsWheel)
    this.settings.cleanup()
    this.cleanupScrollbarWatch?.()
    if (this.snapTimer) {
      clearTimeout(this.snapTimer)
      this.snapTimer = undefined
    }
  }

  private bindBallEvents(): void {
    const ball = this.ballWrap

    const onPointerMove = (e: PointerEvent): void => {
      const drag = this.dragState
      if (!drag || e.pointerId !== drag.pointerId) {
        return
      }
      const dx = e.clientX - drag.startX
      const dy = e.clientY - drag.startY
      if (!drag.moved && Math.hypot(dx, dy) < 5) {
        return
      }
      if (!drag.moved) {
        drag.moved = true
        try {
          ball.setPointerCapture(e.pointerId)
        }
        catch {}
        if (this.snapTimer) {
          clearTimeout(this.snapTimer)
          this.snapTimer = undefined
          this.snapping = false
          ball.removeAttribute('data-snapping')
        }
        ball.setAttribute('data-dragging', 'true')
        ball.removeAttribute('data-snapping')
        ball.style.right = 'auto'
        ball.style.removeProperty('bottom')
      }
      const viewport = this.getViewportSize()
      const maxLeft = Math.max(0, viewport.width - 40)
      const nextLeft = Math.min(maxLeft, Math.max(0, e.clientX - drag.offsetX))
      const nextTop = Math.min(viewport.height - 48, Math.max(8, e.clientY - drag.offsetY))
      ball.style.left = `${nextLeft}px`
      ball.style.top = `${nextTop}px`
    }

    const onPointerUp = (e: PointerEvent): void => {
      const drag = this.dragState
      if (!drag || e.pointerId !== drag.pointerId) {
        return
      }
      if (drag.moved) {
        try {
          if (ball.hasPointerCapture(e.pointerId)) {
            ball.releasePointerCapture(e.pointerId)
          }
        }
        catch {}
      }
      this.dragState = null
      if (!drag.moved) {
        return
      }

      this.suppressClick = true
      setTimeout(() => {
        this.suppressClick = false
      }, 120)

      this.setHoverSuppressed(true)
      this.blurBallFocus()
      document.addEventListener('pointermove', this.onDocumentPointerMove)

      ball.removeAttribute('data-dragging')
      const rect = ball.getBoundingClientRect()
      const styleLeft = Number.parseFloat(ball.style.left)
      const styleTop = Number.parseFloat(ball.style.top)
      const currentLeft = Number.isFinite(styleLeft) ? styleLeft : rect.left
      const currentTop = Number.isFinite(styleTop) ? styleTop : rect.top
      const viewport = this.getViewportSize()
      const centerX = currentLeft + rect.width / 2
      const nextSide: 'left' | 'right' = centerX < viewport.width / 2 ? 'left' : 'right'
      const targetLeft = nextSide === 'left' ? 0 : viewport.width - 40
      const clampedTop = Math.min(viewport.height - 48, Math.max(8, currentTop))
      const topPct = (clampedTop / viewport.height) * 100

      ball.dataset.side = nextSide
      ball.setAttribute('data-snapping', 'true')
      ball.style.right = 'auto'
      ball.style.removeProperty('bottom')
      ball.style.left = `${targetLeft}px`
      ball.style.top = `${clampedTop}px`
      this.snapping = true
      if (this.snapTimer) {
        clearTimeout(this.snapTimer)
      }
      this.snapTimer = setTimeout(() => {
        this.snapTimer = undefined
        this.snapping = false
        ball.removeAttribute('data-snapping')
        ball.style.removeProperty('left')
        ball.style.removeProperty('right')
        ball.style.removeProperty('top')
        this.controller.setBallDock(nextSide, topPct)
        this.updateBall()
      }, 270)
    }

    const onPointerDown = (e: PointerEvent): void => {
      if (e.button !== 0) {
        return
      }
      if (this.snapTimer) {
        clearTimeout(this.snapTimer)
        this.snapTimer = undefined
        this.snapping = false
        ball.removeAttribute('data-snapping')
        const side = (ball.dataset.side as 'left' | 'right') || this.controller.state.config.side
        const styleTop = Number.parseFloat(ball.style.top)
        const top = Number.isFinite(styleTop) ? styleTop : ball.getBoundingClientRect().top
        ball.style.removeProperty('left')
        ball.style.removeProperty('right')
        ball.style.removeProperty('top')
        this.controller.setBallDock(side, (top / this.getViewportSize().height) * 100)
        this.updateBall()
      }
      const rect = ball.getBoundingClientRect()
      this.dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        moved: false,
      }
    }

    ball.addEventListener('pointerdown', onPointerDown)
    ball.addEventListener('pointermove', onPointerMove)
    ball.addEventListener('pointerup', onPointerUp)
    ball.addEventListener('pointercancel', onPointerUp)
    this.ballMain.addEventListener('click', (e) => {
      if (this.suppressClick) {
        return
      }
      if (e.detail > 0) {
        this.blurBallFocus()
      }
      this.controller.toggleTranslate()
    })
    this.ballSettings.addEventListener('click', (e) => {
      if (this.suppressClick) {
        return
      }
      if (e.detail > 0) {
        this.blurBallFocus()
      }
      if (this.controller.state.ball.downloading) {
        this.controller.openSettings('downloads')
      }
      else {
        this.controller.openSettings()
      }
    })
    this.ballScope.addEventListener('click', (e) => {
      if (this.suppressClick) {
        return
      }
      if (e.detail > 0) {
        this.blurBallFocus()
      }
      this.controller.toggleAreaMode()
    })
  }

  update(): void {
    const state = this.controller.state
    const config = state.config
    this.host.setAttribute('data-theme', config.theme)
    const pageLang = document.documentElement.lang || 'en'
    this.root.setAttribute('lang', pageLang)
    applyI18n(this.root)
    this.updateBall()
    this.updateSelection()
    this.updateSettings()
    this.updateEdit()
    this.updateConfirm()
    this.updateScopeDialog()
    this.updateToast()
    setLocale(state.uiLocale)
  }

  private getBallBaseTop(): number {
    const { height } = this.getViewportSize()
    const y = this.controller.state.config.position.y
    if (y.endsWith('%')) {
      const pct = Number.parseFloat(y)
      if (Number.isFinite(pct)) {
        return (pct / 100) * height
      }
    }
    if (y) {
      const px = Number.parseFloat(y)
      if (Number.isFinite(px)) {
        return px
      }
    }
    return height * 0.52
  }

  private updateBall(): void {
    const state = this.controller.state
    const ball = state.ball
    const wrap = this.ballWrap
    wrap.dataset.areaHidden = String(state.areaMode)
    const stateName = ball.downloading ? 'downloading' : ball.busy ? 'translating' : ball.disabled ? 'disabled' : ball.translated ? 'translated' : 'ready'
    wrap.dataset.state = stateName
    if (stateName === 'downloading') {
      wrap.style.setProperty('--download-progress', String(ball.downloadPercent))
    }
    else {
      wrap.style.removeProperty('--download-progress')
    }

    if (!this.dragState && !this.snapping) {
      wrap.dataset.side = state.config.side
      const viewport = this.getViewportSize()
      const baseTop = this.getBallBaseTop()
      const expanded = 109
      const canExpandUp = baseTop - (expanded - 40) >= 8
      const expandUp = baseTop + expanded > viewport.height - 8 && canExpandUp
      wrap.dataset.vdir = expandUp ? 'up' : 'down'
      if (expandUp) {
        wrap.style.top = 'auto'
        wrap.style.bottom = `${Math.max(0, viewport.height - (baseTop + 40))}px`
      }
      else {
        wrap.style.removeProperty('bottom')
        if (state.config.position.y) {
          wrap.style.top = state.config.position.y
        }
        else {
          wrap.style.removeProperty('top')
        }
      }
    }

    const label = stateName === 'downloading'
      ? t('ball_downloading')
      : stateName === 'disabled'
        ? t('ball_disabled')
        : stateName === 'translating'
          ? t('ball_translating')
          : stateName === 'translated'
            ? t('ball_restore')
            : t('ball_translate')
    this.ballMain.title = label
    this.ballMain.setAttribute('aria-label', label)
    this.ballMain.setAttribute('aria-busy', String(stateName === 'translating' || stateName === 'downloading'))
    this.ballMain.setAttribute('aria-disabled', String(stateName === 'disabled'))
    this.ballSettings.title = t('ball_settings')
    this.ballSettings.setAttribute('aria-label', t('ball_settings'))
    const areaDisabled = state.ball.translated && state.ball.translationSource === 'all'
    this.ballScope.disabled = areaDisabled
    this.ballScope.setAttribute('aria-pressed', String(state.areaMode))
    this.ballScope.dataset.active = String(state.areaMode)
    this.ballScope.title = areaDisabled ? t('area_mode_full_page') : t('scope_select')
    this.ballScope.setAttribute('aria-label', this.ballScope.title)

    const iconState = stateName === 'downloading' ? 'download' : stateName === 'translating' ? 'loader' : stateName === 'translated' ? 'check' : 'translate'
    if (iconState !== this.lastIconState) {
      this.lastIconState = iconState
      clear(this.ballIconSlot)
      const iconEl = icon(iconState)
      if (iconState === 'download') {
        iconEl.classList.add('ct-icon-download')
      }
      if (iconState === 'check') {
        iconEl.classList.add('ct-icon-check')
      }
      this.ballIconSlot.appendChild(iconEl)
    }
  }

  private updateSelection(): void {
    const state = this.controller.state
    const selection = state.selection
    const isButton = selection.phase === 'button'
    const isPopover = selection.phase === 'popover'
    setHidden(this.selBtn, !isButton)
    if (isButton) {
      this.selBtn.style.left = `${selection.posX}px`
      this.selBtn.style.top = `${selection.posY}px`
    }
    this.selBtn.title = t('selection_translate')
    this.selBtn.setAttribute('aria-label', t('selection_translate'))

    setHidden(this.popover, !isPopover)
    if (isPopover) {
      this.popover.style.left = `${selection.posX}px`
      this.popover.style.top = `${selection.posY}px`
    }
    this.popover.setAttribute('aria-label', t('selection_result'))
    this.popoverCopyBtn.title = t('selection_copy')
    this.popoverCopyBtn.setAttribute('aria-label', t('selection_copy'))
    this.popoverCloseBtn.title = t('close')
    this.popoverCloseBtn.setAttribute('aria-label', t('close'))
    this.popoverLang.textContent = selection.from && selection.to
      ? `${selection.from.toUpperCase()} → ${selection.to.toUpperCase()}`
      : ''

    const provider = state.config.provider === 'chrome'
      ? t('provider_chrome')
      : `${t('provider_openai')} · ${state.config.openai.model}`
    this.popoverProvider.textContent = provider
    this.popoverStatus.textContent = selection.cached || selection.loading ? t('cached') : t('translated')
    setHidden(this.popoverFoot, !!selection.error)

    const signature = `${selection.loading ? 1 : 0}|${selection.error}|${selection.translatedText}|${this.controller.resolvedLocale}`
    if (this.popover.dataset.signature !== signature) {
      this.popover.dataset.signature = signature
      clear(this.popoverBody)
      if (selection.loading) {
        appendChildren(this.popoverBody, [
          h('div', { class: 'ct-skeleton', style: 'width:92%;margin-bottom:8px;' }),
          h('div', { class: 'ct-skeleton', style: 'width:68%;' }),
        ])
      }
      else if (selection.error) {
        const retryBtn = h('button', { type: 'button', class: 'ct-btn ct-btn-ghost ct-btn-sm' }, t('retry'))
        retryBtn.addEventListener('click', () => this.controller.retrySelection())
        appendChildren(this.popoverBody, [
          h('div', { class: 'ct-notice-error' }, h('span', null, selection.error), retryBtn),
        ])
      }
      else {
        this.popoverBody.textContent = selection.translatedText
      }
    }
  }

  private updateSettings(): void {
    const state = this.controller.state
    const config = state.config
    const s = this.settings
    setHidden(s.backdrop, !state.settingsOpen)
    if (state.settingsOpen) {
      s.main.style.setProperty('--ct-head-height', `${s.head.offsetHeight}px`)
    }
    if (state.settingsOpen && !this.lastSettingsOpen) {
      s.main.scrollTop = 0
      s.head.classList.remove('is-scrolled')
      s.main.classList.remove('is-scrolled')
      s.closeBtn.focus()
    }
    this.lastSettingsOpen = state.settingsOpen
    if (this.lastActiveTab !== undefined && this.lastActiveTab !== state.activeTab) {
      s.main.scrollTop = 0
      s.head.classList.remove('is-scrolled')
      s.main.classList.remove('is-scrolled')
    }
    this.lastActiveTab = state.activeTab

    const titleKey = state.activeTab === 'translate' ? 'tab_translate' : state.activeTab === 'general' ? 'tab_general' : state.activeTab === 'downloads' ? 'tab_downloads' : state.activeTab === 'cache' ? 'tab_cache' : 'tab_logs'
    setText(s.title, t(titleKey))
    for (const [tab, button] of s.tabs) {
      const selected = tab === state.activeTab
      button.setAttribute('aria-selected', String(selected))
      button.tabIndex = selected ? 0 : -1
    }
    setHidden(s.translate.el, state.activeTab !== 'translate')
    setHidden(s.general.el, state.activeTab !== 'general')
    setHidden(s.downloads.el, state.activeTab !== 'downloads')
    setHidden(s.cache.el, state.activeTab !== 'cache')
    setHidden(s.logs.el, state.activeTab !== 'logs')

    // General panel
    const gen = s.general
    for (const button of gen.themeGroup.querySelectorAll<HTMLButtonElement>('[data-theme-val]')) {
      button.setAttribute('aria-checked', String(button.dataset.themeVal === config.theme))
    }
    if (gen.localeSelect.value !== config.uiLocale) {
      gen.localeSelect.value = config.uiLocale
    }

    // Translate panel
    const tr = s.translate
    const locale = this.controller.resolvedLocale
    for (const [subTab, button] of tr.translateSubtabs) {
      const selected = subTab === state.translateSubTab
      button.setAttribute('aria-selected', String(selected))
      button.tabIndex = selected ? 0 : -1
    }
    for (const [subTab, panel] of Object.entries(tr.translateSubPanels)) {
      setHidden(panel, subTab !== state.translateSubTab)
    }
    const fromOptions = [{ label: t('language_auto'), value: 'auto' }, ...LANGUAGES.map(l => ({ label: languageName(l.value, locale), value: l.value }))]
    const toOptions = LANGUAGES.map(l => ({ label: languageName(l.value, locale), value: l.value }))
    optionList(tr.srcSelect, fromOptions, config.language.from, value => languageName(value, locale))
    optionList(tr.dstSelect, toOptions, config.language.to, value => languageName(value, locale))

    for (const button of tr.modeGroup.querySelectorAll<HTMLButtonElement>('[data-val]')) {
      button.setAttribute('aria-checked', String(button.dataset.val === config.mode))
    }
    for (const button of tr.displayGroup.querySelectorAll<HTMLButtonElement>('[data-val]')) {
      button.setAttribute('aria-checked', String(button.dataset.val === config.displayMode))
    }
    for (const button of tr.bilingualStyleGroup.querySelectorAll<HTMLButtonElement>('[data-bstyle]')) {
      button.setAttribute('aria-checked', String(button.dataset.bstyle === config.bilingualStyle))
    }
    setHidden(tr.bilingualBlock, config.displayMode !== 'bilingual')
    tr.bilingualPreviewTranslation.dataset.previewStyle = config.bilingualStyle === 'custom' ? 'accent' : config.bilingualStyle
    if (config.bilingualStyle === 'custom') {
      tr.bilingualPreviewTranslation.style.cssText = config.bilingualCustomCss
    }
    else {
      tr.bilingualPreviewTranslation.removeAttribute('style')
    }
    setHidden(tr.bilingualCustomWrap, config.bilingualStyle !== 'custom')
    setInputValue(tr.bilingualCustomInput, config.bilingualCustomCss)
    tr.selectionSwitch.setAttribute('aria-checked', String(config.selectionTranslate))
    setInputValue(tr.batchInput, String(config.batchSize))

    const wcs = state.wcsRules
    const subscriptions = [...wcs.subscriptions].sort((a, b) => {
      return Number(!isBuiltinSubscriptionEntry(a)) - Number(!isBuiltinSubscriptionEntry(b))
    })
    const cards: Array<{
      value: string
      switchValue: string
      title: string
      desc: string
      updated: string
      error: string
      badge: string
      enabled: boolean
      builtin: boolean
    }> = [
      ...subscriptions.map((subscription) => {
        const builtin = isBuiltinSubscriptionEntry(subscription)
        const loaded = !!subscription.ruleList
        const title = subscription.name?.trim()
          || subscription.ruleList?.meta.title
          || (builtin ? t('scope_builtin_title') : subscriptionFallbackTitle(subscription.sourceUrl))
        const desc = subscription.ruleList?.meta.description
          ?? (builtin ? t('scope_builtin_desc') : (loaded ? '' : subscription.sourceUrl))
        const error = subscription.error ? formatWcsError(subscription.error) : ''
        const time = loaded
          ? relativeTimeText(subscription.updatedAt)
          : t('wcs_not_loaded')
        return {
          value: `sub:${subscription.sourceUrl}`,
          switchValue: subscription.sourceUrl,
          title,
          desc,
          updated: time,
          error,
          badge: builtin ? t('scope_badge_builtin') : '',
          enabled: subscription.enabled !== false,
          builtin,
        }
      }),
    ]
    const cardsSignature = [
      locale,
      ...cards.map(card => `${card.value}:${card.title}:${card.desc}:${card.updated}:${card.error}:${card.badge}:${card.enabled ? 1 : 0}:${card.builtin ? 1 : 0}`),
    ].join('|')
    if (tr.scopeCardsList.dataset.signature !== cardsSignature) {
      tr.scopeCardsList.dataset.signature = cardsSignature
      clear(tr.scopeCardsList)
      for (const card of cards) {
        const titleRow = h('div', { class: 'ct-scope-card-title-row' }, h('span', { class: 'ct-scope-card-title' }, card.title), card.badge ? h('span', { class: 'ct-scope-card-badge' }, card.badge) : null)
        const meta = h('div', { class: 'ct-scope-card-meta' }, h('span', null, card.updated), card.error ? h('span', { class: 'ct-scope-card-error' }, ` · ${card.error}`) : null)
        const main = h('div', { class: 'ct-scope-card-main' }, titleRow, card.desc ? h('div', { class: 'ct-scope-card-desc' }, card.desc) : null, meta)
        const switchBtn = h('button', {
          'type': 'button',
          'class': 'ct-switch',
          'role': 'switch',
          'aria-checked': String(card.enabled),
          'aria-label': t('wcs_enable'),
          'title': t('wcs_enable'),
          'data-scope-switch': card.switchValue,
        }, h('span', { class: 'ct-switch-thumb' }))
        const side = h('div', { class: 'ct-scope-card-side' }, switchBtn, h('span', { 'class': 'ct-scope-card-chevron', 'aria-hidden': 'true' }, icon('chevronRight')))
        const item = h('div', {
          'class': `ct-scope-card${card.builtin ? ' is-builtin' : ''}`,
          'role': 'button',
          'tabindex': '0',
          'data-scope-card': card.value,
        }, main, side)
        tr.scopeCardsList.appendChild(item)
      }
    }

    for (const button of tr.providerGroup.querySelectorAll<HTMLButtonElement>('[data-val]')) {
      button.setAttribute('aria-checked', String(button.dataset.val === config.provider))
    }
    setHidden(tr.providerCard, config.provider !== 'openai')
    tr.apiKeyInput.type = state.apiKeyVisible ? 'text' : 'password'
    setInputValue(tr.apiKeyInput, config.openai.apiKey)
    setInputValue(tr.baseUrlInput, config.openai.baseUrl)
    const models = state.models.list
    const hasModels = models.length > 0
    const customModelMode = state.models.custom === true
      || (config.openai.model !== '' && !models.includes(config.openai.model))
    if (hasModels) {
      const modelOptions = [
        { label: t('provider_select_model'), value: '' },
        ...models.map(model => ({ label: model, value: model })),
        { label: t('provider_custom_model'), value: '__custom__' },
      ]
      optionList(tr.modelSelect, modelOptions, customModelMode ? '__custom__' : config.openai.model)
      setHidden(tr.modelSelect, false)
      setHidden(tr.modelInput, !customModelMode)
      if (customModelMode) {
        setInputValue(tr.modelInput, config.openai.model)
      }
    }
    else {
      setHidden(tr.modelSelect, true)
      setHidden(tr.modelInput, false)
      setInputValue(tr.modelInput, config.openai.model)
    }
    tr.modelSelect.disabled = state.models.loading
    tr.fetchModelsBtn.disabled = state.models.loading
    tr.fetchModelsBtn.setAttribute('aria-busy', String(state.models.loading))
    setHidden(tr.modelError, !state.models.error)
    tr.modelError.textContent = state.models.error
    setInputValue(tr.temperatureInput, String(config.openai.temperature))
    setInputValue(tr.maxTokensInput, String(config.openai.maxTokens))
    setInputValue(tr.promptInput, config.openai.prompt)

    // Downloads panel
    if (state.activeTab === 'downloads') {
      this.updateDownloadsPanel()
    }

    // Cache panel
    if (state.activeTab === 'cache') {
      this.updateCachePanel()
    }

    // Logs panel
    if (state.activeTab === 'logs') {
      this.updateLogsPanel()
    }
  }

  private updateDownloadsPanel(): void {
    const state = this.controller.state
    const refs = this.settings.downloads
    const locale = this.controller.resolvedLocale
    const status = state.modelStatus
    const tasks = state.downloads
    const packs = requiredPackLanguages(status.from, status.to)
    let packLabelText = ''
    if (status.provider === 'openai') {
      packLabelText = t('downloads_pack_none')
    }
    else if (packs.length > 0) {
      packLabelText = formatPackList(packs, locale)
    }
    else if (state.config.language.from === 'auto' || status.from === 'auto') {
      packLabelText = t('downloads_pack_after_detection')
    }
    else {
      packLabelText = t('downloads_pack_none')
    }
    setText(refs.packLabel, packLabelText)
    setHidden(refs.packHint, !(status.provider === 'chrome' && packs.length > 1))

    const fromAuto = state.config.language.from === 'auto' && status.provider === 'chrome'
    const activeDetectorTask = tasks.find(task => task.type === 'detector' && task.status === 'downloading')
    const detectorNeeds = fromAuto && (status.detectorAvailability === 'downloadable' || status.detectorAvailability === 'downloading' || !!activeDetectorTask)
    const pairTaskId = status.from && status.from !== 'auto' && status.to
      ? translatorTaskId(status.from, status.to)
      : ''
    const activeTranslatorTask = tasks.find(task => task.type === 'translator'
      && task.status === 'downloading'
      && (task.id === pairTaskId || (status.from === 'auto' && task.to === status.to)))
    let progressTask: DownloadTask | undefined
    let statusText = ''
    let actionLabel = ''
    let showAction = false
    let showProgress = false
    let progressPercent = 0
    let progressTitle = ''

    if (status.loading && status.availability === 'unknown' && status.detectorAvailability === undefined && fromAuto) {
      statusText = t('downloads_status_checking')
    }
    else if (detectorNeeds) {
      progressTask = activeDetectorTask
      if (activeDetectorTask || status.detectorAvailability === 'downloading') {
        statusText = t('downloads_detector_downloading')
        showProgress = true
        progressPercent = progressTask?.percent ?? 0
        progressTitle = progressTask ? downloadTaskTitle(progressTask, locale) : t('downloads_detector_downloading')
      }
      else if (status.detectorAvailability === 'downloadable') {
        statusText = t('downloads_detector_missing')
        showAction = true
        actionLabel = t('action_download_detector')
      }
      else if (status.detectorAvailability === 'unavailable' || status.detectorAvailability === 'unsupported') {
        statusText = t('downloads_detector_unavailable')
      }
      else {
        statusText = t('downloads_detector_missing')
        showAction = true
        actionLabel = t('action_download_detector')
      }
    }
    else if (status.provider === 'openai') {
      statusText = t('downloads_openai_info')
    }
    else if (activeTranslatorTask) {
      statusText = t('downloads_status_downloading')
      progressTask = activeTranslatorTask
      showProgress = true
      progressPercent = activeTranslatorTask.percent
      progressTitle = downloadTaskTitle(activeTranslatorTask, locale)
    }
    else {
      switch (status.availability) {
        case 'available':
          statusText = t('downloads_status_available')
          break
        case 'downloadable':
          statusText = t('downloads_status_downloadable')
          showAction = true
          actionLabel = t('action_download')
          break
        case 'downloading': {
          statusText = t('downloads_status_downloading')
          progressTask = tasks.find(task => task.id === pairTaskId && task.status === 'downloading')
          showProgress = true
          progressPercent = progressTask?.percent ?? 0
          progressTitle = progressTask ? downloadTaskTitle(progressTask, locale) : t('downloads_status_downloading')
          break
        }
        case 'unavailable':
        case 'unsupported':
          statusText = t('downloads_status_unavailable')
          break
        default:
          statusText = status.loading ? t('downloads_status_checking') : t('downloads_status_downloadable')
          if (!status.loading && status.from && status.from !== 'auto') {
            showAction = true
            actionLabel = t('action_download')
          }
          break
      }
    }

    setText(refs.statusText, statusText)
    setHidden(refs.actionBtn, !showAction)
    if (showAction) {
      setText(refs.actionBtn, actionLabel)
      refs.actionBtn.disabled = status.loading
    }
    setHidden(refs.progressRow, !showProgress)
    if (showProgress) {
      const label = refs.progressRow.querySelector('.ct-download-item-title') as HTMLElement | null
      setText(label, progressTitle)
      refs.progressFill.style.width = `${progressPercent}%`
      setText(refs.percentText, `${progressPercent}%`)
    }

    setInputValue(refs.searchInput, state.packSearch)
    for (const button of refs.filterGroup.querySelectorAll<HTMLButtonElement>('[data-filter]')) {
      button.setAttribute('aria-checked', String(button.dataset.filter === state.packFilter))
    }
    const packState = state.packAvailability
    const sourceLanguage = status.from && status.from !== 'auto' ? status.from : ''
    const targetLanguage = status.to && status.to !== 'auto' ? status.to : ''
    const signature = [
      tasks.map(task => `${task.id}:${task.status}:${task.percent}`).join('|'),
      Object.entries(packState.byLang).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}:${value}`).join('|'),
      packState.detectorAvailability ?? '',
      packState.loading ? '1' : '0',
      packState.checked ? '1' : '0',
      state.packSearch,
      state.packFilter,
      locale,
      sourceLanguage,
      targetLanguage,
      status.provider,
    ].join('||')
    if (signature === this.lastDownloadsSignature) {
      return
    }
    this.lastDownloadsSignature = signature
    clear(refs.listBox)
    clear(refs.detectorBox)

    const query = state.packSearch.trim().toLowerCase()
    const requiredOrder = packs.filter(code => (LANGUAGE_PACK_CODES as readonly string[]).includes(code))
    const remaining = LANGUAGE_PACK_CODES
      .filter(code => !requiredOrder.includes(code))
      .slice()
      .sort((a, b) => (languageName(a, locale) || a).localeCompare(languageName(b, locale) || b, locale))
    const ordered = [...requiredOrder, ...remaining]
    let renderedCount = 0

    for (const code of ordered) {
      const name = languageName(code, locale) || code
      const packTitle = t('pack_name', { lang: name })
      if (query && !name.toLowerCase().includes(query) && !code.toLowerCase().includes(query) && !packTitle.toLowerCase().includes(query)) {
        continue
      }
      const activeTask = tasks.find(task => task.type === 'translator'
        && task.status === 'downloading'
        && requiredPackLanguages(task.from, task.to).includes(code))
      const latestTask = tasks.find(task => task.type === 'translator' && requiredPackLanguages(task.from, task.to).includes(code))
      const availability = packState.byLang[code]
      let rowStatus = ''
      let statusClass = ''
      let percent: number | undefined
      let rowAction: string | undefined
      let actionType: 'download' | 'retry' | undefined
      let onAction: (() => void) | undefined
      let ready = false

      if (activeTask) {
        rowStatus = t('pack_status_downloading', { percent: activeTask.percent })
        statusClass = 'is-downloading'
        percent = activeTask.percent
      }
      else if (availability === 'unavailable' || availability === 'unsupported') {
        rowStatus = t('pack_status_unsupported')
        statusClass = 'is-unsupported'
      }
      else if (availability === 'available' || latestTask?.status === 'done') {
        rowStatus = t('pack_status_ready')
        statusClass = 'is-ready'
        ready = true
      }
      else if (latestTask?.status === 'error') {
        rowStatus = `${t('downloads_task_error')}${latestTask.error ? `: ${latestTask.error}` : ''}`
        statusClass = 'is-error'
        rowAction = t('action_retry')
        actionType = 'retry'
        onAction = () => void this.controller.retryDownload(latestTask)
      }
      else if (!packState.checked && packState.loading) {
        rowStatus = t('pack_status_checking')
      }
      else if (availability === 'downloading') {
        rowStatus = t('pack_status_downloading', { percent: 0 })
        statusClass = 'is-downloading'
        percent = 0
      }
      else {
        rowStatus = t('pack_status_not_ready')
        rowAction = t('action_download_pack')
        actionType = 'download'
        onAction = () => void this.controller.downloadLanguagePack(code)
      }

      const badge = code === targetLanguage
        ? t('pack_badge_target')
        : code === sourceLanguage
          ? t('pack_badge_source')
          : undefined
      if (state.packFilter === 'downloaded' && !ready) {
        continue
      }
      if (state.packFilter === 'not_downloaded' && ready) {
        continue
      }
      renderedCount++
      refs.listBox.appendChild(buildPackRow({
        key: code,
        kind: 'language',
        title: packTitle,
        badge,
        status: rowStatus,
        statusClass,
        percent,
        actionLabel: rowAction,
        actionType,
        onAction,
      }))
    }

    if (renderedCount === 0) {
      appendChildren(refs.listBox, [
        h('div', { class: 'ct-empty' }, h('div', { class: 'ct-empty-icon' }, icon('search')), h('div', { class: 'ct-empty-title' }, t('downloads_pack_empty'))),
      ])
    }

    const detectorTitle = t('downloads_task_detector')
    const latestDetectorTask = tasks.find(task => task.type === 'detector')
    const detectorAvailability = packState.detectorAvailability
    let detectorStatus = ''
    let detectorClass = ''
    let detectorPercent: number | undefined
    let detectorAction: string | undefined
    let detectorActionType: 'download' | 'retry' | undefined
    let onDetectorAction: (() => void) | undefined
    if (activeDetectorTask) {
      detectorStatus = t('pack_status_downloading', { percent: activeDetectorTask.percent })
      detectorClass = 'is-downloading'
      detectorPercent = activeDetectorTask.percent
    }
    else if (detectorAvailability === 'unavailable' || detectorAvailability === 'unsupported') {
      detectorStatus = t('downloads_detector_unavailable')
      detectorClass = 'is-unsupported'
    }
    else if (detectorAvailability === 'available' || latestDetectorTask?.status === 'done') {
      detectorStatus = t('pack_status_ready')
      detectorClass = 'is-ready'
    }
    else if (latestDetectorTask?.status === 'error') {
      detectorStatus = `${t('downloads_task_error')}${latestDetectorTask.error ? `: ${latestDetectorTask.error}` : ''}`
      detectorClass = 'is-error'
      detectorAction = t('action_retry')
      detectorActionType = 'retry'
      onDetectorAction = () => void this.controller.retryDownload(latestDetectorTask)
    }
    else if (!packState.checked && packState.loading) {
      detectorStatus = t('pack_status_checking')
    }
    else if (detectorAvailability === 'downloading') {
      detectorStatus = t('pack_status_downloading', { percent: 0 })
      detectorClass = 'is-downloading'
      detectorPercent = 0
    }
    else {
      detectorStatus = t('pack_status_not_ready')
      detectorAction = t('action_download_detector')
      detectorActionType = 'download'
      onDetectorAction = () => void this.controller.downloadDetector()
    }
    refs.detectorBox.appendChild(buildPackRow({
      key: 'detector',
      kind: 'detector',
      title: detectorTitle,
      status: detectorStatus,
      statusClass: detectorClass,
      percent: detectorPercent,
      actionLabel: detectorAction,
      actionType: detectorActionType,
      onAction: onDetectorAction,
    }))
  }

  private updateCachePanel(): void {
    const state = this.controller.state
    const refs = this.settings.cache
    const cache = state.cache
    const info = cache?.info()
    const allItems = info?.items ?? []
    const total = allItems.length
    setText(refs.countPill, total === 1 ? t('cache_entry_one', { n: total }) : t('cache_entry_many', { n: total }))
    setInputValue(refs.searchInput, state.cacheSearch)
    if (refs.sortSelect.value !== state.cacheSort) {
      refs.sortSelect.value = state.cacheSort
    }

    const query = state.cacheSearch.trim().toLowerCase()
    const filtered = allItems.filter((item) => {
      const parsed = parseCacheKey(item.key)
      const src = parsed?.text ?? item.key
      return src.toLowerCase().includes(query) || item.value.toLowerCase().includes(query)
    })
    filtered.sort((a, b) => state.cacheSort === 'freq' ? b.freq - a.freq : b.timestamp - a.timestamp)

    const signature = `${state.cacheVersion}|${state.cacheSearch}|${state.cacheSort}|${this.controller.resolvedLocale}|${filtered.map(i => `${i.key}:${i.value}:${i.freq}:${i.timestamp}`).join('\n')}`
    if (signature === this.lastCacheSignature) {
      return
    }
    this.lastCacheSignature = signature
    clear(refs.listBox)

    if (filtered.length === 0) {
      const hasQuery = query.length > 0
      const clearBtn = hasQuery
        ? h('button', { type: 'button', class: 'ct-btn ct-btn-secondary ct-btn-sm ct-clear-search' }, t('clear_search'))
        : null
      appendChildren(refs.listBox, [
        h('div', { class: 'ct-empty' }, h('div', { class: 'ct-empty-icon' }, icon('database')), h('div', { class: 'ct-empty-title' }, t(hasQuery ? 'cache_search_empty_title' : 'cache_empty_title')), h('div', { class: 'ct-empty-sub' }, t(hasQuery ? 'cache_search_empty_sub' : 'cache_empty_sub')), clearBtn),
      ])
      return
    }

    for (const item of filtered) {
      const parsed = parseCacheKey(item.key)
      const dir = parsed ? `${parsed.from.toUpperCase()} → ${parsed.to.toUpperCase()}` : ''
      const row = h('div', { 'class': 'ct-cache-item', 'data-key': item.key }, h('div', { class: 'ct-cache-main' }, h('div', { class: 'ct-cache-top' }, h('span', { class: 'ct-cache-src' }, parsed?.text ?? item.key), h('span', { class: 'ct-lang-badge' }, dir), h('span', { class: 'ct-freq-badge' }, `${item.freq}×`)), h('div', { class: 'ct-cache-dst' }, item.value)), h('div', { class: 'ct-cache-actions' }, h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-ghost ct-btn-icon ct-edit-cache', 'title': t('cache_edit'), 'aria-label': t('cache_edit') }, icon('edit')), h('button', { 'type': 'button', 'class': 'ct-btn ct-btn-danger ct-btn-icon ct-del-cache', 'title': t('cache_delete'), 'aria-label': t('cache_delete') }, icon('trash'))))
      refs.listBox.appendChild(row)
    }
  }

  private updateLogsPanel(): void {
    const state = this.controller.state
    const refs = this.settings.logs
    for (const [level, button] of refs.filterButtons) {
      button.setAttribute('aria-checked', String(level === state.logFilter))
    }
    const allLogs = this.controller.getLogs()
    const items = state.logFilter === 'ALL'
      ? allLogs
      : allLogs.filter(l => l.level.toUpperCase() === state.logFilter)
    const count = items.length
    setText(refs.countPill, count === 1 ? t('log_one', { n: count }) : t('log_many', { n: count }))

    const signature = `${state.logVersion}|${state.logFilter}|${this.controller.resolvedLocale}|${allLogs.map(l => `${l.id}:${l.level}:${l.message}`).join('\n')}`
    if (signature === this.lastLogSignature) {
      return
    }
    this.lastLogSignature = signature
    clear(refs.listBox)

    if (items.length === 0) {
      const filtered = state.logFilter !== 'ALL'
      appendChildren(refs.listBox, [
        h('div', { class: 'ct-empty' }, h('div', { class: 'ct-empty-icon' }, icon('logs')), h('div', { class: 'ct-empty-title' }, t(filtered ? 'log_filter_empty_title' : 'log_empty_title')), h('div', { class: 'ct-empty-sub' }, t(filtered ? 'log_filter_empty_sub' : 'log_empty_sub'))),
      ])
      return
    }

    for (const entry of items) {
      const level = entry.level.toUpperCase()
      const cls = level === 'ERROR' ? 'ct-lvl-error' : level === 'WARN' ? 'ct-lvl-warn' : 'ct-lvl-info'
      refs.listBox.appendChild(
        h('div', { class: 'ct-log-item' }, h('span', { class: 'ct-log-time' }, entry.formattedTime), h('span', { class: `ct-log-level ${cls}` }, level), h('span', { class: 'ct-log-msg' }, entry.message)),
      )
    }
  }

  private updateEdit(): void {
    const state = this.controller.state
    const edit = state.edit
    const refs = this.edit
    setHidden(refs.backdrop, !edit.open)
    if (edit.open) {
      if (!this.lastEditOpen || this.lastEditKey !== edit.key) {
        refs.lang.textContent = `${edit.from.toUpperCase()} → ${edit.to.toUpperCase()}`
        refs.freq.textContent = t('edit_used_times', { n: edit.freq })
        refs.src.value = edit.text
        refs.dst.value = edit.value
        refs.dst.focus()
      }
      else {
        refs.freq.textContent = t('edit_used_times', { n: edit.freq })
      }
    }
    this.lastEditOpen = edit.open
    this.lastEditKey = edit.key
  }

  private updateConfirm(): void {
    const state = this.controller.state
    const confirm = state.confirm
    const refs = this.confirm
    setHidden(refs.backdrop, !confirm.open)
    if (confirm.open) {
      refs.title.textContent = confirm.title
      refs.message.textContent = confirm.message
      refs.cancelBtn.textContent = confirm.cancelText
      const hasExtra = !!confirm.extraText
      setHidden(refs.extraBtn, !hasExtra)
      if (hasExtra) {
        refs.extraBtn.textContent = confirm.extraText!
      }
      refs.okBtn.textContent = confirm.confirmText
      const tone = confirm.tone ?? 'danger'
      refs.icon.className = `ct-confirm-icon is-${tone}`
      const iconName = confirm.icon ?? (tone === 'warning' ? 'alertTriangle' : 'alert')
      if (refs.icon.dataset.icon !== iconName) {
        refs.icon.dataset.icon = iconName
        refs.icon.replaceChildren(icon(iconName))
      }
      refs.okBtn.style.background = confirm.danger ? 'var(--ct-error-text)' : ''
      refs.okBtn.style.color = confirm.danger ? '#ffffff' : ''
    }
  }

  private updateScopeDialog(): void {
    const state = this.controller.state
    const dialog = state.scopeDialog
    const refs = this.scopeDialog
    setHidden(refs.backdrop, !dialog.open)
    if (!dialog.open) {
      this.lastScopeDialogKey = ''
      return
    }
    const isAdd = !dialog.sourceUrl
    const subscription = dialog.sourceUrl
      ? state.wcsRules.subscriptions.find(item => item.sourceUrl === dialog.sourceUrl)
      : undefined
    const isBuiltin = !!subscription && isBuiltinSubscriptionEntry(subscription)
    const key = dialog.sourceUrl ?? 'new'
    if (this.lastScopeDialogKey !== key) {
      this.lastScopeDialogKey = key
      refs.subNameInput.value = subscription?.name
        ?? subscription?.ruleList?.meta.title
        ?? (subscription ? subscriptionFallbackTitle(subscription.sourceUrl) : '')
      refs.subUrlInput.value = subscription?.sourceUrl ?? ''
      refs.subIntervalInput.value = subscription?.updateInterval ? String(subscription.updateInterval) : ''
    }
    refs.title.textContent = t('wcs_dialog_title')
    setHidden(refs.subSection, false)
    setHidden(refs.subNameRow, false)
    refs.subUrlInput.readOnly = false
    refs.subUrlInput.classList.remove('is-readonly')
    setHidden(refs.subUpdatedCard, isAdd)
    setHidden(refs.refreshNowBtn, isAdd)
    refs.refreshNowBtn.disabled = state.wcsRules.loading
    setHidden(refs.deleteBtn, isAdd || isBuiltin)
    refs.deleteBtn.disabled = state.wcsRules.loading
    refs.saveBtn.disabled = state.wcsRules.loading
    refs.subUpdated.textContent = subscription?.ruleList
      ? relativeTimeText(subscription.updatedAt)
      : t('wcs_not_loaded')
    const error = state.wcsRules.error || subscription?.error || ''
    setHidden(refs.subError, !error)
    refs.subErrorText.textContent = formatWcsError(error)
  }

  private updateToast(): void {
    const toast = this.controller.state.toast
    this.toastLayer.dataset.visible = String(toast.visible)
    setText(this.toastText, toast.message)
  }
}

export interface MountedUI {
  host: HTMLElement
  controller: AppController
  view: AppView
  destroy: () => void
}

export function mountUI(options: { host?: HTMLElement, config?: Config, wcsRuleLists?: RuleList[] } = {}): MountedUI {
  let host = options.host
  if (!host) {
    host = document.createElement('chrome-translate-ui')
    document.documentElement.appendChild(host)
  }
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  clear(shadow)
  const style = document.createElement('style')
  style.textContent = styles
  shadow.appendChild(style)
  const root = h('div', { class: 'ct-app ct-root' })
  shadow.appendChild(root)

  const controller = new AppController({ config: options.config, host, wcsRuleLists: options.wcsRuleLists })
  const view = new AppView(host, root, controller)
  const unsubscribe = controller.subscribe(() => view.update())
  view.update()

  return {
    host,
    controller,
    view,
    destroy: () => {
      unsubscribe()
      view.destroy()
      controller.destroy()
      host!.remove()
    },
  }
}

// Ambient declaration for Vite's `?inline` CSS import (see vite-env.d.ts).
declare global {
  const __APP_VERSION__: string | undefined
}
