export function isTopFrame(): boolean {
  try {
    return window.top === window.self
  }
  catch {
    return false
  }
}
