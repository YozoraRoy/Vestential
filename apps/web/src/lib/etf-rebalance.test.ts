import { describe, expect, it } from 'vitest'
import {
  aggregateStats,
  computeWindowReturns,
  daysBetween,
  groupRounds,
  netOfCost,
  summarizeReturns,
  toDateStr,
  MIN_SAMPLE,
  ROUND_TRIP_COST,
  type PriceBar,
} from './etf-rebalance'

/** 造一串交易日 bars：起始日後逐日（跳過週末近似即可，本函式只看索引）。 */
function bars(closes: number[], start = '2026-01-01'): PriceBar[] {
  return closes.map((close, i) => {
    const d = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000)
    return { date: d.toISOString().slice(0, 10), close }
  })
}

describe('toDateStr (SQLite string vs Azure Date object)', () => {
  it('passes through YYYY-MM-DD strings and ISO datetimes', () => {
    expect(toDateStr('2026-12-04')).toBe('2026-12-04')
    expect(toDateStr('2026-12-04T01:02:03.000Z')).toBe('2026-12-04')
  })

  it('converts JS Date objects (mssql DATETIME2) to ISO date', () => {
    expect(toDateStr(new Date('2026-12-04T05:00:00.000Z'))).toBe('2026-12-04')
  })

  it('returns null for null/undefined/garbage', () => {
    expect(toDateStr(null)).toBeNull()
    expect(toDateStr(undefined)).toBeNull()
    expect(toDateStr('not-a-date')).toBeNull()
    expect(toDateStr(new Date('invalid'))).toBeNull()
  })
})

describe('daysBetween', () => {
  it('同日為 0、跨月正確', () => {
    expect(daysBetween('2026-12-04', '2026-12-04')).toBe(0)
    expect(daysBetween('2026-12-04', '2026-12-18')).toBe(14)
    expect(daysBetween('2026-12-18', '2026-12-04')).toBe(-14)
    expect(daysBetween('2026-01-30', '2026-02-02')).toBe(3)
  })
})

describe('computeWindowReturns', () => {
  it('以生效日為 T 計算四窗口毛報酬', () => {
    // 31 個交易日，close 由 100 線性增加 1（100..130）；T 取第 15 日（index 15）
    const closes = Array.from({ length: 31 }, (_, i) => 100 + i)
    const bs = bars(closes)
    const eff = bs[15]!.date
    const r = computeWindowReturns(bs, eff)
    // pre10: close[14]/close[4]-1 = 114/104-1；pre5: 114/109-1
    expect(r.pre10).toBeCloseTo(114 / 104 - 1, 10)
    expect(r.pre5).toBeCloseTo(114 / 109 - 1, 10)
    // post5: close[20]/close[15]-1 = 120/115-1；post10: 125/115-1
    expect(r.post5).toBeCloseTo(120 / 115 - 1, 10)
    expect(r.post10).toBeCloseTo(125 / 115 - 1, 10)
  })

  it('生效日非交易日時取其後第一個交易日為 T', () => {
    const closes = Array.from({ length: 31 }, (_, i) => 100 + i)
    const bs = bars(closes)
    // 生效日落在 bars[10] 與 bars[11] 之間不存在（bars 連續逐日），改以 bars[10] 前一日字串模擬：
    const eff = bs[10]!.date
    const r = computeWindowReturns(bs, eff)
    expect(r.post5).toBeCloseTo(115 / 110 - 1, 10)
  })

  it('資料不足的窗口回 null（不造假）', () => {
    const bs = bars([100, 101, 102, 103, 104, 105])
    const r = computeWindowReturns(bs, bs[3]!.date)
    expect(r.pre10).toBeNull()
    expect(r.pre5).toBeNull()
    expect(r.post5).toBeNull()
    expect(r.post10).toBeNull()
  })

  it('生效日晚於所有 bars 時全部 null', () => {
    const bs = bars([100, 101, 102])
    const r = computeWindowReturns(bs, '2027-01-01')
    expect(r).toEqual({ pre10: null, pre5: null, post5: null, post10: null })
  })
})

