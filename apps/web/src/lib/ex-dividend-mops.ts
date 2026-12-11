/**
 * /ex-dividend 未來預告配息金額：MOPS 公告補值（Issue #361）。
 * 純函式、client-safe、零外部依賴。
 *
 * 背景：預告金額只吃 TWSE TWT48U 快取，參考價未定前金額為 0，
 * 頁面只能顯示「待公告」。站上已有 MOPS 投信收益分配公告同步
 *（`etf_dividend_composition`，平日 17:40 排程），其 `amount_per_unit`
 * 即為已公告金額；本檔只決定「該用哪一筆」，不讀 DB、不打上游。
 */

/** MOPS 配息組成公告列的最小取值形狀（`EtfDividendCompositionRow` 的子集）。 */
export interface MopsDividendRow {
  ex_date: string | null
  amount_per_unit: number | null
  stage: string
  announced_at: string
  parse_status: string
}

export type MopsCashDividendStage = 'estimated' | 'final'

export interface ResolvedUpcomingCashDividend {
  cashDividend: number
  /** 金額來源：twse＝TWT48U 參考價推導；mops＝MOPS 投信收益分配公告補上 */
  source: 'twse' | 'mops'
  /** MOPS 公告階段；來源為 twse 時為 null */
  stage: MopsCashDividendStage | null
}

/**
 * 從 MOPS 配息組成公告中，挑出與指定除息日相符的一筆金額。
 * - 採 `parse_status = 'parsed'` 的列；`stage = 'estimated'` 的列則也採
 *   `parse_status = 'needs_review'` 者——預估公告本來就沒有組成占比，
 *   同步端一律以 needs_review 入庫（見 sync-etf-dividend），但金額仍可
 *   用於未來預告（頁面以「預估」標籤顯示）。`final` 階段仍要求 parsed。
 * - 採用的列一律須 `amount_per_unit > 0`。
 * - 同一除息日有多筆時，`final` 優先於 `estimated`，再取 `announced_at` 最新者。
 * - 無相符列時回傳 null（頁面維持「待公告」）。
 */
export function pickMopsCashDividend(
  rows: MopsDividendRow[],
  exDate: string,
): { amount: number; stage: MopsCashDividendStage } | null {
  let best: MopsDividendRow | null = null
  for (const row of rows ?? []) {
    if (row.ex_date !== exDate) continue
    const usable =
      row.parse_status === 'parsed' ||
      (row.stage === 'estimated' && row.parse_status === 'needs_review')
    if (!usable) continue
    if (row.amount_per_unit == null || row.amount_per_unit <= 0) continue
    if (best == null) {
      best = row
      continue
    }
    const rank = (r: MopsDividendRow) => (r.stage === 'final' ? 0 : 1)
    if (rank(row) < rank(best)) {
      best = row
      continue
    }
    if (rank(row) === rank(best) && row.announced_at > best.announced_at) {
      best = row
    }
  }
  if (best == null) return null
  return {
    amount: best.amount_per_unit as number,
    stage: best.stage === 'final' ? 'final' : 'estimated',
  }
}

/**
 * 決定未來預告列的現金股利：
 * - TWT48U 已有金額（參考價已定）時以 TWT48U 為準，不覆蓋。
 * - TWT48U 為 0 時以 MOPS 公告金額補上，並標示來源與階段。
 * - 兩邊皆無金額時維持 0（頁面顯示「待公告」）。
 */
export function resolveUpcomingCashDividend(
  twseCashDividend: number,
  rows: MopsDividendRow[],
  exDate: string,
): ResolvedUpcomingCashDividend {
  if (twseCashDividend > 0) {
    return { cashDividend: twseCashDividend, source: 'twse', stage: null }
  }
  const mops = pickMopsCashDividend(rows, exDate)
  if (mops == null) {
    return { cashDividend: 0, source: 'twse', stage: null }
  }
  return { cashDividend: mops.amount, source: 'mops', stage: mops.stage }
}
