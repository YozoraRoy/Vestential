'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bookmark,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  CircleAlert,
  Coins,
  DollarSign,
  Edit3,
  Gauge,
  HelpCircle,
  Info,
  Layers,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react'
import type { BottomRadarDashboardData } from '@/lib/bottom-radar'
import { ShareCardButton } from '@/components/share-card-button'
import { useI18n } from '@/i18n/LanguageProvider'
import { localizePath } from '@/i18n/paths'

interface MarketLevelBand {
  mean: number
  plus1Sigma: number
  plus2Sigma: number
  minus1Sigma: number
  minus2Sigma: number
}

interface MarketLevelAnalysis {
  tradeDate: string
  dataAsOf?: string
  stale?: boolean
  expectedTradeDate?: string
  taiex: number | null
  peRatio: number | null
  pbRatio: number | null
  dividendYield: number | null
  pePercentile: number | null
  pbPercentile: number | null
  compositePercentile: number | null
  levelStatus: 'extreme_cold' | 'cold' | 'fair' | 'warm' | 'overheated'
  statusLabel: string
  statusDescription: string
  peBand: MarketLevelBand
  pbBand: MarketLevelBand
}

interface MarketLevelRow {
  trade_date: string
  taiex: number | null
  pe_ratio: number | null
  pb_ratio: number | null
  dividend_yield: number | null
  pe_percentile: number | null
  pb_percentile: number | null
  composite_percentile: number | null
  level_status: string | null
}

const STATUS_CONFIG: Record<
  string,
  { label: string; color: string; badge: string; textClass: string; bgClass: string; borderClass: string }
> = {
  extreme_cold: {
    label: '極冷（深度低估）',
    color: '#3b82f6',
    badge: 'bg-[var(--accent)] text-white',
    textClass: 'text-[var(--accent)]',
    bgClass: 'bg-[var(--accent)]/10',
    borderClass: 'border-[var(--accent)]/30',
  },
  cold: {
    label: '偏冷（具安全邊際）',
    color: '#06b6d4',
    badge: 'bg-[var(--accent-cyan)] text-white',
    textClass: 'text-[var(--accent-cyan)]',
    bgClass: 'bg-[var(--accent-cyan)]/10',
    borderClass: 'border-[var(--accent-cyan)]/30',
  },
  fair: {
    label: '合理（估值中樞）',
    color: '#10b981',
    badge: 'bg-[var(--accent-green)] text-white',
    textClass: 'text-[var(--accent-green)]',
    bgClass: 'bg-[var(--accent-green)]/10',
    borderClass: 'border-[var(--accent-green)]/30',
  },
  warm: {
    label: '偏熱（估值偏高）',
    color: '#f59e0b',
    badge: 'bg-[var(--accent-amber)] text-white',
    textClass: 'text-[var(--accent-amber)]',
    bgClass: 'bg-[var(--accent-amber)]/10',
    borderClass: 'border-[var(--accent-amber)]/30',
  },
  overheated: {
    label: '過熱（歷史高位階）',
    color: '#ef4444',
    badge: 'bg-[var(--accent-red)] text-white',
    textClass: 'text-[var(--accent-red)]',
    bgClass: 'bg-[var(--accent-red)]/10',
    borderClass: 'border-[var(--accent-red)]/30',
  },
}

const DEFAULT_BOTTOM_BUYING_GUIDELINES = `1. 生存活水原則（緊急預備防線）：
   • 務必保留 6～12 個月生活必要開支之緊急預備金，絕對不可在下殺段動用作為抄底或攤平資金。
   • 僅以 1～2 年以上不影響生活的充裕閒置資金進行階梯式分批配置。

2. 階梯式分批佈局策略（拒絕單筆一次凹單）：
   • 第一批（30% 資金）：指標滿足 ≥ 3 項（中度超跌區，季線負乖離達 -5%～-7%）時啟動試單。
   • 第二批（40% 資金）：恐慌極值區（季線負乖離 ≤ -8% 且融資維持率斷頭 ≤ 130%）加碼核心部位。
   • 第三批（30% 資金）：右側轉折確認（破曉長紅吞噬站上 5MA、台幣止貶回升）後回補完畢。

3. 標的配置優先順序（防禦與反彈兼具）：
   • 第 1 順位【大盤市值型 ETF（如 0050 / 006208）】：具備最強均值回歸動能，歷史勝率最高、無個別公司倒閉風險。
   • 第 2 順位【高股息防禦型 ETF（如 0056 / 00878 / 00919）】：大跌後現金殖利率墊高，提供下檔支撐與被動現金流。
   • 警戒避開【高融資中小型投機股】：浮額斷頭踩踏未結束前，切勿過早猜底承接。`

