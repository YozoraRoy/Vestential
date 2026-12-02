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
  /**
   * Issue #262：該次分析的 profile 資料是否受限（engine 寫入
   * profileQuality='limited'）。舊紀錄無此欄位 → false。
   */
  dataLimited: boolean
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

/** 已知欄位標頭（PM 決策與報告的結構化欄位）；內容可能在同行或後續行。 */
const FIELD_NAMES = [
  'rating',
  '評級',
  'executive summary',
  'investment thesis',
  '投資論點',
  'time horizon',
  'summary',
  'conclusion',
  '摘要',
  '結論',
]

/** 純欄位標頭行：如「Executive Summary:」「**Rating**:」——只有欄位名＋冒號、無內容。 */
function isFieldHeaderLine(line: string): boolean {
  const m = line.match(/^([A-Za-z\u4e00-\u9fff /&]{2,40})[:：]\s*$/)
  if (!m) return false
  return FIELD_NAMES.includes(m[1]!.trim().toLowerCase())
}

/**
 * 純標籤行（任意欄位名＋冒號、無內容）：如「Overall Sentiment Direction:」。
 * 報告內文的這類行只是欄位名，內容在下一行，不得當作結論。
 */
function isLabelOnlyLine(line: string): boolean {
  return /^[A-Za-z\u4e00-\u9fff /&]{2,40}[:：]\s*$/.test(line)
}

/** 結構欄位行（含內容也整行丟棄）：Rating／Time Horizon 不是結論也不是論點。 */
const STRUCT_FIELD_LINE_RE = /^(rating|time horizon|評級|投資期間)\s*[:：]/i

/** 報告開頭的後設資料行：Date: 2026-08-18、As of 2026-08-18、Ticker: …。 */
const META_LINE_RE = /^(date|ticker|symbol|日期|時間)\s*[:：]/i
const AS_OF_LINE_RE = /^as of\s+\d{4}/i

function isMetaLine(line: string): boolean {
  return META_LINE_RE.test(line) || AS_OF_LINE_RE.test(line)
}

/** 數據標籤行：「Current Price: $104.90」——是數據點不是結論。 */
const DATA_LABEL_LINE_RE =
  /^(current price|price|close|closing price|open|high|low|volume|market cap|pe ratio|p\/e|52[- ]week|目前股價|當前價格|現價|收盤價|成交量|股價)\s*[:：]/i

/** 無冒號的裸欄位名行（如單獨一行的「Executive Summary」）。 */
function isBareFieldName(line: string): boolean {
  return FIELD_NAMES.includes(line.trim().toLowerCase())
}

/** 英文標題裡的小寫詞只會是功能詞（and／of／the…），內容詞必大寫開頭。 */
const HEADING_FUNCTION_WORDS = new Set([
  'and', 'or', 'of', 'the', 'a', 'an', 'in', 'on', 'for', 'to', 'with', 'by', 'at', 'from', '&',
])

/**
 * 英文標題式章節名：「Revenue Growth & Profitability Trends」、
 * 「Trend Direction and Strength」——每個詞不是大寫開頭就是功能詞，
 * 且大寫內容詞 ≥2、無句末標點、無中文。真正的英文結論句必含小寫
 * 內容詞（如「Mixed (with a short-term bearish tilt)」的 bearish／tilt），
 * 不會被誤殺；中文行直接豁免。
 */
function isHeadingLine(line: string): boolean {
  if (/[\u4e00-\u9fff]/.test(line)) return false
  if (line.length > 70 || /[.!?。！？]$/.test(line)) return false
  const words = line.split(/\s+/).filter(Boolean)
  if (words.length < 3) return false
  let caps = 0
  for (const raw of words) {
    const w = raw.replace(/^[(\[{]+|[)\]},:]+$/g, '')
    if (/^[A-Z]/.test(w) || /^[\d.,%$]+$/.test(w)) {
      caps += 1
    } else if (!HEADING_FUNCTION_WORDS.has(w.toLowerCase())) {
      return false
    }
  }
  return caps >= 2
}

/** 標題行：如「Technical Analysis Report: 0050.TW」——含報告字樣、無句末標點、長度短。 */
function isTitleLine(line: string): boolean {
  return (
    line.length < 90 &&
    !/[。.!?！？]$/.test(line) &&
    /(report|analysis|報告|分析)/i.test(line)
  )
}

