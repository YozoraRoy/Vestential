// Issue #349：借貸投資划算試算 — 純函式引擎（client-safe：零 Node/DB 依賴，可單測）。
//
// 模型（Spec #349＋review 採納留言 7562400857 鎖定口徑）：
// - 貸款：等額本息（本息平均攤還）＋寬限期只繳息；v1 提供「預計第 N 期提前結清」。
// - 現金流缺口按「實際配息月份」入帳，不做年配息 ÷ 12 攤平；摘要卡呈現
//   「無配息月份單月自付額」與「36 個月累計淨自掏腰包金額」。
// - 三情境口徑：漲跌幅＝3 年期末股價變動（不含息）；
//   期末淨損益 ＝ 期末市值（本金 × (1 + 漲跌幅)）＋ 3 年估算配息 − 本金 − 總利息
//   − 開辦費（− 可選交易成本）。下跌情境附註配息可能同步縮水。
// - 對照組「不借錢定期定額」鎖定同現金流基準：每月投入＝該期月付金，股息處理
//   與借貸組一致（皆領現：借貸組配息抵月付，對照組配息累積為現金）。
// - 回測：過去 3 年含息總報酬＋歷史最大回撤，另補過去 5 年內最差的 3 年滾動區間。
// - 不配息標的（如 009816，沿用 #328 non_distributing grade）：配息一律為 0，
//   現金流全額自付，UI 明確標示不適用，不得以配息估算。
// - 免責四要素見頁面文案；本模組只算數字，不給「建議借／不借」結論。

import {
  simulateDca,
  pickMonthlyFirstBars,
  type DcaDividend,
  type DcaPriceBar,
  type DcaSimulateResult,
} from './dca'
import { FEE_RATE, MIN_FEE, TAX_RATE_ETF, TAX_RATE_TW, isEtfSymbol } from './portfolio-net'

// ---------------------------------------------------------------------------
// 貸款方案預設
// ---------------------------------------------------------------------------

export interface LoanScheme {
  id: string
  /** 年利率（%）。 */
  annualRatePct: number
  /** 期數（月）。 */
  termMonths: number
  /** 寬限期（月，只繳息）。 */
  graceMonths: number
  /** 開辦費（元）。 */
  fee: number
  /** 最高可借金額（元）。 */
  maxAmount: number
  /** 是否可隨時提前還款且無違約金。 */
  earlyRepaymentFree: boolean
  /** 預設來源名稱。 */
  sourceName: string
  /** 預設來源連結。 */
  sourceUrl: string
  /** 預設參數查證日期（YYYY-MM-DD）。 */
  verifiedDate: string
}

/**
 * 116 年勞保紓困貸款預設（[實查] 勞保局 115/12/7 公告，勞動保1字第1150157810號）：
 * 10 萬元、3 年、年息 2.335%（機動）、前 6 期只繳息、第 7 期起月付約 3,435 元、
 * 總利息約 4,212 元、免開辦費、無綁約可隨時提前還款。
 * 來源：https://www.bli.gov.tw/0110406.html、https://www.bli.gov.tw/0110359.html
 */
export const LABOR_RELIEF_LOAN_2026: LoanScheme = {
  id: 'labor-relief-2026',
  annualRatePct: 2.335,
  termMonths: 36,
  graceMonths: 6,
  fee: 0,
  maxAmount: 100000,
  earlyRepaymentFree: true,
  sourceName: '勞動部勞工保險局 115/12/7 公告（勞動保1字第1150157810號）',
  sourceUrl: 'https://www.bli.gov.tw/0110406.html',
  verifiedDate: '2026-12-10',
}

/** 方案登錄表（架構預留其他方案：銀行信貸、其他政策貸款）。 */
export const LOAN_SCHEMES: LoanScheme[] = [LABOR_RELIEF_LOAN_2026]

// ---------------------------------------------------------------------------
// 等額本息攤還表
// ---------------------------------------------------------------------------

export interface LoanInvestInput {
  /** 借款本金（元）。 */
  principal: number
  /** 年利率（%）。 */
  annualRatePct: number
  /** 期數（月）。 */
  termMonths: number
  /** 寬限期（月，只繳息；0＝無寬限）。 */
  graceMonths: number
  /** 開辦費（元）。 */
  fee: number
  /** 預計第 N 期提前結清（1..termMonths）；null＝持有到期。 */
  settleAtPeriod: number | null
}

export interface AmortizationRow {
  period: number
  payment: number
  interest: number
  principal: number
  balance: number
  /** 是否為提前結清期（該期一次清償剩餘本金）。 */
  settled: boolean
}

