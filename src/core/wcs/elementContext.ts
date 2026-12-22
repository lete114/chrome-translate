import type { ContextStep, Locator } from '@web-content-scope/core'
import { buildWcsLocators } from '../scope/selector'

export type ElementRoot = Document | ShadowRoot

function isShadowRootNode(node: Node): node is ShadowRoot {
  return node.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in node
}

function isDocumentNode(node: Node): node is Document {
  return node.nodeType === Node.DOCUMENT_NODE
}

export function getElementRoot(el: Element): ElementRoot {
  const root = el.getRootNode()
  if (isShadowRootNode(root)) {
    return root
  }
  return el.ownerDocument ?? document
}

export function getSameOriginFrameElement(doc: Document): HTMLIFrameElement | null {
  try {
    const frame = doc.defaultView?.frameElement
    if (frame && frame.tagName.toLowerCase() === 'iframe') {
      return frame as HTMLIFrameElement
    }
  }
  catch {
    return null
  }
  return null
}

export function isSameOriginIframe(iframe: HTMLIFrameElement): boolean {
  try {
    return !!iframe.contentDocument
  }
  catch {
    return false
  }
}

export function buildElementContext(el: Element, topDocument: Document = document): ContextStep[] | null {
  const steps: ContextStep[] = []
  let current: Element = el
  for (;;) {
    const root = current.getRootNode()
    if (isShadowRootNode(root)) {
      const host = root.host
      const find = buildWcsLocators(host)
      if (!find) {
        return null
      }
      steps.unshift({ type: 'shadow', find })
      current = host
      continue
    }
    if (isDocumentNode(root)) {
      if (root === topDocument) {
        break
      }
      const frame = getSameOriginFrameElement(root)
      if (!frame) {
        break
      }
      const find = buildWcsLocators(frame)
      if (!find) {
        return null
      }
      steps.unshift({ type: 'frame', find })
      current = frame
      continue
    }
    break
  }
  return steps
}

export function contextKey(context: ContextStep[] | undefined): string {
  return context && context.length > 0 ? JSON.stringify(context) : ''
}

function queryCss(root: ElementRoot, locator: Locator): Element[] {
  if (locator.type !== 'css') {
    return []
  }
  try {
    return Array.from(root.querySelectorAll(locator.value))
  }
  catch {
    return []
  }
}

function findFirstByLocators(root: ElementRoot, locators: Locator[]): Element | null {
  for (const locator of locators) {
    const [first] = queryCss(root, locator)
    if (first) {
      return first
    }
  }
  return null
}

export function resolveContextRoots(context: ContextStep[] | undefined, doc: Document = document): ElementRoot[] {
  let roots: ElementRoot[] = [doc]
  for (const step of context ?? []) {
    const next: ElementRoot[] = []
    for (const root of roots) {
      const host = findFirstByLocators(root, step.find)
      if (!host) {
        continue
      }
      if (step.type === 'shadow') {
        if (host.shadowRoot) {
          next.push(host.shadowRoot)
        }
      }
      else {
        try {
          const frameDoc = (host as HTMLIFrameElement).contentDocument
          if (frameDoc) {
            next.push(frameDoc)
          }
        }
        catch {}
      }
    }
    roots = next
    if (roots.length === 0) {
      break
    }
  }
  return roots
}

export function getElementTopRect(el: Element, topDocument: Document = document): DOMRect {
  let rect = el.getBoundingClientRect()
  let current: Element = el
  for (;;) {
    const root = current.getRootNode()
    if (isShadowRootNode(root)) {
      current = root.host
      continue
    }
    if (!isDocumentNode(root) || root === topDocument) {
      break
    }
    const frame = getSameOriginFrameElement(root)
    if (!frame) {
      break
    }
    const frameRect = frame.getBoundingClientRect()
    const scaleX = frame.offsetWidth > 0 ? frameRect.width / frame.offsetWidth : 1
    const scaleY = frame.offsetHeight > 0 ? frameRect.height / frame.offsetHeight : 1
    const left = frameRect.left + frame.clientLeft * scaleX
    const top = frameRect.top + frame.clientTop * scaleY
    rect = new DOMRect(
      left + rect.left * scaleX,
      top + rect.top * scaleY,
      rect.width * scaleX,
      rect.height * scaleY,
    )
    current = frame
  }
  return rect
}

export interface DeepTargetResult {
  element: Element | null
  crossOrigin?: boolean
}

export function getFrameOffset(frame: HTMLIFrameElement): { left: number, top: number, scaleX: number, scaleY: number } {
  const rect = frame.getBoundingClientRect()
  const scaleX = frame.offsetWidth > 0 ? rect.width / frame.offsetWidth : 1
  const scaleY = frame.offsetHeight > 0 ? rect.height / frame.offsetHeight : 1
  return {
    left: rect.left + frame.clientLeft * scaleX,
    top: rect.top + frame.clientTop * scaleY,
    scaleX,
    scaleY,
  }
}

function resolveInRoot(
  root: Document | ShadowRoot,
  x: number,
  y: number,
  isSkippable: (el: Element, doc: Document) => boolean,
): DeepTargetResult {
  let elements: Element[] = []
  try {
    elements = root.elementsFromPoint(x, y)
  }
  catch {
    return { element: null }
  }
  const doc = root.nodeType === Node.DOCUMENT_NODE ? root as Document : (root as ShadowRoot).ownerDocument
  for (const el of elements) {
    if (isSkippable(el, doc)) {
      continue
    }
    if (el.shadowRoot) {
      const inner = resolveInRoot(el.shadowRoot, x, y, isSkippable)
      if (inner.element || inner.crossOrigin) {
        return inner
      }
      continue
    }
    if (el.tagName.toLowerCase() === 'iframe') {
      const frame = el as HTMLIFrameElement
      if (!isSameOriginIframe(frame)) {
        return { element: null, crossOrigin: true }
      }
      const frameDoc = frame.contentDocument
      if (!frameDoc) {
        return { element: null, crossOrigin: true }
      }
      const offset = getFrameOffset(frame)
      const inner = resolveInRoot(
        frameDoc,
        (x - offset.left) / offset.scaleX,
        (y - offset.top) / offset.scaleY,
        isSkippable,
      )
      if (inner.element || inner.crossOrigin) {
        return inner
      }
      continue
    }
    return { element: el }
  }
  return { element: null }
}

export function resolveDeepTargetAt(
  doc: Document,
  x: number,
  y: number,
  isSkippable: (el: Element, doc: Document) => boolean,
): DeepTargetResult {
  return resolveInRoot(doc, x, y, isSkippable)
}

export function getEventTopPoint(
  event: { clientX: number, clientY: number, target: EventTarget | null },
  topDocument: Document = document,
): { x: number, y: number } {
  let x = event.clientX
  let y = event.clientY
  const node = event.target as Node | null
  let doc = node?.nodeType === Node.DOCUMENT_NODE ? node as Document : node?.ownerDocument ?? topDocument
  while (doc && doc !== topDocument) {
    const frame = getSameOriginFrameElement(doc)
    if (!frame) {
      break
    }
    const offset = getFrameOffset(frame)
    x = offset.left + x * offset.scaleX
    y = offset.top + y * offset.scaleY
    doc = frame.ownerDocument
  }
  return { x, y }
}
