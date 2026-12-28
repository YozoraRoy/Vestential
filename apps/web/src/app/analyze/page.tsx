'use client'

import { useState, useRef, useCallback, useEffect, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { BarChart3, Brain, Search as SearchIcon, Clock, History, FileText, ChevronRight, Target, RefreshCw, Trash2, Zap, AlertTriangle, Lock } from 'lucide-react'
import { AGENT_KEYS, type AnalysisLanguage } from '@stock/core'
import { SearchBar } from '@/components/search-bar'
import { AnalysisCard } from '@/components/analysis-card'
import { ProgressPanel } from '@/components/progress-panel'
import { AnalysisOptions } from '@/components/analysis-options'
import { AgentReportSection, REPORT_FIELD_TO_AGENT } from '@/components/agent-report-section'
import { WorkspaceBackLink } from '@/components/workspace-back-link'
import { useI18n } from '@/i18n/LanguageProvider'
import { localizePath } from '@/i18n/paths'
import type { Dict } from '@/i18n/dictionaries'
import { isTaiwanSymbol, normalizeTaiwanSymbol } from '@/lib/taiwan-symbol'
import { findLatestRecentRecordForSymbol } from '@/lib/analyze-history'

function formatLLMError(raw: string, dict: Dict): string {
  const ui = dict.analyzePage
  if (/rate.?limit|429|tokens per minute|TPM|exhausted/i.test(raw)) {
    return ui.llmRateLimited
  }
  return raw
}

interface AnalysisRecord {
  id: number
  ticker: string
  recommendation: string
  summary: string
  full_report_json: string
  model_usage?: string
  fallback_count?: number
  user_id?: number | null
  is_mine?: boolean
  can_delete?: boolean
  created_at: string
}

function AnalyzeContent() {
  const searchParams = useSearchParams()
  const symbolParam = searchParams.get('symbol') || searchParams.get('ticker') || searchParams.get('stock_id') || ''
  const { locale: language, setLocale: setLanguage, dict } = useI18n()
  const ui = dict.analyzePage

  const [authChecking, setAuthChecking] = useState(true)
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [analysis, setAnalysis] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [progress, setProgress] = useState<{ step: string; detail: string }[]>([])
  const [historyRecords, setHistoryRecords] = useState<AnalysisRecord[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [selectedRecordId, setSelectedRecordId] = useState<number | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [activeTab, setActiveTab] = useState<'analyze' | 'history'>('analyze')
  const [historyFilter, setHistoryFilter] = useState<'all' | 'mine'>('all')
  const [historyLoadedForSymbol, setHistoryLoadedForSymbol] = useState<string | null>(null)
  const [recentCachedRecord, setRecentCachedRecord] = useState<AnalysisRecord | null>(null)
  const [enabledAgents, setEnabledAgents] = useState<string[]>([...AGENT_KEYS])
  const [retryCountdown, setRetryCountdown] = useState<number | null>(null)
  const [assetType, setAssetType] = useState<string | null>(null)
  const [liveReports, setLiveReports] = useState<Record<string, { agent: string; content: string }>>({})
  const [jobId, setJobId] = useState<number | null>(null)
  const [partialError, setPartialError] = useState<{ agent: string; error: string } | null>(null)
  // Issue #232：未登入預覽摘要（總評／論點／12 AI 結論列），全文需登入解鎖。
  const [guestSummary, setGuestSummary] = useState<{
    ticker: string
    rating: string
    ratingLevel: number
    ratingLabel: string
    thesis: string
    updatedAt: string | null
    agents: { key: string; conclusion: string }[]
  } | null>(null)
  const guestSummaryLoadedRef = useRef<string | null>(null)

  const timerRef = useRef<NodeJS.Timeout | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const retryTimerRef = useRef<NodeJS.Timeout | null>(null)
  const autoAnalyzedSymbolRef = useRef<string | null>(null)

  // C 軟閘門：未登入停留本頁（歷史清單＋全文對匿名開放），跑分析動作才導登入。
  // 僅記錄登入／管理員狀態，不做硬 redirect。
  useEffect(() => {
    let cancelled = false
    fetch('/api/auth/me')
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (cancelled) return
        setIsLoggedIn(!!data?.success && !!data?.user)
        setIsAdmin(!!data?.user?.isAdmin)
        setAuthChecking(false)
      })
      .catch(() => {
        if (cancelled) return
        setIsLoggedIn(false)
        setIsAdmin(false)
        setAuthChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const getRecordTokens = (record: AnalysisRecord): number | null => {
    if (record.model_usage) {
      try {
        const agents = JSON.parse(record.model_usage) as { totalTokens?: number }[]
        if (Array.isArray(agents)) {
          const total = agents.reduce((sum, a) => sum + (a.totalTokens ?? 0), 0)
          if (total > 0) return total
        }
      } catch {}
    }
    try {
      const report = JSON.parse(record.full_report_json) as {
        tokenUsage?: { total?: { totalTokens?: number } }
      }
      const total = report?.tokenUsage?.total?.totalTokens
      if (typeof total === 'number' && total > 0) return total
    } catch {}
    return null
  }

  /** 判斷歷史分析紀錄是否為部分完成（full_report_json 內含 status: 'partial'）。 */
  const isPartialRecord = (record: AnalysisRecord): boolean => {
    try {
      const report = JSON.parse(record.full_report_json) as { status?: string }
      return report?.status === 'partial'
    } catch { return false }
  }

  // 讀取歷史分析紀錄 (支援傳入 symbol)
  const fetchHistory = useCallback(async (targetSymbol?: string) => {
    setHistoryLoading(true)
    const querySymbol = targetSymbol !== undefined ? targetSymbol : symbolParam
    try {
      const url = querySymbol
        ? `/api/analysis-records?limit=20&symbol=${encodeURIComponent(querySymbol)}`
        : '/api/analysis-records?limit=20'

      const res = await fetch(url)
      const data = await res.json()
      if (data.success && Array.isArray(data.records)) {
        setHistoryRecords(data.records)

        if (querySymbol) {
          const recent = findLatestRecentRecordForSymbol<AnalysisRecord>(data.records, querySymbol)
          setRecentCachedRecord(recent)
          // Issue #232：全文自動載入改由登入狀態確認後的 effect 處理
          // （登入→全文；未登入→只載入公開摘要），不在此處直接 setAnalysis。
        } else {
          setRecentCachedRecord(null)
        }
      }
    } catch (e) {
      console.error('Failed to load analysis history:', e)
    } finally {
      setHistoryLoading(false)
      setHistoryLoadedForSymbol(querySymbol || '')
    }
  }, [symbolParam])

  // C：歷史紀錄脫鉤 auth，未登入也可讀取（GET /api/analysis-records 已公開，API 不動）。
  useEffect(() => {
    fetchHistory(symbolParam)
  }, [fetchHistory, symbolParam])

  // Issue #232：未登入摘要（只讀伺服器端已儲存分析組裝，不觸發 LLM）。
  const fetchGuestSummary = useCallback(async (targetSymbol: string) => {
    const clean = (targetSymbol || '').trim().toUpperCase()
    if (!clean) return
    try {
      const res = await fetch(`/api/analyze/summary?symbol=${encodeURIComponent(clean)}`)
      const data = await res.json()
      if (data.success && data.summary) {
        setGuestSummary(data.summary)
      } else {
        setGuestSummary(null)
      }
    } catch {
      setGuestSummary(null)
    }
  }, [])

  // 登入狀態與歷史紀錄都就緒後：登入→自動載入全文；未登入→載入公開摘要。
  useEffect(() => {
    if (authChecking || !symbolParam || !recentCachedRecord) return
    if (historyLoadedForSymbol !== symbolParam) return
    const key = `${symbolParam}:${recentCachedRecord.id}:${isLoggedIn ? 'full' : 'summary'}`
    if (guestSummaryLoadedRef.current === key) return
    guestSummaryLoadedRef.current = key
    if (isLoggedIn) {
      try {
        const parsed = JSON.parse(recentCachedRecord.full_report_json)
        setAnalysis(parsed)
        setSelectedRecordId(recentCachedRecord.id)
      } catch (_) {}
    } else {
      void fetchGuestSummary(symbolParam)
    }
  }, [authChecking, symbolParam, recentCachedRecord, historyLoadedForSymbol, isLoggedIn, fetchGuestSummary])

  // 舊深連結防禦：?symbol=AAPL 等非台股格式顯示同款台股格式錯誤，不自動分析。
  useEffect(() => {
    if (symbolParam && !isTaiwanSymbol(symbolParam)) {
      setError(dict.analyzePage.invalidTaiwanSymbol)
    } else {
      setError(prev => (prev === dict.analyzePage.invalidTaiwanSymbol ? null : prev))
    }
  }, [symbolParam, dict])

  // LLM 重試倒數計時器
  useEffect(() => {
    if (retryCountdown === null || retryCountdown <= 0) return
    retryTimerRef.current = setInterval(() => {
      setRetryCountdown(prev => {
        if (prev === null || prev <= 1) return null
        return prev - 1
      })
    }, 1000)
    return () => { if (retryTimerRef.current) clearInterval(retryTimerRef.current) }
  }, [retryCountdown !== null])

  // 共用 SSE 消費者：解析 progress/agent_complete/partial_result/result/error 事件
  const consumeAnalysisStream = useCallback(async (
    res: Response,
    onStateChange: (s: Partial<{
      progress: { step: string; detail: string }
      agentComplete: { agent: string; reportField: string; content: string; jobId: number }
      partialResult: { jobId: number; failedAgent: string; error: string; reports: Record<string, string> }
      result: any
      error: string
    }>) => void,
  ) => {
    if (!res.body) throw new Error('No response body')

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() || ''

      for (const block of blocks) {
        const lines = block.split('\n')
        let eventType = 'message'
        let data = ''

        for (const line of lines) {
          if (line.startsWith('event: ')) eventType = line.slice(7)
          else if (line.startsWith('data: ')) data = line.slice(6)
        }

        if (!data) continue
        const parsed = JSON.parse(data)

        switch (eventType) {
          case 'progress':
            onStateChange({ progress: parsed })
            break
          case 'agent_complete':
            onStateChange({ agentComplete: parsed })
            break
          case 'partial_result':
            onStateChange({ partialResult: parsed })
            break
          case 'result':
            onStateChange({ result: parsed })
            break
          case 'error':
            onStateChange({ error: parsed.message })
            break
        }
      }
    }
  }, [])

  const handleAnalyze = useCallback(async (symbol: string) => {
    if (enabledAgents.length === 0) {
      setError(ui.minAgentError)
      return
    }
    // 台股格式 gate（後端亦有同款防禦）：不符即時顯示三語錯誤，不發 API、不扣 quota。
    const normalizedSymbol = normalizeTaiwanSymbol(symbol)
    if (!isTaiwanSymbol(normalizedSymbol)) {
      setError(ui.invalidTaiwanSymbol)
      return
    }
    symbol = normalizedSymbol
    // C：跑分析動作才要求登入（未登入導向登入頁，保留 symbol 供登入後回跳）。
    if (!isLoggedIn) {
      const redirectUrl = `/login?redirect=${encodeURIComponent(`/analyze?symbol=${encodeURIComponent(symbol)}`)}`
      window.location.href = redirectUrl
      return
    }
    setLoading(true)
    setAnalysis(null)
    setError(null)
    setProgress([])
    setElapsed(0)
    setSelectedRecordId(null)
    setLiveReports({})
    setPartialError(null)
    setJobId(null)
    timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000)

    const controller = new AbortController()
    abortRef.current = controller
    // B2 best-effort：中斷時後端以 req.signal 斷線偵測退還配額；此處刷新額度顯示。
    controller.signal.addEventListener('abort', () => {
      window.dispatchEvent(new Event('quota-updated'))
    }, { once: true })

    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        body: JSON.stringify({
          symbol,
          date: new Date().toISOString().split('T')[0],
          language,
          agents: enabledAgents,
        }),
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
      })

      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: res.statusText }))
        if (res.status === 401) {
          const redirectUrl = `/login?redirect=${encodeURIComponent(`/analyze?symbol=${encodeURIComponent(symbol)}`)}`
          window.location.href = redirectUrl
          return
        }
        if (res.status === 429) {
          setError(body.error || ui.rateLimitError.replace('{used}', String(body.quota?.used ?? 1)).replace('{max}', String(body.quota?.max ?? 1)))
          return
        }
        // 後端台股門禁（格式／權證）：以後端 code 對應三語文案顯示。
        if (body.code === 'ONLY_STOCK_ETF') {
          setError(ui.onlyStockEtf)
          return
        }
        if (body.code === 'INVALID_TAIWAN_SYMBOL') {
          setError(ui.invalidTaiwanSymbol)
          return
        }
        throw new Error(body.error || `HTTP ${res.status}`)
      }

      await consumeAnalysisStream(res, ({ progress, agentComplete, partialResult, result, error }) => {
        if (progress !== undefined) {
          setProgress(prev => [...prev, progress])
          if (progress.step === 'LLM' && typeof progress.detail === 'string') {
            const m = progress.detail.match(/retrying in (\d+)s/)
            if (m) setRetryCountdown(parseInt(m[1], 10))
          }
          if (progress.step === 'Instrument Classifier' && typeof progress.detail === 'string') {
            const cm = progress.detail.match(/\bas (stock|etf|index)\b/i)
            if (cm) setAssetType(cm[1].toLowerCase())
          }
        }
        if (agentComplete !== undefined) {
          // 即時渲染該 agent 報告
          const agentName = REPORT_FIELD_TO_AGENT[agentComplete.reportField] ?? agentComplete.agent
          setLiveReports(prev => ({ ...prev, [agentName]: { agent: agentName, content: agentComplete.content } }))
          if (agentComplete.jobId) setJobId(agentComplete.jobId)
        }
        if (partialResult !== undefined) {
          setPartialError({ agent: partialResult.failedAgent, error: partialResult.error })
          if (partialResult.jobId) setJobId(partialResult.jobId)
          if (partialResult.reports) {
            // fallback：若 agent_complete 已推送就不重複，未收到時從 reports 補齊
            setLiveReports(prev => {
              const next = { ...prev }
              const mapping: Record<string, string> = {
                market: 'Market Analyst',
                sentiment: 'Sentiment Analyst',
                news: 'News Analyst',
                fundamentals: 'Fundamentals Analyst',
              }
              for (const [field, content] of Object.entries(partialResult.reports)) {
                const agentName = mapping[field]
                if (agentName && !next[agentName]) next[agentName] = { agent: agentName, content }
              }
              return next
            })
          }
        }
        if (result !== undefined) {
          setAnalysis(result)
          setRetryCountdown(null)
          setPartialError(null)
          if (result.assetType) setAssetType(String(result.assetType).toLowerCase())
          fetchHistory()
          window.dispatchEvent(new Event('quota-updated'))
        }
        if (error !== undefined) {
          setError(formatLLMError(error, dict))
          setRetryCountdown(null)
        }
      })
    } catch (e: any) {
      if (e.name !== 'AbortError') {
        setError(e.message)
      }
    } finally {
      setLoading(false)
      setRetryCountdown(null)
      if (timerRef.current) clearInterval(timerRef.current)
      if (retryTimerRef.current) clearInterval(retryTimerRef.current)
      abortRef.current = null
    }
  }, [fetchHistory, language, enabledAgents, ui, dict, consumeAnalysisStream, isLoggedIn])

  // Issue #198：帶 ?symbol=... 進入且已登入時，若 7 天內無未軟刪除的分析紀錄則自動開始分析
  useEffect(() => {
    if (authChecking || !isLoggedIn || loading) return
    if (!symbolParam || !isTaiwanSymbol(symbolParam)) return
    if (historyLoadedForSymbol !== symbolParam) return
    if (autoAnalyzedSymbolRef.current === symbolParam) return

    autoAnalyzedSymbolRef.current = symbolParam
    const recent = findLatestRecentRecordForSymbol(historyRecords, symbolParam)
    if (!recent) {
      setActiveTab('analyze')
      handleAnalyze(symbolParam)
    }
  }, [authChecking, isLoggedIn, loading, symbolParam, historyLoadedForSymbol, historyRecords, handleAnalyze])

  // 斷點續跑：呼叫 /api/analyze/resume，SSE 推送與首次分析相同
  const handleResume = useCallback(async (id: number) => {
    setLoading(true)
    setError(null)
    setProgress([])
    setElapsed(0)
    setPartialError(null)
    setJobId(id)
    timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000)

    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch('/api/analyze/resume', {
        method: 'POST',
        body: JSON.stringify({ jobId: id }),
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
      })

      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: res.statusText }))
        if (res.status === 401) {
          const redirectUrl = `/login?redirect=${encodeURIComponent('/analyze')}`
          window.location.href = redirectUrl
          return
        }
        throw new Error(body.error || `HTTP ${res.status}`)
      }

      await consumeAnalysisStream(res, ({ progress, agentComplete, partialResult, result, error }) => {
        if (progress !== undefined) {
          setProgress(prev => [...prev, progress])
        }
        if (agentComplete !== undefined) {
          const agentName = REPORT_FIELD_TO_AGENT[agentComplete.reportField] ?? agentComplete.agent
          setLiveReports(prev => ({ ...prev, [agentName]: { agent: agentName, content: agentComplete.content } }))
          if (agentComplete.jobId) setJobId(agentComplete.jobId)
        }
        if (partialResult !== undefined) {
          setPartialError({ agent: partialResult.failedAgent, error: partialResult.error })
        }
        if (result !== undefined) {
          setAnalysis(result)
          setRetryCountdown(null)
          setPartialError(null)
          if (result.assetType) setAssetType(String(result.assetType).toLowerCase())
          fetchHistory()
          window.dispatchEvent(new Event('quota-updated'))
        }
        if (error !== undefined) {
          setError(formatLLMError(error, dict))
          setRetryCountdown(null)
        }
      })
    } catch (e: any) {
      if (e.name !== 'AbortError') {
        setError(e.message)
      }
    } finally {
      setLoading(false)
      setRetryCountdown(null)
      if (timerRef.current) clearInterval(timerRef.current)
      if (retryTimerRef.current) clearInterval(retryTimerRef.current)
      abortRef.current = null
    }
  }, [fetchHistory, dict, consumeAnalysisStream])

  const handleToggleAgent = useCallback((key: string) => {
    setEnabledAgents(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key],
    )
  }, [])

  const handleToggleAll = useCallback((enabled: boolean) => {
    setEnabledAgents(enabled ? [...AGENT_KEYS] : [])
  }, [])

  // 點擊歷史紀錄載入該報告並切回分析檢視頁籤
  const handleSelectHistoryRecord = (record: AnalysisRecord) => {
    // Issue #232：未登入點歷史紀錄只看公開摘要，全文登入後解鎖。
    if (!isLoggedIn) {
      guestSummaryLoadedRef.current = `${record.ticker}:${record.id}:summary`
      void fetchGuestSummary(record.ticker)
      setActiveTab('analyze')
      window.scrollTo({ top: 180, behavior: 'smooth' })
      return
    }
    try {
      const parsedReport = JSON.parse(record.full_report_json)
      setAnalysis({ ...parsedReport, ticker: parsedReport.ticker || record.ticker })
      setAssetType(parsedReport.assetType ? String(parsedReport.assetType).toLowerCase() : null)
      setSelectedRecordId(record.id)
      setActiveTab('analyze')
      window.scrollTo({ top: 180, behavior: 'smooth' })
    } catch (e) {
      console.error('Failed to parse historical report JSON:', e)
    }
  }

  // 軟刪除歷史分析紀錄（本人建立或管理者皆可刪除）
  const handleDeleteRecord = async (record: AnalysisRecord) => {
    if (!window.confirm(`確定要刪除 ${record.ticker} 的分析紀錄 (Record #${record.id}) 嗎？（刪除後將不再顯示於清單中）`)) {
      return
    }
    try {
      const res = await fetch(`/api/analysis-records/${record.id}`, { method: 'DELETE' })
      if (res.status === 401) {
        const redirectUrl = `/login?redirect=${encodeURIComponent('/analyze')}`
        window.location.href = redirectUrl
        return
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        setError(body.error || ui.deleteFailed.replace('{status}', String(res.status)))
        return
      }
      if (selectedRecordId === record.id) {
        setAnalysis(null)
        setSelectedRecordId(null)
        setRecentCachedRecord(null)
      }
      fetchHistory()
    } catch (e: any) {
      setError(e.message)
    }
  }

  const minutes = Math.floor(elapsed / 60)
  const seconds = elapsed % 60

  const getRecommendationBadge = (rec: string) => {
    const r = (rec || '').toUpperCase()
    if (r.includes('BUY') || r.includes('OVERWEIGHT')) {
      return 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
    } else if (r.includes('SELL') || r.includes('UNDERWEIGHT')) {
      return 'bg-rose-500/20 text-rose-400 border-rose-500/30'
    }
    return 'bg-amber-500/20 text-amber-400 border-amber-500/30'
  }

  if (authChecking) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-8">
        <WorkspaceBackLink className="mb-4" />
        <div className="py-16 text-center">
          <div className="inline-flex flex-col items-center justify-center p-8 rounded-2xl bg-[var(--bg-card)] border border-white/5 shadow-xl">
            <RefreshCw className="w-8 h-8 text-[var(--accent)] animate-spin mb-4" />
            <p className="text-base font-medium text-[var(--text-primary)] mb-1">
              {dict.common?.loading || '載入中...'}
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              驗證會員登入狀態中...
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">

      <WorkspaceBackLink className="mb-4" />

      {!isLoggedIn && (
        <div className="mb-6 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
              <Lock className="w-4 h-4" />
            </span>
            <div>
              <div className="text-sm font-bold text-amber-200">
                {language === 'en'
                  ? 'Member Sign-In Required for Live 12-AI Analysis'
                  : language === 'ja'
                    ? '12 AI リアルタイム分析の起動にはログインが必要です'
                    : '🔒 啟動 12 AI 即時個股分析需先登入會員'}
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                {language === 'en'
                  ? 'Sign in to run new multi-agent analyses (daily free quota included). Below you can preview the latest published analysis summary for free.'
                  : language === 'ja'
                    ? 'ログインすると毎日の無料枠で新規 AI 分析を実行できます。下では最新の公開分析サマリーを無料でプレビューできます。'
                    : '登入即可享有每日免費 AI 分析額度並立即啟動分析；下方可免費預覽最新一筆公開分析摘要，完整報告登入後解鎖。'}
              </p>
            </div>
          </div>
          <a
            href={localizePath(
              language,
              `/login?redirect=${encodeURIComponent(
                symbolParam ? `/analyze?symbol=${encodeURIComponent(symbolParam)}` : '/analyze',
              )}`,
            )}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] hover:opacity-90 text-white text-xs sm:text-sm font-semibold px-4 py-2.5 transition"
          >
            <Lock className="w-3.5 h-3.5" />
            {language === 'en'
              ? 'Sign In to Analyze'
              : language === 'ja'
                ? 'ログインして分析する'
                : '立即登入解鎖分析'}
          </a>
        </div>
      )}

      <div className="grid grid-cols-3 gap-4 mb-8">
        <div className="bg-[var(--bg-card)] rounded-xl p-4 border border-white/5">
          <BarChart3 className="w-5 h-5 text-[var(--accent)] mb-2" />
          <div className="text-sm text-[var(--text-secondary)]">{ui.statMarkets}</div>
          <div className="text-lg font-semibold">{ui.statMarketsValue}</div>
        </div>
        <div className="bg-[var(--bg-card)] rounded-xl p-4 border border-white/5">
          <Brain className="w-5 h-5 text-[var(--accent-green)] mb-2" />
          <div className="text-sm text-[var(--text-secondary)]">{ui.statAiLabel}</div>
          <div className="text-lg font-semibold">{ui.statAiValue.replace('{n}', String(enabledAgents.length))}</div>
        </div>
        <div className="bg-[var(--bg-card)] rounded-xl p-4 border border-white/5">
          <Clock className="w-5 h-5 text-[var(--accent)] mb-2" />
          <div className="text-sm text-[var(--text-secondary)]">{ui.statEstTime}</div>
          <div className="text-lg font-semibold">{ui.statEstTimeValue}</div>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('analyze')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition ${
            activeTab === 'analyze'
              ? 'bg-[var(--accent)] text-white shadow'
              : 'bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-white border border-white/10'
          }`}
        >
          <Brain className="w-4 h-4" />
          <span>{language === 'en' ? 'Analyze & Settings' : language === 'ja' ? '分析と設定' : '啟動分析與設定'}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition ${
            activeTab === 'history'
              ? 'bg-[var(--accent)] text-white shadow'
              : 'bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-white border border-white/10'
          }`}
        >
          <History className="w-4 h-4" />
          <span>
            {language === 'en'
              ? `History (${historyRecords.length})`
              : language === 'ja'
                ? `分析履歴 (${historyRecords.length})`
                : `歷史分析紀錄 (${historyRecords.length})`}
          </span>
        </button>
      </div>

      {activeTab === 'analyze' && (
        <>
          <SearchBar onSearch={handleAnalyze} loading={loading} initialSymbol={symbolParam} />

          <p className="mt-3 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {language === 'en'
              ? 'Free quota: guests can preview the latest analysis summary for free (no quota used, served from cache). Signed-in users get 1 free full analysis per day (admins: unlimited). Summaries come from the most recent completed analysis and are not generated on demand.'
              : language === 'ja'
                ? '無料枠について：ゲストは最新の分析サマリーを無料でプレビューできます（枠の消費なし・キャッシュ表示）。ログインすると毎日1回まで全文分析が無料です（管理者は無制限）。サマリーは直近の完了済み分析から作成され、その場では生成されません。'
                : '免費額度規則：未登入可免費預覽最新分析摘要（不耗額度、由快取提供）；登入後每日免費 1 次完整分析（管理者無限）。摘要取自最近一次已完成的分析，不即時生成。'}
          </p>

          {symbolParam && recentCachedRecord && !loading && (
            <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-300">
              <span>
                {!isLoggedIn
                  ? language === 'en'
                    ? `Showing the latest public analysis summary for ${recentCachedRecord.ticker} (${recentCachedRecord.created_at}). Sign in to unlock the full report.`
                    : language === 'ja'
                      ? `${recentCachedRecord.ticker} の最新公開サマリーを表示しています（${recentCachedRecord.created_at}）。全文はログインで解放されます。`
                      : `已載入 ${recentCachedRecord.ticker} 最新分析摘要（${recentCachedRecord.created_at}）；登入後可解鎖完整報告。`
                  : language === 'en'
                    ? `Loaded recent analysis for ${recentCachedRecord.ticker} (within 7 days).`
                    : language === 'ja'
                      ? `${recentCachedRecord.ticker} の7日以内の最新分析を表示しています。`
                      : `已自動載入 ${recentCachedRecord.ticker} 7 天內的最新分析報告（${recentCachedRecord.created_at}）；若需最新盤勢可點擊上方「開始分析」重跑。`}
              </span>
            </div>
          )}

          {assetType && (
            <div className="mt-3">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
                  assetType === 'etf'
                    ? 'bg-[var(--accent)]/15 text-[var(--accent)] border-[var(--accent)]/30'
                    : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                }`}
              >
                <Brain className="w-3.5 h-3.5" />
                {assetType === 'etf' ? ui.agentClassifiedEtf : assetType === 'index' ? ui.agentClassifiedIndex : ui.agentClassifiedStock}
              </span>
            </div>
          )}

          <AnalysisOptions
            language={language}
            onLanguageChange={setLanguage}
            enabledAgents={enabledAgents}
            onToggleAgent={handleToggleAgent}
            onToggleAll={handleToggleAll}
            disabled={loading}
          />

      <div className="mt-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
        {(loading || partialError) && (
          <div className="lg:col-span-1">
            <ProgressPanel
              progress={progress}
              enabledAgents={enabledAgents}
              failedAgentError={partialError?.error ?? null}
            />
            {Object.values(liveReports).length > 0 && (
              <div className="mt-4 space-y-4">
                {Object.values(liveReports).map(({ agent, content }) => (
                  <AgentReportSection key={agent} agent={agent} content={content} />
                ))}
              </div>
            )}
          </div>
        )}

        <div className={(loading || partialError) ? 'lg:col-span-2' : 'lg:col-span-3'}>
          {loading && (
            <div className="bg-[var(--bg-card)] rounded-xl p-4 border border-white/5 mb-6">
              {retryCountdown !== null ? (
                <>
                  <div className="flex items-center gap-2 mb-1">
                    <div className="w-2 h-2 bg-amber-400 rounded-full animate-pulse" />
                    <span className="text-sm font-medium text-amber-400">
                      {ui.runningRetry.replace('{n}', String(retryCountdown))}
                    </span>
                  </div>
                  <div className="w-full bg-white/5 rounded-full h-1.5 mt-2">
                    <div
                      className="bg-amber-400 h-1.5 rounded-full transition-all duration-1000"
                      style={{ width: `${(retryCountdown / (retryCountdown + 1)) * 100}%` }}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 mb-1">
                    <div className="w-2 h-2 bg-[var(--accent)] rounded-full animate-pulse" />
                    <span className="text-sm font-medium">
                      {ui.runningTitle.replace('{m}', String(minutes)).replace('{s}', String(seconds).padStart(2, '0'))}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {ui.runningSubtitle}
                  </div>
                </>
              )}
            </div>
          )}

          {!isLoggedIn && guestSummary && !analysis && (
            <div className="mt-4 rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="text-lg font-bold text-[var(--text-primary)]">
                    {guestSummary.ticker} AI 分析摘要
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2.5 py-1 text-xs font-semibold text-[var(--accent)]">
                    總評：{guestSummary.ratingLabel}（{guestSummary.rating}）
                  </span>
                  <span className="text-xs tracking-widest text-[var(--text-secondary)]" aria-label={`rating level ${guestSummary.ratingLevel} of 5`}>
                    {'●'.repeat(guestSummary.ratingLevel)}
                    {'○'.repeat(5 - guestSummary.ratingLevel)}
                  </span>
                </div>
                {guestSummary.updatedAt && (
                  <span className="text-[11px] text-[var(--text-secondary)]">最近更新：{String(guestSummary.updatedAt).slice(0, 10)}</span>
                )}
              </div>

              {guestSummary.thesis && (
                <p className="text-sm leading-relaxed text-[var(--text-primary)]">{guestSummary.thesis}</p>
              )}

              {guestSummary.agents.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-[var(--text-secondary)] mb-2">12 位 AI 結論列（摘要）</div>
                  <ul className="space-y-1.5">
                    {guestSummary.agents.map((a) => (
                      <li key={a.key} className="text-sm leading-relaxed text-[var(--text-secondary)]">
                        <span className="font-medium text-[var(--text-primary)]">{a.key}</span>：{a.conclusion}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
                <span className="text-xs text-amber-200">完整報告（含四位分析師全文、多空辯論與風險評估）登入後解鎖，每日免費 1 次。</span>
                <a
                  href={localizePath(language, `/login?redirect=${encodeURIComponent(`/analyze?symbol=${encodeURIComponent(guestSummary.ticker)}`)}`)}
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] hover:opacity-90 text-white text-xs font-semibold px-3.5 py-2 transition"
                >
                  <Lock className="w-3.5 h-3.5" />
                  登入解鎖全文
                </a>
              </div>
            </div>
          )}

          {analysis && (
            <div className="space-y-4">
              {selectedRecordId && (
                <div className="flex items-center justify-between bg-emerald-500/10 border border-emerald-500/20 px-4 py-2 rounded-lg text-emerald-400 text-xs">
                  <span>{ui.historyLoaded.replace('{id}', String(selectedRecordId))}</span>
                  <button 
                    onClick={() => setSelectedRecordId(null)}
                    className="hover:underline text-[var(--text-secondary)]"
                  >
                    {ui.historyLoadedClose}
                  </button>
                </div>
              )}
              <AnalysisCard analysis={analysis} ticker={symbolParam || analysis?.ticker} assetType={assetType || analysis?.assetType} />
            </div>
          )}

          {error && (
            <div className="bg-red-900/20 border border-red-500/30 rounded-xl p-4 text-red-400 text-sm">
              {ui.errorPrefix}{error}
            </div>
          )}

          {!error && partialError && jobId !== null && (
            <div className="bg-red-900/20 border border-red-500/30 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-1">
                <AlertTriangle className="w-4 h-4 text-red-400" />
                <span className="text-sm font-medium text-red-400">
                  {ui.agentFailed}：{partialError.agent}
                </span>
              </div>
              <div className="text-xs text-red-400/80 mb-1">
                {ui.partialComplete}
              </div>
              <div className="text-xs text-[var(--text-secondary)] mb-3 break-all">
                {partialError.error}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={() => handleResume(jobId)}
                  disabled={loading}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--accent)] text-white font-medium text-xs hover:opacity-90 transition disabled:opacity-50"
                >
                  <RefreshCw className="w-4 h-4" />
                  {ui.continueRunning}
                </button>
                {/* 續跑沿用已完成的報告，不重算不重計費 */}
              </div>
            </div>
          )}
        </div>
      </div>
        </>
      )}

      {/* 📜 歷史 AI 分析報告區塊 */}
      {activeTab === 'history' && (() => {
        const visibleRecords = historyFilter === 'mine'
          ? historyRecords.filter((r) => r.is_mine)
          : historyRecords
        return (
      <div className="pt-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-2 flex-wrap">
            <History className="w-5 h-5 text-[var(--accent)]" />
            <h2 className="text-xl font-bold">
              {symbolParam ? ui.historyTitleSymbol.replace('{symbol}', symbolParam) : ui.historyTitleAll}
            </h2>
            {isLoggedIn && (
              <div className="inline-flex items-center rounded-lg border border-white/10 bg-[var(--bg-card)] p-0.5 text-xs ml-2">
                <button
                  type="button"
                  onClick={() => setHistoryFilter('all')}
                  className={`px-2.5 py-1 rounded-md transition ${
                    historyFilter === 'all' ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  全部 ({historyRecords.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryFilter('mine')}
                  className={`px-2.5 py-1 rounded-md transition ${
                    historyFilter === 'mine' ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  只看我的 ({historyRecords.filter((r) => r.is_mine).length})
                </button>
              </div>
            )}
          </div>
          
          <div className="flex items-center gap-3">
            {symbolParam && (
              <a
                href={localizePath(language, '/analyze')}
                className="text-xs text-[var(--accent)] hover:underline flex items-center gap-1 bg-[var(--accent)]/10 border border-[var(--accent)]/20 px-2.5 py-1 rounded-lg"
              >
                <span>{ui.clearSymbolView}</span>
              </a>
            )}
            <button
              onClick={() => fetchHistory()}
              disabled={historyLoading}
              className="text-xs text-[var(--text-secondary)] hover:text-white transition-colors flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
              <span>{historyLoading ? ui.refreshing : ui.refresh}</span>
            </button>
          </div>
        </div>

        {visibleRecords.length === 0 ? (
          <div className="bg-[var(--bg-card)] rounded-xl p-8 border border-white/5 text-center text-sm text-[var(--text-secondary)]">
            {historyFilter === 'mine' ? (
              <p>您尚未建立任何符合條件的分析紀錄。</p>
            ) : symbolParam ? (
              <div className="space-y-3">
                <p className="font-medium text-white text-base">{ui.noHistoryFor.replace('{symbol}', symbolParam)}</p>
                <p className="text-xs">{ui.noHistoryHint.replace('{symbol}', symbolParam)}</p>
                <button
                  onClick={() => {
                    setActiveTab('analyze')
                    handleAnalyze(symbolParam)
                  }}
                  disabled={loading}
                  className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--accent)] text-white font-medium text-xs hover:opacity-90 transition"
                >
                  <Brain className="w-4 h-4" />
                  <span>{ui.analyzeNowFor.replace('{symbol}', symbolParam)}</span>
                </button>
              </div>
            ) : (
              ui.noHistoryTitle
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleRecords.map(record => {
              const recordTokens = getRecordTokens(record)
              return (
              <div
                key={record.id}
                onClick={() => handleSelectHistoryRecord(record)}
                className={`bg-[var(--bg-card)] hover:bg-white/5 transition-all cursor-pointer rounded-xl p-4 border ${
                  selectedRecordId === record.id
                    ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]'
                    : 'border-white/5 hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[var(--text-secondary)]" />
                    <span className="font-bold text-lg">{record.ticker}</span>
                    {record.is_mine && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/30">
                        我的
                      </span>
                    )}
                    {isPartialRecord(record) && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/15 text-amber-400 border border-amber-500/30">
                        {ui.jobPartial}
                      </span>
                    )}
                  </div>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getRecommendationBadge(record.recommendation)}`}>
                    {record.recommendation}
                  </span>
                </div>

                {record.summary && (
                  <p className="text-xs text-[var(--text-secondary)] line-clamp-2 mb-3">
                    {record.summary}
                  </p>
                )}

                <div className="flex items-center justify-between text-[10px] text-[var(--text-secondary)] border-t border-white/5 pt-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="whitespace-nowrap">{record.created_at}</span>
                    {recordTokens !== null && (
                      <span
                        className="inline-flex items-center gap-1 whitespace-nowrap text-[var(--accent)]"
                        title={ui.tokenHint}
                      >
                        <Zap className="w-3 h-3" />
                        {ui.tokenCount.replace('{n}', recordTokens.toLocaleString())}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {(record.can_delete || isAdmin) && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteRecord(record)
                        }}
                        className="flex items-center gap-1 text-rose-400/80 hover:text-rose-400 transition-colors"
                        title={ui.deleteRecordTitle}
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{ui.deleteRecord}</span>
                      </button>
                    )}
                    <span className="flex items-center gap-0.5 text-[var(--accent)] hover:underline whitespace-nowrap">
                      {ui.viewFullReport} <ChevronRight className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              </div>
              )
            })}
          </div>
        )}
      </div>
        )
      })()}
    </div>
  )
}

export default function AnalyzePage() {
  const { dict } = useI18n()
  return (
    <Suspense fallback={
      <div className="max-w-6xl mx-auto px-4 py-16 text-center text-sm text-[var(--text-secondary)]">
        {dict.analyzePage.loadingAnalyze}
      </div>
    }>
      <AnalyzeContent />
    </Suspense>
  )
}
