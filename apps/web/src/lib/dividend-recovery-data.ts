/**
 * 填息力評分卡（Issue #247/#249/#318）資料組裝：
 * TWSE 除息快取（近 6 年）＋Yahoo 歷史 OHLC → #248 純函式引擎。
 *
 * #318 修正與效能優化：
 * - 改用 `getTwseDividendsInWindow([symbol], fromDate, today)` 單次走 `(symbol, ex_date)` 索引查詢，
 *   取代原本 7 次全市場年度掃表（~14,000 筆 → ~15 筆），大幅降低 Azure SQL Basic 5 DTU 負載。
 * - DB 查詢與 Yahoo K 線並行執行（Promise.all）。
 * - 新增 15 分鐘正常快取＋in-flight 併發去重，以及 6 小時 last-good 降級快取。
 * - 區分「真實資料不足」與「上游（DB / Yahoo）失敗」，不再將上游失敗靜默吞成 200 空摘要。
 * - Yahoo `.TW` 遇 timeout / 429 / 5xx 時直接停止，不再白試 `.TWO` 造成 40 秒逾時黑洞。
 */
import { getTwseDividendsInWindow, hasDb, taipeiTodayStr, type TwseDividendRow } from '@stock/database'
import { yahooFinanceProvider, type OHLCV } from '@stock/market-data'
import {
  evaluateDividendRecovery,
  withNonDistributingGrade,
  type DividendRecoverySummary,
  type FillMode,
  type HistoricalBar,
} from '@/lib/fill-dividend-recovery'
import { isNonDistributingEtf } from '@/lib/non-distributing-etfs'

const FRESH_TTL_MS = 15 * 60 * 1000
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
  freshUntil: number
  expiresAt: number
}

const lastGoodCache = new Map<string, CachedEntry>()
const inFlightRequests = new Map<string, Promise<DividendRecoveryResult>>()

export function clearDividendRecoveryCache(): void {
  lastGoodCache.clear()
  inFlightRequests.clear()
}

export interface DividendRecoveryDeps {
  getHistory: (symbol: string, market: string, start: string, end: string) => Promise<OHLCV[]>
  getTwseDividendsInWindow: (symbols: string[], fromDate: string, toDate: string) => Promise<TwseDividendRow[]>
  hasDb: () => boolean
  todayStr: () => string
  now: () => number
}

const defaultDeps: DividendRecoveryDeps = {
  getHistory: (sym, market, start, end) => yahooFinanceProvider.getHistory(sym, market, start, end),
  getTwseDividendsInWindow,
  hasDb,
  todayStr: taipeiTodayStr,
  now: () => Date.now(),
}

/** 判斷 Yahoo 錯誤是否為暫時性網路/限流/逾時（此時不應再浪費時間重試 .TWO）。 */
function isTransientYahooError(msg: string): boolean {
  return /timeout|429|50\d|ECONN|ETIMEDOUT|fetch failed/i.test(msg)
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
      // .TW 遇 timeout / 429 / 5xx 屬上游整體異常，直接停止避免再多等 .TWO 20 秒
      if (isTransientYahooError(msg)) break
    }
  }
  return {
    bars: [],
    error: errors.length > 0 ? `Yahoo history failed (${errors.join('; ')})` : 'Yahoo history returned empty',
  }
}

async function computeDividendRecovery(
  symbol: string,
  mode: FillMode,
  periodYears: number,
  deps: DividendRecoveryDeps,
  cacheKey: string,
  nowMs: number,
): Promise<DividendRecoveryResult> {
  const today = deps.todayStr()
  const year = Number(today.slice(0, 4))
  // 多抓一年 K 線，確保 5 年前除息事件有「除息前一日」基準價。
  const barStart = `${year - 6}-${today.slice(5)}`
  const divStart = `${year - 5}-01-01`

  const [barsResult, divResult] = await Promise.all([
    fetchBarsWithHigh(symbol, barStart, today, deps.getHistory),
    deps
      .getTwseDividendsInWindow([symbol], divStart, today)
      .then((rows) => ({ rows, error: undefined as string | undefined }))
      .catch((err: unknown) => ({
        rows: [] as TwseDividendRow[],
        error: `DB query failed (${err instanceof Error ? err.message : String(err)})`,
      })),
  ])

  const { bars, error: yahooError } = barsResult
  let dbQueryError = divResult.error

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

  const events = divResult.rows
    .filter((r) => r.symbol === symbol && r.ex_date < today && r.cash_dividend > 0)
    .map((r) => ({ exDate: r.ex_date, cashDividend: r.cash_dividend }))

  const summary = withNonDistributingGrade(
    evaluateDividendRecovery(events, bars, { mode, periodYears }),
    isNonDistributingEtf(symbol),
  )
  const result: DividendRecoveryResult = { symbol, mode, period: periodYears, summary }

  if (summary.eventCount > 0) {
    const cachedAt = new Date(nowMs).toISOString()
    lastGoodCache.set(cacheKey, {
      result,
      cachedAt,
      freshUntil: nowMs + FRESH_TTL_MS,
      expiresAt: nowMs + LAST_GOOD_TTL_MS,
    })
  }

  return result
}

export async function getDividendRecovery(
  symbol: string,
  mode: FillMode,
  periodYears: number = 5,
  deps: DividendRecoveryDeps = defaultDeps,
): Promise<DividendRecoveryResult> {
  const cacheKey = `${symbol}:${mode}:${periodYears}`
  const nowMs = deps.now()

  // 15 分鐘內命中新鮮快取直接回傳，避免重複打 DB 與 Yahoo
  const cached = lastGoodCache.get(cacheKey)
  if (cached && cached.freshUntil > nowMs) {
    return cached.result
  }

  // 同鍵併發去重（僅於預設生產依賴下啟用，避免單測自訂 deps 互相干擾）
  if (deps === defaultDeps) {
    const pending = inFlightRequests.get(cacheKey)
    if (pending) return pending
    const promise = computeDividendRecovery(symbol, mode, periodYears, deps, cacheKey, nowMs).finally(() => {
      inFlightRequests.delete(cacheKey)
    })
    inFlightRequests.set(cacheKey, promise)
    return promise
  }

  return computeDividendRecovery(symbol, mode, periodYears, deps, cacheKey, nowMs)
}
