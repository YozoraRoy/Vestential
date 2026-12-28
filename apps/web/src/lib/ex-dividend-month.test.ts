import { describe, expect, it } from 'vitest'
import { parseMonthParam, shiftMonth, summarizeMonth, type MonthDividendRow } from './ex-dividend-month'

describe('parseMonthParam', () => {
  it('合法月份', () => {
    expect(parseMonthParam('2026-12')).toEqual({ year: 2026, month: 12, key: '2026-12' })
    expect(parseMonthParam('2027-03')!.month).toBe(3)
  })
  it('非法格式回 null', () => {
    for (const bad of ['2026-13', '2026-00', '2026-1', '26-01', 'abcd-ef', '2019-01', '2036-01', '']) {
      expect(parseMonthParam(bad)).toBeNull()
    }
  })
})

describe('shiftMonth', () => {
  it('跨年位移', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-06', 0)).toBe('2026-06')
  })
})

describe('summarizeMonth', () => {
  const rows: MonthDividendRow[] = [
    { symbol: '2330', exDate: '2026-12-10', cashDividend: 6, announced: true, payDate: null, lastBuyDate: '2026-12-09' },
    { symbol: '2317', exDate: '2026-12-10', cashDividend: 4, announced: true, payDate: null, lastBuyDate: '2026-12-09' },
    { symbol: '2412', exDate: '2026-12-18', cashDividend: 5, announced: true, payDate: null, lastBuyDate: '2026-12-17' },
  ]
  it('統計家數／平均／最高／除息日數', () => {
    const s = summarizeMonth(rows)
    expect(s.count).toBe(3)
    expect(s.avgCash).toBeCloseTo(5)
    expect(s.maxCash).toBe(6)
    expect(s.tradingDays).toBe(2)
  })
  it('待公告（0 元）不計入平均與最高', () => {
    const s = summarizeMonth([...rows, { symbol: '00919', exDate: '2027-01-16', cashDividend: 0, announced: false, payDate: null, lastBuyDate: '2027-01-15' }])
    expect(s.pendingCount).toBe(1)
    expect(s.announcedCount).toBe(3)
    expect(s.avgCash).toBeCloseTo(5)
    expect(s.maxCash).toBe(6)
  })
  it('空清單', () => {
    expect(summarizeMonth([])).toEqual({ count: 0, announcedCount: 0, pendingCount: 0, avgCash: null, maxCash: null, tradingDays: 0 })
  })
})
