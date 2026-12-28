'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import type { HoldingSignal } from '@/lib/portfolio-signals'
import { SIGNAL_LABEL_ZH } from '@/lib/portfolio-signals'
import { useTableTypography } from '@/lib/use-table-typography'
import { tableClass, headTrClass } from '@/lib/table-typography'

type Locale = 'zh-TW' | 'en' | 'ja'

const COPY = {
  'zh-TW': {
    title: 'AI 持股訊號', loading: '載入持股訊號…', empty: '尚無持股，先於持股總覽新增台股或美股持股。',
    symbol: '標的', price: '現價', pnl: '損益%', weight: '權重', score: '偏多偏空', label: '狀態',
    range: '歷史估值參考區間', pe: '本益比', ai: 'AI 解讀', aiRunning: 'AI 解讀中…', retry: '重新分析',
    stale: '結果已過期（逾 7 天或價格變動逾 10%），可重新分析', cached: '已保存結果（不扣額度）',
    disclaimer: '統計方法：估值 40%（PE/PEG/PB 與歷史百分位）＋趨勢 35%（均線/報酬/52週位置）＋體質 25%（不含估值維度）。歷史估值參考區間非分析師目標價；本頁為客觀狀態檢視，非投資建議。覆蓋：上市台股有 TWSE BWIBBU 近 18 個月歷史區間，上櫃與美股為靜態估值對照。',
    terms: '服務條款', cost: '成本', concentration: '集中警示', coverage: '覆蓋',
    bullish: '偏多理由', bearish: '偏空理由', risks: '風險', watch: '觀察點',
    loginHint: 'AI 解讀需登入（一般每日 1 次／管理者無限）',
  },
  en: {
    title: 'AI Holding Signals', loading: 'Loading signals…', empty: 'No holdings yet. Add Taiwan or US holdings first.',
    symbol: 'Symbol', price: 'Price', pnl: 'P&L %', weight: 'Weight', score: 'Bull/Bear', label: 'State',
    range: 'Historical valuation range', pe: 'P/E', ai: 'AI Read', aiRunning: 'Analyzing…', retry: 'Re-analyze',
    stale: 'Result is stale (>7 days or price moved >10%)', cached: 'Saved result (no quota used)',
    disclaimer: 'Method: valuation 40% + trend 35% + quality 25% (excl. valuation). Historical valuation range is not an analyst target price; not investment advice. TW listed stocks use TWSE BWIBBU 18-month history; OTC/US use static valuation.',
    terms: 'Terms', cost: 'Cost', concentration: 'Concentration', coverage: 'Coverage',
    bullish: 'Bullish points', bearish: 'Bearish points', risks: 'Risks', watch: 'Watch points',
    loginHint: 'AI read requires sign-in (regular 1/day, admins unlimited)',
  },
  ja: {
    title: 'AI 保有銘柄シグナル', loading: '読み込み中…', empty: '保有銘柄がありません。',
    symbol: '銘柄', price: '現在値', pnl: '損益%', weight: '比率', score: '強弱', label: '状態',
    range: '過去バリュエーション参考レンジ', pe: 'PER', ai: 'AI 解釈', aiRunning: '分析中…', retry: '再分析',
    stale: '結果は古くなっています', cached: '保存済み結果（枠消費なし）',
    disclaimer: '算出方法：バリュエーション40%＋トレンド35%＋体質25%。参考レンジはアナリスト目標株価ではなく、投資助言ではありません。',
    terms: '利用規約', cost: '取得単価', concentration: '集中警告', coverage: 'カバー率',
    bullish: '強気材料', bearish: '弱気材料', risks: 'リスク', watch: '注目点',
    loginHint: 'AI解釈はログイン必須（一般1日1回／管理者は無制限）',
  },
} as const

interface AiState {
  result: {
    summary: string; bullishPoints: string[]; bearishPoints: string[]
    risks: string[]; watchPoints: string[]; source: string; generatedAt: string
  }
  cached: boolean
  stale: boolean
}

