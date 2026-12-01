import { describe, expect, it } from 'vitest'
import { evaluateDividendRecovery, gradeForScore, type HistoricalBar } from './fill-dividend-recovery'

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

  it('評分邊界：gradeForScore', () => {
    expect(gradeForScore(90)).toBe('excellent')
    expect(gradeForScore(89.9)).toBe('steady')
    expect(gradeForScore(70)).toBe('steady')
    expect(gradeForScore(60)).toBe('average')
    expect(gradeForScore(59.9)).toBe('warning')
    expect(gradeForScore(null)).toBe('insufficient')
  })
})
