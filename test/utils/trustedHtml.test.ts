import { describe, expect, it, vi } from 'vitest'
import { createTrustedHtmlConverter } from '../../src/utils/trustedHtml'

interface FakeTrustedTypes {
  createPolicy: ReturnType<typeof vi.fn>
}

describe('createTrustedHtmlConverter', () => {
  it('returns the HTML unchanged when Trusted Types is unavailable', () => {
    const convert = createTrustedHtmlConverter(null)
    expect(convert('<b>ok</b>')).toBe('<b>ok</b>')
  })

  it('uses a Trusted Types policy when available', () => {
    const createHTML = vi.fn((html: string) => `trusted:${html}`)
    const tt: FakeTrustedTypes = {
      createPolicy: vi.fn(() => ({ createHTML })),
    }

    const convert = createTrustedHtmlConverter(tt)
    expect(convert('<svg></svg>')).toBe('trusted:<svg></svg>')
    expect(tt.createPolicy).toHaveBeenCalledWith('chrome-translate', expect.objectContaining({
      createHTML: expect.any(Function),
    }))
    expect(createHTML).toHaveBeenCalledWith('<svg></svg>')
  })

  it('falls back to a unique policy name when the default policy name already exists', () => {
    const createHTML = vi.fn((html: string) => `trusted:${html}`)
    const createPolicy = vi.fn()
      .mockImplementationOnce(() => {
        throw new TypeError('Policy with name "chrome-translate" already exists.')
      })
      .mockImplementationOnce(() => ({ createHTML }))

    const convert = createTrustedHtmlConverter({ createPolicy })
    expect(convert('<p>ok</p>')).toBe('trusted:<p>ok</p>')
    expect(createPolicy).toHaveBeenCalledTimes(2)
    expect(String(createPolicy.mock.calls[1]?.[0])).toContain('chrome-translate-')
  })

  it('returns the HTML unchanged when policy creation is blocked', () => {
    const createPolicy = vi.fn(() => {
      throw new TypeError('Policy creation blocked')
    })
    const convert = createTrustedHtmlConverter({ createPolicy })
    expect(convert('<p>ok</p>')).toBe('<p>ok</p>')
  })
})
