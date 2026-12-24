const store = new Map<string, any>()
let clipboard = ''
let requestHandler: ((options: any) => void) | undefined

export function setGmRequestHandler(handler: ((options: any) => void) | undefined): void {
  requestHandler = handler
}

export function GM_getValue<T = any>(key: string, defaultValue?: T): T {
  return store.has(key) ? structuredClone(store.get(key)) : (defaultValue as T)
}

export function GM_setValue(key: string, value: unknown): void {
  store.set(key, structuredClone(value))
}

export function GM_xmlhttpRequest(options: { onerror?: () => void }): { abort: () => void } {
  if (requestHandler) {
    requestHandler(options)
    return { abort: () => {} }
  }
  setTimeout(() => options?.onerror?.(), 0)
  return { abort: () => {} }
}

export function GM_setClipboard(data: string): void {
  clipboard = data
}

export const gmStore = store

export function resetGM(): void {
  store.clear()
  clipboard = ''
}

export function getClipboard(): string {
  return clipboard
}
