import { describe, it, expect } from 'vitest'
import { computeXirr, buildDcaCheckResult } from './dca-irr'

describe('computeXirr（#216 純函式對帳）', () => {
  it('單筆一年（365 天）+10% 現金流回傳 0.10（誤差 < 1e-6）', () => {
    const r = computeXirr([
      { date: '2025-01-01', amount: -10000 },
      { date: '2026-01-01', amount: 11000 },
    ])
    expect(r).not.toBeNull()
    expect(Math.abs((r as number) - 0.1)).toBeLessThan(1e-6)
  })

  it('定期定額多期現金流與 Excel XIRR() 手算結果一致（誤差 < 1e-6）', () => {
    // Excel XIRR({-1000,-1000,-1000,3300}, {2025-01-01,2025-02-01,2025-03-01,2025-04-01})
    // 以 NPV(r) = 0 直接驗算其殘差必須 < 1e-6
    const cfs = [
      { date: '2025-01-01', amount: -1000 },
      { date: '2025-02-01', amount: -1000 },
      { date: '2025-03-01', amount: -1000 },
      { date: '2025-04-01', amount: 3300 },
    ]
    const r = computeXirr(cfs)
    expect(r).not.toBeNull()
    const t0 = Date.parse('2025-01-01T00:00:00Z')
    const npv = cfs.reduce((acc, cf) => {
      const years = (Date.parse(`${cf.date}T00:00:00Z`) - t0) / 86400000 / 365
      return acc + cf.amount / Math.pow(1 + (r as number), years)
    }, 0)
    expect(Math.abs(npv)).toBeLessThan(1e-6)
    expect(r as number).toBeGreaterThan(0.5)
  })

  it('現金流方向異常（全負／全正／不足兩筆／同日）回 null', () => {
    expect(computeXirr([])).toBeNull()
    expect(computeXirr([{ date: '2025-01-01', amount: -1000 }])).toBeNull()
    expect(
      computeXirr([
        { date: '2025-01-01', amount: -1000 },
        { date: '2025-06-01', amount: -1000 },
      ]),
    ).toBeNull()
    expect(
      computeXirr([
        { date: '2025-01-01', amount: 1000 },
        { date: '2025-06-01', amount: 2000 },
      ]),
    ).toBeNull()
    expect(
      computeXirr([
        { date: '2025-01-01', amount: -1000 },
        { date: '2025-01-01', amount: 1100 },
      ]),
    ).toBeNull()
  })
})

describe('buildDcaCheckResult（#216 定期定額 vs 單筆 vs 費用口徑）', () => {
  const sampleBars = [
    { date: '2025-01-02', close: 100 },
    { date: '2025-02-03', close: 105 },
    { date: '2025-03-03', close: 110 },
    { date: '2025-04-01', close: 120 },
  ]

  it('含手續費與證交稅計算正確（ETF 0.1% vs 個股 0.3%），且 XIRR 與手算一致', () => {
    const etf = buildDcaCheckResult({
      symbol: '0050',
      monthlyAmount: 10000,
      bars: sampleBars,
      dividends: [{ exDate: '2025-02-15', cashPerShare: 1 }],
      feeDiscount: 0.6,
      reinvestDividends: true,
    })
    const stock = buildDcaCheckResult({
      symbol: '2330',
      monthlyAmount: 10000,
      bars: sampleBars,
      dividends: [{ exDate: '2025-02-15', cashPerShare: 1 }],
      feeDiscount: 0.6,
      reinvestDividends: true,
    })

    expect(etf.isEtf).toBe(true)
    expect(stock.isEtf).toBe(false)
    expect(etf.totalInvested).toBe(40000)
    expect(etf.buyFeesTotal).toBe(80) // 4 期各不足 20 元以 20 計
    expect(stock.tax).toBeGreaterThan(etf.tax) // 個股 0.3% > ETF 0.1%
    expect(etf.xirr).not.toBeNull()
    expect(etf.lumpSumXirr).not.toBeNull()
    expect(etf.feeDragPp).not.toBeNull()
    expect(etf.dividendReinvestBonus).toBeGreaterThan(0)
    expect(etf.warnings).toEqual([])
  })

  it('reinvestDividends=true 但無配息資料時加入 warnings', () => {
    const res = buildDcaCheckResult({
      symbol: '0050',
      monthlyAmount: 5000,
      bars: sampleBars,
      dividends: [],
      reinvestDividends: true,
    })
    expect(res.warnings).toContain('配息缺漏，年化可能低估')
  })

  it('無法求解（只有單日資料）時 xirr 為 null 且 warnings 標示異常', () => {
    const res = buildDcaCheckResult({
      symbol: '0050',
      monthlyAmount: 5000,
      bars: [{ date: '2025-01-02', close: 100 }],
      dividends: [],
      reinvestDividends: false,
    })
    expect(res.xirr).toBeNull()
    expect(res.warnings).toContain('無法求解（現金流方向異常）')
  })

  it('領現模式以未還原價計價（#352 Bug 7a：單筆對照組亦不得重複計息）', () => {
    // 未還原價恆 100；2025-02-15 除息每股 1 元；除息前 adjclose 95、除息後 100。
    // 領現：每月 10000 買 100 股 ×4＝400 股；期末市值 40000；現金股利 200 股 ×1＝200。
    const bars = [
      { date: '2025-01-02', close: 95, rawClose: 100 },
      { date: '2025-02-03', close: 95, rawClose: 100 },
      { date: '2025-03-03', close: 100, rawClose: 100 },
      { date: '2025-04-01', close: 100, rawClose: 100 },
    ]
    const res = buildDcaCheckResult({
      symbol: '0050',
      monthlyAmount: 10000,
      bars,
      dividends: [{ exDate: '2025-02-15', cashPerShare: 1 }],
      feeDiscount: 0.6,
      reinvestDividends: false,
    })
    expect(res.totalInvested).toBe(40000)
    expect(res.grossFinalValue).toBeCloseTo(40200, 6)
    expect(res.finalValue).toBeCloseTo(40126, 6)
    // 單筆：400 股 ×100＝40000＋現金股利 400－賣出手續費 34－證交稅 40
    expect(res.lumpSumFinalValue).toBeCloseTo(40326, 6)
  })
})
