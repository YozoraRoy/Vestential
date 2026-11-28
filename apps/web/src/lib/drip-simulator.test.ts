import { describe, expect, it } from 'vitest'
import { simulateDrip } from './drip-simulator'

describe('simulateDrip (Issue #138 DRIP 複利試算器)', () => {
  it('1 年期與 0 成長、0 稅情境計算正確', () => {
    const res = simulateDrip({
      initialCapital: 100_000,
      annualContribution: 0,
      initialYieldPct: 5,
      dividendGrowthPct: 0,
      years: 1,
      taxMode: 'none',
      includeNhiSurcharge: false,
    })
    expect(res.rows).toHaveLength(1)
    expect(res.drip.finalTotalWealth).toBe(105_000)
    expect(res.cashOnly.finalTotalWealth).toBe(105_000)
    expect(res.wealthGap).toBe(0)
  })

  it('20 年期 DRIP 再投入複利顯著優於現金落袋', () => {
    const res = simulateDrip({
      initialCapital: 500_000,
      annualContribution: 120_000,
      initialYieldPct: 5,
      dividendGrowthPct: 2,
      years: 20,
      taxMode: 'none',
      includeNhiSurcharge: false,
    })
    expect(res.rows).toHaveLength(20)
    expect(res.drip.finalTotalWealth).toBeGreaterThan(res.cashOnly.finalTotalWealth)
    expect(res.wealthGap).toBeGreaterThan(0)
  })

  it('二代健保補充保費門檻上下界（19,999 vs 20,000）', () => {
    const under = simulateDrip({
      initialCapital: 399_980,
      annualContribution: 0,
      initialYieldPct: 5, // 19,999 元
      dividendGrowthPct: 0,
      years: 1,
      taxMode: 'none',
      includeNhiSurcharge: true,
    })
    expect(under.drip.totalTaxAndNhi).toBe(0)

    const over = simulateDrip({
      initialCapital: 400_000,
      annualContribution: 0,
      initialYieldPct: 5, // 20,000 元
      dividendGrowthPct: 0,
      years: 1,
      taxMode: 'none',
      includeNhiSurcharge: true,
    })
    expect(over.drip.totalTaxAndNhi).toBe(Math.round(20_000 * 0.0211))
  })

  it('50 年期封頂與稅制切換（separate vs combined）正常運作', () => {
    const sep = simulateDrip({
      initialCapital: 1_000_000,
      annualContribution: 100_000,
      initialYieldPct: 6,
      dividendGrowthPct: 0,
      years: 60, // 應夾在 50
      taxMode: 'separate',
      includeNhiSurcharge: true,
    })
    const comb = simulateDrip({
      initialCapital: 1_000_000,
      annualContribution: 100_000,
      initialYieldPct: 6,
      dividendGrowthPct: 0,
      years: 50,
      taxMode: 'combined',
      includeNhiSurcharge: true,
    })
    expect(sep.rows).toHaveLength(50)
    expect(comb.drip.finalTotalWealth).toBeGreaterThan(sep.drip.finalTotalWealth)
  })
})
