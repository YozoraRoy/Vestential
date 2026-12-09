/**
 * ETF 換股事件衝擊預警（Issue #304／提案 #156）純邏輯層：
 * 事件分組（即將生效／最近生效）、事件窗口報酬計算、跨 ETF 依方向合併統計。
 * 本檔不碰 DB／網路，方便單元測試；資料組裝在 etf-rebalance-data.ts。
 *
 * 統計口徑（規格定稿，D3／D4）：
 * - 以生效日為 T=0（生效日後第一個交易日視為 T），窗口報酬以還原收盤計算：
 *   pre10 = close[T-1]/close[T-11]-1、pre5 = close[T-1]/close[T-6]-1、
 *   post5 = close[T+5]/close[T]-1、post10 = close[T+10]/close[T]-1。
 * - 主數字為淨額：每窗口報酬一律扣除來回交易成本
 *   （買手續費 0.1425% + 賣手續費 0.1425% + 證交稅 0.3% = 0.585%）。
 * - 跨 ETF 依方向（add／remove）合併；n < 8 顯示 N/A（mean/median 回 null）。
 */

export type RebalanceAction = 'add' | 'remove'

export interface RebalanceEventItem {
  etfSymbol: string
  indexName: string
  announceDate: string
  effectiveDate: string
  symbol: string
  nameZh: string | null
  nameEn: string | null
  nameJa: string | null
  action: RebalanceAction
  weightBefore: number | null
  weightAfter: number | null
  aumAtAnnounce: number | null
  /** 估算被動資金流（元）；null = N/A（權重或規模未補錄）。 */
  estFlowTwd: number | null
  sourceUrl: string
  sourceNote: string | null
}

/** 一輪審核（同一 ETF、同生效日）的納入／刪除彙總。 */
export interface RebalanceRound {
  etfSymbol: string
  indexName: string
  announceDate: string
  effectiveDate: string
  /** 距生效日天數（生效日當天 = 0；已生效為負數）。 */
  daysUntilEffective: number
  adds: RebalanceEventItem[]
  removes: RebalanceEventItem[]
  sourceUrl: string
  sourceNote: string | null
}

/** 名單尚未公布的已知審核輪次（事件殼；僅日期與出處，不含任何推估名單）。 */
export interface UpcomingReview {
  etfSymbols: string[]
  indexName: string
  announceDate: string
  effectiveDate: string
  daysUntilEffective: number
  sourceUrl: string
  sourceNote: string | null
  /** 0056 專屬：生效後分 5 個交易日逐步調整權重（D5 註記）。 */
  transitionNote: boolean
}

/** API /api/etf-rebalance 的回應形狀（client 頁面與 server 組裝共用）。 */
export interface EtfRebalancePayload {
  updatedAt: string | null
  upcoming: RebalanceRound[]
  recent: RebalanceRound[]
  upcomingReviews: UpcomingReview[]
  stats: RebalanceStats | null
  /** 統計快照計算完成時間（ISO 8601 UTC）；無快照時 null。 */
  statsComputedAt: string | null
}

export type WindowKey = 'pre10' | 'pre5' | 'post5' | 'post10'
export const WINDOW_KEYS: WindowKey[] = ['pre10', 'pre5', 'post5', 'post10']

export interface DirectionWindowStats {
  n: number
  /** n >= MIN_SAMPLE 才有值，否則 null（UI 顯示 N/A）。單位：小數（0.01 = 1%）。 */
  mean: number | null
  median: number | null
}

export interface RebalanceStats {
  add: Record<WindowKey, DirectionWindowStats>
  remove: Record<WindowKey, DirectionWindowStats>
  /** 納入統計的事件總筆數（有任一窗口可計算者）。 */
  eventCount: number
  /** 來回交易成本（小數），UI 標示口徑用。 */
  roundTripCost: number
  minSample: number
}

/** 統計樣本門檻：n < 8 顯示 N/A（D3）。 */
export const MIN_SAMPLE = 8
/** 來回交易成本：買 0.1425% + 賣 0.1425% + 證交稅 0.3%。 */
export const ROUND_TRIP_COST = 0.001425 + 0.001425 + 0.003
/** 「最近生效」區塊回溯天數。 */
export const RECENT_WINDOW_DAYS = 90

/**
 * DB 日期欄位正規化為 'YYYY-MM-DD'：SQLite 回字串、Azure SQL（mssql）
 * 對 DATETIME2 欄位回 JS Date 物件，兩者都要能處理；無法解析回 null。
 */
export function toDateStr(v: unknown): string | null {
  if (v == null) return null
  if (v instanceof Date) {
    return Number.isFinite(v.getTime()) ? v.toISOString().slice(0, 10) : null
  }
  const s = String(v)
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null
}

