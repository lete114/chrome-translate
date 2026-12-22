import { afterEach, describe, expect, it } from 'vitest'
import { OpenAITranslator } from '../../../src/core/provider/openai'
import { resetGM, setGmRequestHandler } from '../../mocks/gm'

function createTranslator(overrides: Partial<{ apiKey: string, baseUrl: string, model: string, prompt: string, temperature: number, maxTokens: number }> = {}) {
  const translator = new OpenAITranslator()
  translator.updateConfig({
    apiKey: '',
    baseUrl: 'https://endpoint.example/v1',
    model: 'model-a',
    prompt: 'Translate {from} to {to}',
    temperature: 0.3,
    maxTokens: 512,
    ...overrides,
  })
  return translator
}

function respond(options: any, status: number, body: unknown): void {
  options.onload({ status, responseText: JSON.stringify(body) })
}

describe('openAI Responses API provider', () => {
  afterEach(() => {
    setGmRequestHandler(undefined)
    resetGM()
  })

  it('sends a Responses API request and parses output_text', async () => {
    let captured: any
    setGmRequestHandler((options) => {
      captured = options
      respond(options, 200, { output_text: '译文' })
    })
    const translator = createTranslator({ apiKey: 'sk-test' })
    const result = await translator.translate({ text: 'Hello', from: 'en', to: 'zh-CN' })

    expect(result).toBe('译文')
    expect(captured.method).toBe('POST')
    expect(captured.url).toBe('https://endpoint.example/v1/responses')
    expect(captured.headers.Authorization).toBe('Bearer sk-test')
    const body = JSON.parse(captured.data)
    expect(body).toEqual({
      model: 'model-a',
      instructions: 'Translate en to zh-CN',
      input: 'Hello',
      temperature: 0.3,
      max_output_tokens: 512,
    })
  })

  it('parses output[].content[] output_text responses and omits empty optional fields', async () => {
    let captured: any
    setGmRequestHandler((options) => {
      captured = options
      respond(options, 200, {
        output: [
          { type: 'message', content: [{ type: 'output_text', text: 'From output array' }] },
        ],
      })
    })
    const translator = createTranslator({ maxTokens: 0 })
    const result = await translator.translate({ text: 'Hi', from: 'en', to: 'zh-CN' })

    expect(result).toBe('From output array')
    const body = JSON.parse(captured.data)
    expect('max_output_tokens' in body).toBe(false)
    expect(captured.headers.Authorization).toBeUndefined()
  })

  it('requires base URL and model before translating', async () => {
    await expect(createTranslator({ baseUrl: '' }).translate({ text: 'Hi', from: 'en', to: 'zh-CN' }))
      .rejects
      .toThrow('Base URL is required')
    await expect(createTranslator({ model: '' }).translate({ text: 'Hi', from: 'en', to: 'zh-CN' }))
      .rejects
      .toThrow('Model is required')
  })

  it('reports Responses API errors and empty/invalid responses', async () => {
    setGmRequestHandler(options => respond(options, 400, { error: 'bad' }))
    await expect(createTranslator().translate({ text: 'Hi', from: 'en', to: 'zh-CN' }))
      .rejects
      .toThrow('Responses API error 400')

    setGmRequestHandler(options => respond(options, 200, { output: [] }))
    await expect(createTranslator().translate({ text: 'Hi', from: 'en', to: 'zh-CN' }))
      .rejects
      .toThrow('Responses API returned empty response')

    setGmRequestHandler(options => options.onload({ status: 200, responseText: '{' }))
    await expect(createTranslator().translate({ text: 'Hi', from: 'en', to: 'zh-CN' }))
      .rejects
      .toThrow('Responses API returned invalid JSON')
  })

  it('fetches models from the /models endpoint and validates base URL', async () => {
    let captured: any
    setGmRequestHandler((options) => {
      captured = options
      respond(options, 200, { data: [{ id: 'model-b' }, { id: 'model-a' }] })
    })
    const translator = createTranslator({ apiKey: 'sk-test' })
    expect(await translator.fetchModels()).toEqual(['model-a', 'model-b'])
    expect(captured.url).toBe('https://endpoint.example/v1/models')
    expect(captured.headers.Authorization).toBe('Bearer sk-test')

    await expect(createTranslator({ baseUrl: '' }).fetchModels()).rejects.toThrow('Base URL is required')
  })
})
