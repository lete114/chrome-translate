import { trustedHTML } from '../utils/trustedHtml'

type Child = Node | string | number | null | undefined | false | Child[]

type Attrs = Record<string, any>

/**
 * Tiny DOM builder. Dynamic text is always appended as text nodes, never HTML.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) {
        continue
      }
      if (key === 'class') {
        el.className = String(value)
      }
      else if (key === 'style') {
        if (typeof value === 'string') {
          el.style.cssText = value
        }
        else {
          Object.assign(el.style, value)
        }
      }
      else if (key === 'dataset') {
        Object.assign(el.dataset, value)
      }
      else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value)
      }
      else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'readOnly' || key === 'hidden' || key === 'tabIndex' || key === 'selected' || key === 'type') {
        ;(el as any)[key] = value
      }
      else if (value === true) {
        el.setAttribute(key, '')
      }
      else {
        el.setAttribute(key, String(value))
      }
    }
  }
  appendChildren(el, children)
  return el
}

export function appendChildren(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue
    }
    if (Array.isArray(child)) {
      appendChildren(parent, child)
    }
    else if (child instanceof Node) {
      parent.appendChild(child)
    }
    else {
      parent.appendChild(document.createTextNode(String(child)))
    }
  }
}

export function clear(el: Node): void {
  while (el.firstChild) {
    el.removeChild(el.firstChild)
  }
}

/**
 * Parse a static trusted SVG string into a real element.
 */
export function svgFromString(markup: string): SVGElement {
  const tpl = document.createElement('template')
  tpl.innerHTML = trustedHTML(markup)
  return tpl.content.firstElementChild as SVGElement
}

export function setText(el: Element | null | undefined, text: string): void {
  if (el && el.textContent !== text) {
    el.textContent = text
  }
}

export function setHidden(el: Element, hidden: boolean): void {
  el.classList.toggle('hidden', hidden)
}
