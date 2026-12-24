import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cdp } from 'vitest/browser'
import { AreaPicker } from '../../src/ui/areaPicker'

interface CDPSession {
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
}

async function mouseMove(x: number, y: number): Promise<void> {
  await (cdp() as unknown as CDPSession).send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
}

async function clickAt(x: number, y: number): Promise<void> {
  const session = cdp() as unknown as CDPSession
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function pointOf(el: Element): { x: number, y: number } {
  const rect = el.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

describe('area picker', () => {
  let fixture: HTMLElement
  let picker: AreaPicker | undefined

  beforeEach(() => {
    document.body.innerHTML = ''
    fixture = document.createElement('div')
    fixture.style.cssText = 'position:absolute;left:40px;top:160px;width:420px;font-size:16px;'
    fixture.innerHTML = `
      <article id="article"><p id="para">Paragraph text</p></article>
      <aside id="side">Side content</aside>
      <iframe id="frame" style="width:160px;height:80px;border:0;"></iframe>
    `
    document.body.appendChild(fixture)
    const frame = fixture.querySelector('#frame') as HTMLIFrameElement
    frame.contentDocument!.body.style.margin = '0'
    frame.contentDocument!.body.innerHTML = '<button id="inner" style="display:block;width:120px;height:50px;">Inner</button>'
  })

  afterEach(() => {
    picker?.stop()
    picker = undefined
    fixture.remove()
    document.body.innerHTML = ''
  })

  function startPicker(options?: Partial<ConstructorParameters<typeof AreaPicker>[0]>) {
    const onPick = vi.fn()
    const onExit = vi.fn()
    const onPrev = vi.fn()
    const onNext = vi.fn()
    const onClearArea = vi.fn()
    picker = new AreaPicker({
      isTranslated: () => false,
      canPrev: () => false,
      canNext: () => false,
      canClearArea: () => false,
      onPick,
      onPrev,
      onNext,
      onClearArea,
      onExit,
      ...options,
    })
    picker.start()
    const shadow = document.querySelector('chrome-translate-area-picker')!.shadowRoot!
    return { onPick, onExit, onPrev, onNext, onClearArea, shadow }
  }

  it('highlights hovered element and translates on click without exiting', async () => {
    const { shadow, onPick, onExit } = startPicker()
    const para = document.querySelector('#para') as HTMLElement
    const point = pointOf(para)

    await mouseMove(point.x, point.y)
    await wait(60)
    const highlight = shadow.querySelector('.cti-highlight') as HTMLElement
    expect(highlight.style.display).toBe('block')
    expect(shadow.querySelector('.cti-highlight-tag')?.textContent).toContain('p')

    await clickAt(point.x, point.y)
    await wait(40)
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(para)
    expect(onExit).not.toHaveBeenCalled()
    expect(document.querySelector('chrome-translate-area-picker')).not.toBeNull()
  })

  it('does not highlight or select already translated elements', async () => {
    const para = document.querySelector('#para') as HTMLElement
    const { shadow, onPick } = startPicker({ isTranslated: el => el === para || el.contains(para) })
    const point = pointOf(para)

    await mouseMove(point.x, point.y)
    await wait(60)
    expect((shadow.querySelector('.cti-highlight') as HTMLElement).style.display).toBe('none')

    await clickAt(point.x, point.y)
    await wait(40)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('picks elements inside same-origin iframes', async () => {
    const { onPick } = startPicker()
    const frame = document.querySelector('#frame') as HTMLIFrameElement
    const rect = frame.getBoundingClientRect()

    await clickAt(rect.left + 30, rect.top + 20)
    await wait(60)
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick.mock.calls[0]![0]).toBe(frame.contentDocument!.querySelector('#inner'))
  })

  it('renders step, clear and exit actions with disabled state and invokes callbacks', async () => {
    let canPrev = false
    let canNext = false
    let canClear = false
    const { shadow, onPrev, onNext, onClearArea } = startPicker({
      canPrev: () => canPrev,
      canNext: () => canNext,
      canClearArea: () => canClear,
    })
    const prev = shadow.querySelector('.ct-area-prev') as HTMLButtonElement
    const next = shadow.querySelector('.ct-area-next') as HTMLButtonElement
    const clear = shadow.querySelector('.ct-area-clear') as HTMLButtonElement
    expect(prev.getAttribute('aria-label')).toBe('Previous step')
    expect(next.getAttribute('aria-label')).toBe('Next step')
    expect(prev.querySelector('svg')).not.toBeNull()
    expect(next.querySelector('svg')).not.toBeNull()
    expect(clear.textContent).toBe('Clear area')
    expect(prev.disabled).toBe(true)
    expect(next.disabled).toBe(true)
    expect(clear.disabled).toBe(true)

    canPrev = true
    canNext = true
    canClear = true
    picker!.refresh()
    expect(prev.disabled).toBe(false)
    expect(next.disabled).toBe(false)
    expect(clear.disabled).toBe(false)

    prev.click()
    expect(onPrev).toHaveBeenCalledTimes(1)
    next.click()
    expect(onNext).toHaveBeenCalledTimes(1)
    clear.click()
    expect(onClearArea).toHaveBeenCalledTimes(1)
  })

  it('exits on Escape', async () => {
    const { onExit } = startPicker()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await wait(220)
    expect(onExit).toHaveBeenCalledTimes(1)
    expect(document.querySelector('chrome-translate-area-picker')).toBeNull()
  })
})
