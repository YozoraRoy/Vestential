'use client'

/**
 * 集保籌碼健檢卡（Issue #293）：呼叫 /api/stocks/[symbol]/tdcc-chips，
 * 展示最新一週千張大戶／中實戶／散戶持股比與週變化、四象限持股結構標籤、
 * 大戶連續增減持週數與 4／12 週趨勢折線（大戶 vs 散戶）。
 * 定位為「持股結構健檢」資訊（週頻期末統計），非進出訊號；
 * 歷史不足時顯示累積中降級態，無資料時優雅降級。
 */
import { useEffect, useState } from 'react'
import { useI18n } from '@/i18n/LanguageProvider'
import type { ChipQuadrant, TdccAlertLight, TdccDataStatus, TdccWeeklyMetric } from '@/lib/tdcc-chips'

interface TdccMetrics extends TdccWeeklyMetric {
  bigHolderStreak: number
  quadrant: ChipQuadrant | null
  weekCount: number
  isSufficientData: boolean
  dataStatus: TdccDataStatus
  alertLight: TdccAlertLight
}

interface ApiResponse {
  symbol: string
  weeks: number
  metrics: TdccMetrics | null
  history: TdccWeeklyMetric[]
}

const QUADRANT_COLOR: Record<ChipQuadrant, string> = {
  ACCUMULATION: '#15803d',
  DISTRIBUTION: '#b91c1c',
  TURNOVER: '#a16207',
  NEUTRAL: '#6b7280',
}

const ALERT_LIGHT_COLOR: Record<TdccAlertLight, string> = {
  green: '#15803d',
  yellow: '#a16207',
  red: '#b91c1c',
  gray: '#6b7280',
}

type RangeWeeks = 4 | 12 | 24

function fmtPct(n: number): string {
  return `${n.toFixed(2)}%`
}

function fmtDelta(pp: number | null): string {
  if (pp == null) return '—'
  if (pp === 0) return '±0.00pp'
  return `${pp > 0 ? '▲' : '▼'} ${Math.abs(pp).toFixed(2)}pp`
}

