/**
 * #436 AI 持股訊號 — 確定性評分引擎（純函式、零 LLM）。
 * 偏多/偏空分數只由公開法則計算；AI 只解讀本引擎輸出，不得編造數字。
 * 合規：狀態標籤為客觀描述，不下加碼/減碼/出場指令；
 * 「歷史估值參考區間」非分析師目標價、非投資建議。
 */
import type { AssetCategory, DimensionResult, HealthMarket } from './portfolio-health'

export type SignalLabel =
  | 'strong_bullish' | 'bullish' | 'neutral' | 'bearish' | 'strong_bearish' | 'insufficient' | 'etf_cards'

export interface SignalDimension {
  key: 'valuation' | 'trend' | 'quality'
  /** -100..+100；null = 資料不足（不當 0 計） */
  score: number | null
  weight: number
  notes: string[]
}

export interface HistoricalValuationRange {
  basis: 'PE' | 'PB'
  sampleCount: number
  sampleNote: string
  low: number
  mid: number
  high: number
  /** 現價相對中位參考價的空間 %（正 = 現價低於中位） */
  upsideToMidPct: number
  formula: string
}

export interface HoldingSignal {
  market: HealthMarket
  symbol: string
  symbolName: string | null
  assetCategory: AssetCategory
  shares: number
  cost: number
  currentPrice: number
  marketValue: number
  unrealizedPnlPct: number
  weightPct: number | null
  concentrationWarning: boolean
  /** -100..+100；ETF 與資料不足為 null */
  score: number | null
  label: SignalLabel
  coveragePct: number
  dimensions: SignalDimension[]
  metrics: {
    pe: number | null
    forwardPe: number | null
    peg: number | null
    pb: number | null
    dividendYieldPct: number | null
    ma20: number | null
    ma60: number | null
    ma240: number | null
    return3mPct: number | null
    return6mPct: number | null
    return12mPct: number | null
    drawdownFrom52wHighPct: number | null
    positionIn52wPct: number | null
  }
  valuationRange: HistoricalValuationRange | null
  valuationRangeNote: string | null
  /** ETF 三卡（非 ETF 為 null） */
  etfCards: { trendScore: number | null; dividendYieldPct: number | null; drawdownFrom52wHighPct: number | null } | null
  history: Array<{ date: string; close: number }>
  dataNotes: string[]
}

export interface SignalInput {
  market: HealthMarket
  symbol: string
  symbolName?: string | null
  assetCategory: AssetCategory
  shares: number
  cost: number
  currentPrice: number
  marketValue: number
  unrealizedPnlPct: number
  weightPct?: number | null
  pe?: number | null
  forwardPe?: number | null
  peg?: number | null
  pb?: number | null
  dividendYieldPct?: number | null
  /** 體質維度（不含 valuation，避免重複計分） */
  qualityDimensions?: Array<Pick<DimensionResult, 'key' | 'score'>>
  /** 日收盤序列（舊→新） */
  closes?: Array<{ date: string; close: number }>
  fiftyTwoWeekHigh?: number | null
  fiftyTwoWeekLow?: number | null
  band?: {
    basis: 'PE' | 'PB' | 'PRICE'
    sampleCount: number
    percentilePct: number
    p20Price: number
    p50Price: number
    p80Price: number
  } | null
}

const clamp = (v: number, lo = -100, hi = 100) => Math.max(lo, Math.min(hi, v))
const fin = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null
const round1 = (v: number) => Math.round(v * 10) / 10
const round2 = (v: number) => Math.round(v * 100) / 100

export function movingAverage(closes: number[], period: number): number | null {
  if (closes.length < period) return null
  const slice = closes.slice(-period)
  return round2(slice.reduce((a, b) => a + b, 0) / period)
}

export function returnPct(closes: number[], tradingDaysAgo: number): number | null {
  if (closes.length <= tradingDaysAgo) return null
  const past = closes[closes.length - 1 - tradingDaysAgo]!
  const now = closes[closes.length - 1]!
  if (!(past > 0)) return null
  return round1(((now - past) / past) * 100)
}

/** 估值分數：PE/PEG/PB 靜態門檻＋歷史百分位（有 band 時）。金融股以 PB 為主。 */
export function valuationScore(input: SignalInput): { score: number | null; notes: string[] } {
  const notes: string[] = []
  const parts: number[] = []
  const pe = fin(input.pe)
  const fpe = fin(input.forwardPe)
  const peg = fin(input.peg)
  const pb = fin(input.pb)

  if (input.band && input.band.basis !== 'PRICE' && input.band.sampleCount >= 60) {
    // 百分位 0（歷史最便宜）→ +80；100 → -80
    parts.push(clamp(80 - input.band.percentilePct * 1.6))
    notes.push(`歷史${input.band.basis}百分位 ${round1(input.band.percentilePct)}（樣本 ${input.band.sampleCount}）`)
  }
  if (input.assetCategory === 'financial') {
    if (pb != null && pb > 0) {
      parts.push(clamp(60 - (pb - 1) * 60))
      notes.push(`PB ${round2(pb)}`)
    }
  } else {
    const effPe = fpe != null && fpe > 0 ? fpe : pe
    if (effPe != null && effPe > 0) {
      // PE 10 → +50；20 → 0；40 → -60（對數尺度）
      parts.push(clamp(50 - Math.log2(effPe / 10) * 55))
      notes.push(`${fpe != null && fpe > 0 ? 'Forward PE' : 'PE'} ${round1(effPe)}`)
    } else if (pe != null && pe <= 0) {
      notes.push('PE 為負（虧損），估值不計分')
    }
    if (peg != null && peg > 0) {
      parts.push(clamp(50 - (peg - 1) * 50))
      notes.push(`PEG ${round2(peg)}`)
    }
    if (pb != null && pb > 0 && parts.length === 0) {
      parts.push(clamp(50 - (pb - 2) * 25))
      notes.push(`PB ${round2(pb)}`)
    }
  }
  if (parts.length === 0) return { score: null, notes }
  return { score: Math.round(parts.reduce((a, b) => a + b, 0) / parts.length), notes }
}

