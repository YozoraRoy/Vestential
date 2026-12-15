import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearDividendRecoveryCache,
  getDividendRecovery,
  getDividendRecoveryBenchmark,
  POPULAR_ETF_POOL,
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

  it('年限夾 6 年：10 年期請求夾至 6（除息窗口回推 6 年、K 線回推 7 年）', async () => {
    const getHistory = vi.fn(async (sym: string) => (sym === '0056.TW' ? makeBars() : []))
    const getDivs = vi.fn(async () => makeDividends())
    const deps: DividendRecoveryDeps = {
      getHistory,
      getTwseDividendsInWindow: getDivs,
      hasDb: () => true,
      todayStr: () => '2026-12-06',
      now: () => Date.parse('2026-12-06T02:00:00Z'),
    }

    const res = await getDividendRecovery('0056', 'close', 10, deps)
    expect(res.upstreamError).toBeUndefined()
    expect(res.period).toBe(6)
    expect(res.summary?.eventCount).toBe(1)
    expect(res.summary?.periodYears).toBe(6)
    expect(getDivs).toHaveBeenCalledWith(['0056'], '2020-01-01', '2026-12-06')
    expect(getHistory).toHaveBeenCalledWith('0056.TW', 'TW', '2019-12-06', '2026-12-06')
  })

  it('未還原價判定（#337/#338）：還原價已填息、未還原價未填息時以未還原價為準', async () => {
    // 除息前未還原 100（還原 95）；除息後未還原 96（還原 96≥95 會誤判秒填）
    const bars = [
      { timestamp: Date.parse('2025-07-18T05:30:00Z'), open: 95, high: 95.5, low: 94.8, close: 95, rawClose: 100, rawHigh: 100.5, volume: 1000 },
      { timestamp: Date.parse('2025-07-21T05:30:00Z'), open: 96, high: 96.5, low: 95.8, close: 96, rawClose: 96, rawHigh: 96.5, volume: 1000 },
      { timestamp: Date.parse('2025-07-22T05:30:00Z'), open: 96.2, high: 96.8, low: 96, close: 96.5, rawClose: 96.5, rawHigh: 96.8, volume: 1000 },
    ]
    const deps: DividendRecoveryDeps = {
      getHistory: async (sym: string) => (sym === '0056.TW' ? bars : []),
      getTwseDividendsInWindow: async () => makeDividends(),
      hasDb: () => true,
      todayStr: () => '2026-12-06',
      now: () => Date.parse('2026-12-06T02:00:00Z'),
    }
    const res = await getDividendRecovery('0056', 'close', 5, deps)
    expect(res.summary?.events[0]?.referencePrice).toBe(100)
    expect(res.summary?.filledCount).toBe(0)
    expect(res.summary?.events[0]?.status).toBe('ongoing')
  })

  it('未還原價判定 mode=high（#337/#338）：吃 rawHigh 而非還原 high', async () => {
    // 除息前未還原收盤 100；除息日還原 high 101（誤判秒填）、未還原 high 99 未達；
    // 次日未還原 high 100.5 才填息 → fillDays=1 證明判定吃 rawHigh。
    const bars = [
      { timestamp: Date.parse('2025-07-18T05:30:00Z'), open: 95, high: 95.5, low: 94.8, close: 95, rawClose: 100, rawHigh: 100.5, volume: 1000 },
      { timestamp: Date.parse('2025-07-21T05:30:00Z'), open: 96, high: 101, low: 95.8, close: 96, rawClose: 96, rawHigh: 99, volume: 1000 },
      { timestamp: Date.parse('2025-07-22T05:30:00Z'), open: 97, high: 101, low: 96, close: 97, rawClose: 97, rawHigh: 100.5, volume: 1000 },
    ]
    const deps: DividendRecoveryDeps = {
      getHistory: async (sym: string) => (sym === '0056.TW' ? bars : []),
      getTwseDividendsInWindow: async () => makeDividends(),
      hasDb: () => true,
      todayStr: () => '2026-12-06',
      now: () => Date.parse('2026-12-06T02:00:00Z'),
    }
    const res = await getDividendRecovery('0056', 'high', 5, deps)
    expect(res.summary?.events[0]?.referencePrice).toBe(100)
    expect(res.summary?.events[0]).toMatchObject({ filled: true, fillDays: 1 })
  })
})

