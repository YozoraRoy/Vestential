'use client'

/**
 * 填息雷達（Issue #340，Spec #338）：個股頁視覺化元件。
 * 取數走 #339 快取 API（GET /api/dividend-recovery），只重組已回傳的
 * 統計數字，不在請求路徑即時重算（#342 教訓）。
 * 呈現：評級與填息率、P25／中位數／P75 天數分佈條、30／60／90 天
 * 填息機率、歷次填息耗時直方圖、貼息回撤警示、進行中除息進度條。
 * 年限切換 3／5／6 年；不配息標的（#328 non_distributing，如 009816）
 * 顯示「不配息」說明，不畫空圖表、不呈現填息數字。
 */
import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '@/i18n/LanguageProvider'
import type { DividendRecoverySummary, FillMode, RecoveryGrade } from '@/lib/fill-dividend-recovery'
import { buildFillDaysHistogram, classifyDrawdownAlert, type DrawdownAlertLevel } from '@/lib/dividend-recovery-viz'

interface ApiResponse {
  symbol: string
  mode: FillMode
  period: number
  summary: DividendRecoverySummary | null
  stale?: boolean
  cachedAt?: string
  error?: string
}

const GRADE_COLOR: Record<RecoveryGrade, string> = {
  excellent: '#15803d',
  steady: '#0e7490',
  average: '#a16207',
  warning: '#b91c1c',
  insufficient: '#6b7280',
  non_distributing: '#0284c7',
}

const ALERT_STYLE: Record<DrawdownAlertLevel, { box: string; text: string }> = {
  none: { box: '', text: '' },
  low: {
    box: 'border-sky-300 bg-sky-50 dark:border-sky-700 dark:bg-sky-950/40',
    text: 'text-sky-900 dark:text-sky-200',
  },
  watch: {
    box: 'border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40',
    text: 'text-amber-900 dark:text-amber-200',
  },
  high: {
    box: 'border-red-300 bg-red-50 dark:border-red-700 dark:bg-red-950/40',
    text: 'text-red-900 dark:text-red-200',
  },
}

type PeriodYears = 3 | 5 | 6