/** 趨勢分數：均線位置＋近 3/6/12 月報酬＋52 週位置。 */
export function trendScore(input: SignalInput): { score: number | null; notes: string[] } {
  const notes: string[] = []
  const closes = (input.closes ?? []).map((c) => c.close).filter((c) => c > 0)
  const price = fin(input.currentPrice)
  const parts: number[] = []
  if (price != null && price > 0 && closes.length >= 20) {
    for (const [period, weight] of [[20, 1], [60, 1.5], [240, 2]] as const) {
      const ma = movingAverage(closes, period)
      if (ma != null && ma > 0) {
        parts.push(clamp(((price - ma) / ma) * 400) * weight)
        notes.push(`vs MA${period} ${round1(((price - ma) / ma) * 100)}%`)
      }
    }
    // 以權重總和正規化（parts 已乘權重）
    const wSum = [20, 60, 240].filter((p) => closes.length >= p)
      .reduce((a, p) => a + (p === 20 ? 1 : p === 60 ? 1.5 : 2), 0)
    if (wSum > 0) {
      const maScore = parts.reduce((a, b) => a + b, 0) / wSum
      parts.length = 0
      parts.push(maScore)
    }
  }
  const r6 = returnPct(closes, 126)
  if (r6 != null) {
    parts.push(clamp(r6 * 1.5))
    notes.push(`近6月 ${r6}%`)
  }
  const hi = fin(input.fiftyTwoWeekHigh)
  const lo = fin(input.fiftyTwoWeekLow)
  if (price != null && hi != null && lo != null && hi > lo) {
    const pos = ((price - lo) / (hi - lo)) * 100
    parts.push(clamp((pos - 50) * 1.2))
    notes.push(`52週位置 ${round1(pos)}%`)
  }
  if (parts.length === 0) return { score: null, notes }
  return { score: Math.round(clamp(parts.reduce((a, b) => a + b, 0) / parts.length)), notes }
}

/** 體質分數：只吃 profitability/financialSafety/shareholderReturn（0..100 → -100..+100）。 */
export function qualityScore(input: SignalInput): { score: number | null; notes: string[] } {
  const dims = (input.qualityDimensions ?? []).filter((d) => d.key !== 'valuation' && d.score != null)
  if (dims.length === 0) return { score: null, notes: [] }
  const avg = dims.reduce((a, d) => a + (d.score as number), 0) / dims.length
  return {
    score: Math.round(clamp((avg - 50) * 2)),
    notes: dims.map((d) => `${d.key} ${d.score}`),
  }
}

export function signalLabel(score: number | null): SignalLabel {
  if (score == null) return 'insufficient'
  if (score >= 50) return 'strong_bullish'
  if (score >= 20) return 'bullish'
  if (score > -20) return 'neutral'
  if (score > -50) return 'bearish'
  return 'strong_bearish'
}

export const SIGNAL_LABEL_ZH: Record<SignalLabel, string> = {
  strong_bullish: '偏多（強）',
  bullish: '偏多',
  neutral: '中性',
  bearish: '偏空',
  strong_bearish: '偏空（強）',
  insufficient: '資料不足',
  etf_cards: 'ETF 三卡檢視',
}

/**
 * 歷史估值參考區間：僅在有可靠歷史 PE/PB band 時產生。
 * 極端 PE（>100 或 ≤0）、樣本 <60、Forward/Trailing 落差 >2 倍 → 不產出。
 */
