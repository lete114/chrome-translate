import { describe, expect, it } from 'vitest'
import { getRelativeTime } from '../../src/utils/relativeTime'

describe('getRelativeTime', () => {
  const now = 1_800_000_000_000

  it('formats relative time buckets', () => {
    expect(getRelativeTime(null, now)).toEqual({ key: 'time_never' })
    expect(getRelativeTime(now - 10_000, now)).toEqual({ key: 'time_just_now' })
    expect(getRelativeTime(now - 5 * 60_000, now)).toEqual({ key: 'time_minutes_ago', n: 5 })
    expect(getRelativeTime(now - 3 * 3_600_000, now)).toEqual({ key: 'time_hours_ago', n: 3 })
    expect(getRelativeTime(now - 4 * 86_400_000, now)).toEqual({ key: 'time_days_ago', n: 4 })
    expect(getRelativeTime(now - 65 * 86_400_000, now)).toEqual({ key: 'time_months_ago', n: 2 })
    expect(getRelativeTime(now - 400 * 86_400_000, now)).toEqual({ key: 'time_years_ago', n: 1 })
  })
})
