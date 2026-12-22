import type { Locator } from '@web-content-scope/core'

export type LocatorRoot = Document | ShadowRoot

const TEST_ID_ATTRS = ['data-testid', 'data-test', 'data-cy', 'data-qa'] as const
const SEMANTIC_ATTRS = ['role', 'aria-label', 'name'] as const
const BLOCK_CONTAINER_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'ul',
  'ol',
  'dl',
  'dt',
  'dd',
  'td',
  'th',
  'tr',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'blockquote',
  'article',
  'section',
  'main',
  'aside',
  'nav',
  'header',
  'footer',
  'address',
  'figure',
  'figcaption',
  'details',
  'summary',
  'dialog',
  'form',
  'fieldset',
  'hgroup',
  'menu',
  'search',
  'div',
  'pre',
  'option',
])

function normalizeText(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}

export function isStableId(id: string): boolean {
  if (!id || id.length > 64) {
    return false
  }
  if (/^\d+$/.test(id)) {
    return false
  }
  if (id.includes(':') || id.includes('--')) {
    return false
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return false
  }
  if (/^[a-f0-9]{8,}$/i.test(id)) {
    return false
  }
  return true
}

export function isStableClass(name: string): boolean {
  if (!name || name.length > 40) {
    return false
  }
  if (/^(?:css|sc|jsx|emotion|styled|svelte)-/i.test(name)) {
    return false
  }
  if (/__[a-z0-9]{4,}$/i.test(name)) {
    return false
  }
  if (/^[a-f0-9]{8,}$/i.test(name)) {
    return false
  }
  if (/^(?=.*\d)[\w-]{6,}$/.test(name) && /[a-f0-9]{6,}/i.test(name)) {
    return false
  }
  return true
}

function stableClasses(el: Element): string[] {
  return Array.from(el.classList).filter(isStableClass)
}

function getTestId(el: Element): { name: string, value: string } | null {
  for (const name of TEST_ID_ATTRS) {
    const value = el.getAttribute(name)?.trim()
    if (value) {
      return { name, value }
    }
  }
  return null
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\a ')
    .replace(/\r/g, '\\d ')
    .replace(/\f/g, '\\c ')
}

function nthOfType(el: Element): number {
  const parent = el.parentElement
  if (!parent) {
    return 1
  }
  const tag = el.tagName.toLowerCase()
  let index = 0
  for (const child of Array.from(parent.children)) {
    if (child.tagName.toLowerCase() === tag) {
      index++
      if (child === el) {
        return index
      }
    }
  }
  return index || 1
}

export function buildElementLabel(el: Element): string {
  const tag = el.tagName.toLowerCase()
  if (el.id && isStableId(el.id)) {
    return `${tag}#${el.id}`
  }
  const classes = stableClasses(el).slice(0, 2)
  if (classes.length > 0) {
    return `${tag}.${classes.join('.')}`
  }
  const text = normalizeText(el.textContent).slice(0, 24)
  if (text) {
    return `${tag} "${text}"`
  }
  return tag
}

function isUniqueMatch(selector: string, el: Element, root: LocatorRoot): boolean {
  if (!selector) {
    return false
  }
  try {
    const nodes = root.querySelectorAll(selector)
    return nodes.length === 1 && nodes[0] === el
  }
  catch {
    return false
  }
}

function idSelector(id: string): string {
  return `#${CSS.escape(id)}`
}

function testIdSelector(name: string, value: string): string {
  return `[${name}="${escapeAttrValue(value)}"]`
}

function classSelector(el: Element, classes: string[]): string {
  return `${el.tagName.toLowerCase()}${classes.map(name => `.${CSS.escape(name)}`).join('')}`
}

function simpleAnchor(el: Element, root: LocatorRoot): string | null {
  if (el.id && isStableId(el.id)) {
    const candidate = idSelector(el.id)
    if (isUniqueMatch(candidate, el, root)) {
      return candidate
    }
  }
  const testId = getTestId(el)
  if (testId) {
    const candidate = testIdSelector(testId.name, testId.value)
    if (isUniqueMatch(candidate, el, root)) {
      return candidate
    }
  }
  const tag = el.tagName.toLowerCase()
  for (const attr of SEMANTIC_ATTRS) {
    const value = el.getAttribute(attr)
    if (value) {
      const candidate = `${tag}[${attr}="${escapeAttrValue(value)}"]`
      if (isUniqueMatch(candidate, el, root)) {
        return candidate
      }
    }
  }
  const classes = stableClasses(el)
  for (let count = 1; count <= Math.min(classes.length, 2); count++) {
    const candidate = classSelector(el, classes.slice(0, count))
    if (isUniqueMatch(candidate, el, root)) {
      return candidate
    }
  }
  return null
}

