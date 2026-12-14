import { describe, expect, it } from 'vitest'
import {
  evaluateDividendRecovery,
  gradeForScore,
  quantile,
  type HistoricalBar,
} from './fill-dividend-recovery'

/** 產生連續交易日 bars（以日期字串遞增模擬，跳過週末不影響索引邏輯）。 */
function barsFrom(closes: number[], start = '2026-01-05'): HistoricalBar[] {
  const out: HistoricalBar[] = []
  const d = new Date(`${start}T00:00:00Z`)
  for (const close of closes) {
    out.push({ date: d.toISOString().slice(0, 10), close })
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return out
}

describe('evaluateDividendRecovery', () => {
  it('當日秒填息：除息日收盤即回到基準價，fillDays=0', () => {
    const bars = barsFrom([100, 100, 101, 102])
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars)
    expect(s.eventCount).toBe(1)
    expect(s.events[0]).toMatchObject({ filled: true, fillDays: 0, referencePrice: 100 })
    expect(s.fillRate).toBe(1)
    expect(s.avgFillDays).toBe(0)
    expect(s.score).toBe(100)
    expect(s.grade).toBe('excellent')
  })

  it('數個交易日後填息：fillDays 為索引差', () => {
    const bars = barsFrom([100, 95, 96, 99, 100, 103])
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars)
    expect(s.events[0]).toMatchObject({ filled: true, fillDays: 3 })
    expect(s.avgFillDays).toBe(3)
  })

  it('下一次除息前未填息：被截斷且標記 censored、計為貼息', () => {
    // 第一次除息後一路下跌，第二次除息前仍未回到 100
    const bars = barsFrom([100, 90, 91, 92, 93, 94, 95, 96])
    const s = evaluateDividendRecovery(
      [
        { exDate: '2026-01-06', cashDividend: 5 },
        { exDate: '2026-01-12', cashDividend: 5 },
      ],
      bars,
    )
    expect(s.eventCount).toBe(2)
    expect(s.events[0]).toMatchObject({ filled: false, fillDays: null, censoredByNextEvent: true })
    expect(s.events[0]!.windowEndDate).toBe('2026-01-11')
    expect(s.fillRate).toBe(0.5) // 第二次除息基準 94，除息日 95 → 秒填
    // 評分：填息率 25＋速度 30（平均 0 天）＋近期穩定 10（近 2 次填息率 0.5）＝65
    expect(s.score).toBe(65)
    expect(s.grade).toBe('average')
  })

  it('雙軌：high 模式以盤中最高價判定，可比 close 更早填息', () => {
    const bars: HistoricalBar[] = [
      { date: '2026-01-05', close: 100 },
      { date: '2026-01-06', close: 96, high: 99 },
      { date: '2026-01-07', close: 97, high: 100 },
      { date: '2026-01-08', close: 101, high: 101 },
    ]
    const byClose = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars, { mode: 'close' })
    const byHigh = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars, { mode: 'high' })
    expect(byClose.events[0]!.fillDays).toBe(2)
    expect(byHigh.events[0]!.fillDays).toBe(1)
  })

  it('觀測窗上限 250 交易日：超過視為貼息', () => {
    const closes = [100, ...Array.from({ length: 300 }, () => 90)]
    const bars = barsFrom(closes)
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars, { maxWindowDays: 250 })
    expect(s.events[0]!.filled).toBe(false)
    // 觀測窗為除息日起 250 根 bars
    expect(s.events[0]!.windowEndDate).toBe(bars[250]!.date)
  })

  it('無除息資料：空摘要、score null、grade insufficient', () => {
    const s = evaluateDividendRecovery([], barsFrom([100, 101]))
    expect(s).toMatchObject({ eventCount: 0, filledCount: 0, fillRate: null, score: null, grade: 'insufficient' })
    expect(s.events).toEqual([])
  })

  it('無 K 線資料不崩潰', () => {
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], [])
    expect(s.eventCount).toBe(0)
    expect(s.score).toBeNull()
  })

  it('重複除息日去重、亂序輸入自動排序', () => {
    const bars = barsFrom([100, 100, 100, 100])
    const s = evaluateDividendRecovery(
      [
        { exDate: '2026-01-06', cashDividend: 5 },
        { exDate: '2026-01-06', cashDividend: 5 },
      ],
      bars,
    )
    expect(s.eventCount).toBe(1)
  })

  it('#275 秒填息新欄位：status=filled、fillRatio=1、無回撤', () => {
    const bars = barsFrom([100, 100, 101, 102])
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars)
    expect(s.events[0]).toMatchObject({ status: 'filled', fillRatio: 1, maxDrawdownRate: 0, elapsedDays: 0 })
    expect(s.worstDrawdownRate).toBe(0)
    expect(s.periodYears).toBeNull()
  })

  it('#275 深度貼息：最大回撤 -20%、被下一次除息截斷為 discount', () => {
    // 基準 100 → 除息後最低跌至 80（-20%），下一次除息前未回補
    const bars = barsFrom([100, 95, 80, 85, 90, 92, 98, 101])
    const s = evaluateDividendRecovery(
      [
        { exDate: '2026-01-06', cashDividend: 5 },
        { exDate: '2026-01-12', cashDividend: 5 },
      ],
      bars,
    )
    expect(s.events[0]).toMatchObject({ status: 'discount', maxDrawdownRate: -0.2, filled: false })
    expect(s.worstDrawdownRate).toBe(-0.2)
  })

  it('#275 進行中：最新除息未填息且資料未達窗上限 → ongoing、fillRatio 60%', () => {
    // 基準 100、除息日收盤 90（缺口 10），最新收盤 96 → 回補 (96-90)/10 = 60%
    const bars = barsFrom([100, 90, 93, 96])
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars)
    expect(s.events[0]).toMatchObject({ status: 'ongoing', fillRatio: 0.6, elapsedDays: 2, filled: false })
    expect(s.events[0]!.maxDrawdownRate).toBe(-0.1)
  })

  it('#275 觀測窗 250 日完整觀測仍未填息 → discount（非 ongoing）', () => {
    const closes = [100, ...Array.from({ length: 300 }, () => 90)]
    const bars = barsFrom(closes)
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars, { maxWindowDays: 250 })
    expect(s.events[0]).toMatchObject({ status: 'discount', fillRatio: 0, maxDrawdownRate: -0.1 })
  })

  it('#275 已填息事件的回撤僅計至填息日：填息後再跌不列入', () => {
    // 除息後先小跌至 97、第 3 日填息，之後跌到 80 不應影響本事件回撤
    const bars = barsFrom([100, 97, 99, 100, 80, 81])
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars)
    expect(s.events[0]).toMatchObject({ status: 'filled', fillDays: 2, maxDrawdownRate: -0.03 })
  })

  it('#275 多期聚合：periodYears 以最後一根 K 線為錨過濾事件並重算摘要', () => {
    // 約 5.2 年的日 K（全 100 元，事件皆當日填息）；錨點約 2026-03
    const bars = barsFrom(Array.from({ length: 1900 }, () => 100), '2021-01-04')
    const events = [
      { exDate: '2021-06-01', cashDividend: 5 },
      { exDate: '2025-06-02', cashDividend: 5 },
    ]
    const all = evaluateDividendRecovery(events, bars)
    expect(all.periodYears).toBeNull()
    expect(all.eventCount).toBe(2)
    const five = evaluateDividendRecovery(events, bars, { periodYears: 5 })
    expect(five.periodYears).toBe(5)
    expect(five.eventCount).toBe(2) // cutoff 約 2021-03，2021-06 事件仍在窗內
    const three = evaluateDividendRecovery(events, bars, { periodYears: 3 })
    expect(three.periodYears).toBe(3)
    expect(three.eventCount).toBe(1) // cutoff 約 2023-03，僅 2025 事件
    expect(three.events[0]!.exDate).toBe('2025-06-02')
    expect(three.fillRate).toBe(1)
  })

  it('評分邊界：gradeForScore', () => {
    expect(gradeForScore(90)).toBe('excellent')
    expect(gradeForScore(89.9)).toBe('steady')
    expect(gradeForScore(70)).toBe('steady')
    expect(gradeForScore(60)).toBe('average')
    expect(gradeForScore(59.9)).toBe('warning')
    expect(gradeForScore(null)).toBe('insufficient')
  })
})

