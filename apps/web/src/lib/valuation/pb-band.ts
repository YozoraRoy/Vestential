/**
 * Issue #214：股價淨值比河流圖（PB / PE / Price Band）純函式計算引擎（零 I/O）。
 */

export type ValuationBasis = 'PB' | 'PE' | 'PRICE'
export type ValuationZone = 'cheap' | 'fair' | 'expensive'

export interface ValuationHistoryPoint {
  date: string
  close: number
  pb?: number | null
  pe?: number | null
}

export interface ValuationBandSeriesPoint {
  date: string
  close: number
  ratio: number
  p20Price: number
  p50Price: number
  p80Price: number
}

export interface ValuationBandResult {
  basis: ValuationBasis
  sampleCount: number
  currentDate: string
  currentPrice: number
  currentRatio: number
  p20Ratio: number
  p50Ratio: number
  p80Ratio: number
  p20Price: number
  p50Price: number
  p80Price: number
  /** 目前位階百分比（0 = 歷史最低，100 = 歷史最高） */
  percentilePct: number
  zone: ValuationZone
  /** 以 3 年回歸至歷史 P50 中位數推算的隱含年化預期報酬（%） */
  impliedAnnualReturnPct: number
  series: ValuationBandSeriesPoint[]
}

const MIN_RATIO_SAMPLES = 10

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]!
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  const frac = pos - lo
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function computePercentileRank(sorted: number[], value: number): number {
  if (sorted.length === 0) return 50
  let belowOrEqual = 0
  for (const v of sorted) {
    if (v <= value) belowOrEqual += 1
  }
  return Math.round((belowOrEqual / sorted.length) * 1000) / 10
}

/**
 * 依歷史序列計算 PB / PE / 股價分位帶（P20 / P50 / P80）與隱含預期報酬。
 * 資料不足 3 筆有效點時回傳 null。
 */
export interface ComputeValuationBandOptions {
  /**
   * #441：指定優先估值基準。一般股傳 'PE'、金融股傳 'PB'，
   * 避免非金融股因 PB 樣本較多而被優先選用。
   * 指定後僅使用該基準（樣本不足時降級 PRICE，不改用另一基準）；
   * 未指定時維持既有行為（PB 優先、其次 PE），不影響個股頁河流圖。
   */
  preferredBasis?: 'PE' | 'PB'
}

export function computeValuationBand(
  points: ValuationHistoryPoint[],
  options?: ComputeValuationBandOptions,
): ValuationBandResult | null {
  const validClose = (points ?? [])
    .filter((p) => p && typeof p.close === 'number' && Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date))

  if (validClose.length < 3) return null

  const pbPoints = validClose.filter((p) => typeof p.pb === 'number' && Number.isFinite(p.pb) && p.pb > 0)
  const pePoints = validClose.filter((p) => typeof p.pe === 'number' && Number.isFinite(p.pe) && p.pe > 0)

  let basis: ValuationBasis = 'PRICE'
  let activePoints = validClose

  const lastClose = validClose[validClose.length - 1]!
  // #452：BWIBBU 最新樣本常落後最新收盤 1 個交易日（當日未公布），
  // 可用性以最新倍數樣本判定，不要求與最新收盤同日；但樣本逾 14 日曆日視為過期降級。
  const ratioFresh = (pts: ValuationHistoryPoint[]) => {
    if (pts.length < MIN_RATIO_SAMPLES) return false
    const lastRatioDate = Date.parse(`${pts[pts.length - 1]!.date}T00:00:00Z`)
    const lastCloseDate = Date.parse(`${lastClose.date}T00:00:00Z`)
    return Number.isFinite(lastRatioDate) && Number.isFinite(lastCloseDate)
      && (lastCloseDate - lastRatioDate) / 86_400_000 <= 14
  }
  const pbUsable = ratioFresh(pbPoints)
  const peUsable = ratioFresh(pePoints)
  const order: Array<'PB' | 'PE'> = options?.preferredBasis
    ? [options.preferredBasis]
    : ['PB', 'PE']
  for (const candidate of order) {
    if (candidate === 'PB' && pbUsable) { basis = 'PB'; activePoints = pbPoints; break }
    if (candidate === 'PE' && peUsable) { basis = 'PE'; activePoints = pePoints; break }
  }

  const getRatio = (p: ValuationHistoryPoint): number => {
    if (basis === 'PB') return p.pb!
    if (basis === 'PE') return p.pe!
    return p.close
  }

  const ratios = activePoints.map(getRatio)
  const sorted = [...ratios].sort((a, b) => a - b)

  const p20Ratio = round2(quantile(sorted, 0.2))
  const p50Ratio = round2(quantile(sorted, 0.5))
  const p80Ratio = round2(quantile(sorted, 0.8))

  const last = activePoints[activePoints.length - 1]!
  const currentPrice = round2(last.close)
  const currentRatio = round2(getRatio(last))

  const series: ValuationBandSeriesPoint[] = activePoints.map((p) => {
    const r = getRatio(p)
    const unitPerShare = basis === 'PRICE' ? 1 : p.close / r
    return {
      date: p.date,
      close: round2(p.close),
      ratio: round2(r),
      p20Price: round2(p20Ratio * unitPerShare),
      p50Price: round2(p50Ratio * unitPerShare),
      p80Price: round2(p80Ratio * unitPerShare),
    }
  })

  const lastBand = series[series.length - 1]!
  const percentilePct = computePercentileRank(sorted, currentRatio)

  // #441 三態邊界與持股訊號一致：百分位 <=20 便宜、20–80 普通、>80 貴
  let zone: ValuationZone = 'fair'
  if (percentilePct <= 20) zone = 'cheap'
  else if (percentilePct > 80) zone = 'expensive'

  const impliedAnnualReturnPct =
    currentPrice > 0 && lastBand.p50Price > 0
      ? round2((Math.pow(lastBand.p50Price / currentPrice, 1 / 3) - 1) * 100)
      : 0

  return {
    basis,
    sampleCount: activePoints.length,
    currentDate: last.date,
    currentPrice,
    currentRatio,
    p20Ratio,
    p50Ratio,
    p80Ratio,
    p20Price: lastBand.p20Price,
    p50Price: lastBand.p50Price,
    p80Price: lastBand.p80Price,
    percentilePct,
    zone,
    impliedAnnualReturnPct,
    series,
  }
}
