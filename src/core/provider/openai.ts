import type { ITranslateOptions, ITranslationProvider } from '../translator'
import { GM_xmlhttpRequest } from '$'
import { logger } from '../../utils/logger'

export interface IOpenAIConfig {
  apiKey: string
  baseUrl: string
  model: string
  prompt: string
  temperature: number
  maxTokens: number
}

interface ResponsesPayload {
  output_text?: unknown
  output?: unknown
}

function extractOutputText(data: ResponsesPayload): string | null {
  if (typeof data.output_text === 'string') {
    return data.output_text
  }
  if (!Array.isArray(data.output)) {
    return null
  }
  for (const item of data.output) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const content = (item as { content?: unknown }).content
    if (!Array.isArray(content)) {
      continue
    }
    for (const part of content) {
      if (!part || typeof part !== 'object') {
        continue
      }
      const typed = part as { type?: unknown, text?: unknown }
      if (typed.type === 'output_text' && typeof typed.text === 'string') {
        return typed.text
      }
    }
  }
  return null
}

export class OpenAITranslator implements ITranslationProvider {
  private config!: IOpenAIConfig

  updateConfig(config: Partial<IOpenAIConfig>): void {
    Object.assign(this.config ??= {} as IOpenAIConfig, config)
  }

  get ready(): boolean {
    return (this.config?.apiKey?.length ?? 0) > 0
  }

  private getBaseUrl(): string {
    const baseUrl = this.config?.baseUrl?.trim() ?? ''
    if (!baseUrl) {
      throw new Error('Base URL is required')
    }
    return baseUrl.replace(/\/+$/, '')
  }

  private getModel(): string {
    const model = this.config?.model?.trim() ?? ''
    if (!model) {
      throw new Error('Model is required')
    }
    return model
  }

  private authHeaders(): Record<string, string> {
    const apiKey = this.config?.apiKey?.trim() ?? ''
    return apiKey ? { Authorization: `Bearer ${apiKey}` } : {}
  }

  async translate(options: ITranslateOptions & { text: string }): Promise<string> {
    const { text, from, to } = options
    const model = this.getModel()
    logger.info(`Responses API translate (${model}): ${text.slice(0, 40)}...`)
    try {
      return await this.sendRequest(model, text, from, to)
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error(`Responses API translate error: ${msg}`)
      throw err
    }
  }

  private sendRequest(model: string, text: string, from: string, to: string): Promise<string> {
    const baseUrl = this.getBaseUrl()
    return new Promise<string>((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST',
        url: `${baseUrl}/responses`,
        headers: {
          'Content-Type': 'application/json',
          ...this.authHeaders(),
        },
        data: JSON.stringify({
          model,
          instructions: this.config.prompt.replaceAll('{from}', from).replaceAll('{to}', to),
          input: text,
          temperature: this.config.temperature ?? 0.3,
          ...((this.config.maxTokens ?? 0) > 0 ? { max_output_tokens: this.config.maxTokens } : {}),
        }),
        onload: (resp) => {
          if (resp.status < 200 || resp.status >= 300) {
            reject(new Error(`Responses API error ${resp.status}: ${resp.responseText}`))
            return
          }
          try {
            const data = JSON.parse(resp.responseText) as ResponsesPayload
            const content = extractOutputText(data)
            if (content === null) {
              reject(new Error('Responses API returned empty response'))
              return
            }
            resolve(content.trim())
          }
          catch {
            reject(new Error('Responses API returned invalid JSON'))
          }
        },
        onerror: () => {
          reject(new Error('Responses API network error'))
        },
      })
    })
  }

  async fetchModels(): Promise<string[]> {
    const baseUrl = this.getBaseUrl()
    const url = `${baseUrl}/models`
    logger.info('Fetching models...')

    return new Promise<string[]>((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers: {
          ...this.authHeaders(),
        },
        onload: (resp) => {
          if (resp.status < 200 || resp.status >= 300) {
            const msg = `Failed to fetch models (${resp.status})`
            logger.error(msg)
            reject(new Error(msg))
            return
          }
          try {
            const data = JSON.parse(resp.responseText)
            const models: string[] = (data.data ?? []).map((m: { id: string }) => m.id).sort()
            logger.info(`Fetched ${models.length} models`)
            resolve(models)
          }
          catch {
            const msg = 'Failed to parse models response'
            logger.error(msg)
            reject(new Error(msg))
          }
        },
        onerror: () => {
          const msg = 'Network error fetching models'
          logger.error(msg)
          reject(new Error(msg))
        },
      })
    })
  }
}
