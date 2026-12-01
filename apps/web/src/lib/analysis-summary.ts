/**
 * AI 分析公開摘要（Issue #232）：未登入預覽與個股頁 SEO 摘要共用。
 *
 * 成本護欄（比照競技場凍結決策）：摘要一律由「已儲存的完整分析紀錄」
 * （analysis_records 最新一筆 completed）組裝，預覽路徑不呼叫 LLM、
 * 不觸發新分析。內容含：總評（評級）、投資論點、12 位 AI 的結論列
 * （取自 analysis_jobs.agent_states 的各 agent 產出首段；缺失時以
 * 完整報告內的四位分析師報告與最終決策兜底）。
 */
import { AGENT_KEYS } from '@stock/core'
import {
  getAnalysisJobById,
  getAnalysisRecords,
  type AnalysisJobAgentState,
  type AnalysisRecord,
} from '@stock/database'

export interface AgentConclusion {
  key: string
  conclusion: string
}

export interface AnalysisSummary {
  ticker: string
  rating: string
  /** 1（賣出）–5（買入） */
  ratingLevel: number
  ratingLabel: string
  thesis: string
  updatedAt: string | null
  agents: AgentConclusion[]
  recordId: number | null
}

const RATING_META: Record<string, { level: number; label: string }> = {
  Buy: { level: 5, label: '買入' },
  Overweight: { level: 4, label: '增持' },
  Hold: { level: 3, label: '持有' },
  Underweight: { level: 2, label: '減持' },
  Sell: { level: 1, label: '賣出' },
}

export function ratingMeta(rating: string | null | undefined): { level: number; label: string } {
  return RATING_META[(rating ?? '').trim()] ?? { level: 3, label: '持有' }
}

/**
 * 從 agent 產出文字萃取一句結論：去掉 markdown 標題／粗體／清單符號與
 * 「Rating:」等欄位行，取第一段有實質內容的文字並截斷。
 */
export function firstConclusion(content: string | null | undefined, maxLen = 140): string {
  if (!content) return ''
  const lines = content
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/^#{1,6}\s*/, '')
        .replace(/\*\*/g, '')
        .replace(/^\s*[-*+]\s*/, '')
        .replace(/^\s*\d+[.)、]\s*/, '')
        // 「Investment Thesis: xxx」欄位行取其內容作為結論；「Rating:」欄位行整行丟棄
        .replace(/^(investment thesis|投資論點)\s*[:：]\s*/i, '')
        .trim(),
    )
    .filter((l) => l.length >= 8)
    .filter((l) => !/^(rating|評級)\s*[:：]/i.test(l))
  const first = lines[0] ?? ''
  return first.length > maxLen ? `${first.slice(0, maxLen)}…` : first
}

/** reports 欄位 → agent key 對照（agent_states 缺失時的兜底來源）。 */
const REPORT_FALLBACK: Record<string, string> = {
  'Market Analyst': 'market',
  'Sentiment Analyst': 'sentiment',
  'News Analyst': 'news',
  'Fundamentals Analyst': 'fundamentals',
}

interface StoredPayload {
  status?: string
  jobId?: number
  signal?: string
  decision?: string
  reports?: Record<string, string>
  enabledAgents?: string[]
}

function parsePayload(record: AnalysisRecord): StoredPayload | null {
  try {
    return JSON.parse(record.full_report_json) as StoredPayload
  } catch {
    return null
  }
}

/** 由一筆已儲存紀錄（＋可選的 job agent_states）組裝公開摘要；partial／壞資料回 null。 */
export function buildAnalysisSummary(
  record: AnalysisRecord,
  agentStates: Record<string, AnalysisJobAgentState> | null,
): AnalysisSummary | null {
  const payload = parsePayload(record)
  if (!payload || payload.status === 'partial') return null

  const rating = (record.recommendation || payload.signal || 'Hold').trim()
  const meta = ratingMeta(rating)

  let thesis = (record.summary ?? '').trim()
  if (thesis.startsWith('"')) {
    try {
      const parsed = JSON.parse(thesis)
      if (typeof parsed === 'string') thesis = parsed
    } catch {
      // 非 JSON 字串，原樣使用
    }
  }
  if (!thesis && typeof payload.decision === 'string') {
    thesis = firstConclusion(payload.decision, 300)
  }

  const enabled = new Set(payload.enabledAgents?.length ? payload.enabledAgents : [...AGENT_KEYS])
  const agents: AgentConclusion[] = []
  for (const key of AGENT_KEYS) {
    if (!enabled.has(key)) continue
    let content: string | undefined
    const st = agentStates?.[key]
    if (st && st.state === 'completed' && st.content) {
      content = st.content
    } else if (REPORT_FALLBACK[key] && payload.reports) {
      content = payload.reports[REPORT_FALLBACK[key]]
    } else if (key === 'Portfolio Manager' && typeof payload.decision === 'string') {
      content = payload.decision
    }
    const conclusion = firstConclusion(content)
    if (conclusion) agents.push({ key, conclusion })
  }

  return {
    ticker: record.ticker.toUpperCase(),
    rating,
    ratingLevel: meta.level,
    ratingLabel: meta.label,
    thesis,
    updatedAt: record.created_at ?? null,
    agents,
    recordId: record.id ?? null,
  }
}

/** 取某檔最新一筆 completed 分析的公開摘要（無則 null）。 */
export async function getPublicAnalysisSummary(tickerRaw: string): Promise<AnalysisSummary | null> {
  const ticker = (tickerRaw ?? '').trim().toUpperCase()
  if (!ticker) return null
  const records = await getAnalysisRecords(5, ticker).catch(() => [])
  for (const record of records) {
    if (record.ticker.toUpperCase() !== ticker) continue
    const payload = parsePayload(record)
    if (!payload || payload.status === 'partial') continue
    let agentStates: Record<string, AnalysisJobAgentState> | null = null
    if (typeof payload.jobId === 'number' && payload.jobId > 0) {
      const job = await getAnalysisJobById(payload.jobId).catch(() => null)
      if (job?.agent_states) {
        try {
          agentStates = JSON.parse(job.agent_states) as Record<string, AnalysisJobAgentState>
        } catch {
          agentStates = null
        }
      }
    }
    const summary = buildAnalysisSummary(record, agentStates)
    if (summary) return summary
  }
  return null
}
