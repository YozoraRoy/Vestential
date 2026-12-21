/**
 * ETF 換股試算（Issue #393）：009816（不配息累積型）換 0056（季配息）。
 * AGY notes：損益兩平含證交稅/手續費/配息稅負/補充保費/機會成本，
 * 以「0056 稅後殖利率＋價格成長 vs 009816 預期報酬」計算年數，非只累積配息。
 * 除息前買入成本寫「稅務/現金流成本」。009816 不評論填息。
 * 情境殖利率以指數位階反比縮放（假設明列，非預測）。
 */
export interface SwapInput {
  amount: number // 持有市值 NT$
  swapRatio: number // 0-1
  feeDiscount: number // 手續費折扣 0-1（1=原價 0.1425%）
  yieldAt40k: number // 0056 殖利率假設（指數40k時，小數）
  priceGrowth0056: number // 年價格成長假設
  expectedReturn009816: number // 年預期總報酬假設
  dividendTaxRate: number // 配息有效稅率（54C部分，扣抵後）
  ratio54c: number // 配息中54C占比 0-1
}
export const ETF_SELL_TAX = 0.001
export const BROKER_FEE = 0.001425
export const NHI_RATE = 0.0211
export const NHI_THRESHOLD = 20000

export function swapCosts(i: SwapInput) {
  const swapped = i.amount * i.swapRatio
  const sellTax = swapped * ETF_SELL_TAX
  const fees = swapped * BROKER_FEE * i.feeDiscount * 2
  return { swapped, sellTax, fees, total: sellTax + fees }
}
/** 單季配息的補充保費：54C達2萬就全額2.11%，未達不扣（僅配息時） */
export function quarterlyNhi(quarterDividend: number, ratio54c: number): number {
  const base = quarterDividend * ratio54c
  return base >= NHI_THRESHOLD ? base * NHI_RATE : 0
}
export function annualAfterTaxCashflow(i: SwapInput, indexLevel = 40000): number {
  const { swapped } = swapCosts(i)
  const y = i.yieldAt40k * (40000 / indexLevel)
  const gross = swapped * y
  const tax = gross * i.ratio54c * i.dividendTaxRate
  const nhi = quarterlyNhi(gross / 4, i.ratio54c) * 4
  return gross - tax - nhi
}
/** 年淨優勢 = 0056稅後現金流 + 價格成長 − 放棄009816報酬（機會成本） */
export function annualNetAdvantage(i: SwapInput, indexLevel = 40000): number {
  const { swapped } = swapCosts(i)
  return annualAfterTaxCashflow(i, indexLevel) + swapped * i.priceGrowth0056 - swapped * i.expectedReturn009816
}
export function breakevenYears(i: SwapInput, indexLevel = 40000): number | null {
  const adv = annualNetAdvantage(i, indexLevel)
  if (adv <= 0) return null
  return swapCosts(i).total / adv
}
export interface ScenarioRow { indexLevel: number; ratio: number; years: number; netDiff: number; cashflow: number; breakeven: number | null }
export function scenarioTable(base: SwapInput): ScenarioRow[] {
  const rows: ScenarioRow[] = []
  for (const indexLevel of [47000, 40000, 35000, 30000])
    for (const ratio of [0.25, 0.5, 1])
      for (const years of [1, 3, 5]) {
        const i = { ...base, swapRatio: ratio }
        rows.push({ indexLevel, ratio, years,
          netDiff: annualNetAdvantage(i, indexLevel) * years - swapCosts(i).total,
          cashflow: annualAfterTaxCashflow(i, indexLevel) * years,
          breakeven: breakevenYears(i, indexLevel) })
      }
  return rows
}
