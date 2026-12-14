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
import { isTaiwanSymbol, normalizeTaiwanSymbol } from '@/lib/taiwan-symbol'

const FRESH_TTL_MS = 15 * 60 * 1000
const LAST_GOOD_TTL_MS = 6 * 60 * 60 * 1000
/**
 * #339 標竿池快照快取（Spec #338 Q2，#342 教訓：統計不阻塞讀取路徑）：
 * 標竿池為預先聚合的 12 小時 SWR 快照——12 小時內直接回傳快照不重打
 * 上游；過期後若重算全數失敗，24 小時內降級回傳 last-good 快照。
 * 單檔查詢仍沿用既有 15 分鐘新鮮快取＋6 小時 last-good。
 */
const BENCHMARK_FRESH_TTL_MS = 12 * 60 * 60 * 1000
const BENCHMARK_LAST_GOOD_TTL_MS = 24 * 60 * 60 * 1000
/** 自訂查詢／標竿池並發上限（Spec #338 Q2：最多 8 檔並發）。 */
export const MAX_BENCHMARK_SYMBOLS = 8
/**
 * 熱門高股息 ETF 標竿池（#339）：0056／00878／00919／00929 等主流 ETF，
 * 另含 0050／006208 權值基準與 00713／00940。共 8 檔，恰為並發上限。
 */
export const POPULAR_ETF_POOL = ['0050', '0056', '006208', '00713', '00878', '00919', '00929', '00940']
export const BENCHMARK_POOLS: Record<string, string[]> = {
  'popular-etf': POPULAR_ETF_POOL,
}

function toTaipeiDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

