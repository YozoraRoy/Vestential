'use client'

/**
 * 填息力評分卡（Issue #249）：呼叫 /api/stocks/[symbol]/dividend-recovery，
 * 展示三維評分徽章、填息率、平均／中位數填息天數與歷次填息天數分佈。
 * 支援收盤價（嚴格）／最高價（寬鬆）雙軌切換；無資料時優雅降級。
 */
import { useEffect, useState } from 'react'
import { useI18n } from '@/i18n/LanguageProvider'
import type { DividendRecoverySummary, FillMode, RecoveryGrade } from '@/lib/fill-dividend-recovery'

interface ApiResponse {
  symbol: string
  mode: FillMode
  summary: DividendRecoverySummary | null
}

const GRADE_DICT_KEY: Record<RecoveryGrade, string> = {
  excellent: 'gradeExcellent',
  steady: 'gradeSteady',
  average: 'gradeAverage',
  warning: 'gradeWarning',
  insufficient: 'gradeInsufficient',
}

const GRADE_COLOR: Record<RecoveryGrade, string> = {
  excellent: '#15803d',
  steady: '#0e7490',
  average: '#a16207',
  warning: '#b91c1c',
  insufficient: '#6b7280',
}

export function DividendRecoveryCard({ symbol }: { symbol: string }) {
  const { dict } = useI18n()
  const t = dict.dividendRecovery
  const [mode, setMode] = useState<FillMode>('close')
  const [data, setData] = useState<DividendRecoverySummary | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`/api/stocks/${encodeURIComponent(symbol)}/dividend-recovery?mode=${mode}`)
      .then((r) => (r.ok ? (r.json() as Promise<ApiResponse>) : null))
      .then((json) => {
        if (!cancelled) {
          setData(json?.summary ?? null)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setData(null)
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [symbol, mode])

  const gradeLabel = (g: RecoveryGrade) =>
    (t as unknown as Record<string, string>)[GRADE_DICT_KEY[g]] ?? g

  const recentEvents = data ? [...data.events].reverse().slice(0, 10) : []
  const maxDays = Math.max(30, ...recentEvents.map((e) => e.fillDays ?? 0))

  return (
    <div className="mt-5 rounded-lg border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{t.title}</h3>
        <div className="flex gap-1 text-xs">
          {(
            [
              ['close', t.modeClose],
              ['high', t.modeHigh],
            ] as [FillMode, string][]
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-full border px-2.5 py-1 ${
                mode === m
                  ? 'border-[var(--accent)] text-[var(--accent)] font-medium'
                  : 'border-[var(--border)] text-[var(--text-secondary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">{t.loading}</p>
      ) : !data || data.eventCount === 0 || data.score == null ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">{t.noData}</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
            <div>
              <span className="text-3xl font-bold" style={{ color: GRADE_COLOR[data.grade] }}>
                {data.score.toFixed(0)}
              </span>
              <span className="ml-1 text-sm text-[var(--text-secondary)]">/ 100 {t.scoreLabel}</span>
              <span
                className="ml-2 rounded-full px-2 py-0.5 text-xs font-medium text-white"
                style={{ backgroundColor: GRADE_COLOR[data.grade] }}
              >
                {gradeLabel(data.grade)}
              </span>
            </div>
            <div className="text-sm">
              {t.fillRateLabel}{' '}
              <strong>{data.fillRate != null ? `${(data.fillRate * 100).toFixed(0)}%` : '—'}</strong>
              （{data.filledCount}/{data.eventCount}）
            </div>
            <div className="text-sm">
              {t.avgDaysLabel} <strong>{data.avgFillDays != null ? data.avgFillDays.toFixed(1) : '—'}</strong> {t.daysUnit}
            </div>
            <div className="text-sm">
              {t.medianDaysLabel} <strong>{data.medianFillDays != null ? data.medianFillDays.toFixed(0) : '—'}</strong> {t.daysUnit}
            </div>
          </div>

          <p className="mt-4 mb-2 text-sm font-medium">{t.eventsLabel}</p>
          <ul className="grid gap-1.5">
            {recentEvents.map((e) => (
              <li key={e.exDate} className="flex items-center gap-2 text-xs sm:text-sm">
                <span className="w-24 shrink-0 tabular-nums">{e.exDate}</span>
                <span
                  className={`w-16 shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-medium ${
                    e.filled ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                  }`}
                >
                  {e.filled ? t.filled : t.unfilled}
                </span>
                <span className="h-3 flex-1 overflow-hidden rounded bg-[var(--border)]/40">
                  {e.filled && e.fillDays != null && (
                    <span
                      className="block h-full rounded"
                      style={{
                        width: `${Math.max(3, (e.fillDays / maxDays) * 100)}%`,
                        backgroundColor: GRADE_COLOR[data.grade],
                      }}
                    />
                  )}
                </span>
                <span className="w-14 shrink-0 text-right tabular-nums">
                  {e.filled && e.fillDays != null ? `${e.fillDays} ${t.daysUnit}` : '—'}
                </span>
              </li>
            ))}
          </ul>

          <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">{t.disclaimer}</p>
        </>
      )}
    </div>
  )
}