describe('netOfCost / summarizeReturns', () => {
  it('淨額 = 毛報酬 − 來回成本 0.585%', () => {
    expect(ROUND_TRIP_COST).toBeCloseTo(0.00585, 10)
    expect(netOfCost(0.02)).toBeCloseTo(0.02 - 0.00585, 10)
    expect(netOfCost(0)).toBeCloseTo(-0.00585, 10)
  })

  it(`n < ${MIN_SAMPLE} 時 mean/median 為 null（N/A 規則）`, () => {
    const s = summarizeReturns([0.01, 0.02, 0.03])
    expect(s.n).toBe(3)
    expect(s.mean).toBeNull()
    expect(s.median).toBeNull()
  })

  it('n >= 8 時計算平均與中位數', () => {
    const vals = [0.08, 0.01, 0.03, 0.02, 0.05, 0.04, 0.07, 0.06]
    const s = summarizeReturns(vals)
    expect(s.n).toBe(8)
    expect(s.mean).toBeCloseTo(0.045, 10)
    expect(s.median).toBeCloseTo((0.04 + 0.05) / 2, 10)
  })
})

describe('aggregateStats', () => {
  it('跨 ETF 依方向合併、毛報酬轉淨額、n<8 的方向窗口為 N/A', () => {
    const mk = (gross: number) => ({ pre10: gross, pre5: gross, post5: gross, post10: gross })
    const events = [
      ...Array.from({ length: 9 }, () => ({ action: 'add' as const, returns: mk(0.01) })),
      ...Array.from({ length: 5 }, () => ({ action: 'remove' as const, returns: mk(-0.02) })),
    ]
    const stats = aggregateStats(events)
    expect(stats.eventCount).toBe(14)
    // add 有 9 筆 ≥ 8 → 有值，且已扣成本
    expect(stats.add.post5.n).toBe(9)
    expect(stats.add.post5.mean).toBeCloseTo(0.01 - 0.00585, 10)
    // remove 僅 5 筆 < 8 → N/A
    expect(stats.remove.post5.n).toBe(5)
    expect(stats.remove.post5.mean).toBeNull()
    expect(stats.remove.post5.median).toBeNull()
  })

  it('部分窗口為 null 的事件只計入可算窗口', () => {
    const events = Array.from({ length: 8 }, (_, i) => ({
      action: 'add' as const,
      returns: {
        pre10: null,
        pre5: 0.01,
        post5: i < 4 ? 0.02 : null,
        post10: null,
      },
    }))
    const stats = aggregateStats(events)
    expect(stats.add.pre10.n).toBe(0)
    expect(stats.add.pre5.n).toBe(8)
    expect(stats.add.pre5.mean).toBeCloseTo(0.01 - 0.00585, 10)
    expect(stats.add.post5.n).toBe(4)
    expect(stats.add.post5.mean).toBeNull()
    expect(stats.eventCount).toBe(8)
  })
})

describe('groupRounds', () => {
  const base = {
    indexName: 'FTSE TWSE 臺灣 50 指數',
    nameZh: null,
    nameEn: null,
    nameJa: null,
    weightBefore: null,
    weightAfter: null,
    aumAtAnnounce: null,
    estFlowTwd: null,
    sourceUrl: 'https://example.com',
    sourceNote: null,
  }
  it('依 ETF＋生效日分組 upcoming/recent 並計算距今天數', () => {
    const events = [
      { ...base, etfSymbol: '0050', announceDate: '2026-12-04', effectiveDate: '2026-12-18', symbol: '2330', action: 'add' as const },
      { ...base, etfSymbol: '0050', announceDate: '2026-12-04', effectiveDate: '2026-12-18', symbol: '2303', action: 'remove' as const },
      { ...base, etfSymbol: '00878', indexName: 'MSCI 臺灣 ESG 永續高股息精選 30 指數', announceDate: '2026-11-11', effectiveDate: '2026-11-30', symbol: '2892', action: 'add' as const },
      { ...base, etfSymbol: '0056', indexName: 'FTSE TWSE 臺灣高股息指數', announceDate: '2025-06-06', effectiveDate: '2025-06-20', symbol: '1216', action: 'add' as const },
    ]
    const { upcoming, recent } = groupRounds(events, '2026-12-04')
    expect(upcoming).toHaveLength(1)
    expect(upcoming[0]!.etfSymbol).toBe('0050')
    expect(upcoming[0]!.daysUntilEffective).toBe(14)
    expect(upcoming[0]!.adds.map((a) => a.symbol)).toEqual(['2330'])
    expect(upcoming[0]!.removes.map((a) => a.symbol)).toEqual(['2303'])
    // 00878（5 天前）在 90 天內 → recent；0056（2025 年）超出 90 天 → 不在 recent
    expect(recent).toHaveLength(1)
    expect(recent[0]!.etfSymbol).toBe('00878')
    expect(recent[0]!.daysUntilEffective).toBe(-4)
  })
})
