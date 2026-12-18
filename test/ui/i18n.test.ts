import { afterEach, describe, expect, it } from 'vitest'
import { applyI18n, getLocale, resolveLocale, setLocale, t } from '../../src/ui/i18n'

describe('ui i18n', () => {
  afterEach(() => {
    setLocale('auto')
    document.body.innerHTML = ''
  })

  it('resolves auto locale from navigator.language', () => {
    expect(resolveLocale('en')).toBe('en')
    expect(resolveLocale('zh')).toBe('zh')
    expect(resolveLocale('auto')).toBe('en')

    const original = navigator.language
    Object.defineProperty(navigator, 'language', { value: 'zh-CN', configurable: true })
    expect(resolveLocale('auto')).toBe('zh')
    Object.defineProperty(navigator, 'language', { value: 'ja-JP', configurable: true })
    expect(resolveLocale('auto')).toBe('en')
    Object.defineProperty(navigator, 'language', { value: original, configurable: true })
  })

  it('translates keys with params and applies i18n attributes', () => {
    setLocale('en')
    expect(getLocale()).toBe('en')
    expect(t('tab_translate')).toBe('Translate')
    expect(t('edit_used_times', { n: 3 })).toBe('Used 3 times')

    setLocale('zh')
    expect(t('tab_translate')).toBe('翻译设置')
    expect(t('tab_downloads')).toBe('下载管理')
    expect(t('edit_used_times', { n: 3 })).toBe('已使用 3 次')
    expect(t('missing_key')).toBe('missing_key')

    setLocale('en')
    document.body.innerHTML = '<span data-i18n="tab_cache"></span><input data-i18n-placeholder="search_placeholder"><button data-i18n-title="close_settings" aria-label="x"></button><button data-i18n-aria-label="selection_copy"></button>'
    applyI18n(document.body)
    expect(document.querySelector('[data-i18n]')?.textContent).toBe('Cache')
    expect(document.querySelector('input')?.placeholder).toBe('Search source or translation...')
    const titleBtn = document.querySelector('button[data-i18n-title]')!
    expect(titleBtn.getAttribute('title')).toBe('Close Settings')
    expect(titleBtn.getAttribute('aria-label')).toBe('Close Settings')
    expect(document.querySelector('[data-i18n-aria-label]')?.getAttribute('aria-label')).toBe('Copy translation')
  })
})