export interface AmortizationResult {
  rows: AmortizationRow[]
  /** 寬限期每期利息（月付息）。 */
  gracePayment: number
  /** 寬限期後每期本息（未結清前；四捨五入至元）。 */
  monthlyPayment: number
  totalInterest: number
  totalPaid: number
  /** 實際結清期數（持有到期＝termMonths）。 */
  settledAt: number
}

function roundTwd(n: number): number {
  return Math.round(n)
}

export function buildAmortizationSchedule(input: LoanInvestInput): AmortizationResult {
  const { principal, annualRatePct, termMonths, graceMonths, fee } = input
  const settleAt = input.settleAtPeriod
  if (!(principal > 0)) throw new Error('principal must be positive')
  if (!Number.isInteger(termMonths) || termMonths < 1) throw new Error('termMonths must be a positive integer')
  if (!Number.isInteger(graceMonths) || graceMonths < 0 || graceMonths > termMonths) {
    throw new Error('graceMonths must be within 0..termMonths')
  }
  if (!(annualRatePct >= 0)) throw new Error('annualRatePct must be >= 0')
  if (!(fee >= 0)) throw new Error('fee must be >= 0')
  if (settleAt != null && (!Number.isInteger(settleAt) || settleAt < 1 || settleAt > termMonths)) {
    throw new Error('settleAtPeriod must be within 1..termMonths')
  }

  const r = annualRatePct / 100 / 12
  const settlePeriod = settleAt ?? termMonths
  const amortMonths = Math.max(termMonths - graceMonths, 0)

  // 寬限期後每期本息（等額本息公式）；利率為 0 時均分本金。
  let monthlyPayment = 0
  if (amortMonths > 0) {
    monthlyPayment =
      r > 0
        ? (principal * r * Math.pow(1 + r, amortMonths)) / (Math.pow(1 + r, amortMonths) - 1)
        : principal / amortMonths
    monthlyPayment = roundTwd(monthlyPayment)
  }
  const gracePayment = roundTwd(principal * r)

  const rows: AmortizationRow[] = []
  let balance = principal
  let totalInterest = 0

  for (let period = 1; period <= settlePeriod; period++) {
    const isSettle = period === settlePeriod
    const interest = roundTwd(balance * r)
    if (period <= graceMonths) {
      // 寬限期：只繳息；若提前結清期落在寬限期內，該期一次清償本金。
      if (isSettle) {
        rows.push({ period, payment: interest + balance, interest, principal: balance, balance: 0, settled: true })
        totalInterest += interest
        balance = 0
      } else {
        rows.push({ period, payment: interest, interest, principal: 0, balance, settled: false })
        totalInterest += interest
      }
      continue
    }
    // 本息攤還期：最後一期或提前結清期以剩餘本金結清（避免四捨五入尾差）。
    const isLast = period === termMonths || isSettle
    if (isLast) {
      rows.push({ period, payment: interest + balance, interest, principal: balance, balance: 0, settled: isSettle })
      totalInterest += interest
      balance = 0
    } else {
      const principalPart = Math.max(monthlyPayment - interest, 0)
      balance = Math.max(balance - principalPart, 0)
      rows.push({ period, payment: monthlyPayment, interest, principal: principalPart, balance, settled: false })
      totalInterest += interest
    }
  }

  const totalPaid = rows.reduce((s, row) => s + row.payment, 0)
  return { rows, gracePayment, monthlyPayment, totalInterest, totalPaid, settledAt: settlePeriod }
}

// ---------------------------------------------------------------------------
// 配息月份剖面（實際配息月份入帳）
// ---------------------------------------------------------------------------

export interface DividendMonthProfile {
  /** 月份 1..12。 */
  month: number
  /** 該月每股平均現金股利（跨年度平均；無事件為 0）。 */
  avgCashPerShare: number
  /** 該月有事件的年度數。 */
  years: number
}

export interface DividendProfile {
  months: DividendMonthProfile[]
  /** 年均每股配息（12 個月平均值之和）。 */
  annualAvgPerShare: number
  /** 3 年估算每股配息（年均 × 3）。 */
  threeYearEstimatePerShare: number
  /** 單次事件最大每股配息（供 54C 門檻提醒用）。 */
  maxSingleCashPerShare: number
  eventCount: number
  yearsCovered: number
}

