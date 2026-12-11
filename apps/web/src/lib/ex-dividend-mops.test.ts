import { describe, expect, it } from 'vitest'
import {
  pickMopsCashDividend,
  resolveUpcomingCashDividend,
  type MopsDividendRow,
} from './ex-dividend-mops'

function row(over: Partial<MopsDividendRow>): MopsDividendRow {
  return {
    ex_date: '2026-12-18',
    amount_per_unit: 1.55,
    stage: 'final',
    announced_at: '2026-12-01T08:00:00Z',
    parse_status: 'parsed',
    ...over,
  }
}

describe('pickMopsCashDividend', () => {
  it('挑出與除息日相符的公告金額（00918 案例：12/18、1.55 元）', () => {
    expect(pickMopsCashDividend([row({})], '2026-12-18')).toEqual({ amount: 1.55, stage: 'final' })
  })

  it('除息日不符的列不採用', () => {
    expect(pickMopsCashDividend([row({ ex_date: '2026-09-18' })], '2026-12-18')).toBeNull()
  })

  it('未解析（needs_review）的列不採用', () => {
    expect(pickMopsCashDividend([row({ parse_status: 'needs_review' })], '2026-12-18')).toBeNull()
  })

  it('金額為 null 或 0 的列不採用', () => {
    expect(pickMopsCashDividend([row({ amount_per_unit: null })], '2026-12-18')).toBeNull()
    expect(pickMopsCashDividend([row({ amount_per_unit: 0 })], '2026-12-18')).toBeNull()
  })

  it('同一除息日多筆時 final 優先於 estimated', () => {
    const rows = [
      row({ stage: 'estimated', announced_at: '2026-12-05T08:00:00Z', amount_per_unit: 1.5 }),
      row({ stage: 'final', announced_at: '2026-12-01T08:00:00Z', amount_per_unit: 1.55 }),
    ]
    expect(pickMopsCashDividend(rows, '2026-12-18')).toEqual({ amount: 1.55, stage: 'final' })
  })

  it('同階段時取 announced_at 最新者', () => {
    const rows = [
      row({ stage: 'estimated', announced_at: '2026-12-01T08:00:00Z', amount_per_unit: 1.5 }),
      row({ stage: 'estimated', announced_at: '2026-12-03T08:00:00Z', amount_per_unit: 1.52 }),
    ]
    expect(pickMopsCashDividend(rows, '2026-12-18')).toEqual({ amount: 1.52, stage: 'estimated' })
  })

  it('非 final 階段一律視為 estimated', () => {
    expect(pickMopsCashDividend([row({ stage: 'draft' })], '2026-12-18')).toEqual({
      amount: 1.55,
      stage: 'estimated',
    })
  })

  it('無列時回傳 null', () => {
    expect(pickMopsCashDividend([], '2026-12-18')).toBeNull()
  })
})

describe('resolveUpcomingCashDividend', () => {
  it('TWT48U 已有金額時以 TWT48U 為準，不覆蓋', () => {
    expect(resolveUpcomingCashDividend(0.62, [row({})], '2026-12-18')).toEqual({
      cashDividend: 0.62,
      source: 'twse',
      stage: null,
    })
  })

  it('TWT48U 為 0 時以 MOPS 金額補上並標示來源與階段', () => {
    expect(resolveUpcomingCashDividend(0, [row({})], '2026-12-18')).toEqual({
      cashDividend: 1.55,
      source: 'mops',
      stage: 'final',
    })
  })

  it('TWT48U 為 0 且 MOPS 無資料時維持 0（頁面顯示待公告）', () => {
    expect(resolveUpcomingCashDividend(0, [], '2026-12-18')).toEqual({
      cashDividend: 0,
      source: 'twse',
      stage: null,
    })
  })
})
