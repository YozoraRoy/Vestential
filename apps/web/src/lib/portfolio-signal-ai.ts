/**
 * #436 單檔 AI 解讀：只解讀確定性訊號數據包，數字白名單檢查防幻覺。
 * #449 第二期：AI 先讀確定性結論卡（conclusion）翻成白話，不得新增數字；
 * 輸出加禁用詞硬檢查（命中重試，仍失敗降級確定性摘要、呼叫端返還額度）。
 */
import { createQuickLLM, FALLBACK_SAFE_MAX_TOKENS } from '@stock/ai-engine'
import { loadConfig } from '@stock/core'
import { attachLlmUsageRecorder } from './llm-usage'
import { SIGNAL_LABEL_ZH, type HoldingSignal } from './portfolio-signals'

export interface SignalAiResult {
  summary: string
  bullishPoints: string[]
  bearishPoints: string[]
  risks: string[]
  watchPoints: string[]
  source: 'ai' | 'deterministic'
  generatedAt: string
  priceAtGeneration: number
}

export function collectPacketNumbers(signal: HoldingSignal): number[] {
  const nums: number[] = []
  const walk = (v: unknown) => {
    if (typeof v === 'number' && Number.isFinite(v)) nums.push(v)
    else if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  const { history: _h, ...rest } = signal
  walk(rest)
  return nums
}

/** AI 文字中的數字須落在數據包數字 1.5% 容差內（小整數與年份除外）。 */
export function numbersWithinWhitelist(text: string, allowed: number[]): boolean {
  const found = text.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? []
  for (const raw of found) {
    const v = Number(raw.replace(/,/g, ''))
    if (!Number.isFinite(v)) continue
    if (Number.isInteger(v) && Math.abs(v) <= 12) continue
    if (v >= 1900 && v <= 2100 && Number.isInteger(v)) continue
    const ok = allowed.some((a) => Math.abs(a - v) <= Math.max(0.6, Math.abs(a) * 0.015))
    if (!ok) return false
  }
  return true
}

/**
 * #449 禁用詞（買賣建議詞）：AI 輸出出現任一即視為不合格、重試，
 * 仍不合格降級確定性摘要。否定句（如「不是目標價」）亦不放行，
 * prompt 已明示完全不要使用這些詞彙，避免誤讀。
 */
export const FORBIDDEN_AI_TERMS = [
  '買進', '賣出', '買入', '加碼', '減碼', '目標價', '建議入手價', '入手價',
  '保證獲利', '穩賺', '出場', '停損', '停利', 'all in', 'All in',
] as const

export function containsForbiddenAiText(text: string): boolean {
  return FORBIDDEN_AI_TERMS.some((term) => text.includes(term))
}

/** AI 輸出總檢查：數字白名單（容差）＋禁用詞，兩者皆過才放行。 */
export function validateAiText(text: string, allowed: number[]): boolean {
  return !containsForbiddenAiText(text) && numbersWithinWhitelist(text, allowed)
}

export function deterministicSummary(signal: HoldingSignal): SignalAiResult {
  const dims = signal.dimensions
    .map((d) => `${d.key} ${d.score == null ? '資料不足' : d.score}`)
    .join('、')
  return {
    summary: `${signal.conclusion.summary}${signal.conclusion.basisText}。目前狀態「${SIGNAL_LABEL_ZH[signal.label]}」${signal.score != null ? `（分數 ${signal.score}）` : ''}，維度：${dims}。此為確定性訊號摘要，非投資建議。`,
    bullishPoints: signal.dimensions.filter((d) => (d.score ?? 0) >= 20).map((d) => `${d.key} 分數 ${d.score}`),
    bearishPoints: signal.dimensions.filter((d) => (d.score ?? 0) <= -20).map((d) => `${d.key} 分數 ${d.score}`),
    risks: [
      ...(signal.concentrationWarning ? [`單檔權重 ${signal.weightPct}% 偏高，集中風險需留意`] : []),
      ...(signal.valuationRangeNote ? [signal.valuationRangeNote] : []),
    ],
    watchPoints: [
      ...signal.conclusion.watchConditions.slice(0, 3),
      ...(signal.valuationRange ? [`估值參考區間（歷史低檔）${signal.valuationRange.low}–${signal.valuationRange.high}`] : []),
    ],
    source: 'deterministic',
    generatedAt: new Date().toISOString(),
    priceAtGeneration: signal.currentPrice,
  }
}

function parseAiJson(text: string): Omit<SignalAiResult, 'source' | 'generatedAt' | 'priceAtGeneration'> | null {
  try {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    const obj = JSON.parse(text.slice(start, end + 1))
    const arr = (v: unknown): string[] | null =>
      Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.slice(0, 5) : null
    const summary = typeof obj.summary === 'string' ? obj.summary.slice(0, 600) : null
    const bullishPoints = arr(obj.bullishPoints)
    const bearishPoints = arr(obj.bearishPoints)
    const risks = arr(obj.risks)
    const watchPoints = arr(obj.watchPoints)
    if (!summary || !bullishPoints || !bearishPoints || !risks || !watchPoints) return null
    return { summary, bullishPoints, bearishPoints, risks, watchPoints }
  } catch {
    return null
  }
}

export async function runSignalAi(signal: HoldingSignal): Promise<SignalAiResult> {
  const { history: _h, ...packet } = signal
  const allowed = collectPacketNumbers(signal)
  const config = loadConfig()
  const { llm } = createQuickLLM(config, { maxTokens: FALLBACK_SAFE_MAX_TOKENS })
  attachLlmUsageRecorder(llm, 'portfolio.signal-ai')
  const system = [
    '你是 Vestential 的持股訊號解讀員。先讀數據包的 conclusion 結論卡（貴/普通/便宜三態、趨勢三態、估值參考區間（歷史低檔）、觀察與失效條件），把確定性結論翻成一般投資人看得懂的白話，再補理由、風險與觀察點。',
    '只解讀使用者提供的確定性數據包，不得引入數據包外的新數字、新聞或價格推測；數字只能引用數據包既有數字。結論方向必須與 conclusion 一致，不得自行改判貴/普通/便宜或趨勢。',
    '用詞客觀，完全不要使用買賣建議詞彙（包括否定句），不要下任何操作指令；估值參考區間（歷史低檔）只是歷史統計位置。',
    '只輸出 JSON：{"summary":string,"bullishPoints":string[],"bearishPoints":string[],"risks":string[],"watchPoints":string[]}，繁體中文。',
  ].join('\n')
  const user = `數據包 JSON：\n${JSON.stringify(packet)}`
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await llm.generate(system, user)
      const parsed = parseAiJson(text)
      if (!parsed) continue
      const allText = [parsed.summary, ...parsed.bullishPoints, ...parsed.bearishPoints, ...parsed.risks, ...parsed.watchPoints].join(' ')
      if (!validateAiText(allText, allowed)) continue
      return {
        ...parsed, source: 'ai',
        generatedAt: new Date().toISOString(), priceAtGeneration: signal.currentPrice,
      }
    } catch {
      // 重試一次後降級
    }
  }
  return deterministicSummary(signal)
}

