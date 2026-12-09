/**
 * 集保籌碼雷達（Issue #292／規格 #291，調整後設計）純函式引擎：
 * TDCC 股權分散週資料（分級 1–15 原始列）→ 週彙總指標＋籌碼四象限診斷。
 *
 * 級距定義（2026-12-03 以 TDCC 官方 OpenData CSV 實測校正）：
 * - 千張大戶：分級 15（1,000,001 股以上）
 * - 中實戶（>400 張）：分級 12–15
 * - 散戶（≤50 張）：分級 1–8（#291 原規格寫 1–7 僅到 40 張，已修正）
 * - 小散戶（<10 張）：分級 1–3
 * - 分級 16（差異數調整）／17（合計）不屬於級距，匯入與解析時一律排除。
 *
 * 比例直接加總 TDCC 公布的「占集保庫存數比例%」（官方值），不以股數重算，
 * 避免與官方四捨五入後數字不一致。四象限僅描述最新一週的持股結構變化方向
 * （健檢資訊），非進出訊號：大戶↑散戶↓＝集中、大戶↓散戶↑＝分散、
 * 同向變動＝換手、幾乎不動＝中立。
 */

/** 一檔股票某一週一個分級的原始列（分級 1–15）。 */
export interface TdccRawRecord {
  /** 資料日期（週五）YYYY-MM-DD */
  dataDate: string
  level: number
  people: number
  shares: number
  /** 占集保庫存數比例 % */
  ratioPct: number
}

export type ChipQuadrant = 'ACCUMULATION' | 'DISTRIBUTION' | 'TURNOVER' | 'NEUTRAL'

/**
 * 警示燈號（Ticket #347，Spec #290 本體）：
 * 綠燈＝籌碼趨於集中、紅燈＝籌碼趨於分散、黃燈＝換手／變化不大、
 * 灰燈＝資料不足（未滿 4 週）或無法判定。燈號為持股結構健檢資訊，非進出訊號。
 */
export type TdccAlertLight = 'green' | 'yellow' | 'red' | 'gray'

/** 資料充足度：未滿 4 週回傳 insufficient_data，杜絕虛假趨勢預測（Spec v1.0）。 */
export type TdccDataStatus = 'ok' | 'insufficient_data'

/** 趨勢判讀所需最少週數（Spec v1.0：歷史資料未滿 4 週時回傳 insufficient_data）。 */
export const TDCC_MIN_WEEKS_FOR_TREND = 4

/** 四象限＋資料充足度 → 警示燈號（純函式）。 */
export function getTdccAlertLight(
  quadrant: ChipQuadrant | null,
  isSufficientData: boolean,
): TdccAlertLight {
  if (!isSufficientData || quadrant == null) return 'gray'
  switch (quadrant) {
    case 'ACCUMULATION':
      return 'green'
    case 'DISTRIBUTION':
      return 'red'
    case 'TURNOVER':
    case 'NEUTRAL':
      return 'yellow'
  }
}

export interface TdccWeeklyMetric {
  dataDate: string
  /** 千張大戶持股比 %（分級 15） */
  bigHolderRatio: number
  /** 中實戶持股比 %（分級 12–15） */
  midHolderRatio: number
  /** 散戶持股比 %（≤50 張，分級 1–8） */
  retailRatio: number
  /** 小散戶持股比 %（<10 張，分級 1–3） */
  smallRetailRatio: number
  /** 千張大戶比週變化（百分點，對前一可用週）；首週為 null */
  bigHolderDeltaPp: number | null
  /** 散戶比週變化（百分點）；首週為 null */
  retailDeltaPp: number | null
}

export interface TdccAnalysisResult {
  symbol: string
  /** 實際可用週數（截斷至 maxWeeks） */
  weekCount: number
  /** 最新一週彙總（含 Δ 與 streak／quadrant 的依據）；無資料為 null */
  latest: TdccWeeklyMetric | null
  /** 週序列（舊 → 新） */
  history: TdccWeeklyMetric[]
  /**
   * 千張大戶連續增持週數：正值＝連續上升週數、負值＝連續下降週數、0＝最新週持平或僅一週。
   */
  bigHolderStreak: number
  /** 四象限診斷；週數 < 2 無法判定時為 null */
  quadrant: ChipQuadrant | null
  /** 資料是否足以做趨勢判讀（週數 ≥ 4，Spec v1.0） */
  isSufficientData: boolean
  /** 未滿 4 週為 insufficient_data */
  dataStatus: TdccDataStatus
  /** 警示燈號（依四象限＋資料充足度） */
  alertLight: TdccAlertLight
}

export const TDCC_BIG_LEVEL = 15
export const TDCC_MID_LEVELS: readonly number[] = [12, 13, 14, 15]
export const TDCC_RETAIL_LEVELS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8]
export const TDCC_SMALL_RETAIL_LEVELS: readonly number[] = [1, 2, 3]

/** 週變化正負判定門檻（百分點）：比例為 2 位小數公布值，<0.01 視為持平。 */
const DELTA_EPS_PP = 0.01

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function sumLevels(records: TdccRawRecord[], levels: readonly number[]): number {
  const set = new Set(levels)
  let sum = 0
  for (const r of records) if (set.has(r.level)) sum += r.ratioPct
  return round2(sum)
}

