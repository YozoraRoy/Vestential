/**
 * Issue #168：除權息前後窗口報酬統計（純函式、零 I/O）。
 *
 * 比率一律以小數回傳（如 0.0123 = 1.23%），四捨五入與百分比顯示交由 UI 層處理。
 * 缺資料事件回傳 `enoughData: false` 並排除於平均之外，絕不以 0 補值。
 */

export const EX_WINDOW_COSTS = {
  /** 券商手續費單邊 0.1425%（不計低消與券商折扣） */
  feeRateOneWay: 0.001425,
  /** 賣出證交稅 0.3% */
  taxRateSell: 0.003,
  /** 二代健保補充保費 2.11% */
  nhiRate: 0.0211,
  /** 單次股利 >= 20,000 元門檻 */
  nhiThreshold: 20_000,
} as const

export interface ExDividendWindowInputEvent {
  exDate: string
  cashDividend: number
  prevClose: number | null | undefined
  exOpen?: number | null
  exClose: number | null | undefined
  /** 除息前 5 個交易日收盤價（依時間舊到新排列，共 5 筆：[T-5..T-1] 或 T-6..T-1 中對齊的 5 筆） */
  pre5Closes: Array<number | null | undefined>
  /** 除息後 20 個交易日收盤價（依時間舊到新排列，共 20 筆：[T+1..T+20]） */
  post20Closes: Array<number | null | undefined>
}

export interface ExDividendWindowStatItem {
  exDate: string
  cashDividend: number
  prevClose: number | null
  enoughData: boolean
  pre5Return: number | null
  post20Return: number | null
  gapFillPct: number | null
  netYieldAfterTax: number | null
}

export interface ExDividendWindowSummary {
  validCount: number
  avgPre5Return: number | null
  avgPost20Return: number | null
  avgGapFillPct: number | null
  avgNetYieldAfterTax: number | null
}

function isValidPrice(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

/**
 * 計算單筆除權息事件的前後窗口報酬、跳空回填率與稅費後淨殖利率。
 * @param assumedShares 用於判斷單次股利是否達二代健保 2 萬元門檻（預設 1,000 股＝1 張）
 */
export function evaluateExDividendWindowEvent(
  ev: ExDividendWindowInputEvent,
  assumedShares = 1000,
): ExDividendWindowStatItem {
  const cashDiv = typeof ev.cashDividend === 'number' && Number.isFinite(ev.cashDividend) && ev.cashDividend >= 0
    ? ev.cashDividend
    : 0
  const prevClose = isValidPrice(ev.prevClose) ? ev.prevClose : null
  const exClose = isValidPrice(ev.exClose) ? ev.exClose : null
  const preValid = (ev.pre5Closes ?? []).filter(isValidPrice)
  const postValid = (ev.post20Closes ?? []).filter(isValidPrice)

  if (prevClose == null || exClose == null || preValid.length < 5 || postValid.length < 20) {
    return {
      exDate: ev.exDate,
      cashDividend: cashDiv,
      prevClose,
      enoughData: false,
      pre5Return: null,
      post20Return: null,
      gapFillPct: null,
      netYieldAfterTax: null,
    }
  }

  const preStart = preValid[0]!
  const preEnd = preValid[4]!
  const postEnd = postValid[19]!
  const refPrice = prevClose - cashDiv

  const pre5Return = preEnd / preStart - 1
  const post20Return = postEnd / exClose - 1

  const denom = prevClose - refPrice
  const gapFillPct = denom > 0 ? (postEnd - refPrice) / denom : null

  // 淨殖利率（假設持有 assumedShares 股，或依股利總額判定是否扣 2.11% 補充保費）
  const tradeCostPerShare = prevClose * (EX_WINDOW_COSTS.feeRateOneWay * 2 + EX_WINDOW_COSTS.taxRateSell)
  const grossDivTotal = cashDiv * Math.max(1, assumedShares)
  const nhiPerShare = grossDivTotal >= EX_WINDOW_COSTS.nhiThreshold ? cashDiv * EX_WINDOW_COSTS.nhiRate : 0
  const netYieldAfterTax = (cashDiv - tradeCostPerShare - nhiPerShare) / prevClose

  return {
    exDate: ev.exDate,
    cashDividend: cashDiv,
    prevClose,
    enoughData: true,
    pre5Return,
    post20Return,
    gapFillPct,
    netYieldAfterTax,
  }
}

export function computeExDividendWindowStats(
  events: ExDividendWindowInputEvent[],
  opts?: { limit?: number; assumedShares?: number },
): { events: ExDividendWindowStatItem[]; summary: ExDividendWindowSummary } {
  const limit = Math.max(1, Math.min(10, Math.round(opts?.limit ?? 3)))
  const picked = (events ?? []).slice(0, limit)
  const evaluated = picked.map((e) => evaluateExDividendWindowEvent(e, opts?.assumedShares ?? 1000))
  const valid = evaluated.filter((e) => e.enoughData)

  const summary: ExDividendWindowSummary = {
    validCount: valid.length,
    avgPre5Return: avg(valid.map((e) => e.pre5Return!).filter((v) => v != null)),
    avgPost20Return: avg(valid.map((e) => e.post20Return!).filter((v) => v != null)),
    avgGapFillPct: avg(valid.map((e) => e.gapFillPct).filter((v): v is number => v != null)),
    avgNetYieldAfterTax: avg(valid.map((e) => e.netYieldAfterTax!).filter((v) => v != null)),
  }

  return { events: evaluated, summary }
}