function fmt(v: number | null | undefined, digits = 1): string {
  return v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

function scoreColor(score: number | null): string {
  if (score == null) return 'text-[var(--text-secondary)]'
  if (score >= 20) return 'text-emerald-400'
  if (score <= -20) return 'text-red-400'
  return 'text-[var(--text-primary)]'
}

function PriceChart({ signal, costLabel }: { signal: HoldingSignal; costLabel: string }) {
  const [years, setYears] = useState<1 | 3 | 5>(3)
  const points = useMemo(() => {
    const cutoff = Date.now() - years * 365 * 86_400_000
    return signal.history.filter((p) => new Date(p.date).getTime() >= cutoff)
  }, [signal.history, years])
  if (points.length < 2) return <p className="text-xs text-[var(--text-secondary)]">—</p>
  const values = points.map((p) => p.close)
  const extras = [signal.cost, signal.valuationRange?.low, signal.valuationRange?.high]
    .filter((v): v is number => v != null && v > 0)
  const min = Math.min(...values, ...extras)
  const max = Math.max(...values, ...extras)
  const pad = (max - min) * 0.05 || 1
  const W = 640, H = 180
  const x = (i: number) => (i / (points.length - 1)) * W
  const y = (v: number) => H - ((v - (min - pad)) / ((max + pad) - (min - pad))) * H
  const line = points.map((p, i) => `${x(i)},${y(p.close)}`).join(' ')
  return (
    <div>
      <div className="mb-2 flex gap-1">
        {([1, 3, 5] as const).map((yr) => (
          <button key={yr} type="button" onClick={() => setYears(yr)}
            className={`rounded px-2 py-0.5 text-xs ${years === yr ? 'bg-[var(--accent)] text-white' : 'bg-white/5 text-[var(--text-secondary)]'}`}>
            {yr}Y
          </button>
        ))}
        <span className="ml-2 text-xs text-[var(--text-secondary)]">
          {points[0]?.date} ~ {points[points.length - 1]?.date} · {costLabel} {fmt(signal.cost, 2)}
          {signal.valuationRange ? ` · ${signal.valuationRange.basis} ${fmt(signal.valuationRange.low, 0)}–${fmt(signal.valuationRange.high, 0)}` : ''}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${signal.symbol} price history`}>
        {signal.valuationRange && (
          <rect x={0} width={W} y={y(signal.valuationRange.high)}
            height={Math.max(1, y(signal.valuationRange.low) - y(signal.valuationRange.high))}
            fill="rgba(52,211,153,0.12)" />
        )}
        {signal.cost > 0 && (
          <line x1={0} x2={W} y1={y(signal.cost)} y2={y(signal.cost)} stroke="#f59e0b" strokeDasharray="5 4" />
        )}
        <polyline points={line} fill="none" stroke="#38bdf8" strokeWidth="1.8" />
      </svg>
    </div>
  )
}

export function PortfolioSignalsPanel({ locale }: { locale: Locale }) {
  const t = COPY[locale] ?? COPY['zh-TW']
  const typo = useTableTypography()
  const [signals, setSignals] = useState<HoldingSignal[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [sortAsc, setSortAsc] = useState(false)
  const [aiByKey, setAiByKey] = useState<Record<string, AiState>>({})
  const [aiLoading, setAiLoading] = useState<string | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/portfolio/signals', { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => null)
        if (!res.ok) throw new Error(data?.error ?? 'load failed')
        if (!cancelled) setSignals(data.signals ?? [])
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'load failed') })
    return () => { cancelled = true }
  }, [])

  const sorted = useMemo(() => {
    const arr = [...(signals ?? [])]
    arr.sort((a, b) => {
      const av = a.score ?? -999, bv = b.score ?? -999
      return sortAsc ? av - bv : bv - av
    })
    return arr
  }, [signals, sortAsc])

  const runAi = useCallback(async (s: HoldingSignal, force = false) => {
    const key = `${s.market}:${s.symbol}`
    setAiLoading(key); setAiError(null)
    try {
      const res = await fetch('/api/portfolio/signals/analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: s.market, symbol: s.symbol, force }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? 'AI failed')
      setAiByKey((prev) => ({ ...prev, [key]: { result: data.result, cached: !!data.cached, stale: !!data.stale } }))
      window.dispatchEvent(new Event('quota-updated'))
    } catch (e) {
      setAiError(e instanceof Error ? e.message : 'AI failed')
    } finally {
      setAiLoading(null)
    }
  }, [])

  if (error) return <p className="text-sm text-red-400">{error}</p>
  if (signals == null) return <p aria-busy="true" aria-live="polite" className="text-sm text-[var(--text-secondary)]">{t.loading}</p>
  if (signals.length === 0) return <p className="text-sm text-[var(--text-secondary)]">{t.empty}</p>

  return (
    <div>
      <div className="overflow-x-auto">
        <table className={tableClass(typo, 'w-full min-w-[760px]')}>
          <thead>
            <tr className={headTrClass(typo, 'border-b border-white/10 text-left')}>
              <th className="px-3 py-2">{t.symbol}</th>
              <th className="px-3 py-2 text-right">{t.price}</th>
              <th className="px-3 py-2 text-right">{t.pnl}</th>
              <th className="px-3 py-2 text-right">{t.weight}</th>
              <th className="px-3 py-2 text-right" aria-sort={sortAsc ? 'ascending' : 'descending'}>
                <button type="button" onClick={() => setSortAsc((v) => !v)}>{t.score} {sortAsc ? '▲' : '▼'}</button>
              </th>
              <th className="px-3 py-2">{t.label}</th>
              <th className="px-3 py-2 text-right">{t.range}</th>
              <th className="px-3 py-2 text-right">{t.pe}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {sorted.map((s) => {
              const key = `${s.market}:${s.symbol}`
              const ai = aiByKey[key]
              return (
                <Fragment key={key}>
                  <tr className="border-b border-white/5 tabular-nums">
                    <td className="px-3 py-2">
                      <button type="button" className="font-medium hover:underline"
                        onClick={() => setExpanded(expanded === key ? null : key)}>
                        {s.symbol}{s.symbolName ? ` ${s.symbolName}` : ''}
                      </button>
                      <span className="ml-1 text-xs text-[var(--text-secondary)]">{s.market.toUpperCase()}</span>
                      {s.concentrationWarning && <span className="ml-1 text-xs text-amber-400">{t.concentration}</span>}
                    </td>
                    <td className="px-3 py-2 text-right">{fmt(s.currentPrice, 2)}</td>
                    <td className={`px-3 py-2 text-right ${s.unrealizedPnlPct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{fmt(s.unrealizedPnlPct)}%</td>
                    <td className="px-3 py-2 text-right">{s.weightPct == null ? '—' : `${fmt(s.weightPct)}%`}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${scoreColor(s.score)}`}>{s.score ?? '—'}</td>
                    <td className="px-3 py-2">{locale === 'zh-TW' ? SIGNAL_LABEL_ZH[s.label] : s.label}</td>
                    <td className="px-3 py-2 text-right">
                      {s.valuationRange
                        ? `${fmt(s.valuationRange.low, 0)} / ${fmt(s.valuationRange.mid, 0)} / ${fmt(s.valuationRange.high, 0)}`
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">{fmt(s.metrics.pe)}{s.metrics.forwardPe != null ? ` / F${fmt(s.metrics.forwardPe)}` : ''}</td>
                    <td className="px-3 py-2 text-right">
                      <button type="button" disabled={aiLoading === key}
                        onClick={() => { setExpanded(key); void runAi(s) }}
                        className="rounded-lg bg-[var(--accent)] px-3 py-1 text-xs text-white disabled:opacity-50">
                        {aiLoading === key ? t.aiRunning : t.ai}
                      </button>
                    </td>
                  </tr>
                  {expanded === key && (
                    <tr key={`${key}-detail`} className="border-b border-white/10 bg-white/[0.02]">
                      <td colSpan={9} className="px-3 py-3">
                        <div className="grid gap-4 lg:grid-cols-2">
                          <PriceChart signal={s} costLabel={t.cost} />
                          <div className="space-y-2 text-[13px]">
                            <p className="text-[var(--text-secondary)]">
                              {t.coverage} {s.coveragePct}% · MA20 {fmt(s.metrics.ma20, 0)} · MA60 {fmt(s.metrics.ma60, 0)} · MA240 {fmt(s.metrics.ma240, 0)}
                              {' '}· 3M {fmt(s.metrics.return3mPct)}% · 6M {fmt(s.metrics.return6mPct)}% · 12M {fmt(s.metrics.return12mPct)}%
                              {' '}· PEG {fmt(s.metrics.peg, 2)} · PB {fmt(s.metrics.pb, 2)} · Yield {fmt(s.metrics.dividendYieldPct, 2)}%
                            </p>
                            {s.dimensions.map((d) => (
                              <p key={d.key}><span className="font-medium">{d.key}</span> {d.score ?? '—'}（{d.weight}%）{d.notes.length ? `：${d.notes.join('；')}` : ''}</p>
                            ))}
                            {s.etfCards && (
                              <p>ETF: trend {s.etfCards.trendScore ?? '—'} · yield {fmt(s.etfCards.dividendYieldPct, 2)}% · drawdown {fmt(s.etfCards.drawdownFrom52wHighPct)}%</p>
                            )}
                            {s.valuationRange
                              ? <p>{s.valuationRange.formula}（{s.valuationRange.sampleNote}，n={s.valuationRange.sampleCount}）</p>
                              : s.valuationRangeNote ? <p className="text-[var(--text-secondary)]">{s.valuationRangeNote}</p> : null}
                            {s.dataNotes.map((n) => <p key={n} className="text-[var(--text-secondary)]">{n}</p>)}
                            <p className="text-xs text-[var(--text-secondary)]">{t.loginHint}</p>
                            {aiError && <p className="text-red-400">{aiError}</p>}
                            {ai && (
                              <div className="rounded-xl border border-white/10 p-3">
                                <p>{ai.result.summary}</p>
                                {ai.cached && <p className="mt-1 text-xs text-[var(--text-secondary)]">{t.cached}</p>}
                                {ai.stale && (
                                  <button type="button" onClick={() => void runAi(s, true)}
                                    className="mt-2 rounded bg-white/10 px-2 py-1 text-xs">{t.stale} · {t.retry}</button>
                                )}
                                {([['bullish', ai.result.bullishPoints], ['bearish', ai.result.bearishPoints],
                                   ['risks', ai.result.risks], ['watch', ai.result.watchPoints]] as const).map(([k, items]) =>
                                  items.length > 0 && (
                                    <div key={k} className="mt-2">
                                      <p className="font-medium">{t[k]}</p>
                                      <ul className="list-disc pl-5">{items.map((x) => <li key={x}>{x}</li>)}</ul>
                                    </div>
                                  ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-[var(--text-secondary)]">
        {t.disclaimer}{' '}
        <Link href={locale === 'zh-TW' ? '/terms' : `/${locale}/terms`} className="underline">{t.terms}</Link>
      </p>
    </div>
  )
}
