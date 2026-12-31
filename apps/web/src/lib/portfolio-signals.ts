/**
 * #436 AI 持股訊號 — 確定性評分引擎（純函式、零 LLM）。
 * 偏多/偏空分數只由公開法則計算；AI 只解讀本引擎輸出，不得編造數字。
 * #441 第一期：確定性結論卡先行（貴/普通/便宜三態＋趨勢三態＋白話摘要），
 * 「估值參考區間（歷史低檔）」為 P20–P50，非買進價位、非分析師目標價、非投資建議。
 * 合規：狀態標籤為客觀描述，不含任何操作指示用語。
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

/** #441 估值三態：便宜／普通／貴；資料不足不硬貼，ETF 不套 PE 三態。 */
export type ValuationState = 'cheap' | 'fair' | 'expensive' | 'insufficient' | 'etf'
/** #441 趨勢三態：偏強／中性／偏弱；資料不足明示。 */
export type TrendState = 'strong' | 'neutral' | 'weak' | 'insufficient'
export type EtfClass = 'BOND' | 'SPECULATIVE' | 'INCOME' | 'EQUITY_INDEX'
export type EtfPositionState = 'low' | 'mid' | 'high' | 'insufficient'
export interface EtfAssessment {
  etfClass: EtfClass
  positionState: EtfPositionState
  maPeriod: 240 | 120 | null
  maValue: number | null
  bandUpperPct: number | null
  deviationPct: number | null
  drawdownFrom52wHighPct: number | null
  subtitle: 'yield' | 'price_position'
  sampleCount: number
}
export type ValuationStateBasis =
  | 'historical_percentile' | 'valuation_score' | 'insufficient' | 'etf_price_position'

export type RangeNoteCode =
  | 'etf' | 'insufficient_data' | 'extreme_pe' | 'extreme_pb' | 'forward_trailing_gap'
  | 'otc_no_band' | 'us_no_band' | 'no_band' | 'sample_insufficient' | 'stale_band'
  | 'missing_band_date' | 'basis_mismatch' | 'abnormal_edges' | 'price_insufficient'

export interface ConclusionCondition {
  code:
    | 'ma60_above' | 'ma60_below' | 'ma240_above' | 'ma240_below'
    | 'percentile_le_20' | 'percentile_gt_80' | 'percentile_20_80'
    | 'score_ge_20' | 'score_le_minus_20' | 'score_between'
    | 'etf_drawdown' | 'insufficient_data'
  threshold: number | null
}

/** #441 確定性結論（零 LLM）：展開列最上方結論卡與總覽三態欄的唯一來源。 */
export interface SignalConclusion {
  valuationState: ValuationState
  trendState: TrendState
  /** 三態依據：有可靠歷史 band 用百分位，否則用綜合估值分數，明示不混用 */
  valuationBasis: ValuationStateBasis
  percentilePct: number | null
  /** 可靠 band 的基準／樣本數／資料日（區間被硬性條件擋下時仍供依據顯示） */
  bandBasis: 'PE' | 'PB' | null
  bandSampleCount: number | null
  bandDataDate: string | null
  valuationScore: number | null
  trendScore: number | null
  /** 歷史百分位三態與綜合估值分數三態方向相反（便宜 vs 貴） */
  divergence: boolean
  /** 一句白話摘要（繁中；面板三語依 state code 重新組句） */
  summary: string
  basisText: string
  range: HistoricalValuationRange | null
  rangeNote: string | null
  rangeNoteCode: RangeNoteCode | null
  /** 觀察／失效的客觀條件（繁中句；面板三語依 code 組句） */
  watchConditions: string[]
  conditions: ConclusionCondition[]
}

