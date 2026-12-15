/**
 * 填息力回測引擎（Issue #247/#248，#275 擴充）：純函式、client-safe、零外部依賴。
 *
 * 判定：每次除息以「除息前一日收盤」為基準價，於觀測窗內找第一個
 * 價格回到基準價的交易日。價格序列須為未還原價（#337/#338：還原價
 * 已內含配息價值、除息跳空不存在，會系統性高估填息率與速度）。雙軌標準：mode='close' 以收盤價判定（嚴格，
 * 預設）；mode='high' 以盤中最高價判定（寬鬆）。
 * 觀測窗截斷（censoring）：「下一次除息日前一日」與「除息後最多
 * maxWindowDays 個交易日（預設 250）」取較早者。
 *
 * 狀態三態（#275）：窗內回補＝filled；未回補且觀測窗已被截斷（下一次
 * 除息）或已完整觀測（達 maxWindowDays）＝discount（貼息逾期）；未回補
 * 且資料在窗內用盡（最新一根 K 線仍落在觀測窗內）＝ongoing（進行中）。
 * 貼息深度：maxDrawdownRate 以「收盤價」計（K 線無最低價欄位），掃描
 * 範圍自除息日起至填息日（已填息）或觀測窗末（未填息），
 * ＝（期間最低收盤 − 基準價）／基準價，負值、0 表示未曾跌破基準價。
 * 回補進度 fillRatio：以除息日收盤為起點、基準價為終點，
 * （最新收盤 − 除息日收盤）／（基準價 − 除息日收盤），夾擠 0–1；
 * 已填息恆為 1。
 * 多期聚合（#275）：options.periodYears 以最後一根 K 線日期為錨，
 * 僅納入近 N 年內的除息事件重新計算摘要。
 *
 * 回測統計擴充（#339，Spec #338）：
 * - 分位數 distribution：已填息事件填息天數的 P25／中位數／P75（線性內插，
 *   與既有 medianFillDays 同一分位定義）、最長填息天數 maxFillDays、
 *   貼息逾期事件最長貼息天數 maxDiscountDays。
 * - 條件機率 conditionalProbabilities：30／60／90 天內填息機率（分母為
 *   已結案 settled 事件＝filled＋discount，ongoing 未結案不入分母），
 *   以及「已知最終填息」條件下的同窗機率（分母為已填息事件）。
 * - 進行中摘要 ongoingCount／latestOngoing：最新一筆進行中事件的回補進度
 *   （fillRatio）與已歷交易日數（elapsedDays）。
 * 不配息（#328）：grade 為 non_distributing 時事件數為 0，上述統計全為
 * null／0，不以填息統計呈現。
 *
 * 評分（0–100，可解釋三維加權，Issue #247 決議）：
 * - 填息率 ×50：已結案事件中窗內成功填息比例（ongoing 不入分母）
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
  /** 僅納入近 N 年除息（以最後一根 K 線日期為錨）；未設定＝全部納入 */
  periodYears?: number
}

export type FillStatus = 'filled' | 'discount' | 'ongoing'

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
  /** 三態：已填息／貼息逾期／進行中（#275） */
  status: FillStatus
  /** 貼息最大回撤率（收盤計，掃描至填息日或窗末）；負值，0＝未曾跌破基準價 */
  maxDrawdownRate: number
  /** 回補進度 0–1；已填息＝1 */
  fillRatio: number
  /** 自除息日起已歷交易日數（除息日＝0；已填息時＝fillDays） */
  elapsedDays: number
}

export type RecoveryGrade = 'excellent' | 'steady' | 'average' | 'warning' | 'insufficient' | 'non_distributing'