/**
 * #436 後續：一鍵全分析。
 * 額度設計：全分析是「一次合併 LLM 呼叫」解讀整個範圍（目前頁籤）的持股，
 * 因此計 1 次額度（與單檔解讀、全持股摘要同單位），不按檔數計——
 * 一般帳號每日 1 次也用得起；成本以持股上限與精簡數據包封頂，
 * 不會因持股多而線性放大。逐檔深入解讀仍是單檔按鈕、每檔 1 次。
 * 快取重看不扣額度；AI 失敗降級確定性摘要並由呼叫端返還；管理者無限但照常記錄用量。
 */
export const BATCH_MAX_HOLDINGS = 20
/** 一鍵全分析固定計 1 次額度（一次合併呼叫），與檔數無關。 */
export const BATCH_QUOTA_COST = 1

export interface BatchHoldingNote {
  market: string
  symbol: string
  score: number | null
  label: string
  note: string
}

export interface BatchSignalAiResult {
  summary: string
  bullishPoints: string[]
  bearishPoints: string[]
  risks: string[]
  watchPoints: string[]
  perHolding: BatchHoldingNote[]
  source: 'ai' | 'deterministic'
  generatedAt: string
  /** 本次實際納入分析的檔數（上限 BATCH_MAX_HOLDINGS，依權重取前段） */
  includedCount: number
  /** 範圍內持股總檔數（> includedCount 表示有截斷，UI 須明示） */
  totalCount: number
}

