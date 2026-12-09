/**
 * ETF 換股事件衝擊預警（Issue #304／提案 #156）資料組裝：
 * 事件讀 DB（etf_rebalance_events，人工建檔、唯讀），名稱以站內名稱主檔解析；
 * 歷史統計不再於請求路徑即時計算（Issue #342：computeStats 逐檔抓 Yahoo
 * 歷史價，單次重算數秒至數十秒，兩輪程序內快取修復仍有 9.30s／522 逾時）。
 * 改由排程呼叫 refreshEtfRebalanceStatsSnapshot() 預算後寫入
 * etf_rebalance_stats_snapshot，請求路徑只讀快照單列；快照缺／壞時 stats
 * 為 null，絕不阻塞、絕不觸發背景重算。
 */
import {
  getEtfRebalanceEvents,
  getEtfRebalanceStatsSnapshot,
  saveEtfRebalanceStatsSnapshot,
  taipeiTodayStr,
  type EtfRebalanceEventRow,
  type EtfRebalanceStatsSnapshotRow,
} from '@stock/database'
import { yahooFinanceProvider } from '@stock/market-data'
import {
  aggregateStats,
  computeWindowReturns,
  groupRounds,
  toDateStr,
  type EtfRebalancePayload,
  type PriceBar,
  type RebalanceStats,
  type UpcomingReview,
} from '@/lib/etf-rebalance'
import { resolveServerStockNames } from '@/lib/stock-names-server'

/** Payload 記憶體快取 TTL（Issue #342）：5 分鐘，消除重複請求對 5 DTU Azure SQL 的負擔。 */
const PAYLOAD_CACHE_TTL_MS = 5 * 60 * 1000
/** 快照尚未建立時（stats 為 null）的短快取 TTL，避免空統計鎖住 5 分鐘。 */
const PAYLOAD_WARMING_TTL_MS = 10 * 1000
/** 名稱主檔記憶體快取 TTL：6 小時，避免 N+1 迴圈查詢 Azure SQL。 */
const NAMES_CACHE_TTL_MS = 6 * 60 * 60 * 1000
/** 價格抓取並發上限（避免一次打爆 Yahoo）。 */
const FETCH_CONCURRENCY = 6

export type { EtfRebalancePayload }

/**
 * 已知審核日程但名單尚未公布的輪次（事件殼）。名單一律待官方公告後人工建檔，
 * 本清單不含任何推估成分。公告後建檔入 DB 即由 upcoming 區塊呈現，本清單
 * 對應輪次應同步移除（以 effectiveDate 與 DB 事件比對，自動隱藏已建檔輪次）。
 */
const UPCOMING_REVIEW_SHELLS: Array<Omit<UpcomingReview, 'daysUntilEffective'>> = [
  {
    etfSymbols: ['0050', '006208'],
    indexName: 'FTSE TWSE 臺灣 50 指數',
    announceDate: '2026-12-04',
    effectiveDate: '2026-12-18',
    sourceUrl: 'https://taiwanindex.com.tw/en/downloads/technical_notice',
    sourceNote: 'FTSE Russell 定審日程（2026-12-04 公告、12-18 收盤後生效）；名單待官方公告',
    transitionNote: false,
  },
  {
    etfSymbols: ['0056'],
    indexName: 'FTSE TWSE 臺灣高股息指數',
    announceDate: '2026-12-04',
    effectiveDate: '2026-12-18',
    sourceUrl: 'https://taiwanindex.com.tw/en/downloads/technical_notice',
    sourceNote: 'FTSE Russell 定審日程（2026-12-04 公告、12-18 收盤後生效）；名單待官方公告',
    transitionNote: true,
  },
  {
    etfSymbols: ['00919'],
    indexName: '特選臺灣上市上櫃精選高息指數',
    announceDate: '2026-12-16',
    effectiveDate: '2026-12-17',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1341/tw',
    sourceNote: '臺灣指數公司 2026 年 12 月定審日程表；名單待官方公告',
    transitionNote: false,
  },
]

function toTaipeiDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

async function fetchTwBars(symbol: string, startDate: string, endDate: string): Promise<PriceBar[]> {
  for (const cand of [`${symbol}.TW`, `${symbol}.TWO`]) {
    const hist = await yahooFinanceProvider.getHistory(cand, 'TW', startDate, endDate).catch(() => [])
    if (hist && hist.length > 0) {
      const map = new Map<string, number>()
      for (const h of hist) {
        if (Number.isFinite(h.close) && h.close > 0) map.set(toTaipeiDate(h.timestamp), h.close)
      }
      if (map.size > 0) {
        return [...map.entries()].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date))
      }
    }
  }
  return []
}

