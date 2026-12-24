import { describe, expect, it } from 'vitest'
import { annualAfterTaxCashflow, breakevenYears, ETF_PRESETS, perPayoutNhi, periodResult, scenarioTable, swapCosts, type SwapInput } from './swap-calculator'
const base: SwapInput = { amount: 1000000, swapRatio: 0.5, feeDiscount: 0.6, targetYield: 0.09, targetPriceGrowth: 0.02, sourceExpectedReturn: 0.07, dividendTaxRate: 0.05, ratio54c: 0.6, payoutsPerYear: 4 }
describe('swap calculator #393/#400', () => {
  it('costs: sell tax 0.1% + two-side fees', () => {
    const c = swapCosts(base); expect(c.swapped).toBe(500000); expect(c.sellTax).toBe(500)
    expect(c.fees).toBeCloseTo(500000 * 0.001425 * 0.6 * 2)
  })
  it('NHI only when per-payout 54C >= 20000', () => {
    expect(perPayoutNhi(30000, 0.6)).toBe(0)
    expect(perPayoutNhi(40000, 0.6)).toBeCloseTo(24000 * 0.0211)
  })
  it('semiannual payouts trigger NHI sooner than quarterly', () => {
    const big = { ...base, amount: 1000000, swapRatio: 1 } // 半年配單次 54C 27,000 觸發 NHI；季配單次 13,500 未觸發
    expect(annualAfterTaxCashflow({ ...big, payoutsPerYear: 2 }))
      .toBeLessThan(annualAfterTaxCashflow({ ...big, payoutsPerYear: 4 }))
    expect(annualAfterTaxCashflow({ ...base, payoutsPerYear: 0, targetYield: 0 })).toBe(0)
  })
  it('higher index level compresses yield and cashflow', () => {
    expect(annualAfterTaxCashflow(base, 47000)).toBeLessThan(annualAfterTaxCashflow(base, 30000))
  })
  it('breakeven null when no net advantage', () => {
    expect(breakevenYears({ ...base, sourceExpectedReturn: 0.2 })).toBeNull()
    expect(breakevenYears(base)).toBeGreaterThan(0)
  })
  it('worked example numbers (#400)', () => {
    expect(swapCosts(base).total).toBeCloseTo(1355)
    expect(annualAfterTaxCashflow(base)).toBeCloseTo(43650)
    expect(periodResult(base, 5).netDiff).toBeCloseTo(91895)
    expect(periodResult(base, 5).cashflow).toBeCloseTo(218250)
    expect(periodResult(base, 10).netDiff).toBeCloseTo(18650 * 10 - 1355)
  })
  it('presets neutral: yield+growth = expected, payout frequency set', () => {
    for (const p of ETF_PRESETS) {
      expect(p.yieldPct + p.priceGrowthPct).toBeCloseTo(p.expectedReturnPct)
    }
    expect(ETF_PRESETS.find((p) => p.code === '0050')!.payoutsPerYear).toBe(2)
    expect(ETF_PRESETS.find((p) => p.code === '009816')!.payoutsPerYear).toBe(0)
  })
  it('scenario table 4x3x3', () => { expect(scenarioTable(base)).toHaveLength(36) })
})