export function DividendRecoveryRadar({ symbol }: { symbol: string }) {
  const { dict } = useI18n()
  const t = dict.dividendRecovery
  const [mode, setMode] = useState<FillMode>('close')
  const [period, setPeriod] = useState<PeriodYears>(5)
  const [data, setData] = useState<DividendRecoverySummary | null>(null)
  const [staleInfo, setStaleInfo] = useState<{ stale: boolean; cachedAt?: string } | null>(null)
  const [upstreamFailed, setUpstreamFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setUpstreamFailed(false)
    setStaleInfo(null)
    fetch(`/api/dividend-recovery?symbol=${encodeURIComponent(symbol)}&mode=${mode}&period=${period}y`)
      .then(async (r) => {
        const json = (await r.json().catch(() => null)) as ApiResponse | null
        if (!r.ok || json?.error === 'upstream_error') {
          if (!cancelled) {
            setData(null)
            setUpstreamFailed(true)
            setLoading(false)
          }
          return
        }
        if (!cancelled) {
          setData(json?.summary ?? null)
          setStaleInfo(json?.stale ? { stale: true, cachedAt: json.cachedAt } : null)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setData(null)
          setUpstreamFailed(true)
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [symbol, mode, period])

  const histogram = useMemo(() => (data ? buildFillDaysHistogram(data.events) : null), [data])
  const distScale = useMemo(() => {
    if (!data) return 1
    return Math.max(data.distribution.p75 ?? 0, data.distribution.maxFillDays ?? 0, 1)
  }, [data])
  const histMax = useMemo(
    () => (histogram ? Math.max(1, ...histogram.buckets.map((b) => b.count)) : 1),
    [histogram],
  )
  const alertLevel = classifyDrawdownAlert(data?.worstDrawdownRate ?? null)
  const ongoing = data?.latestOngoing ?? null

  const toggleBtn = (active: boolean) =>
    `rounded-full border px-2.5 py-1 ${
      active
        ? 'border-[var(--accent)] text-[var(--accent)] font-medium'
        : 'border-[var(--border)] text-[var(--text-secondary)]'
    }`

  const bucketLabel = (min: number, max: number | null) =>
    min === max ? `${min} ${t.daysUnit}` : max == null ? `${min}+ ${t.daysUnit}` : `${min}–${max} ${t.daysUnit}`

  const distRow = (label: string, value: number | null) => (
    <div className="flex items-center gap-2 text-sm">
      <span className="w-20 shrink-0 text-[var(--text-secondary)]">{label}</span>
      <span className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]/40">
        {value != null && (
          <span
            className="block h-full rounded bg-[var(--accent)]"
            style={{ width: `${Math.max(2, (value / distScale) * 100)}%` }}
          />
        )}
      </span>
      <span className="w-16 shrink-0 text-right tabular-nums">
        {value != null ? `${value} ${t.daysUnit}` : '—'}
      </span>
    </div>
  )

  return (
    <div className="mt-5 rounded-lg border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{t.radarTitle}</h3>
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-1 text-xs">
            {(
              [
                [6, t.period6y],
                [5, t.period5y],
                [3, t.period3y],
              ] as [PeriodYears, string][]
            ).map(([p, label]) => (
              <button key={p} type="button" onClick={() => setPeriod(p)} className={toggleBtn(period === p)}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex gap-1 text-xs">
            {(
              [
                ['close', t.modeClose],
                ['high', t.modeHigh],
              ] as [FillMode, string][]
            ).map(([m, label]) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={toggleBtn(mode === m)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">{t.loading}</p>
      ) : upstreamFailed ? (
        <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">{t.upstreamError}</p>
      ) : !data || data.eventCount === 0 ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">
          {data?.grade === 'non_distributing' ? t.nonDistributingNote : t.noData}
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
            <div>
              <span className="text-3xl font-bold tabular-nums" style={{ color: GRADE_COLOR[data.grade] }}>
                {data.score != null ? data.score.toFixed(0) : '—'}
              </span>
              <span className="ml-1 text-sm text-[var(--text-secondary)]">/ 100 {t.scoreLabel}</span>
            </div>
            <div className="text-sm">
              {t.fillRateLabel}{' '}
              <strong className="tabular-nums">
                {data.fillRate != null ? `${(data.fillRate * 100).toFixed(0)}%` : '—'}
              </strong>
              <span className="tabular-nums">
                （{data.filledCount}/{data.settledCount}）
              </span>
              {data.ongoingCount > 0 && (
                <span className="ml-1 text-[var(--text-secondary)]">{t.ongoingExtraNote(data.ongoingCount)}</span>
              )}
            </div>
            <div className="text-sm">
              {t.drawdownWorstLabel}{' '}
              <strong className="tabular-nums">
                {data.worstDrawdownRate != null ? `${(data.worstDrawdownRate * 100).toFixed(1)}%` : '—'}
              </strong>
            </div>
          </div>

          {ongoing && (
            <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="font-medium text-amber-900 dark:text-amber-200">
                  {t.ongoingLabel}（{ongoing.exDate}）
                </span>
                <span className="tabular-nums text-amber-900 dark:text-amber-200">
                  {t.recoveredLabel} {(ongoing.fillRatio * 100).toFixed(0)}% · {t.elapsedLabel} {ongoing.elapsedDays}{' '}
                  {t.daysUnit}
                </span>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded bg-amber-200/70 dark:bg-amber-900">
                <div
                  className="h-full rounded bg-amber-500"
                  style={{ width: `${Math.max(2, ongoing.fillRatio * 100)}%` }}
                />
              </div>
              {ongoing.maxDrawdownRate < 0 && (
                <p className="mt-1.5 text-xs text-amber-800 dark:text-amber-300">
                  {t.drawdownLabel} {(ongoing.maxDrawdownRate * 100).toFixed(1)}%
                </p>
              )}
            </div>
          )}

          <p className="mt-4 mb-2 text-sm font-medium">{t.distributionLabel}</p>
          <div className="grid gap-1.5">
            {distRow('P25', data.distribution.p25)}
            {distRow(t.medianDaysLabel, data.distribution.median)}
            {distRow('P75', data.distribution.p75)}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <span>
              {t.maxFillDaysLabel}{' '}
              <strong className="tabular-nums">
                {data.distribution.maxFillDays != null ? `${data.distribution.maxFillDays} ${t.daysUnit}` : '—'}
              </strong>
            </span>
            <span>
              {t.maxDiscountDaysLabel}{' '}
              <strong className="tabular-nums">
                {data.distribution.maxDiscountDays != null
                  ? `${data.distribution.maxDiscountDays} ${t.daysUnit}`
                  : '—'}
              </strong>
            </span>
          </div>

          <p className="mt-4 mb-2 text-sm font-medium">{t.conditionalLabel}</p>
          <div className="grid gap-1.5">
            {(
              [
                [t.within30Label, data.conditionalProbabilities.fillWithin30Days],
                [t.within60Label, data.conditionalProbabilities.fillWithin60Days],
                [t.within90Label, data.conditionalProbabilities.fillWithin90Days],
              ] as [string, number | null][]
            ).map(([label, prob]) => (
              <div key={label} className="flex items-center gap-2 text-sm">
                <span className="w-20 shrink-0 text-[var(--text-secondary)]">{label}</span>
                <span className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]/40">
                  {prob != null && (
                    <span
                      className="block h-full rounded bg-[var(--accent)]"
                      style={{ width: `${Math.max(2, prob * 100)}%` }}
                    />
                  )}
                </span>
                <span className="w-16 shrink-0 text-right tabular-nums">
                  {prob != null ? `${(prob * 100).toFixed(0)}%` : '—'}
                </span>
              </div>
            ))}
          </div>

          {histogram && histogram.filledCount > 0 && (
            <>
              <p className="mt-4 mb-2 text-sm font-medium">{t.histogramLabel}</p>
              <ul className="grid gap-1.5">
                {histogram.buckets.map((b) => (
                  <li key={b.min} className="flex items-center gap-2 text-xs sm:text-sm">
                    <span className="w-20 shrink-0 tabular-nums text-[var(--text-secondary)]">
                      {bucketLabel(b.min, b.max)}
                    </span>
                    <span className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]/40">
                      {b.count > 0 && (
                        <span
                          className="block h-full rounded bg-[var(--accent)]"
                          style={{ width: `${Math.max(3, (b.count / histMax) * 100)}%` }}
                        />
                      )}
                    </span>
                    <span className="w-10 shrink-0 text-right tabular-nums">{b.count}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {alertLevel !== 'none' && (
            <div className={`mt-4 rounded-md border p-3 text-sm ${ALERT_STYLE[alertLevel].box}`}>
              <p className={`font-medium ${ALERT_STYLE[alertLevel].text}`}>
                {alertLevel === 'high' ? t.drawdownAlertHigh : alertLevel === 'watch' ? t.drawdownAlertWatch : t.drawdownAlertLow}
              </p>
            </div>
          )}

          <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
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
