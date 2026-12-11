'use client'

/**
 * 填息回測地圖（Issue #340，Spec #338）：除權息專區標竿對比元件。
 * 取數走 #339 標竿池快取 API（GET /api/dividend-recovery/benchmark，
 * 12 小時 SWR 快照），只重組已回傳的統計數字，不在請求路徑即時重算
 * （#342 教訓）。散佈圖 x＝平均填息天數、y＝填息勝率，象限以池中位數
 * 切分；下方為池內排行表。不配息標的（#328 non_distributing）不進
 * 散佈圖，於排除清單顯示「不配息」說明。
 */
import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '@/i18n/LanguageProvider'
import type { DividendRecoveryResult } from '@/lib/dividend-recovery-data'
import type { FillMode } from '@/lib/fill-dividend-recovery'
import {
  buildBenchmarkScatter,
  computeScatterXTicks,
  computeScatterYDomain,
  computeScatterYTicks,
  placeScatterLabels,
  type BenchmarkQuadrant,
} from '@/lib/dividend-recovery-viz'

interface BenchmarkApiResponse {
  pool: string | null
  symbols: string[]
  mode: FillMode
  period: number
  items: DividendRecoveryResult[]
  stale?: boolean
  cachedAt?: string
  error?: string
}

const QUADRANT_COLOR: Record<BenchmarkQuadrant, string> = {
  star: '#15803d',
  steady: '#0e7490',
  fast: '#a16207',
  lagging: '#b91c1c',
}

const QUADRANT_BG: Record<BenchmarkQuadrant, string> = {
  star: 'rgba(21, 128, 61, 0.07)',
  steady: 'rgba(14, 116, 144, 0.07)',
  fast: 'rgba(161, 98, 7, 0.07)',
  lagging: 'rgba(185, 28, 28, 0.06)',
}

type PeriodYears = 3 | 5 | 10

const PLOT_W = 640
const PLOT_H = 360
const PAD_L = 48
const PAD_R = 16
const PAD_T = 16
const PAD_B = 36