/** 依權重（同市場內占比）由高到低取前 BATCH_MAX_HOLDINGS 檔，權重缺值排最後。 */
export function selectBatchSignals(signals: HoldingSignal[]): HoldingSignal[] {
  return [...signals]
    .sort((a, b) => (b.weightPct ?? -1) - (a.weightPct ?? -1))
    .slice(0, BATCH_MAX_HOLDINGS)
}

function compactPacket(s: HoldingSignal) {
  return {
    market: s.market, symbol: s.symbol, symbolName: s.symbolName,
    assetCategory: s.assetCategory, score: s.score, label: s.label,
    coveragePct: s.coveragePct, weightPct: s.weightPct,
    unrealizedPnlPct: s.unrealizedPnlPct, concentrationWarning: s.concentrationWarning,
    dimensions: s.dimensions.map((d) => ({ key: d.key, score: d.score })),
    pe: s.metrics.pe, forwardPe: s.metrics.forwardPe, peg: s.metrics.peg,
    pb: s.metrics.pb, dividendYieldPct: s.metrics.dividendYieldPct,
    return6mPct: s.metrics.return6mPct, positionIn52wPct: s.metrics.positionIn52wPct,
    valuationRange: s.valuationRange
      ? { low: s.valuationRange.low, mid: s.valuationRange.mid, high: s.valuationRange.high }
      : null,
    // #441：確定性結論納入數據包（單檔 packet 以 spread 帶入，此處補批次 compact 版）
    conclusion: s.conclusion,
    etfCards: s.etfCards,
  }
}

export function deterministicBatchSummary(
  included: HoldingSignal[], totalCount: number,
): BatchSignalAiResult {
  const scored = included.filter((s) => s.score != null)
  const avg = scored.length
    ? Math.round(scored.reduce((a, s) => a + (s.score as number), 0) / scored.length)
    : null
  return {
    summary: `共 ${totalCount} 檔持股${included.length < totalCount ? `（本次納入權重前 ${included.length} 檔）` : ''}，` +
      (avg != null ? `可評分 ${scored.length} 檔平均分數 ${avg}。` : '多數標的資料不足，未給總分。') +
      '此為確定性訊號摘要，非投資建議。',
    bullishPoints: included.filter((s) => (s.score ?? 0) >= 20)
      .map((s) => `${s.symbol} 分數 ${s.score}（${SIGNAL_LABEL_ZH[s.label]}）`),
    bearishPoints: included.filter((s) => (s.score ?? 0) <= -20)
      .map((s) => `${s.symbol} 分數 ${s.score}（${SIGNAL_LABEL_ZH[s.label]}）`),
    risks: included.filter((s) => s.concentrationWarning)
      .map((s) => `${s.symbol} 權重 ${s.weightPct}% 偏高，集中風險需留意`),
    watchPoints: included.filter((s) => s.valuationRange)
      .slice(0, 5)
      .map((s) => `${s.symbol} 歷史估值參考區間中位 ${s.valuationRange!.mid}`),
    perHolding: included.map((s) => ({
      market: s.market, symbol: s.symbol, score: s.score, label: s.label,
      note: `${s.conclusion.summary}（覆蓋 ${s.coveragePct}%）`,
    })),
    source: 'deterministic',
    generatedAt: new Date().toISOString(),
    includedCount: included.length,
    totalCount,
  }
}

