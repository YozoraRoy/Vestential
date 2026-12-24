import { resolveStockDisplayName, type StockMultilingualName } from '@stock/core'
import { registry } from '@stock/market-data'
import { getAgentSetting, getEtfDividendCompositions, getTwseDividendsByYear, migrate, setAgentSetting, type EtfDividendCompositionRow } from '@stock/database'
import { resolveServerStockNames } from '@/lib/stock-names-server'
import { getLastCompletedTradingDay, isTwseTradingDay, taipeiTodayStr } from './twse-calendar'
import { getDividendsCacheInfo } from './twse-dividends'
import {
  analyzeExDividendEvents,
  assetKindLabel,
  classifyAssetKind,
  computeExLastBuyDate,
  computeLiveFillProgress,
  daysUntilEx,
  type ExDividendStats,
} from './ex-dividend-engine'
import {
  alertExDividendFetchFailed,
  alertExLastBuyCountdown,
  alertFillCompleted,
} from './ex-dividend-alerts'
import { reportServerError } from './server-alert'
import { resolveUpcomingCashDividend } from './ex-dividend-mops'

export const EX_DIVIDEND_SNAPSHOT_KEY = 'ex_dividend.snapshot_v1'
export const EX_DIVIDEND_CACHE_TTL_MS = 30 * 60 * 1000 // 30 分鐘快取（Issue #123）
export const EX_DIVIDEND_REFRESH_TIMEOUT_MS = 90 * 1000 // single-flight 總超時保護（Issue #336，放寬避免旺季誤判）
export const EX_DIVIDEND_YAHOO_CALL_TIMEOUT_MS = 8 * 1000 // 單次 Yahoo 請求超時保護（Issue #336）

const WINDOW_DAYS = 30
const HISTORY_YEARS = 5
const MAX_SYMBOLS = 100
const HISTORY_CONCURRENCY = 6

export interface ExDividendItem {
  symbol: string
  name: string | null
  names?: StockMultilingualName
  ex_date: string
  ex_last_buy_date: string
  days_to_ex: number | null
  cash_dividend: number
  /** 現金股利來源：twse＝TWT48U；mops＝MOPS 公告補上（僅 TWT48U 為 0 時，Issue #361） */
  cash_dividend_source?: 'twse' | 'mops'
  /** MOPS 公告階段（來源為 mops 時才有） */
  cash_dividend_stage?: 'estimated' | 'final'
  yield_pct: number | null
  quote_type: string
  asset_kind: 'etf' | 'stock' | 'unknown'
  asset_label: string
  stats: (ExDividendStats & { years_incomplete: boolean; history_since: string | null }) | null
  stats_reason: 'ok' | 'insufficient' | 'no-history'
}

/** Issue #93：進行中填息進度追蹤項目 */
export interface ExDividendTrackingItem {
  symbol: string
  name: string | null
  names?: StockMultilingualName
  ex_date: string
  cash_dividend: number
  prev_close: number
  reference_price: number
  current_price: number
  progress_pct: number
  status: 'filled' | 'filling' | 'discount'
  status_label: string
  filled_in_days: number | null
  days_since_ex: number
  asset_kind: 'etf' | 'stock' | 'unknown'
  asset_label: string
  avg_fill_days: number | null
  fill_score: number | null
}

export interface ExDividendPayload {
  success: true
  today: string
  window_end: string
  cache_as_of: string | null
  is_trading_day: boolean
  degraded: boolean
  degraded_reason: string | null
  notice: string
  source: string
  coverage: Array<{ year: string; rows: number; missing: boolean }>
  truncated: boolean
  total: number
  tracking_items: ExDividendTrackingItem[]
  items: ExDividendItem[]
  cached_at: string
}

export interface CachedExDividendData {
  payload: ExDividendPayload
  cachedAt: number
  date: string
}

let inMemoryCache: CachedExDividendData | null = null
let inFlightRefresh: Promise<CachedExDividendData> | null = null
let dbSnapshotLoaded = false
let dbSnapshotPromise: Promise<void> | null = null

export function resetExDividendCacheForTests(): void {
  inMemoryCache = null
  inFlightRefresh = null
  dbSnapshotLoaded = false
  dbSnapshotPromise = null
}

