import { describe, expect, it } from 'vitest'
import { annualAfterTaxCashflow, breakevenYears, quarterlyNhi, scenarioTable, swapCosts, type SwapInput } from './swap-calculator'
const base: SwapInput = { amount: 1000000, swapRatio: 0.5, feeDiscount: 0.6, yieldAt40k: 0.09, priceGrowth0056: 0.02, expectedReturn009816: 0.07, dividendTaxRate: 0.05, ratio54c: 0.6 }
describe('swap calculator #393', () => {
  it('costs: sell tax 0.1% + two-side fees', () => {
    const c = swapCosts(base); expect(c.swapped).toBe(500000); expect(c.sellTax).toBe(500)
    expect(c.fees).toBeCloseTo(500000 * 0.001425 * 0.6 * 2)
  })
  it('NHI only when quarterly 54C >= 20000', () => {
    expect(quarterlyNhi(30000, 0.6)).toBe(0)
    expect(quarterlyNhi(40000, 0.6)).toBeCloseTo(24000 * 0.0211)
  })
  it('higher index level compresses yield and cashflow', () => {
    expect(annualAfterTaxCashflow(base, 47000)).toBeLessThan(annualAfterTaxCashflow(base, 30000))
  })
  it('breakeven null when no net advantage', () => {
    expect(breakevenYears({ ...base, expectedReturn009816: 0.2 })).toBeNull()
    expect(breakevenYears(base)).toBeGreaterThan(0)
  })
  it('scenario table 4x3x3', () => { expect(scenarioTable(base)).toHaveLength(36) })
})