export function buildDividendProfile(
  events: { exDate: string; cashDividend: number }[],
): DividendProfile {
  // 先按（年，月）加總，再按月跨年度平均，避免同月多筆事件重複計權。
  const byYearMonth = new Map<string, number>()
  const years = new Set<number>()
  let maxSingle = 0
  let eventCount = 0
  for (const e of events ?? []) {
    const exDate = (e?.exDate ?? '').slice(0, 10)
    const cash = Number(e?.cashDividend)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exDate) || !Number.isFinite(cash) || cash <= 0) continue
    const year = Number(exDate.slice(0, 4))
    const month = Number(exDate.slice(5, 7))
    years.add(year)
    const key = `${year}-${String(month).padStart(2, '0')}`
    byYearMonth.set(key, (byYearMonth.get(key) ?? 0) + cash)
    if (cash > maxSingle) maxSingle = cash
    eventCount += 1
  }

  const months: DividendMonthProfile[] = []
  let annualAvg = 0
  for (let m = 1; m <= 12; m++) {
    const monthKey = String(m).padStart(2, '0')
    const yearlySums: number[] = []
    for (const y of years) {
      const v = byYearMonth.get(`${y}-${monthKey}`)
      if (v != null) yearlySums.push(v)
    }
    // #352：分母為總年數（years.size），而非「該月有配息的年數」。除息跨月或改頻
    // （如 0056 季配改月配）時，舊寫法把同一期配息灌水至多個月份（0056 高估 28.3%）。
    const avg = years.size > 0 ? yearlySums.reduce((a, b) => a + b, 0) / years.size : 0
    annualAvg += avg
    months.push({ month: m, avgCashPerShare: Math.round(avg * 10000) / 10000, years: yearlySums.length })
  }

  return {
    months,
    annualAvgPerShare: Math.round(annualAvg * 10000) / 10000,
    threeYearEstimatePerShare: Math.round(annualAvg * 3 * 10000) / 10000,
    maxSingleCashPerShare: maxSingle,
    eventCount,
    yearsCovered: years.size,
  }
}

// ---------------------------------------------------------------------------
// 月現金流（月付 − 當月預期配息）
// ---------------------------------------------------------------------------

export interface CashflowRow {
  period: number
  /** 'YYYY-MM'。 */
  yearMonth: string
  payment: number
  dividend: number
  /** 自付額＝月付 − 當月配息（可為負＝當月有結餘）。 */
  outOfPocket: number
}

export interface CashflowSummary {
  rows: CashflowRow[]
  totalPayments: number
  totalDividends: number
  totalOutOfPocket: number
  /** 無配息月份單月自付額（取最大值；若無無配息月則為配息月最大自付）。 */
  worstNoDividendMonthOutOfPocket: number
  noDividendMonths: number
}

export function buildCashflow(
  schedule: AmortizationResult,
  profile: DividendProfile,
  shares: number,
  startYearMonth: string,
): CashflowSummary {
  if (!/^\d{4}-\d{2}$/.test(startYearMonth)) throw new Error('startYearMonth must be YYYY-MM')
  if (!(shares >= 0)) throw new Error('shares must be >= 0')
  const startYear = Number(startYearMonth.slice(0, 4))
  const startMonth = Number(startYearMonth.slice(5, 7))

  const rows: CashflowRow[] = []
  let totalPayments = 0
  let totalDividends = 0
  let worstNoDividend = -Infinity
  let noDividendMonths = 0

  for (const row of schedule.rows) {
    const idx = row.period - 1
    const totalMonths = startMonth - 1 + idx
    const year = startYear + Math.floor(totalMonths / 12)
    const month = (totalMonths % 12) + 1
    const yearMonth = `${year}-${String(month).padStart(2, '0')}`
    const dividend = Math.round(profile.months[month - 1]!.avgCashPerShare * shares)
    const outOfPocket = row.payment - dividend
    rows.push({ period: row.period, yearMonth, payment: row.payment, dividend, outOfPocket })
    totalPayments += row.payment
    totalDividends += dividend
    if (dividend <= 0) {
      noDividendMonths += 1
      // #352：提前結清期的一次清償本金不計入「無配息月份單月自付額」，否則摘要卡
      // 會把整筆本金（如 10 萬元）當成單月自付額。
      if (!row.settled && outOfPocket > worstNoDividend) worstNoDividend = outOfPocket
    }
  }

  const worstNoDividendMonthOutOfPocket =
    worstNoDividend === -Infinity
      ? rows.reduce((m, r) => Math.max(m, r.outOfPocket), 0)
      : worstNoDividend

  return {
    rows,
    totalPayments,
    totalDividends,
    totalOutOfPocket: totalPayments - totalDividends,
    worstNoDividendMonthOutOfPocket,
    noDividendMonths,
  }
}

// ---------------------------------------------------------------------------
// 三情境淨損益（漲跌幅＝3 年期末股價變動，不含息）
// ---------------------------------------------------------------------------

