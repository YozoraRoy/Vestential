import { describe, expect, it } from 'vitest'
import {
  isSameTaiwanDay, isStaleDailyCache, shouldReuseDailyCache, taiwanDateStrOf,
} from './portfolio-signal-daily-cache'

describe('portfolio-signal-daily-cache #436 當日快取', () => {
  it('同日 AI 結果重用不重送，隔日標過期', () => {
    const now = new Date('2026-12-29T02:00:00.000Z') // 台北 12/29 10:00
    const today = { generatedAt: '2026-12-28T16:30:00.000Z', source: 'ai' } // 台北 12/29 00:30
    const yesterday = { generatedAt: '2026-12-28T15:30:00.000Z', source: 'ai' } // 台北 12/28 23:30
    expect(shouldReuseDailyCache(today, now)).toBe(true)
    expect(isStaleDailyCache(today, now)).toBe(false)
    expect(shouldReuseDailyCache(yesterday, now)).toBe(false)
    expect(isStaleDailyCache(yesterday, now)).toBe(true)
  })

  it('以台北日曆日切分，不以 UTC 日期或 24 小時計', () => {
    // UTC 同日但台北已跨日：不算同日
    expect(isSameTaiwanDay(
      '2026-12-28T15:59:00.000Z',
      new Date('2026-12-28T16:01:00.000Z'),
    )).toBe(false)
    // 相隔近 24 小時但同台北日：仍算同日、不重送
    expect(isSameTaiwanDay(
      '2026-12-28T16:01:00.000Z',
      new Date('2026-12-29T15:59:00.000Z'),
    )).toBe(true)
    expect(taiwanDateStrOf(new Date('2026-12-28T16:01:00.000Z'))).toBe('2026-12-29')
  })

  it('確定性降級摘要不鎖定，同日可重試 AI', () => {
    const now = new Date('2026-12-29T02:00:00.000Z')
    const fallback = { generatedAt: '2026-12-29T01:00:00.000Z', source: 'deterministic' }
    expect(shouldReuseDailyCache(fallback, now)).toBe(false)
    expect(isStaleDailyCache(fallback, now)).toBe(false)
  })

  it('無快取或無效日期不重用', () => {
    expect(shouldReuseDailyCache(null)).toBe(false)
    expect(shouldReuseDailyCache(undefined)).toBe(false)
    expect(shouldReuseDailyCache({ generatedAt: 'not-a-date', source: 'ai' })).toBe(false)
    expect(taiwanDateStrOf(new Date('not-a-date'))).toBeNull()
  })
})
