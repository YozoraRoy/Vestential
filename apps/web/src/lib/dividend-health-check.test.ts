import { describe, expect, it } from 'vitest'
import {
  classify54c,
  computeDividendHealthCheck,
  estimatePaymentsPerYear,
  NHI_THRESHOLD,
} from './dividend-health-check'

describe('classify54c', () => {
  it('PDF 有 54C 拆分 → split', () => {
    expect(
      classify54c({ dividend54cRatio: 0.18, dividend71Ratio: 0.05, dividendRatio: 0.23 }),
    ).toEqual({ ratio: 0.18, source: 'split' })
  })
  it('無拆分且無 71 揭露 → 股利總項保守估計', () => {
    expect(
      classify54c({ dividend54cRatio: null, dividend71Ratio: null, dividendRatio: 0.4 }),
    ).toEqual({ ratio: 0.4, source: 'conservative' })
  })
  it('有 71 揭露但 54C 缺值 → 不可判定', () => {
    expect(
      classify54c({ dividend54cRatio: null, dividend71Ratio: 0.1, dividendRatio: 0.4 }),
    ).toEqual({ ratio: null, source: 'unknown' })
  })
  it('全部缺值 → 不可判定', () => {
    expect(
      classify54c({ dividend54cRatio: null, dividend71Ratio: null, dividendRatio: null }),
    ).toEqual({ ratio: null, source: 'unknown' })
  })
})