/** 已填息事件填息天數分佈（#339）：線性內插分位數；無填息事件時全為 null。 */
export interface FillDaysDistribution {
  /** P25 填息天數（交易日） */
  p25: number | null
  /** 中位數填息天數（＝既有 medianFillDays） */
  median: number | null
  /** P75 填息天數（交易日） */
  p75: number | null
  /** 已填息事件最長填息天數 */
  maxFillDays: number | null
  /** 貼息逾期（discount）事件自除息日起已歷最長天數；無貼息事件為 null */
  maxDiscountDays: number | null
}

/**
 * 條件機率（#339）：30／60／90 天內填息機率。
 * - fillWithin*Days：分母為已結案事件（filled＋discount；ongoing 未結案
 *   不入分母，避免進行中事件稀釋勝率）。
 * - fillWithin*DaysGivenFilled：分母為已填息事件（「已知最終填息」條件下
 *   於窗內填息的比例）；無已填息事件為 null。
 * 已結案事件數為 0 時 fillWithin*Days 為 null。
 */
export interface ConditionalProbabilities {
  fillWithin30Days: number | null
  fillWithin60Days: number | null
  fillWithin90Days: number | null
  fillWithin30DaysGivenFilled: number | null
  fillWithin60DaysGivenFilled: number | null
  fillWithin90DaysGivenFilled: number | null
}

/** 最新一筆進行中（ongoing）除息事件的回補進度（#339 摘要層）。 */
export interface OngoingProgress {
  exDate: string
  /** 回補進度 0–1（同事件層 fillRatio） */
  fillRatio: number
  /** 自除息日起已歷交易日數（同事件層 elapsedDays） */
  elapsedDays: number
  /** 貼息最大回撤率（同事件層 maxDrawdownRate） */
  maxDrawdownRate: number
}

export interface DividendRecoverySummary {
  eventCount: number
  /** 已結案事件數（filled＋discount）；填息率分母，排除 ongoing。 */
  settledCount: number
  filledCount: number
  /** 0–1 */
  fillRate: number | null
  avgFillDays: number | null
  medianFillDays: number | null
  /** 0–100；資料不足為 null */
  score: number | null
  grade: RecoveryGrade
  gradeLabel: string
  /** 歷次事件中最深的貼息回撤率（負值）；無事件為 null */
  worstDrawdownRate: number | null
  /** 填息天數分位數分佈（#339）；無填息事件時各欄為 null */
  distribution: FillDaysDistribution
  /** 30／60／90 天內填息機率與條件機率（#339）；無事件時全為 null */
  conditionalProbabilities: ConditionalProbabilities
  /** 進行中（ongoing）事件數（#339） */
  ongoingCount: number
  /** 最新一筆進行中事件的回補進度；無進行中事件為 null（#339） */
  latestOngoing: OngoingProgress | null
  /** 本次摘要套用的年限篩選；未篩選為 null */
  periodYears: number | null
  events: DividendRecoveryEventResult[]
}

export const RECOVERY_GRADE_LABELS: Record<RecoveryGrade, string> = {
  excellent: '填息王',
  steady: '平穩填息',
  average: '普通',
  warning: '貼息警示',
  insufficient: '資料不足',
  non_distributing: '不配息',
}

/**
 * 不配息（累積型）ETF 的狀態覆寫（Issue #328）：經判定為不配息且實際事件數為 0 時，
 * grade 改為 non_distributing，避免以「資料不足」誤導；已有事件者維持引擎計算結果。
 */
export function withNonDistributingGrade(
  summary: DividendRecoverySummary,
  isNonDistributing: boolean,
): DividendRecoverySummary {
  if (!isNonDistributing || summary.eventCount > 0) return summary
  return { ...summary, grade: 'non_distributing', gradeLabel: RECOVERY_GRADE_LABELS.non_distributing }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DEFAULT_MAX_WINDOW_DAYS = 250
/** 速度分滿分／零分天數邊界（平均填息天數）。 */
const SPEED_FULL_DAYS = 0
const SPEED_ZERO_DAYS = 120

function round4(x: number): number {
  return Math.round(x * 10000) / 10000
}

/**
 * 已排序數列的線性內插分位數（#339；與 numpy linear 法同義）。
 * p=0.5 時等同既有 medianFillDays 的「偶數取中間兩值平均」定義。
 */
export function quantile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null
  const pos = p * (sorted.length - 1)
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]!
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo)
}

