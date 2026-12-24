import { afterEach, describe, expect, it } from 'vitest'
import { resetGM, setGmRequestHandler } from '../mocks/gm'
import { mountFixture, PROTO_CONFIG } from './fixture'

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

describe('provider settings UI', () => {
  let mounted: Awaited<ReturnType<typeof mountFixture>> | undefined

  afterEach(() => {
    mounted?.destroy()
    mounted = undefined
    setGmRequestHandler(undefined)
    resetGM()
    document.body.innerHTML = ''
  })

  async function setup(overrides: Partial<Parameters<typeof mountFixture>[0]> = {}) {
    mounted = await mountFixture({
      provider: 'openai',
      openai: { ...PROTO_CONFIG.openai!, baseUrl: '', model: '' },
      ...overrides,
    })
    const { controller, host } = mounted
    const root = host.shadowRoot!
    const q = <T extends Element = HTMLElement>(selector: string): T => {
      const el = root.querySelector(selector)
      if (!el) {
        throw new Error(`Missing element: ${selector}`)
      }
      return el as T
    }
    controller.openSettings('translate')
    controller.setTranslateSubTab('provider')
    await wait(20)
    return { controller, q }
  }

  it('shows a select with models and a custom model option', async () => {
    const { controller, q } = await setup()
    expect(q('.ct-panel-translate [data-val="openai"]').textContent).toBe('OpenAI Responses API')
    const select = q<HTMLSelectElement>('#ct-model')
    const customInput = q<HTMLInputElement>('#ct-model-custom')
    expect(select.closest('.ct-model-row')?.contains(customInput)).toBe(true)
    expect(select.classList.contains('hidden')).toBe(false)
    expect(customInput.classList.contains('hidden')).toBe(true)
    expect(q<HTMLInputElement>('#ct-base-url').placeholder).toBe('https://your-endpoint/v1')

    const values = Array.from(select.options).map(option => option.value)
    expect(values).toEqual(['', 'gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', '__custom__'])
    expect(select.options[0]?.textContent).toBe('Select a model')
    expect(select.options[select.options.length - 1]?.textContent).toBe('Custom model…')

    select.value = 'gpt-4o'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    expect(controller.state.config.openai.model).toBe('gpt-4o')
    expect(controller.state.models.custom).toBe(false)

    select.value = '__custom__'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    expect(controller.state.models.custom).toBe(true)
    expect(controller.state.config.openai.model).toBe('')
    expect(customInput.classList.contains('hidden')).toBe(false)

    customInput.value = 'my-model'
    customInput.dispatchEvent(new Event('input', { bubbles: true }))
    expect(controller.state.config.openai.model).toBe('my-model')
  })

  it('shows a text input when no models are loaded, then a select after fetching', async () => {
    mounted = await mountFixture({
      provider: 'openai',
      openai: { ...PROTO_CONFIG.openai!, baseUrl: '', model: '', apiKey: '' },
    })
    const { controller, host } = mounted
    const root = host.shadowRoot!
    controller.state.models.list = []
    controller.notify()
    const q = <T extends Element = HTMLElement>(selector: string): T => {
      const el = root.querySelector(selector)
      if (!el) {
        throw new Error(`Missing element: ${selector}`)
      }
      return el as T
    }
    controller.openSettings('translate')
    controller.setTranslateSubTab('provider')
    await wait(20)
    expect(controller.state.models.loading).toBe(false)

    const select = q<HTMLSelectElement>('#ct-model')
    const customInput = q<HTMLInputElement>('#ct-model-custom')
    expect(select.classList.contains('hidden')).toBe(true)
    expect(customInput.classList.contains('hidden')).toBe(false)

    const fetchBtn = q<HTMLButtonElement>('.ct-provider-fetch')
    fetchBtn.click()
    await wait(20)
    expect(controller.state.models.error).toBeTruthy()
    expect(q('.ct-provider-model-error').classList.contains('hidden')).toBe(false)

    controller.setOpenAIField('baseUrl', 'https://endpoint.example/v1')
    let requestedUrl = ''
    setGmRequestHandler((options) => {
      requestedUrl = options.url
      options.onload({
        status: 200,
        responseText: JSON.stringify({ data: [{ id: 'model-x' }, { id: 'model-y' }] }),
      })
    })
    fetchBtn.click()
    await wait(30)

    expect(requestedUrl).toBe('https://endpoint.example/v1/models')
    expect(controller.state.models.list).toEqual(['model-x', 'model-y'])
    expect(controller.state.models.error).toBe('')
    expect(q('.ct-provider-model-error').classList.contains('hidden')).toBe(true)
    expect(select.classList.contains('hidden')).toBe(false)
    expect(customInput.classList.contains('hidden')).toBe(true)
    expect(Array.from(select.options).map(option => option.value)).toEqual(['', 'model-x', 'model-y', '__custom__'])

    select.value = 'model-y'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    expect(controller.state.config.openai.model).toBe('model-y')
  })

  it('ignores a stale models response when the base URL changes while loading', async () => {
    const { controller, q } = await setup()
    controller.state.models.list = []
    controller.notify()
    controller.setOpenAIField('baseUrl', 'https://old.example/v1')
    let respond: (() => void) | undefined
    setGmRequestHandler((options) => {
      respond = () => options.onload({
        status: 200,
        responseText: JSON.stringify({ data: [{ id: 'old-model' }] }),
      })
    })

    const fetchBtn = q<HTMLButtonElement>('.ct-provider-fetch')
    fetchBtn.click()
    await wait(10)
    expect(controller.state.models.loading).toBe(true)

    controller.setOpenAIField('baseUrl', 'https://new.example/v1')
    respond?.()
    await wait(20)

    expect(controller.state.models.loading).toBe(false)
    expect(controller.state.models.list).toEqual([])
  })

  it('treats a saved model outside the fetched list as custom', async () => {
    const { controller, q } = await setup({
      openai: { ...PROTO_CONFIG.openai!, baseUrl: 'https://endpoint.example/v1', model: 'saved-custom-model' },
    })
    const select = q<HTMLSelectElement>('#ct-model')
    const customInput = q<HTMLInputElement>('#ct-model-custom')
    expect(select.value).toBe('__custom__')
    expect(customInput.classList.contains('hidden')).toBe(false)
    expect(customInput.value).toBe('saved-custom-model')
    expect(controller.state.config.openai.model).toBe('saved-custom-model')
  })

  it('blocks translation before sending requests when Responses API config is incomplete', async () => {
    const { controller } = await setup()
    controller.toggleTranslate()
    await wait(20)
    expect(controller.state.toast.visible).toBe(true)
    expect(controller.state.toast.message).toBeTruthy()
    expect(controller.state.ball.translated).toBe(false)
  })
})
