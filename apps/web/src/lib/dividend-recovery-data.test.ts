import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearDividendRecoveryCache,
  getDividendRecovery,
  type DividendRecoveryDeps,
} from './dividend-recovery-data'

function makeBars() {
  return [
    { timestamp: Date.parse('2025-07-18T05:30:00Z'), open: 30, high: 30.5, low: 29.8, close: 30, volume: 1000 },
    { timestamp: Date.parse('2025-07-21T05:30:00Z'), open: 29.2, high: 29.6, low: 29, close: 29.5, volume: 1000 },
    { timestamp: Date.parse('2025-07-22T05:30:00Z'), open: 29.7, high: 30.2, low: 29.6, close: 30.1, volume: 1000 },
  ]
}

function makeDividends() {
  return [
    { id: 1, symbol: '0056', ex_date: '2025-07-21', cash_dividend: 0.866, prev_close: 30, pay_date: null, updated_at: '' },
  ]
}

describe('getDividendRecovery（Issue #318 上游失敗區分、快取與效能優化）', () => {
  beforeEach(() => {
    clearDividendRecoveryCache()
  })

  it('Yahoo 拋出 429/timeout 時直接中止不重試 .TWO，無快取時回傳 upstreamError', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const getHistory = vi.fn(async () => {
      throw new Error('429 Too Many Requests')
    })
    try {
      const deps: DividendRecoveryDeps = {
        getHistory,
        getTwseDividendsInWindow: async () => makeDividends(),
        hasDb: () => true,
        todayStr: () => '2026-12-06',
        now: () => Date.parse('2026-12-06T02:00:00Z'),
      }

      const res = await getDividendRecovery('0056', 'close', 5, deps)
      expect(res.summary).toBeNull()
      expect(res.upstreamError).toContain('Yahoo history failed')
      expect(getHistory).toHaveBeenCalledTimes(1)
      expect(errSpy).toHaveBeenCalled()
    } finally {
      errSpy.mockRestore()
    }
  })

  it('Yahoo 回傳空 bars 且無快取時，回傳 upstreamError', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const deps: DividendRecoveryDeps = {
        getHistory: async () => [],
        getTwseDividendsInWindow: async () => makeDividends(),
        hasDb: () => true,
        todayStr: () => '2026-12-06',
        now: () => Date.parse('2026-12-06T02:00:00Z'),
      }

      const res = await getDividendRecovery('0056', 'close', 5, deps)
      expect(res.summary).toBeNull()
      expect(res.upstreamError).toContain('Yahoo history returned empty')
    } finally {
      errSpy.mockRestore()
    }
  })

  it('DB 退回記憶體兜底（hasDb() === false）且無快取時，回傳 upstreamError', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const deps: DividendRecoveryDeps = {
        getHistory: async () => makeBars(),
        getTwseDividendsInWindow: async () => [],
        hasDb: () => false,
        todayStr: () => '2026-12-06',
        now: () => Date.parse('2026-12-06T02:00:00Z'),
      }

      const res = await getDividendRecovery('0056', 'close', 5, deps)
      expect(res.summary).toBeNull()
      expect(res.upstreamError).toContain('DB unavailable')
    } finally {
      errSpy.mockRestore()
    }
  })

  it('15 分鐘內命中新鮮快取不再重打上游；超過 15 分鐘若上游失敗則降級回傳 last-good 快取並標示 stale', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const getHistory = vi.fn(async (sym: string) => (sym === '0056.TW' ? makeBars() : []))
      const getDivs = vi.fn(async () => makeDividends())

      const okDeps: DividendRecoveryDeps = {
        getHistory,
        getTwseDividendsInWindow: getDivs,
        hasDb: () => true,
        todayStr: () => '2026-12-06',
        now: () => Date.parse('2026-12-06T02:00:00Z'),
      }

      const okRes = await getDividendRecovery('0056', 'close', 5, okDeps)
      expect(okRes.upstreamError).toBeUndefined()
      expect(okRes.stale).toBeUndefined()
      expect(okRes.summary?.eventCount).toBe(1)
      expect(getHistory).toHaveBeenCalledTimes(1)
      expect(getDivs).toHaveBeenCalledTimes(1)

      // 5 分鐘後命中新鮮快取，不重打上游
      const cachedRes = await getDividendRecovery('0056', 'close', 5, {
        ...okDeps,
        now: () => Date.parse('2026-12-06T02:05:00Z'),
      })
      expect(cachedRes.stale).toBeUndefined()
      expect(cachedRes.summary?.eventCount).toBe(1)
      expect(getHistory).toHaveBeenCalledTimes(1)
      expect(getDivs).toHaveBeenCalledTimes(1)

      // 30 分鐘後新鮮快取過期且上游失敗，降級回傳 last-good
      const failDeps: DividendRecoveryDeps = {
        getHistory: async () => {
          throw new Error('network timeout')
        },
        getTwseDividendsInWindow: async () => [],
        hasDb: () => false,
        todayStr: () => '2026-12-06',
        now: () => Date.parse('2026-12-06T02:30:00Z'),
      }

      const staleRes = await getDividendRecovery('0056', 'close', 5, failDeps)
      expect(staleRes.upstreamError).toBeUndefined()
      expect(staleRes.stale).toBe(true)
      expect(staleRes.cachedAt).toBe('2026-12-06T02:00:00.000Z')
      expect(staleRes.summary?.eventCount).toBe(1)
      expect(staleRes.summary?.filledCount).toBe(1)
    } finally {
      errSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('DB 與 Yahoo 皆正常但標的真的無除息紀錄時，回傳 normal insufficient 摘要（非 upstreamError）', async () => {
    const deps: DividendRecoveryDeps = {
      getHistory: async (sym) => (sym === '9999.TW' ? makeBars() : []),
      getTwseDividendsInWindow: async () => [],
      hasDb: () => true,
      todayStr: () => '2026-12-06',
      now: () => Date.parse('2026-12-06T02:00:00Z'),
    }

    const res = await getDividendRecovery('9999', 'close', 5, deps)
    expect(res.upstreamError).toBeUndefined()
    expect(res.stale).toBeUndefined()
    expect(res.summary?.eventCount).toBe(0)
    expect(res.summary?.grade).toBe('insufficient')
  })
})
