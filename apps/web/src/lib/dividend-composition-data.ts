/**
 * 配息組成展示（Issue #270 Phase 1a）資料 loader：
 * 讀 #263 管線的 etf_dividend_composition（DB），交純函式組裝視圖模型。
 * best-effort：DB 失敗或無 parsed 資料回傳 null，個股頁該區塊直接缺席。
 * 個股頁 revalidate=3600（ISR）＋ React cache，組成資料低頻變動、不需即時。
 */
import { cache } from 'react'
import { getEtfDividendCompositions } from '@stock/database'
import { buildDividendComposition, type DividendCompositionData } from '@/lib/dividend-composition'

export const getDividendCompositionData = cache(async function getDividendCompositionData(
  symbol: string,
): Promise<DividendCompositionData | null> {
  const rows = await getEtfDividendCompositions(symbol).catch(() => [])
  return buildDividendComposition(
    rows.map((r) => ({
      eval_date: r.eval_date,
      ex_date: r.ex_date,
      pay_date: r.pay_date,
      amount_per_unit: r.amount_per_unit,
      dividend_ratio: r.dividend_ratio,
      interest_ratio: r.interest_ratio,
      equalization_ratio: r.equalization_ratio,
      capital_gain_ratio: r.capital_gain_ratio,
      other_ratio: r.other_ratio,
      dividend_54c_ratio: r.dividend_54c_ratio,
      dividend_71_ratio: r.dividend_71_ratio,
      stage: r.stage,
      parse_status: r.parse_status,
      announced_at: r.announced_at,
    })),
  )
})