describe('computeDividendHealthCheck', () => {
  it('小資情境：0056 型（配 1.72、54C 18%、10 張）健保為 0，算出安全張數', () => {
    const r = computeDividendHealthCheck({
      amountPerUnit: 1.72,
      equalizationRatio: 0,
      interestRatio: 0,
      c54Ratio: 0.18,
      lots: 10,
      feePerPayment: 10,
      paymentsPerYear: 4,
    })!
    expect(r.gross).toBe(17200)
    expect(r.c54Amount).toBe(3096)
    expect(r.premium).toBe(0)
    expect(r.subjectToNhi).toBe(false)
    // 每張 54C = 1.72*1000*0.18 = 309.6 → 達 20,000 需 ceil(64.6) = 65 張
    expect(r.totalLotsAtThreshold).toBe(65)
    expect(r.lotsToThreshold).toBe(55)
    expect(r.net).toBe(17200 - 10)
    expect(r.annualFee).toBe(40)
    expect(r.nearThreshold).toBe(false)
  })

  it('達門檻：54C 全額扣 2.11%（非僅超過部分）', () => {
    const r = computeDividendHealthCheck({
      amountPerUnit: 2,
      equalizationRatio: 0.1,
      interestRatio: 0,
      c54Ratio: 0.5,
      lots: 30,
      feePerPayment: 10,
      paymentsPerYear: 2,
    })!
    expect(r.c54Amount).toBe(30000)
    expect(r.premium).toBe(Math.round(30000 * 0.0211))
    expect(r.subjectToNhi).toBe(true)
    expect(r.equalizationAmount).toBe(6000)
    expect(r.net).toBe(60000 - 633 - 10)
    expect(r.lotsToThreshold).toBe(0)
  })

  it('門檻邊界：54C 恰好 20,000 即扣繳；19,999 不扣', () => {
    const at = computeDividendHealthCheck({
      amountPerUnit: 2, equalizationRatio: 0, interestRatio: 0,
      c54Ratio: 1, lots: 10, feePerPayment: 0, paymentsPerYear: null,
    })!
    expect(at.c54Amount).toBe(NHI_THRESHOLD)
    expect(at.premium).toBe(Math.round(20000 * 0.0211))
    const below = computeDividendHealthCheck({
      amountPerUnit: 1.9999, equalizationRatio: 0, interestRatio: 0,
      c54Ratio: 1, lots: 10, feePerPayment: 0, paymentsPerYear: null,
    })!
    expect(below.c54Amount).toBe(19999)
    expect(below.premium).toBe(0)
  })

  it('基數上限 1,000 萬：超大持股保費以 1,000 萬計', () => {
    const r = computeDividendHealthCheck({
      amountPerUnit: 2, equalizationRatio: 0, interestRatio: 0,
      c54Ratio: 1, lots: 20000, feePerPayment: 0, paymentsPerYear: null,
    })!
    expect(r.c54Amount).toBe(40_000_000)
    expect(r.premium).toBe(Math.round(10_000_000 * 0.0211))
  })

  it('54C 不可判定 → premium 與 net 為 null，平準金仍可算', () => {
    const r = computeDividendHealthCheck({
      amountPerUnit: 1.5, equalizationRatio: 0.3, interestRatio: 0,
      c54Ratio: null, lots: 5, feePerPayment: 10, paymentsPerYear: 12,
    })!
    expect(r.c54Amount).toBeNull()
    expect(r.premium).toBeNull()
    expect(r.net).toBeNull()
    expect(r.equalizationAmount).toBe(2250)
    expect(r.lotsToThreshold).toBeNull()
  })

  it('54C 為 0（海外/債券型）→ 永遠不到門檻，lotsToThreshold 為 null', () => {
    const r = computeDividendHealthCheck({
      amountPerUnit: 0.8, equalizationRatio: 0, interestRatio: 0,
      c54Ratio: 0, lots: 100, feePerPayment: 10, paymentsPerYear: 4,
    })!
    expect(r.c54Amount).toBe(0)
    expect(r.premium).toBe(0)
    expect(r.totalLotsAtThreshold).toBeNull()
    expect(r.progressToThreshold).toBe(0)
  })

  it('臨界緩衝：進度 ≥80% 未達標 → nearThreshold', () => {
    const r = computeDividendHealthCheck({
      amountPerUnit: 1.7, equalizationRatio: 0, interestRatio: 0,
      c54Ratio: 1, lots: 10, feePerPayment: 0, paymentsPerYear: null,
    })!
    expect(r.c54Amount).toBe(17000)
    expect(r.nearThreshold).toBe(true)
    expect(r.lotsToThreshold).toBe(2)
  })

  it('零股：0.5 張可換算股數試算', () => {
    const r = computeDividendHealthCheck({
      amountPerUnit: 1.72, equalizationRatio: 0.2, interestRatio: 0,
      c54Ratio: 0.18, lots: 0.5, feePerPayment: 10, paymentsPerYear: 4,
    })!
    expect(r.shares).toBe(500)
    expect(r.gross).toBe(860)
    expect(r.equalizationAmount).toBe(172)
  })

  it('無效輸入回 null', () => {
    expect(
      computeDividendHealthCheck({
        amountPerUnit: 0, equalizationRatio: 0, interestRatio: 0,
        c54Ratio: 0.2, lots: 10, feePerPayment: 0, paymentsPerYear: null,
      }),
    ).toBeNull()
    expect(
      computeDividendHealthCheck({
        amountPerUnit: 1, equalizationRatio: 0, interestRatio: 0,
        c54Ratio: 0.2, lots: 0, feePerPayment: 0, paymentsPerYear: null,
      }),
    ).toBeNull()
  })
})

describe('estimatePaymentsPerYear', () => {
  it('季配（間隔約 91 天）→ 4', () => {
    expect(
      estimatePaymentsPerYear(['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31']),
    ).toBe(4)
  })
  it('月配（間隔約 30 天）→ 12', () => {
    expect(
      estimatePaymentsPerYear(['2026-11-30', '2026-10-31', '2026-09-30', '2026-08-31']),
    ).toBe(12)
  })
  it('年配 → 1；單期 → null', () => {
    expect(estimatePaymentsPerYear(['2026-07-01', '2025-07-01'])).toBe(1)
    expect(estimatePaymentsPerYear(['2026-07-01'])).toBeNull()
    expect(estimatePaymentsPerYear([])).toBeNull()
  })
})