/** 雙線迷你趨勢圖（大戶 vs 散戶）：純 SVG，無圖表函式庫。 */
function TrendChart({ history, bigLabel, retailLabel }: { history: TdccWeeklyMetric[]; bigLabel: string; retailLabel: string }) {
  const W = 600
  const H = 180
  const PAD = { l: 6, r: 6, t: 12, b: 20 }
  const iw = W - PAD.l - PAD.r
  const ih = H - PAD.t - PAD.b
  const values = history.flatMap((h) => [h.bigHolderRatio, h.retailRatio])
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (max - min < 1) {
    max += 0.5
    min -= 0.5
  }
  const padY = (max - min) * 0.1
  min -= padY
  max += padY
  const x = (i: number) => PAD.l + (history.length <= 1 ? iw / 2 : (i / (history.length - 1)) * iw)
  const y = (v: number) => PAD.t + (1 - (v - min) / (max - min)) * ih
  const line = (key: 'bigHolderRatio' | 'retailRatio') =>
    history.map((h, i) => `${x(i).toFixed(1)},${y(h[key]).toFixed(1)}`).join(' ')

  return (
    <div>
      <div className="mb-1 flex gap-4 text-xs text-[var(--text-secondary)]">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4" style={{ backgroundColor: 'var(--accent)' }} />
          {bigLabel}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 bg-gray-400" />
          {retailLabel}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${bigLabel} / ${retailLabel}`}>
        <polyline points={line('bigHolderRatio')} fill="none" stroke="var(--accent)" strokeWidth="2" />
        <polyline points={line('retailRatio')} fill="none" stroke="#9ca3af" strokeWidth="2" />
        {history.map((h, i) => (
          <g key={h.dataDate}>
            <circle cx={x(i)} cy={y(h.bigHolderRatio)} r="2.5" fill="var(--accent)" />
            <circle cx={x(i)} cy={y(h.retailRatio)} r="2.5" fill="#9ca3af" />
          </g>
        ))}
        {history.length > 0 && (
          <>
            <text x={PAD.l} y={H - 4} fontSize="11" fill="var(--text-secondary)">
              {history[0]!.dataDate}
            </text>
            <text x={W - PAD.r} y={H - 4} fontSize="11" textAnchor="end" fill="var(--text-secondary)">
              {history[history.length - 1]!.dataDate}
            </text>
          </>
        )}
      </svg>
    </div>
  )
}

export function TdccChipRadarCard({ symbol }: { symbol: string }) {
  const { dict } = useI18n()
  const t = dict.tdccChips
  const [range, setRange] = useState<RangeWeeks>(12)
  const [metrics, setMetrics] = useState<TdccMetrics | null>(null)
  const [history, setHistory] = useState<TdccWeeklyMetric[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`/api/stocks/${encodeURIComponent(symbol)}/tdcc-chips?weeks=24`)
      .then((r) => (r.ok ? (r.json() as Promise<ApiResponse>) : null))
      .then((json) => {
        if (!cancelled) {
          setMetrics(json?.metrics ?? null)
          setHistory(json?.history ?? [])
          setLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMetrics(null)
          setHistory([])
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [symbol])

  const toggleBtn = (active: boolean) =>
    `rounded-full border px-2.5 py-1 ${
      active
        ? 'border-[var(--accent)] text-[var(--accent)] font-medium'
        : 'border-[var(--border)] text-[var(--text-secondary)]'
    }`

  const visible = history.slice(-range)
  const quadrantKey = metrics?.quadrant
    ? (({
        ACCUMULATION: 'quadrantAccumulation',
        DISTRIBUTION: 'quadrantDistribution',
        TURNOVER: 'quadrantTurnover',
        NEUTRAL: 'quadrantNeutral',
      } as const)[metrics.quadrant])
    : null
  const quadrantDescKey = metrics?.quadrant
    ? (({
        ACCUMULATION: 'quadrantAccumulationDesc',
        DISTRIBUTION: 'quadrantDistributionDesc',
        TURNOVER: 'quadrantTurnoverDesc',
        NEUTRAL: 'quadrantNeutralDesc',
      } as const)[metrics.quadrant])
    : null
  const td = t as unknown as Record<string, string>
  const streak = metrics?.bigHolderStreak ?? 0

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.title}</h2>
        <div className="flex gap-1 text-xs">
          {(
            [
              [24, t.range24w],
              [12, t.range12w],
              [4, t.range4w],
            ] as [RangeWeeks, string][]
          ).map(([w, label]) => (
            <button key={w} type="button" onClick={() => setRange(w)} className={toggleBtn(range === w)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="mt-4 animate-pulse" aria-label={t.loading}>
          <div className="h-8 w-56 rounded bg-[var(--border)]/50" />
          <div className="mt-3 grid grid-cols-3 gap-3">
            <div className="h-12 rounded bg-[var(--border)]/40" />
            <div className="h-12 rounded bg-[var(--border)]/40" />
            <div className="h-12 rounded bg-[var(--border)]/40" />
          </div>
          <div className="mt-3 h-32 rounded bg-[var(--border)]/30" />
        </div>
      ) : !metrics ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">{t.noData}</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-primary)]">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: ALERT_LIGHT_COLOR[metrics.alertLight] }}
              />
              {
                (
                  {
                    green: t.alertGreen,
                    yellow: t.alertYellow,
                    red: t.alertRed,
                    gray: t.alertGray,
                  } as const
                )[metrics.alertLight]
              }
            </span>
            {quadrantKey && metrics.quadrant && (
              <span
                className="rounded-full px-2.5 py-0.5 text-xs font-medium text-white"
                style={{ backgroundColor: QUADRANT_COLOR[metrics.quadrant] }}
              >
                {td[quadrantKey]}
              </span>
            )}
            {streak > 0 && (
              <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800">
                {t.streakUpLabel} {streak} {t.weeksUnit}
              </span>
            )}
            {streak < 0 && (
              <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800">
                {t.streakDownLabel} {Math.abs(streak)} {t.weeksUnit}
              </span>
            )}
            {streak === 0 && (
              <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">
                {t.streakFlatLabel}
              </span>
            )}
            <span className="text-xs text-[var(--text-secondary)]">
              {t.latestWeekLabel}：{metrics.dataDate}
            </span>
          </div>
          {quadrantDescKey && <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">{td[quadrantDescKey]}</p>}

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <p className="text-xs text-[var(--text-secondary)]">{t.bigHolderLabel}</p>
              <p className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text-primary)]">{fmtPct(metrics.bigHolderRatio)}</p>
              <p className="text-xs tabular-nums text-[var(--text-secondary)]">{fmtDelta(metrics.bigHolderDeltaPp)}</p>
            </div>
            <div>
              <p className="text-xs text-[var(--text-secondary)]">{t.midHolderLabel}</p>
              <p className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text-primary)]">{fmtPct(metrics.midHolderRatio)}</p>
            </div>
            <div>
              <p className="text-xs text-[var(--text-secondary)]">{t.retailLabel}</p>
              <p className="mt-0.5 text-2xl font-bold tabular-nums text-[var(--text-primary)]">{fmtPct(metrics.retailRatio)}</p>
              <p className="text-xs tabular-nums text-[var(--text-secondary)]">{fmtDelta(metrics.retailDeltaPp)}</p>
            </div>
          </div>

          {visible.length >= 2 ? (
            <div className="mt-4">
              <TrendChart history={visible} bigLabel={t.chartBigLegend} retailLabel={t.chartRetailLegend} />
            </div>
          ) : null}

          {!metrics.isSufficientData && (
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              {t.accumulatingNote}（{metrics.weekCount} {t.weeksUnit}）
            </p>
          )}

          <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
            {t.sourceNote}。{t.disclaimer}
          </p>
        </>
      )}
    </section>
  )
}
