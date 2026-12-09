import { describe, expect, it } from 'vitest'
import {
  buildBenchmarkScatter,
  buildFillDaysHistogram,
  classifyDrawdownAlert,
  type BenchmarkScatterPoint,
} from './dividend-recovery-viz'
import type { DividendRecoveryEventResult, DividendRecoverySummary } from './fill-dividend-recovery'
import type { DividendRecoveryResult } from './dividend-recovery-data'

function makeEvent(over: Partial<DividendRecoveryEventResult> & { exDate: string }): DividendRecoveryEventResult {
  return {
    cashDividend: 1,
    referencePrice: 30,
    filled: true,
    fillDays: 1,
    windowEndDate: over.exDate,
    censoredByNextEvent: false,
    status: 'filled',
    maxDrawdownRate: 0,
    fillRatio: 1,
    elapsedDays: 1,
    ...over,
  }
}

function makeSummary(over: Partial<DividendRecoverySummary>): DividendRecoverySummary {
  return {
    eventCount: 10,
    filledCount: 9,
    fillRate: 0.9,
    avgFillDays: 2,
    medianFillDays: 1,
    score: 80,
    grade: 'steady',
    gradeLabel: '平穩填息',
    worstDrawdownRate: -0.04,
    distribution: { p25: 0, median: 1, p75: 4, maxFillDays: 10, maxDiscountDays: null },
    conditionalProbabilities: {
      fillWithin30Days: 0.9,
      fillWithin60Days: 0.9,
      fillWithin90Days: 0.9,
      fillWithin30DaysGivenFilled: 1,
      fillWithin60DaysGivenFilled: 1,
      fillWithin90DaysGivenFilled: 1,
    },
    ongoingCount: 0,
    latestOngoing: null,
    periodYears: 5,
    events: [],
    ...over,
  }
}

function makeItem(symbol: string, summary: DividendRecoverySummary | null): DividendRecoveryResult {
  return { symbol, mode: 'close', period: 5, summary }
}

describe('buildFillDaysHistogram（#340 雷達分佈條）', () => {
  it('已填息事件依天數落桶；貼息／進行中事件另計不入桶', () => {
    const events = [
      makeEvent({ exDate: '2025-01-02', fillDays: 0 }),
      makeEvent({ exDate: '2025-04-02', fillDays: 1 }),
      makeEvent({ exDate: '2025-07-02', fillDays: 3 }),
      makeEvent({ exDate: '2025-10-02', fillDays: 7 }),
      makeEvent({ exDate: '2026-01-02', fillDays: 25 }),
      makeEvent({ exDate: '2026-04-02', fillDays: 45 }),
      makeEvent({ exDate: '2026-07-02', fillDays: 120 }),
      makeEvent({ exDate: '2026-10-02', status: 'discount', filled: false, fillDays: null, fillRatio: 0.2, elapsedDays: 60 }),
      makeEvent({ exDate: '2026-11-02', status: 'ongoing', filled: false, fillDays: null, fillRatio: 0.5, elapsedDays: 5 }),
    ]
    const { buckets, filledCount, discountCount, ongoingCount } = buildFillDaysHistogram(events)
    expect(filledCount).toBe(7)
    expect(discountCount).toBe(1)
    expect(ongoingCount).toBe(1)
    // 桶界：[0]、[1–4]、[5–9]、[10–29]、[30–59]、[60–89]、[90+]
    expect(buckets.map((b) => b.count)).toEqual([1, 2, 1, 1, 1, 0, 1])
    expect(buckets[0]).toEqual({ min: 0, max: 0, count: 1 })
    expect(buckets[6]).toEqual({ min: 90, max: null, count: 1 })
  })

  it('空事件回傳全零桶', () => {
    const res = buildFillDaysHistogram([])
    expect(res.filledCount).toBe(0)
    expect(res.buckets).toHaveLength(7)
    expect(res.buckets.every((b) => b.count === 0)).toBe(true)
  })
})

