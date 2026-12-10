/**
 * Issue #215 / #216：定期定額真實年化報酬（XIRR）純函式引擎（client-safe：零 Node/DB 依賴）。
 *
 * - 複用 `dca.ts` 的 `simulateDca` 取得逐月買入序列，不改動 `dca.ts` 既有契約。
 * - 費率口徑複用 `portfolio-net.ts`（手續費 0.1425%×折讓、不足 NT$20 以 20 計；證交稅個股 0.3%／ETF 0.1%）。
 * - `computeXirr` 以牛頓法（r0=0.1）為主、二分法（[-0.9999, 10] 最小根）為 fallback；多解/無解回 `null`。
 */

import {
  DCA_SAVINGS_RATE_DEFAULT,
  simulateDca,
  type DcaDividend,
  type DcaDividendMode,
  type DcaPriceBar,
} from './dca'
import { DEFAULT_FEE_DISCOUNT, FEE_RATE, MIN_FEE, TAX_RATE_ETF, TAX_RATE_TW, isEtfSymbol } from './portfolio-net'

export interface XirrCashflow {
  /** 'YYYY-MM-DD' */
  date: string
  /** 負數為投入（流出），正數為收回（流入）。 */
  amount: number
}

export interface DcaCheckInput {
  symbol: string
  monthlyAmount: number
  startDate?: string
  endDate?: string
  bars: DcaPriceBar[]
  dividends: DcaDividend[]
  feeDiscount?: number
  includeFees?: boolean
  dividendMode?: DcaDividendMode
  reinvestDividends?: boolean
  savingsAnnualRate?: number
}

export interface DcaCheckResult {
  symbol: string
  startDate: string
  endDate: string
  periods: number
  monthlyAmount: number
  feeDiscount: number
  includeFees: boolean
  dividendMode: DcaDividendMode
  isEtf: boolean
  /** 定期定額真實年化報酬率（小數，例如 0.10 代表 10%）；無解為 null。 */
  xirr: number | null
  /** 未扣費用之定期定額年化報酬率（供計算費用折損）。 */
  xirrGross: number | null
  /** 費用造成的年化折損（百分點，例如 0.25 代表被費用吃掉 0.25% 年化）。 */
  feeDragPp: number | null
  /** 單筆一次性投入同額本金之年化報酬率；無解為 null。 */
  lumpSumXirr: number | null
  /** 單筆一次性投入期末淨值。 */
  lumpSumFinalValue: number
  /** 總投入本金（不含買入手續費）。 */
  totalInvested: number
  /** 期末淨值（已扣買賣手續費與證交稅）。 */
  finalValue: number
  /** 未扣費用之期末總值。 */
  grossFinalValue: number
  /** 累計手續費與證交稅總額（買入＋賣出＋證交稅）。 */
  feesTotal: number
  buyFeesTotal: number
  sellFee: number
  tax: number
  /** 配息／再投入相較裸價差帶來之金額加成（元）。 */
  dividendReinvestBonus: number
  /** 簡化 CAGR %（沿用 dca.ts，供對照參考）。 */
  cagrPct: number
  /** 定存對照終值與設定年利率。 */
  savingsValue: number
  savingsAnnualRate: number
  warnings: string[]
}

const MS_PER_DAY = 86400000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function parseUtcDayMs(dateStr: string): number | null {
  if (!DATE_RE.test(dateStr)) return null
  const ms = Date.parse(`${dateStr}T00:00:00Z`)
  return Number.isFinite(ms) ? ms : null
}

function normalizeDiscount(v: number | undefined): number {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : DEFAULT_FEE_DISCOUNT
}

/**
 * 計算不規則現金流之真實內部年化報酬率（XIRR，365 天年化基準，與 Excel XIRR() 一致）。
 * - 須至少 2 筆現金流且同時存在正／負現金流；日期全部相同或無解時回 `null`。
 */