export interface ScenarioResult {
  changePct: number
  endMarketValue: number
  totalDividends: number
  totalInterest: number
  fee: number
  tradingCost: number
  netPnl: number
}

export function computeTradingCost(
  symbol: string,
  principal: number,
  endMarketValue: number,
  feeDiscount = 0.6,
): number {
  const buyFee = Math.max(Math.round(principal * FEE_RATE * feeDiscount), MIN_FEE)
  const sellFee = Math.max(Math.round(endMarketValue * FEE_RATE * feeDiscount), MIN_FEE)
  const taxRate = isEtfSymbol(symbol) ? TAX_RATE_ETF : TAX_RATE_TW
  const tax = Math.round(endMarketValue * taxRate)
  return buyFee + sellFee + tax
}

export function computeScenarios(input: {
  symbol: string
  principal: number
  totalDividends: number
  totalInterest: number
  fee: number
  includeTradingCost: boolean
}): ScenarioResult[] {
  const { symbol, principal, totalDividends, totalInterest, fee, includeTradingCost } = input
  return [-20, 0, 20].map((changePct) => {
    const endMarketValue = Math.round(principal * (1 + changePct / 100))
    const tradingCost = includeTradingCost ? computeTradingCost(symbol, principal, endMarketValue) : 0
    const netPnl = endMarketValue + totalDividends - principal - totalInterest - fee - tradingCost
    return { changePct, endMarketValue, totalDividends, totalInterest, fee, tradingCost, netPnl }
  })
}

// ---------------------------------------------------------------------------
// 持有回測：過去 3 年含息總報酬、最大回撤、過去 5 年內最差 3 年滾動區間
// （Yahoo close 已為全還原 adjclose，故收盤價報酬即含息總報酬。）
// ---------------------------------------------------------------------------

export interface HoldingBacktest {
  startDate: string | null
  endDate: string | null
  /** 過去 3 年含息總報酬（%）；資料不足為 null。 */
  threeYearReturnPct: number | null
  threeYearStart: string | null
  /** 過去 3 年最大回撤（% 負值）；資料不足為 null。 */
  maxDrawdownPct: number | null
  /** 過去 5 年內最差的 3 年滾動區間；資料不足為 null。 */
  worstWindow: { start: string; end: string; returnPct: number } | null
  barsUsed: number
}

function addYears(dateStr: string, years: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCFullYear(d.getUTCFullYear() + years)
  return d.toISOString().slice(0, 10)
}

export function computeHoldingBacktest(bars: { date: string; close: number }[]): HoldingBacktest {
  let sorted = (bars ?? [])
    .filter((b) => /^\d{4}-\d{2}-\d{2}$/.test((b?.date ?? '').slice(0, 10)) && Number.isFinite(Number(b?.close)) && Number(b.close) > 0)
    .map((b) => ({ date: (b.date as string).slice(0, 10), close: Number(b.close) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
  const empty: HoldingBacktest = {
    startDate: null,
    endDate: null,
    threeYearReturnPct: null,
    threeYearStart: null,
    maxDrawdownPct: null,
    worstWindow: null,
    barsUsed: 0,
  }
  if (sorted.length < 2) return empty
  const endDate = sorted[sorted.length - 1]!.date
  // #352：口徑為「過去 5 年內」最差 3 年滾動區間——輸入先裁切至以最新一筆為準的
  // 5 年窗口，避免呼叫端傳入 6 年日線時 worstWindow 起點超出 5 年。
  sorted = sorted.filter((b) => b.date >= addYears(endDate, -5))
  const startDate = sorted[0]!.date
  const threeYearAgo = addYears(endDate, -3)

  // 3 年起點：最接近（不晚於）3 年前的交易日。
  let startIdx = 0
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i]!.date <= threeYearAgo) startIdx = i
    else break
  }
  const startClose = sorted[startIdx]!.close
  const endClose = sorted[sorted.length - 1]!.close
  const threeYearStart = sorted[startIdx]!.date
  const hasThreeYears = sorted[startIdx]!.date <= threeYearAgo
  const threeYearReturnPct = hasThreeYears
    ? Math.round(((endClose / startClose - 1) * 100) * 100) / 100
    : null

  // 3 年窗口最大回撤（收盤價波峰→波谷）。
  let peak = -Infinity
  let maxDd: number | null = null
  for (let i = startIdx; i < sorted.length; i++) {
    const c = sorted[i]!.close
    if (c > peak) peak = c
    if (peak > 0) {
      const dd = ((c - peak) / peak) * 100
      if (maxDd == null || dd < maxDd) maxDd = dd
    }
  }
  const maxDrawdownPct = maxDd != null && maxDd < 0 ? Math.round(maxDd * 100) / 100 : maxDd != null ? 0 : null

  // 最差 3 年滾動區間（雙指針：每一起點取 3 年後首筆交易日）。
  let worstWindow: { start: string; end: string; returnPct: number } | null = null
  let j = 0
  for (let i = 0; i < sorted.length; i++) {
    const target = addYears(sorted[i]!.date, 3)
    if (j < i) j = i
    while (j < sorted.length && sorted[j]!.date < target) j++
    if (j >= sorted.length) break
    const ret = (sorted[j]!.close / sorted[i]!.close - 1) * 100
    if (worstWindow == null || ret < worstWindow.returnPct) {
      worstWindow = { start: sorted[i]!.date, end: sorted[j]!.date, returnPct: Math.round(ret * 100) / 100 }
    }
  }

  return {
    startDate,
    endDate,
    threeYearReturnPct,
    threeYearStart,
    maxDrawdownPct,
    worstWindow,
    barsUsed: sorted.length,
  }
}

