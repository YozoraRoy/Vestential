import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  compareHoldingSignals, evaluateHoldingSignal, historicalValuationRange, movingAverage,
  signalLabel, trendStateFromScore, valuationStateFromPercentile, valuationStateFromScore,
  type SignalInput, type SignalSortKey,
} from './portfolio-signals'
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
  band: { basis: 'PE', sampleCount: 300, percentilePct: 50, p20Price: 850, p50Price: 1000, p80Price: 1150, currentDate: '2026-12-28' },
  listing: 'twse', referenceDate: '2026-12-29',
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
    expect(s.valuationRange?.basis).toBe('PRICE')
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

describe('portfolio-signals #441 第一期結論卡', () => {
  it('邊界：百分位 20/80 與分數 ±20 不重疊', () => {
    expect(valuationStateFromPercentile(20)).toBe('cheap')
    expect(valuationStateFromPercentile(20.1)).toBe('fair')
    expect(valuationStateFromPercentile(80)).toBe('fair')
    expect(valuationStateFromPercentile(80.1)).toBe('expensive')
    expect(valuationStateFromPercentile(null)).toBe('insufficient')
    expect(valuationStateFromScore(20)).toBe('cheap')
    expect(valuationStateFromScore(19)).toBe('fair')
    expect(valuationStateFromScore(-19)).toBe('fair')
    expect(valuationStateFromScore(-20)).toBe('expensive')
    expect(valuationStateFromScore(null)).toBe('insufficient')
    expect(trendStateFromScore(20)).toBe('strong')
    expect(trendStateFromScore(-20)).toBe('weak')
    expect(trendStateFromScore(0)).toBe('neutral')
    expect(trendStateFromScore(null)).toBe('insufficient')
  })

  it('2646 樣例：上櫃無 band、Forward PE 34.4、valuation -48 → 偏貴且無區間', () => {
    const s = evaluateHoldingSignal({
      ...base, symbol: '2646', listing: 'tpex', band: null,
      pe: 36, forwardPe: 34.4, peg: null, pb: 3,
      closes: closes(300, 120, -0.1), currentPrice: 90,
      fiftyTwoWeekHigh: 120, fiftyTwoWeekLow: 85,
    })
    expect(s.conclusion.valuationScore).toBe(-48)
    expect(s.conclusion.valuationState).toBe('expensive')
    expect(s.conclusion.valuationBasis).toBe('valuation_score')
    expect(s.conclusion.trendState).toBe('weak')
    expect(s.conclusion.summary).toContain('偏貴')
    expect(s.conclusion.summary).toContain('趨勢偏弱')
    expect(s.valuationRange).toBeNull()
    expect(s.conclusion.rangeNoteCode).toBe('otc_no_band')
    expect(s.conclusion.rangeNote).toContain('上櫃')
  })

  it('0056 ETF：不套 PE 三態，給價格位階區間與三卡', () => {
    const s = evaluateHoldingSignal({ ...base, symbol: '0056', assetCategory: 'etf', pe: null, forwardPe: null })
    expect(s.conclusion.valuationState).toBe('etf')
    expect(s.conclusion.valuationBasis).toBe('etf_price_position')
    expect(s.conclusion.summary).toContain('52 週')
    expect(s.valuationRange?.basis).toBe('PRICE')
    expect(s.conclusion.rangeNoteCode).toBeNull()
    expect(s.etfCards).not.toBeNull()
  })

  it('一般上市股：P20–P50 低檔區間、距現價、公式與資料日期', () => {
    const s = evaluateHoldingSignal(base)
    expect(s.conclusion.valuationState).toBe('fair')
    expect(s.conclusion.valuationBasis).toBe('historical_percentile')
    expect(s.valuationRange).toMatchObject({
      basis: 'PE', low: 850, high: 1000, p20Price: 850, p50Price: 1000,
      gapLowPct: -15, gapHighPct: 0, dataDate: '2026-12-28',
    })
    expect(s.valuationRange!.formula).toContain('P20–P50')
    expect(s.conclusion.range).toEqual(s.valuationRange)
  })

  it('美股無區間、只給三態並說明', () => {
    const s = evaluateHoldingSignal({
      ...base, market: 'us', symbol: 'AAPL', listing: 'us', band: null,
      pe: 30, forwardPe: 28, peg: null,
    })
    expect(s.valuationRange).toBeNull()
    expect(s.conclusion.rangeNoteCode).toBe('us_no_band')
    expect(s.conclusion.valuationBasis).toBe('valuation_score')
    expect(['cheap', 'fair', 'expensive']).toContain(s.conclusion.valuationState)
  })

  it('金融股 PB／一般股 PE：基準不符不產區間', () => {
    const fin = evaluateHoldingSignal({
      ...base, symbol: '2881', assetCategory: 'financial', pe: 12, forwardPe: null, peg: null, pb: 1.1,
      band: { basis: 'PB', sampleCount: 300, percentilePct: 10, p20Price: 900, p50Price: 1050, p80Price: 1200, currentDate: '2026-12-28' },
    })
    expect(fin.conclusion.valuationState).toBe('cheap')
    expect(fin.valuationRange?.basis).toBe('PB')
    const generalPbBand = evaluateHoldingSignal({
      ...base, band: { basis: 'PB', sampleCount: 300, percentilePct: 10, p20Price: 900, p50Price: 1050, p80Price: 1200, currentDate: '2026-12-28' },
    })
    expect(generalPbBand.valuationRange).toBeNull()
    expect(generalPbBand.conclusion.rangeNoteCode).toBe('basis_mismatch')
    expect(generalPbBand.conclusion.valuationBasis).toBe('valuation_score')
    const finPeBand = evaluateHoldingSignal({ ...base, assetCategory: 'financial', pb: 1.1 })
    expect(finPeBand.valuationRange).toBeNull()
    expect(finPeBand.conclusion.rangeNoteCode).toBe('basis_mismatch')
  })

  it('標籤與區間一致性：百分位三態與結論/區間同源', () => {
    for (const [pct, state] of [[10, 'cheap'], [50, 'fair'], [90, 'expensive']] as const) {
      const s = evaluateHoldingSignal({
        ...base, band: { ...base.band!, percentilePct: pct },
      })
      expect(s.conclusion.valuationState).toBe(state)
      expect(s.conclusion.valuationState).toBe(valuationStateFromPercentile(pct))
      expect(s.valuationRange!.low).toBeLessThan(s.valuationRange!.high)
      expect(s.valuationRange!.gapLowPct).toBeLessThan(s.valuationRange!.gapHighPct)
      expect(s.conclusion.percentilePct).toBe(pct)
    }
  })

  it('硬性不產區間：極端倍數、落差、樣本、過期、缺日期、上下緣異常、資料不足', () => {
    const code = (patch: Partial<SignalInput>) => historicalValuationRange({ ...base, ...patch }).noteCode
    expect(code({ pe: 101 })).toBe('extreme_pe')
    expect(code({ pe: 0 })).toBe('extreme_pe')
    expect(code({ pe: -5 })).toBe('extreme_pe')
    expect(code({ pb: 21, band: { ...base.band!, basis: 'PB' } })).toBe('extreme_pb')
    expect(code({ pb: 0, band: { ...base.band!, basis: 'PB' } })).toBe('extreme_pb')
    expect(code({ pe: 40, forwardPe: 15 })).toBe('forward_trailing_gap')
    expect(code({ band: { ...base.band!, sampleCount: 59 } })).toBe('sample_insufficient')
    expect(code({ band: { ...base.band!, currentDate: '2026-12-14' } })).toBe('stale_band') // 距 12-29 為 15 日
    expect(historicalValuationRange({ ...base, band: { ...base.band!, currentDate: '2026-12-15' } }).range).not.toBeNull() // 恰 14 日可產
    expect(code({ band: { ...base.band!, currentDate: null } })).toBe('missing_band_date')
    expect(code({ band: { ...base.band!, p20Price: 1000, p50Price: 1000 } })).toBe('abnormal_edges')
    expect(code({ band: { ...base.band!, p20Price: 1100 } })).toBe('abnormal_edges')
    expect(code({ pe: null, forwardPe: null })).toBe('insufficient_data')
    const noScore = evaluateHoldingSignal({
      ...base, pe: null, forwardPe: null, peg: null, pb: null, band: null, listing: 'tpex',
    })
    expect(noScore.conclusion.valuationState).toBe('insufficient')
    expect(noScore.conclusion.summary).toContain('資料不足')
  })

  it('估值分歧：百分位偏貴但綜合分數偏便宜時提醒', () => {
    const s = evaluateHoldingSignal({
      ...base, pe: 8, forwardPe: 8, peg: 0.5, pb: 2,
      band: { ...base.band!, percentilePct: 90 },
    })
    expect(s.conclusion.valuationState).toBe('expensive')
    expect(s.conclusion.valuationScore!).toBeGreaterThanOrEqual(20)
    expect(s.conclusion.divergence).toBe(true)
    expect(s.conclusion.basisText).toContain('估值分歧提醒')
  })

  it('總覽排序：全欄位可比、空值永遠最後（升降皆然）', () => {
    const rich = evaluateHoldingSignal(base)
    const etf = evaluateHoldingSignal({ ...base, symbol: '0056', assetCategory: 'etf', pe: null, forwardPe: null, weightPct: null })
    const keys: SignalSortKey[] = ['symbol', 'price', 'pnl', 'weight', 'score', 'label', 'valuation', 'range', 'pe']
    for (const key of keys) {
      expect(typeof compareHoldingSignals(rich, etf, key, 'asc')).toBe('number')
      expect(typeof compareHoldingSignals(rich, etf, key, 'desc')).toBe('number')
    }
    // ETF 的 score/weight/label/pe 為空值排最後；valuation 自 #464 以位階排序不再空值
    for (const key of ['weight', 'score', 'label', 'pe'] as SignalSortKey[]) {
      expect([rich, etf].sort((a, b) => compareHoldingSignals(a, b, key, 'asc'))[1]?.symbol).toBe('0056')
      expect([etf, rich].sort((a, b) => compareHoldingSignals(a, b, key, 'desc'))[1]?.symbol).toBe('0056')
    }
    const cheap = evaluateHoldingSignal({ ...base, symbol: '1111', band: { ...base.band!, percentilePct: 5 } })
    const dear = evaluateHoldingSignal({ ...base, symbol: '2222', band: { ...base.band!, percentilePct: 95 } })
    expect([dear, cheap].sort((a, b) => compareHoldingSignals(a, b, 'valuation', 'desc'))[0]?.symbol).toBe('1111')
    expect([cheap, dear].sort((a, b) => compareHoldingSignals(a, b, 'symbol', 'asc'))[0]?.symbol).toBe('1111')
  })

  it('禁用詞：結論文案與面板文案不含操作詞（免責句除外）', () => {
    const forbidden = ['買進', '賣出', '加碼', '減碼', '抄底', '逢低承接', '建議入手價', '目標價',
      '保證', '必漲', '停損', '出場', '現在可以買', '續抱', '分批觀察', '分批']
    const stripDisclaimer = (text: string) => text
      .replaceAll('非買進價位、非分析師目標價、非投資建議', '')
      .replaceAll('非買進價位', '')
      .replaceAll('非分析師目標價', '')
      .replaceAll('不是分析師目標價', '')
    const samples = [
      evaluateHoldingSignal(base),
      evaluateHoldingSignal({ ...base, symbol: '2646', listing: 'tpex', band: null, forwardPe: 34.4 }),
      evaluateHoldingSignal({ ...base, symbol: '0056', assetCategory: 'etf' }),
    ]
    for (const s of samples) {
      const text = stripDisclaimer([
        s.conclusion.summary, s.conclusion.basisText,
        ...s.conclusion.watchConditions, s.conclusion.rangeNote ?? '',
      ].join(' '))
      for (const w of forbidden) expect(text).not.toContain(w)
    }
    const panel = stripDisclaimer(readFileSync(
      new URL('../components/portfolio-signals-panel.tsx', import.meta.url), 'utf8'))
    const engine = stripDisclaimer(readFileSync(new URL('./portfolio-signals.ts', import.meta.url), 'utf8'))
    for (const w of forbidden) {
      expect(panel).not.toContain(w)
      expect(engine).not.toContain(w)
    }
  })
})

