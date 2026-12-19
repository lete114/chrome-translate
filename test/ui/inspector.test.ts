import type { InspectorPick } from '../../src/ui/inspector'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cdp } from 'vitest/browser'
import { buildLocator } from '../../src/core/scope/selector'
import { ScopeInspector } from '../../src/ui/inspector'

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

describe('scope inspector overlay', () => {
  let fixture: HTMLElement
  let inspector: ScopeInspector | undefined

  beforeEach(() => {
    document.body.innerHTML = ''
    fixture = document.createElement('div')
    fixture.style.cssText = 'position:absolute;left:40px;top:160px;width:420px;font-size:16px;'
    fixture.innerHTML = `
      <main id="main">
        <article id="article">
          <p id="para"><span class="inline-text">Inline text</span> paragraph text</p>
        </article>
        <aside id="side">Side content</aside>
        <iframe id="frame" style="width:120px;height:80px;border:1px solid #ccc;"></iframe>
      </main>
    `
    document.body.appendChild(fixture)
  })

  afterEach(() => {
    inspector?.stop()
    inspector = undefined
    fixture.remove()
    document.body.innerHTML = ''
  })

  function startInspector(theme?: 'auto' | 'light' | 'dark') {
    const onConfirm = vi.fn<(picks: InspectorPick[]) => void>()
    const onCancel = vi.fn()
    inspector = new ScopeInspector({ theme, onConfirm, onCancel })
    inspector.start()
    const host = document.querySelector('chrome-translate-inspector') as HTMLElement
    const shadow = host.shadowRoot!
    return { onConfirm, onCancel, host, shadow }
  }

  it('highlights the hovered element and renders actions directly on the selected box', async () => {
    const { shadow } = startInspector()
    const aside = document.querySelector('#side') as HTMLElement
    const { x, y } = pointOf(aside)

    await mouseMove(x, y)
    await wait(60)
    const highlight = shadow.querySelector('.cti-highlight') as HTMLElement
    const targetRect = aside.getBoundingClientRect()
    const highlightRect = highlight.getBoundingClientRect()
    expect(shadow.querySelector('.cti-scrim')).toBeNull()
    expect(shadow.querySelector('.cti-panel')).toBeNull()
    expect(shadow.querySelector('.cti-floating-bar')).toBeNull()
    expect(highlight.style.display).not.toBe('none')
    expect(shadow.querySelector('.cti-highlight-tag')?.textContent).toContain('aside')
    expect(Math.abs(highlightRect.left - targetRect.left)).toBeLessThanOrEqual(2)
    expect(Math.abs(highlightRect.top - targetRect.top)).toBeLessThanOrEqual(2)
    expect(Math.abs(highlightRect.width - targetRect.width)).toBeLessThanOrEqual(2)
    expect(Math.abs(highlightRect.height - targetRect.height)).toBeLessThanOrEqual(2)

    await clickAt(x, y)
    await wait(60)
    const box = shadow.querySelector('.cti-selected-box') as HTMLElement
    expect(box).not.toBeNull()
    expect(box.querySelector('.cti-box-actions')).not.toBeNull()
    expect(box.querySelectorAll('.cti-box-seg .cti-seg-btn')).toHaveLength(2)
    expect(box.querySelector('.cti-box-include')?.getAttribute('aria-checked')).toBe('true')
    expect(box.querySelector('.cti-box-exclude')?.getAttribute('aria-checked')).toBe('false')
    expect(box.querySelector('.cti-box-remove')).not.toBeNull()
    expect(shadow.querySelector('.cti-count-pill')?.textContent).toBe('1')
    expect(shadow.querySelector<HTMLButtonElement>('.cti-confirm')!.textContent).toContain('(1)')
  })

  it('hides hover preview over a selected element and its actions, but previews children', async () => {
    const { shadow } = startInspector()
    const aside = document.querySelector('#side') as HTMLElement
    const asidePoint = pointOf(aside)

    await clickAt(asidePoint.x, asidePoint.y)
    await wait(60)
    const highlight = shadow.querySelector('.cti-highlight') as HTMLElement
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(1)

    await mouseMove(asidePoint.x, asidePoint.y)
    await wait(60)
    expect(highlight.style.display).toBe('none')

    const includeBtn = shadow.querySelector('.cti-box-include') as HTMLElement
    const btnPoint = pointOf(includeBtn)
    await mouseMove(btnPoint.x, btnPoint.y)
    await wait(60)
    expect(highlight.style.display).toBe('none')

    const para = document.querySelector('#para') as HTMLElement
    const paraPoint = pointOf(para)
    await mouseMove(paraPoint.x, paraPoint.y)
    await wait(60)
    expect(highlight.style.display).toBe('block')
    expect(shadow.querySelector('.cti-highlight-tag')?.textContent).toContain('p')
  })

  it('adds picks on click, blocks page click handlers, and avoids duplicates', async () => {
    const { shadow } = startInspector()
    const aside = document.querySelector('#side') as HTMLElement
    const pageClick = vi.fn()
    aside.addEventListener('click', pageClick)
    const { x, y } = pointOf(aside)

    await clickAt(x, y)
    await wait(60)
    expect(pageClick).not.toHaveBeenCalled()
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(1)
    expect(shadow.querySelector('.cti-count-pill')?.textContent).toBe('1')
    expect(shadow.querySelector<HTMLButtonElement>('.cti-confirm')!.textContent).toContain('(1)')

    await clickAt(x, y)
    await wait(60)
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(1)
    expect(shadow.querySelector<HTMLButtonElement>('.cti-confirm')!.disabled).toBe(false)
  })

  it('toggles include/exclude and removes directly from the selected box', async () => {
    const { shadow, onConfirm } = startInspector()
    const span = document.querySelector('.inline-text') as HTMLElement
    const p = document.querySelector('#para') as HTMLElement
    const { x, y } = pointOf(span)

    await clickAt(x, y)
    await wait(60)
    const box = shadow.querySelector('.cti-selected-box') as HTMLElement
    expect(box.dataset.role).toBe('include')

    ;(box.querySelector('.cti-box-exclude') as HTMLButtonElement).click()
    await wait(20)
    const excludeBox = shadow.querySelector('.cti-selected-box') as HTMLElement
    expect(excludeBox.dataset.role).toBe('exclude')
    expect(excludeBox.querySelector('.cti-box-exclude')?.classList.contains('is-active')).toBe(true)

    ;(excludeBox.querySelector('.cti-box-include') as HTMLButtonElement).click()
    await wait(20)
    expect((shadow.querySelector('.cti-selected-box') as HTMLElement).dataset.role).toBe('include')

    ;((shadow.querySelector('.cti-selected-box') as HTMLElement).querySelector('.cti-box-remove') as HTMLButtonElement).click()
    await wait(20)
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(0)
    expect(shadow.querySelector<HTMLButtonElement>('.cti-confirm')!.disabled).toBe(true)

    await clickAt(x, y)
    await wait(60)
    ;(shadow.querySelector('.cti-confirm') as HTMLButtonElement).click()
    await wait(20)

    expect(onConfirm).toHaveBeenCalledTimes(1)
    const picks = onConfirm.mock.calls[0]![0]
    expect(picks).toHaveLength(1)
    expect(picks[0]!.role).toBe('include')
    expect(picks[0]!.element).toBe(p)
    expect(picks[0]!.locator.selector).toBeTruthy()
    expect(inspector?.active).toBe(false)
    expect(document.querySelector('chrome-translate-inspector')).toBeNull()
  })

  it('keeps exclude role on the clicked inline element', async () => {
    const { shadow, onConfirm } = startInspector()
    const span = document.querySelector('.inline-text') as HTMLElement
    const { x, y } = pointOf(span)
    await clickAt(x, y)
    await wait(60)
    ;(shadow.querySelector('.cti-box-exclude') as HTMLButtonElement).click()
    await wait(20)
    ;(shadow.querySelector('.cti-confirm') as HTMLButtonElement).click()
    await wait(20)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0]![0][0]!.element).toBe(span)
  })

  it('supports multiple picks and removing one from its own box', async () => {
    const { shadow, onConfirm } = startInspector()
    const aside = document.querySelector('#side') as HTMLElement
    const para = document.querySelector('#para') as HTMLElement
    const asidePoint = pointOf(aside)
    const paraPoint = pointOf(para)

    await clickAt(paraPoint.x, paraPoint.y)
    await wait(60)
    await clickAt(asidePoint.x, asidePoint.y)
    await wait(60)
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(2)
    expect(shadow.querySelector('.cti-count-pill')?.textContent).toBe('2')

    const boxes = [...shadow.querySelectorAll<HTMLElement>('.cti-selected-box')]
    ;(boxes[1]!.querySelector('.cti-box-remove') as HTMLButtonElement).click()
    await wait(20)
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(1)
    expect(shadow.querySelector('.cti-count-pill')?.textContent).toBe('1')
    ;(shadow.querySelector('.cti-confirm') as HTMLButtonElement).click()
    await wait(20)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0]![0]).toHaveLength(1)
    expect(onConfirm.mock.calls[0]![0][0]!.element).toBe(para)
  })

  it('cancels on Escape without changing picks and stops page key handlers', async () => {
    const { shadow, onCancel } = startInspector()
    const aside = document.querySelector('#side') as HTMLElement
    const pageKey = vi.fn()
    document.addEventListener('keydown', pageKey)
    const { x, y } = pointOf(aside)
    await clickAt(x, y)
    await wait(60)
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(1)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await wait(20)

    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(pageKey).not.toHaveBeenCalled()
    expect(inspector?.active).toBe(false)
    expect(document.querySelector('chrome-translate-inspector')).toBeNull()
    document.removeEventListener('keydown', pageKey)
  })

  it('shows iframe notice without adding picks and confirms the existing selection', async () => {
    const { shadow, onConfirm } = startInspector()
    const para = document.querySelector('#para') as HTMLElement
    const frame = document.querySelector('#frame') as HTMLElement
    const paraPoint = pointOf(para)
    const framePoint = pointOf(frame)

    await clickAt(paraPoint.x, paraPoint.y)
    await wait(60)
    await clickAt(framePoint.x, framePoint.y)
    await wait(60)
    expect(shadow.querySelector('.cti-notice')?.classList.contains('cti-hidden')).toBe(false)
    expect(shadow.querySelector('.cti-notice')?.textContent).toContain('iframe')
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(1)

    ;(shadow.querySelector('.cti-confirm') as HTMLButtonElement).click()
    await wait(20)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0]![0][0]!.element).toBe(para)
  })

  it('preloads saved picks and shows a persistent warning for invalid saved entries', async () => {
    const para = document.querySelector('#para') as HTMLElement
    const locator = buildLocator(para)!
    const onConfirm = vi.fn<(picks: InspectorPick[]) => void>()
    inspector = new ScopeInspector({
      initialPicks: [{ element: para, role: 'include', locator, label: 'para' }],
      invalidCount: 2,
      onConfirm,
      onCancel: vi.fn(),
    })
    inspector.start()
    const shadow = document.querySelector('chrome-translate-inspector')!.shadowRoot!
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(1)
    expect(shadow.querySelector('.cti-count-pill')?.textContent).toBe('1')
    expect(shadow.querySelector('.cti-notice')?.classList.contains('cti-hidden')).toBe(false)
    expect(shadow.querySelector('.cti-notice')?.textContent).toContain('2')
    expect(shadow.querySelector<HTMLButtonElement>('.cti-confirm')!.disabled).toBe(false)

    ;(shadow.querySelector('.cti-box-remove') as HTMLButtonElement).click()
    await wait(20)
    expect(shadow.querySelectorAll('.cti-selected-box')).toHaveLength(0)
    expect(shadow.querySelector<HTMLButtonElement>('.cti-confirm')!.disabled).toBe(false)
    ;(shadow.querySelector('.cti-confirm') as HTMLButtonElement).click()
    await wait(20)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0]![0]).toEqual([])
  })

  it('applies the requested theme to the inspector host', () => {
    const { host } = startInspector('dark')
    expect(host.dataset.theme).toBe('dark')
  })
})
