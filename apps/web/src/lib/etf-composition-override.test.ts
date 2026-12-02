import { describe, expect, it } from 'vitest'
import {
  computeHealthTaxSafety,
  getEtfDividendComposition,
  getTaxable54cRatio,
  type EtfDividendComposition,
} from './etf-dividend-composition'

const actual00878: EtfDividendComposition = {
  symbol: '00878',
  name: '國泰永續高股息',
  dividend54cRatio: 0.08,
  equalizationRatio: 0.1,
  capitalGainRatio: 0.82,
  asOfPeriod: '實際公告近 4 期定案平均（2025-11～2026-10）',
}

describe('Phase 1b override 換源（Issue #281）', () => {
  it('override 優先於常數：00878 54C 由 0.35 換為實際 0.08', () => {
    expect(getTaxable54cRatio('00878').ratio).toBe(0.35)
    const withOverride = getTaxable54cRatio('00878', actual00878)
    expect(withOverride.ratio).toBe(0.08)
    expect(withOverride.isEtf).toBe(true)
    expect(withOverride.note).toContain('實際公告近 4 期定案平均')
  })

  it('override symbol 不符時忽略，沿用常數', () => {
    expect(getTaxable54cRatio('00919', actual00878).ratio).toBe(0.18)
    expect(getEtfDividendComposition('00919', actual00878).dividend54cRatio).toBe(0.18)
  })

  it('override 為 null 時行為與未換源一致', () => {
    expect(getTaxable54cRatio('00878', null).ratio).toBe(0.35)
    expect(getEtfDividendComposition('00878', null).dividend54cRatio).toBe(0.35)
  })

  it('computeHealthTaxSafety 吃 override：安全張數隨實際 54C 放寬', () => {
    const baseline = computeHealthTaxSafety('00878', 0.55, 0)
    const actual = computeHealthTaxSafety('00878', 0.55, 0, actual00878)
    expect(baseline.dividend54cRatio).toBe(0.35)
    expect(actual.dividend54cRatio).toBe(0.08)
    // 每股 54C: 0.55*0.08=0.044 → floor(19999/0.044)=454,522 股 → 454 張
    expect(actual.safeMaxLots).toBe(454)
    expect(actual.asOfPeriod).toContain('實際公告')
  })

  it('個股不受 override 影響（2330 仍為 1.0）', () => {
    expect(getTaxable54cRatio('2330', actual00878).ratio).toBe(1)
  })
})
