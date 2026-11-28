import { describe, expect, it } from 'vitest'
import { computeValuationBand, type ValuationHistoryPoint } from './pb-band'

function makePbPoints(pbs: number[], bps = 50): ValuationHistoryPoint[] {
  return pbs.map((pb, idx) => ({
    date: `2026-01-${String(idx + 1).padStart(2, '0')}`,
    close: pb * bps,
    pb,
    pe: pb * 5,
  }))
}

describe('computeValuationBand (Issue #214 PB/PE 河流圖)', () => {
  it('低於 P20 時判定為 cheap 區且隱含預期報酬為正', () => {
    // 10 筆樣本：1.1 .. 2.0，最後一筆為 1.0（低於 P20）
    const pbs = [1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0, 1.0]
    const res = computeValuationBand(makePbPoints(pbs))
    expect(res).not.toBeNull()
    expect(res!.basis).toBe('PB')
    expect(res!.zone).toBe('cheap')
    expect(res!.currentRatio).toBeLessThan(res!.p20Ratio)
    expect(res!.impliedAnnualReturnPct).toBeGreaterThan(0)
  })

  it('高於 P80 時判定為 expensive 區且隱含預期報酬為負', () => {
    const pbs = [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 2.5]
    const res = computeValuationBand(makePbPoints(pbs))
    expect(res).not.toBeNull()
    expect(res!.basis).toBe('PB')
    expect(res!.zone).toBe('expensive')
    expect(res!.currentRatio).toBeGreaterThan(res!.p80Ratio)
    expect(res!.impliedAnnualReturnPct).toBeLessThan(0)
  })

  it('缺 PB 時自動 fallback 至 PE 帶；PB/PE 皆缺時 fallback 至 PRICE 帶', () => {
    const peOnly: ValuationHistoryPoint[] = Array.from({ length: 12 }, (_, i) => ({
      date: `2026-02-${String(i + 1).padStart(2, '0')}`,
      close: (10 + i) * 5,
      pb: null,
      pe: 10 + i,
    }))
    const peRes = computeValuationBand(peOnly)
    expect(peRes?.basis).toBe('PE')

    const priceOnly: ValuationHistoryPoint[] = Array.from({ length: 6 }, (_, i) => ({
      date: `2026-03-${String(i + 1).padStart(2, '0')}`,
      close: 100 + i * 10,
      pb: null,
      pe: null,
    }))
    const priceRes = computeValuationBand(priceOnly)
    expect(priceRes?.basis).toBe('PRICE')
  })

  it('有效點位少於 3 筆時回傳 null', () => {
    expect(computeValuationBand([])).toBeNull()
    expect(
      computeValuationBand([
        { date: '2026-01-01', close: 100 },
        { date: '2026-01-02', close: 102 },
      ]),
    ).toBeNull()
  })
})
