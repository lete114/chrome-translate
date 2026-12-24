import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWcsLocators } from '../../../src/core/scope/selector'
import { getElementTopRect, getSameOriginFrameElement, resolveDeepTargetAt } from '../../../src/core/wcs/elementContext'

describe('element context helpers', () => {
  let host: HTMLElement
  let frame: HTMLIFrameElement

  beforeEach(() => {
    document.body.innerHTML = ''
    host = document.createElement('div')
    host.id = 'shadow-host'
    host.style.cssText = 'position:absolute;left:20px;top:20px;width:160px;height:60px;'
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<button id="shadow-btn" style="display:block;width:120px;height:40px;">Shadow</button>'
    frame = document.createElement('iframe')
    frame.id = 'content-frame'
    frame.style.cssText = 'position:absolute;left:20px;top:120px;width:200px;height:80px;border:0;'
    document.body.append(host, frame)
    frame.contentDocument!.body.style.margin = '0'
    frame.contentDocument!.body.innerHTML = '<button id="frame-btn" style="display:block;width:100px;height:40px;">Frame</button>'
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('finds elements inside open shadow roots and same-origin iframes', () => {
    const skip = (el: Element, doc: Document) => el === doc.documentElement
    const shadowPoint = host.getBoundingClientRect()
    const shadowTarget = resolveDeepTargetAt(document, shadowPoint.left + 30, shadowPoint.top + 20, skip)
    expect(shadowTarget.element).toBe(host.shadowRoot!.querySelector('#shadow-btn'))

    const frameRect = frame.getBoundingClientRect()
    const frameTarget = resolveDeepTargetAt(document, frameRect.left + 30, frameRect.top + 20, skip)
    expect(frameTarget.element).toBe(frame.contentDocument!.querySelector('#frame-btn'))
  })

  it('computes top viewport rects for elements inside shadow roots and iframes', () => {
    const shadowBtn = host.shadowRoot!.querySelector('#shadow-btn')!
    const shadowRect = getElementTopRect(shadowBtn)
    expect(shadowRect.left).toBeCloseTo(20, 0)
    expect(shadowRect.top).toBeCloseTo(20, 0)

    const frameBtn = frame.contentDocument!.querySelector('#frame-btn')!
    const frameRect = getElementTopRect(frameBtn)
    const iframeRect = frame.getBoundingClientRect()
    expect(frameRect.left).toBeCloseTo(iframeRect.left, 0)
    expect(frameRect.top).toBeCloseTo(iframeRect.top, 0)
  })

  it('adds iframe offsets for elements inside a shadow root within an iframe', () => {
    frame.contentDocument!.body.innerHTML = '<div id="shadow-through-frame"></div>'
    const hostEl = frame.contentDocument!.querySelector('#shadow-through-frame') as HTMLElement
    hostEl.style.cssText = 'display:block;width:100px;height:40px;'
    const shadow = hostEl.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<button id="inner-shadow-btn" style="display:block;width:80px;height:30px;">Inner</button>'
    const button = shadow.querySelector('#inner-shadow-btn')!
    const rect = getElementTopRect(button)
    const frameRect = frame.getBoundingClientRect()
    expect(rect.left).toBeCloseTo(frameRect.left, 0)
    expect(rect.top).toBeCloseTo(frameRect.top, 0)
  })

  it('resolves same-origin frame elements and builds shadow-root locators', () => {
    expect(getSameOriginFrameElement(frame.contentDocument!)).toBe(frame)
    const p = host.shadowRoot!.querySelector('#shadow-btn')!
    expect(buildWcsLocators(p)?.[0]?.value).toBe('#shadow-btn')
  })
})
