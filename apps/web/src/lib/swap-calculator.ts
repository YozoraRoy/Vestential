/**
 * ETF 換股試算（Issue #393 通用化 #400）：任意來源 ETF 換目標 ETF。
 * 損益兩平含證交稅/手續費/配息稅負/補充保費/機會成本，
 * 以「目標稅後殖利率＋價格成長 vs 來源預期報酬」計算年數，非只累積配息。
 * 除息前買入成本寫「稅務/現金流成本」。不配息 ETF 不評論填息。
 * 情境殖利率以指數位階反比縮放（假設明列，非預測）。
 * 預設假設值僅為可編輯範例，非即時/官方數據。
 */
export interface SwapInput {
  amount: number // 持有市值 NT$
  swapRatio: number // 0-1
  feeDiscount: number // 手續費折扣 0-1（1=原價 0.1425%）
  targetYield: number // 目標 ETF 殖利率假設（指數40k時，小數）
  targetPriceGrowth: number // 目標 ETF 年價格成長假設
  sourceExpectedReturn: number // 來源 ETF 年預期總報酬假設
  dividendTaxRate: number // 配息有效稅率（54C部分，扣抵後）
  ratio54c: number // 配息中54C占比 0-1
  payoutsPerYear: number // 目標 ETF 每年配息次數（0=不配息）
}
export interface EtfPreset {
  code: string
  name: { 'zh-TW': string; en: string; ja: string }
  yieldPct: number // 假設殖利率 %
  priceGrowthPct: number // 假設年價格成長 %
  expectedReturnPct: number // 假設年預期總報酬 %
  distributing: boolean
  payoutsPerYear: number
}
/** 常用 ETF 預設假設（可編輯範例，非即時數據） */
export const ETF_PRESETS: EtfPreset[] = [
  { code: '0050', name: { 'zh-TW': '元大台灣50', en: 'Yuanta Taiwan 50', ja: '元大台湾50' }, yieldPct: 2.5, priceGrowthPct: 4.5, expectedReturnPct: 7, distributing: true, payoutsPerYear: 2 },
  { code: '0056', name: { 'zh-TW': '元大高股息', en: 'Yuanta High Dividend', ja: '元大高配当' }, yieldPct: 6.5, priceGrowthPct: 0.5, expectedReturnPct: 7, distributing: true, payoutsPerYear: 4 },
  { code: '006208', name: { 'zh-TW': '富邦台50', en: 'Fubon Taiwan 50', ja: '富邦台湾50' }, yieldPct: 2.5, priceGrowthPct: 4.5, expectedReturnPct: 7, distributing: true, payoutsPerYear: 2 },
  { code: '00878', name: { 'zh-TW': '國泰永續高股息', en: 'Cathay Sustainable High Dividend', ja: '国泰持続可能高配当' }, yieldPct: 6, priceGrowthPct: 1, expectedReturnPct: 7, distributing: true, payoutsPerYear: 4 },
  { code: '00919', name: { 'zh-TW': '群益台灣精選高息', en: 'Capital Taiwan Select High Dividend', ja: '群益台湾精選高配当' }, yieldPct: 7, priceGrowthPct: 0, expectedReturnPct: 7, distributing: true, payoutsPerYear: 4 },
  { code: '009816', name: { 'zh-TW': '凱基台灣TOP50（不配息）', en: 'KGI Taiwan TOP50 (accumulating)', ja: '凱基台湾TOP50（無分配）' }, yieldPct: 0, priceGrowthPct: 7, expectedReturnPct: 7, distributing: false, payoutsPerYear: 0 },
  { code: '00713', name: { 'zh-TW': '元大台灣高息低波', en: 'Yuanta Taiwan High Dividend Low Volatility', ja: '元大台湾高配当低ボラティリティ' }, yieldPct: 6, priceGrowthPct: 1, expectedReturnPct: 7, distributing: true, payoutsPerYear: 4 },
]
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
export function perPayoutNhi(perPayoutDividend: number, ratio54c: number): number {
  const base = perPayoutDividend * ratio54c
  return base >= NHI_THRESHOLD ? base * NHI_RATE : 0
}
/** @deprecated 改用 perPayoutNhi（單次配息口徑） */
export const quarterlyNhi = perPayoutNhi
export function annualAfterTaxCashflow(i: SwapInput, indexLevel = 40000): number {
  const { swapped } = swapCosts(i)
  const y = i.targetYield * (40000 / indexLevel)
  const gross = swapped * y
  const tax = gross * i.ratio54c * i.dividendTaxRate
  const nhi = i.payoutsPerYear > 0 ? perPayoutNhi(gross / i.payoutsPerYear, i.ratio54c) * i.payoutsPerYear : 0
  return gross - tax - nhi
}
/** 年淨優勢 = 目標稅後現金流 + 價格成長 − 放棄來源報酬（機會成本） */
export function annualNetAdvantage(i: SwapInput, indexLevel = 40000): number {
  const { swapped } = swapCosts(i)
  return annualAfterTaxCashflow(i, indexLevel) + swapped * i.targetPriceGrowth - swapped * i.sourceExpectedReturn
}
export function breakevenYears(i: SwapInput, indexLevel = 40000): number | null {
  const adv = annualNetAdvantage(i, indexLevel)
  if (adv <= 0) return null
  return swapCosts(i).total / adv
}
/** 持有 years 年的稅後淨差（vs 不換）與累積現金流 */
export function periodResult(i: SwapInput, years: number, indexLevel = 40000) {
  return {
    years,
    netDiff: annualNetAdvantage(i, indexLevel) * years - swapCosts(i).total,
    cashflow: annualAfterTaxCashflow(i, indexLevel) * years,
  }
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