type ResolvedNamesMap = Awaited<ReturnType<typeof resolveServerStockNames>>
let namesCache: { at: number; map: ResolvedNamesMap } | null = null
let payloadCache: { at: number; today: string; payload: EtfRebalancePayload } | null = null
let payloadInFlight: Promise<{
  payload: EtfRebalancePayload
  timings: { eventsMs: number; namesMs: number; statsMs: number }
}> | null = null

export function invalidateEtfRebalanceCache(): void {
  payloadCache = null
}

export function resetEtfRebalanceCacheForTests(): void {
  payloadCache = null
  payloadInFlight = null
  namesCache = null
}

async function computeStats(rows: EtfRebalanceEventRow[], today: string): Promise<RebalanceStats | null> {
  // 統計樣本去重：0050 與 006208 同追蹤臺灣 50 指數，同一 (個股, 生效日, 方向)
  // 是同一個市場事件，重複計入只會加權而非增加資訊，故以事件為單位去重後再合併。
  const seen = new Set<string>()
  const past = rows.filter((r) => {
    if (r.effective_date > today) return false
    const key = `${r.symbol}|${r.effective_date}|${r.action}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (past.length === 0) return null
  const symbols = [...new Set(past.map((r) => r.symbol))]
  const earliest = past.reduce((min, r) => (r.effective_date < min ? r.effective_date : min), past[0]!.effective_date)
  const startDate = new Date(Date.parse(`${earliest}T00:00:00Z`) - 45 * 86_400_000).toISOString().slice(0, 10)

  const barsBySymbol = new Map<string, PriceBar[]>()
  for (let i = 0; i < symbols.length; i += FETCH_CONCURRENCY) {
    const chunk = symbols.slice(i, i + FETCH_CONCURRENCY)
    const results = await Promise.all(chunk.map((s) => fetchTwBars(s, startDate, today)))
    chunk.forEach((s, j) => barsBySymbol.set(s, results[j] ?? []))
  }

  const events = past.map((r) => ({
    action: (r.action === 'add' ? 'add' : 'remove') as 'add' | 'remove',
    returns: computeWindowReturns(barsBySymbol.get(r.symbol) ?? [], r.effective_date),
  }))
  return aggregateStats(events)
}

/**
 * 解析 DB 快照列為統計＋計算時間。快照缺失或 JSON／形狀損壞時回 null，
 * 由呼叫端以降級處理（stats 為 null），絕不拋錯、不觸發重算。
 */
function parseSnapshotStats(
  row: EtfRebalanceStatsSnapshotRow | null,
): { stats: RebalanceStats; computedAt: string } | null {
  if (!row || typeof row.stats_json !== 'string' || typeof row.computed_at !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(row.stats_json)
    if (
      parsed == null ||
      typeof parsed !== 'object' ||
      !('add' in parsed) ||
      !('remove' in parsed) ||
      typeof (parsed as { eventCount?: unknown }).eventCount !== 'number'
    ) {
      return null
    }
    return { stats: parsed as RebalanceStats, computedAt: row.computed_at }
  } catch {
    return null
  }
}

export interface EtfRebalanceStatsRefreshResult {
  stats: RebalanceStats | null
  computedAt: string | null
  /** 本次重算是否成功寫入快照。 */
  written: boolean
}

/**
 * 排程端刷新統計快照（Issue #342）：讀事件 → 現有 computeStats（逐檔抓 Yahoo
 * 歷史價，耗時數秒至數十秒，僅允許在排程路徑執行）→ 寫入 DB 快照。
 * 無歷史事件可算（stats 為 null）時不覆寫既有快照。寫入成功後清除 payload
 * 記憶體快取，讓下一請求立刻拿到新統計。
 */
export async function refreshEtfRebalanceStatsSnapshot(): Promise<EtfRebalanceStatsRefreshResult> {
  const today = taipeiTodayStr()
  const rows = await getEtfRebalanceEvents().catch(() => [] as EtfRebalanceEventRow[])
  const stats = await computeStats(rows, today).catch(() => null)
  if (!stats) return { stats: null, computedAt: null, written: false }
  const computedAt = new Date().toISOString()
  await saveEtfRebalanceStatsSnapshot(JSON.stringify(stats), computedAt)
  payloadCache = null
  return { stats, computedAt, written: true }
}

async function resolveNamesCached(symbols: string[]): Promise<ResolvedNamesMap> {
  const unique = [...new Set(symbols.filter(Boolean))]
  if (unique.length === 0) return {}
  const now = Date.now()
  if (namesCache && now - namesCache.at < NAMES_CACHE_TTL_MS) {
    const missing = unique.filter((s) => !(s in namesCache!.map))
    if (missing.length === 0) return namesCache.map
    const fetched = await resolveServerStockNames(missing, { source: 'etf_rebalance' }).catch(
      () => ({}) as ResolvedNamesMap,
    )
    namesCache = { at: namesCache.at, map: { ...namesCache.map, ...fetched } }
    return namesCache.map
  }
  const fresh = await resolveServerStockNames(unique, { source: 'etf_rebalance' }).catch(
    () => ({}) as ResolvedNamesMap,
  )
  namesCache = { at: now, map: fresh }
  return fresh
}

export interface EtfRebalancePayloadResult {
  payload: EtfRebalancePayload
  cacheHit: boolean
  timings: { eventsMs: number; namesMs: number; statsMs: number }
}

export async function getEtfRebalancePayloadWithTiming(): Promise<EtfRebalancePayloadResult> {
  const today = taipeiTodayStr()
  const now = Date.now()
  if (payloadCache && payloadCache.today === today) {
    const ttl = payloadCache.payload.stats ? PAYLOAD_CACHE_TTL_MS : PAYLOAD_WARMING_TTL_MS
    if (now - payloadCache.at < ttl) {
      return {
        payload: payloadCache.payload,
        cacheHit: true,
        timings: { eventsMs: 0, namesMs: 0, statsMs: 0 },
      }
    }
  }

  if (payloadInFlight) {
    const res = await payloadInFlight
    return { ...res, cacheHit: true }
  }

  payloadInFlight = (async () => {
    const tEvents = Date.now()
    const rows = await getEtfRebalanceEvents().catch(() => [] as EtfRebalanceEventRow[])
    const eventsMs = Date.now() - tEvents

    const tNames = Date.now()
    const names = await resolveNamesCached(rows.map((r) => r.symbol))
    const namesMs = Date.now() - tNames

    const events = rows.map((r) => ({
      etfSymbol: r.etf_symbol,
      indexName: r.index_name,
      announceDate: r.announce_date,
      effectiveDate: r.effective_date,
      symbol: r.symbol,
      nameZh: names[r.symbol]?.nameZh ?? null,
      nameEn: names[r.symbol]?.nameEn ?? null,
      nameJa: names[r.symbol]?.nameJa ?? null,
      action: (r.action === 'add' ? 'add' : 'remove') as 'add' | 'remove',
      weightBefore: r.weight_before,
      weightAfter: r.weight_after,
      aumAtAnnounce: r.aum_at_announce,
      estFlowTwd: r.est_flow_twd,
      sourceUrl: r.source_url,
      sourceNote: r.source_note,
    }))

    const { upcoming, recent } = groupRounds(events, today)

    // 事件殼：僅顯示尚未建檔（DB 無同 ETF＋生效日事件）且生效日未過的輪次。
    const filedKeys = new Set(rows.map((r) => `${r.etf_symbol}|${r.effective_date}`))
    const upcomingReviews: UpcomingReview[] = UPCOMING_REVIEW_SHELLS.filter(
      (s) => s.effectiveDate >= today && s.etfSymbols.some((etf) => !filedKeys.has(`${etf}|${s.effectiveDate}`)),
    ).map((s) => ({
      ...s,
      daysUntilEffective: Math.round(
        (Date.parse(`${s.effectiveDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
      ),
    }))

    const updatedAt = rows.reduce<string | null>((max, r) => {
      const d = toDateStr(r.updated_at)
      return d && (max == null || d > max) ? d : max
    }, null)

    const tStats = Date.now()
    // Issue #342：請求路徑只讀 DB 快照單列 SELECT，不即時計算、不觸發背景重算；
    // 快照缺／壞時 stats 為 null（降級），快照過期照樣回傳，由頁面揭露計算時間。
    const snapshot = parseSnapshotStats(await getEtfRebalanceStatsSnapshot().catch(() => null))
    const stats = snapshot?.stats ?? null
    const statsComputedAt = snapshot?.computedAt ?? null
    const statsMs = Date.now() - tStats

    const payload: EtfRebalancePayload = { updatedAt, upcoming, recent, upcomingReviews, stats, statsComputedAt }
    payloadCache = { at: Date.now(), today, payload }
    return { payload, timings: { eventsMs, namesMs, statsMs } }
  })().finally(() => {
    payloadInFlight = null
  })

  const res = await payloadInFlight
  return { ...res, cacheHit: false }
}

export async function getEtfRebalancePayload(): Promise<EtfRebalancePayload> {
  const { payload } = await getEtfRebalancePayloadWithTiming()
  return payload
}
