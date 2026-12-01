/**
 * 填息力回測引擎（Issue #247/#248）：純函式、client-safe、零外部依賴。
 *
 * 判定：每次除息以「除息前一日收盤」為基準價，於觀測窗內找第一個
 * 價格回到基準價的交易日。雙軌標準：mode='close' 以收盤價判定（嚴格，
 * 預設）；mode='high' 以盤中最高價判定（寬鬆）。
 * 觀測窗截斷（censoring）：「下一次除息日前一日」與「除息後最多
 * maxWindowDays 個交易日（預設 250）」取較早者；窗內未回補＝貼息。
 *
 * 評分（0–100，可解釋三維加權，Issue #247 決議）：
 * - 填息率 ×50：窗內成功填息比例
 * - 速度 ×30：平均填息天數映射（0 天→滿分，≥120 天→0 分，線性）
 * - 近期穩定度 ×20：最近 3 次除息的填息率
 * 無事件或資料不足 → score 為 null、grade='insufficient'。
 */

export interface DividendRecord {
  exDate: string
  cashDividend: number
}

export interface HistoricalBar {
  date: string
  close: number
  high?: number | null
}

export type FillMode = 'close' | 'high'

export interface EvaluateOptions {
  mode?: FillMode
  maxWindowDays?: number
}

export interface DividendRecoveryEventResult {
  exDate: string
  cashDividend: number
  /** 除息前一日收盤（填息基準價） */
  referencePrice: number
  filled: boolean
  /** 填息所用交易日數（除息日當日填息＝0）；未填息為 null */
  fillDays: number | null
  /** 觀測窗最後一個交易日（YYYY-MM-DD） */
  windowEndDate: string
  /** 是否因下一次除息截斷觀測窗 */
  censoredByNextEvent: boolean
}

export type RecoveryGrade = 'excellent' | 'steady' | 'average' | 'warning' | 'insufficient'

export interface DividendRecoverySummary {
  eventCount: number
  filledCount: number
  /** 0–1 */
  fillRate: number | null
  avgFillDays: number | null
  medianFillDays: number | null
  /** 0–100；資料不足為 null */
  score: number | null
  grade: RecoveryGrade
  gradeLabel: string
  events: DividendRecoveryEventResult[]
}

export const RECOVERY_GRADE_LABELS: Record<RecoveryGrade, string> = {
  excellent: '填息王',
  steady: '平穩填息',
  average: '普通',
  warning: '貼息警示',
  insufficient: '資料不足',
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DEFAULT_MAX_WINDOW_DAYS = 250
/** 速度分滿分／零分天數邊界（平均填息天數）。 */
const SPEED_FULL_DAYS = 0
const SPEED_ZERO_DAYS = 120

export function gradeForScore(score: number | null): RecoveryGrade {
  if (score == null) return 'insufficient'
  if (score >= 90) return 'excellent'
  if (score >= 70) return 'steady'
  if (score >= 60) return 'average'
  return 'warning'
}

export function evaluateDividendRecovery(
  events: DividendRecord[],
  bars: HistoricalBar[],
  options: EvaluateOptions = {},
): DividendRecoverySummary {
  const mode: FillMode = options.mode === 'high' ? 'high' : 'close'
  const maxWindowDays = Math.max(1, Math.floor(options.maxWindowDays ?? DEFAULT_MAX_WINDOW_DAYS))

  const cleanBars = (bars ?? [])
    .filter((b) => b && DATE_RE.test(b.date) && Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
  const barIndexByDate = new Map<string, number>()
  cleanBars.forEach((b, i) => barIndexByDate.set(b.date, i))

  const seen = new Set<string>()
  const cleanEvents = (events ?? [])
    .filter((e) => e && DATE_RE.test(e.exDate) && Number.isFinite(e.cashDividend))
    .filter((e) => (seen.has(e.exDate) ? false : (seen.add(e.exDate), true)))
    .sort((a, b) => a.exDate.localeCompare(b.exDate))

  const results: DividendRecoveryEventResult[] = []

  for (let ei = 0; ei < cleanEvents.length; ei++) {
    const ev = cleanEvents[ei]!
    // 除息日索引＝第一根 date >= exDate；基準價＝其前一根收盤。
    let exIdx = -1
    for (let i = 0; i < cleanBars.length; i++) {
      if (cleanBars[i]!.date >= ev.exDate) {
        exIdx = i
        break
      }
    }
    if (exIdx <= 0) continue // 無除息前資料或無除息日後資料 → 跳過（不列入統計）
    const referencePrice = cleanBars[exIdx - 1]!.close

    // 觀測窗終點：下一次除息日前一日 vs 除息後 maxWindowDays 個交易日，取較早。
    const nextExDate = ei + 1 < cleanEvents.length ? cleanEvents[ei + 1]!.exDate : null
    let windowEndIdx = Math.min(cleanBars.length - 1, exIdx + maxWindowDays - 1)
    let censoredByNextEvent = false
    if (nextExDate) {
      const nextIdx = barIndexByDate.has(nextExDate)
        ? barIndexByDate.get(nextExDate)!
        : cleanBars.findIndex((b) => b.date >= nextExDate)
      if (nextIdx > 0 && nextIdx - 1 < windowEndIdx) {
        windowEndIdx = nextIdx - 1
        censoredByNextEvent = true
      }
    }
    if (windowEndIdx < exIdx) continue

    let fillDays: number | null = null
    for (let i = exIdx; i <= windowEndIdx; i++) {
      const bar = cleanBars[i]!
      const price = mode === 'high' ? (bar.high != null && Number.isFinite(bar.high) ? bar.high : bar.close) : bar.close
      if (price >= referencePrice) {
        fillDays = i - exIdx
        break
      }
    }

    results.push({
      exDate: ev.exDate,
      cashDividend: ev.cashDividend,
      referencePrice,
      filled: fillDays != null,
      fillDays,
      windowEndDate: cleanBars[windowEndIdx]!.date,
      censoredByNextEvent,
    })
  }

  const eventCount = results.length
  const filledResults = results.filter((r) => r.filled)
  const filledCount = filledResults.length
  const fillRate = eventCount > 0 ? filledCount / eventCount : null

  const fillDaysList = filledResults.map((r) => r.fillDays!).sort((a, b) => a - b)
  const avgFillDays = fillDaysList.length > 0 ? fillDaysList.reduce((a, b) => a + b, 0) / fillDaysList.length : null
  const medianFillDays =
    fillDaysList.length > 0
      ? fillDaysList.length % 2 === 1
        ? fillDaysList[Math.floor(fillDaysList.length / 2)]!
        : (fillDaysList[fillDaysList.length / 2 - 1]! + fillDaysList[fillDaysList.length / 2]!) / 2
      : null

  let score: number | null = null
  if (eventCount > 0 && fillRate != null) {
    const ratePart = fillRate * 50
    const speedPart =
      avgFillDays == null
        ? 0
        : 30 * Math.max(0, Math.min(1, 1 - (avgFillDays - SPEED_FULL_DAYS) / (SPEED_ZERO_DAYS - SPEED_FULL_DAYS)))
    const recent = results.slice(-3)
    const recentRate = recent.length > 0 ? recent.filter((r) => r.filled).length / recent.length : 0
    const stabilityPart = recentRate * 20
    score = Math.round((ratePart + speedPart + stabilityPart) * 10) / 10
  }

  const grade = gradeForScore(score)
  return {
    eventCount,
    filledCount,
    fillRate,
    avgFillDays,
    medianFillDays,
    score,
    grade,
    gradeLabel: RECOVERY_GRADE_LABELS[grade],
    events: results,
  }
}
