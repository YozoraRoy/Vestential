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

describe('computeValuationBand preferredBasis (#441)', () => {
  const both: ValuationHistoryPoint[] = Array.from({ length: 12 }, (_, i) => ({
    date: `2026-04-${String(i + 1).padStart(2, '0')}`,
    close: 100 + i,
    pb: 1 + i * 0.1,
    pe: 10 + i,
  }))

  it('未指定維持既有 PB 優先（個股頁河流圖不變）', () => {
    expect(computeValuationBand(both)?.basis).toBe('PB')
  })

  it('一般股 preferredBasis=PE 時不優先 PB', () => {
    expect(computeValuationBand(both, { preferredBasis: 'PE' })?.basis).toBe('PE')
  })

  it('金融股 preferredBasis=PB 時用 PB', () => {
    expect(computeValuationBand(both, { preferredBasis: 'PB' })?.basis).toBe('PB')
  })

  it('指定基準樣本不足時降級 PRICE，不改用另一基準', () => {
    const peScarce = both.map((pt, i) => ({ ...pt, pe: i < 3 ? pt.pe : null }))
    // 最後一筆 PE 缺漏 → PE 不可用；即使 PB 充足也不改用
    expect(computeValuationBand(peScarce, { preferredBasis: 'PE' })?.basis).toBe('PRICE')
    const pbScarce = both.map((pt, i) => ({ ...pt, pb: i < 3 ? pt.pb : null }))
    expect(computeValuationBand(pbScarce, { preferredBasis: 'PB' })?.basis).toBe('PRICE')
  })

  it('zone 邊界與三態一致：百分位 <=20 cheap、>80 expensive', () => {
    const pbs = Array.from({ length: 10 }, (_, i) => 1 + i * 0.1) // 最後一筆最高 → 100 百分位
    expect(computeValuationBand(makePbPoints(pbs))?.zone).toBe('expensive')
    const lowLast = [...pbs.slice(1), 1.0] // 最後一筆最低 → 10 百分位
    expect(computeValuationBand(makePbPoints(lowLast))?.zone).toBe('cheap')
  })
})

describe('computeValuationBand #452 最新收盤缺 BWIBBU', () => {
  it('最新收盤日無 PE/PB、歷史樣本充足且新鮮時仍用 PE，不降級 PRICE', () => {
    const pts: ValuationHistoryPoint[] = Array.from({ length: 70 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
      close: 100 + i,
      pe: i === 69 ? null : 15 + (i % 10),
      pb: i === 69 ? null : 1.5,
    }))
    const res = computeValuationBand(pts, { preferredBasis: 'PE' })
    expect(res?.basis).toBe('PE')
    expect(res?.currentDate).toBe(pts[68]!.date)
  })
  it('倍數樣本逾 14 日曆日未更新時降級 PRICE', () => {
    const pts: ValuationHistoryPoint[] = Array.from({ length: 70 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
      close: 100 + i,
      pe: i < 40 ? 20 : null,
      pb: i < 40 ? 1.5 : null,
    }))
    expect(computeValuationBand(pts, { preferredBasis: 'PE' })?.basis).toBe('PRICE')
  })
})
