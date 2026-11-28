/**
 * Issue #178：台股股利稅費後實拿殖利率與兩稅合一雙軌比較（client-safe 純函式）。
 *
 * 適用台灣 2026 稅制常數：
 * - 二代健保補充保費：單次給付金額 >= NT$ 20,000 扣繳 2.11%
 * - 合併計稅：股利所得 8.5% 可抵減稅額（每申報戶上限 NT$ 80,000），此處以「可抵減上限為正效應（減稅）／未計個人綜所稅率級距」做兩軌基準對比
 * - 分開計稅：單一稅率 28%（不享 8.5% 抵減）
 */

export const TW_DIVIDEND_TAX = {
  surchargeRate: 0.0211,
  surchargeThreshold: 20_000,
  combinedRate: 0.085,
  combinedCreditCap: 80_000,
  separateRate: 0.28,
} as const

export interface TwDividendTaxOverrides {
  surchargeRate?: number
  surchargeThreshold?: number
  combinedRate?: number
  combinedCreditCap?: number
  separateRate?: number
}

export type TwTaxScenario = 'combined' | 'separate'

export interface NetDividendInput {
  shares: number
  grossDivPerShare: number
  price: number
  taxScenario: TwTaxScenario
  overrides?: TwDividendTaxOverrides
}

export interface NetDividendResult {
  grossTotal: number | null
  grossYieldPct: number | null
  netYieldPct: number | null
  singlePaymentTriggered: boolean
  surchargeAmount: number
  combinedTaxAmount: number
  separateTaxAmount: number
  combinedNetTotal: number | null
  separateNetTotal: number | null
  betterScenario: TwTaxScenario | null
  scenarioGap: number | null
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function calcNetDividendYield(input: NetDividendInput): NetDividendResult {
  const shares = Number(input.shares)
  const div = Number(input.grossDivPerShare)
  const price = Number(input.price)

  if (!Number.isFinite(shares) || shares <= 0 || !Number.isFinite(div) || div <= 0) {
    return {
      grossTotal: null,
      grossYieldPct: null,
      netYieldPct: null,
      singlePaymentTriggered: false,
      surchargeAmount: 0,
      combinedTaxAmount: 0,
      separateTaxAmount: 0,
      combinedNetTotal: null,
      separateNetTotal: null,
      betterScenario: null,
      scenarioGap: null,
    }
  }

  const surchargeRate = input.overrides?.surchargeRate ?? TW_DIVIDEND_TAX.surchargeRate
  const surchargeThreshold = input.overrides?.surchargeThreshold ?? TW_DIVIDEND_TAX.surchargeThreshold
  const combinedRate = input.overrides?.combinedRate ?? TW_DIVIDEND_TAX.combinedRate
  const combinedCreditCap = input.overrides?.combinedCreditCap ?? TW_DIVIDEND_TAX.combinedCreditCap
  const separateRate = input.overrides?.separateRate ?? TW_DIVIDEND_TAX.separateRate

  const grossTotal = Math.round(shares * div)
  const singlePaymentTriggered = grossTotal >= surchargeThreshold
  const surchargeAmount = singlePaymentTriggered ? Math.round(grossTotal * surchargeRate) : 0

  // 合併計稅：可抵減稅額（負值代表抵減退稅效應，上限 80,000）
  const combinedCredit = Math.min(Math.round(grossTotal * combinedRate), combinedCreditCap)
  const combinedTaxAmount = -combinedCredit
  const separateTaxAmount = Math.round(grossTotal * separateRate)

  const combinedNetTotal = Math.max(0, grossTotal - surchargeAmount - combinedTaxAmount)
  const separateNetTotal = Math.max(0, grossTotal - surchargeAmount - separateTaxAmount)

  const betterScenario: TwTaxScenario = combinedNetTotal >= separateNetTotal ? 'combined' : 'separate'
  const scenarioGap = Math.abs(combinedNetTotal - separateNetTotal)

  const selectedNetTotal = input.taxScenario === 'combined' ? combinedNetTotal : separateNetTotal
  const marketValue = Number.isFinite(price) && price > 0 ? shares * price : 0

  const grossYieldPct = marketValue > 0 ? round2((grossTotal / marketValue) * 100) : null
  const netYieldPct = marketValue > 0 ? round2((selectedNetTotal / marketValue) * 100) : null

  return {
    grossTotal,
    grossYieldPct,
    netYieldPct,
    singlePaymentTriggered,
    surchargeAmount,
    combinedTaxAmount,
    separateTaxAmount,
    combinedNetTotal,
    separateNetTotal,
    betterScenario,
    scenarioGap,
  }
}
