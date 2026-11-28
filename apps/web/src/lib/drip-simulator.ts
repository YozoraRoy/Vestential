/**
 * Issue #138：股利再投入 DRIP 複利試算器（純函式，零 I/O）。
 *
 * 雙軌對比：
 * - Track A (DRIP)：每年稅後股利再投入購買資產（享股息複利）
 * - Track B (Cash)：每年稅後股利領現金落袋（不參與再投入複利）
 */

export type DripTaxMode = 'combined' | 'separate' | 'none'

export interface DripSimulateInput {
  /** 期初投入本金 (NT$) */
  initialCapital: number
  /** 每年固定追加投入 (NT$) */
  annualContribution: number
  /** 期初現金殖利率 (%，如 5 代表 5%) */
  initialYieldPct: number
  /** 每年股息成長率 (%，如 3 代表 3%) */
  dividendGrowthPct: number
  /** 預期股價年化資本利得率 (%，預設 0，方便純粹觀察股利複利或綜合報酬) */
  priceGrowthPct?: number
  /** 試算年數 (1..50) */
  years: number
  /** 稅務模式：合併計稅 8.5% 抵減 / 分開計稅 28% / 關閉 */
  taxMode: DripTaxMode
  /** 是否納入二代健保補充保費 (2.11%，單次給付 >= 20,000) */
  includeNhiSurcharge: boolean
}

export interface DripYearRow {
  year: number
  dripStartAsset: number
  dripGrossDividend: number
  dripTaxAndNhi: number
  dripReinvested: number
  dripEndAsset: number
  cashStartAsset: number
  cashGrossDividend: number
  cashTaxAndNhi: number
  cashPocketedCum: number
  cashEndTotalWealth: number
}

export interface DripTrackSummary {
  finalAsset: number
  finalTotalWealth: number
  totalContributed: number
  totalGrossDividend: number
  totalTaxAndNhi: number
  cagrPct: number
}

export interface DripSimulateResult {
  rows: DripYearRow[]
  drip: DripTrackSummary
  cashOnly: DripTrackSummary
  wealthGap: number
  cagrGapPct: number
}

function calcTaxAndNhi(grossDiv: number, taxMode: DripTaxMode, includeNhi: boolean): number {
  if (grossDiv <= 0) return 0
  const nhi = includeNhi && grossDiv >= 20_000 ? grossDiv * 0.0211 : 0
  let tax = 0
  if (taxMode === 'separate') {
    tax = grossDiv * 0.28
  } else if (taxMode === 'combined') {
    // 合併計稅 8.5% 可抵減稅額（上限 80,000），代表減稅效應（負稅額）
    tax = -Math.min(grossDiv * 0.085, 80_000)
  }
  return Math.round(nhi + tax)
}

function calcCagrPct(totalInvested: number, finalWealth: number, years: number): number {
  if (totalInvested <= 0 || finalWealth <= 0 || years <= 0) return 0
  return Math.round((Math.pow(finalWealth / totalInvested, 1 / years) - 1) * 10000) / 100
}

export function simulateDrip(input: DripSimulateInput): DripSimulateResult {
  const initialCapital = Math.max(0, Number(input.initialCapital) || 0)
  const annualContribution = Math.max(0, Number(input.annualContribution) || 0)
  const initialYield = Math.max(0, Number(input.initialYieldPct) || 0) / 100
  const divGrowth = Math.max(-0.5, Number(input.dividendGrowthPct) || 0) / 100
  const priceGrowth = (Number(input.priceGrowthPct) || 0) / 100
  const years = Math.max(1, Math.min(50, Math.round(Number(input.years) || 1)))

  let dripAsset = initialCapital
  let cashAsset = initialCapital
  let cashPocketedCum = 0

  let totalContributed = initialCapital
  let dripTotalDiv = 0
  let dripTotalTax = 0
  let cashTotalDiv = 0
  let cashTotalTax = 0

  const rows: DripYearRow[] = []

  for (let y = 1; y <= years; y++) {
    const effectiveYield = initialYield * Math.pow(1 + divGrowth, y - 1) / Math.pow(1 + priceGrowth, y - 1)
    const boundedYield = Math.max(0, Math.min(0.5, effectiveYield))

    if (y > 1) {
      dripAsset += annualContribution
      cashAsset += annualContribution
      totalContributed += annualContribution
    } else if (initialCapital === 0 && annualContribution > 0) {
      dripAsset += annualContribution
      cashAsset += annualContribution
      totalContributed += annualContribution
    }

    const dripStart = Math.round(dripAsset)
    const cashStart = Math.round(cashAsset)

    const dripGrossDiv = Math.round(dripAsset * boundedYield)
    const dripTax = calcTaxAndNhi(dripGrossDiv, input.taxMode, input.includeNhiSurcharge)
    const dripNetDiv = Math.max(0, dripGrossDiv - dripTax)

    dripTotalDiv += dripGrossDiv
    dripTotalTax += dripTax
    dripAsset = dripAsset * (1 + priceGrowth) + dripNetDiv

    const cashGrossDiv = Math.round(cashAsset * boundedYield)
    const cashTax = calcTaxAndNhi(cashGrossDiv, input.taxMode, input.includeNhiSurcharge)
    const cashNetDiv = Math.max(0, cashGrossDiv - cashTax)

    cashTotalDiv += cashGrossDiv
    cashTotalTax += cashTax
    cashAsset = cashAsset * (1 + priceGrowth)
    cashPocketedCum += cashNetDiv

    rows.push({
      year: y,
      dripStartAsset: dripStart,
      dripGrossDividend: dripGrossDiv,
      dripTaxAndNhi: dripTax,
      dripReinvested: dripNetDiv,
      dripEndAsset: Math.round(dripAsset),
      cashStartAsset: cashStart,
      cashGrossDividend: cashGrossDiv,
      cashTaxAndNhi: cashTax,
      cashPocketedCum: Math.round(cashPocketedCum),
      cashEndTotalWealth: Math.round(cashAsset + cashPocketedCum),
    })
  }

  const dripFinal = Math.round(dripAsset)
  const cashFinalAsset = Math.round(cashAsset)
  const cashFinalWealth = Math.round(cashAsset + cashPocketedCum)

  const dripCagr = calcCagrPct(totalContributed, dripFinal, years)
  const cashCagr = calcCagrPct(totalContributed, cashFinalWealth, years)

  return {
    rows,
    drip: {
      finalAsset: dripFinal,
      finalTotalWealth: dripFinal,
      totalContributed: Math.round(totalContributed),
      totalGrossDividend: dripTotalDiv,
      totalTaxAndNhi: dripTotalTax,
      cagrPct: dripCagr,
    },
    cashOnly: {
      finalAsset: cashFinalAsset,
      finalTotalWealth: cashFinalWealth,
      totalContributed: Math.round(totalContributed),
      totalGrossDividend: cashTotalDiv,
      totalTaxAndNhi: cashTotalTax,
      cagrPct: cashCagr,
    },
    wealthGap: dripFinal - cashFinalWealth,
    cagrGapPct: Math.round((dripCagr - cashCagr) * 100) / 100,
  }
}