export function computeXirr(cashflows: XirrCashflow[]): number | null {
  if (!Array.isArray(cashflows) || cashflows.length < 2) return null

  const parsed: Array<{ ms: number; amount: number }> = []
  let hasPos = false
  let hasNeg = false
  for (const cf of cashflows) {
    const ms = parseUtcDayMs((cf?.date ?? '').slice(0, 10))
    const amount = Number(cf?.amount)
    if (ms === null || !Number.isFinite(amount)) return null
    if (amount > 0) hasPos = true
    if (amount < 0) hasNeg = true
    parsed.push({ ms, amount })
  }
  if (!hasPos || !hasNeg) return null

  const t0 = Math.min(...parsed.map((p) => p.ms))
  const items = parsed.map((p) => ({
    years: (p.ms - t0) / MS_PER_DAY / 365,
    amount: p.amount,
  }))
  const hasNonZeroSpan = items.some((it) => it.years > 0)
  if (!hasNonZeroSpan) return null

  const npv = (rate: number): number => {
    const base = 1 + rate
    if (!(base > 0)) return Number.NaN
    let sum = 0
    for (const it of items) {
      sum += it.amount / Math.pow(base, it.years)
    }
    return sum
  }

  const dNpv = (rate: number): number => {
    const base = 1 + rate
    if (!(base > 0)) return Number.NaN
    let sum = 0
    for (const it of items) {
      if (it.years === 0) continue
      sum -= (it.years * it.amount) / Math.pow(base, it.years + 1)
    }
    return sum
  }

  // 1) 牛頓法（r0 = 0.1）
  let r = 0.1
  for (let i = 0; i < 100; i++) {
    const f = npv(r)
    if (!Number.isFinite(f)) break
    if (Math.abs(f) < 1e-9) return r
    const df = dNpv(r)
    if (!Number.isFinite(df) || Math.abs(df) < 1e-14) break
    const next = r - f / df
    if (!Number.isFinite(next) || next <= -1 || next > 100) break
    if (Math.abs(next - r) < 1e-9) {
      if (Math.abs(npv(next)) < 1e-6) return next
      break
    }
    r = next
  }

  // 2) 二分法 fallback：於 [-0.9999, 10] 掃描符號變化，取最小根
  const loBound = -0.9999
  const hiBound = 10
  const steps = 250
  const stepSize = (hiBound - loBound) / steps
  let prevR = loBound
  let prevF = npv(prevR)

  for (let s = 1; s <= steps; s++) {
    const curR = s === steps ? hiBound : loBound + s * stepSize
    const curF = npv(curR)
    if (!Number.isFinite(prevF) || !Number.isFinite(curF)) {
      prevR = curR
      prevF = curF
      continue
    }
    if (Math.abs(curF) < 1e-9) return curR
    if (prevF * curF < 0) {
      let a = prevR
      let b = curR
      let fa = prevF
      for (let iter = 0; iter < 100; iter++) {
        const mid = (a + b) / 2
        const fm = npv(mid)
        if (!Number.isFinite(fm)) return null
        if (Math.abs(fm) < 1e-9 || Math.abs(b - a) < 1e-10) return mid
        if (fa * fm <= 0) {
          b = mid
        } else {
          a = mid
          fa = fm
        }
      }
      return (a + b) / 2
    }
    prevR = curR
    prevF = curF
  }

  return null
}

function countMonthsBetween(bars: DcaPriceBar[]): number {
  const months = new Set<string>()
  for (const b of bars) {
    const d = (b?.date ?? '').slice(0, 7)
    if (/^\d{4}-\d{2}$/.test(d)) months.add(d)
  }
  return months.size
}

/**
 * 依據日線收盤與除息資料建立定期定額 XIRR 體檢結果（含單筆投入、費用折損、定存對照）。
 */