export function historicalValuationRange(input: SignalInput): {
  range: HistoricalValuationRange | null
  note: string | null
} {
  if (input.assetCategory === 'etf') return { range: null, note: 'ETF 不套 PE/PB 估值區間' }
  const pe = fin(input.pe)
  const fpe = fin(input.forwardPe)
  if (pe != null && (pe <= 0 || pe > 100)) return { range: null, note: 'PE 極端或為負，不產參考區間' }
  if (pe != null && fpe != null && pe > 0 && fpe > 0) {
    const ratio = Math.max(pe, fpe) / Math.min(pe, fpe)
    if (ratio > 2) return { range: null, note: 'Forward/Trailing PE 落差逾 2 倍，不產參考區間' }
  }
  const band = input.band
  if (!band || band.basis === 'PRICE') {
    return { range: null, note: '無歷史 PE/PB 資料（上櫃/美股降級靜態估值對照）' }
  }
  if (band.sampleCount < 60) return { range: null, note: `歷史樣本不足（${band.sampleCount}）` }
  const price = fin(input.currentPrice)
  if (price == null || !(price > 0) || !(band.p50Price > 0)) return { range: null, note: '價格資料不足' }
  return {
    range: {
      basis: band.basis,
      sampleCount: band.sampleCount,
      sampleNote: 'TWSE BWIBBU 近 18 個月',
      low: round2(band.p20Price),
      mid: round2(band.p50Price),
      high: round2(band.p80Price),
      upsideToMidPct: round1(((band.p50Price - price) / price) * 100),
      formula: `每股${band.basis === 'PE' ? '盈餘' : '淨值'} × 歷史${band.basis} P20/P50/P80`,
    },
    note: null,
  }
}

export function evaluateHoldingSignal(input: SignalInput): HoldingSignal {
  const closes = (input.closes ?? []).filter((c) => c.close > 0)
  const closeVals = closes.map((c) => c.close)
  const price = fin(input.currentPrice) ?? 0
  const hi = fin(input.fiftyTwoWeekHigh)
  const lo = fin(input.fiftyTwoWeekLow)
  const val = valuationScore(input)
  const trend = trendScore(input)
  const quality = qualityScore(input)
  const dimensions: SignalDimension[] = [
    { key: 'valuation', score: val.score, weight: 40, notes: val.notes },
    { key: 'trend', score: trend.score, weight: 35, notes: trend.notes },
    { key: 'quality', score: quality.score, weight: 25, notes: quality.notes },
  ]
  const coveredWeight = dimensions.filter((d) => d.score != null).reduce((a, d) => a + d.weight, 0)
  const coveragePct = coveredWeight // 權重總和 = 100
  const isEtf = input.assetCategory === 'etf'
  let score: number | null = null
  if (!isEtf && coveragePct >= 60) {
    score = Math.round(
      dimensions.filter((d) => d.score != null)
        .reduce((a, d) => a + (d.score as number) * d.weight, 0) / coveredWeight,
    )
  }
  const { range, note } = historicalValuationRange(input)
  const weightPct = fin(input.weightPct)
  // 圖表序列降採樣至約 260 點（週線級距）
  const step = Math.max(1, Math.floor(closes.length / 260))
  const history = closes.filter((_, i) => i % step === 0 || i === closes.length - 1)
    .map((c) => ({ date: c.date, close: round2(c.close) }))

  return {
    market: input.market,
    symbol: input.symbol,
    symbolName: input.symbolName ?? null,
    assetCategory: input.assetCategory,
    shares: input.shares,
    cost: input.cost,
    currentPrice: price,
    marketValue: input.marketValue,
    unrealizedPnlPct: round1(input.unrealizedPnlPct),
    weightPct: weightPct != null ? round1(weightPct) : null,
    concentrationWarning: weightPct != null && weightPct >= 30,
    score,
    label: isEtf ? 'etf_cards' : signalLabel(score),
    coveragePct,
    dimensions,
    metrics: {
      pe: fin(input.pe) != null ? round1(input.pe as number) : null,
      forwardPe: fin(input.forwardPe) != null ? round1(input.forwardPe as number) : null,
      peg: fin(input.peg) != null ? round2(input.peg as number) : null,
      pb: fin(input.pb) != null ? round2(input.pb as number) : null,
      dividendYieldPct: fin(input.dividendYieldPct) != null ? round2(input.dividendYieldPct as number) : null,
      ma20: movingAverage(closeVals, 20),
      ma60: movingAverage(closeVals, 60),
      ma240: movingAverage(closeVals, 240),
      return3mPct: returnPct(closeVals, 63),
      return6mPct: returnPct(closeVals, 126),
      return12mPct: returnPct(closeVals, 252),
      drawdownFrom52wHighPct:
        price > 0 && hi != null && hi > 0 ? round1(Math.min(0, ((price - hi) / hi) * 100)) : null,
      positionIn52wPct:
        price > 0 && hi != null && lo != null && hi > lo
          ? round1(((price - lo) / (hi - lo)) * 100) : null,
    },
    valuationRange: range,
    valuationRangeNote: note,
    etfCards: isEtf
      ? {
          trendScore: trend.score,
          dividendYieldPct: fin(input.dividendYieldPct) != null ? round2(input.dividendYieldPct as number) : null,
          drawdownFrom52wHighPct:
            price > 0 && hi != null && hi > 0 ? round1(Math.min(0, ((price - hi) / hi) * 100)) : null,
        }
      : null,
    history,
    dataNotes: [
      ...(input.market === 'us' ? ['美股無歷史 PE band，估值為靜態對照'] : []),
      ...(coveragePct < 60 && !isEtf ? [`有效權重覆蓋 ${coveragePct}% < 60%，標資料不足`] : []),
    ],
  }
}
