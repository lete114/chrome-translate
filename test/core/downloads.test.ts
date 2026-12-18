import { describe, expect, it, vi } from 'vitest'
import { canonicalLanguagePair, DETECTOR_TASK_ID, DownloadManager, requiredPackLanguages, translatorTaskId } from '../../src/core/downloads'

describe('downloadManager', () => {
  it('canonicalizes language pairs so both directions share one model task', () => {
    expect(canonicalLanguagePair('zh-CN', 'en')).toEqual(['en', 'zh-CN'])
    expect(canonicalLanguagePair('en', 'zh-CN')).toEqual(['en', 'zh-CN'])
    expect(canonicalLanguagePair('ja', 'zh-CN')).toEqual(['ja', 'zh-CN'])
    expect(translatorTaskId('zh-CN', 'en')).toBe(translatorTaskId('en', 'zh-CN'))
    expect(translatorTaskId('zh-TW', 'ja')).toBe('translator:ja:zh-TW')
    expect(translatorTaskId('ja', 'zh-TW')).toBe('translator:ja:zh-TW')
  })

  it('derives required language packs from non-English languages only', () => {
    expect(requiredPackLanguages('en', 'zh-CN')).toEqual(['zh-CN'])
    expect(requiredPackLanguages('zh-CN', 'en')).toEqual(['zh-CN'])
    expect(requiredPackLanguages('zh-CN', 'ja')).toEqual(['zh-CN', 'ja'])
    expect(requiredPackLanguages('auto', 'ja')).toEqual(['ja'])
    expect(requiredPackLanguages('en', 'en')).toEqual([])
    expect(requiredPackLanguages('auto', 'en')).toEqual([])
    expect(requiredPackLanguages('zh-TW', 'zh-CN')).toEqual(['zh-TW', 'zh-CN'])
    expect(requiredPackLanguages('', undefined)).toEqual([])
  })

  it('tracks progress, completes, fails and dedupes by task id', async () => {
    const manager = new DownloadManager()
    const listener = vi.fn()
    const unsubscribe = manager.subscribe(listener)

    const id = translatorTaskId('en', 'zh-CN')
    const task = manager.start(id, { type: 'translator', from: 'en', to: 'zh-CN' })
    expect(manager.getTask(id)).toMatchObject({
      id,
      type: 'translator',
      from: 'en',
      to: 'zh-CN',
      percent: 0,
      status: 'downloading',
    })

    task.update(42.6)
    expect(manager.getTask(id)?.percent).toBe(43)
    task.update(-10)
    expect(manager.getTask(id)?.percent).toBe(0)
    task.update(Number.NaN)
    expect(manager.getTask(id)?.percent).toBe(0)
    task.update(150)
    expect(manager.getTask(id)?.percent).toBe(100)

    // Starting the same key updates the existing task instead of adding a duplicate.
    manager.start(id, { type: 'translator', from: 'en', to: 'zh-CN' })
    expect(manager.getTasks()).toHaveLength(1)

    const current = manager.getTask(id)!
    manager.start(id, { type: 'translator', from: 'en', to: 'zh-CN' })
    expect(manager.getTasks()).toHaveLength(1)
    expect(manager.getTask(id)?.status).toBe('downloading')

    const controller = manager.start(DETECTOR_TASK_ID, { type: 'detector' })
    expect(manager.getTasks()).toHaveLength(2)
    controller.update(55)
    expect(manager.getTask(DETECTOR_TASK_ID)?.percent).toBe(55)
    controller.complete()
    expect(manager.getTask(DETECTOR_TASK_ID)).toMatchObject({ status: 'done', percent: 100 })
    expect(manager.getTask(DETECTOR_TASK_ID)?.error).toBeUndefined()

    const failing = manager.start(translatorTaskId('fr', 'en'), { type: 'translator', from: 'fr', to: 'en' })
    failing.fail('network down')
    expect(manager.getTask(translatorTaskId('fr', 'en'))).toMatchObject({
      status: 'error',
      error: 'network down',
    })

    // Updates after terminal state are ignored.
    failing.update(80)
    failing.complete()
    expect(manager.getTask(translatorTaskId('fr', 'en'))).toMatchObject({
      status: 'error',
      error: 'network down',
    })
    expect(current.status).toBe('downloading')

    expect(listener).toHaveBeenCalled()
    const calls = listener.mock.calls.length
    unsubscribe()
    manager.remove(translatorTaskId('fr', 'en'))
    expect(listener).toHaveBeenCalledTimes(calls)
    expect(manager.getTasks()).toHaveLength(2)

    manager.clear()
    expect(manager.getTasks()).toHaveLength(0)
  })

  it('sorts tasks by most recent update', async () => {
    const manager = new DownloadManager()
    const first = manager.start(translatorTaskId('en', 'zh-CN'), { type: 'translator', from: 'en', to: 'zh-CN' })
    await new Promise(resolve => setTimeout(resolve, 4))
    manager.start(DETECTOR_TASK_ID, { type: 'detector' })
    expect(manager.getTasks()[0].id).toBe(DETECTOR_TASK_ID)

    await new Promise(resolve => setTimeout(resolve, 4))
    first.update(10)
    expect(manager.getTasks()[0].id).toBe(translatorTaskId('en', 'zh-CN'))
  })
})
