'use client'

/**
 * 填息力評分卡（Issue #249；#276 擴充）：呼叫
 * /api/stocks/[symbol]/dividend-recovery，展示三維評分徽章、填息率、
 * 平均／中位數填息天數與歷次填息紀錄。
 * 支援收盤價（嚴格）／最高價（寬鬆）雙軌切換與近 3 年／5 年視角切換；
 * 最新除息進行中（ongoing）時於卡片上方顯示回補進度條，貼息事件標註
 * 最大貼息幅度（收盤價計）。無資料時優雅降級。
 */
import { useEffect, useState } from 'react'
import { useI18n } from '@/i18n/LanguageProvider'
import type {
  DividendRecoveryEventResult,
  DividendRecoverySummary,
  FillMode,
  RecoveryGrade,
} from '@/lib/fill-dividend-recovery'

interface ApiResponse {
  symbol: string
  mode: FillMode
  period: number
  summary: DividendRecoverySummary | null
  stale?: boolean
  cachedAt?: string
  error?: string
}

const GRADE_DICT_KEY: Record<RecoveryGrade, string> = {
  excellent: 'gradeExcellent',
  steady: 'gradeSteady',
  average: 'gradeAverage',
  warning: 'gradeWarning',
  insufficient: 'gradeInsufficient',
  non_distributing: 'gradeNonDistributing',
}

const GRADE_COLOR: Record<RecoveryGrade, string> = {
  excellent: '#15803d',
  steady: '#0e7490',
  average: '#a16207',
  warning: '#b91c1c',
  insufficient: '#6b7280',
  non_distributing: '#0284c7',
}

type PeriodYears = 3 | 5

export function DividendRecoveryCard({ symbol }: { symbol: string }) {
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
    fetch(`/api/stocks/${encodeURIComponent(symbol)}/dividend-recovery?mode=${mode}&period=${period}y`)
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

  const gradeLabel = (g: RecoveryGrade) =>
    (t as unknown as Record<string, string>)[GRADE_DICT_KEY[g]] ?? g

  const recentEvents = data ? [...data.events].reverse().slice(0, 10) : []
  const maxDays = Math.max(30, ...recentEvents.map((e) => e.fillDays ?? 0))
  const ongoingEvent: DividendRecoveryEventResult | null =
    data && data.events.length > 0 && data.events[data.events.length - 1]!.status === 'ongoing'
      ? data.events[data.events.length - 1]!
      : null

  const toggleBtn = (active: boolean) =>
    `rounded-full border px-2.5 py-1 ${
      active
        ? 'border-[var(--accent)] text-[var(--accent)] font-medium'
        : 'border-[var(--border)] text-[var(--text-secondary)]'
    }`

  return (
    <div className="mt-5 rounded-lg border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{t.title}</h3>
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-1 text-xs">
            {(
              [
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
              <span className="text-3xl font-bold" style={{ color: GRADE_COLOR[data.grade] }}>
                {data.score != null ? data.score.toFixed(0) : '—'}
              </span>
              <span className="ml-1 text-sm text-[var(--text-secondary)]">/ 100 {t.scoreLabel}</span>
              {data.score != null && (
                <span
                  className="ml-2 rounded-full px-2 py-0.5 text-xs font-medium text-white"
                  style={{ backgroundColor: GRADE_COLOR[data.grade] }}
                >
                  {gradeLabel(data.grade)}
                </span>
              )}
            </div>
            <div className="text-sm">
              {t.fillRateLabel}{' '}
              <strong>{data.fillRate != null ? `${(data.fillRate * 100).toFixed(0)}%` : '—'}</strong>
              （{data.filledCount}/{data.settledCount}）
              {data.ongoingCount > 0 && (
                <span className="ml-1 text-[var(--text-secondary)]">{t.ongoingExtraNote(data.ongoingCount)}</span>
              )}
            </div>
            <div className="text-sm">
              {t.avgDaysLabel} <strong>{data.avgFillDays != null ? data.avgFillDays.toFixed(1) : '—'}</strong> {t.daysUnit}
            </div>
            <div className="text-sm">
              {t.medianDaysLabel} <strong>{data.medianFillDays != null ? data.medianFillDays.toFixed(0) : '—'}</strong> {t.daysUnit}
            </div>
          </div>

          {ongoingEvent && (
            <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="font-medium text-amber-900 dark:text-amber-200">
                  {t.ongoingLabel}（{ongoingEvent.exDate}）
                </span>
                <span className="tabular-nums text-amber-900 dark:text-amber-200">
                  {t.recoveredLabel} {(ongoingEvent.fillRatio * 100).toFixed(0)}% · {t.elapsedLabel}{' '}
                  {ongoingEvent.elapsedDays} {t.daysUnit}
                </span>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded bg-amber-200/70 dark:bg-amber-900">
                <div
                  className="h-full rounded bg-amber-500"
                  style={{ width: `${Math.max(2, ongoingEvent.fillRatio * 100)}%` }}
                />
              </div>
              {ongoingEvent.maxDrawdownRate < 0 && (
                <p className="mt-1.5 text-xs text-amber-800 dark:text-amber-300">
                  {t.drawdownLabel} {(ongoingEvent.maxDrawdownRate * 100).toFixed(1)}%
                </p>
              )}
            </div>
          )}

          <p className="mt-4 mb-2 text-sm font-medium">{t.eventsLabel}</p>
          <ul className="grid gap-1.5">
            {recentEvents.map((e) => (
              <li key={e.exDate} className="flex items-center gap-2 text-xs sm:text-sm">
                <span className="w-24 shrink-0 tabular-nums">{e.exDate}</span>
                <span
                  className={`w-16 shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-medium ${
                    e.status === 'filled'
                      ? 'bg-green-100 text-green-800'
                      : e.status === 'ongoing'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-red-100 text-red-800'
                  }`}
                >
                  {e.status === 'filled' ? t.filled : e.status === 'ongoing' ? t.statusOngoing : t.statusDiscount}
                </span>
                <span className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]/40">
                  {e.status === 'filled' && e.fillDays != null ? (
                    <span
                      className="block h-full rounded"
                      style={{
                        width: `${Math.max(3, (e.fillDays / maxDays) * 100)}%`,
                        backgroundColor: GRADE_COLOR[data.grade],
                      }}
                    />
                  ) : e.status === 'ongoing' ? (
                    <span
                      className="block h-full rounded bg-amber-500"
                      style={{ width: `${Math.max(3, e.fillRatio * 100)}%` }}
                    />
                  ) : null}
                </span>
                <span className="w-auto shrink-0 text-right tabular-nums whitespace-nowrap">
                  {e.status === 'filled' && e.fillDays != null
                    ? `${e.fillDays} ${t.daysUnit}`
                    : e.maxDrawdownRate < 0
                      ? `${t.drawdownLabel} ${(e.maxDrawdownRate * 100).toFixed(1)}%`
                      : '—'}
                </span>
              </li>
            ))}
          </ul>

          <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
            {t.disclaimer} {t.drawdownNote}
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