function addDaysStr(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T12:00:00+08:00`) + n * 86400000)
    .toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

function toTaipeiDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return promise
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

async function mapPool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++
      out[i] = await fn(items[i]!)
    }
  })
  await Promise.all(workers)
  return out
}

function isValidSnapshot(raw: unknown): raw is CachedExDividendData {
  if (!raw || typeof raw !== 'object') return false
  const obj = raw as Record<string, unknown>
  if (typeof obj.cachedAt !== 'number' || !Number.isFinite(obj.cachedAt)) return false
  if (typeof obj.date !== 'string' || !obj.date) return false
  const payload = obj.payload as Record<string, unknown> | undefined
  return !!(payload && payload.success === true && Array.isArray(payload.items))
}

async function loadDbSnapshotIfNeeded(): Promise<void> {
  if (inMemoryCache !== null || dbSnapshotLoaded) return
  if (dbSnapshotPromise) return dbSnapshotPromise

  dbSnapshotPromise = (async () => {
    try {
      await migrate()
      const raw = await getAgentSetting(EX_DIVIDEND_SNAPSHOT_KEY)
      if (!raw) return
      const parsed: unknown = JSON.parse(raw)
      if (isValidSnapshot(parsed)) {
        // 保留原本的 cachedAt 與 date，讓 SWR 能正確判斷是否過期／跨日
        inMemoryCache = parsed
      }
    } catch (err) {
      console.error('[ExDividend] failed to load DB snapshot (non-blocking):', err)
    } finally {
      dbSnapshotLoaded = true
      dbSnapshotPromise = null
    }
  })()

  return dbSnapshotPromise
}

async function persistDbSnapshot(snapshot: CachedExDividendData): Promise<void> {
  try {
    await setAgentSetting({
      key: EX_DIVIDEND_SNAPSHOT_KEY,
      value: JSON.stringify(snapshot),
      category: 'cache',
      label: '除權息頁面快照 (SWR)',
    })
  } catch (err) {
    console.error('[ExDividend] failed to persist DB snapshot (non-blocking):', err)
  }
}

async function computeExDividendSnapshot(today: string): Promise<CachedExDividendData> {
  await migrate()
  const windowEnd = addDaysStr(today, WINDOW_DAYS)
  const todayYear = Number(today.slice(0, 4))

  const { cacheAsOf, isTradingDay } = await getDividendsCacheInfo(today)

  // 讀取窗內年份快取（跨年窗含次年；唯讀）。
  const readYears = [String(todayYear)]
  if (windowEnd.slice(0, 4) !== String(todayYear)) readYears.push(windowEnd.slice(0, 4))
  const upcomingBySymbol = new Map<string, { ex_date: string; cash_dividend: number }>()
  const coverage: Array<{ year: string; rows: number; missing: boolean }> = []
  for (const y of readYears) {
    const list = await getTwseDividendsByYear(y).catch(() => [])
    coverage.push({ year: y, rows: list.length, missing: list.length === 0 })
    for (const r of list) {
      if (r.ex_date < today || r.ex_date > windowEnd) continue
      const prev = upcomingBySymbol.get(r.symbol)
      if (!prev || r.ex_date < prev.ex_date) {
        upcomingBySymbol.set(r.symbol, { ex_date: r.ex_date, cash_dividend: r.cash_dividend })
      }
    }
  }

  // 過去 HISTORY_YEARS 年歷史事件（同表回溯；缺年由 coverage 揭露）。
  const histYears: string[] = []
  for (let i = HISTORY_YEARS - 1; i >= 0; i--) histYears.push(String(todayYear - i))
  const historyBySymbol = new Map<string, { ex_date: string; cash_dividend: number }[]>()
  const histCoverage: Array<{ year: string; rows: number; missing: boolean }> = []
  for (const y of histYears) {
    if (readYears.includes(y)) {
      const list = await getTwseDividendsByYear(y).catch(() => [])
      for (const r of list) {
        if (r.ex_date >= today) continue
        const arr = historyBySymbol.get(r.symbol) ?? []
        arr.push({ ex_date: r.ex_date, cash_dividend: r.cash_dividend })
        historyBySymbol.set(r.symbol, arr)
      }
      continue
    }
    const list = await getTwseDividendsByYear(y).catch(() => [])
    histCoverage.push({ year: y, rows: list.length, missing: list.length === 0 })
    for (const r of list) {
      if (r.ex_date >= today) continue
      const arr = historyBySymbol.get(r.symbol) ?? []
      arr.push({ ex_date: r.ex_date, cash_dividend: r.cash_dividend })
      historyBySymbol.set(r.symbol, arr)
    }
  }

  // 依除息日由近到遠排序（最近要除息的排前面），同日者依代號排序
  const symbols = [...upcomingBySymbol.keys()].sort((a, b) => {
    const da = upcomingBySymbol.get(a)?.ex_date ?? ''
    const db = upcomingBySymbol.get(b)?.ex_date ?? ''
    if (da !== db) return da.localeCompare(db)
    return a.localeCompare(b)
  })
  const truncated = symbols.length > MAX_SYMBOLS
  const picked = symbols.slice(0, MAX_SYMBOLS)

  // TWT48U 降級判定：以最近已完成交易日為基準（交易日 16:00 前以昨交易日為準，16:00 後才要求今日快取）。
  // 同步排程 16:17 才跑（＋平台延遲），17:00 前以昨交易日為準，避免未跑完誤報降級（2026-12-24 16:15 誤報實查）。
  const expectedTradingDay = getLastCompletedTradingDay(new Date(), 17)
  const degraded = !cacheAsOf || cacheAsOf < expectedTradingDay
  const degradedReason = degraded ? 'stale-cache' : null
  if (degraded) {
    void alertExDividendFetchFailed(`快取停留於 ${cacheAsOf ?? '無紀錄'}（預期最新交易日為 ${expectedTradingDay}）`)
  }

  const provider = registry.get('yahoo-finance')
  const yahooSymbols = picked.map((s) => `${s}.TW`)

  // quoteType＋名稱一批查（v7 batch；失敗即 unknown，不擋主流程）。
  const quoteMap = new Map<string, { quoteType: string; name: string | null }>()
  try {
    const batchPromise = provider.getBatchQuotes?.(yahooSymbols)
    const batch = batchPromise
      ? await withTimeout(batchPromise, EX_DIVIDEND_YAHOO_CALL_TIMEOUT_MS, 'ExDividend getBatchQuotes')
      : undefined
    for (const q of batch ?? []) {
      const base = (q.symbol ?? '').toUpperCase().replace(/\.TW$/, '')
      quoteMap.set(base, { quoteType: q.quoteType ?? '', name: q.name ?? null })
    }
  } catch (e) {
    console.error('[ExDividend] batch quotes failed (non-blocking):', e)
  }

  const yahooNameMap = new Map<string, string | null>()
  for (const [k, v] of quoteMap.entries()) {
    yahooNameMap.set(k, v.name)
  }
  const resolvedNamesMap = await resolveServerStockNames(picked, {
    yahooNames: yahooNameMap,
    marketHint: 'TW',
    source: 'ex_dividend',
  }).catch(() => ({} as Record<string, StockMultilingualName>))

  const fiveYearsAgo = `${todayYear - HISTORY_YEARS}-${today.slice(5)}`

  // Issue #361：TWT48U 金額為 0 者，以 MOPS 投信收益分配公告金額補上。
  // 只查金額為 0 的標的（其餘已有參考價推導金額）；失敗不擋主流程，該標的維持「待公告」。
  const mopsRowsBySymbol = new Map<string, EtfDividendCompositionRow[]>()
  const mopsSymbols = picked.filter((s) => (upcomingBySymbol.get(s)?.cash_dividend ?? 0) <= 0)
  await mapPool(mopsSymbols, HISTORY_CONCURRENCY, async (symbol) => {
    try {
      const rows = await getEtfDividendCompositions(symbol)
      mopsRowsBySymbol.set(symbol, rows)
    } catch (e) {
      console.error(`[ExDividend] MOPS compositions failed for ${symbol} (non-blocking):`, e)
    }
  })

  const historyBarsBySymbol = new Map<string, { date: string; close: number }[]>()

  const items = await mapPool(picked, HISTORY_CONCURRENCY, async (symbol): Promise<ExDividendItem> => {
    const upcoming = upcomingBySymbol.get(symbol)!
    const q = quoteMap.get(symbol.toUpperCase())
    const quoteType = q?.quoteType ?? ''
    const names = resolvedNamesMap[symbol.toUpperCase()]
    const displayName = names ? resolveStockDisplayName(symbol, names, 'zh-TW') : (q?.name ?? null)
    const assetKind = classifyAssetKind(quoteType, symbol, displayName)
    const yahooSymbol = `${symbol}.TW`
    const start = `${todayYear - HISTORY_YEARS}-${today.slice(5)}`
    let bars: { date: string; close: number }[] = []
    try {
      const history = await withTimeout(
        provider.getHistory(yahooSymbol, 'TW', start, today),
        EX_DIVIDEND_YAHOO_CALL_TIMEOUT_MS,
        `ExDividend getHistory(${symbol})`,
      )
      const byDate = new Map<string, number>()
      for (const h of history) {
        if (!Number.isFinite(h.close) || h.close <= 0) continue
        byDate.set(toTaipeiDate(h.timestamp), h.close)
      }
      bars = [...byDate.entries()]
        .map(([date, close]) => ({ date, close }))
        .sort((a, b) => (a.date < b.date ? -1 : 1))
      if (bars.length > 0) {
        historyBarsBySymbol.set(symbol, bars)
      }
    } catch (e) {
      console.error(`[ExDividend] history failed for ${symbol} (non-blocking):`, e)
    }

    const latestClose = bars.length > 0 ? bars[bars.length - 1]!.close : null
    const histEvents = (historyBySymbol.get(symbol) ?? [])
      .filter((r) => r.ex_date < today)
      .map((r) => ({ exDate: r.ex_date, cashDividend: r.cash_dividend }))

    let stats: ExDividendItem['stats'] = null
    let statsReason: ExDividendItem['stats_reason'] = 'no-history'
    if (bars.length > 0 && histEvents.length > 0) {
      const s = analyzeExDividendEvents(bars, histEvents)
      stats = {
        ...s,
        years_incomplete: bars[0]!.date > fiveYearsAgo,
        history_since: bars[0]!.date,
      }
      statsReason = s.insufficient ? 'insufficient' : 'ok'
    }

    const resolvedCash = resolveUpcomingCashDividend(
      upcoming.cash_dividend,
      mopsRowsBySymbol.get(symbol) ?? [],
      upcoming.ex_date,
    )

    return {
      symbol,
      name: displayName,
      names,
      ex_date: upcoming.ex_date,
      ex_last_buy_date: computeExLastBuyDate(upcoming.ex_date, isTwseTradingDay),
      days_to_ex: daysUntilEx(today, upcoming.ex_date),
      cash_dividend: resolvedCash.cashDividend,
      cash_dividend_source: resolvedCash.source,
      cash_dividend_stage: resolvedCash.stage ?? undefined,
      yield_pct:
        latestClose != null && latestClose > 0 && resolvedCash.cashDividend > 0
          ? Math.round((resolvedCash.cashDividend / latestClose) * 10000) / 100
          : null,
      quote_type: quoteType,
      asset_kind: assetKind,
      asset_label: assetKindLabel(assetKind),
      stats,
      stats_reason: statsReason,
    }
  })

  items.sort((a, b) => (a.ex_date < b.ex_date ? -1 : a.ex_date > b.ex_date ? 1 : a.symbol.localeCompare(b.symbol)))

  // 讀時順帶通知（皆 best-effort＋30 分鐘／每日去重，僅於實際重算時執行）：
  const countdown = items
    .filter((i) => i.ex_last_buy_date === today)
    .map((i) => ({ symbol: i.symbol, name: i.name, ex_date: i.ex_date, ex_last_buy_date: i.ex_last_buy_date }))
  if (countdown.length > 0) void alertExLastBuyCountdown(countdown)
  const tenDaysAgo = addDaysStr(today, -10)
  const completed: { symbol: string; name?: string | null; ex_date: string; daysToFill: number }[] = []
  for (const i of items) {
    for (const e of i.stats?.events ?? []) {
      if (e.exDate >= tenDaysAgo && e.exDate < today && e.filled && e.daysToFill != null) {
        completed.push({ symbol: i.symbol, name: i.name, ex_date: e.exDate, daysToFill: e.daysToFill })
      }
    }
  }
  if (completed.length > 0) void alertFillCompleted(completed)

  // Issue #93：計算過去 60 天內剛除息標的的填息進度追蹤
  const sixtyDaysAgo = addDaysStr(today, -60)
  const recentEvents: { symbol: string; ex_date: string; cash_dividend: number; prev_close: number | null }[] = []
  for (const y of readYears) {
    const list = await getTwseDividendsByYear(y).catch(() => [])
    for (const r of list) {
      if (r.ex_date >= sixtyDaysAgo && r.ex_date <= today && r.cash_dividend > 0) {
        recentEvents.push({
          symbol: r.symbol,
          ex_date: r.ex_date,
          cash_dividend: r.cash_dividend,
          prev_close: r.prev_close ?? null,
        })
      }
    }
  }

  recentEvents.sort((a, b) => (a.ex_date > b.ex_date ? -1 : 1))
  const trackingPicked = recentEvents.slice(0, 30)

  const trackingResults = await mapPool(
    trackingPicked,
    HISTORY_CONCURRENCY,
    async (ev): Promise<ExDividendTrackingItem | null> => {
      try {
        let bars = historyBarsBySymbol.get(ev.symbol) ?? []
        if (bars.length === 0) {
          const yahooSymbol = `${ev.symbol}.TW`
          const history = await withTimeout(
            provider.getHistory(yahooSymbol, 'TW', addDaysStr(ev.ex_date, -10), today),
            EX_DIVIDEND_YAHOO_CALL_TIMEOUT_MS,
            `ExDividend tracking getHistory(${ev.symbol})`,
          ).catch((e) => {
            console.error(`[ExDividend] tracking history failed for ${ev.symbol} (non-blocking):`, e)
            return []
          })
          const byDate = new Map<string, number>()
          for (const h of history) {
            if (Number.isFinite(h.close) && h.close > 0) {
              byDate.set(toTaipeiDate(h.timestamp), h.close)
            }
          }
          bars = [...byDate.entries()]
            .map(([date, close]) => ({ date, close }))
            .sort((a, b) => (a.date < b.date ? -1 : 1))
        }

        if (bars.length === 0) return null

        const currentPrice = bars[bars.length - 1]!.close

        let prevClose = ev.prev_close
        if (prevClose == null || prevClose <= 0) {
          for (let i = 0; i < bars.length; i++) {
            if (bars[i]!.date < ev.ex_date) prevClose = bars[i]!.close
          }
        }
        if (!prevClose || prevClose <= 0) prevClose = currentPrice

        const barsAfterEx = bars.filter((b) => b.date >= ev.ex_date)
        const progress = computeLiveFillProgress(prevClose, ev.cash_dividend, currentPrice, barsAfterEx)

        const q = quoteMap.get(ev.symbol)
        const names = resolvedNamesMap[ev.symbol.toUpperCase()] ?? (await resolveServerStockNames([ev.symbol], {
          yahooNames: new Map([[ev.symbol.toUpperCase(), q?.name ?? null]]),
          marketHint: 'TW',
          source: 'ex_dividend_track',
          syncIfNeeded: false,
        }).catch(() => ({} as Record<string, StockMultilingualName>)))[ev.symbol.toUpperCase()]
        const displayName = names ? resolveStockDisplayName(ev.symbol, names, 'zh-TW') : (q?.name ?? null)

        const assetKind = classifyAssetKind(q?.quoteType ?? '', ev.symbol, displayName)

        const histEvents = (historyBySymbol.get(ev.symbol) ?? [])
          .filter((r) => r.ex_date < ev.ex_date)
          .map((r) => ({ exDate: r.ex_date, cashDividend: r.cash_dividend }))
        let avgFillDays: number | null = null
        let fillScore: number | null = null
        if (bars.length > 0 && histEvents.length >= 3) {
          const st = analyzeExDividendEvents(bars, histEvents)
          if (!st.insufficient) {
            avgFillDays = st.avgFillDays
            fillScore = st.fillScore
          }
        }

        return {
          symbol: ev.symbol,
          name: displayName,
          names,
          ex_date: ev.ex_date,
          cash_dividend: ev.cash_dividend,
          prev_close: progress.prevClose,
          reference_price: progress.referencePrice,
          current_price: progress.currentPrice,
          progress_pct: progress.progressPct,
          status: progress.status,
          status_label: progress.statusLabel,
          filled_in_days: progress.filledInDays,
          days_since_ex: progress.daysSinceEx,
          asset_kind: assetKind,
          asset_label: assetKindLabel(assetKind),
          avg_fill_days: avgFillDays,
          fill_score: fillScore,
        }
      } catch {
        return null
      }
    },
  )

  const validTrackingItems = trackingResults.filter((t): t is ExDividendTrackingItem => t != null)

  const now = Date.now()
  const payload: ExDividendPayload = {
    success: true,
    today,
    window_end: windowEnd,
    cache_as_of: cacheAsOf,
    is_trading_day: isTradingDay,
    degraded,
    degraded_reason: degradedReason,
    notice: 'TWT48U 為除權除息「預告」性質，可能異動；本頁以頁面載入時快取為準，請以 TWSE 公告為準。',
    source: 'TWSE TWT48U 除權除息預告（上市＋ETF；上櫃標的不含）＋本地快取',
    coverage: [...coverage, ...histCoverage],
    truncated,
    total: symbols.length,
    tracking_items: validTrackingItems,
    items,
    cached_at: new Date(now).toISOString(),
  }

  const snapshot: CachedExDividendData = { payload, cachedAt: now, date: today }
  inMemoryCache = snapshot
  dbSnapshotLoaded = true
  await persistDbSnapshot(snapshot)

  return snapshot
}

/**
 * single-flight 刷新：同時刻多個呼叫共用同一個進行中的計算 Promise。
 * 加上硬性總超時保護（Issue #336），避免外部呼叫 hang 住導致 inFlightRefresh 永久卡死。
 * 失敗時不覆蓋既有 inMemoryCache。
 */
export async function refreshExDividendSnapshot(
  today = taipeiTodayStr(),
  timeoutMs = EX_DIVIDEND_REFRESH_TIMEOUT_MS,
): Promise<CachedExDividendData> {
  if (inFlightRefresh) return inFlightRefresh
  let current: Promise<CachedExDividendData>
  current = withTimeout(
    computeExDividendSnapshot(today),
    timeoutMs,
    'ExDividend snapshot refresh',
  ).finally(() => {
    if (inFlightRefresh === current) {
      inFlightRefresh = null
    }
  })
  inFlightRefresh = current
  return current
}

/**
 * 取得除權息資料（SWR + DB 快照 + single-flight）：
 * - forceRefresh=true（僅限已通過 SYNC_TOKEN 驗證時）會同步重算並回傳最新結果。
 * - 一般請求優先使用 inMemoryCache，若記憶體為空則載入 DB 快照；過期或跨日時先秒回舊快照，背景觸發 single-flight 刷新。
 * - 若連 DB 快照都沒有，才同步等待首次計算。
 */
export async function getExDividendWithSwr(options?: {
  forceRefresh?: boolean
  today?: string
  now?: number
  refreshTimeoutMs?: number
}): Promise<{ payload: ExDividendPayload; fromCache: boolean; stale: boolean }> {
  const today = options?.today ?? taipeiTodayStr()
  const now = options?.now ?? Date.now()
  const timeoutMs = options?.refreshTimeoutMs ?? EX_DIVIDEND_REFRESH_TIMEOUT_MS

  if (options?.forceRefresh) {
    const fresh = await refreshExDividendSnapshot(today, timeoutMs)
    return { payload: fresh.payload, fromCache: false, stale: false }
  }

  if (inMemoryCache === null) {
    await loadDbSnapshotIfNeeded()
  }

  if (inMemoryCache !== null) {
    const isFresh = inMemoryCache.date === today && (now - inMemoryCache.cachedAt < EX_DIVIDEND_CACHE_TTL_MS)
    if (!isFresh) {
      // 背景 SWR 刷新（受 single-flight＋timeout 保護；失敗記錄並上報告警，不覆蓋現有快照）
      void refreshExDividendSnapshot(today, timeoutMs).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err ?? 'unknown error')
        console.error('[ExDividend] background SWR refresh failed (keeping stale snapshot):', msg)
        void reportServerError({
          route: 'GET /api/ex-dividend (SWR background refresh)',
          status: 500,
          error: msg,
        })
      })
    }
    return { payload: inMemoryCache.payload, fromCache: true, stale: !isFresh }
  }

  // 全新冷啟動且 DB 尚無任何快照：同步等待首次計算（受 single-flight＋timeout 保護）
  const initial = await refreshExDividendSnapshot(today, timeoutMs)
  return { payload: initial.payload, fromCache: false, stale: false }
}
