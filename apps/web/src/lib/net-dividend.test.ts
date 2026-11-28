import { describe, expect, it } from 'vitest'
import { calcNetDividendYield } from './net-dividend'

describe('calcNetDividendYield (Issue #178 台股股利稅後實拿試算)', () => {
  it('二代健保補充保費門檻邊界：19999 / 20000 / 20001', () => {
    const under = calcNetDividendYield({
      shares: 19999,
      grossDivPerShare: 1,
      price: 20,
      taxScenario: 'combined',
    })
    expect(under.singlePaymentTriggered).toBe(false)
    expect(under.surchargeAmount).toBe(0)

    const exact = calcNetDividendYield({
      shares: 20000,
      grossDivPerShare: 1,
      price: 20,
      taxScenario: 'combined',
    })
    expect(exact.singlePaymentTriggered).toBe(true)
    expect(exact.surchargeAmount).toBe(Math.round(20000 * 0.0211))

    const over = calcNetDividendYield({
      shares: 20001,
      grossDivPerShare: 1,
      price: 20,
      taxScenario: 'separate',
    })
    expect(over.singlePaymentTriggered).toBe(true)
    expect(over.surchargeAmount).toBe(Math.round(20001 * 0.0211))
  })

  it('合併計稅可抵減額於 8 萬元封頂，並正確比較兩軌差額', () => {
    // 股利 1,000,000 元 -> 8.5% = 85,000，應封頂於 80,000
    const res = calcNetDividendYield({
      shares: 100_000,
      grossDivPerShare: 10,
      price: 100,
      taxScenario: 'combined',
    })
    expect(res.combinedTaxAmount).toBe(-80_000)
    expect(res.separateTaxAmount).toBe(280_000)
    expect(res.betterScenario).toBe('combined')
    expect(res.scenarioGap).toBe(res.combinedNetTotal! - res.separateNetTotal!)
    expect(res.grossYieldPct).toBe(10)
    expect(res.netYieldPct).toBeGreaterThan(res.grossYieldPct!)
  })

  it('分開計稅 28% 時稅後實拿殖利率低於稅前毛殖利率', () => {
    const res = calcNetDividendYield({
      shares: 10_000,
      grossDivPerShare: 5,
      price: 100,
      taxScenario: 'separate',
    })
    expect(res.grossYieldPct).toBe(5)
    // 50,000 - 1,055 - 14,000 = 34,945 -> 3.49%
    expect(res.netYieldPct).toBe(3.49)
  })

  it('0 股或 0 股利安全降級為 null', () => {
    const zeroShares = calcNetDividendYield({
      shares: 0,
      grossDivPerShare: 2,
      price: 50,
      taxScenario: 'combined',
    })
    expect(zeroShares.grossYieldPct).toBeNull()
    expect(zeroShares.netYieldPct).toBeNull()
    expect(zeroShares.betterScenario).toBeNull()

    const zeroDiv = calcNetDividendYield({
      shares: 1000,
      grossDivPerShare: 0,
      price: 50,
      taxScenario: 'combined',
    })
    expect(zeroDiv.grossTotal).toBeNull()
    expect(zeroDiv.combinedNetTotal).toBeNull()
  })
})