/** 'YYYY-MM-DD' 字串相減天數（以 UTC 午夜計，避免時區誤差）。 */
export function daysBetween(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00Z`)
  const to = Date.parse(`${toDate}T00:00:00Z`)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0
  return Math.round((to - from) / 86_400_000)
}

interface RawEventLike {
  etfSymbol: string
  indexName: string
  announceDate: string
  effectiveDate: string
  symbol: string
  nameZh?: string | null
  nameEn?: string | null
  nameJa?: string | null
  action: RebalanceAction
  weightBefore: number | null
  weightAfter: number | null
  aumAtAnnounce: number | null
  estFlowTwd: number | null
  sourceUrl: string
  sourceNote: string | null
}

/** 把事件列依 (ETF, 生效日) 分組成輪次；upcoming 升冪、recent 降冪。 */
export function groupRounds(
  events: RawEventLike[],
  today: string,
): { upcoming: RebalanceRound[]; recent: RebalanceRound[] } {
  const byKey = new Map<string, RebalanceRound>()
  for (const e of events) {
    const key = `${e.etfSymbol}|${e.effectiveDate}`
    let round = byKey.get(key)
    if (!round) {
      round = {
        etfSymbol: e.etfSymbol,
        indexName: e.indexName,
        announceDate: e.announceDate,
        effectiveDate: e.effectiveDate,
        daysUntilEffective: daysBetween(today, e.effectiveDate),
        adds: [],
        removes: [],
        sourceUrl: e.sourceUrl,
        sourceNote: e.sourceNote,
      }
      byKey.set(key, round)
    }
    const item: RebalanceEventItem = {
      etfSymbol: e.etfSymbol,
      indexName: e.indexName,
      announceDate: e.announceDate,
      effectiveDate: e.effectiveDate,
      symbol: e.symbol,
      nameZh: e.nameZh ?? null,
      nameEn: e.nameEn ?? null,
      nameJa: e.nameJa ?? null,
      action: e.action,
      weightBefore: e.weightBefore,
      weightAfter: e.weightAfter,
      aumAtAnnounce: e.aumAtAnnounce,
      estFlowTwd: e.estFlowTwd,
      sourceUrl: e.sourceUrl,
      sourceNote: e.sourceNote,
    }
    if (e.action === 'add') round.adds.push(item)
    else round.removes.push(item)
  }
  const rounds = [...byKey.values()]
  for (const r of rounds) {
    r.adds.sort((a, b) => a.symbol.localeCompare(b.symbol))
    r.removes.sort((a, b) => a.symbol.localeCompare(b.symbol))
  }
  const upcoming = rounds
    .filter((r) => r.effectiveDate >= today)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.etfSymbol.localeCompare(b.etfSymbol))
  const recentCutoff = addDays(today, -RECENT_WINDOW_DAYS)
  const recent = rounds
    .filter((r) => r.effectiveDate < today && r.effectiveDate >= recentCutoff)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || a.etfSymbol.localeCompare(b.etfSymbol))
  return { upcoming, recent }
}

/** 'YYYY-MM-DD' 加減天數（UTC）。 */
export function addDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(ms)) return date
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10)
}

export interface PriceBar {
  date: string
  close: number
}

/**
 * 單一事件的四窗口毛報酬（還原收盤）。bars 須為升冪、僅交易日。
 * T = 生效日當天（若生效日非交易日，取其後第一個交易日）。
 * 任一窗口資料不足回 null（該事件不計入該窗口樣本）。
 */
export function computeWindowReturns(
  bars: PriceBar[],
  effectiveDate: string,
): Record<WindowKey, number | null> {
  const out: Record<WindowKey, number | null> = { pre10: null, pre5: null, post5: null, post10: null }
  if (bars.length === 0) return out
  const t = bars.findIndex((b) => b.date >= effectiveDate)
  if (t < 0) return out
  const closeAt = (i: number): number | null => {
    if (i < 0 || i >= bars.length) return null
    const c = bars[i]!.close
    return Number.isFinite(c) && c > 0 ? c : null
  }
  const ret = (from: number | null, to: number | null): number | null =>
    from != null && to != null ? to / from - 1 : null
  out.pre10 = ret(closeAt(t - 11), closeAt(t - 1))
  out.pre5 = ret(closeAt(t - 6), closeAt(t - 1))
  out.post5 = ret(closeAt(t), closeAt(t + 5))
  out.post10 = ret(closeAt(t), closeAt(t + 10))
  return out
}

/** 毛報酬 → 淨額（扣除來回交易成本）。 */
export function netOfCost(gross: number): number {
  return gross - ROUND_TRIP_COST
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]!
  return (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** 一組淨額報酬 → 統計（n < MIN_SAMPLE 時 mean/median 為 null）。 */
export function summarizeReturns(values: number[]): DirectionWindowStats {
  const n = values.length
  if (n < MIN_SAMPLE) return { n, mean: null, median: null }
  const sorted = [...values].sort((a, b) => a - b)
  const mean = values.reduce((s, v) => s + v, 0) / n
  return { n, mean, median: median(sorted) }
}

/**
 * 跨 ETF 依方向合併統計。輸入為每筆事件的毛窗口報酬（null = 該窗口不可算），
 * 內部轉淨額後彙總。
 */
export function aggregateStats(
  events: Array<{ action: RebalanceAction; returns: Record<WindowKey, number | null> }>,
): RebalanceStats {
  const buckets: Record<RebalanceAction, Record<WindowKey, number[]>> = {
    add: { pre10: [], pre5: [], post5: [], post10: [] },
    remove: { pre10: [], pre5: [], post5: [], post10: [] },
  }
  let eventCount = 0
  for (const e of events) {
    let counted = false
    for (const k of WINDOW_KEYS) {
      const gross = e.returns[k]
      if (gross != null && Number.isFinite(gross)) {
        buckets[e.action][k].push(netOfCost(gross))
        counted = true
      }
    }
    if (counted) eventCount += 1
  }
  const build = (dir: RebalanceAction): Record<WindowKey, DirectionWindowStats> => ({
    pre10: summarizeReturns(buckets[dir].pre10),
    pre5: summarizeReturns(buckets[dir].pre5),
    post5: summarizeReturns(buckets[dir].post5),
    post10: summarizeReturns(buckets[dir].post10),
  })
  return {
    add: build('add'),
    remove: build('remove'),
    eventCount,
    roundTripCost: ROUND_TRIP_COST,
    minSample: MIN_SAMPLE,
  }
}
