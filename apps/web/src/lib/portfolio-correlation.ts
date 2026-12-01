/**
 * 持股相關性計算（Issue #195 補完）：純函式、零 I/O。
 *
 * 輸入各標的的日收盤序列，對齊共同交易日後以日報酬計算 Pearson 相關係數。
 * 資料邊界（依 #195 規格）：任一配對的共同報酬樣本 < minDays（預設 60）
 * 不列入；全數配對皆不足 → 回 null（絕不以假資料補齊）。零變異數
 * （價格不動）配對跳過；NaN 一律防護。
 */

export interface PricePoint {
  date: string
  close: number
}

export interface CorrelationPair {
  a: string
  b: string
  /** -1 ~ 1 */
  correlation: number
  /** 共同報酬樣本數 */
  days: number
}

export interface CorrelationResult {
  pairs: CorrelationPair[]
  /** 相關性 ≥ highThreshold 的配對（同步漲跌的隱形集中風險） */
  highPairs: CorrelationPair[]
  symbolsUsed: string[]
  minDays: number
  highThreshold: number
}

export interface CorrelationOptions {
  minDays?: number
  highThreshold?: number
}

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length
  if (n < 2 || n !== ys.length) return null
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx
    const dy = ys[i]! - my
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  }
  if (sxx <= 0 || syy <= 0) return null // 零變異數：無從判定相關性
  const r = sxy / Math.sqrt(sxx * syy)
  if (!Number.isFinite(r)) return null
  return Math.max(-1, Math.min(1, r))
}

/** 由收盤序列取「日期 → 日報酬」Map（首日無報酬）。 */
function returnsByDate(points: PricePoint[]): Map<string, number> {
  const sorted = [...points]
    .filter((p) => p && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
  const out = new Map<string, number>()
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!.close
    const cur = sorted[i]!.close
    const r = cur / prev - 1
    if (Number.isFinite(r)) out.set(sorted[i]!.date, r)
  }
  return out
}

export function computeCorrelationPairs(
  seriesMap: Map<string, PricePoint[]> | Record<string, PricePoint[]>,
  options: CorrelationOptions = {},
): CorrelationResult | null {
  const minDays = Math.max(2, Math.floor(options.minDays ?? 60))
  const highThreshold = options.highThreshold ?? 0.8

  const entries: [string, Map<string, number>][] = (
    seriesMap instanceof Map ? [...seriesMap.entries()] : Object.entries(seriesMap)
  )
    .map(([symbol, points]) => [symbol, returnsByDate(points ?? [])] as [string, Map<string, number>])
    .filter(([, rets]) => rets.size >= minDays)
    .sort(([a], [b]) => a.localeCompare(b))

  if (entries.length < 2) return null

  const pairs: CorrelationPair[] = []
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const [a, ra] = entries[i]!
      const [b, rb] = entries[j]!
      const xs: number[] = []
      const ys: number[] = []
      for (const [date, r] of ra) {
        const other = rb.get(date)
        if (other != null) {
          xs.push(r)
          ys.push(other)
        }
      }
      if (xs.length < minDays) continue
      const corr = pearson(xs, ys)
      if (corr == null) continue
      pairs.push({ a, b, correlation: Math.round(corr * 10000) / 10000, days: xs.length })
    }
  }

  if (pairs.length === 0) return null
  pairs.sort((x, y) => y.correlation - x.correlation)
  const highPairs = pairs.filter((p) => p.correlation >= highThreshold)
  return {
    pairs,
    highPairs,
    symbolsUsed: entries.map(([s]) => s),
    minDays,
    highThreshold,
  }
}