/** 以錨點日期回推 N 年的日期字串（YYYY-MM-DD）。 */
function yearsBefore(anchorDate: string, years: number): string {
  const d = new Date(`${anchorDate}T00:00:00Z`)
  d.setUTCFullYear(d.getUTCFullYear() - years)
  return d.toISOString().slice(0, 10)
}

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
  const periodYears =
    options.periodYears != null && Number.isFinite(options.periodYears) && options.periodYears > 0
      ? Math.floor(options.periodYears)
      : null

  const cleanBars = (bars ?? [])
    .filter((b) => b && DATE_RE.test(b.date) && Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
  const barIndexByDate = new Map<string, number>()
  cleanBars.forEach((b, i) => barIndexByDate.set(b.date, i))

  const seen = new Set<string>()
  let cleanEvents = (events ?? [])
    .filter((e) => e && DATE_RE.test(e.exDate) && Number.isFinite(e.cashDividend))
    .filter((e) => (seen.has(e.exDate) ? false : (seen.add(e.exDate), true)))
    .sort((a, b) => a.exDate.localeCompare(b.exDate))

  // 多期聚合：以最後一根 K 線日期為錨，僅保留近 N 年內的除息事件。
  if (periodYears != null && cleanBars.length > 0) {
    const cutoff = yearsBefore(cleanBars[cleanBars.length - 1]!.date, periodYears)
    cleanEvents = cleanEvents.filter((e) => e.exDate >= cutoff)
  }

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
    let minClose = Number.POSITIVE_INFINITY
    for (let i = exIdx; i <= windowEndIdx; i++) {
      const bar = cleanBars[i]!
      if (bar.close < minClose) minClose = bar.close
      const price = mode === 'high' ? (bar.high != null && Number.isFinite(bar.high) ? bar.high : bar.close) : bar.close
      if (price >= referencePrice) {
        fillDays = i - exIdx
        break
      }
    }
    const filled = fillDays != null
    // minClose 於掃描中同步追蹤：已填息時迴圈在填息日即 break，故回撤僅計
    // 至填息日（填息後走勢與貼息無關）；未填息則計至觀測窗末。
    const maxDrawdownRate = round4(Math.min(0, (minClose - referencePrice) / referencePrice))

    const observedCount = windowEndIdx - exIdx + 1
    const status: FillStatus = filled
      ? 'filled'
      : !censoredByNextEvent && observedCount < maxWindowDays
        ? 'ongoing'
        : 'discount'
    const elapsedDays = filled ? fillDays! : windowEndIdx - exIdx

    let fillRatio: number
    if (filled) {
      fillRatio = 1
    } else {
      const exClose = cleanBars[exIdx]!.close
      const lastClose = cleanBars[windowEndIdx]!.close
      const gap = referencePrice - exClose
      fillRatio = gap > 0 ? round4(Math.max(0, Math.min(1, (lastClose - exClose) / gap))) : 0
    }

    results.push({
      exDate: ev.exDate,
      cashDividend: ev.cashDividend,
      referencePrice,
      filled,
      fillDays,
      windowEndDate: cleanBars[windowEndIdx]!.date,
      censoredByNextEvent,
      status,
      maxDrawdownRate,
      fillRatio,
      elapsedDays,
    })
  }

  const eventCount = results.length
  const filledResults = results.filter((r) => r.filled)
  const filledCount = filledResults.length
  // 勝率分母只計已結案（filled＋discount）；ongoing 尚未結案，不入分母。
  const settledCount = results.filter((r) => r.status !== 'ongoing').length
  const fillRate = settledCount > 0 ? filledCount / settledCount : null

  const fillDaysList = filledResults.map((r) => r.fillDays!).sort((a, b) => a - b)
  const avgFillDays = fillDaysList.length > 0 ? fillDaysList.reduce((a, b) => a + b, 0) / fillDaysList.length : null
  const medianFillDays =
    fillDaysList.length > 0
      ? fillDaysList.length % 2 === 1
        ? fillDaysList[Math.floor(fillDaysList.length / 2)]!
        : (fillDaysList[fillDaysList.length / 2 - 1]! + fillDaysList[fillDaysList.length / 2]!) / 2
      : null

  const worstDrawdownRate = eventCount > 0 ? Math.min(...results.map((r) => r.maxDrawdownRate)) : null

  // #339：分位數分佈（僅已填息事件的 fillDays；線性內插）。
  const discountElapsed = results.filter((r) => r.status === 'discount').map((r) => r.elapsedDays)
  const distribution: FillDaysDistribution = {
    p25: quantile(fillDaysList, 0.25),
    median: medianFillDays,
    p75: quantile(fillDaysList, 0.75),
    maxFillDays: fillDaysList.length > 0 ? fillDaysList[fillDaysList.length - 1]! : null,
    maxDiscountDays: discountElapsed.length > 0 ? Math.max(...discountElapsed) : null,
  }

  // #339：30／60／90 天內填息機率與「已知最終填息」條件機率。
  const within = (days: number) => filledResults.filter((r) => r.fillDays! <= days).length
  const conditionalProbabilities: ConditionalProbabilities = {
    fillWithin30Days: settledCount > 0 ? round4(within(30) / settledCount) : null,
    fillWithin60Days: settledCount > 0 ? round4(within(60) / settledCount) : null,
    fillWithin90Days: settledCount > 0 ? round4(within(90) / settledCount) : null,
    fillWithin30DaysGivenFilled: filledCount > 0 ? round4(within(30) / filledCount) : null,
    fillWithin60DaysGivenFilled: filledCount > 0 ? round4(within(60) / filledCount) : null,
    fillWithin90DaysGivenFilled: filledCount > 0 ? round4(within(90) / filledCount) : null,
  }

  // #339：進行中事件摘要（最新一筆進行中事件的回補進度）。
  const ongoingResults = results.filter((r) => r.status === 'ongoing')
  const latestOngoingEvent = ongoingResults.length > 0 ? ongoingResults[ongoingResults.length - 1]! : null
  const latestOngoing: OngoingProgress | null = latestOngoingEvent
    ? {
        exDate: latestOngoingEvent.exDate,
        fillRatio: latestOngoingEvent.fillRatio,
        elapsedDays: latestOngoingEvent.elapsedDays,
        maxDrawdownRate: latestOngoingEvent.maxDrawdownRate,
      }
    : null

  let score: number | null = null
  if (eventCount > 0 && fillRate != null) {
    const ratePart = fillRate * 50
    const speedPart =
      avgFillDays == null
        ? 0
        : 30 * Math.max(0, Math.min(1, 1 - (avgFillDays - SPEED_FULL_DAYS) / (SPEED_ZERO_DAYS - SPEED_FULL_DAYS)))
    const recent = results.filter((r) => r.status !== 'ongoing').slice(-3)
    const recentRate = recent.length > 0 ? recent.filter((r) => r.filled).length / recent.length : 0
    const stabilityPart = recentRate * 20
    score = Math.round((ratePart + speedPart + stabilityPart) * 10) / 10
  }

  const grade = gradeForScore(score)
  return {
    eventCount,
    settledCount,
    filledCount,
    fillRate,
    avgFillDays,
    medianFillDays,
    score,
    grade,
    gradeLabel: RECOVERY_GRADE_LABELS[grade],
    worstDrawdownRate,
    distribution,
    conditionalProbabilities,
    ongoingCount: ongoingResults.length,
    latestOngoing,
    periodYears,
    events: results,
  }
}
