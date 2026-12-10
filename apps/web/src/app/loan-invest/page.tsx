'use client'

import { useEffect, useRef, useState } from 'react'
import { Search, Calculator, AlertTriangle, ShieldCheck, Info, Landmark } from 'lucide-react'
import { WorkspaceBackLink } from '@/components/workspace-back-link'
import { TableSkeleton } from '@/components/table-skeleton'
import { useTableTypography } from '@/lib/use-table-typography'
import { tableClass, headTrClass } from '@/lib/table-typography'
import { isTaiwanSymbol } from '@/lib/taiwan-symbol'
import { createRequestGate } from '@/lib/request-gate'
import { useI18n } from '@/i18n/LanguageProvider'
import { searchStocks, StockCandidateList, type StockCandidate } from '@/components/stock-search'
import {
  LABOR_RELIEF_LOAN_2026,
  buildAmortizationSchedule,
  buildCashflow,
  computeScenarios,
  computeDcaComparison,
  checkNhiSupplementPremium,
  type CashflowSummary,
  type ScenarioResult,
} from '@/lib/loan-invest'
import type { DcaSimulateResult } from '@/lib/dca'

const PRESET_SYMBOLS = [
  { symbol: '0050', name: '元大台灣50' },
  { symbol: '00878', name: '國泰永續高股息' },
  { symbol: '00919', name: '群益台灣精選高息' },
  { symbol: '0056', name: '元大高股息' },
  { symbol: '00929', name: '復華台灣科技優息' },
]

interface LoanMarketData {
  symbol: string
  grade: string
  gradeLabel: string
  nonDistributing: boolean
  currentPrice: number
  dataAsOf: string
  stale?: boolean
  dividends: { exDate: string; cashPerShare: number }[]
  dividendProfile: {
    months: { month: number; avgCashPerShare: number; years: number }[]
    annualAvgPerShare: number
    threeYearEstimatePerShare: number
    maxSingleCashPerShare: number
    eventCount: number
    yearsCovered: number
  }
  monthlyBars: { date: string; close: number }[]
  backtest: {
    startDate: string | null
    endDate: string | null
    threeYearReturnPct: number | null
    threeYearStart: string | null
    maxDrawdownPct: number | null
    worstWindow: { start: string; end: string; returnPct: number } | null
    barsUsed: number
  }
  fill: {
    eventCount: number
    filledCount: number
    fillRate: number | null
    avgFillDays: number | null
    medianFillDays: number | null
    score: number | null
    worstDrawdownRate: number | null
    distribution: { p25: number | null; median: number | null; p75: number | null; maxFillDays: number | null; maxDiscountDays: number | null }
    conditionalProbabilities: {
      fillWithin30Days: number | null
      fillWithin60Days: number | null
      fillWithin90Days: number | null
      fillWithin30DaysGivenFilled: number | null
      fillWithin60DaysGivenFilled: number | null
      fillWithin90DaysGivenFilled: number | null
    }
    ongoingCount: number
    latestOngoing: { exDate: string; fillRatio: number; elapsedDays: number; maxDrawdownRate: number } | null
  }
}

interface LoanResult {
  market: LoanMarketData
  shares: number
  monthlyPayment: number
  gracePayment: number
  totalInterest: number
  totalPaid: number
  cashflow: CashflowSummary
  scenarios: ScenarioResult[]
  dca: DcaSimulateResult | null
  dcaError: string | null
  nhiHit: boolean
  maxSingleDividend: number
  /** 實際貸款月數（攤還表列數；提前結清時小於期數）——動態文案用。 */
  loanMonths: number
  /** 試算當時的寬限期（月）——對照組文案用。 */
  graceMonths: number
  /** 對照組是否僅取最近 36 期（期數＞36 時截斷，頁面須揭露）。 */
  dcaTruncated: boolean
}

