export type LocatorStatus = 'ok' | 'ambiguous' | 'moved' | 'lost' | 'invalid-selector'

export interface ElementFingerprint {
  tag: string
  id?: string
  testId?: string
  attrs?: Record<string, string>
  classes?: string[]
  ancestors?: Array<{ tag: string, id?: string, testId?: string, role?: string }>
  nthOfType?: number
  siblingCount?: number
}

export interface ElementLocator {
  selector: string
  fallbacks?: string[]
  fingerprint: ElementFingerprint
  textHint?: string
}

export interface ResolvedLocator {
  status: LocatorStatus
  element?: Element
  score?: number
}

const TEST_ID_ATTRS = ['data-testid', 'data-test', 'data-cy', 'data-qa'] as const
const SEMANTIC_ATTRS = ['role', 'aria-label', 'name'] as const
const FINGERPRINT_ATTRS = ['role', 'aria-label', 'name'] as const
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
const OK_THRESHOLD = 0.7
const MAX_SELECTOR_LENGTH = 512
const MAX_PATH_SEGMENTS = 12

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

function siblingCount(el: Element): number {
  const parent = el.parentElement
  if (!parent) {
    return 1
  }
  const tag = el.tagName.toLowerCase()
  return Array.from(parent.children).filter(child => child.tagName.toLowerCase() === tag).length
}

function textHintOf(el: Element): string | undefined {
  const text = normalizeText(el.textContent)
  if (text.length > 0 && text.length <= 40) {
    return text
  }
  return undefined
}

function ancestorsOf(el: Element, limit = 3): NonNullable<ElementFingerprint['ancestors']> {
  const ancestors: NonNullable<ElementFingerprint['ancestors']> = []
  let current = el.parentElement
  while (current && current !== document.documentElement && ancestors.length < limit) {
    const entry: { tag: string, id?: string, testId?: string, role?: string } = {
      tag: current.tagName.toLowerCase(),
    }
    if (current.id && isStableId(current.id)) {
      entry.id = current.id
    }
    const testId = getTestId(current)
    if (testId) {
      entry.testId = testId.value
    }
    const role = current.getAttribute('role')
    if (role) {
      entry.role = role
    }
    ancestors.push(entry)
    current = current.parentElement
  }
  return ancestors
}

