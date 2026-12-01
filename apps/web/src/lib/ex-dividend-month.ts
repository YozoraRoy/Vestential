/**
 * 除息月曆頁（/ex-dividend/[month]，Issue #234）資料組裝與純函式。
 * 資料來源：twse_dividends 快取（getTwseDividendsByYear）。
 */
import { getTwseDividendsByYear } from '@stock/database'
import { computeExLastBuyDate } from '@/lib/ex-dividend-engine'
import { isTwseTradingDay } from '@/lib/twse-calendar'

export interface MonthParam {
  year: number
  month: number
  /** YYYY-MM */
  key: string
}

/** 解析並驗證月份參數（YYYY-MM，年份 2020–2035、月份 01–12）。 */
export function parseMonthParam(raw: string): MonthParam | null {
  const m = /^(\d{4})-(\d{2})$/.exec((raw ?? '').trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  if (year < 2020 || year > 2035 || month < 1 || month > 12) return null
  return { year, month, key: `${year}-${String(month).padStart(2, '0')}` }
}

export function shiftMonth(key: string, delta: number): string {
  const p = parseMonthParam(key)
  if (!p) return key
  const d = new Date(Date.UTC(p.year, p.month - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export interface MonthDividendRow {
  symbol: string
  exDate: string
  cashDividend: number
  lastBuyDate: string
}

export async function getMonthDividends(key: string): Promise<MonthDividendRow[]> {
  const p = parseMonthParam(key)
  if (!p) return []
  const rows = await getTwseDividendsByYear(String(p.year)).catch(() => [])
  return rows
    .filter((r) => r.ex_date.startsWith(key))
    .map((r) => ({
      symbol: r.symbol,
      exDate: r.ex_date,
      cashDividend: r.cash_dividend,
      lastBuyDate: computeExLastBuyDate(r.ex_date, isTwseTradingDay),
    }))
    .sort((a, b) => a.exDate.localeCompare(b.exDate) || b.cashDividend - a.cashDividend)
}

export interface MonthSummary {
  count: number
  avgCash: number | null
  maxCash: number | null
  tradingDays: number
}

export function summarizeMonth(rows: MonthDividendRow[]): MonthSummary {
  if (rows.length === 0) return { count: 0, avgCash: null, maxCash: null, tradingDays: 0 }
  const total = rows.reduce((a, r) => a + r.cashDividend, 0)
  return {
    count: rows.length,
    avgCash: total / rows.length,
    maxCash: Math.max(...rows.map((r) => r.cashDividend)),
    tradingDays: new Set(rows.map((r) => r.exDate)).size,
  }
}

/** 有除息資料的月份清單（去年／今年／明年），供 sitemap 與月份導覽使用。 */
export async function listDividendMonths(baseYear: number): Promise<string[]> {
  const keys = new Set<string>()
  for (const y of [baseYear - 1, baseYear, baseYear + 1]) {
    const rows = await getTwseDividendsByYear(String(y)).catch(() => [])
    for (const r of rows) {
      if (r.ex_date) keys.add(r.ex_date.slice(0, 7))
    }
  }
  return [...keys].sort()
}