describe('getDividendRecoveryBenchmark（#339 標竿池批次查詢、12 小時 SWR 快照）', () => {
  beforeEach(() => {
    clearDividendRecoveryCache()
  })

  /** 每檔皆有一筆已填息事件（fillDays=1）；009816 固定無除息紀錄。 */
  function makeBenchmarkDeps(nowMs: number, opts: { fail?: boolean; delayMs?: number } = {}) {
    let active = 0
    let maxActive = 0
    const getHistory = vi.fn(async (sym: string) => {
      active++
      maxActive = Math.max(maxActive, active)
      try {
        if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs))
        if (opts.fail) throw new Error('network timeout')
        const base = sym.replace(/\.TW$/, '')
        return POPULAR_ETF_POOL.includes(base) || base === '009816' ? makeBars() : []
      } finally {
        active--
      }
    })
    const getDivs = vi.fn(async (symbols: string[]) => {
      if (opts.fail) return []
      return symbols.flatMap((sym) =>
        sym === '009816'
          ? []
          : [{ id: 1, symbol: sym, ex_date: '2025-07-21', cash_dividend: 0.866, prev_close: 30, pay_date: null, updated_at: '' }],
      )
    })
    const deps: DividendRecoveryDeps = {
      getHistory,
      getTwseDividendsInWindow: getDivs,
      hasDb: () => !opts.fail,
      todayStr: () => '2026-12-06',
      now: () => nowMs,
    }
    return { deps, getHistory, getDivs, maxActive: () => maxActive }
  }

  it('popular-etf 池回傳 8 檔、皆有摘要與分位數；上游每檔各打一次', async () => {
    const t0 = Date.parse('2026-12-06T02:00:00Z')
    const { deps, getHistory, getDivs } = makeBenchmarkDeps(t0)
    const res = await getDividendRecoveryBenchmark({ pool: 'popular-etf', deps })
    expect(res.pool).toBe('popular-etf')
    expect(res.symbols).toEqual(POPULAR_ETF_POOL)
    expect(res.items).toHaveLength(8)
    for (const item of res.items) {
      expect(item.summary?.eventCount).toBe(1)
      expect(item.summary?.filledCount).toBe(1)
      expect(item.summary?.distribution).toEqual({ p25: 1, median: 1, p75: 1, maxFillDays: 1, maxDiscountDays: null })
      expect(item.summary?.conditionalProbabilities.fillWithin30Days).toBe(1)
    }
    expect(res.stale).toBeUndefined()
    expect(res.cachedAt).toBe('2026-12-06T02:00:00.000Z')
    expect(getHistory).toHaveBeenCalledTimes(8)
    expect(getDivs).toHaveBeenCalledTimes(8)
  })

  it('年限夾 6 年：標竿池 periodYears=10 時摘要 period 為 6', async () => {
    const t0 = Date.parse('2026-12-06T02:00:00Z')
    const { deps } = makeBenchmarkDeps(t0)
    const res = await getDividendRecoveryBenchmark({ pool: 'popular-etf', periodYears: 10, deps })
    expect(res.period).toBe(6)
    expect(res.items).toHaveLength(8)
    expect(res.items.every((it) => it.period === 6)).toBe(true)
  })

  it('12 小時內重查命中 SWR 快照、不重打上游', async () => {
    const t0 = Date.parse('2026-12-06T02:00:00Z')
    const { deps, getHistory, getDivs } = makeBenchmarkDeps(t0)
    await getDividendRecoveryBenchmark({ pool: 'popular-etf', deps })
    const later = makeBenchmarkDeps(t0 + 5 * 60 * 60 * 1000)
    const res = await getDividendRecoveryBenchmark({ pool: 'popular-etf', deps: later.deps })
    expect(res.stale).toBeUndefined()
    expect(res.cachedAt).toBe('2026-12-06T02:00:00.000Z')
    expect(later.getHistory).not.toHaveBeenCalled()
    expect(later.getDivs).not.toHaveBeenCalled()
    expect(getHistory).toHaveBeenCalledTimes(8)
    expect(getDivs).toHaveBeenCalledTimes(8)
  })

  it('自訂查詢：去重＋正規化，2 檔回 2 項；9 檔與未知池拋錯', async () => {
    const t0 = Date.parse('2026-12-06T02:00:00Z')
    const { deps } = makeBenchmarkDeps(t0)
    const res = await getDividendRecoveryBenchmark({ symbols: ['0056.tw', '00878', '0056'], deps })
    expect(res.pool).toBeNull()
    expect(res.symbols).toEqual(['0056', '00878'])
    expect(res.items).toHaveLength(2)

    const nine = ['0050', '0056', '006208', '00713', '00878', '00919', '00929', '00940', '2330']
    await expect(getDividendRecoveryBenchmark({ symbols: nine, deps })).rejects.toThrow('too many symbols')
    await expect(getDividendRecoveryBenchmark({ pool: 'no-such-pool', deps })).rejects.toThrow('unknown pool')
    await expect(getDividendRecoveryBenchmark({ symbols: ['not-a-symbol'], deps })).rejects.toThrow('no valid symbols')
  })

  it('不配息標的（#328）：009816 回傳 non_distributing 且不呈現填息統計', async () => {
    const t0 = Date.parse('2026-12-06T02:00:00Z')
    const { deps } = makeBenchmarkDeps(t0)
    const res = await getDividendRecoveryBenchmark({ symbols: ['009816', '0056'], deps })
    const item = res.items.find((it) => it.symbol === '009816')
    expect(item?.summary?.grade).toBe('non_distributing')
    expect(item?.summary?.eventCount).toBe(0)
    expect(item?.summary?.fillRate).toBeNull()
    expect(item?.summary?.distribution).toEqual({
      p25: null,
      median: null,
      p75: null,
      maxFillDays: null,
      maxDiscountDays: null,
    })
    expect(item?.summary?.conditionalProbabilities.fillWithin30Days).toBeNull()
  })

  it('批次並發不超過 8 檔且確實並行', async () => {
    const t0 = Date.parse('2026-12-06T02:00:00Z')
    const { deps, maxActive } = makeBenchmarkDeps(t0, { delayMs: 20 })
    const res = await getDividendRecoveryBenchmark({ pool: 'popular-etf', deps })
    expect(res.items).toHaveLength(8)
    expect(maxActive()).toBeLessThanOrEqual(8)
    expect(maxActive()).toBeGreaterThan(1)
  })

  it('快照過期（13 小時）且上游全數失敗時，降級回傳 24 小時內 last-good 快照並標 stale', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const t0 = Date.parse('2026-12-06T02:00:00Z')
      const { deps } = makeBenchmarkDeps(t0)
      const ok = await getDividendRecoveryBenchmark({ pool: 'popular-etf', deps })
      expect(ok.stale).toBeUndefined()

      const { deps: failDeps } = makeBenchmarkDeps(t0 + 13 * 60 * 60 * 1000, { fail: true })
      const stale = await getDividendRecoveryBenchmark({ pool: 'popular-etf', deps: failDeps })
      expect(stale.stale).toBe(true)
      expect(stale.cachedAt).toBe('2026-12-06T02:00:00.000Z')
      expect(stale.items).toHaveLength(8)
      expect(stale.items.every((it) => it.summary?.eventCount === 1)).toBe(true)
      expect(stale.degradedReason).toBeTruthy()
    } finally {
      errSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })
})
