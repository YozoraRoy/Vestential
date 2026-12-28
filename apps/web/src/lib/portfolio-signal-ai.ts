/**
 * #436 單檔 AI 解讀：只解讀確定性訊號數據包，數字白名單檢查防幻覺。
 * 失敗重試 1 次 → 降級確定性摘要（呼叫端返還額度）。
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

export function deterministicSummary(signal: HoldingSignal): SignalAiResult {
  const dims = signal.dimensions
    .map((d) => `${d.key} ${d.score == null ? '資料不足' : d.score}`)
    .join('、')
  return {
    summary: `${signal.symbol} 目前狀態「${SIGNAL_LABEL_ZH[signal.label]}」${signal.score != null ? `（分數 ${signal.score}）` : ''}，維度：${dims}。此為確定性訊號摘要，非投資建議。`,
    bullishPoints: signal.dimensions.filter((d) => (d.score ?? 0) >= 20).map((d) => `${d.key} 分數 ${d.score}`),
    bearishPoints: signal.dimensions.filter((d) => (d.score ?? 0) <= -20).map((d) => `${d.key} 分數 ${d.score}`),
    risks: [
      ...(signal.concentrationWarning ? [`單檔權重 ${signal.weightPct}% 偏高，集中風險需留意`] : []),
      ...(signal.valuationRangeNote ? [signal.valuationRangeNote] : []),
    ],
    watchPoints: [
      ...(signal.metrics.ma60 != null ? [`MA60 ${signal.metrics.ma60}`] : []),
      ...(signal.valuationRange ? [`歷史估值參考區間中位 ${signal.valuationRange.mid}`] : []),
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
    '你是 Vestential 的持股訊號解讀員。只解讀使用者提供的確定性數據包，不得引入數據包外的新數字、新聞或目標價。',
    '用詞客觀，不下買入/賣出/加碼/減碼/出場指令；歷史估值參考區間不是分析師目標價。',
    '只輸出 JSON：{"summary":string,"bullishPoints":string[],"bearishPoints":string[],"risks":string[],"watchPoints":string[]}，繁體中文。',
  ].join('\n')
  const user = `數據包 JSON：\n${JSON.stringify(packet)}`
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await llm.generate(system, user)
      const parsed = parseAiJson(text)
      if (!parsed) continue
      const allText = [parsed.summary, ...parsed.bullishPoints, ...parsed.bearishPoints, ...parsed.risks, ...parsed.watchPoints].join(' ')
      if (!numbersWithinWhitelist(allText, allowed)) continue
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
