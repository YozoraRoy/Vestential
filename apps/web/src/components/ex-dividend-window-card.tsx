'use client'

import { useEffect, useState } from 'react'
import { Info, TrendingUp } from 'lucide-react'
import type { Locale } from '@/i18n/config'

interface WindowStatItem {
  exDate: string
  cashDividend: number
  prevClose: number | null
  enoughData: boolean
  pre5Return: number | null
  post20Return: number | null
  gapFillPct: number | null
  netYieldAfterTax: number | null
}

interface WindowStatsResponse {
  symbol: string
  events: WindowStatItem[]
  summary: {
    validCount: number
    avgPre5Return: number | null
    avgPost20Return: number | null
    avgGapFillPct: number | null
    avgNetYieldAfterTax: number | null
  }
  reason?: string | null
  updatedAt?: string
}

const COPY: Record<
  Locale,
  {
    title: string
    tooltip: string
    empty: string
    colDate: string
    colPre5: string
    colPost20: string
    colGapFill: string
    colNetYield: string
    avgLabel: string
    disclaimer: string
  }
> = {
  'zh-TW': {
    title: '除權息前後表現（近 3 次：前 5 日／後 20 日）',
    tooltip: '淨殖利率已扣除券商手續費 0.1425%×2、賣出證交稅 0.3% 及二代健保補充保費 2.11%（單筆股利 ≥ 2 萬元，預設以 1 張試算；未含手續費低消與折扣）。',
    empty: '此標的無足夠歷史除息紀錄。',
    colDate: '除息日',
    colPre5: '除息前 5 日報酬',
    colPost20: '除息後 20 日報酬',
    colGapFill: '跳空回填率',
    colNetYield: '稅費後淨殖利率',
    avgLabel: '有效事件平均',
    disclaimer: '歷史統計不代表未來報酬；不含手續費低消 20 元與券商折扣。',
  },
  en: {
    title: 'Pre/Post Ex-Dividend Window Stats (Last 3 Events)',
    tooltip: 'Net yield deducts 0.1425%×2 brokerage fee, 0.3% sell tax, and 2.11% NHI surcharge when single payout ≥ NT$20,000 (1,000 shares baseline).',
    empty: 'Insufficient historical ex-dividend data for this symbol.',
    colDate: 'Ex-Date',
    colPre5: 'Pre-5D Return',
    colPost20: 'Post-20D Return',
    colGapFill: 'Gap Fill %',
    colNetYield: 'Net Yield After Tax',
    avgLabel: 'Average',
    disclaimer: 'Historical statistics do not represent future returns.',
  },
  ja: {
    title: '権利落ち前後パフォーマンス（直近3回：前5日／後20日）',
    tooltip: '税引後利回りは売買手数料 0.1425%×2、証券取引税 0.3%、健保追加保険料 2.11%（単回配当 ≥ 2万元、1,000株基準）を控除した参考値です。',
    empty: 'この銘柄の権利落ち履歴データが不足しています。',
    colDate: '権利落ち日',
    colPre5: '前5日騰落率',
    colPost20: '後20日騰落率',
    colGapFill: '窓埋め率',
    colNetYield: '税引後実質利回り',
    avgLabel: '平均',
    disclaimer: '過去の実績は将来の成果を保証するものではありません。',
  },
}

function fmtPct(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const pct = v * 100
  return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`
}

export function ExDividendWindowCard({ symbol, locale }: { symbol: string; locale: Locale }) {
  const t = COPY[locale] ?? COPY['zh-TW']
  const [data, setData] = useState<WindowStatsResponse | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const clean = symbol.trim()
    if (!clean) return
    let cancelled = false
    setLoading(true)
    fetch(`/api/dividend/window-stats?symbol=${encodeURIComponent(clean)}&limit=3`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: WindowStatsResponse | null) => {
        if (!cancelled) setData(json)
      })
      .catch(() => {
        if (!cancelled) setData(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [symbol])

  if (loading && !data) return null

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[var(--accent)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t.title}</h3>
        </div>
        <span
          className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] cursor-help"
          title={t.tooltip}
        >
          <Info className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{t.tooltip}</span>
        </span>
      </div>

      {!data || data.events.length === 0 || data.summary.validCount === 0 ? (
        <p className="text-xs text-[var(--text-muted)] py-2">{t.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
                <th className="px-3 py-2 text-left font-medium">{t.colDate}</th>
                <th className="px-3 py-2 text-right font-medium">{t.colPre5}</th>
                <th className="px-3 py-2 text-right font-medium">{t.colPost20}</th>
                <th className="px-3 py-2 text-right font-medium">{t.colGapFill}</th>
                <th className="px-3 py-2 text-right font-medium">{t.colNetYield}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)] tabular-nums">
              {data.events.map((ev) => (
                <tr key={ev.exDate}>
                  <td className="px-3 py-2 font-mono">{ev.exDate}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmtPct(ev.pre5Return)}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmtPct(ev.post20Return)}</td>
                  <td className="px-3 py-2 text-right font-mono">
                    {ev.gapFillPct != null ? `${(ev.gapFillPct * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-emerald-400">
                    {fmtPct(ev.netYieldAfterTax)}
                  </td>
                </tr>
              ))}
              <tr className="bg-[var(--bg-secondary)]/40 font-semibold">
                <td className="px-3 py-2">{t.avgLabel}</td>
                <td className="px-3 py-2 text-right font-mono">{fmtPct(data.summary.avgPre5Return)}</td>
                <td className="px-3 py-2 text-right font-mono">{fmtPct(data.summary.avgPost20Return)}</td>
                <td className="px-3 py-2 text-right font-mono">
                  {data.summary.avgGapFillPct != null ? `${(data.summary.avgGapFillPct * 100).toFixed(1)}%` : '—'}
                </td>
                <td className="px-3 py-2 text-right font-mono text-emerald-400">
                  {fmtPct(data.summary.avgNetYieldAfterTax)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[11px] text-[var(--text-muted)]">{t.disclaimer}</p>
    </section>
  )
}