export default function LoanInvestPage() {
  const { dict, locale } = useI18n()
  const copy = dict.loanInvest
  const typo = useTableTypography()
  const nf = new Intl.NumberFormat(locale === 'ja' ? 'ja-JP' : locale === 'en' ? 'en-US' : 'zh-TW')
  const fmt = (n: number) => nf.format(Math.round(n))
  // #352：現價顯示小數兩位（舊寫法 Math.round 至整數，如 27.44 顯示為 27，失真約 1.6%）。
  const priceFmt = new Intl.NumberFormat(locale === 'ja' ? 'ja-JP' : locale === 'en' ? 'en-US' : 'zh-TW', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  const fmtPrice = (n: number) => priceFmt.format(n)
  const fmtPct = (n: number | null | undefined) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`)
  const fmtSigned = (n: number) => `${n < 0 ? '−' : ''}${nf.format(Math.abs(Math.round(n)))}`
  /** 文案模板填值（{n}／{m}／{g}／{g1}／{detail}）。 */
  const tpl = (s: string, vars: Record<string, number | string>) =>
    Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), s)

  const [schemeId, setSchemeId] = useState<string>('labor-relief-2026')
  const [principal, setPrincipal] = useState(100000)
  const [annualRatePct, setAnnualRatePct] = useState(2.335)
  const [termMonths, setTermMonths] = useState(36)
  const [graceMonths, setGraceMonths] = useState(6)
  const [fee, setFee] = useState(0)
  const [settleEnabled, setSettleEnabled] = useState(false)
  const [settleAt, setSettleAt] = useState(24)
  const [includeTradingCost, setIncludeTradingCost] = useState(true)
  const [symbol, setSymbol] = useState('0050')
  const [symbolInput, setSymbolInput] = useState('0050')
  const [candidates, setCandidates] = useState<StockCandidate[]>([])
  const [searching, setSearching] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<LoanResult | null>(null)
  // #356：hydration 完成前按鈕不可點——SSR 按鈕在 hydration 前沒有 handler，
  // 冷載入後立即點擊會直接遺失（輸入框仍停在 0050）。
  const [hydrated, setHydrated] = useState(false)
  // #356：請求序號閘門——重疊的 runCalc 只有最後發起者可以提交結果，
  // 首次載入的 0050（冷啟動慢）不得覆蓋使用者後點的標的。
  const calcGateRef = useRef(createRequestGate())

  const applyScheme = (id: string) => {
    setSchemeId(id)
    if (id === 'labor-relief-2026') {
      setPrincipal(Math.min(principal, LABOR_RELIEF_LOAN_2026.maxAmount))
      setAnnualRatePct(LABOR_RELIEF_LOAN_2026.annualRatePct)
      setTermMonths(LABOR_RELIEF_LOAN_2026.termMonths)
      setGraceMonths(LABOR_RELIEF_LOAN_2026.graceMonths)
      setFee(LABOR_RELIEF_LOAN_2026.fee)
    }
  }

  const runCalc = async (targetSymbol: string) => {
    const sym = targetSymbol.trim().toUpperCase()
    // #352：與後端共用 isTaiwanSymbol（4–6 碼）；舊正則 /^[0-9]{4}[A-Z]?$/ 誤擋
    // 00878／00919／00929／009816，連預設按鈕也被擋（僅 0050／0056 可用）。
    if (!isTaiwanSymbol(sym)) {
      setError(copy.invalidSymbol)
      return
    }
    // #356：取本次請求序號；後續所有 setState 前都先驗證仍為最新請求，
    // 過期請求直接丟棄，不碰 state。
    const seq = calcGateRef.current.next()
    const isLatest = () => calcGateRef.current.isLatest(seq)
    setLoading(true)
    setError(null)
    // #352：上游失敗（取數／HTTP）與參數驗證失敗分開報錯——舊寫法空 catch 一律
    // 誤報「無法取得市場資料」，連非法貸款條件也一樣。
    let market: LoanMarketData
    try {
      const res = await fetch(`/api/loan-invest?symbol=${encodeURIComponent(sym)}`)
      if (!res.ok) throw new Error('upstream')
      market = (await res.json()) as LoanMarketData
    } catch {
      if (!isLatest()) return
      setError(copy.loadFail)
      setLoading(false)
      return
    }
    try {
      const schedule = buildAmortizationSchedule({
        principal,
        annualRatePct,
        termMonths,
        graceMonths,
        fee,
        settleAtPeriod: settleEnabled ? settleAt : null,
      })
      const shares = principal / market.currentPrice
      const cashflow = buildCashflow(schedule, market.dividendProfile, shares, market.dataAsOf.slice(0, 7))
      const scenarios = computeScenarios({
        symbol: sym,
        principal,
        totalDividends: cashflow.totalDividends,
        totalInterest: schedule.totalInterest,
        fee,
        includeTradingCost,
      })
      let dca: DcaSimulateResult | null = null
      let dcaError: string | null = null
      try {
        dca = computeDcaComparison({
          symbol: sym,
          monthlyAmounts: schedule.rows.map((r) => r.payment),
          bars: market.monthlyBars,
          dividends: market.dividends,
        })
      } catch {
        dcaError = copy.dcaUnavailable
      }
      const maxSingleDividend = shares * market.dividendProfile.maxSingleCashPerShare
      if (!isLatest()) return
      setResult({
        market,
        shares,
        monthlyPayment: schedule.monthlyPayment,
        gracePayment: schedule.gracePayment,
        totalInterest: schedule.totalInterest,
        totalPaid: schedule.totalPaid,
        cashflow,
        scenarios,
        dca,
        dcaError,
        nhiHit: checkNhiSupplementPremium(maxSingleDividend).hit,
        maxSingleDividend,
        loanMonths: schedule.rows.length,
        graceMonths,
        dcaTruncated: schedule.rows.length > 36,
      })
    } catch {
      if (!isLatest()) return
      setError(copy.invalidLoan)
    } finally {
      if (isLatest()) setLoading(false)
    }
  }

  const handleSelectSymbol = (sym: string) => {
    const s = sym.trim().toUpperCase()
    setSymbol(s)
    setSymbolInput(s)
    setCandidates([])
    void runCalc(s)
  }

  const handleSearchInput = async (val: string) => {
    setSymbolInput(val)
    if (!val.trim()) {
      setCandidates([])
      return
    }
    setSearching(true)
    try {
      const list = await searchStocks(val.trim(), 'tw')
      setCandidates(list)
    } catch {
      setCandidates([])
    } finally {
      setSearching(false)
    }
  }

  // 首次載入以預設條件試算一次；同時標記 hydration 完成，按鈕才可點。
  useEffect(() => {
    setHydrated(true)
    void runCalc('0050')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const numInput =
    'w-full h-10 bg-[var(--bg-card)] border border-white/10 rounded-xl px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]'
  const labelCls = 'block text-xs font-medium text-[var(--text-secondary)] mb-1.5'
  const cardCls = 'rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5'

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <WorkspaceBackLink className="mb-4" />
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2.5 rounded-2xl bg-[var(--accent-green)]/10 border border-[var(--accent-green)]/20 text-[var(--accent-green)]">
            <Landmark className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">{copy.pageTitle}</h1>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5">{copy.pageSubtitle}</p>
            <p className="text-xs text-[var(--text-secondary)] mt-1 flex items-center gap-1">
              <Info className="w-3.5 h-3.5 shrink-0" />
              {copy.toolNote}
            </p>
          </div>
        </div>
      </div>

      {/* 輸入區 */}
      <div className={`${cardCls} mb-6`}>
        <h2 id="loan-conditions" className="text-base font-semibold mb-4">{copy.sectionLoan}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className={labelCls}>{copy.schemeLabel}</label>
            <select
              value={schemeId}
              onChange={(e) => applyScheme(e.target.value)}
              className={numInput}
            >
              <option value="labor-relief-2026">{copy.schemeLabor}</option>
              <option value="custom">{copy.schemeCustom}</option>
            </select>
            {schemeId === 'labor-relief-2026' && (
              <p className="text-xs text-[var(--text-secondary)] mt-1.5">
                {copy.schemeSource}：{LABOR_RELIEF_LOAN_2026.sourceName} · {copy.schemeVerified}{' '}
                {LABOR_RELIEF_LOAN_2026.verifiedDate}
              </p>
            )}
          </div>
          <div>
            <label className={labelCls}>{copy.amountLabel}</label>
            <input
              type="number"
              min={1000}
              max={schemeId === 'labor-relief-2026' ? LABOR_RELIEF_LOAN_2026.maxAmount : 10000000}
              step={1000}
              value={principal}
              onChange={(e) => setPrincipal(Number(e.target.value))}
              className={numInput}
            />
          </div>
          <div>
            <label className={labelCls}>{copy.rateLabel}</label>
            <input
              type="number"
              min={0}
              max={30}
              step={0.001}
              value={annualRatePct}
              onChange={(e) => setAnnualRatePct(Number(e.target.value))}
              className={numInput}
            />
          </div>
          <div>
            <label className={labelCls}>{copy.termLabel}</label>
            <input
              type="number"
              min={1}
              max={360}
              step={1}
              value={termMonths}
              onChange={(e) => setTermMonths(Number(e.target.value))}
              className={numInput}
            />
          </div>
          <div>
            <label className={labelCls}>{copy.graceLabel}</label>
            <input
              type="number"
              min={0}
              max={termMonths}
              step={1}
              value={graceMonths}
              onChange={(e) => setGraceMonths(Number(e.target.value))}
              className={numInput}
            />
          </div>
          <div>
            <label className={labelCls}>{copy.feeLabel}</label>
            <input
              type="number"
              min={0}
              step={100}
              value={fee}
              onChange={(e) => setFee(Number(e.target.value))}
              className={numInput}
            />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={settleEnabled}
              onChange={(e) => setSettleEnabled(e.target.checked)}
              className="w-4 h-4"
            />
            {copy.settleLabel}
          </label>
          {settleEnabled && (
            <label className="flex items-center gap-2 text-sm">
              {copy.settlePeriod}
              <input
                type="number"
                min={1}
                max={termMonths}
                step={1}
                value={settleAt}
                onChange={(e) => setSettleAt(Number(e.target.value))}
                className="w-20 h-9 bg-[var(--bg-card)] border border-white/10 rounded-lg px-2 text-sm focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
          )}
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={includeTradingCost}
              onChange={(e) => setIncludeTradingCost(e.target.checked)}
              className="w-4 h-4"
            />
            {copy.tradingCostLabel}
          </label>
        </div>
        {schemeId === 'labor-relief-2026' && (
          <p className="text-xs text-[var(--text-secondary)] mt-2">{copy.settleFreeNote}</p>
        )}

        <div className="mt-5">
          <label className={labelCls}>{copy.symbolLabel}</label>
          <div className="flex flex-col sm:flex-row gap-2.5 max-w-xl">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={symbolInput}
                onChange={(e) => void handleSearchInput(e.target.value)}
                placeholder={copy.symbolPlaceholder}
                aria-label={copy.symbolPlaceholder}
                className="w-full h-10 bg-[var(--bg-card)] border border-white/10 rounded-xl pl-10 pr-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:outline-none focus:border-[var(--accent)]"
              />
              {(candidates.length > 0 || searching) && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl bg-[var(--bg-card)] border border-white/10 shadow-2xl overflow-hidden">
                  <StockCandidateList candidates={candidates} loading={searching} onPick={(c) => handleSelectSymbol(c.symbol)} layout="stack" />
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => void runCalc(symbolInput)}
              disabled={!hydrated || loading || !symbolInput.trim()}
              className="h-10 px-5 rounded-xl bg-[var(--accent)] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50 transition shrink-0 whitespace-nowrap flex items-center gap-2"
            >
              <Calculator className="w-4 h-4" />
              {loading ? copy.calculating : copy.calcBtn}
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-[var(--text-secondary)] mr-1">{copy.quickPicks}：</span>
            {PRESET_SYMBOLS.map((item) => (
              <button
                key={item.symbol}
                type="button"
                onClick={() => handleSelectSymbol(item.symbol)}
                disabled={!hydrated}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition border ${
                  symbol === item.symbol
                    ? 'bg-[var(--accent-green)]/20 text-[var(--accent-green)] border-[var(--accent-green)]/40'
                    : 'bg-white/5 text-[var(--text-secondary)] border-white/10 hover:bg-white/10'
                }`}
              >
                {item.symbol} {item.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-[var(--accent-red)]/30 bg-[var(--accent-red)]/10 text-[var(--accent-red)] text-sm px-4 py-3 mb-6 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {loading && !result && !error && <TableSkeleton message={copy.calculating} />}
      {!loading && !result && !error && (
        <p className="text-sm text-[var(--text-secondary)]">{copy.noResult}</p>
      )}

      {result && (
        <div className="space-y-6">
          {result.market.nonDistributing && (
            <div className="rounded-xl border border-[var(--accent-amber)]/30 bg-[var(--accent-amber)]/10 text-[var(--accent-amber)] text-sm px-4 py-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">{copy.nonDistTitle}</p>
                <p className="mt-0.5 opacity-90">{tpl(copy.nonDistBody, { n: result.loanMonths })}</p>
              </div>
            </div>
          )}

          {/* 摘要 */}
          <section className={cardCls} aria-labelledby="loan-result">
            <h2 id="loan-result" className="text-base font-semibold mb-1">{copy.resultTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mb-4">
              {result.market.symbol} · {copy.currentPrice} {fmtPrice(result.market.currentPrice)} · {copy.dataAsOf}{' '}
              {result.market.dataAsOf}
            </p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-[var(--text-secondary)]">{copy.monthlyPayment}</p>
                <p className="text-lg font-bold mt-0.5">{fmt(result.monthlyPayment)}</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {copy.gracePayment} {fmt(result.gracePayment)}
                </p>
              </div>
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-[var(--text-secondary)]">{copy.worstNoDividend}</p>
                <p className="text-lg font-bold mt-0.5">{fmt(result.cashflow.worstNoDividendMonthOutOfPocket)}</p>
              </div>
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-[var(--text-secondary)]">{tpl(copy.totalOutOfPocket, { n: result.loanMonths })}</p>
                <p className="text-lg font-bold mt-0.5">{fmt(result.cashflow.totalOutOfPocket)}</p>
              </div>
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-[var(--text-secondary)]">{copy.totalInterest}</p>
                <p className="text-lg font-bold mt-0.5">{fmt(result.totalInterest)}</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {copy.totalPaid} {fmt(result.totalPaid)}
                </p>
              </div>
            </div>
          </section>

          {/* 三情境 */}
          <section className={cardCls} aria-labelledby="loan-scenarios">
            <h2 id="loan-scenarios" className="text-base font-semibold">{copy.scenarioTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 mb-3">{copy.scenarioNote}</p>
            <div className="overflow-x-auto">
              <table className={tableClass(typo, 'w-full min-w-[640px] tabular-nums')}>
                <thead>
                  <tr className={headTrClass(typo, 'text-left text-[var(--text-secondary)] border-b border-white/10')}>
                    <th className="py-2 pr-2">{copy.colChange}</th>
                    <th className="py-2 pr-2 text-right">{copy.colEndValue}</th>
                    <th className="py-2 pr-2 text-right">{copy.colTotalDiv}</th>
                    <th className="py-2 pr-2 text-right">{copy.colInterest}</th>
                    <th className="py-2 pr-2 text-right">{copy.colFee}</th>
                    <th className="py-2 pr-2 text-right">{copy.colTradingCost}</th>
                    <th className="py-2 text-right">{copy.colNetPnl}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.scenarios.map((s) => (
                    <tr key={s.changePct} className="border-b border-white/5">
                      <td className="py-2 pr-2 font-medium">{fmtSigned(s.changePct)}%</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.endMarketValue)}</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.totalDividends)}</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.totalInterest)}</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.fee)}</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.tradingCost)}</td>
                      <td className={`py-2 text-right font-bold ${s.netPnl >= 0 ? 'text-[var(--accent-green)]' : 'text-[var(--accent-red)]'}`}>
                        {fmtSigned(s.netPnl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-[var(--accent-amber)]/90 mt-3 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              {copy.scenarioDownNote}
            </p>
          </section>

          {/* 對照組 */}
          <section className={cardCls} aria-labelledby="loan-dca">
            <h2 id="loan-dca" className="text-base font-semibold">{copy.dcaTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 mb-3">
              {tpl(copy.dcaNote, {
                m: result.dca?.nMonths ?? Math.min(result.loanMonths, 36),
                detail:
                  result.graceMonths > 0
                    ? tpl(copy.dcaGraceDetail, { g: result.graceMonths, g1: result.graceMonths + 1 })
                    : copy.dcaNoGraceDetail,
              })}
            </p>
            {result.dcaTruncated && (
              <p className="text-xs text-[var(--accent-amber)]/90 mt-1 mb-3">{copy.dcaTruncated}</p>
            )}
            {result.dca ? (
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-sm">
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaInvested}</p>
                  <p className="text-base font-bold mt-0.5">{fmt(result.dca.invested)}</p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaTotal}</p>
                  <p className="text-base font-bold mt-0.5">{fmt(result.dca.totalValue)}</p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaNet}</p>
                  <p className="text-base font-bold mt-0.5">{fmt(result.dca.netTotal)}</p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaReturn}</p>
                  <p className={`text-base font-bold mt-0.5 ${result.dca.totalReturnPct >= 0 ? 'text-[var(--accent-green)]' : 'text-[var(--accent-red)]'}`}>
                    {fmtPct(result.dca.totalReturnPct)}
                  </p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaDrawdown}</p>
                  <p className="text-base font-bold mt-0.5">{fmtPct(result.dca.maxDrawdownPct)}</p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {result.dca.nMonths} {copy.monthsUnit}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">{result.dcaError ?? copy.loadFail}</p>
            )}
          </section>

          {/* 回測＋填息 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className={cardCls} aria-labelledby="loan-backtest">
              <h2 id="loan-backtest" className="text-base font-semibold mb-3">{copy.backtestTitle}</h2>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.backtest3y}</dt>
                  <dd className="font-bold">{fmtPct(result.market.backtest.threeYearReturnPct)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.backtestMdd}</dt>
                  <dd className="font-bold">{fmtPct(result.market.backtest.maxDrawdownPct)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.backtestWorst}</dt>
                  <dd className="font-bold text-right">
                    {result.market.backtest.worstWindow
                      ? `${result.market.backtest.worstWindow.start} ~ ${result.market.backtest.worstWindow.end}：${fmtPct(result.market.backtest.worstWindow.returnPct)}`
                      : '—'}
                  </dd>
                </div>
              </dl>
            </section>
            <section className={cardCls} aria-labelledby="loan-fill">
              <h2 id="loan-fill" className="text-base font-semibold mb-3">{copy.fillTitle}</h2>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillRate}</dt>
                  <dd className="font-bold">
                    {result.market.fill.fillRate != null ? `${(result.market.fill.fillRate * 100).toFixed(1)}%` : '—'}（
                    {result.market.fill.filledCount}/{result.market.fill.eventCount}）
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillAvg}</dt>
                  <dd className="font-bold">
                    {result.market.fill.avgFillDays != null ? `${result.market.fill.avgFillDays.toFixed(1)} ${copy.daysUnit}` : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillDist}</dt>
                  <dd className="font-bold">
                    {result.market.fill.distribution.p25 ?? '—'}／{result.market.fill.distribution.median ?? '—'}／
                    {result.market.fill.distribution.p75 ?? '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillWorstDd}</dt>
                  <dd className="font-bold">{fmtPct(result.market.fill.worstDrawdownRate)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillOngoing}</dt>
                  <dd className="font-bold">
                    {result.market.fill.ongoingCount} {copy.eventsUnit}
                  </dd>
                </div>
              </dl>
            </section>
          </div>

          {/* 每月現金流 */}
          <section className={cardCls} aria-labelledby="loan-cashflow">
            <h2 id="loan-cashflow" className="text-base font-semibold">{copy.cashflowTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 mb-3">{copy.cashflowNote}</p>
            <div className="overflow-auto max-h-96">
              <table className={tableClass(typo, 'w-full min-w-[560px] tabular-nums')}>
                <thead className="sticky top-0 bg-[var(--bg-card)]">
                  <tr className={headTrClass(typo, 'text-left text-[var(--text-secondary)] border-b border-white/10')}>
                    <th className="py-2 pr-2">{copy.colPeriod}</th>
                    <th className="py-2 pr-2">{copy.colMonth}</th>
                    <th className="py-2 pr-2 text-right">{copy.colPayment}</th>
                    <th className="py-2 pr-2 text-right">{copy.colDividend}</th>
                    <th className="py-2 text-right">{copy.colOutOfPocket}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.cashflow.rows.map((r) => (
                    <tr key={r.period} className="border-b border-white/5">
                      <td className="py-1.5 pr-2">{r.period}</td>
                      <td className="py-1.5 pr-2">{r.yearMonth}</td>
                      <td className="py-1.5 pr-2 text-right">{fmt(r.payment)}</td>
                      <td className="py-1.5 pr-2 text-right">{r.dividend > 0 ? fmt(r.dividend) : '—'}</td>
                      <td className={`py-1.5 text-right font-medium ${r.outOfPocket < 0 ? 'text-[var(--accent-green)]' : ''}`}>
                        {fmtSigned(r.outOfPocket)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* NHI 提醒 */}
          {result.nhiHit && (
            <div className="rounded-xl border border-[var(--accent-amber)]/30 bg-[var(--accent-amber)]/10 text-[var(--accent-amber)] text-sm px-4 py-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">{copy.nhiTitle}</p>
                <p className="mt-0.5 opacity-90">{copy.nhiBody}</p>
              </div>
            </div>
          )}

          {/* 風險＋免責＋來源 */}
          <section className={cardCls} aria-labelledby="loan-risk">
            <h2 id="loan-risk" className="text-base font-semibold mb-3 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[var(--accent-green)]" />
              {copy.riskTitle}
            </h2>
            <ul className="space-y-2 text-sm text-[var(--text-secondary)] list-disc pl-5">
              <li>{copy.riskFloating}</li>
              <li>{copy.riskPension}</li>
              <li>{copy.riskDividend}</li>
            </ul>
            <h3 className="text-sm font-semibold mt-5 mb-2">{copy.disclaimerTitle}</h3>
            <ol className="space-y-1.5 text-sm text-[var(--text-secondary)] list-decimal pl-5">
              <li>{copy.disclaimer1}</li>
              <li>{copy.disclaimer2}</li>
              <li>{copy.disclaimer3}</li>
              <li>{copy.disclaimer4}</li>
            </ol>
            <h3 className="text-sm font-semibold mt-5 mb-2">{copy.sourceTitle}</h3>
            <p className="text-sm text-[var(--text-secondary)]">
              <a
                href={LABOR_RELIEF_LOAN_2026.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--accent)] hover:underline"
              >
                {copy.applyLink}
              </a>{' '}
              · {LABOR_RELIEF_LOAN_2026.sourceName} · {copy.schemeVerified} {LABOR_RELIEF_LOAN_2026.verifiedDate}
            </p>
            <p className="text-sm text-[var(--text-secondary)] mt-2">{copy.sourceMarket}</p>
            <p className="text-sm mt-2">
              <a href="/terms" className="text-[var(--accent)] hover:underline">
                {copy.termsLink}
              </a>
            </p>
          </section>
        </div>
      )}
    </div>
  )
}
