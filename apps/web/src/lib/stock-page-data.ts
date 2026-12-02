/**
 * SSR 個股頁（/stock/[symbol]，Issue #234）資料組裝：
 * 估值帶（band-data 共用）＋季線乖離＋近 5 年除息填息＋下次除息＋紀念品。
 * 全部 best-effort：單一來源失敗只讓該區塊缺席，不讓整頁失敗。
 */
import { cache } from 'react'
import { getStockNameById, getTwseDividendsByYear, taipeiTodayStr } from '@stock/database'
import { yahooFinanceProvider } from '@stock/market-data'
import { analyzeExDividendEvents, computeExLastBuyDate, type ExDividendStats } from '@/lib/ex-dividend-engine'
import { getGiftCalendarData, type GiftCalendarItem } from '@/lib/gift-map'
import { isTwseTradingDay } from '@/lib/twse-calendar'
import { getValuationBandData, type ValuationBandData } from '@/lib/valuation/band-data'
import { getPublicAnalysisSummary, type AnalysisSummary } from '@/lib/analysis-summary'
import { getDividendCompositionData } from '@/lib/dividend-composition-data'
import type { DividendCompositionData } from '@/lib/dividend-composition'

export interface StockDividendRow {
  exDate: string
  cashDividend: number
}

export interface StockPageData {
  symbol: string
  name: string | null
  band: ValuationBandData
  lastClose: number | null
  ma60: number | null
  deviationPct: number | null
  dividendHistory: StockDividendRow[]
  fillStats: ExDividendStats | null
  upcomingEx: { exDate: string; cashDividend: number; lastBuyDate: string } | null
  gift: GiftCalendarItem | null
  /** Issue #232：最新一筆完整 AI 分析的公開摘要（只讀快取，不觸發 LLM）。 */
  analysisSummary: AnalysisSummary | null
  /** Issue #270：配息組成（#263 管線，僅覆蓋的 ETF 有資料，其餘為 null）。 */
  composition: DividendCompositionData | null
}

function toTaipeiDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

async function fetchTwBars(symbol: string, startDate: string, today: string): Promise<{ date: string; close: number }[]> {
  for (const cand of [`${symbol}.TW`, `${symbol}.TWO`]) {
    const hist = await yahooFinanceProvider.getHistory(cand, 'TW', startDate, today).catch(() => [])
    if (hist && hist.length > 0) {
      const map = new Map<string, number>()
      for (const h of hist) {
        if (Number.isFinite(h.close) && h.close > 0) map.set(toTaipeiDate(h.timestamp), h.close)
      }
      return [...map.entries()].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date))
    }
  }
  return []
}

/** React cache：同一請求內 generateMetadata 與頁面共用一次組裝（BWIBBU／Yahoo 抓取成本高）。 */
export const getStockPageData = cache(async function getStockPageData(symbol: string): Promise<StockPageData> {
  const today = taipeiTodayStr()
  const year = Number(today.slice(0, 4))
  const start5y = `${year - 5}-${today.slice(5)}`

  const [band, bars, dbName, analysisSummary, composition] = await Promise.all([
    getValuationBandData(symbol),
    fetchTwBars(symbol, start5y, today),
    getStockNameById(symbol).catch(() => null),
    getPublicAnalysisSummary(symbol).catch(() => null),
    getDividendCompositionData(symbol).catch(() => null),
  ])

  const name = (band.kind === 'ok' || band.kind === 'etf' ? band.name : null) ?? dbName

  // 季線乖離（MA60）
  let lastClose: number | null = null
  let ma60: number | null = null
  let deviationPct: number | null = null
  if (bars.length > 0) {
    lastClose = bars[bars.length - 1]!.close
    if (bars.length >= 60) {
      const last60 = bars.slice(-60)
      ma60 = last60.reduce((a, b) => a + b.close, 0) / last60.length
      deviationPct = (lastClose / ma60 - 1) * 100
    }
  }

  // 近 5 年除息紀錄（DB 快取；回填窗為 6 年）＋下次除息
  const rows: StockDividendRow[] = []
  let upcomingEx: StockPageData['upcomingEx'] = null
  for (const y of [year + 1, year, year - 1, year - 2, year - 3, year - 4]) {
    const yearRows = await getTwseDividendsByYear(String(y)).catch(() => [])
    for (const r of yearRows) {
      if (r.symbol !== symbol) continue
      if (r.ex_date < today) {
        rows.push({ exDate: r.ex_date, cashDividend: r.cash_dividend })
      } else if (!upcomingEx || r.ex_date < upcomingEx.exDate) {
        upcomingEx = {
          exDate: r.ex_date,
          cashDividend: r.cash_dividend,
          lastBuyDate: computeExLastBuyDate(r.ex_date, isTwseTradingDay),
        }
      }
    }
  }
  rows.sort((a, b) => b.exDate.localeCompare(a.exDate))
  const dividendHistory = rows.slice(0, 10)

  // 填息統計（歷史事件 ≥3 才計算，與 /api/ex-dividend 口徑一致）
  let fillStats: ExDividendStats | null = null
  if (bars.length > 0 && rows.length >= 3) {
    const stats = analyzeExDividendEvents(
      bars,
      rows.map((r) => ({ exDate: r.exDate, cashDividend: r.cashDividend })),
    )
    if (!stats.insufficient) fillStats = stats
  }

  // 紀念品（本季＋下季兩個 view 聯集）
  let gift: GiftCalendarItem | null = null
  for (const view of ['active', 'review'] as const) {
    const { items } = await getGiftCalendarData({ view, limit: 1000 }).catch(() => ({ items: [] as GiftCalendarItem[] }))
    const found = items.find((i) => i.stockId === symbol)
    if (found) {
      gift = found
      break
    }
  }

  return { symbol, name, band, lastClose, ma60, deviationPct, dividendHistory, fillStats, upcomingEx, gift, analysisSummary, composition }
})
