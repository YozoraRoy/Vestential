import { describe, expect, it } from 'vitest'
import { isNonDistributingEtf } from './non-distributing-etfs'
import { withNonDistributingGrade, type DividendRecoverySummary } from './fill-dividend-recovery'

describe('isNonDistributingEtf', () => {
  it('列冊的累積型 ETF 判定為不配息', () => {
    expect(isNonDistributingEtf('009816')).toBe(true)
    expect(isNonDistributingEtf('00407A')).toBe(true)
  })

  it('槓桿／反向 ETF（尾碼 L／R）一律判定為不配息', () => {
    expect(isNonDistributingEtf('00631L')).toBe(true)
    expect(isNonDistributingEtf('00632R')).toBe(true)
    expect(isNonDistributingEtf('00673R')).toBe(true)
  })

  it('配息型 ETF 與一般個股不誤判', () => {
    expect(isNonDistributingEtf('0056')).toBe(false)
    expect(isNonDistributingEtf('00878')).toBe(false)
    expect(isNonDistributingEtf('00919')).toBe(false)
    expect(isNonDistributingEtf('00646')).toBe(false)
    expect(isNonDistributingEtf('2330')).toBe(false)
  })

  it('代號正規化（空白／小寫）', () => {
    expect(isNonDistributingEtf(' 00631l ')).toBe(true)
  })
})

const baseSummary: DividendRecoverySummary = {
  eventCount: 0,
  settledCount: 0,
  filledCount: 0,
  fillRate: null,
  avgFillDays: null,
  medianFillDays: null,
  score: null,
  grade: 'insufficient',
  gradeLabel: '資料不足',
  worstDrawdownRate: null,
  distribution: { p25: null, median: null, p75: null, maxFillDays: null, maxDiscountDays: null },
  conditionalProbabilities: {
    fillWithin30Days: null,
    fillWithin60Days: null,
    fillWithin90Days: null,
    fillWithin30DaysGivenFilled: null,
    fillWithin60DaysGivenFilled: null,
    fillWithin90DaysGivenFilled: null,
  },
  ongoingCount: 0,
  latestOngoing: null,
  periodYears: 5,
  events: [],
}

describe('withNonDistributingGrade', () => {
  it('不配息且零事件 → grade 改為 non_distributing', () => {
    const out = withNonDistributingGrade(baseSummary, true)
    expect(out.grade).toBe('non_distributing')
    expect(out.gradeLabel).toBe('不配息')
  })

  it('非不配息標的維持 insufficient', () => {
    expect(withNonDistributingGrade(baseSummary, false)).toBe(baseSummary)
  })

  it('已有事件時不覆寫引擎結果', () => {
    const withEvents = { ...baseSummary, eventCount: 3 }
    expect(withNonDistributingGrade(withEvents, true)).toBe(withEvents)
  })
})