/** 單週原始列 → 彙總指標（Δ 由 analyzeTdccChips 補上）。 */
export function summarizeTdccWeek(dataDate: string, records: TdccRawRecord[]): TdccWeeklyMetric {
  return {
    dataDate,
    bigHolderRatio: sumLevels(records, [TDCC_BIG_LEVEL]),
    midHolderRatio: sumLevels(records, TDCC_MID_LEVELS),
    retailRatio: sumLevels(records, TDCC_RETAIL_LEVELS),
    smallRetailRatio: sumLevels(records, TDCC_SMALL_RETAIL_LEVELS),
    bigHolderDeltaPp: null,
    retailDeltaPp: null,
  }
}

/**
 * 由原始列（任意順序、可含多週）組裝分析結果。
 * 缺週不補值：Δ 一律對「前一個可用週」計算，呼叫端可由 dataDate 間隔自行判讀。
 */
export function analyzeTdccChips(
  symbol: string,
  records: TdccRawRecord[],
  maxWeeks = 24,
): TdccAnalysisResult {
  const byDate = new Map<string, TdccRawRecord[]>()
  for (const r of records) {
    if (!Number.isInteger(r.level) || r.level < 1 || r.level > 15) continue
    if (!Number.isFinite(r.ratioPct)) continue
    const arr = byDate.get(r.dataDate)
    if (arr) arr.push(r)
    else byDate.set(r.dataDate, [r])
  }
  const dates = [...byDate.keys()].sort().slice(-Math.max(1, maxWeeks))
  const history: TdccWeeklyMetric[] = dates.map((d) => summarizeTdccWeek(d, byDate.get(d)!))
  for (let i = 1; i < history.length; i++) {
    history[i]!.bigHolderDeltaPp = round2(history[i]!.bigHolderRatio - history[i - 1]!.bigHolderRatio)
    history[i]!.retailDeltaPp = round2(history[i]!.retailRatio - history[i - 1]!.retailRatio)
  }

  const latest = history.length ? history[history.length - 1]! : null

  let streak = 0
  if (history.length >= 2) {
    const lastDelta = history[history.length - 1]!.bigHolderDeltaPp!
    if (lastDelta > DELTA_EPS_PP || lastDelta < -DELTA_EPS_PP) {
      const sign = lastDelta > 0 ? 1 : -1
      let count = 0
      for (let i = history.length - 1; i >= 1; i--) {
        const d = history[i]!.bigHolderDeltaPp!
        if (sign > 0 ? d > DELTA_EPS_PP : d < -DELTA_EPS_PP) count++
        else break
      }
      streak = sign * count
    }
  }

  let quadrant: ChipQuadrant | null = null
  if (latest && latest.bigHolderDeltaPp != null && latest.retailDeltaPp != null) {
    const b = latest.bigHolderDeltaPp
    const r = latest.retailDeltaPp
    if (Math.abs(b) <= DELTA_EPS_PP && Math.abs(r) <= DELTA_EPS_PP) quadrant = 'NEUTRAL'
    else if (b > DELTA_EPS_PP && r < -DELTA_EPS_PP) quadrant = 'ACCUMULATION'
    else if (b < -DELTA_EPS_PP && r > DELTA_EPS_PP) quadrant = 'DISTRIBUTION'
    else quadrant = 'TURNOVER'
  }

  return {
    symbol,
    weekCount: history.length,
    latest,
    history,
    bigHolderStreak: streak,
    quadrant,
    isSufficientData: history.length >= TDCC_MIN_WEEKS_FOR_TREND,
    dataStatus: history.length >= TDCC_MIN_WEEKS_FOR_TREND ? 'ok' : 'insufficient_data',
    alertLight: getTdccAlertLight(quadrant, history.length >= TDCC_MIN_WEEKS_FOR_TREND),
  }
}

/** TDCC 代號欄為定寬格式（如 `2330  `），trim＋大寫正規化。 */
export function normalizeTdccSymbol(raw: string): string {
  return raw.trim().toUpperCase()
}

/** `20261127` → `2026-11-27`。 */
export function tdccDateToIso(yyyymmdd: string): string {
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`
}

/**
 * 解析 TDCC 股權分散 CSV 全文，只取指定代號、分級 1–15 的列。
 * 供「快照庫尚無最新週時，API 讀即時 CSV 補上」使用（資料層呼叫）。
 */
export function parseTdccCsvForSymbol(text: string, symbol: string): TdccRawRecord[] {
  const target = normalizeTdccSymbol(symbol)
  const clean = text.replace(/^\uFEFF/, '')
  const out: TdccRawRecord[] = []
  for (const line of clean.split(/\r?\n/)) {
    if (!line || line.startsWith('資料日期')) continue
    const parts = line.split(',')
    if (parts.length < 6) continue
    if (normalizeTdccSymbol(parts[1]!) !== target) continue
    const level = Number(parts[2])
    if (!Number.isInteger(level) || level < 1 || level > 15) continue
    const people = Number(parts[3])
    const shares = Number(parts[4])
    const ratioPct = Number(parts[5])
    if (![people, shares, ratioPct].every(Number.isFinite)) continue
    out.push({ dataDate: tdccDateToIso((parts[0]!).trim()), level, people, shares, ratioPct })
  }
  return out
}