export interface HistoricalValuationRange {
  basis: 'PE' | 'PB' | 'PRICE'
  sampleCount: number
  sampleNote: string
  /** 估值參考區間（歷史低檔）下緣 = 歷史 P20 參考價 */
  low: number
  /** 相容舊欄位：= P50 參考價（低檔區間上緣） */
  mid: number
  /** 估值參考區間（歷史低檔）上緣 = 歷史 P50 參考價（#441 起不再是 P80） */
  high: number
  p20Price: number
  p50Price: number
  percentilePct: number
  /** band 最新樣本日期（YYYY-MM-DD） */
  dataDate: string
  /** 區間下緣距現價 %（(low-現價)/現價×100；負 = 下緣低於現價） */
  gapLowPct: number
  /** 區間上緣距現價 %（(high-現價)/現價×100；負 = 上緣低於現價） */
  gapHighPct: number
  /** 現價相對 P50 參考價的空間 %（正 = 現價低於 P50） */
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
  /** #441 確定性結論卡資料（與 valuationRange 同源，不另算一套） */
  conclusion: SignalConclusion
  /** ETF 三卡（非 ETF 為 null） */
  etfCards: { trendScore: number | null; dividendYieldPct: number | null; drawdownFrom52wHighPct: number | null } | null
  etfAssessment: EtfAssessment | null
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
  closes?: Array<{ date: string; close: number; rawClose?: number }>
  /** Yahoo ETF category（可得時；分類雙保險） */
  etfCategory?: string | null
  fiftyTwoWeekHigh?: number | null
  fiftyTwoWeekLow?: number | null
  band?: {
    basis: 'PE' | 'PB' | 'PRICE'
    sampleCount: number
    percentilePct: number
    p20Price: number
    p50Price: number
    p80Price: number
    /** band 最新樣本日期 YYYY-MM-DD（#441 新鮮度判定必填，缺漏不產區間） */
    currentDate?: string | null
  } | null
  /** 上市別（無區間說明用）：twse 上市／tpex 上櫃／us 美股；未知省略 */
  listing?: 'twse' | 'tpex' | 'us' | 'unknown'
  /** 新鮮度基準日 YYYY-MM-DD（預設今日 UTC；server 傳台北日，測試可注入） */
  referenceDate?: string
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