function parseBatchAiJson(
  text: string, included: HoldingSignal[],
): Omit<BatchSignalAiResult, 'source' | 'generatedAt' | 'includedCount' | 'totalCount'> | null {
  try {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    const obj = JSON.parse(text.slice(start, end + 1))
    const arr = (v: unknown): string[] | null =>
      Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.slice(0, 6) : null
    const summary = typeof obj.summary === 'string' ? obj.summary.slice(0, 800) : null
    const bullishPoints = arr(obj.bullishPoints)
    const bearishPoints = arr(obj.bearishPoints)
    const risks = arr(obj.risks)
    const watchPoints = arr(obj.watchPoints)
    if (!summary || !bullishPoints || !bearishPoints || !risks || !watchPoints) return null
    // perHolding 只接受數據包內標的，分數/標籤以確定性引擎為準，不採 AI 自報
    const notes = new Map<string, string>()
    if (Array.isArray(obj.perHolding)) {
      for (const item of obj.perHolding) {
        if (item && typeof item.symbol === 'string' && typeof item.note === 'string') {
          notes.set(item.symbol.trim().toUpperCase(), item.note.slice(0, 160))
        }
      }
    }
    const perHolding = included.map((s) => ({
      market: s.market, symbol: s.symbol, score: s.score, label: s.label,
      note: notes.get(s.symbol.trim().toUpperCase())
        ?? (s.score != null ? `${SIGNAL_LABEL_ZH[s.label]}（分數 ${s.score}）` : SIGNAL_LABEL_ZH[s.label]),
    }))
    return { summary, bullishPoints, bearishPoints, risks, watchPoints, perHolding }
  } catch {
    return null
  }
}

export async function runBatchSignalAi(signals: HoldingSignal[]): Promise<BatchSignalAiResult> {
  const included = selectBatchSignals(signals)
  const totalCount = signals.length
  const packet = included.map(compactPacket)
  const allowed = included.flatMap((s) => collectPacketNumbers(s))
  allowed.push(totalCount, included.length)
  const config = loadConfig()
  const { llm } = createQuickLLM(config, { maxTokens: FALLBACK_SAFE_MAX_TOKENS })
  attachLlmUsageRecorder(llm, 'portfolio.signal-ai-batch')
  const system = [
    '你是 Vestential 的持股訊號解讀員。逐檔先讀 conclusion 結論卡（貴/普通/便宜三態、趨勢三態、估值參考區間（歷史低檔）），把確定性結論翻成白話；只解讀數據包，不得引入數據包外的新數字、新聞或價格推測，結論方向須與 conclusion 一致。',
    '用詞客觀，完全不要使用買賣建議詞彙（包括否定句），不要下任何操作指令；估值參考區間（歷史低檔）只是歷史統計位置。',
    '先給整體組合狀態摘要，再逐檔一句話；指出偏多/偏空集中在哪幾檔、集中風險與觀察點。',
    '只輸出 JSON：{"summary":string,"bullishPoints":string[],"bearishPoints":string[],"risks":string[],"watchPoints":string[],"perHolding":[{"symbol":string,"note":string}]}，繁體中文。',
  ].join('\n')
  const user = `數據包 JSON（共 ${totalCount} 檔，納入 ${included.length} 檔）：\n${JSON.stringify(packet)}`
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await llm.generate(system, user)
      const parsed = parseBatchAiJson(text, included)
      if (!parsed) continue
      const allText = [
        parsed.summary, ...parsed.bullishPoints, ...parsed.bearishPoints,
        ...parsed.risks, ...parsed.watchPoints, ...parsed.perHolding.map((p) => p.note),
      ].join(' ')
      if (!validateAiText(allText, allowed)) continue
      return {
        ...parsed, source: 'ai', generatedAt: new Date().toISOString(),
        includedCount: included.length, totalCount,
      }
    } catch {
      // 重試一次後降級
    }
  }
  return deterministicBatchSummary(included, totalCount)
}