function cleanLines(content: string): string[] {
  return content
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/^#{1,6}\s*/, '')
        .replace(/\*\*/g, '')
        .replace(/^\s*[-*+]\s*/, '')
        .replace(/^\s*\d+[.)、]\s*/, '')
        .trim(),
    )
}

/**
 * 萃取指定欄位區段的內容：找到「欄位名:」行後，取同行餘文＋後續行，
 * 直到下一個欄位標頭行為止。找不到或內容為空 → 空字串。
 */
export function extractSection(content: string | null | undefined, fieldNames: string[]): string {
  if (!content) return ''
  const lines = cleanLines(content)
  const wanted = fieldNames.map((f) => f.toLowerCase())
  let start = -1
  let firstChunk = ''
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^([A-Za-z\u4e00-\u9fff /&]{2,40})[:：]\s*(.*)$/)
    if (m && wanted.includes(m[1]!.trim().toLowerCase())) {
      start = i
      firstChunk = m[2]!.trim()
      break
    }
  }
  if (start < 0) return ''
  const parts: string[] = firstChunk ? [firstChunk] : []
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]!
    if (!l) continue
    if (isFieldHeaderLine(l)) break
    const m = l.match(/^([A-Za-z\u4e00-\u9fff /&]{2,40})[:：]/)
    if (m && FIELD_NAMES.includes(m[1]!.trim().toLowerCase())) break
    parts.push(l)
  }
  return parts.join(' ').trim()
}

/**
 * 從 agent 產出文字萃取一句結論：去掉 markdown、純欄位標頭行與報告標題行，
 * 取第一段有實質內容的文字並截斷。
 */
export function firstConclusion(content: string | null | undefined, maxLen = 140): string {
  if (!content) return ''
  // 先過濾結構／標籤／後設行（必須在剝欄位前綴之前，否則「Time Horizon:
  // Medium-term」會被剝成「Medium-term」漏進來），再剝除內容型欄位前綴。
  const lines = cleanLines(content)
    .filter((l) => l.length >= 8)
    .filter((l) => !STRUCT_FIELD_LINE_RE.test(l))
    .filter((l) => !isLabelOnlyLine(l))
    .filter((l) => !isMetaLine(l))
    .filter((l) => !DATA_LABEL_LINE_RE.test(l))
    .filter((l) => !isBareFieldName(l))
    .filter((l) => !isHeadingLine(l))
    .map((l) =>
      l
        .replace(
          /^(investment thesis|executive summary|summary|conclusion|投資論點|摘要|結論)\s*[:：]\s*/i,
          '',
        )
        .trim(),
    )
    .filter((l) => l.length >= 8)
  // 標題行（如報告首行）跳過，但若全部都是標題行則保留第一行兜底
  const substantive = lines.filter((l) => !isTitleLine(l))
  const first = (substantive.length > 0 ? substantive[0] : lines[0]) ?? ''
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
  /** Issue #262：engine 寫入的 profile 資料品質（'full' | 'limited'）。 */
  profileQuality?: string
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

  let rawSummary = (record.summary ?? '').trim()
  if (rawSummary.startsWith('"')) {
    try {
      const parsed = JSON.parse(rawSummary)
      if (typeof parsed === 'string') rawSummary = parsed
    } catch {
      // 非 JSON 字串，原樣使用
    }
  }
  // record.summary 實務上常是 PM 決策原文（含 Rating／Executive Summary／
  // Investment Thesis 欄位標頭），需萃取欄位內容，不能整段當論點顯示。
  let thesis =
    extractSection(rawSummary, ['Investment Thesis', '投資論點']) ||
    extractSection(rawSummary, ['Executive Summary', '摘要']) ||
    ''
  if (!thesis) {
    // 純文字論點（無欄位結構）才走通用萃取；整段都是標頭時回空字串
    const plain = firstConclusion(rawSummary, 300)
    const headerOnly = cleanLines(rawSummary).every(
      (l) => !l || isFieldHeaderLine(l) || isTitleLine(l) || STRUCT_FIELD_LINE_RE.test(l),
    )
    thesis = headerOnly ? '' : plain
  }
  if (!thesis && typeof payload.decision === 'string') {
    thesis =
      extractSection(payload.decision, ['Investment Thesis', '投資論點']) ||
      extractSection(payload.decision, ['Executive Summary', '摘要']) ||
      firstConclusion(payload.decision, 300)
  }
  thesis = thesis.length > 300 ? `${thesis.slice(0, 300)}…` : thesis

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
    dataLimited: payload.profileQuality === 'limited',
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
