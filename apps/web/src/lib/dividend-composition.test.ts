import { describe, expect, it } from 'vitest'
import { buildDividendComposition, type CompositionRowInput } from './dividend-composition'

function row(overrides: Partial<CompositionRowInput> = {}): CompositionRowInput {
  return {
    eval_date: '2026-08-31',
    ex_date: '2026-09-18',
    pay_date: '2026-10-15',
    amount_per_unit: 0.62,
    dividend_ratio: 0.1,
    interest_ratio: null,
    equalization_ratio: 0.05,
    capital_gain_ratio: 0.85,
    other_ratio: null,
    dividend_54c_ratio: 0.1,
    dividend_71_ratio: 0,
    stage: 'final',
    parse_status: 'parsed',
    announced_at: '2026-09-01',
    ...overrides,
  }
}

describe('buildDividendComposition', () => {
  it('無列或只有 needs_review 時回傳 null（不展示未驗證資料）', () => {
    expect(buildDividendComposition([])).toBeNull()
    expect(buildDividendComposition([row({ parse_status: 'needs_review' })])).toBeNull()
  })

  it('同評價日版本鏈：定案優先於預估', () => {
    const data = buildDividendComposition([
      row({ stage: 'estimated', dividend_ratio: 0.5, capital_gain_ratio: 0.5, announced_at: '2026-08-15' }),
      row({ stage: 'final', dividend_ratio: 0.1, capital_gain_ratio: 0.85, announced_at: '2026-09-01' }),
    ])
    expect(data).not.toBeNull()
    expect(data!.current.stage).toBe('final')
    expect(data!.current.ratios.dividend).toBe(0.1)
    expect(data!.history).toHaveLength(1)
  })

  it('同階段取 announced_at 最新者', () => {
    const data = buildDividendComposition([
      row({ stage: 'final', dividend_ratio: 0.2, announced_at: '2026-09-01' }),
      row({ stage: 'final', dividend_ratio: 0.3, announced_at: '2026-09-05' }),
    ])
    expect(data!.current.ratios.dividend).toBe(0.3)
  })

  it('期別新→舊排序、history 上限生效、current 為最新一期', () => {
    const rows = ['2025-02-28', '2025-05-31', '2025-08-31', '2025-11-30', '2026-02-28', '2026-05-31'].map((d) =>
      row({ eval_date: d }),
    )
    const data = buildDividendComposition(rows)
    expect(data!.current.evalDate).toBe('2026-05-31')
    expect(data!.history.map((p) => p.evalDate)).toEqual([
      '2026-05-31',
      '2026-02-28',
      '2025-11-30',
      '2025-08-31',
      '2025-05-31',
    ])
  })

  it('segments 只含非 null 且 > 0、固定順序；totalRatio 以 null 為 0 合計', () => {
    const data = buildDividendComposition([
      row({ dividend_ratio: 0.1, interest_ratio: 0, equalization_ratio: null, capital_gain_ratio: 0.85, other_ratio: 0.05 }),
    ])
    expect(data!.current.segments.map((s) => s.key)).toEqual(['dividend', 'capitalGain', 'other'])
    expect(data!.current.totalRatio).toBeCloseTo(1.0)
    // ratios 保留 null 語意（表格顯示 —）
    expect(data!.current.ratios.equalization).toBeNull()
    expect(data!.current.ratios.interest).toBe(0)
  })

  it('stage 非 final 一律映射為 estimated；54C/71 拆分原樣帶出（含 null）', () => {
    const data = buildDividendComposition([
      row({ stage: 'estimated', dividend_54c_ratio: null, dividend_71_ratio: null }),
    ])
    expect(data!.current.stage).toBe('estimated')
    expect(data!.current.dividend54cRatio).toBeNull()
  })
})
