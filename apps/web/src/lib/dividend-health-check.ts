/**
 * 小資配息健檢（Issue #316）：個股頁配息組成卡的互動試算純函式。
 *
 * 三個焦點：① 收益平準金穿透（多少配息是自己的本金）
 * ② 實領金額（配息總額 − 二代健保補充保費 − 跨行匯費）
 * ③ 二代健保安全張數（距單次 54C NT$20,000 扣繳門檻還差幾張）
 *
 * 健保規則（沿用站內既有口徑，lib/etf-dividend-composition.ts）：
 * 單次給付之 54C 境內股利所得「達」20,000 元即就全額扣繳 2.11%
 * （非僅超過部分），單次基數以 1,000 萬元為上限；
 * 收益平準金與資本利得不計入基數。利息所得依法可能另計，本試算不併入。
 */
import type { DividendCompositionPeriod } from '@/lib/dividend-composition'

export const NHI_THRESHOLD = 20000
export const NHI_RATE = 0.0211
export const NHI_BASE_CAP = 10_000_000
export const TRANSFER_FEE_PER_PAYMENT = 10

export type C54Source = 'split' | 'conservative' | 'unknown'

/**
 * 54C 來源分級（語意與 dividend-composition.ts 的 effective54cRatio 一致）：
 * - split：公告 PDF 明細有 54C 拆分值，精確
 * - conservative：無 54C 拆分且無 71 揭露，股利所得整段視為 54C（保守、高估方向）
 * - unknown：有 71 揭露但 54C 缺值，不可判定，不出健保數字
 */
export function classify54c(p: {
  dividend54cRatio: number | null
  dividend71Ratio: number | null
  dividendRatio: number | null
}): { ratio: number | null; source: C54Source } {
  if (p.dividend54cRatio != null) return { ratio: p.dividend54cRatio, source: 'split' }
  if (p.dividend71Ratio == null && p.dividendRatio != null) {
    return { ratio: p.dividendRatio, source: 'conservative' }
  }
  return { ratio: null, source: 'unknown' }
}

export function classifyPeriod54c(
  p: DividendCompositionPeriod,
): { ratio: number | null; source: C54Source } {
  return classify54c({
    dividend54cRatio: p.dividend54cRatio,
    dividend71Ratio: p.dividend71Ratio,
    dividendRatio: p.ratios.dividend,
  })
}

/** 由歷史評價日估算每年配息次數（相鄰期別間隔中位數）；期數不足回 null。 */
export function estimatePaymentsPerYear(evalDates: string[]): number | null {
  const days = evalDates
    .map((d) => Date.parse(d))
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => b - a)
  if (days.length < 2) return null
  const intervals: number[] = []
  for (let i = 0; i + 1 < days.length; i++) {
    const diff = Math.round((days[i]! - days[i + 1]!) / 86_400_000)
    if (diff > 0) intervals.push(diff)
  }
  if (intervals.length === 0) return null
  intervals.sort((a, b) => a - b)
  const median = intervals[Math.floor(intervals.length / 2)]!
  if (median <= 0) return null
  return Math.min(12, Math.max(1, Math.round(365 / median)))
}

export interface DividendHealthCheckInput {
  /** 最新一期每單位配發金額（元） */
  amountPerUnit: number
  equalizationRatio: number | null
  interestRatio: number | null
  /** 有效 54C 佔比；null = 不可判定 */
  c54Ratio: number | null
  /** 持有張數（可小數，支援零股換算） */
  lots: number
  /** 本次是否扣跨行匯費（0 或 TRANSFER_FEE_PER_PAYMENT） */
  feePerPayment: number
  paymentsPerYear: number | null
}

export interface DividendHealthCheckResult {
  shares: number
  gross: number
  equalizationAmount: number | null
  interestAmount: number | null
  c54Amount: number | null
  /** 二代健保補充保費；54C 不可判定時 null */
  premium: number | null
  subjectToNhi: boolean
  feeThisPayment: number
  annualFee: number | null
  /** 實際入帳估算；premium 不可判定時 null */
  net: number | null
  /** 54C 距門檻進度 0–1；不可判定時 null */
  progressToThreshold: number | null
  /** 達扣繳門檻的總張數（整張）；每張 54C 為 0 或不可判定時 null */
  totalLotsAtThreshold: number | null
  /** 還差幾張（整張）達門檻；已達標為 0 */
  lotsToThreshold: number | null
  /** 進度 ≥80% 但尚未達標：臨界緩衝提醒 */
  nearThreshold: boolean
}

export function computeDividendHealthCheck(
  input: DividendHealthCheckInput,
): DividendHealthCheckResult | null {
  const { amountPerUnit, lots } = input
  if (!Number.isFinite(amountPerUnit) || amountPerUnit <= 0) return null
  if (!Number.isFinite(lots) || lots <= 0) return null

  const shares = Math.round(lots * 1000)
  if (shares <= 0) return null
  const grossRaw = amountPerUnit * shares
  const gross = Math.round(grossRaw)

  const equalizationAmount =
    input.equalizationRatio != null ? Math.round(grossRaw * input.equalizationRatio) : null
  const interestAmount =
    input.interestRatio != null ? Math.round(grossRaw * input.interestRatio) : null
  const c54Amount = input.c54Ratio != null ? Math.round(grossRaw * input.c54Ratio) : null

  const premium =
    c54Amount == null
      ? null
      : c54Amount >= NHI_THRESHOLD
        ? Math.round(Math.min(c54Amount, NHI_BASE_CAP) * NHI_RATE)
        : 0
  const subjectToNhi = premium != null && premium > 0

  const perLot54c = input.c54Ratio != null ? amountPerUnit * 1000 * input.c54Ratio : null
  const totalLotsAtThreshold =
    perLot54c != null && perLot54c > 0 ? Math.ceil(NHI_THRESHOLD / perLot54c) : null
  const lotsToThreshold =
    totalLotsAtThreshold != null
      ? Math.max(0, Math.ceil(totalLotsAtThreshold - lots))
      : null

  const progressToThreshold =
    c54Amount != null ? Math.min(1, c54Amount / NHI_THRESHOLD) : null
  const nearThreshold =
    progressToThreshold != null && progressToThreshold >= 0.8 && !subjectToNhi

  const feeThisPayment = Math.max(0, input.feePerPayment)
  const annualFee =
    input.paymentsPerYear != null ? feeThisPayment * input.paymentsPerYear : null
  const net = premium != null ? gross - premium - feeThisPayment : null

  return {
    shares,
    gross,
    equalizationAmount,
    interestAmount,
    c54Amount,
    premium,
    subjectToNhi,
    feeThisPayment,
    annualFee,
    net,
    progressToThreshold,
    totalLotsAtThreshold,
    lotsToThreshold,
    nearThreshold,
  }
}
