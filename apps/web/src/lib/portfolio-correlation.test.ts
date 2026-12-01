import { describe, expect, it } from 'vitest'
import { computeCorrelationPairs, type PricePoint } from './portfolio-correlation'

function series(closes: number[], start = '2026-01-01'): PricePoint[] {
  const out: PricePoint[] = []
  const d = new Date(`${start}T00:00:00Z`)
  for (const close of closes) {
    out.push({ date: d.toISOString().slice(0, 10), close })
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return out
}

/** 依日報酬序列反推價格序列。 */
function closesFromReturns(returns: number[], start = 100): number[] {
  const closes = [start]
  for (const r of returns) closes.push(closes[closes.length - 1]! * (1 + r))
  return closes
}

const BASE_RETURNS = Array.from({ length: 80 }, (_, i) => Math.sin(i * 1.7) * 0.02 + (i % 5 === 0 ? 0.01 : -0.004))

describe('computeCorrelationPairs', () => {
  it('相同走勢 → 相關性 1，列入 highPairs', () => {
    const closes = closesFromReturns(BASE_RETURNS)
    const res = computeCorrelationPairs(
      new Map([
        ['AAA', series(closes)],
        ['BBB', series(closes.map((c) => c * 3))],
      ]),
      { minDays: 60 },
    )
    expect(res).not.toBeNull()
    expect(res!.pairs[0]).toMatchObject({ a: 'AAA', b: 'BBB' })
    expect(res!.pairs[0]!.correlation).toBeCloseTo(1, 6)
    expect(res!.highPairs.length).toBe(1)
  })

  it('完全反向走勢 → 相關性 -1', () => {
    const a = closesFromReturns(BASE_RETURNS)
    const b = closesFromReturns(BASE_RETURNS.map((r) => -r))
    const res = computeCorrelationPairs(
      new Map([
        ['AAA', series(a)],
        ['BBB', series(b)],
      ]),
      { minDays: 60 },
    )
    expect(res!.pairs[0]!.correlation).toBeCloseTo(-1, 6)
    expect(res!.highPairs.length).toBe(0)
  })

  it('樣本不足（< minDays）→ null，不以假資料補齊', () => {
    const closes = closesFromReturns(BASE_RETURNS.slice(0, 30))
    const res = computeCorrelationPairs(
      new Map([
        ['AAA', series(closes)],
        ['BBB', series(closes)],
      ]),
      { minDays: 60 },
    )
    expect(res).toBeNull()
  })

  it('單一標的 → null；空輸入 → null', () => {
    const closes = closesFromReturns(BASE_RETURNS)
    expect(computeCorrelationPairs(new Map([['AAA', series(closes)]]), { minDays: 60 })).toBeNull()
    expect(computeCorrelationPairs(new Map(), { minDays: 60 })).toBeNull()
  })

  it('價格不動（零變異數）配對跳過 → 無配對時 null', () => {
    const flat = series(Array.from({ length: 90 }, () => 50))
    const moving = series(closesFromReturns(BASE_RETURNS))
    const res = computeCorrelationPairs(
      new Map([
        ['FLAT', flat],
        ['MOVE', moving],
      ]),
      { minDays: 60 },
    )
    expect(res).toBeNull()
  })

  it('NaN／非法價格防護：壞資料被濾除不崩潰', () => {
    const bad = series(closesFromReturns(BASE_RETURNS))
    bad[10] = { date: bad[10]!.date, close: NaN }
    bad[11] = { date: bad[11]!.date, close: -5 }
    const good = series(closesFromReturns(BASE_RETURNS))
    const res = computeCorrelationPairs(
      new Map([
        ['AAA', bad],
        ['BBB', good],
      ]),
      { minDays: 60 },
    )
    expect(res).not.toBeNull()
    expect(Number.isFinite(res!.pairs[0]!.correlation)).toBe(true)
  })

  it('接受 Record 形式輸入', () => {
    const closes = closesFromReturns(BASE_RETURNS)
    const res = computeCorrelationPairs({ AAA: series(closes), BBB: series(closes) }, { minDays: 60 })
    expect(res!.symbolsUsed).toEqual(['AAA', 'BBB'])
  })
})