describe('#452 區間覆蓋修復', () => {
  it('極端 PE 改用 PB band 產區間（2002 類）', () => {
    const r = historicalValuationRange({ ...base, symbol: '2002', pe: 576.7, forwardPe: 42.2, pb: 0.87,
      band: { basis: 'PB', sampleCount: 300, percentilePct: 30, p20Price: 15, p50Price: 17, p80Price: 19, currentDate: '2026-12-28' } })
    expect(r.range?.basis).toBe('PB')
    expect(r.range?.low).toBe(15)
  })
  it('ETF 給歷史價格位階區間', () => {
    const s = evaluateHoldingSignal({ ...base, symbol: '0056', assetCategory: 'etf', pe: null, forwardPe: null })
    expect(s.valuationRange?.basis).toBe('PRICE')
    expect(s.valuationRange!.low).toBeLessThan(s.valuationRange!.high)
    expect(s.conclusion.range?.basis).toBe('PRICE')
  })
})

describe('portfolio-signals #464 ETF 分流與 MA 位階', () => {
  const etf = (over: Partial<SignalInput>) => evaluateHoldingSignal({
    ...base, assetCategory: 'etf', band: null, closes: closes(300, 80, 0), currentPrice: 90,
    fiftyTwoWeekHigh: 100, fiftyTwoWeekLow: 70, ...over,
  })
  it('分類：債券/槓桿/高息/指數，台美雙保險', () => {
    expect(etf({ symbol: '00679B', symbolName: '元大美債20年' }).etfAssessment?.etfClass).toBe('BOND')
    expect(etf({ market: 'us', symbol: 'TLT', symbolName: 'iShares 20+ Year Treasury Bond' }).etfAssessment?.etfClass).toBe('BOND')
    expect(etf({ symbol: '00631L', symbolName: '元大台灣50正2' }).etfAssessment?.etfClass).toBe('SPECULATIVE')
    expect(etf({ market: 'us', symbol: 'TQQQ', symbolName: 'ProShares UltraPro QQQ' }).etfAssessment?.etfClass).toBe('SPECULATIVE')
    expect(etf({ symbol: '0056', symbolName: '元大高股息', dividendYieldPct: 6 }).etfAssessment?.etfClass).toBe('INCOME')
    expect(etf({ symbol: '0050', symbolName: '元大台灣50', dividendYieldPct: 2 }).etfAssessment?.etfClass).toBe('EQUITY_INDEX')
  })
  it('本益比防呆：台股ETF全—，美股債券/槓桿—，美股指數保留', () => {
    expect(etf({ symbol: '0050', pe: 23.8, forwardPe: 20 }).metrics.pe).toBeNull()
    expect(etf({ market: 'us', symbol: 'TLT', symbolName: 'Treasury Bond', pe: -5 }).metrics.pe).toBeNull()
    expect(etf({ market: 'us', symbol: 'TQQQ', symbolName: 'UltraPro QQQ', pe: 30 }).metrics.pe).toBeNull()
    expect(etf({ market: 'us', symbol: 'SPY', symbolName: 'SPDR S&P 500', pe: 25 }).metrics.pe).toBe(25)
  })
  it('MA240 中位帶分類微調：指數+15/高息+10/債券+8，位階三態', () => {
    const idx = etf({ symbol: '0050', symbolName: '元大台灣50', dividendYieldPct: 2 })
    expect(idx.valuationRange?.low).toBe(80); expect(idx.valuationRange?.high).toBe(92)
    expect(idx.etfAssessment?.positionState).toBe('mid')
    expect(etf({ symbol: '0056', symbolName: '高股息', dividendYieldPct: 6 }).valuationRange?.high).toBe(88)
    expect(etf({ symbol: '00679B', symbolName: '美債', dividendYieldPct: 4 }).valuationRange?.high).toBe(86.4)
    expect(etf({ symbol: '0050', currentPrice: 79 }).etfAssessment?.positionState).toBe('low')
    expect(etf({ symbol: '0050', currentPrice: 93 }).etfAssessment?.positionState).toBe('high')
  })
  it('樣本：<120不足、120-239 MA120暫代；SPECULATIVE 52週回撤不產區間', () => {
    expect(etf({ symbol: '0050', closes: closes(119, 80, 0) }).etfAssessment?.positionState).toBe('insufficient')
    const m120 = etf({ symbol: '0050', closes: closes(150, 80, 0) })
    expect(m120.etfAssessment?.maPeriod).toBe(120); expect(m120.valuationRange?.low).toBe(80)
    const spec = etf({ market: 'us', symbol: 'TQQQ', symbolName: 'UltraPro QQQ', currentPrice: 80, fiftyTwoWeekHigh: 100 })
    expect(spec.valuationRange).toBeNull(); expect(spec.etfAssessment?.positionState).toBe('low')
    expect(etf({ market: 'us', symbol: 'TQQQ', symbolName: 'UltraPro', currentPrice: 97, fiftyTwoWeekHigh: 100 }).etfAssessment?.positionState).toBe('high')
  })
  it('rawClose 優先於 adjclose 計 MA；副標殖利率/價格位階', () => {
    const raw = closes(300, 30, 0).map((c) => ({ ...c, rawClose: 80 }))
    const s = etf({ symbol: '0050', symbolName: '元大台灣50', closes: raw, dividendYieldPct: 2 })
    expect(s.valuationRange?.low).toBe(80); expect(s.etfAssessment?.subtitle).toBe('price_position')
    expect(etf({ symbol: '0056', symbolName: '高股息', dividendYieldPct: 6.25 }).etfAssessment?.subtitle).toBe('yield')
  })
})