export function DividendRecoveryMap() {
  const { dict } = useI18n()
  const t = dict.dividendRecoveryMap
  const tr = dict.dividendRecovery
  const [period, setPeriod] = useState<PeriodYears>(5)
  const [items, setItems] = useState<DividendRecoveryResult[] | null>(null)
  const [staleInfo, setStaleInfo] = useState<{ stale: boolean; cachedAt?: string } | null>(null)
  const [upstreamFailed, setUpstreamFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setUpstreamFailed(false)
    setStaleInfo(null)
    fetch(`/api/dividend-recovery/benchmark?pool=popular-etf&mode=close&period=${period}y`)
      .then(async (r) => {
        const json = (await r.json().catch(() => null)) as BenchmarkApiResponse | null
        if (!r.ok || json?.error === 'upstream_error') {
          if (!cancelled) {
            setItems(null)
            setUpstreamFailed(true)
            setLoading(false)
          }
          return
        }
        if (!cancelled) {
          setItems(json?.items ?? null)
          setStaleInfo(json?.stale ? { stale: true, cachedAt: json.cachedAt } : null)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setItems(null)
          setUpstreamFailed(true)
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [period])

  const scatter = useMemo(() => (items ? buildBenchmarkScatter(items) : null), [items])
  const xMax = useMemo(() => {
    if (!scatter || scatter.points.length === 0) return 10
    return Math.max(5, Math.ceil(Math.max(...scatter.points.map((p) => p.avgFillDays)) * 1.2))
  }, [scatter])
  const x = (days: number) => PAD_L + (Math.min(days, xMax) / xMax) * (PLOT_W - PAD_L - PAD_R)
  // Issue #360：Y 軸依池內填息率聚焦（例：92.7%–100% 時取 85%–100%），
  // 避免下方 3/4 圖區留白；刻度與放大說明隨區間連動。
  const yDomain = scatter ? computeScatterYDomain(scatter.points) : { min: 0, max: 1 }
  const y = (rate: number) => {
    const clamped = Math.min(Math.max(rate, yDomain.min), yDomain.max)
    return PAD_T + ((yDomain.max - clamped) / (yDomain.max - yDomain.min)) * (PLOT_H - PAD_T - PAD_B)
  }
  const yTicks = computeScatterYTicks(yDomain)
  const xTicks = computeScatterXTicks(xMax)
  const labelPlacements = scatter
    ? placeScatterLabels(
        scatter.points,
        (p) => ({ x: x(p.avgFillDays), y: y(p.fillRate) }),
        { left: PAD_L, right: PLOT_W - PAD_R, top: PAD_T, bottom: PLOT_H - PAD_B },
      )
    : new Map<string, { x: number; y: number; anchor: 'start' | 'middle' | 'end' }>()
  const medianX = scatter?.medianAvgFillDays != null ? x(scatter.medianAvgFillDays) : null
  const medianY = scatter?.medianFillRate != null ? y(scatter.medianFillRate) : null

  const quadrantLabel = (q: BenchmarkQuadrant) =>
    q === 'star' ? t.quadrantStar : q === 'steady' ? t.quadrantSteady : q === 'fast' ? t.quadrantFast : t.quadrantLagging

  const toggleBtn = (active: boolean) =>
    `rounded-full border px-2.5 py-1 ${
      active
        ? 'border-[var(--accent)] text-[var(--accent)] font-medium'
        : 'border-[var(--border)] text-[var(--text-secondary)]'
    }`

  return (
    <div className="rounded-xl bg-[var(--bg-card)] border border-white/5 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.title}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">{t.subtitle}</p>
        </div>
        <div className="flex gap-1 text-xs">
          {(
            [
              [10, tr.period10y],
              [5, tr.period5y],
              [3, tr.period3y],
            ] as [PeriodYears, string][]
          ).map(([p, label]) => (
            <button key={p} type="button" onClick={() => setPeriod(p)} className={toggleBtn(period === p)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-[var(--text-secondary)]">{t.loading}</p>
      ) : upstreamFailed ? (
        <p className="text-sm text-amber-700 dark:text-amber-400">{t.upstreamError}</p>
      ) : !scatter || scatter.points.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">{t.noData}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${PLOT_W} ${PLOT_H}`}
              className="min-w-[560px] w-full"
              role="img"
              aria-label={t.title}
            >
              {/* 象限底色（以池中位數切分） */}
              {medianX != null && medianY != null && (
                <>
                  <rect x={PAD_L} y={PAD_T} width={medianX - PAD_L} height={medianY - PAD_T} fill={QUADRANT_BG.star} />
                  <rect
                    x={medianX}
                    y={PAD_T}
                    width={PLOT_W - PAD_R - medianX}
                    height={medianY - PAD_T}
                    fill={QUADRANT_BG.steady}
                  />
                  <rect
                    x={PAD_L}
                    y={medianY}
                    width={medianX - PAD_L}
                    height={PLOT_H - PAD_B - medianY}
                    fill={QUADRANT_BG.fast}
                  />
                  <rect
                    x={medianX}
                    y={medianY}
                    width={PLOT_W - PAD_R - medianX}
                    height={PLOT_H - PAD_B - medianY}
                    fill={QUADRANT_BG.lagging}
                  />
                </>
              )}
              {/* 網格線（Issue #360：刻度隨 Y 聚焦區間連動） */}
              {yTicks.map((rate) => (
                <g key={rate}>
                  <line
                    x1={PAD_L}
                    x2={PLOT_W - PAD_R}
                    y1={y(rate)}
                    y2={y(rate)}
                    stroke="var(--border)"
                    strokeWidth={1}
                  />
                  <text x={PAD_L - 6} y={y(rate) + 4} textAnchor="end" fontSize={11} fill="var(--text-secondary)">
                    {`${Math.round(rate * 100)}%`}
                  </text>
                </g>
              ))}
              {/* 中位數分界線 */}
              {medianX != null && (
                <line x1={medianX} x2={medianX} y1={PAD_T} y2={PLOT_H - PAD_B} stroke="var(--text-secondary)" strokeDasharray="4 4" strokeWidth={1} />
              )}
              {medianY != null && (
                <line x1={PAD_L} x2={PLOT_W - PAD_R} y1={medianY} y2={medianY} stroke="var(--text-secondary)" strokeDasharray="4 4" strokeWidth={1} />
              )}
              {/* 散佈點（Issue #360：標籤防重疊擺放，hover 顯示數值） */}
              {scatter.points.map((p) => {
                const label = labelPlacements.get(p.symbol) ?? {
                  x: x(p.avgFillDays) + 12,
                  y: y(p.fillRate) + 4,
                  anchor: 'start' as const,
                }
                return (
                  <g key={p.symbol}>
                    <title>{`${p.symbol} ${(p.fillRate * 100).toFixed(1)}% · ${p.avgFillDays.toFixed(1)}`}</title>
                    <circle
                      cx={x(p.avgFillDays)}
                      cy={y(p.fillRate)}
                      r={9}
                      fill={QUADRANT_COLOR[p.quadrant]}
                      fillOpacity={0.85}
                    />
                    <text
                      x={label.x}
                      y={label.y}
                      textAnchor={label.anchor}
                      fontSize={12}
                      fontWeight={600}
                      fill="var(--text-primary)"
                    >
                      {p.symbol}
                    </text>
                  </g>
                )
              })}
              {/* X 軸刻度（Issue #360：平均填息天數） */}
              {xTicks.map((d) => (
                <g key={d}>
                  <line
                    x1={x(d)}
                    x2={x(d)}
                    y1={PLOT_H - PAD_B}
                    y2={PLOT_H - PAD_B + 4}
                    stroke="var(--border)"
                    strokeWidth={1}
                  />
                  <text
                    x={x(d)}
                    y={PLOT_H - PAD_B + 16}
                    textAnchor="middle"
                    fontSize={11}
                    fill="var(--text-secondary)"
                  >
                    {d}
                  </text>
                </g>
              ))}
              {/* 軸標籤 */}
              <text x={(PLOT_W - PAD_R + PAD_L) / 2} y={PLOT_H - 6} textAnchor="middle" fontSize={12} fill="var(--text-secondary)">
                {t.xAxisLabel}
              </text>
              <text
                x={14}
                y={(PLOT_H - PAD_B + PAD_T) / 2}
                textAnchor="middle"
                fontSize={12}
                fill="var(--text-secondary)"
                transform={`rotate(-90 14 ${(PLOT_H - PAD_B + PAD_T) / 2})`}
              >
                {t.yAxisLabel}
              </text>
            </svg>
          </div>

          {yDomain.min > 0 && (
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{t.yAxisZoomNote}</p>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/10 text-left text-[var(--text-secondary)]">
                  <th className="py-1.5 pr-2 font-medium">{t.rankLabel}</th>
                  <th className="py-1.5 pr-2 font-medium">ETF</th>
                  <th className="py-1.5 pr-2 font-medium text-right tabular-nums">{t.yAxisLabel}</th>
                  <th className="py-1.5 pr-2 font-medium text-right tabular-nums">{tr.avgDaysLabel}</th>
                  <th className="py-1.5 pr-2 font-medium text-right tabular-nums">{tr.medianDaysLabel}</th>
                  <th className="py-1.5 pr-2 font-medium text-right tabular-nums">{tr.scoreLabel}</th>
                  <th className="py-1.5 font-medium">{t.quadrantStar}／{t.quadrantSteady}／{t.quadrantFast}／{t.quadrantLagging}</th>
                </tr>
              </thead>
              <tbody>
                {scatter.points.map((p) => (
                  <tr key={p.symbol} className="border-b border-white/5">
                    <td className="py-1.5 pr-2 tabular-nums">{p.rank}</td>
                    <td className="py-1.5 pr-2 font-medium tabular-nums">{p.symbol}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{`${(p.fillRate * 100).toFixed(1)}%`}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{p.avgFillDays.toFixed(1)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {p.medianFillDays != null ? p.medianFillDays.toFixed(1) : '—'}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{p.score != null ? p.score.toFixed(0) : '—'}</td>
                    <td className="py-1.5">
                      <span
                        className="rounded-full px-2 py-0.5 text-xs font-medium text-white"
                        style={{ backgroundColor: QUADRANT_COLOR[p.quadrant] }}
                      >
                        {quadrantLabel(p.quadrant)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {scatter.excluded.length > 0 && (
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {t.excludedNote}（
              {scatter.excluded
                .map((e) => (e.reason === 'non_distributing' ? `${e.symbol}：${tr.gradeNonDistributing}` : e.symbol))
                .join('、')}
              ）
            </p>
          )}
          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            {t.disclaimer}
            {staleInfo?.stale && (
              <span className="ml-2 text-amber-700 dark:text-amber-400">
                （{t.staleNotice}
                {staleInfo.cachedAt ? ` · ${staleInfo.cachedAt.slice(0, 16).replace('T', ' ')} UTC` : ''}）
              </span>
            )}
          </p>
        </>
      )}
    </div>
  )
}
