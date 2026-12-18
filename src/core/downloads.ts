export type DownloadTaskType = 'translator' | 'detector'
export type DownloadStatus = 'downloading' | 'done' | 'error'

export interface DownloadTask {
  id: string
  type: DownloadTaskType
  from?: string
  to?: string
  percent: number
  status: DownloadStatus
  error?: string
  updatedAt: number
}

export interface DownloadTaskMeta {
  type: DownloadTaskType
  from?: string
  to?: string
}

export interface DownloadController {
  update: (percent: number) => void
  complete: () => void
  fail: (error: string) => void
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.max(0, Math.min(100, Math.round(value)))
}

export class DownloadManager {
  private tasks = new Map<string, DownloadTask>()
  private listeners = new Set<() => void>()

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }

  getTasks(): DownloadTask[] {
    return Array.from(this.tasks.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(task => ({ ...task }))
  }

  getTask(id: string): DownloadTask | undefined {
    const task = this.tasks.get(id)
    return task ? { ...task } : undefined
  }

  start(id: string, meta: DownloadTaskMeta): DownloadController {
    const task: DownloadTask = {
      id,
      type: meta.type,
      from: meta.from,
      to: meta.to,
      percent: 0,
      status: 'downloading',
      updatedAt: Date.now(),
    }
    this.tasks.set(id, task)
    this.emit()

    return {
      update: (percent: number) => {
        const current = this.tasks.get(id)
        if (!current || current.status !== 'downloading') {
          return
        }
        current.percent = clampPercent(percent)
        current.updatedAt = Date.now()
        this.emit()
      },
      complete: () => {
        const current = this.tasks.get(id)
        if (!current || current.status !== 'downloading') {
          return
        }
        current.percent = 100
        current.status = 'done'
        current.error = undefined
        current.updatedAt = Date.now()
        this.emit()
      },
      fail: (error: string) => {
        const current = this.tasks.get(id)
        if (!current || current.status !== 'downloading') {
          return
        }
        current.status = 'error'
        current.error = error
        current.updatedAt = Date.now()
        this.emit()
      },
    }
  }

  remove(id: string): void {
    if (this.tasks.delete(id)) {
      this.emit()
    }
  }

  clear(): void {
    if (this.tasks.size === 0) {
      return
    }
    this.tasks.clear()
    this.emit()
  }
}

export const downloadManager = new DownloadManager()

/**
 * Chrome stores on-device translation models as language packs keyed by an
 * unordered language pair (for example `en_zh` serves both en⇄zh directions).
 * Normalize the pair so reverse directions share one task entry.
 */
export function canonicalLanguagePair(from: string, to: string): [string, string] {
  return from <= to ? [from, to] : [to, from]
}

export function translatorTaskId(from: string, to: string): string {
  const [source, target] = canonicalLanguagePair(from, to)
  return `translator:${source}:${target}`
}

/**
 * Chrome's translation language packs are English-centric: every non-English
 * language has one pack shared with English in both directions, and a pair of
 * non-English languages needs both of their packs.
 */
export function requiredPackLanguages(from: string | undefined, to: string | undefined): string[] {
  const languages: string[] = []
  for (const language of [from, to]) {
    if (!language || language === 'auto') {
      continue
    }
    const base = language.toLowerCase().split('-')[0]
    if (base === 'en' || languages.includes(language)) {
      continue
    }
    languages.push(language)
  }
  return languages
}

export const DETECTOR_TASK_ID = 'detector:auto'
