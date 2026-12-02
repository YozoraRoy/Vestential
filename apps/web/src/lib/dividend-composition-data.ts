/**
 * 配息組成展示（Issue #270 Phase 1a）資料 loader：
 * 讀 #263 管線的 etf_dividend_composition（DB），交純函式組裝視圖模型。
 * best-effort：DB 失敗或無 parsed 資料回傳 null，個股頁該區塊直接缺席。
 * 個股頁 revalidate=3600（ISR）＋ React cache，組成資料低頻變動、不需即時。
 *
 * Phase 1b（Issue #281）計算換源：getEffectiveEtfComposition 提供
 * 「近 4 期定案平均」的實際組成給計算端（54C/健保），期數不足回 null 沿用常數。
 */
import { cache } from 'react'
import { getEtfDividendCompositions } from '@stock/database'
import {
  averageFinalComposition,
  buildDividendComposition,
  type CompositionRowInput,
  type DividendCompositionData,
} from '@/lib/dividend-composition'
import {
  getEtfDividendComposition,
  type EtfDividendComposition,
} from '@/lib/etf-dividend-composition'

type CompositionDbRow = Awaited<ReturnType<typeof getEtfDividendCompositions>>[number]

function toRowInput(r: CompositionDbRow): CompositionRowInput {
  return {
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
  }
}

function cleanSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/\.(TW|TWO)$/i, '')
}

export const getDividendCompositionData = cache(async function getDividendCompositionData(
  symbol: string,
): Promise<DividendCompositionData | null> {
  const rows = await getEtfDividendCompositions(symbol).catch(() => [])
  return buildDividendComposition(rows.map(toRowInput))
})

/**
 * 有效配息組成（計算端用）：實際公告近 4 期定案平均覆蓋常數 baseline；
 * 實際平均缺值的欄位（平準金/資本利得全期未揭露）保留 baseline 值。
 * 無足夠定案資料（<2 期可判定）或 DB 失敗 → null，呼叫端沿用常數。
 */
export const getEffectiveEtfComposition = cache(async function getEffectiveEtfComposition(
  symbol: string,
): Promise<EtfDividendComposition | null> {
  const clean = cleanSymbol(symbol)
  const rows = await getEtfDividendCompositions(clean).catch(() => [])
  if (rows.length === 0) return null
  const avg = averageFinalComposition(rows.map(toRowInput))
  if (!avg) return null
  const base = getEtfDividendComposition(clean)
  return {
    symbol: clean,
    name: base.name,
    dividend54cRatio: avg.dividend54cRatio,
    equalizationRatio: avg.equalizationRatio ?? base.equalizationRatio,
    capitalGainRatio: avg.capitalGainRatio ?? base.capitalGainRatio,
    asOfPeriod: `實際公告近 ${avg.periodsUsed} 期定案平均（${avg.evalFrom.slice(0, 7)}～${avg.evalTo.slice(0, 7)}）`,
  }
})

/** 批次預載（多持股路徑用）：回傳 symbol → 有效組成，僅含成功換源者。 */
export async function getEffectiveEtfCompositions(
  symbols: readonly string[],
): Promise<Map<string, EtfDividendComposition>> {
  const unique = [...new Set(symbols.map(cleanSymbol).filter(Boolean))]
  const entries = await Promise.all(
    unique.map(async (s) => [s, await getEffectiveEtfComposition(s)] as const),
  )
  const map = new Map<string, EtfDividendComposition>()
  for (const [s, comp] of entries) {
    if (comp) map.set(s, comp)
  }
  return map
}