  // #441：僅可靠 band（基準符合類別、樣本 >=60、<=14 日曆日）計入百分位分
  if (input.band && reliableBand(input).ok) {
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

/** #441 百分位三態：<=20 便宜、20–80 普通、>80 貴（邊界不重疊）。 */
export function valuationStateFromPercentile(percentilePct: number | null): ValuationState {
  if (percentilePct == null || !Number.isFinite(percentilePct)) return 'insufficient'
  if (percentilePct <= 20) return 'cheap'
  if (percentilePct > 80) return 'expensive'
  return 'fair'
}

/** #441 分數三態：>=20 便宜、<=-20 貴、其間普通；null 資料不足不硬貼。 */
export function valuationStateFromScore(score: number | null): ValuationState {
  if (score == null || !Number.isFinite(score)) return 'insufficient'
  if (score >= 20) return 'cheap'
  if (score <= -20) return 'expensive'
  return 'fair'
}

/** #441 趨勢三態：>=20 偏強、<=-20 偏弱、其間中性；null 資料不足。 */
export function trendStateFromScore(score: number | null): TrendState {
  if (score == null || !Number.isFinite(score)) return 'insufficient'
  if (score >= 20) return 'strong'
  if (score <= -20) return 'weak'
  return 'neutral'
}

export const VALUATION_STATE_ZH: Record<ValuationState, string> = {
  cheap: '偏便宜', fair: '普通', expensive: '偏貴', insufficient: '資料不足', etf: 'ETF 價格位階',
}
export const TREND_STATE_ZH: Record<TrendState, string> = {
  strong: '趨勢偏強', neutral: '趨勢中性', weak: '趨勢偏弱', insufficient: '趨勢資料不足',
}

const DAY_MS = 86_400_000
function parseDateOnly(v: string | null | undefined): number | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const t = Date.parse(`${v}T00:00:00Z`)
  return Number.isFinite(t) ? t : null
}

/** band 是否可靠到可作為三態主源：PE/PB 基準符合類別、樣本 >=60、最新樣本 <=14 日曆日。 */
export function reliableBand(input: SignalInput): { ok: boolean; code: RangeNoteCode | null; note: string | null } {
  const band = input.band
  if (!band || band.basis === 'PRICE') {
    if (input.market === 'us' || input.listing === 'us') {
      return { ok: false, code: 'us_no_band', note: '美股無 TWSE BWIBBU 歷史 band，只給估值三態、不產價格區間' }
    }
    if (input.listing === 'tpex') {
      return { ok: false, code: 'otc_no_band', note: '上櫃股無 TWSE BWIBBU 歷史 band，只給估值三態、不產價格區間' }
    }
    return { ok: false, code: 'no_band', note: '無上市 TWSE BWIBBU 歷史 band（上櫃或資料缺），只給估值三態、不產價格區間' }
  }
  const preferred = input.assetCategory === 'financial' ? 'PB' : 'PE'
  // #452：一般股 PE 極端/落差過大時 PE 區間無意義，允許改用 PB band（明示於公式）
  const peUnusable = (() => {
    const pe = fin(input.pe); const fpe = fin(input.forwardPe)
    if (pe != null && (pe <= 0 || pe > 100)) return true
    if (pe != null && fpe != null && pe > 0 && fpe > 0 && Math.max(pe, fpe) / Math.min(pe, fpe) > 2) return true
    return false
  })()
  if (band.basis !== preferred && !(band.basis === 'PB' && preferred === 'PE' && peUnusable)) {
    return { ok: false, code: 'basis_mismatch', note: `${input.assetCategory === 'financial' ? '金融股' : '一般股'}以 ${preferred} 為準，現有 ${band.basis} band 不採用、不產價格區間` }
  }
  if (!(band.sampleCount >= 60)) {
    return { ok: false, code: 'sample_insufficient', note: `歷史樣本不足（${band.sampleCount} < 60），不產價格區間` }
  }
  const bandDate = parseDateOnly(band.currentDate)
  if (bandDate == null) {
    return { ok: false, code: 'missing_band_date', note: '歷史 band 缺最新樣本日期，不產價格區間' }
  }
  const ref = parseDateOnly(input.referenceDate) ?? parseDateOnly(new Date().toISOString().slice(0, 10))!
  if ((ref - bandDate) / DAY_MS > 14) {
    return { ok: false, code: 'stale_band', note: `歷史 band 最新樣本 ${band.currentDate} 已逾 14 日曆日，不產價格區間` }
  }
  if (!Number.isFinite(band.percentilePct)) {
    return { ok: false, code: 'insufficient_data', note: '歷史百分位資料不足，不產價格區間' }
  }
  return { ok: true, code: null, note: null }
}

const ETF_BAND_UPPER: Record<EtfClass, number> = { EQUITY_INDEX: 15, INCOME: 10, BOND: 8, SPECULATIVE: 0 }

/** #464 ETF 四分類（依序 BOND→SPECULATIVE→INCOME→EQUITY_INDEX，台美雙保險）。 */
export function classifyEtf(input: SignalInput): EtfClass {
  const sym = input.symbol.trim().toUpperCase().replace(/\.(TW|TWO)$/, '')
  const name = `${input.symbolName ?? ''} ${input.etfCategory ?? ''}`
  const tw = input.market === 'tw'
  if ((tw && (/B$/.test(sym) || name.includes('債'))) ||
      (!tw && /bond|treasury/i.test(name))) return 'BOND'
  if ((tw && (/[LR]$/.test(sym) || /正2|反1/.test(name))) ||
      (!tw && /bitcoin|crypto|ultrapro|\b[23]x\b/i.test(name))) return 'SPECULATIVE'
  const y = fin(input.dividendYieldPct)
  if (/income|dividend|高股息|高息/i.test(name) || (y != null && y >= 5)) return 'INCOME'
  return 'EQUITY_INDEX'
}

/** #464 ETF 位階：rawClose（還原分割、未還原配息）MA240 中位帶；SPECULATIVE 用 52 週回撤。 */
export function assessEtf(input: SignalInput): EtfAssessment {
  const etfClass = classifyEtf(input)
  const raw = (input.closes ?? []).map((c) => c.rawClose ?? c.close).filter((v) => v > 0)
  const price = fin(input.currentPrice)
  const hi = fin(input.fiftyTwoWeekHigh)
  const dd = price != null && price > 0 && hi != null && hi > 0
    ? round1(Math.min(0, ((price - hi) / hi) * 100)) : null
  const y = fin(input.dividendYieldPct)
  const subtitle = (etfClass === 'INCOME' || etfClass === 'BOND') && y != null ? 'yield' as const : 'price_position' as const
  const baseA = { etfClass, drawdownFrom52wHighPct: dd, subtitle, sampleCount: raw.length }
  if (raw.length < 120 || price == null || !(price > 0)) {
    return { ...baseA, positionState: 'insufficient', maPeriod: null, maValue: null, bandUpperPct: null, deviationPct: null }
  }
  if (etfClass === 'SPECULATIVE') {
    if (dd == null) return { ...baseA, positionState: 'insufficient', maPeriod: null, maValue: null, bandUpperPct: null, deviationPct: null }
    return { ...baseA, positionState: dd <= -15 ? 'low' : dd < -5 ? 'mid' : 'high',
      maPeriod: null, maValue: null, bandUpperPct: null, deviationPct: null }
  }
  const maPeriod = raw.length >= 240 ? 240 as const : 120 as const
  const ma = movingAverage(raw, maPeriod)!
  const upper = ETF_BAND_UPPER[etfClass]
  return { ...baseA, maPeriod, maValue: ma, bandUpperPct: upper,
    deviationPct: round1(((price - ma) / ma) * 100),
    positionState: price <= ma ? 'low' : price <= ma * (1 + upper / 100) ? 'mid' : 'high' }
}

/**
 * 估值參考區間（歷史低檔）= 歷史 P20–P50 參考價。
 * 僅上市台股有可靠 TWSE BWIBBU band 者（一般股 PE、金融股 PB）；
 * 硬性不產：ETF／資料不足、Trailing PE <=0 或 >100、PB <=0 或 >20、
 * Forward/Trailing >2 倍、樣本 <60、最新樣本 >14 日曆日、區間上下緣異常。
 * 上櫃／美股只給三態不產區間。非買進價位、非分析師目標價、非投資建議。
 */
export function historicalValuationRange(input: SignalInput): {
  range: HistoricalValuationRange | null
  note: string | null
  noteCode: RangeNoteCode | null
} {
  const fail = (code: RangeNoteCode, note: string) => ({ range: null, note, noteCode: code })
  const pe = fin(input.pe)
  const fpe = fin(input.forwardPe)
  const pb = fin(input.pb)
  if (input.assetCategory === 'etf') {
    // #464：年線中位帶（MA～MA+分類%）取代多年絕對價格 P20–P50；SPECULATIVE 不產區間
    const a = assessEtf(input)
    const price = fin(input.currentPrice)
    if (a.etfClass === 'SPECULATIVE') {
      return fail('etf', '槓桿／反向／加密型 ETF 以 52 週回撤判位階，不產價格區間')
    }
    if (a.positionState === 'insufficient' || a.maValue == null || a.maPeriod == null || price == null || !(price > 0)) {
      return fail('sample_insufficient', `歷史樣本不足（${a.sampleCount} < 120 交易日），不判位階、不產價格區間`)
    }
    const low = a.maValue; const high = round2(low * (1 + (a.bandUpperPct ?? 15) / 100))
    const closes = (input.closes ?? []).filter((c) => c.close > 0)
    return { range: {
      basis: 'PRICE', sampleCount: a.sampleCount, sampleNote: `MA${a.maPeriod} 年線中位帶`,
      low: round2(low), mid: high, high,
      p20Price: round2(low), p50Price: high, percentilePct: a.deviationPct ?? 0,
      dataDate: closes[closes.length - 1]?.date ?? '',
      gapLowPct: round1(((low - price) / price) * 100),
      gapHighPct: round1(((high - price) / price) * 100),
      upsideToMidPct: round1(((high - price) / price) * 100),
      formula: `MA${a.maPeriod} 年線中位帶（年線～年線+${a.bandUpperPct}%，價格位階，非估值）`,
    }, note: null, noteCode: null }
  }
  // #452：極端值只擋實際使用的基準；PE 極端但 band 為 PB 時照產 PB 區間
  const basis = input.band?.basis
  if (basis !== 'PB' && pe != null && (pe <= 0 || pe > 100)) return fail('extreme_pe', 'Trailing PE <=0 或 >100，不產價格區間')
  if (basis === 'PB' && pb != null && (pb <= 0 || pb > 20)) return fail('extreme_pb', 'PB <=0 或 >20，不產價格區間')
  if (basis !== 'PB' && pe != null && fpe != null && pe > 0 && fpe > 0) {
    const ratio = Math.max(pe, fpe) / Math.min(pe, fpe)
    if (ratio > 2) return fail('forward_trailing_gap', 'Forward/Trailing PE 落差逾 2 倍，不產價格區間')
  }
  const rel = reliableBand(input)
  if (!rel.ok) return fail(rel.code ?? 'no_band', rel.note ?? '無可靠歷史 band，不產價格區間')
  const band = input.band!
  // 區間基準對應的當期倍數缺漏時無法驗證極端值，視為資料不足不產
  if (band.basis === 'PE' && pe == null) return fail('insufficient_data', 'Trailing PE 資料不足，不產價格區間')
  if (band.basis === 'PB' && pb == null) return fail('insufficient_data', 'PB 資料不足，不產價格區間')
  const price = fin(input.currentPrice)
  if (price == null || !(price > 0)) return fail('price_insufficient', '現價資料不足，不產價格區間')
  const low = fin(band.p20Price)
  const high = fin(band.p50Price)
  if (low == null || high == null || !(low > 0) || !(high > 0) || low >= high) {
    return fail('abnormal_edges', '區間上下緣異常（P20 須為正且低於 P50），不產價格區間')
  }
  return {
    range: {
      basis: band.basis as 'PE' | 'PB',
      sampleCount: band.sampleCount,
      sampleNote: 'TWSE BWIBBU 近 18 個月',
      low: round2(low),
      mid: round2(high),
      high: round2(high),
      p20Price: round2(low),
      p50Price: round2(high),
      percentilePct: round1(band.percentilePct),
      dataDate: band.currentDate!,
      gapLowPct: round1(((low - price) / price) * 100),
      gapHighPct: round1(((high - price) / price) * 100),
      upsideToMidPct: round1(((high - price) / price) * 100),
      formula: `每股${band.basis === 'PE' ? '盈餘' : '淨值'} × 歷史${band.basis} P20–P50`,
    },
    note: null,
    noteCode: null,
  }
}

/** #441 組裝確定性結論：三態主源、依據、分歧提醒、白話摘要、客觀條件。 */
export function buildSignalConclusion(
  input: SignalInput,
  valScore: number | null,
  trendScoreValue: number | null,
  rangeInfo: ReturnType<typeof historicalValuationRange>,
  metrics: { ma60: number | null; ma240: number | null; positionIn52wPct: number | null; drawdownFrom52wHighPct: number | null },
): SignalConclusion {
  const trendState = trendStateFromScore(trendScoreValue)
  const price = fin(input.currentPrice)
  const conditions: ConclusionCondition[] = []
  const watchConditions: string[] = []
  if (price != null && price > 0 && metrics.ma60 != null && metrics.ma60 > 0) {
    const above = price >= metrics.ma60
    conditions.push({ code: above ? 'ma60_above' : 'ma60_below', threshold: metrics.ma60 })
    watchConditions.push(above
      ? `現價在 MA60（${round2(metrics.ma60)}）上方；收盤跌破 MA60 時趨勢判讀條件改變`
      : `現價在 MA60（${round2(metrics.ma60)}）下方；收盤站上 MA60 時趨勢判讀條件改變`)
  }
  if (price != null && price > 0 && metrics.ma240 != null && metrics.ma240 > 0) {
    const above = price >= metrics.ma240
    conditions.push({ code: above ? 'ma240_above' : 'ma240_below', threshold: metrics.ma240 })
    watchConditions.push(above
      ? `現價在 MA240（${round2(metrics.ma240)}）上方；收盤跌破 MA240 時長線趨勢判讀條件改變`
      : `現價在 MA240（${round2(metrics.ma240)}）下方；收盤站上 MA240 時長線趨勢判讀條件改變`)
  }

  if (input.assetCategory === 'etf') {
    const pos = metrics.positionIn52wPct
    const dd = metrics.drawdownFrom52wHighPct
    const posText = pos != null
      ? `價格位於 52 週區間 ${round1(pos)}% 位置${dd != null ? `、距 52 週高點 ${round1(dd)}%` : ''}`
      : '52 週價格位置資料不足'
    conditions.push({ code: 'etf_drawdown', threshold: dd })
    watchConditions.push('ETF 以趨勢／殖利率／52 週回撤三卡判讀，不套 PE 三態；位階為年線中位帶（槓桿型用 52 週回撤）')
    return {
      valuationState: 'etf', trendState, valuationBasis: 'etf_price_position',
      percentilePct: null, bandBasis: null, bandSampleCount: null, bandDataDate: null,
      valuationScore: valScore, trendScore: trendScoreValue,
      divergence: false,
      summary: `ETF 不套本益比估值，${posText}，${TREND_STATE_ZH[trendState]}。`,
      basisText: '依據：ETF 價格位階（rawClose 年線 MA240 中位帶，120–239 天以 MA120 暫代，<120 天樣本不足；槓桿／反向／加密型以 52 週回撤判位階不產區間），不產估值三態',
      range: rangeInfo.range, rangeNote: rangeInfo.note, rangeNoteCode: rangeInfo.noteCode,
      watchConditions, conditions,
    }
  }

  const rel = reliableBand(input)
  const percentilePct = rel.ok ? round1(input.band!.percentilePct) : null
  const scoreState = valuationStateFromScore(valScore)
  let valuationState: ValuationState
  let valuationBasis: ValuationStateBasis
  let basisText: string
  let divergence = false
  if (rel.ok && percentilePct != null) {
    valuationState = valuationStateFromPercentile(percentilePct)
    valuationBasis = 'historical_percentile'
    basisText = `依據：歷史${input.band!.basis}百分位 ${percentilePct}（樣本 ${input.band!.sampleCount}，資料日 ${input.band!.currentDate}）；<=20 偏便宜、20–80 普通、>80 偏貴`
    divergence =
      (valuationState === 'cheap' && scoreState === 'expensive') ||
      (valuationState === 'expensive' && scoreState === 'cheap')
    conditions.push({
      code: valuationState === 'cheap' ? 'percentile_le_20' : valuationState === 'expensive' ? 'percentile_gt_80' : 'percentile_20_80',
      threshold: percentilePct,
    })
    watchConditions.push(
      valuationState === 'cheap'
        ? '歷史百分位升破 20 時，估值三態由偏便宜改為普通'
        : valuationState === 'expensive'
          ? '歷史百分位降至 80 以下時，估值三態由偏貴改為普通'
          : '歷史百分位降至 20 以下改判偏便宜、升破 80 改判偏貴')
  } else if (valScore != null) {
    valuationState = scoreState
    valuationBasis = 'valuation_score'
    basisText = `依據：無可靠歷史 band，改用綜合估值分數 ${valScore}；>=20 偏便宜、-20–20 普通、<=-20 偏貴`
    conditions.push({
      code: valuationState === 'cheap' ? 'score_ge_20' : valuationState === 'expensive' ? 'score_le_minus_20' : 'score_between',
      threshold: valScore,
    })
    watchConditions.push(
      valuationState === 'cheap'
        ? '綜合估值分數降至低於 20 時，估值三態由偏便宜改為普通'
        : valuationState === 'expensive'
          ? '綜合估值分數升至高於 -20 時，估值三態由偏貴改為普通'
          : '綜合估值分數升至 20 以上改判偏便宜、降至 -20 以下改判偏貴')
  } else {
    valuationState = 'insufficient'
    valuationBasis = 'insufficient'
    basisText = '依據：無可靠歷史 band 且綜合估值分數資料不足，不硬貼三態'
    conditions.push({ code: 'insufficient_data', threshold: null })
    watchConditions.push('估值資料補齊（歷史 band 或 PE/PB 等倍數）後才判讀三態')
  }
  if (divergence) {
    basisText += `；估值分歧提醒：歷史百分位判${VALUATION_STATE_ZH[valuationState]}，但綜合估值分數 ${valScore} 判${VALUATION_STATE_ZH[scoreState]}，兩者方向相反`
  }
  const summary = valuationState === 'insufficient'
    ? `估值資料不足，${TREND_STATE_ZH[trendState]}。`
    : `估值${VALUATION_STATE_ZH[valuationState]}，${TREND_STATE_ZH[trendState]}。`
  return {
    valuationState, trendState, valuationBasis, percentilePct,
    bandBasis: rel.ok ? (input.band!.basis as 'PE' | 'PB') : null,
    bandSampleCount: rel.ok ? input.band!.sampleCount : null,
    bandDataDate: rel.ok ? (input.band!.currentDate ?? null) : null,
    valuationScore: valScore, trendScore: trendScoreValue, divergence,
    summary, basisText,
    range: rangeInfo.range, rangeNote: rangeInfo.note, rangeNoteCode: rangeInfo.noteCode,
    watchConditions, conditions,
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
  const rangeInfo = historicalValuationRange(input)
  const { range, note } = rangeInfo
  const conclusion = buildSignalConclusion(input, val.score, trend.score, rangeInfo, {
    ma60: movingAverage(closeVals, 60),
    ma240: movingAverage(closeVals, 240),
    positionIn52wPct:
      price > 0 && hi != null && lo != null && hi > lo ? round1(((price - lo) / (hi - lo)) * 100) : null,
    drawdownFrom52wHighPct:
      price > 0 && hi != null && hi > 0 ? round1(Math.min(0, ((price - hi) / hi) * 100)) : null,
  })
  const weightPct = fin(input.weightPct)
  // 圖表序列降採樣至約 260 點（週線級距）
  const step = Math.max(1, Math.floor(closes.length / 260))
  const history = closes.filter((_, i) => i % step === 0 || i === closes.length - 1)
    .map((c) => ({ date: c.date, close: round2(c.close) }))

  const etfAssessment = isEtf ? assessEtf(input) : null
  const hidePe = isEtf && (input.market === 'tw' || etfAssessment!.etfClass === 'BOND' || etfAssessment!.etfClass === 'SPECULATIVE')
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
      pe: !hidePe && fin(input.pe) != null ? round1(input.pe as number) : null,
      forwardPe: !hidePe && fin(input.forwardPe) != null ? round1(input.forwardPe as number) : null,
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
    conclusion,
    etfCards: isEtf
      ? {
          trendScore: trend.score,
          dividendYieldPct: fin(input.dividendYieldPct) != null ? round2(input.dividendYieldPct as number) : null,
          drawdownFrom52wHighPct:
            price > 0 && hi != null && hi > 0 ? round1(Math.min(0, ((price - hi) / hi) * 100)) : null,
        }
      : null,
    etfAssessment,
    history,
    dataNotes: [
      ...(input.market === 'us' ? ['美股無歷史 PE band，估值為靜態對照'] : []),
      ...(coveragePct < 60 && !isEtf ? [`有效權重覆蓋 ${coveragePct}% < 60%，標資料不足`] : []),
    ],
  }
}

// #441 總覽表排序：所有欄位可點排序，空值永遠最後（不隨方向翻轉）
export type SignalSortKey = 'symbol' | 'price' | 'pnl' | 'weight' | 'score' | 'label' | 'valuation' | 'range' | 'pe'
const LABEL_RANK: Record<HoldingSignal['label'], number | null> = {
  strong_bullish: 5, bullish: 4, neutral: 3, bearish: 2, strong_bearish: 1,
  insufficient: null, etf_cards: null,
}
function signalSortValue(s: HoldingSignal, key: SignalSortKey): number | string | null {
  switch (key) {
    case 'symbol': return `${s.symbol} ${s.symbolName ?? ''}`
    case 'price': return s.currentPrice
    case 'pnl': return s.unrealizedPnlPct
    case 'weight': return s.weightPct
    case 'score': return s.score
    case 'label': return LABEL_RANK[s.label]
    case 'valuation':
      // 百分位越低越便宜，取負號與估值分數（越高越便宜）同向可比；ETF/資料不足空值最後
      if (s.conclusion.percentilePct != null) return -s.conclusion.percentilePct
      if (s.etfAssessment) return { low: 20, mid: 0, high: -20, insufficient: null }[s.etfAssessment.positionState]
      return s.conclusion.valuationState === 'insufficient' ? null : s.conclusion.valuationScore
    case 'range': return s.valuationRange ? s.valuationRange.gapHighPct : null
    case 'pe': return s.metrics.pe
  }
}
export function compareHoldingSignals(a: HoldingSignal, b: HoldingSignal, key: SignalSortKey, dir: 'asc' | 'desc'): number {
  const av = signalSortValue(a, key)
  const bv = signalSortValue(b, key)
  if (av == null && bv == null) return a.symbol.localeCompare(b.symbol)
  if (av == null) return 1 // 空值永遠最後
  if (bv == null) return -1
  const cmp = typeof av === 'string' && typeof bv === 'string'
    ? av.localeCompare(bv)
    : (av as number) - (bv as number)
  return dir === 'asc' ? cmp : -cmp
}