// ---------------------------------------------------------------------------
// 對照組：不借錢定期定額（同現金流基準）
// ---------------------------------------------------------------------------
//
// 複用說明（與 review 建議的差異，見 PR）：review 建議複用 packages/backtest 的
// runDcaBacktest，但該引擎以還原價隱含再投入股息、無手續費／股息分離，無法滿足
// 「股息處理與借貸組一致（皆領現）」與「逐月變動投入金額」兩項鎖定口徑；
// 故改用 apps/web/src/lib/dca.ts 的 simulateDca（#69 引擎，具備 dividendMode
// reinvest／cash 與手續費分離），同樣吃 Yahoo 還原價（adjclose）。
// 借貸組配息抵月付＝領現，對照組 dividendMode 固定為 'cash'。

export interface DcaComparisonInput {
  symbol: string
  /** 逐期月付金（與貸款期數對齊；取最近 36 期內的回測窗口）。 */
  monthlyAmounts: number[]
  /** 日線（adjclose）；取最近 36 個月之每月首筆為買入價。 */
  bars: DcaPriceBar[]
  /** 除息事件（僅窗口內者計入）。 */
  dividends: DcaDividend[]
  /** 手續費折讓 0~1；缺省 0.6。 */
  feeDiscount?: number
}

export function computeDcaComparison(input: DcaComparisonInput): DcaSimulateResult {
  const monthlyBars = pickMonthlyFirstBars(input.bars ?? []).slice(-36)
  const n = Math.min(monthlyBars.length, (input.monthlyAmounts ?? []).length)
  const windowBars = monthlyBars.slice(-n)
  const amounts = (input.monthlyAmounts ?? []).slice(0, n)
  if (windowBars.length === 0 || amounts.length === 0) {
    throw new Error('insufficient history for DCA comparison')
  }
  const startDate = windowBars[0]!.date
  const endDate = windowBars[windowBars.length - 1]!.date
  const windowDividends = (input.dividends ?? []).filter(
    (d) => (d?.exDate ?? '') >= startDate && (d?.exDate ?? '') <= endDate,
  )
  // monthlyAmount 僅作 simulateDca 內定存對照的基準（借貸試算不顯示該欄），
  // 逐月實際投入以 monthlyAmounts 為準。
  const avgAmount = amounts.reduce((a, b) => a + b, 0) / amounts.length
  return simulateDca({
    symbol: input.symbol,
    monthlyAmount: avgAmount,
    monthlyAmounts: amounts,
    nMonths: n,
    bars: input.bars ?? [],
    dividends: windowDividends,
    dividendMode: 'cash',
    includeFees: true,
    feeDiscount: input.feeDiscount ?? 0.6,
  })
}

// ---------------------------------------------------------------------------
// 二代健保補充保費門檻提醒（v1 僅提醒，不串 #316 計算）
// ---------------------------------------------------------------------------

/** 單筆 54C 達 2 萬元起徵補充保費（費率 2.11%）；54C 占比依配息組成而定，v1 以單筆預估配息總額估算並加註。 */
export const NHI_SUPPLEMENT_THRESHOLD = 20000
export const NHI_SUPPLEMENT_RATE_PCT = 2.11

export function checkNhiSupplementPremium(maxSingleDividend: number): {
  hit: boolean
  threshold: number
  ratePct: number
} {
  return {
    hit: maxSingleDividend >= NHI_SUPPLEMENT_THRESHOLD,
    threshold: NHI_SUPPLEMENT_THRESHOLD,
    ratePct: NHI_SUPPLEMENT_RATE_PCT,
  }
}
