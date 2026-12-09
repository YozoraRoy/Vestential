/**
 * 填息雷達與回測地圖視覺化組裝（Issue #340，Spec #338）：
 * 純函式、client-safe、零外部依賴。輸入為 #339 API 回傳的
 * DividendRecoverySummary／benchmark items，輸出為圖表可直接渲染的
 * 資料結構（分佈直方圖、貼息回撤警示等級、標竿散佈點與象限）。
 * 統計本身不阻塞讀取路徑：此處只重組已由快取 API 回傳的數字，
 * 不重算、不打上游。
 */
import type { DividendRecoveryEventResult, DividendRecoverySummary } from './fill-dividend-recovery'
import type { DividendRecoveryResult } from './dividend-recovery-data'

/** 填息天數分佈直方圖桶界（交易日；最後一桶為 90 天以上）。 */
export const FILL_DAYS_BUCKET_EDGES = [0, 1, 5, 10, 30, 60, 90] as const

export interface FillDaysBucket {
  /** 桶下界（含） */
  min: number
  /** 桶上界（含）；null＝無上界（90 天以上） */
  max: number | null
  /** 落入此桶的已填息事件數 */
  count: number
}

/**
 * 歷次已填息事件的填息天數直方圖（#340 雷達分佈條）。
 * 未填息（貼息／進行中）事件不計入桶，另以 discountCount／ongoingCount 回報。
 */
export function buildFillDaysHistogram(events: DividendRecoveryEventResult[]): {
  buckets: FillDaysBucket[]
  filledCount: number
  discountCount: number
  ongoingCount: number
} {
  const buckets: FillDaysBucket[] = FILL_DAYS_BUCKET_EDGES.map((min, i) => ({
    min,
    max: i + 1 < FILL_DAYS_BUCKET_EDGES.length ? FILL_DAYS_BUCKET_EDGES[i + 1]! - 1 : null,
    count: 0,
  }))
  let filledCount = 0
  let discountCount = 0
  let ongoingCount = 0
  for (const e of events ?? []) {
    if (e.status === 'discount') {
      discountCount++
      continue
    }
    if (e.status === 'ongoing') {
      ongoingCount++
      continue
    }
    if (e.fillDays == null) continue
    filledCount++
    const days = e.fillDays
    // 找到 days 落入的最大下界桶（0 天桶只收 0；1 天桶只收 1；其餘為區間）。
    let idx = 0
    for (let i = 0; i < FILL_DAYS_BUCKET_EDGES.length; i++) {
      if (days >= FILL_DAYS_BUCKET_EDGES[i]!) idx = i
    }
    buckets[idx]!.count++
  }
  return { buckets, filledCount, discountCount, ongoingCount }
}

/** 貼息回撤警示等級（#340）：以歷次最深貼息回撤率分級。 */
export type DrawdownAlertLevel = 'none' | 'low' | 'watch' | 'high'

export function classifyDrawdownAlert(worstDrawdownRate: number | null): DrawdownAlertLevel {
  if (worstDrawdownRate == null || worstDrawdownRate >= 0) return 'none'
  if (worstDrawdownRate > -0.05) return 'low'
  if (worstDrawdownRate > -0.1) return 'watch'
  return 'high'
}

/** 標竿散佈象限：以池中位數填息率／中位數平均天數為分界。 */
export type BenchmarkQuadrant = 'star' | 'steady' | 'fast' | 'lagging'

export interface BenchmarkScatterPoint {
  symbol: string
  /** 填息率 0–1 */
  fillRate: number
  /** 平均填息天數（無平均值時退回中位數） */
  avgFillDays: number
  medianFillDays: number | null
  score: number | null
  grade: DividendRecoverySummary['grade']
  eventCount: number
  quadrant: BenchmarkQuadrant
  /** 池內排名（score 高→低，同分以填息率高者先） */
  rank: number
}

export interface BenchmarkScatter {
  points: BenchmarkScatterPoint[]
  /** 池中位數填息率（象限水平分界） */
  medianFillRate: number | null
  /** 池中位數平均填息天數（象限垂直分界） */
  medianAvgFillDays: number | null
  /** 未進入散佈圖者：不配息（non_distributing）或無統計 */
  excluded: { symbol: string; reason: 'non_distributing' | 'insufficient' }[]
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * 標竿對比地圖散佈資料（#340 DividendRecoveryMap）：
 * x＝平均填息天數、y＝填息率；象限以池中位數切分。
 * 不配息標的（#328，grade non_distributing）與無填息統計者不進散佈圖，
 * 列入 excluded 並由元件顯示「不配息」說明，而非空圖表或填息數字。
 */
export function buildBenchmarkScatter(items: DividendRecoveryResult[]): BenchmarkScatter {
  const points: BenchmarkScatterPoint[] = []
  const excluded: BenchmarkScatter['excluded'] = []
  for (const item of items ?? []) {
    const s = item.summary
    if (!s || s.grade === 'non_distributing' || s.fillRate == null || s.eventCount === 0) {
      excluded.push({
        symbol: item.symbol,
        reason: s?.grade === 'non_distributing' ? 'non_distributing' : 'insufficient',
      })
      continue
    }
    const avgFillDays = s.avgFillDays ?? s.medianFillDays ?? 0
    points.push({
      symbol: item.symbol,
      fillRate: s.fillRate,
      avgFillDays,
      medianFillDays: s.medianFillDays,
      score: s.score,
      grade: s.grade,
      eventCount: s.eventCount,
      quadrant: 'lagging',
      rank: 0,
    })
  }

  const medianFillRate = medianOf(points.map((p) => p.fillRate))
  const medianAvgFillDays = medianOf(points.map((p) => p.avgFillDays))
  for (const p of points) {
    const fast = medianAvgFillDays == null ? true : p.avgFillDays <= medianAvgFillDays
    const highRate = medianFillRate == null ? true : p.fillRate >= medianFillRate
    p.quadrant = highRate ? (fast ? 'star' : 'steady') : fast ? 'fast' : 'lagging'
  }

  const ranked = [...points].sort((a, b) => {
    const scoreDiff = (b.score ?? -1) - (a.score ?? -1)
    if (scoreDiff !== 0) return scoreDiff
    return b.fillRate - a.fillRate
  })
  ranked.forEach((p, i) => {
    p.rank = i + 1
  })
  return { points: ranked, medianFillRate, medianAvgFillDays, excluded }
}