export default function MarketLevelPage() {
  const { dict, locale } = useI18n()
  const copy = dict.marketLevel
  const tpl = (s: string, vars: Record<string, number | string | null>) =>
    Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), s)
  const [data, setData] = useState<{
    current: MarketLevelAnalysis
    history: MarketLevelRow[]
    bottomRadar?: BottomRadarDashboardData | null
    disclaimer: string
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'pe' | 'pb'>('pe')

  // 大盤落底抄底資金紀律與操作建議（支援自訂備忘錄）
  const [personalNotes, setPersonalNotes] = useState<string>(copy.guidelines)
  const [hasCustomNotes, setHasCustomNotes] = useState(false)
  const [isEditingNotes, setIsEditingNotes] = useState(false)
  const [savedNotesAlert, setSavedNotesAlert] = useState(false)

  // 手動更新按鈕狀態
  const [refreshing, setRefreshing] = useState(false)
  const [refreshMsg, setRefreshMsg] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null)

  const handleRefresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshMsg(null)
    try {
      const res = await fetch('/api/market-level/refresh', { method: 'POST' })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || copy.syncFail)
      }
      if (json.current) {
        setData({
          current: json.current,
          history: json.history ?? data?.history ?? [],
          bottomRadar: json.bottomRadar ?? data?.bottomRadar,
          disclaimer: json.disclaimer ?? data?.disclaimer ?? '',
        })
      }
      if (json.throttled) {
        setRefreshMsg({
          type: 'info',
          text: json.message || copy.throttledMsg,
        })
      } else {
        setRefreshMsg({
          type: 'success',
          text: json.message || tpl(copy.syncedMsg, { d: json.today || '' }),
        })
      }
      setTimeout(() => setRefreshMsg(null), 4000)
    } catch (e: unknown) {
      setRefreshMsg({
        type: 'error',
        text: e instanceof Error ? e.message : copy.syncRetryMsg,
      })
      setTimeout(() => setRefreshMsg(null), 5000)
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    try {
      const saved = localStorage.getItem('vestential_capital_notes')
      // 自動升級：若本機儲存為舊版特定個人備忘，自動採用通用建議指南
      if (saved && !saved.includes('115 萬') && !saved.includes('星宇')) {
        setPersonalNotes(saved)
        setHasCustomNotes(true)
      } else {
        setPersonalNotes(copy.guidelines)
        setHasCustomNotes(false)
      }
    } catch (_) {}
  }, [copy.guidelines])

  useEffect(() => {
    if (!hasCustomNotes && !isEditingNotes) {
      setPersonalNotes(copy.guidelines)
    }
  }, [copy.guidelines, hasCustomNotes, isEditingNotes])

  const saveNotes = () => {
    try {
      localStorage.setItem('vestential_capital_notes', personalNotes)
      setHasCustomNotes(true)
      setIsEditingNotes(false)
      setSavedNotesAlert(true)
      setTimeout(() => setSavedNotesAlert(false), 2500)
    } catch (_) {}
  }

  async function loadData() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/market-level')
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || copy.loadFail)
      setData(json)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : copy.fetchFail)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (loading) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8">
        <div className="max-w-4xl mx-auto space-y-6 animate-pulse">
          <div className="h-8 bg-slate-800 rounded w-48"></div>
          <div className="h-44 bg-slate-850 rounded-2xl border border-slate-800"></div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="h-24 bg-slate-850 rounded-xl"></div>
            <div className="h-24 bg-slate-850 rounded-xl"></div>
            <div className="h-24 bg-slate-850 rounded-xl"></div>
            <div className="h-24 bg-slate-850 rounded-xl"></div>
          </div>
        </div>
      </main>
    )
  }

  if (error || !data) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8 flex items-center justify-center">
        <div className="bg-slate-900 border border-[var(--accent-red)]/30 p-6 rounded-2xl max-w-md w-full text-center space-y-4">
          <AlertTriangle className="w-12 h-12 text-[var(--accent-red)] mx-auto" />
          <h2 id="market-level-error" className="text-xl font-bold">{copy.errTitle}</h2>
          <p className="text-sm text-slate-400">{error}</p>
          <button
            onClick={loadData}
            className="px-4 py-2 bg-[var(--accent)] hover:bg-[var(--accent)] text-white rounded-lg text-sm font-medium transition"
          >
            {copy.retryBtn}
          </button>
        </div>
      </main>
    )
  }

  const { current, history, disclaimer } = data
  const statusCfg = STATUS_CONFIG[current.levelStatus] || STATUS_CONFIG.fair
  const statusText = copy.statusLabels[current.levelStatus] || copy.statusLabels.fair
  const compositePercentile = current.compositePercentile ?? 50

  // 繪製河流帶狀圖數據
  const isPe = activeTab === 'pe'
  const activeBand = isPe ? current.peBand : current.pbBand
  const activeValue = isPe ? current.peRatio : current.pbRatio
  const activePercentile = isPe ? current.pePercentile : current.pbPercentile
  const metricName = isPe ? copy.metricPe : copy.metricPb

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* 頂部標題 */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 pb-2 border-b border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Gauge className="w-6 h-6 text-[var(--accent)]" />
              <h1 className="text-2xl font-bold text-white tracking-tight">{copy.pageTitle}</h1>
              <span className="text-xs px-2 py-0.5 rounded bg-[var(--accent)]/10 text-[var(--accent)] border border-[var(--accent)]/20 font-medium">
                {copy.pageBadge}
              </span>
            </div>
            <p className="text-xs md:text-sm text-slate-400 mt-1">
              {copy.pageSubtitle}
            </p>
          </div>
          <div className="flex items-center gap-3 self-start md:self-auto">
            <div className="text-left md:text-right">
              <span className="text-xs text-slate-400 block">{copy.tradeDateLabel}</span>
              <div className="text-sm font-semibold text-slate-200 font-mono">{current.tradeDate}</div>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              title={copy.refreshTitle}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer select-none ${
                refreshing
                  ? 'bg-[var(--accent)]/20 text-[var(--accent)] border-[var(--accent)]/40 animate-pulse cursor-wait'
                  : 'bg-[var(--accent)]/10 text-[var(--accent)] border-[var(--accent)]/30 hover:bg-[var(--accent)]/20 hover:text-[var(--accent)] hover:border-[var(--accent)]/50 shadow-sm'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? copy.refreshing : copy.refreshBtn}</span>
            </button>
          </div>
        </div>

        {current.stale && (
          <div className="text-xs px-4 py-2.5 rounded-xl border bg-[var(--accent-amber)]/10 text-[var(--accent-amber)] border-[var(--accent-amber)]/30 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--accent-amber)]" />
            <span>
              {tpl(copy.staleNotice, {
                d: current.dataAsOf ?? current.tradeDate,
                e: current.expectedTradeDate ?? '',
              })}
            </span>
          </div>
        )}

        {refreshMsg && (
          <div
            className={`text-xs px-4 py-2.5 rounded-xl border flex items-center justify-between transition-all animate-in fade-in slide-in-from-top-1 ${
              refreshMsg.type === 'success'
                ? 'bg-[var(--accent-green)]/10 text-[var(--accent-green)] border-[var(--accent-green)]/30'
                : refreshMsg.type === 'info'
                  ? 'bg-[var(--accent-cyan)]/10 text-[var(--accent-cyan)] border-[var(--accent-cyan)]/30'
                  : 'bg-[var(--accent-red)]/10 text-[var(--accent-red)] border-[var(--accent-red)]/30'
            }`}
          >
            <div className="flex items-center gap-2">
              {refreshMsg.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--accent-green)]" />}
              {refreshMsg.type === 'info' && <Info className="w-4 h-4 shrink-0 text-[var(--accent-cyan)]" />}
              {refreshMsg.type === 'error' && <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--accent-red)]" />}
              <span>{refreshMsg.text}</span>
            </div>
            <button
              onClick={() => setRefreshMsg(null)}
              className="text-slate-400 hover:text-white text-xs ml-3 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* 核心卡片 1：水位燈號總覽（手機一屏優先） */}
        <div className={`p-6 rounded-2xl border ${statusCfg.bgClass} ${statusCfg.borderClass} relative overflow-hidden backdrop-blur-sm`}>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className={`text-xs px-2.5 py-1 rounded-full font-bold uppercase tracking-wider ${statusCfg.badge}`}>
                  {copy.currentSignalBadge}
                </span>
                <span className="text-xs text-slate-400">{copy.windowNote}</span>
              </div>
              <h2 id="market-level-status" className="text-3xl md:text-4xl font-extrabold text-white mt-2 flex items-center gap-3">
                {statusText.full}
              </h2>
            </div>
            <div className="md:text-right">
              <div className="text-xs text-slate-400">{copy.compositePercentileTitle}</div>
              <div className="text-3xl md:text-4xl font-black tracking-tight text-white mt-1">
                {compositePercentile}%
                <span className="text-sm font-normal text-slate-400 ml-1">{copy.percentileUnit}</span>
              </div>
            </div>
          </div>

          {/* 5 段視覺化進度指針條 */}
          <div className="mt-6 space-y-2">
            <div className="relative h-3 w-full bg-slate-900 rounded-full overflow-hidden flex">
              <div className="h-full w-1/5 bg-[var(--accent)]/80" title={copy.scaleTitles[0]}></div>
              <div className="h-full w-1/5 bg-[var(--accent-cyan)]/80" title={copy.scaleTitles[1]}></div>
              <div className="h-full w-1/5 bg-[var(--accent-green)]/80" title={copy.scaleTitles[2]}></div>
              <div className="h-full w-1/5 bg-[var(--accent-amber)]/80" title={copy.scaleTitles[3]}></div>
              <div className="h-full w-1/5 bg-[var(--accent-red)]/80" title={copy.scaleTitles[4]}></div>
            </div>

            {/* 指針位置標示 */}
            <div className="relative h-4 w-full">
              <div
                className="absolute -top-1 -translate-x-1/2 flex flex-col items-center transition-all duration-500"
                style={{ left: `${Math.min(98, Math.max(2, compositePercentile))}%` }}
              >
                <div className="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-b-[6px] border-b-white"></div>
                <span className="text-[10px] font-bold text-white bg-slate-800 px-1 rounded shadow">
                  {tpl(copy.nowAt, { p: compositePercentile })}
                </span>
              </div>
            </div>

            {/* 標尺文字 */}
            <div className="flex justify-between text-[11px] text-slate-400 pt-1">
              <span>{copy.scale0}</span>
              <span>{copy.scale20}</span>
              <span>{copy.scale40}</span>
              <span>{copy.scale60}</span>
              <span>{copy.scale80}</span>
              <span>100%</span>
            </div>
          </div>

          {/* 白話解讀卡 */}
          <div className="mt-4 pt-4 border-t border-slate-800/60 text-xs md:text-sm text-slate-300 leading-relaxed">
            <span className="font-semibold text-white mr-1">{copy.dailyCommentary}</span>
            {current.statusDescription}
          </div>
        </div>

        {/* 核心卡片 2：四項關鍵數據指標 */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
          {/* 加權指數 */}
          <div className="bg-slate-900/90 border border-slate-800 p-4 rounded-xl">
            <div className="text-xs text-slate-400">{copy.kpiTaiex}</div>
            <div className="text-xl md:text-2xl font-bold text-white mt-1">
              {current.taiex ? Number(current.taiex).toLocaleString() : '—'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">{copy.kpiTaiexSub}</div>
          </div>

          {/* 本益比 */}
          <div className="bg-slate-900/90 border border-slate-800 p-4 rounded-xl">
            <div className="text-xs text-slate-400">{copy.kpiPe}</div>
            <div className="text-xl md:text-2xl font-bold text-[var(--accent)] mt-1">
              {current.peRatio ? `${current.peRatio}x` : '—'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {copy.histPercentile}<span className="font-semibold text-slate-200">{current.pePercentile}%</span>
            </div>
          </div>

          {/* 淨值比 */}
          <div className="bg-slate-900/90 border border-slate-800 p-4 rounded-xl">
            <div className="text-xs text-slate-400">{copy.kpiPb}</div>
            <div className="text-xl md:text-2xl font-bold text-[var(--accent-cyan)] mt-1">
              {current.pbRatio ? `${current.pbRatio}x` : '—'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {copy.histPercentile}<span className="font-semibold text-slate-200">{current.pbPercentile}%</span>
            </div>
          </div>

          {/* 殖利率 */}
          <div className="bg-slate-900/90 border border-slate-800 p-4 rounded-xl">
            <div className="text-xs text-slate-400">{copy.kpiYield}</div>
            <div className="text-xl md:text-2xl font-bold text-[var(--accent-green)] mt-1">
              {current.dividendYield ? `${current.dividendYield}%` : '—'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">{copy.kpiYieldSub}</div>
          </div>
        </div>

        {/* Issue #233：本週水位分享卡 */}
        <ShareCardButton
          cardTitle={copy.pageTitle}
          cardSubtitle={current.statusDescription}
          stats={[
            {
              label: copy.currentSignalBadge,
              value: copy.statusLabels[current.levelStatus]?.full ?? current.statusLabel,
            },
            {
              label: copy.kpiTaiex,
              value: current.taiex ? Number(current.taiex).toLocaleString() : '—',
            },
            {
              label: copy.kpiPe,
              value: current.peRatio ? `${current.peRatio}x（${current.pePercentile ?? '—'}%）` : '—',
            },
            {
              label: copy.compositePercentileTitle,
              value: current.compositePercentile != null ? `${current.compositePercentile}%` : '—',
            },
          ]}
          pageUrl="https://vestential.com/market-level"
          fileName="vestential-market-level"
          shareText={`${copy.pageTitle}：${copy.statusLabels[current.levelStatus]?.full ?? current.statusLabel}｜TAIEX ${current.taiex ? Number(current.taiex).toLocaleString() : '—'}`}
        />

        {/* Issue #127 核心模組：大盤落底訊號雷達 ＆ 抄底 SOP 檢核 */}
        {data.bottomRadar && (
          <div className="bg-slate-900/95 border border-[var(--accent)]/30 p-6 rounded-2xl space-y-6 shadow-xl relative overflow-hidden backdrop-blur-md">
            {/* 標題列 */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
              <div>
                <div className="flex items-center gap-2">
                  <Target className="w-5 h-5 text-[var(--accent)]" />
                  <h3 className="text-xl font-bold text-white tracking-tight">{copy.radarTitle}</h3>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--accent)]/20 text-[var(--accent)] font-semibold border border-[var(--accent)]/30">
                    {copy.radarBadge}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  {copy.radarDesc}
                </p>
              </div>
              <div className="text-right">
                <span className="text-[11px] text-slate-400">{copy.radarMechanism}</span>
                <div className="text-xs font-bold text-[var(--accent)]">{copy.radarThreshold}</div>
              </div>
            </div>

            {/* SOP 5 條件檢視清單 */}
            <div
              className={`p-5 rounded-xl border transition-all ${
                data.bottomRadar.checklist.isSafeToBuy
                  ? 'bg-[var(--accent-green)]/10 border-[var(--accent-green)]/40 shadow-[var(--accent-green)]/20 shadow-lg'
                  : 'bg-[var(--accent-amber)]/10 border-[var(--accent-amber)]/30'
              }`}
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2.5">
                  {data.bottomRadar.checklist.isSafeToBuy ? (
                    <ShieldCheck className="w-6 h-6 text-[var(--accent-green)] shrink-0" />
                  ) : (
                    <CircleAlert className="w-6 h-6 text-[var(--accent-amber)] shrink-0" />
                  )}
                  <div>
                    <div className="text-lg font-black text-white">
                      {data.bottomRadar.checklist.verdictLabel}
                    </div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      {data.bottomRadar.checklist.verdictDescription}
                    </div>
                  </div>
                </div>
                <div className="text-right self-start md:self-auto bg-slate-900/80 px-3 py-1.5 rounded-lg border border-slate-800">
                  <span className="text-xs text-slate-400">{copy.metCountLabel}</span>
                  <span
                    className={`text-lg font-black ml-1.5 ${
                      data.bottomRadar.checklist.isSafeToBuy ? 'text-[var(--accent-green)]' : 'text-[var(--accent-amber)]'
                    }`}
                  >
                    {data.bottomRadar.checklist.metCount} / 5
                  </span>
                </div>
              </div>

              {/* 5 條件逐項核對 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {/* 條件 1 */}
                <div
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border transition ${
                    data.bottomRadar.checklist.marginMet
                      ? 'bg-[var(--accent-green)]/10 border-[var(--accent-green)]/30 text-slate-100 font-medium'
                      : 'bg-slate-900/50 border-slate-800 text-slate-400'
                  }`}
                >
                  {data.bottomRadar.checklist.marginMet ? (
                    <CheckSquare className="w-4 h-4 text-[var(--accent-green)] shrink-0 mt-0.5" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-semibold text-slate-200">{copy.cond1Title}</span>
                    {copy.cond1Desc}
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {copy.cond1Sub}
                      <span
                        className={`font-mono font-bold ml-1 ${
                          (data.bottomRadar.margin.marginChange ?? 0) <= -50 ? 'text-[var(--accent-green)]' : 'text-slate-300'
                        }`}
                      >
                        {data.bottomRadar.margin.marginChange != null
                          ? `${data.bottomRadar.margin.marginChange > 0 ? '+' : ''}${data.bottomRadar.margin.marginChange} ${copy.billionUnit}`
                          : '—'}
                      </span>
                      {data.bottomRadar.margin.marginMaintenanceRatio != null && (
                        <span>{tpl(copy.maintRatio, { r: data.bottomRadar.margin.marginMaintenanceRatio })}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 條件 2 */}
                <div
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border transition ${
                    data.bottomRadar.checklist.biasMet
                      ? 'bg-[var(--accent-green)]/10 border-[var(--accent-green)]/30 text-slate-100 font-medium'
                      : 'bg-slate-900/50 border-slate-800 text-slate-400'
                  }`}
                >
                  {data.bottomRadar.checklist.biasMet ? (
                    <CheckSquare className="w-4 h-4 text-[var(--accent-green)] shrink-0 mt-0.5" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-semibold text-slate-200">{copy.cond2Title}</span>
                    {copy.cond2Desc}
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {copy.cond2Taiex}
                      <span className="font-mono font-bold text-slate-300 ml-1">
                        {data.bottomRadar.bias.taiexBias != null ? `${data.bottomRadar.bias.taiexBias}%` : '—'}
                      </span>
                      {' · '}
                      {copy.cond2Etf}
                      <span
                        className={`font-mono font-bold ml-1 ${
                          (data.bottomRadar.bias.stock0050Bias ?? 0) <= -5 ? 'text-[var(--accent-green)]' : 'text-slate-300'
                        }`}
                      >
                        {data.bottomRadar.bias.stock0050Bias != null
                          ? `${data.bottomRadar.bias.stock0050Bias}%`
                          : '—'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 條件 3 */}
                <div
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border transition ${
                    data.bottomRadar.checklist.patternMet
                      ? 'bg-[var(--accent-green)]/10 border-[var(--accent-green)]/30 text-slate-100 font-medium'
                      : 'bg-slate-900/50 border-slate-800 text-slate-400'
                  }`}
                >
                  {data.bottomRadar.checklist.patternMet ? (
                    <CheckSquare className="w-4 h-4 text-[var(--accent-green)] shrink-0 mt-0.5" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-semibold text-slate-200">{copy.cond3Title}</span>
                    {copy.cond3Desc}
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {copy.cond3Current}
                      <span
                        className={`font-semibold ml-1 ${
                          data.bottomRadar.pattern.patternTriggered ? 'text-[var(--accent-green)]' : 'text-slate-400'
                        }`}
                      >
                        {data.bottomRadar.pattern.description}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 條件 4 */}
                <div
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border transition ${
                    data.bottomRadar.checklist.futuresMet
                      ? 'bg-[var(--accent-green)]/10 border-[var(--accent-green)]/30 text-slate-100 font-medium'
                      : 'bg-slate-900/50 border-slate-800 text-slate-400'
                  }`}
                >
                  {data.bottomRadar.checklist.futuresMet ? (
                    <CheckSquare className="w-4 h-4 text-[var(--accent-green)] shrink-0 mt-0.5" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-semibold text-slate-200">{copy.cond4Title}</span>
                    {copy.cond4Desc}
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {copy.cond4Sub}
                      <span className="font-mono font-bold text-slate-300 ml-1">
                        {data.bottomRadar.hedging.txForeignNetOI != null
                          ? `${data.bottomRadar.hedging.txForeignNetOI.toLocaleString()} ${copy.contractsUnit}`
                          : '—'}
                      </span>
                      {data.bottomRadar.hedging.txForeignNetChange != null && (
                        <span>
                          （{copy.singleDayPrefix}{data.bottomRadar.hedging.txForeignNetChange >= 0 ? '+' : ''}
                          {data.bottomRadar.hedging.txForeignNetChange.toLocaleString()} {copy.contractsUnit}）
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 條件 5 */}
                <div
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border md:col-span-2 transition ${
                    data.bottomRadar.checklist.fxMet
                      ? 'bg-[var(--accent-green)]/10 border-[var(--accent-green)]/30 text-slate-100 font-medium'
                      : 'bg-slate-900/50 border-slate-800 text-slate-400'
                  }`}
                >
                  {data.bottomRadar.checklist.fxMet ? (
                    <CheckSquare className="w-4 h-4 text-[var(--accent-green)] shrink-0 mt-0.5" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-semibold text-slate-200">{copy.cond5Title}</span>
                    {copy.cond5Desc}
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {copy.cond5Sub}
                      <span className="font-mono font-bold text-slate-300 ml-1">
                        {data.bottomRadar.hedging.usdTwdRate ?? '—'}
                      </span>
                      <span
                        className={`font-semibold ml-2 ${
                          data.bottomRadar.hedging.isFxStabilized ? 'text-[var(--accent-green)]' : 'text-slate-400'
                        }`}
                      >
                        {data.bottomRadar.hedging.isFxStabilized ? copy.fxStable : copy.fxWeak}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 四大客觀指標監控卡片 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* 1. 籌碼去槓桿 */}
              <div className="bg-slate-950/70 border border-slate-800 p-4 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Coins className="w-4 h-4 text-[var(--accent-amber)]" />
                    {copy.card1Title}
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-medium">
                    {data.bottomRadar.margin.statusLabel}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  <div className="bg-slate-900 p-2 rounded-lg">
                    <div className="text-[11px] text-slate-400">{copy.card1Balance}</div>
                    <div className="text-sm font-bold text-white mt-0.5 font-mono">
                      {data.bottomRadar.margin.marginBalance ? `${data.bottomRadar.margin.marginBalance} ${copy.billionShort}` : '—'}
                    </div>
                  </div>
                  <div className="bg-slate-900 p-2 rounded-lg">
                    <div className="text-[11px] text-slate-400">{copy.card1Change}</div>
                    <div
                      className={`text-sm font-bold mt-0.5 font-mono ${
                        (data.bottomRadar.margin.marginChange ?? 0) <= -50 ? 'text-[var(--accent-green)]' : 'text-slate-200'
                      }`}
                    >
                      {data.bottomRadar.margin.marginChange != null
                        ? `${data.bottomRadar.margin.marginChange > 0 ? '+' : ''}${data.bottomRadar.margin.marginChange} ${copy.billionShort}`
                        : '—'}
                    </div>
                  </div>
                  <div className="bg-slate-900 p-2 rounded-lg">
                    <div className="text-[11px] text-slate-400">{copy.card1Maint}</div>
                    <div className="text-sm font-bold text-[var(--accent)] mt-0.5 font-mono">
                      {data.bottomRadar.margin.marginMaintenanceRatio != null
                        ? `${data.bottomRadar.margin.marginMaintenanceRatio}%`
                        : '—'}
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed pt-1">
                  {data.bottomRadar.margin.statusDescription}
                </p>
              </div>

              {/* 2. 季線負乖離 */}
              <div className="bg-slate-950/70 border border-slate-800 p-4 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <TrendingDown className="w-4 h-4 text-[var(--accent-cyan)]" />
                    {copy.card2Title}
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-medium">
                    {data.bottomRadar.bias.isBiasTriggered ? copy.card2Trig : copy.card2Normal}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-center">
                  <div className="bg-slate-900 p-2 rounded-lg">
                    <div className="text-[11px] text-slate-400">{copy.card2Taiex}</div>
                    <div
                      className={`text-sm font-bold mt-0.5 font-mono ${
                        (data.bottomRadar.bias.taiexBias ?? 0) <= -5 ? 'text-[var(--accent-green)]' : 'text-slate-200'
                      }`}
                    >
                      {data.bottomRadar.bias.taiexBias != null ? `${data.bottomRadar.bias.taiexBias}%` : '—'}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {copy.card2Ma60}{data.bottomRadar.bias.taiexMa60?.toLocaleString() ?? '—'}
                    </div>
                  </div>
                  <div className="bg-slate-900 p-2 rounded-lg">
                    <div className="text-[11px] text-slate-400">{copy.card2Etf}</div>
                    <div
                      className={`text-sm font-bold mt-0.5 font-mono ${
                        (data.bottomRadar.bias.stock0050Bias ?? 0) <= -5 ? 'text-[var(--accent-green)]' : 'text-slate-200'
                      }`}
                    >
                      {data.bottomRadar.bias.stock0050Bias != null ? `${data.bottomRadar.bias.stock0050Bias}%` : '—'}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {copy.card2Ma60}{data.bottomRadar.bias.stock0050Ma60?.toFixed(2) ?? '—'}
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed pt-1">
                  {copy.card2Note}
                </p>
              </div>

              {/* 3. 量價與型態指標 */}
              <div className="bg-slate-950/70 border border-slate-800 p-4 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-[var(--accent-green)]" />
                    {copy.card3Title}
                  </span>
                  <span
                    className={`text-[11px] px-2 py-0.5 rounded font-medium ${
                      data.bottomRadar.pattern.patternTriggered
                        ? 'bg-[var(--accent-green)]/20 text-[var(--accent-green)]'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {data.bottomRadar.pattern.patternTriggered ? copy.card3Trig : copy.card3None}
                  </span>
                </div>
                <div className="space-y-1.5 pt-1 text-xs">
                  <div className="flex items-center justify-between p-1.5 rounded bg-slate-900/80">
                    <span className="text-slate-400">{copy.card3HammerLabel}</span>
                    <span
                      className={`font-semibold ${
                        data.bottomRadar.pattern.hammer ? 'text-[var(--accent-green)]' : 'text-slate-500'
                      }`}
                    >
                      {data.bottomRadar.pattern.hammer ? copy.card3HammerYes : copy.notAppeared}
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-1.5 rounded bg-slate-900/80">
                    <span className="text-slate-400">{copy.card3DryingLabel}</span>
                    <span
                      className={`font-semibold ${
                        data.bottomRadar.pattern.volumeDrying ? 'text-[var(--accent-green)]' : 'text-slate-500'
                      }`}
                    >
                      {data.bottomRadar.pattern.volumeDrying ? copy.card3DryingYes : copy.notAppeared}
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-1.5 rounded bg-slate-900/80">
                    <span className="text-slate-400">{copy.card3DawnLabel}</span>
                    <span
                      className={`font-semibold ${
                        data.bottomRadar.pattern.dawnEngulfing ? 'text-[var(--accent-green)]' : 'text-slate-500'
                      }`}
                    >
                      {data.bottomRadar.pattern.dawnEngulfing ? copy.card3DawnYes : copy.notAppeared}
                    </span>
                  </div>
                </div>
              </div>

              {/* 4. 資金與期權避險動向 */}
              <div className="bg-slate-950/70 border border-slate-800 p-4 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-[var(--accent-violet)]" />
                    {copy.card4Title}
                  </span>
                  <span
                    className={`text-[11px] px-2 py-0.5 rounded font-medium ${
                      data.bottomRadar.hedging.isHedgingTriggered
                        ? 'bg-[var(--accent-green)]/20 text-[var(--accent-green)]'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {data.bottomRadar.hedging.isHedgingTriggered ? copy.card4Trig : copy.card4Pressure}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-center">
                  <div className="bg-slate-900 p-2 rounded-lg">
                    <div className="text-[11px] text-slate-400">{copy.card4Oi}</div>
                    <div className="text-sm font-bold text-[var(--accent-violet)] mt-0.5 font-mono">
                      {data.bottomRadar.hedging.txForeignNetOI != null
                        ? `${data.bottomRadar.hedging.txForeignNetOI.toLocaleString()} ${copy.contractsUnit}`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {copy.card4Daily}{data.bottomRadar.hedging.txForeignNetChange != null ? `${data.bottomRadar.hedging.txForeignNetChange > 0 ? '+' : ''}${data.bottomRadar.hedging.txForeignNetChange.toLocaleString()}` : '—'}
                    </div>
                  </div>
                  <div className="bg-slate-900 p-2 rounded-lg">
                    <div className="text-[11px] text-slate-400">{copy.card4Fx}</div>
                    <div className="text-sm font-bold text-white mt-0.5 font-mono">
                      {data.bottomRadar.hedging.usdTwdRate ?? '—'}
                    </div>
                    <div
                      className={`text-[10px] font-semibold mt-0.5 ${
                        data.bottomRadar.hedging.isFxStabilized ? 'text-[var(--accent-green)]' : 'text-slate-400'
                      }`}
                    >
                      {data.bottomRadar.hedging.isFxStabilized ? copy.card4FxStable : copy.card4FxWeak}
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed pt-1">
                  {copy.card4Note}
                </p>
              </div>
            </div>

            {/* 0050 動態階梯買進試算 ＆ 個人資金紀律提醒 */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              {/* 0050 階梯目標價試算 */}
              <div className="bg-gradient-to-br from-[var(--accent)]/40 to-slate-900 border border-[var(--accent)]/30 p-4 rounded-xl space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--accent)]">
                  <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                  {copy.tierTitle}
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between items-center p-2 rounded bg-slate-900/80 border border-slate-800">
                    <span className="text-slate-400">{copy.tierMa60}</span>
                    <span className="font-mono font-bold text-white">
                      {data.bottomRadar.bias.stock0050Ma60 ? `${data.bottomRadar.bias.stock0050Ma60.toFixed(2)} ${copy.twdUnit}` : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center p-2 rounded bg-slate-900/80 border border-[var(--accent-cyan)]/30">
                    <div>
                      <div className="font-semibold text-[var(--accent-cyan)]">{copy.tier2Label}</div>
                      <div className="text-[10px] text-slate-400">{copy.tier2Sub}</div>
                    </div>
                    <span className="font-mono text-base font-black text-[var(--accent-cyan)]">
                      {data.bottomRadar.bias.tier2TargetPrice ? `${data.bottomRadar.bias.tier2TargetPrice.toFixed(2)} ${copy.twdUnit}` : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center p-2 rounded bg-slate-900/80 border border-[var(--accent-green)]/30">
                    <div>
                      <div className="font-semibold text-[var(--accent-green)]">{copy.tier3Label}</div>
                      <div className="text-[10px] text-slate-400">{copy.tier3Sub}</div>
                    </div>
                    <span className="font-mono text-base font-black text-[var(--accent-green)]">
                      {data.bottomRadar.bias.tier3TargetPrice ? `${data.bottomRadar.bias.tier3TargetPrice.toFixed(2)} ${copy.twdUnit}` : '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 通用資金紀律指南與備忘錄 */}
              <div className="bg-slate-950/80 border border-slate-800 p-4 rounded-xl md:col-span-2 space-y-2.5 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-800">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <Bookmark className="w-4 h-4 text-[var(--accent-amber)]" />
                      {copy.notesTitle}
                    </span>
                    <div className="flex items-center gap-2">
                      {savedNotesAlert && (
                        <span className="text-[11px] text-[var(--accent-green)] font-semibold animate-pulse">
                          {copy.notesSaved}
                        </span>
                      )}
                      {isEditingNotes ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPersonalNotes(copy.guidelines)
                              setHasCustomNotes(false)
                              localStorage.removeItem('vestential_capital_notes')
                              setIsEditingNotes(false)
                            }}
                            className="text-[11px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
                          >
                            {copy.notesReset}
                          </button>
                          <button
                            type="button"
                            onClick={saveNotes}
                            className="flex items-center gap-1 text-[11px] px-2.5 py-1 rounded bg-[var(--accent)] hover:bg-[var(--accent)] text-white font-medium transition"
                          >
                            <Save className="w-3 h-3" /> {copy.notesSave}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsEditingNotes(true)}
                          className="flex items-center gap-1 text-[11px] px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition"
                          title={copy.notesEditTitle}
                        >
                          <Edit3 className="w-3 h-3" /> {copy.notesEdit}
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditingNotes ? (
                    <textarea
                      value={personalNotes}
                      onChange={(e) => setPersonalNotes(e.target.value)}
                      rows={7}
                      className="w-full mt-2 p-2.5 text-xs font-mono bg-slate-900 border border-[var(--accent)]/40 rounded-lg text-slate-200 focus:outline-none focus:ring-1 focus:ring-[var(--accent)] leading-relaxed"
                      placeholder={copy.notesPlaceholder}
                    />
                  ) : (
                    <div className="mt-2 text-xs text-slate-300 leading-relaxed whitespace-pre-line font-mono bg-slate-900/60 p-3 rounded-lg border border-slate-800/80">
                      {personalNotes}
                    </div>
                  )}
                </div>

                <div className="text-[11px] text-slate-400 border-t border-slate-800/60 pt-2 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5 text-[var(--accent-amber)] shrink-0" />
                  <span>{copy.notesWarning}</span>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-800/80">
                  <div className="text-xs text-slate-400">
                    {copy.dcaPrompt}
                  </div>
                  <Link
                    href={localizePath(locale, '/dca-lab')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent-green)]/20 text-[var(--accent-green)] hover:bg-[var(--accent-green)]/30 border border-[var(--accent-green)]/30 text-xs font-semibold shrink-0 transition"
                  >
                    <span>{copy.dcaCta}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 核心卡片 3：5 年常態河流圖帶狀估值 */}
        <div className="bg-slate-900/90 border border-slate-800 p-6 rounded-2xl space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Layers className="w-5 h-5 text-[var(--accent)]" />
                {copy.riverTitle}
              </h3>
              <p className="text-xs text-slate-400">{copy.riverSub}</p>
            </div>
            {/* 切換 P/E 與 P/B */}
            <div className="flex bg-slate-800 p-1 rounded-lg text-xs font-medium self-start sm:self-auto">
              <button
                onClick={() => setActiveTab('pe')}
                className={`px-3 py-1.5 rounded-md transition ${activeTab === 'pe' ? 'bg-[var(--accent)] text-white shadow' : 'text-slate-400 hover:text-white'}`}
              >
                {copy.tabPe}
              </button>
              <button
                onClick={() => setActiveTab('pb')}
                className={`px-3 py-1.5 rounded-md transition ${activeTab === 'pb' ? 'bg-[var(--accent)] text-white shadow' : 'text-slate-400 hover:text-white'}`}
              >
                {copy.tabPb}
              </button>
            </div>
          </div>

          {/* 5 段帶狀常態數值展示卡 */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2">
            <div className="bg-slate-950/60 p-3 rounded-lg border border-[var(--accent-red)]/20 text-center">
              <div className="text-[11px] text-[var(--accent-red)] font-semibold">{copy.sigmaP2}</div>
              <div className="text-base font-bold text-white mt-0.5">{activeBand.plus2Sigma}x</div>
            </div>
            <div className="bg-slate-950/60 p-3 rounded-lg border border-[var(--accent-amber)]/20 text-center">
              <div className="text-[11px] text-[var(--accent-amber)] font-semibold">{copy.sigmaP1}</div>
              <div className="text-base font-bold text-white mt-0.5">{activeBand.plus1Sigma}x</div>
            </div>
            <div className="bg-slate-950/60 p-3 rounded-lg border border-[var(--accent-green)]/20 text-center">
              <div className="text-[11px] text-[var(--accent-green)] font-semibold">{copy.sigmaMean}</div>
              <div className="text-base font-bold text-white mt-0.5">{activeBand.mean}x</div>
            </div>
            <div className="bg-slate-950/60 p-3 rounded-lg border border-[var(--accent-cyan)]/20 text-center">
              <div className="text-[11px] text-[var(--accent-cyan)] font-semibold">{copy.sigmaM1}</div>
              <div className="text-base font-bold text-white mt-0.5">{activeBand.minus1Sigma}x</div>
            </div>
            <div className="bg-slate-950/60 p-3 rounded-lg border border-[var(--accent)]/20 text-center col-span-2 sm:col-span-1">
              <div className="text-[11px] text-[var(--accent)] font-semibold">{copy.sigmaM2}</div>
              <div className="text-base font-bold text-white mt-0.5">{activeBand.minus2Sigma}x</div>
            </div>
          </div>

          {/* 視覺化常態分佈橫條圖 */}
          <div className="bg-slate-950/80 p-4 rounded-xl border border-slate-800 space-y-3">
            <div className="flex justify-between items-center text-xs">
              <span className="text-slate-400">{tpl(copy.currentLevelPos, { m: metricName })}</span>
              <span className="text-white font-bold">{activeValue}x{tpl(copy.percentileParen, { p: activePercentile })}</span>
            </div>
            {/* 帶狀刻度尺 */}
            <div className="relative h-6 bg-slate-900 rounded-lg overflow-hidden flex border border-slate-800">
              <div className="h-full flex-1 bg-[var(--accent)]/20 flex items-center justify-center text-[10px] text-[var(--accent)] border-r border-slate-800/40">
                -2σ
              </div>
              <div className="h-full flex-1 bg-[var(--accent-cyan)]/20 flex items-center justify-center text-[10px] text-[var(--accent-cyan)] border-r border-slate-800/40">
                -1σ
              </div>
              <div className="h-full flex-1 bg-[var(--accent-green)]/20 flex items-center justify-center text-[10px] text-[var(--accent-green)] border-r border-slate-800/40 font-semibold">
                Mean
              </div>
              <div className="h-full flex-1 bg-[var(--accent-amber)]/20 flex items-center justify-center text-[10px] text-[var(--accent-amber)] border-r border-slate-800/40">
                +1σ
              </div>
              <div className="h-full flex-1 bg-[var(--accent-red)]/20 flex items-center justify-center text-[10px] text-[var(--accent-red)]">
                +2σ
              </div>
            </div>
          </div>
        </div>

        {/* 核心卡片 4：近期水位歷史紀錄明細 */}
        <div className="bg-slate-900/90 border border-slate-800 p-6 rounded-2xl space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[var(--accent)]" />
              {copy.historyTitle}
            </h3>
            <span className="text-xs text-slate-400">{copy.historyRecent}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2.5 px-3 font-semibold">{copy.colDate}</th>
                  <th className="py-2.5 px-3 font-semibold">{copy.colTaiex}</th>
                  <th className="py-2.5 px-3 font-semibold">{copy.colPe}</th>
                  <th className="py-2.5 px-3 font-semibold">{copy.colPb}</th>
                  <th className="py-2.5 px-3 font-semibold">{copy.colComp}</th>
                  <th className="py-2.5 px-3 font-semibold">{copy.colBadge}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {history.slice(0, 10).map((row) => {
                  const cfg = STATUS_CONFIG[row.level_status ?? 'fair'] || STATUS_CONFIG.fair
                  const rowStatusText = copy.statusLabels[row.level_status ?? 'fair'] || copy.statusLabels.fair
                  return (
                    <tr key={row.trade_date} className="hover:bg-slate-800/40 transition">
                      <td className="py-2.5 px-3 text-slate-300 font-mono">{row.trade_date}</td>
                      <td className="py-2.5 px-3 text-white font-medium">
                        {row.taiex ? Number(row.taiex).toLocaleString() : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">{row.pe_ratio ? `${row.pe_ratio}x` : '—'}</td>
                      <td className="py-2.5 px-3 text-slate-300">{row.pb_ratio ? `${row.pb_ratio}x` : '—'}</td>
                      <td className="py-2.5 px-3 text-slate-300 font-semibold">{row.composite_percentile ?? '—'}%</td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${cfg.badge}`}>
                          {rowStatusText.short}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 底部法規紅線與合規免責宣告 */}
        <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800/80 text-xs text-slate-400 space-y-2 leading-relaxed">
          <div className="flex items-center gap-1.5 font-semibold text-slate-300">
            <ShieldAlert className="w-4 h-4 text-[var(--accent-amber)]" />
            {copy.complianceTitle}
          </div>
          <p>{disclaimer}</p>
        </div>
      </div>
    </main>
  )
}
