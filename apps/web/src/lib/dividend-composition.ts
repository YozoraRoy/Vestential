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

export interface ActualCompositionAverage {
  /** 近 N 期定案 54C 佔比平均（0–1） */
  dividend54cRatio: number
  /** 近 N 期定案收益平準金佔比平均；全期未揭露時 null */
  equalizationRatio: number | null
  /** 近 N 期定案資本利得佔比平均；全期未揭露時 null */
  capitalGainRatio: number | null
  /** 計入平均的定案期數（以 54C 可判定為準） */
  periodsUsed: number
  /** 計入期別的評價日區間（最舊／最新） */
  evalFrom: string
  evalTo: string
}

/**
 * 單期有效 54C：PDF 拆分值優先；無拆分且無 71 揭露時，股利所得整段視為 54C；
 * 有 71 拆分但 54C 缺值 → 不可判定（回 null），不用總股利高估。
 */
function effective54cRatio(p: DividendCompositionPeriod): number | null {
  if (p.dividend54cRatio != null) return p.dividend54cRatio
  if (p.dividend71Ratio == null && p.ratios.dividend != null) return p.ratios.dividend
  return null
}

/**
 * Phase 1b 計算換源（Issue #281）：近 maxPeriods 期「定案」組成的平均。
 * 只用 stage=final 的期別（版本鏈規則同 buildDividendComposition）；
 * 54C 可判定期數 < 2 期回 null，呼叫端沿用常數 fallback，不以單期波動換源。
 */
export function averageFinalComposition(
  rows: CompositionRowInput[],
  maxPeriods = 4,
): ActualCompositionAverage | null {
  const data = buildDividendComposition(rows, 12)
  if (!data) return null
  const usable: { period: DividendCompositionPeriod; c54: number }[] = []
  for (const period of data.history) {
    if (period.stage !== 'final') continue
    const c54 = effective54cRatio(period)
    if (c54 == null) continue
    usable.push({ period, c54 })
    if (usable.length >= maxPeriods) break
  }
  if (usable.length < 2) return null
  const avg = (xs: number[]) =>
    Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10000) / 10000
  const eq = usable
    .map((u) => u.period.ratios.equalization)
    .filter((v): v is number => v != null)
  const cg = usable
    .map((u) => u.period.ratios.capitalGain)
    .filter((v): v is number => v != null)
  return {
    dividend54cRatio: avg(usable.map((u) => u.c54)),
    equalizationRatio: eq.length > 0 ? avg(eq) : null,
    capitalGainRatio: cg.length > 0 ? avg(cg) : null,
    periodsUsed: usable.length,
    evalFrom: usable[usable.length - 1]!.period.evalDate,
    evalTo: usable[0]!.period.evalDate,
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
