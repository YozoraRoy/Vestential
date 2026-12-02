import { describe, expect, it } from 'vitest'
import { averageFinalComposition, type CompositionRowInput } from './dividend-composition'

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

describe('averageFinalComposition（Phase 1b 換源）', () => {
  it('近 4 期定案平均，超過 4 期只取最新 4 期', () => {
    const rows = [
      row({ eval_date: '2026-08-31', dividend_54c_ratio: 0.1, dividend_ratio: 0.1 }),
      row({ eval_date: '2026-05-31', dividend_54c_ratio: 0.2, dividend_ratio: 0.2 }),
      row({ eval_date: '2026-02-28', dividend_54c_ratio: 0.3, dividend_ratio: 0.3 }),
      row({ eval_date: '2025-11-30', dividend_54c_ratio: 0.4, dividend_ratio: 0.4 }),
      row({ eval_date: '2025-08-31', dividend_54c_ratio: 0.9, dividend_ratio: 0.9 }),
    ]
    const avg = averageFinalComposition(rows)
    expect(avg).not.toBeNull()
    expect(avg!.dividend54cRatio).toBe(0.25) // (0.1+0.2+0.3+0.4)/4，不含最舊 0.9
    expect(avg!.periodsUsed).toBe(4)
    expect(avg!.evalTo).toBe('2026-08-31')
    expect(avg!.evalFrom).toBe('2025-11-30')
  })

  it('預估期不計入；同評價日以定案版本為準', () => {
    const rows = [
      row({ eval_date: '2026-08-31', stage: 'estimated', dividend_54c_ratio: 0.99, dividend_ratio: 0.99 }),
      row({ eval_date: '2026-08-31', stage: 'final', dividend_54c_ratio: 0.1, dividend_ratio: 0.1, announced_at: '2026-09-05' }),
      row({ eval_date: '2026-05-31', dividend_54c_ratio: 0.3, dividend_ratio: 0.3 }),
    ]
    const avg = averageFinalComposition(rows)
    expect(avg!.dividend54cRatio).toBe(0.2) // (0.1+0.3)/2
    expect(avg!.periodsUsed).toBe(2)
  })

  it('54C 可判定期數 < 2 回 null（沿用常數 fallback）', () => {
    expect(averageFinalComposition([])).toBeNull()
    expect(averageFinalComposition([row({})])).toBeNull()
    expect(
      averageFinalComposition([
        row({ eval_date: '2026-08-31' }),
        row({ eval_date: '2026-05-31', stage: 'estimated' }),
      ]),
    ).toBeNull()
  })

  it('無 PDF 拆分且無 71 揭露時，股利所得整段視為 54C', () => {
    const rows = [
      row({ eval_date: '2026-08-31', dividend_54c_ratio: null, dividend_71_ratio: null, dividend_ratio: 0.5, capital_gain_ratio: 0.5 }),
      row({ eval_date: '2026-05-31', dividend_54c_ratio: null, dividend_71_ratio: null, dividend_ratio: 0.7, capital_gain_ratio: 0.3 }),
    ]
    const avg = averageFinalComposition(rows)
    expect(avg!.dividend54cRatio).toBe(0.6)
  })

  it('有 71 拆分但 54C 缺值該期不可判定，不以總股利高估', () => {
    const rows = [
      row({ eval_date: '2026-08-31', dividend_54c_ratio: null, dividend_71_ratio: 0.3, dividend_ratio: 0.8 }),
      row({ eval_date: '2026-05-31', dividend_54c_ratio: 0.2, dividend_ratio: 0.2 }),
      row({ eval_date: '2026-02-28', dividend_54c_ratio: 0.4, dividend_ratio: 0.4 }),
    ]
    const avg = averageFinalComposition(rows)
    expect(avg!.periodsUsed).toBe(2)
    expect(avg!.dividend54cRatio).toBe(0.3) // (0.2+0.4)/2，跳過不可判定的一期
  })

  it('平準金/資本利得僅以非 null 期平均；全缺時回 null', () => {
    const rows = [
      row({ eval_date: '2026-08-31', equalization_ratio: 0.1, capital_gain_ratio: null }),
      row({ eval_date: '2026-05-31', equalization_ratio: null, capital_gain_ratio: null }),
      row({ eval_date: '2026-02-28', equalization_ratio: 0.3, capital_gain_ratio: null }),
    ]
    const avg = averageFinalComposition(rows)
    expect(avg!.equalizationRatio).toBe(0.2) // (0.1+0.3)/2
    expect(avg!.capitalGainRatio).toBeNull()
  })

  it('needs_review 列不計入', () => {
    const rows = [
      row({ eval_date: '2026-08-31', parse_status: 'needs_review', dividend_54c_ratio: 0.99 }),
      row({ eval_date: '2026-05-31', dividend_54c_ratio: 0.2, dividend_ratio: 0.2 }),
      row({ eval_date: '2026-02-28', dividend_54c_ratio: 0.4, dividend_ratio: 0.4 }),
    ]
    const avg = averageFinalComposition(rows)
    expect(avg!.dividend54cRatio).toBe(0.3)
  })
})