function segment(el: Element): string {
  return `${el.tagName.toLowerCase()}:nth-of-type(${nthOfType(el)})`
}

function relativePath(ancestor: Element, el: Element): string | null {
  const parts: string[] = []
  let current: Element | null = el
  while (current && current !== ancestor) {
    parts.unshift(segment(current))
    current = current.parentElement
  }
  if (current !== ancestor || parts.length === 0) {
    return null
  }
  return parts.join(' > ')
}

function fullPath(el: Element, root: LocatorRoot): string | null {
  if (isShadowRootNode(root)) {
    const parts: string[] = []
    let current: Element | null = el
    while (current) {
      parts.unshift(segment(current))
      current = current.parentElement
    }
    return parts.length > 0 ? parts.join(' > ') : null
  }
  const doc = el.ownerDocument
  if (el === doc.documentElement) {
    return 'html'
  }
  if (el === doc.body) {
    return 'body'
  }
  const parts: string[] = []
  let current: Element | null = el
  while (current && current !== doc.documentElement) {
    parts.unshift(segment(current))
    current = current.parentElement
  }
  if (current !== doc.documentElement) {
    return null
  }
  return `html > ${parts.join(' > ')}`
}

function isShadowRootNode(node: Node): node is ShadowRoot {
  return node.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in node
}

export function getLocatorRoot(el: Element): LocatorRoot {
  const root = el.getRootNode()
  if (isShadowRootNode(root)) {
    return root
  }
  return el.ownerDocument ?? document
}

function rootContains(root: LocatorRoot, el: Element): boolean {
  return root.contains(el)
}

export function buildWcsLocators(el: Element, root: LocatorRoot = getLocatorRoot(el)): Locator[] | null {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) {
    return null
  }
  if (!rootContains(root, el)) {
    return null
  }
  const doc = el.ownerDocument ?? document
  const docElement = doc.documentElement
  const body = doc.body
  const candidates: string[] = []
  const push = (candidate: string | null | undefined): void => {
    if (candidate && !candidates.includes(candidate)) {
      candidates.push(candidate)
    }
  }

  if (el.id && isStableId(el.id)) {
    push(idSelector(el.id))
  }
  const testId = getTestId(el)
  if (testId) {
    push(testIdSelector(testId.name, testId.value))
  }

  const tag = el.tagName.toLowerCase()
  if (el === body || el === docElement) {
    push(tag)
  }
  else {
    for (const attr of SEMANTIC_ATTRS) {
      const value = el.getAttribute(attr)
      if (value) {
        push(`${tag}[${attr}="${escapeAttrValue(value)}"]`)
      }
    }
    const classes = stableClasses(el)
    for (let count = 1; count <= Math.min(classes.length, 3); count++) {
      push(classSelector(el, classes.slice(0, count)))
    }
    let ancestor = el.parentElement
    while (ancestor && ancestor !== docElement) {
      const anchor = simpleAnchor(ancestor, root)
      if (anchor) {
        const path = relativePath(ancestor, el)
        if (path) {
          push(`${anchor} > ${path}`)
        }
      }
      ancestor = ancestor.parentElement
    }
    push(fullPath(el, root))
  }

  const valid = candidates.filter(candidate => isUniqueMatch(candidate, el, root))
  if (valid.length === 0) {
    return null
  }
  return valid.slice(0, 3).map((value, index) => ({
    name: index === 0 ? 'primary' : `fallback-${index}`,
    type: 'css' as const,
    value,
  }))
}

export function normalizeIncludeElement(el: Element): Element {
  if (!el) {
    return el
  }
  const doc = el.ownerDocument ?? document
  if (el === doc.documentElement || el === doc.body) {
    return el
  }
  let current: Element | null = el
  while (current && current !== doc.documentElement) {
    if (current === doc.body || BLOCK_CONTAINER_TAGS.has(current.tagName.toLowerCase())) {
      return current
    }
    current = current.parentElement
  }
  return el
}