function computeFingerprint(el: Element): ElementFingerprint {
  const fingerprint: ElementFingerprint = {
    tag: el.tagName.toLowerCase(),
    nthOfType: nthOfType(el),
    siblingCount: siblingCount(el),
  }
  if (el.id && isStableId(el.id)) {
    fingerprint.id = el.id
  }
  const testId = getTestId(el)
  if (testId) {
    fingerprint.testId = testId.value
  }
  const attrs: Record<string, string> = {}
  for (const attr of FINGERPRINT_ATTRS) {
    const value = el.getAttribute(attr)
    if (value) {
      attrs[attr] = value
    }
  }
  if (Object.keys(attrs).length > 0) {
    fingerprint.attrs = attrs
  }
  const classes = stableClasses(el)
  if (classes.length > 0) {
    fingerprint.classes = classes
  }
  const ancestors = ancestorsOf(el)
  if (ancestors.length > 0) {
    fingerprint.ancestors = ancestors
  }
  return fingerprint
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

export function scoreFingerprint(el: Element, fingerprint: ElementFingerprint, textHint?: string): number {
  if (!fingerprint || typeof fingerprint !== 'object' || typeof fingerprint.tag !== 'string' || el.tagName.toLowerCase() !== fingerprint.tag.toLowerCase()) {
    return 0
  }
  let total = 0.2
  let matched = 0.2

  if (fingerprint.id !== undefined) {
    total += 0.25
    if (typeof fingerprint.id === 'string' && el.id === fingerprint.id) {
      matched += 0.25
    }
  }
  if (fingerprint.testId !== undefined) {
    total += 0.2
    if (typeof fingerprint.testId === 'string' && getTestId(el)?.value === fingerprint.testId) {
      matched += 0.2
    }
  }
  if (fingerprint.attrs && typeof fingerprint.attrs === 'object' && !Array.isArray(fingerprint.attrs)) {
    for (const [name, value] of Object.entries(fingerprint.attrs)) {
      if (typeof value !== 'string') {
        continue
      }
      total += 0.08
      if (el.getAttribute(name) === value) {
        matched += 0.08
      }
    }
  }
  if (Array.isArray(fingerprint.classes)) {
    const expectedValues = fingerprint.classes.filter((name): name is string => typeof name === 'string' && name.length > 0)
    if (expectedValues.length > 0) {
      total += 0.15
      const current = new Set(stableClasses(el))
      const expected = new Set(expectedValues)
      let intersection = 0
      for (const name of expected) {
        if (current.has(name)) {
          intersection++
        }
      }
      const union = new Set([...current, ...expected]).size
      matched += 0.15 * (union > 0 ? intersection / union : 1)
    }
  }
  if (Array.isArray(fingerprint.ancestors)) {
    const expectedAncestors = fingerprint.ancestors.filter((item): item is NonNullable<ElementFingerprint['ancestors']>[number] => {
      return !!item && typeof item === 'object' && typeof item.tag === 'string'
    })
    if (expectedAncestors.length > 0) {
      total += 0.15
      const currentAncestors: Element[] = []
      let current = el.parentElement
      while (current && current !== document.documentElement && currentAncestors.length < expectedAncestors.length) {
        currentAncestors.push(current)
        current = current.parentElement
      }
      let ancestorScore = 0
      for (let i = 0; i < expectedAncestors.length; i++) {
        const expected = expectedAncestors[i]!
        const actual = currentAncestors[i]
        if (!actual || actual.tagName.toLowerCase() !== expected.tag) {
          continue
        }
        let parts = 1
        let hits = 1
        if (typeof expected.id === 'string') {
          parts += 1
          if (actual.id === expected.id) {
            hits += 1
          }
        }
        if (typeof expected.testId === 'string') {
          parts += 1
          if (getTestId(actual)?.value === expected.testId) {
            hits += 1
          }
        }
        if (typeof expected.role === 'string') {
          parts += 1
          if (actual.getAttribute('role') === expected.role) {
            hits += 1
          }
        }
        ancestorScore += hits / parts
      }
      matched += 0.15 * (ancestorScore / expectedAncestors.length)
    }
  }
  if (typeof fingerprint.nthOfType === 'number' && Number.isFinite(fingerprint.nthOfType)) {
    total += 0.04
    if (nthOfType(el) === fingerprint.nthOfType) {
      matched += 0.04
    }
  }
  if (typeof textHint === 'string') {
    total += 0.08
    if (normalizeText(el.textContent) === textHint) {
      matched += 0.08
    }
  }
  return total > 0 ? matched / total : 0
}

function isUniqueMatch(selector: string, el: Element, doc: Document): boolean {
  if (!selector || selector.length > MAX_SELECTOR_LENGTH) {
    return false
  }
  try {
    const nodes = doc.querySelectorAll(selector)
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

function simpleAnchor(el: Element, doc: Document): string | null {
  if (el.id && isStableId(el.id)) {
    const candidate = idSelector(el.id)
    if (isUniqueMatch(candidate, el, doc)) {
      return candidate
    }
  }
  const testId = getTestId(el)
  if (testId) {
    const candidate = testIdSelector(testId.name, testId.value)
    if (isUniqueMatch(candidate, el, doc)) {
      return candidate
    }
  }
  const tag = el.tagName.toLowerCase()
  for (const attr of SEMANTIC_ATTRS) {
    const value = el.getAttribute(attr)
    if (value) {
      const candidate = `${tag}[${attr}="${escapeAttrValue(value)}"]`
      if (isUniqueMatch(candidate, el, doc)) {
        return candidate
      }
    }
  }
  const classes = stableClasses(el)
  for (let count = 1; count <= Math.min(classes.length, 2); count++) {
    const candidate = classSelector(el, classes.slice(0, count))
    if (isUniqueMatch(candidate, el, doc)) {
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
    if (parts.length > MAX_PATH_SEGMENTS) {
      return null
    }
    current = current.parentElement
  }
  if (current !== ancestor || parts.length === 0) {
    return null
  }
  return parts.join(' > ')
}

function fullPath(el: Element): string | null {
  if (el === document.documentElement) {
    return 'html'
  }
  if (el === document.body) {
    return 'body'
  }
  const parts: string[] = []
  let current: Element | null = el
  while (current && current !== document.documentElement) {
    parts.unshift(segment(current))
    if (parts.length > MAX_PATH_SEGMENTS) {
      return null
    }
    current = current.parentElement
  }
  if (current !== document.documentElement) {
    return null
  }
  return `html > ${parts.join(' > ')}`
}

export function buildLocator(el: Element, doc: Document = el.ownerDocument ?? document): ElementLocator | null {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) {
    return null
  }
  if (!doc.contains(el)) {
    return null
  }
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
  if (el === document.body || el === document.documentElement) {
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
    let depth = 0
    let ancestor = el.parentElement
    while (ancestor && ancestor !== document.documentElement && depth < 3) {
      const anchor = simpleAnchor(ancestor, doc)
      if (anchor) {
        const path = relativePath(ancestor, el)
        if (path) {
          push(`${anchor} > ${path}`)
        }
      }
      ancestor = ancestor.parentElement
      depth++
    }
    push(fullPath(el))
  }

  const valid = candidates.filter(candidate => isUniqueMatch(candidate, el, doc))
  if (valid.length === 0) {
    return null
  }
  const locator: ElementLocator = {
    selector: valid[0]!,
    fingerprint: computeFingerprint(el),
  }
  if (valid.length > 1) {
    locator.fallbacks = valid.slice(1, 3)
  }
  const hint = textHintOf(el)
  if (hint) {
    locator.textHint = hint
  }
  return locator
}

export function resolveLocator(locator: ElementLocator, doc: Document = document): ResolvedLocator {
  const selectors = [locator.selector, ...(locator.fallbacks ?? [])].filter(Boolean)
  let weak: ResolvedLocator | null = null
  let anyQuerySucceeded = false

  for (const selector of selectors) {
    let nodes: NodeListOf<Element>
    try {
      nodes = doc.querySelectorAll(selector)
      anyQuerySucceeded = true
    }
    catch {
      continue
    }
    if (nodes.length === 0) {
      continue
    }
    if (nodes.length > 1) {
      return { status: 'ambiguous' }
    }
    const element = nodes[0]!
    const score = scoreFingerprint(element, locator.fingerprint, locator.textHint)
    if (score >= OK_THRESHOLD) {
      return { status: 'ok', element, score }
    }
    if (!weak || score > (weak.score ?? -1)) {
      weak = { status: 'moved', element, score }
    }
  }

  if (weak) {
    return weak
  }
  if (!anyQuerySucceeded) {
    return { status: 'invalid-selector' }
  }
  return { status: 'lost' }
}

export function normalizeIncludeElement(el: Element): Element {
  if (!el) {
    return el
  }
  if (el === document.documentElement || el === document.body) {
    return el
  }
  let current: Element | null = el
  while (current && current !== document.documentElement) {
    if (current === document.body || BLOCK_CONTAINER_TAGS.has(current.tagName.toLowerCase())) {
      return current
    }
    current = current.parentElement
  }
  return el
}
