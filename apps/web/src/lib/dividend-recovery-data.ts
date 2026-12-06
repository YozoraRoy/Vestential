/**
 * 填息力評分卡（Issue #247/#249/#318）資料組裝：
 * TWSE 除息快取（近 6 年）＋Yahoo 歷史 OHLC → #248 純函式引擎。
 *
 * #318 修正：
 * - 區分「真實資料不足」與「上游（DB / Yahoo）失敗」，不再將上游失敗靜默吞成 200 空摘要。
 * - 失敗時記錄 server 端 console.error，若有未過期的 last-good 快取則降級回傳並標示 stale。
 */
import { getTwseDividendsByYear, hasDb, taipeiTodayStr, type TwseDividendRow } from '@stock/database'
import { yahooFinanceProvider, type OHLCV } from '@stock/market-data'
import {
  evaluateDividendRecovery,
  type DividendRecoverySummary,
  type FillMode,
  type HistoricalBar,
} from '@/lib/fill-dividend-recovery'

const LAST_GOOD_TTL_MS = 6 * 60 * 60 * 1000

function toTaipeiDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

export interface DividendRecoveryResult {
  symbol: string
  mode: FillMode
  /** 摘要涵蓋年限（#276：3 或 5） */
  period: number
  summary: DividendRecoverySummary | null
  /** 是否為上游失敗時降級回傳的 last-good 快取（#318） */
  stale?: boolean
  /** last-good 快取寫入時間（ISO 字串） */
  cachedAt?: string
  /** 上游失敗且無 last-good 快取時的錯誤原因（#318） */
  upstreamError?: string
  /** 降級使用快取時的原因說明 */
  degradedReason?: string
}

interface CachedEntry {
  result: DividendRecoveryResult
  cachedAt: string
  expiresAt: number
}

const lastGoodCache = new Map<string, CachedEntry>()

export function clearDividendRecoveryCache(): void {
  lastGoodCache.clear()
}

export interface DividendRecoveryDeps {
  getHistory: (symbol: string, market: string, start: string, end: string) => Promise<OHLCV[]>
  getTwseDividendsByYear: (year: string) => Promise<TwseDividendRow[]>
  hasDb: () => boolean
  todayStr: () => string
  now: () => number
}

const defaultDeps: DividendRecoveryDeps = {
  getHistory: (sym, market, start, end) => yahooFinanceProvider.getHistory(sym, market, start, end),
  getTwseDividendsByYear,
  hasDb,
  todayStr: taipeiTodayStr,
  now: () => Date.now(),
}

async function fetchBarsWithHigh(
  symbol: string,
  startDate: string,
  today: string,
  getHistory: DividendRecoveryDeps['getHistory'],
): Promise<{ bars: HistoricalBar[]; error?: string }> {
  const errors: string[] = []
  for (const cand of [`${symbol}.TW`, `${symbol}.TWO`]) {
    try {
      const hist = await getHistory(cand, 'TW', startDate, today)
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
        return { bars: [...map.values()].sort((a, b) => a.date.localeCompare(b.date)) }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`${cand}: ${msg}`)
    }
  }
  return {
    bars: [],
    error: errors.length > 0 ? `Yahoo history failed (${errors.join('; ')})` : 'Yahoo history returned empty',
  }
}

export async function getDividendRecovery(
  symbol: string,
  mode: FillMode,
  periodYears: number = 5,
  deps: DividendRecoveryDeps = defaultDeps,
): Promise<DividendRecoveryResult> {
  const today = deps.todayStr()
  const year = Number(today.slice(0, 4))
  // 多抓一年 K 線，確保 5 年前除息事件有「除息前一日」基準價。
  const start = `${year - 6}-${today.slice(5)}`
  const cacheKey = `${symbol}:${mode}:${periodYears}`
  const nowMs = deps.now()

  const { bars, error: yahooError } = await fetchBarsWithHigh(symbol, start, today, deps.getHistory)

  const events: { exDate: string; cashDividend: number }[] = []
  let dbQueryError: string | undefined
  for (const y of [year + 1, year, year - 1, year - 2, year - 3, year - 4, year - 5]) {
    try {
      const rows = await deps.getTwseDividendsByYear(String(y))
      for (const r of rows) {
        if (r.symbol === symbol && r.ex_date < today && r.cash_dividend > 0) {
          events.push({ exDate: r.ex_date, cashDividend: r.cash_dividend })
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      dbQueryError = `DB query failed (${msg})`
      break
    }
  }

  if (!dbQueryError && !deps.hasDb()) {
    dbQueryError = 'DB unavailable (memory fallback active)'
  }

  const upstreamReason = [dbQueryError, yahooError].filter(Boolean).join('; ')
  if (upstreamReason) {
    console.error('[dividend-recovery] upstream failure', {
      symbol,
      mode,
      periodYears,
      reason: upstreamReason,
    })

    const cached = lastGoodCache.get(cacheKey)
    if (cached && cached.expiresAt > nowMs) {
      console.warn('[dividend-recovery] serving last-good cache', {
        symbol,
        mode,
        periodYears,
        cachedAt: cached.cachedAt,
      })
      return {
        ...cached.result,
        stale: true,
        cachedAt: cached.cachedAt,
        degradedReason: upstreamReason,
      }
    }

    return {
      symbol,
      mode,
      period: periodYears,
      summary: null,
      upstreamError: upstreamReason,
    }
  }

  const summary = evaluateDividendRecovery(events, bars, { mode, periodYears })
  const result: DividendRecoveryResult = { symbol, mode, period: periodYears, summary }

  if (summary.eventCount > 0) {
    const cachedAt = new Date(nowMs).toISOString()
    lastGoodCache.set(cacheKey, {
      result,
      cachedAt,
      expiresAt: nowMs + LAST_GOOD_TTL_MS,
    })
  }

  return result
}
