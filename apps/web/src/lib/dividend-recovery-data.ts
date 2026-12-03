/**
 * 填息力評分卡（Issue #247/#249）資料組裝：
 * TWSE 除息快取（近 6 年）＋Yahoo 歷史 OHLC → #248 純函式引擎。
 * 全部 best-effort：任一來源失敗回傳空摘要，不拋錯。
 */
import { getTwseDividendsByYear, taipeiTodayStr } from '@stock/database'
import { yahooFinanceProvider } from '@stock/market-data'
import {
  evaluateDividendRecovery,
  type DividendRecoverySummary,
  type FillMode,
  type HistoricalBar,
} from '@/lib/fill-dividend-recovery'

function toTaipeiDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

async function fetchBarsWithHigh(symbol: string, startDate: string, today: string): Promise<HistoricalBar[]> {
  for (const cand of [`${symbol}.TW`, `${symbol}.TWO`]) {
    const hist = await yahooFinanceProvider.getHistory(cand, 'TW', startDate, today).catch(() => [])
    if (hist && hist.length > 0) {
      const map = new Map<string, HistoricalBar>()
      for (const h of hist) {
        if (Number.isFinite(h.close) && h.close > 0) {
          map.set(toTaipeiDate(h.timestamp), {
            date: toTaipeiDate(h.timestamp),
            close: h.close,
            high: Number.isFinite(h.high) && h.high > 0 ? h.high : null,
          })
        }
      }
      return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
    }
  }
  return []
}

export interface DividendRecoveryResult {
  symbol: string
  mode: FillMode
  /** 摘要涵蓋年限（#276：3 或 5） */
  period: number
  summary: DividendRecoverySummary
}

export async function getDividendRecovery(
  symbol: string,
  mode: FillMode,
  periodYears: number = 5,
): Promise<DividendRecoveryResult> {
  const today = taipeiTodayStr()
  const year = Number(today.slice(0, 4))
  // 多抓一年 K 線，確保 5 年前除息事件有「除息前一日」基準價。
  const start = `${year - 6}-${today.slice(5)}`

  const bars = await fetchBarsWithHigh(symbol, start, today)

  const events: { exDate: string; cashDividend: number }[] = []
  for (const y of [year + 1, year, year - 1, year - 2, year - 3, year - 4, year - 5]) {
    const rows = await getTwseDividendsByYear(String(y)).catch(() => [])
    for (const r of rows) {
      if (r.symbol === symbol && r.ex_date < today && r.cash_dividend > 0) {
        events.push({ exDate: r.ex_date, cashDividend: r.cash_dividend })
      }
    }
  }

  const summary = evaluateDividendRecovery(events, bars, { mode, periodYears })
  return { symbol, mode, period: periodYears, summary }
}