export interface DividendRecoveryResult {
  symbol: string
  mode: FillMode
  /** 摘要涵蓋年限（3、5 或 6；除息快取近 6 年，舊 10 年期夾至 6） */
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

/** #339 標竿池快照：一次聚合結果的 12 小時 SWR 快照＋24 小時 last-good。 */
export interface DividendRecoveryBenchmarkResult {
  /** 標竿池名稱（自訂查詢為 null） */
  pool: string | null
  symbols: string[]
  mode: FillMode
  /** 摘要涵蓋年限（3、5 或 6） */
  period: number
  items: DividendRecoveryResult[]
  /** 是否為上游失敗時降級回傳的 last-good 快照 */
  stale?: boolean
  /** 快照寫入時間（ISO 字串） */
  cachedAt?: string
  /** 降級使用快照時的原因說明 */
  degradedReason?: string
}

interface BenchmarkCachedEntry {
  result: DividendRecoveryBenchmarkResult
  cachedAt: string
  freshUntil: number
  expiresAt: number
}

const benchmarkCache = new Map<string, BenchmarkCachedEntry>()
const benchmarkInFlight = new Map<string, Promise<DividendRecoveryBenchmarkResult>>()

export function clearDividendRecoveryCache(): void {
  lastGoodCache.clear()
  inFlightRequests.clear()
  benchmarkCache.clear()
  benchmarkInFlight.clear()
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
          // 填息判定須用未還原價（#337/#338）：close/high 為全還原價，
          // 除息跳空在還原序列不存在，會系統性高估填息率。優先 rawClose/rawHigh，
          // 缺省（舊資料/測試夾具）才退回 close/high。
          const rawClose = Number.isFinite(h.rawClose) && (h.rawClose as number) > 0 ? (h.rawClose as number) : h.close
          const rawHigh = Number.isFinite(h.rawHigh) && (h.rawHigh as number) > 0 ? (h.rawHigh as number) : h.high
          if (Number.isFinite(rawClose) && rawClose > 0) {
            map.set(toTaipeiDate(h.timestamp), {
              date: toTaipeiDate(h.timestamp),
              close: rawClose,
              high: Number.isFinite(rawHigh) && rawHigh > 0 ? rawHigh : null,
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
  // 多抓一年 K 線，確保 N 年前除息事件有「除息前一日」基準價。
  // 年限支援 3／5／6 年（除息快取近 6 年；舊 10 年期夾至 6，避免名實不符），
  // 抓取窗口隨 periodYears 展開，引擎再以最後一根 K 線為錨篩選近 N 年事件。
  const barStart = `${year - periodYears - 1}-${today.slice(5)}`
  const divStart = `${year - periodYears}-01-01`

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
  periodYearsInput: number = 5,
  deps: DividendRecoveryDeps = defaultDeps,
): Promise<DividendRecoveryResult> {
  // 除息快取近 6 年，年限夾至 6（舊 10 年期請求以 6 年回應，名實相符）。
  const periodYears = periodYearsInput === 3 ? 3 : periodYearsInput >= 6 ? 6 : 5
  const cacheKey = `raw:${symbol}:${mode}:${periodYears}`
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

/** 以固定並發上限執行批次查詢（#339：標竿池／自訂查詢最多 8 檔並發）。 */
async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const idx = next++
      results[idx] = await fn(items[idx]!)
    }
  })
  await Promise.all(workers)
  return results
}

export interface DividendRecoveryBenchmarkOptions {
  pool?: string
  symbols?: string[]
  mode?: FillMode
  periodYears?: number
  deps?: DividendRecoveryDeps
}

/**
 * 標竿池批次查詢（#339，Spec #338 Q2）：
 * - `pool=popular-etf`：熱門高股息 ETF 預設組合（12 小時 SWR 快照）。
 * - `symbols=[...]`：自訂查詢，最多 8 檔（去重＋正規化後計數），超過拋錯。
 * - 單檔計算重用 getDividendRecovery（15 分鐘新鮮快取＋6 小時 last-good
 *   ＋in-flight 去重），不配息標的（#328，如 009816）回傳 grade
 *   non_distributing 且 distribution／fillRate 全為 null，不呈現填息統計。
 * - 至少一檔有摘要才寫入標竿快照；全數上游失敗且有 24 小時內快照時
 *   降級回傳 stale 快照，否則回傳全數失敗的 items（由路由轉 503）。
 */
export async function getDividendRecoveryBenchmark(
  options: DividendRecoveryBenchmarkOptions = {},
): Promise<DividendRecoveryBenchmarkResult> {
  const mode: FillMode = options.mode === 'high' ? 'high' : 'close'
  const periodYears = options.periodYears === 3 ? 3 : options.periodYears != null && options.periodYears >= 6 ? 6 : 5
  const deps = options.deps ?? defaultDeps
  const nowMs = deps.now()

  let pool: string | null = null
  let symbols: string[]
  if (options.symbols && options.symbols.length > 0) {
    const seen = new Set<string>()
    symbols = options.symbols
      .map((s) => normalizeTaiwanSymbol(String(s).replace(/\.(TW|TWO)$/i, '')))
      .filter((s) => s && isTaiwanSymbol(s))
      .filter((s) => (seen.has(s) ? false : (seen.add(s), true)))
    if (symbols.length === 0) throw new Error('no valid symbols')
  } else if (options.pool) {
    const poolSymbols = BENCHMARK_POOLS[options.pool]
    if (!poolSymbols) throw new Error(`unknown pool: ${options.pool}`)
    pool = options.pool
    symbols = [...poolSymbols]
  } else {
    pool = 'popular-etf'
    symbols = [...POPULAR_ETF_POOL]
  }
  if (symbols.length > MAX_BENCHMARK_SYMBOLS) {
    throw new Error(`too many symbols: ${symbols.length} > ${MAX_BENCHMARK_SYMBOLS}`)
  }

  const cacheKey = `benchmark:raw:${pool ?? `custom:${symbols.join(',')}`}:${mode}:${periodYears}`
  const cached = benchmarkCache.get(cacheKey)
  if (cached && cached.freshUntil > nowMs) {
    return cached.result
  }

  const compute = async (): Promise<DividendRecoveryBenchmarkResult> => {
    const items = await mapWithConcurrency(symbols, MAX_BENCHMARK_SYMBOLS, (symbol) =>
      getDividendRecovery(symbol, mode, periodYears, deps),
    )
    const okCount = items.filter((it) => it.summary != null).length
    if (okCount === 0) {
      const staleEntry = benchmarkCache.get(cacheKey)
      if (staleEntry && staleEntry.expiresAt > nowMs) {
        console.warn('[dividend-recovery] benchmark serving last-good snapshot', {
          pool,
          mode,
          periodYears,
          cachedAt: staleEntry.cachedAt,
        })
        const reason = items
          .map((it) => it.upstreamError)
          .filter(Boolean)
          .join('; ')
        return { ...staleEntry.result, stale: true, cachedAt: staleEntry.cachedAt, degradedReason: reason || undefined }
      }
      return { pool, symbols, mode, period: periodYears, items }
    }

    const cachedAt = new Date(nowMs).toISOString()
    const result: DividendRecoveryBenchmarkResult = { pool, symbols, mode, period: periodYears, items, cachedAt }
    benchmarkCache.set(cacheKey, {
      result,
      cachedAt,
      freshUntil: nowMs + BENCHMARK_FRESH_TTL_MS,
      expiresAt: nowMs + BENCHMARK_LAST_GOOD_TTL_MS,
    })
    return result
  }

  // 標竿快照層 in-flight 去重（僅預設生產依賴下啟用，理由同單檔查詢）。
  if (deps === defaultDeps) {
    const pending = benchmarkInFlight.get(cacheKey)
    if (pending) return pending
    const promise = compute().finally(() => {
      benchmarkInFlight.delete(cacheKey)
    })
    benchmarkInFlight.set(cacheKey, promise)
    return promise
  }

  return compute()
}