describe('classifyDrawdownAlert（#340 貼息回撤警示）', () => {
  it('分級邊界：無回撤／-3%／-7%／-15%', () => {
    expect(classifyDrawdownAlert(null)).toBe('none')
    expect(classifyDrawdownAlert(0)).toBe('none')
    expect(classifyDrawdownAlert(-0.03)).toBe('low')
    expect(classifyDrawdownAlert(-0.07)).toBe('watch')
    expect(classifyDrawdownAlert(-0.15)).toBe('high')
    expect(classifyDrawdownAlert(-0.1)).toBe('high')
  })
})

describe('buildBenchmarkScatter（#340 標竿對比地圖）', () => {
  function scatterItems(): DividendRecoveryResult[] {
    return [
      makeItem('0056', makeSummary({ fillRate: 0.93, avgFillDays: 1, score: 92, grade: 'excellent' })),
      makeItem('00878', makeSummary({ fillRate: 0.9, avgFillDays: 2, score: 88, grade: 'steady' })),
      makeItem('00919', makeSummary({ fillRate: 0.85, avgFillDays: 8, score: 75, grade: 'steady' })),
      makeItem('00929', makeSummary({ fillRate: 0.7, avgFillDays: 1, score: 60, grade: 'average' })),
    ]
  }

  it('象限以池中位數切分：高勝率＋快＝star、高勝率＋慢＝steady、低勝率＋快＝fast、低勝率＋慢＝lagging', () => {
    const { points, medianFillRate, medianAvgFillDays } = buildBenchmarkScatter(scatterItems())
    // 填息率中位數＝(0.85+0.9)/2＝0.875；平均天數中位數＝(1+2)/2＝1.5
    expect(medianFillRate).toBeCloseTo(0.875)
    expect(medianAvgFillDays).toBeCloseTo(1.5)
    const bySymbol = new Map(points.map((p: BenchmarkScatterPoint) => [p.symbol, p]))
    expect(bySymbol.get('0056')?.quadrant).toBe('star')
    expect(bySymbol.get('00878')?.quadrant).toBe('steady')
    expect(bySymbol.get('00919')?.quadrant).toBe('lagging')
    expect(bySymbol.get('00929')?.quadrant).toBe('fast')
  })

  it('排名依 score 高→低；同分以填息率高者先', () => {
    const { points } = buildBenchmarkScatter(scatterItems())
    expect(points.map((p) => p.symbol)).toEqual(['0056', '00878', '00919', '00929'])
    expect(points.map((p) => p.rank)).toEqual([1, 2, 3, 4])
  })

  it('不配息標的不進散佈圖，列入 excluded 並標 reason；無統計者亦排除', () => {
    const items = [
      ...scatterItems(),
      makeItem(
        '009816',
        makeSummary({
          eventCount: 0,
          filledCount: 0,
          fillRate: null,
          avgFillDays: null,
          medianFillDays: null,
          score: null,
          grade: 'non_distributing',
          gradeLabel: '不配息',
          worstDrawdownRate: null,
          distribution: { p25: null, median: null, p75: null, maxFillDays: null, maxDiscountDays: null },
          conditionalProbabilities: {
            fillWithin30Days: null,
            fillWithin60Days: null,
            fillWithin90Days: null,
            fillWithin30DaysGivenFilled: null,
            fillWithin60DaysGivenFilled: null,
            fillWithin90DaysGivenFilled: null,
          },
        }),
      ),
      makeItem('9999', null),
    ]
    const { points, excluded } = buildBenchmarkScatter(items)
    expect(points.map((p) => p.symbol)).not.toContain('009816')
    expect(points.map((p) => p.symbol)).not.toContain('9999')
    expect(excluded).toEqual([
      { symbol: '009816', reason: 'non_distributing' },
      { symbol: '9999', reason: 'insufficient' },
    ])
  })

  it('空池回傳空點與 null 中位數', () => {
    const res = buildBenchmarkScatter([])
    expect(res.points).toEqual([])
    expect(res.medianFillRate).toBeNull()
    expect(res.medianAvgFillDays).toBeNull()
    expect(res.excluded).toEqual([])
  })
})
