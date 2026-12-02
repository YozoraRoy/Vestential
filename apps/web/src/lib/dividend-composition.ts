/**
 * 配息組成展示（Issue #270 Phase 1a）純函式視圖模型：
 * 把 etf_dividend_composition 的 DB 列（#263 管線）整理成個股頁要顯示的
 * 「最新一期＋近期歷史」。規則：
 * - 只用 parse_status = 'parsed' 的列（needs_review 永不展示，不臆測數字）
 * - 同一評價日（期別）可能有預估→定案版本鏈：定案優先，其次取 announced_at 最新
 * - 期別以 eval_date 新→舊排序；current = 第一期
 * - segments 只含非 null 且 > 0 的類別（固定顯示順序）；ratios 保留原始 null 語意
 */
export interface CompositionRowInput {
  eval_date: string
  ex_date: string | null
  pay_date: string | null
  amount_per_unit: number | null
  dividend_ratio: number | null
  interest_ratio: number | null
  equalization_ratio: number | null
  capital_gain_ratio: number | null
  other_ratio: number | null
  dividend_54c_ratio: number | null
  dividend_71_ratio: number | null
  stage: string
  parse_status: string
  announced_at: string
}

export type CompositionSegmentKey = 'dividend' | 'interest' | 'equalization' | 'capitalGain' | 'other'

export const SEGMENT_ORDER: CompositionSegmentKey[] = ['dividend', 'interest', 'equalization', 'capitalGain', 'other']

export interface CompositionSegment {
  key: CompositionSegmentKey
  ratio: number
}

export interface DividendCompositionPeriod {
  evalDate: string
  exDate: string | null
  payDate: string | null
  amountPerUnit: number | null
  stage: 'final' | 'estimated'
  /** 五類占比原始值（0–1），null = 公告未揭露/不適用。 */
  ratios: Record<CompositionSegmentKey, number | null>
  /** 非 null 且 > 0 的類別（固定順序），供占比條與圖例使用。 */
  segments: CompositionSegment[]
  /** 五類占比合計（null 以 0 計）；小於 1 代表公告僅揭露部分組成。 */
  totalRatio: number
  /** 股利所得拆分（占總配息，0–1）；僅 PDF 明細表解析成功時有值。 */
  dividend54cRatio: number | null
  dividend71Ratio: number | null
}

export interface DividendCompositionData {
  current: DividendCompositionPeriod
  /** 含 current 在內、期別新→舊，最多 historyLimit 期。 */
  history: DividendCompositionPeriod[]
}

function isBetterVersion(a: CompositionRowInput, b: CompositionRowInput): boolean {
  const aFinal = a.stage === 'final'
  const bFinal = b.stage === 'final'
  if (aFinal !== bFinal) return aFinal
  return a.announced_at > b.announced_at
}

function toPeriod(r: CompositionRowInput): DividendCompositionPeriod {
  const ratios: Record<CompositionSegmentKey, number | null> = {
    dividend: r.dividend_ratio,
    interest: r.interest_ratio,
    equalization: r.equalization_ratio,
    capitalGain: r.capital_gain_ratio,
    other: r.other_ratio,
  }
  const segments = SEGMENT_ORDER.filter((k) => ratios[k] != null && ratios[k]! > 0).map((k) => ({
    key: k,
    ratio: ratios[k]!,
  }))
  const totalRatio = SEGMENT_ORDER.reduce((sum, k) => sum + (ratios[k] ?? 0), 0)
  return {
    evalDate: r.eval_date,
    exDate: r.ex_date,
    payDate: r.pay_date,
    amountPerUnit: r.amount_per_unit,
    stage: r.stage === 'final' ? 'final' : 'estimated',
    ratios,
    segments,
    totalRatio,
    dividend54cRatio: r.dividend_54c_ratio,
    dividend71Ratio: r.dividend_71_ratio,
  }
}

export function buildDividendComposition(
  rows: CompositionRowInput[],
  historyLimit = 5,
): DividendCompositionData | null {
  const parsed = rows.filter((r) => r.parse_status === 'parsed')
  if (parsed.length === 0) return null
  const byPeriod = new Map<string, CompositionRowInput>()
  for (const r of parsed) {
    const prev = byPeriod.get(r.eval_date)
    if (!prev || isBetterVersion(r, prev)) byPeriod.set(r.eval_date, r)
  }
  const periods = [...byPeriod.values()]
    .sort((a, b) => b.eval_date.localeCompare(a.eval_date))
    .slice(0, Math.max(1, historyLimit))
    .map(toPeriod)
  if (periods.length === 0) return null
  return { current: periods[0]!, history: periods }
}
