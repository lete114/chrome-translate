import { describe, expect, it } from 'vitest'
import { DEFAULT_BILINGUAL_CUSTOM_CSS, MAX_BILINGUAL_CUSTOM_CSS_LENGTH, normalizeConfig } from '../../src/ui/config'

describe('config defaults', () => {
  it('provides a default custom bilingual CSS declaration block', () => {
    expect(DEFAULT_BILINGUAL_CUSTOM_CSS).toBe('color: #5b6470;\nborder-left-color: #7c3aed;')
    const config = normalizeConfig({})
    expect(config.openai.baseUrl).toBe('')
    expect(config.openai.model).toBe('')
    expect(config.openai.apiKey).toBe('')
    expect(config.bilingualStyle).toBe('accent')
    expect(config.bilingualCustomCss).toBe(DEFAULT_BILINGUAL_CUSTOM_CSS)

    const fromSaved = normalizeConfig({ bilingualStyle: 'card', bilingualCustomCss: 'color: red;' })
    expect(fromSaved.bilingualStyle).toBe('card')
    expect(fromSaved.bilingualCustomCss).toBe('color: red;')

    const empty = normalizeConfig({ bilingualCustomCss: '' })
    expect(empty.bilingualCustomCss).toBe(DEFAULT_BILINGUAL_CUSTOM_CSS)
    const whitespace = normalizeConfig({ bilingualCustomCss: '   \n  ' })
    expect(whitespace.bilingualCustomCss).toBe(DEFAULT_BILINGUAL_CUSTOM_CSS)

    const invalidStyle = normalizeConfig({ bilingualStyle: 'invalid' as any })
    expect(invalidStyle.bilingualStyle).toBe('accent')

    const tooLong = normalizeConfig({ bilingualCustomCss: 'x'.repeat(MAX_BILINGUAL_CUSTOM_CSS_LENGTH + 100) })
    expect(tooLong.bilingualCustomCss).toHaveLength(MAX_BILINGUAL_CUSTOM_CSS_LENGTH)
  })
})
