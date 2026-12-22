export interface RelativeTimeResult {
  key: string
  n?: number
}

export function getRelativeTime(timestamp: number | null | undefined, now = Date.now()): RelativeTimeResult {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) {
    return { key: 'time_never' }
  }
  const diff = Math.max(0, now - timestamp)
  const seconds = Math.floor(diff / 1000)
  if (seconds < 60) {
    return { key: 'time_just_now' }
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) {
    return { key: 'time_minutes_ago', n: minutes }
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return { key: 'time_hours_ago', n: hours }
  }
  const days = Math.floor(hours / 24)
  if (days < 30) {
    return { key: 'time_days_ago', n: days }
  }
  if (days < 365) {
    return { key: 'time_months_ago', n: Math.floor(days / 30) }
  }
  return { key: 'time_years_ago', n: Math.floor(days / 365) }
}
