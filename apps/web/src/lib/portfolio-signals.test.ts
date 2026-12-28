import { describe, expect, it } from 'vitest'
import { evaluateHoldingSignal, historicalValuationRange, movingAverage, signalLabel, type SignalInput } from './portfolio-signals'
import { BATCH_MAX_HOLDINGS, BATCH_QUOTA_COST, deterministicBatchSummary, selectBatchSignals } from './portfolio-signal-ai'

const closes = (n: number, start = 100, step = 0.1) =>
  Array.from({ length: n }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, close: start + i * step }))

const base: SignalInput = {
  market: 'tw', symbol: '2330', assetCategory: 'equity', shares: 1000, cost: 900,
  currentPrice: 1000, marketValue: 1_000_000, unrealizedPnlPct: 11.1, weightPct: 20,
  pe: 20, forwardPe: 18, peg: 1, pb: 5, dividendYieldPct: 2,
  qualityDimensions: [
    { key: 'profitability', score: 80 }, { key: 'financialSafety', score: 70 },
    { key: 'shareholderReturn', score: 60 }, { key: 'valuation', score: 0 },
  ],
  closes: closes(300, 800, 0.7), fiftyTwoWeekHigh: 1050, fiftyTwoWeekLow: 700,
  band: { basis: 'PE', sampleCount: 300, percentilePct: 50, p20Price: 850, p50Price: 1000, p80Price: 1150 },
}

describe('portfolio-signals #436', () => {
  it('錨點1：中性估值＋上升趨勢＋體質佳 → 偏多，valuation 維度不重複計分', () => {
    const s = evaluateHoldingSignal(base)
    expect(s.score).not.toBeNull()
    expect(s.score!).toBeGreaterThan(20)
    expect(s.coveragePct).toBe(100)
    // quality 只吃三維平均 70 → +40，不受 valuation 0 分影響
    expect(s.dimensions.find((d) => d.key === 'quality')?.score).toBe(40)
    expect(s.valuationRange?.mid).toBe(1000)
  })

  it('錨點2：高估值＋下跌趨勢 → 偏空', () => {
    const s = evaluateHoldingSignal({
      ...base, pe: 60, forwardPe: 55, peg: 3,
      closes: closes(300, 1200, -0.7), currentPrice: 1000,
      band: { basis: 'PE', sampleCount: 300, percentilePct: 95, p20Price: 600, p50Price: 750, p80Price: 900 },
      qualityDimensions: [{ key: 'profitability', score: 30 }, { key: 'financialSafety', score: 40 }],
    })
    expect(s.score!).toBeLessThan(-20)
    expect(['bearish', 'strong_bearish']).toContain(s.label)
  })

  it('錨點3：ETF 不給總分，改三卡', () => {
    const s = evaluateHoldingSignal({ ...base, symbol: '0056', assetCategory: 'etf', pe: null, forwardPe: null })
    expect(s.score).toBeNull()
    expect(s.label).toBe('etf_cards')
    expect(s.etfCards?.dividendYieldPct).toBe(2)
    expect(s.valuationRange).toBeNull()
  })

  it('錨點4：覆蓋 <60% 標資料不足，缺值不當 0', () => {
    const s = evaluateHoldingSignal({
      ...base, pe: null, forwardPe: null, peg: null, pb: null, band: null,
      closes: closes(10), qualityDimensions: [],
    })
    expect(s.score).toBeNull()
    expect(s.label).toBe('insufficient')
    expect(s.coveragePct).toBeLessThan(60)
  })

  it('錨點5：極端 PE 與 Forward/Trailing 落差 >2 倍不產區間', () => {
    expect(historicalValuationRange({ ...base, pe: 150 }).range).toBeNull()
    expect(historicalValuationRange({ ...base, pe: 40, forwardPe: 15 }).range).toBeNull()
    expect(historicalValuationRange({ ...base, band: { ...base.band!, sampleCount: 30 } }).range).toBeNull()
  })

  it('錨點6：集中警示與分數分離', () => {
    const s = evaluateHoldingSignal({ ...base, weightPct: 45 })
    expect(s.concentrationWarning).toBe(true)
    expect(s.score).toBe(evaluateHoldingSignal(base).score)
  })

  it('一鍵全分析：固定計 1 次額度、依權重取前 20 檔、截斷明示', () => {
    expect(BATCH_QUOTA_COST).toBe(1)
    const many = Array.from({ length: 25 }, (_, i) =>
      evaluateHoldingSignal({ ...base, symbol: `S${i}`, weightPct: i }))
    const picked = selectBatchSignals(many)
    expect(picked).toHaveLength(BATCH_MAX_HOLDINGS)
    expect(picked[0]?.symbol).toBe('S24')
    expect(picked[picked.length - 1]?.symbol).toBe('S5')
    const summary = deterministicBatchSummary(picked, many.length)
    expect(summary.includedCount).toBe(20)
    expect(summary.totalCount).toBe(25)
    expect(summary.perHolding).toHaveLength(20)
    expect(summary.summary).toContain('納入權重前 20 檔')
    // 權重缺值排最後、不被誤選
    const noWeight = evaluateHoldingSignal({ ...base, symbol: 'NW', weightPct: null })
    expect(selectBatchSignals([noWeight, ...many.slice(0, 3)])[3]?.symbol).toBe('NW')
  })

  it('movingAverage 與 label 邊界', () => {
    expect(movingAverage([1, 2, 3, 4], 2)).toBe(3.5)
    expect(movingAverage([1], 20)).toBeNull()
    expect(signalLabel(50)).toBe('strong_bullish')
    expect(signalLabel(20)).toBe('bullish')
    expect(signalLabel(0)).toBe('neutral')
    expect(signalLabel(-20)).toBe('bearish')
    expect(signalLabel(-50)).toBe('strong_bearish')
  })
})