export function buildDcaCheckResult(input: DcaCheckInput): DcaCheckResult {
  const symbol = (input.symbol ?? '').trim().toUpperCase()
  const monthlyAmount = Number(input.monthlyAmount)
  const feeDiscount = normalizeDiscount(input.feeDiscount)
  const includeFees = input.includeFees !== false
  const reinvestDividends =
    typeof input.reinvestDividends === 'boolean'
      ? input.reinvestDividends
      : input.dividendMode !== 'cash'
  const dividendMode: DcaDividendMode = reinvestDividends ? 'reinvest' : 'cash'
  const savingsAnnualRate =
    Number.isFinite(Number(input.savingsAnnualRate)) &&
    Number(input.savingsAnnualRate) >= 0 &&
    Number(input.savingsAnnualRate) < 1
      ? Number(input.savingsAnnualRate)
      : DCA_SAVINGS_RATE_DEFAULT
  const isEtf = isEtfSymbol(symbol)
  const taxRate = isEtf ? TAX_RATE_ETF : TAX_RATE_TW

  const startDate = input.startDate?.slice(0, 10)
  const endDate = input.endDate?.slice(0, 10)
  const filteredBars = (input.bars ?? [])
    .filter((b) => {
      const d = (b?.date ?? '').slice(0, 10)
      if (!DATE_RE.test(d)) return false
      if (startDate && d < startDate) return false
      if (endDate && d > endDate) return false
      return Number.isFinite(Number(b?.close)) && Number(b.close) > 0
    })
    .map((b) => ({
      date: b.date.slice(0, 10),
      close: Number(b.close),
      // #352：保留 rawClose，供領現模式以未還原價計價（缺省退回 close）。
      ...(Number.isFinite(Number(b?.rawClose)) && Number(b.rawClose) > 0
        ? { rawClose: Number(b.rawClose) }
        : {}),
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

  const filteredDividends = (input.dividends ?? [])
    .filter((d) => {
      const ex = (d?.exDate ?? '').slice(0, 10)
      if (!DATE_RE.test(ex)) return false
      if (startDate && ex < startDate) return false
      if (endDate && ex > endDate) return false
      return Number.isFinite(Number(d?.cashPerShare)) && Number(d.cashPerShare) > 0
    })
    .map((d) => ({ exDate: d.exDate.slice(0, 10), cashPerShare: Number(d.cashPerShare) }))
    .sort((a, b) => (a.exDate < b.exDate ? -1 : a.exDate > b.exDate ? 1 : 0))

  const nMonths = Math.max(countMonthsBetween(filteredBars), 1)

  const sim = simulateDca({
    symbol,
    monthlyAmount,
    nMonths,
    bars: filteredBars,
    dividends: filteredDividends,
    dividendMode,
    includeFees,
    feeDiscount,
    savingsAnnualRate,
  })

  const simGross = simulateDca({
    symbol,
    monthlyAmount,
    nMonths,
    bars: filteredBars,
    dividends: filteredDividends,
    dividendMode,
    includeFees: false,
    feeDiscount,
    savingsAnnualRate,
  })

  const warnings: string[] = []
  if (reinvestDividends && filteredDividends.length === 0) {
    warnings.push('配息缺漏，年化可能低估')
  }

  // 期末估值採「篩選區間最後交易日」之收盤（確保即使只有單月投入也能跨期計算 XIRR）。
  // #352：領現模式以未還原價計期末市值（與 simulateDca 領現口徑一致，否則單筆
  // 對照組會在 adjclose 市值上再加現金股利、重複計息）；再投入模式仍用 adjclose。
  const lastBar = filteredBars[filteredBars.length - 1]
  const evalDate = lastBar?.date ?? sim.endDate
  const evalPrice =
    dividendMode === 'cash' && Number.isFinite(lastBar?.rawClose) && (lastBar?.rawClose as number) > 0
      ? (lastBar.rawClose as number)
      : (lastBar?.close ?? sim.endPrice)
  const ratio = sim.endPrice > 0 && evalPrice > 0 ? evalPrice / sim.endPrice : 1

  const grossMarketValue = sim.marketValue * ratio
  const grossFinalValue =
    dividendMode === 'reinvest' ? grossMarketValue : grossMarketValue + sim.cashDividends
  const sellFee = includeFees
    ? Math.max(Math.round(grossMarketValue * FEE_RATE * feeDiscount), MIN_FEE)
    : 0
  const tax = includeFees ? Math.round(grossMarketValue * taxRate) : 0
  const feesTotal = sim.buyFeesTotal + sellFee + tax
  const finalValue = grossFinalValue - sellFee - tax

  const netCashflows: XirrCashflow[] = sim.buys.map((b) => ({
    date: b.date,
    amount: -(monthlyAmount + b.fee),
  }))
  if (evalDate) {
    netCashflows.push({ date: evalDate, amount: finalValue })
  }
  const xirr = computeXirr(netCashflows)

  const grossCashflows: XirrCashflow[] = simGross.buys.map((b) => ({
    date: b.date,
    amount: -monthlyAmount,
  }))
  if (evalDate) {
    grossCashflows.push({ date: evalDate, amount: grossFinalValue })
  }
  const xirrGross = computeXirr(grossCashflows)

  if (xirr === null) {
    warnings.push('無法求解（現金流方向異常）')
  }

  const feeDragPp =
    xirr !== null && xirrGross !== null ? (xirrGross - xirr) * 100 : null

  // 單筆投入對照（於首期買入日一次投入全部本金 totalInvested）
  let lumpSumXirr: number | null = null
  let lumpSumFinalValue = 0
  const firstBuy = sim.buys[0]
  if (firstBuy && sim.invested > 0 && evalDate && evalPrice > 0) {
    const lumpBaseShares = sim.invested / firstBuy.price
    const lumpBuyFee = includeFees
      ? Math.max(Math.round(sim.invested * FEE_RATE * feeDiscount), MIN_FEE)
      : 0

    let lumpShares = lumpBaseShares
    let lumpCashDivs = 0
    const priceOnOrAfter = (exDate: string): number => {
      for (const b of filteredBars) if (b.date >= exDate) return b.close
      return evalPrice
    }

    for (const d of filteredDividends) {
      if (d.exDate < firstBuy.date) continue
      if (dividendMode === 'reinvest') {
        const px = priceOnOrAfter(d.exDate)
        if (px > 0) lumpShares += (lumpShares * d.cashPerShare) / px
      } else {
        lumpCashDivs += lumpShares * d.cashPerShare
      }
    }

    const lumpMv = lumpShares * evalPrice
    const lumpGrossTotal = dividendMode === 'reinvest' ? lumpMv : lumpMv + lumpCashDivs
    const lumpSellFee = includeFees
      ? Math.max(Math.round(lumpMv * FEE_RATE * feeDiscount), MIN_FEE)
      : 0
    const lumpTax = includeFees ? Math.round(lumpMv * taxRate) : 0
    lumpSumFinalValue = lumpGrossTotal - lumpSellFee - lumpTax

    lumpSumXirr = computeXirr([
      { date: firstBuy.date, amount: -(sim.invested + lumpBuyFee) },
      { date: evalDate, amount: lumpSumFinalValue },
    ])
  }

  const dividendReinvestBonus =
    grossFinalValue - sim.baselineMarketValue * ratio

  return {
    symbol: sim.symbol,
    startDate: firstBuy?.date ?? startDate ?? '',
    endDate: evalDate,
    periods: sim.nMonths,
    monthlyAmount,
    feeDiscount,
    includeFees,
    dividendMode,
    isEtf,
    xirr,
    xirrGross,
    feeDragPp,
    lumpSumXirr,
    lumpSumFinalValue,
    totalInvested: sim.invested,
    finalValue,
    grossFinalValue,
    feesTotal,
    buyFeesTotal: sim.buyFeesTotal,
    sellFee,
    tax,
    dividendReinvestBonus,
    cagrPct: sim.annualizedPct,
    savingsValue: sim.savingsValue,
    savingsAnnualRate: sim.savingsAnnualRate,
    warnings,
  }
}