describe('#339 回測統計擴充：分位數、條件機率、進行中摘要', () => {
  it('quantile：線性內插，空陣列為 null，p=0.5 等同既有中位數定義', () => {
    expect(quantile([], 0.5)).toBeNull()
    expect(quantile([5], 0.25)).toBe(5)
    expect(quantile([0, 10], 0.5)).toBe(5)
    expect(quantile([0, 2, 4, 10], 0.25)).toBe(1.5)
    expect(quantile([0, 2, 4, 10], 0.5)).toBe(3)
    expect(quantile([0, 2, 4, 10], 0.75)).toBe(5.5)
  })

  it('分位數：填息天數 [0, 2, 4, 10] → P25 1.5／中位數 3／P75 5.5，P25 ≤ 中位數 ≤ P75', () => {
    // 4 筆事件，基準皆 100：01-06 秒填、01-07 兩日填、01-10 四日填、01-15 十日填
    const closes = [100, 100, 95, 96, 100, 90, 92, 94, 96, 100, ...Array.from({ length: 10 }, () => 90), 100]
    const bars = barsFrom(closes)
    const s = evaluateDividendRecovery(
      [
        { exDate: '2026-01-06', cashDividend: 5 },
        { exDate: '2026-01-07', cashDividend: 5 },
        { exDate: '2026-01-10', cashDividend: 5 },
        { exDate: '2026-01-15', cashDividend: 5 },
      ],
      bars,
    )
    expect(s.events.map((e) => e.fillDays)).toEqual([0, 2, 4, 10])
    expect(s.distribution).toEqual({ p25: 1.5, median: 3, p75: 5.5, maxFillDays: 10, maxDiscountDays: null })
    expect(s.distribution.p25).toBeLessThanOrEqual(s.distribution.median!)
    expect(s.distribution.median).toBeLessThanOrEqual(s.distribution.p75!)
    expect(s.medianFillDays).toBe(s.distribution.median)
    expect(s.conditionalProbabilities).toEqual({
      fillWithin30Days: 1,
      fillWithin60Days: 1,
      fillWithin90Days: 1,
      fillWithin30DaysGivenFilled: 1,
      fillWithin60DaysGivenFilled: 1,
      fillWithin90DaysGivenFilled: 1,
    })
    expect(s.worstDrawdownRate).toBe(-0.1)
    expect(s.ongoingCount).toBe(0)
    expect(s.latestOngoing).toBeNull()
  })

  it('條件機率與最長貼息：填息 [0, 45]＋2 筆貼息逾期（maxWindowDays=60）', () => {
    // idx0-1：100；ev2 於 idx2 除息、idx47 回補（45 天）；ev3／ev4 各觀測滿 60 日未填息
    const closes = [
      100,
      100,
      ...Array.from({ length: 45 }, () => 90),
      100,
      ...Array.from({ length: 60 }, () => 90),
      ...Array.from({ length: 60 }, () => 85),
    ]
    const bars = barsFrom(closes)
    const s = evaluateDividendRecovery(
      [
        { exDate: '2026-01-06', cashDividend: 5 },
        { exDate: '2026-01-07', cashDividend: 5 },
        { exDate: '2026-02-22', cashDividend: 5 },
        { exDate: '2026-04-23', cashDividend: 5 },
      ],
      bars,
      { maxWindowDays: 60 },
    )
    expect(s.events.map((e) => e.fillDays)).toEqual([0, 45, null, null])
    expect(s.events.map((e) => e.status)).toEqual(['filled', 'filled', 'discount', 'discount'])
    expect(s.distribution).toEqual({ p25: 11.25, median: 22.5, p75: 33.75, maxFillDays: 45, maxDiscountDays: 59 })
    expect(s.conditionalProbabilities).toEqual({
      fillWithin30Days: 0.25, // 1/4 事件於 30 天內填息
      fillWithin60Days: 0.5, // 2/4
      fillWithin90Days: 0.5, // 2/4
      fillWithin30DaysGivenFilled: 0.5, // 1/2 已填息事件於 30 天內填息
      fillWithin60DaysGivenFilled: 1,
      fillWithin90DaysGivenFilled: 1,
    })
    expect(s.events[3]).toMatchObject({ maxDrawdownRate: -0.0556, elapsedDays: 59 })
    expect(s.worstDrawdownRate).toBe(-0.1)
    expect(s.ongoingCount).toBe(0)
    expect(s.latestOngoing).toBeNull()
  })

  it('進行中摘要：唯一 ongoing 事件時 latestOngoing 帶回補進度與已歷天數；條件機率分母為零時為 null', () => {
    const bars = barsFrom([100, 90, 93, 96])
    const s = evaluateDividendRecovery([{ exDate: '2026-01-06', cashDividend: 5 }], bars)
    expect(s.ongoingCount).toBe(1)
    expect(s.latestOngoing).toEqual({ exDate: '2026-01-06', fillRatio: 0.6, elapsedDays: 2, maxDrawdownRate: -0.1 })
    expect(s.distribution).toEqual({ p25: null, median: null, p75: null, maxFillDays: null, maxDiscountDays: null })
    expect(s.conditionalProbabilities.fillWithin30Days).toBeNull() // ongoing 不入分母，已結案為 0
    expect(s.fillRate).toBeNull()
    expect(s.conditionalProbabilities.fillWithin30DaysGivenFilled).toBeNull()
    expect(s.conditionalProbabilities.fillWithin60DaysGivenFilled).toBeNull()
    expect(s.conditionalProbabilities.fillWithin90DaysGivenFilled).toBeNull()
  })

  it('無事件：分位數／條件機率全 null、進行中摘要為空', () => {
    const s = evaluateDividendRecovery([], barsFrom([100, 101]))
    expect(s.distribution).toEqual({ p25: null, median: null, p75: null, maxFillDays: null, maxDiscountDays: null })
    expect(s.conditionalProbabilities).toEqual({
      fillWithin30Days: null,
      fillWithin60Days: null,
      fillWithin90Days: null,
      fillWithin30DaysGivenFilled: null,
      fillWithin60DaysGivenFilled: null,
      fillWithin90DaysGivenFilled: null,
    })
    expect(s.ongoingCount).toBe(0)
    expect(s.latestOngoing).toBeNull()
  })
})
