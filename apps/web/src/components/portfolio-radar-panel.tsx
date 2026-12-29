'use client'

import { useState } from 'react'
import { Target } from 'lucide-react'
import type { LookThroughRadarResult } from '@/lib/etf-holdings-radar'
import { SortControlButton } from '@/components/sort-th'
import { nextSortState, sortRows, type SortDir, type SortState, type SortValue } from '@/lib/table-sort'

// #443：曝險排行／重疊列表排序（預設維持原排行順序；#名次保留原排行）。
type ExposureSortKey = 'name' | 'symbol' | 'weightPct' | 'value'
type OverlapSortKey = 'pair' | 'overlapCount'
const EXPOSURE_SORT_DEFAULT_DIR: Record<ExposureSortKey, SortDir> = {
  name: 'asc', symbol: 'asc', weightPct: 'desc', value: 'desc',
}
const OVERLAP_SORT_DEFAULT_DIR: Record<OverlapSortKey, SortDir> = {
  pair: 'asc', overlapCount: 'desc',
}

interface PortfolioRadarPanelProps {
  radar: LookThroughRadarResult
  hasHoldings: boolean
  loading?: boolean
  formatMoney: (val: number, market: 'tw' | 'us') => string
  labels: {
    title: string
    subtitle: string
    topExposures: string
    directHolding: string
    fromEtf: string
    overlapTitle: string
    overlapDesc: string
    emptyTitle: string
    emptyDesc: string
  }
}

export function PortfolioRadarPanel({
  radar,
  hasHoldings,
  loading = false,
  formatMoney,
  labels,
}: PortfolioRadarPanelProps) {
  const [exposureSort, setExposureSort] = useState<SortState<ExposureSortKey> | null>(null)
  const [overlapSort, setOverlapSort] = useState<SortState<OverlapSortKey> | null>(null)
  if (loading) {
    return (
      <div className="bg-[var(--bg-card)] rounded-2xl border border-white/5 p-6 space-y-5 animate-pulse">
        <div className="space-y-2 border-b border-white/5 pb-4">
          <div className="h-5 w-44 rounded bg-white/10" />
          <div className="h-3 w-72 rounded bg-white/5" />
        </div>
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="rounded-xl border border-white/5 bg-white/[0.02] p-3 space-y-2">
              <div className="flex justify-between">
                <div className="h-4 w-32 rounded bg-white/10" />
                <div className="h-4 w-20 rounded bg-white/10" />
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (!hasHoldings || !radar.hasEtf) {
    return (
      <div className="bg-[var(--bg-card)] rounded-2xl border border-dashed border-white/10 p-10 text-center space-y-2">
        <Target className="w-8 h-8 mx-auto text-[var(--text-secondary)] opacity-60" />
        <p className="text-base font-semibold text-[var(--text-primary)]">{labels.emptyTitle}</p>
        <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">{labels.emptyDesc}</p>
      </div>
    )
  }

  return (
    <div className="bg-[var(--bg-card)] rounded-2xl border border-white/5 p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/5 pb-4">
        <div>
          <h3 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Target className="w-5 h-5 text-[var(--accent)]" />
            {labels.title}
          </h3>
          <p className="text-xs text-[var(--text-secondary)] mt-1">{labels.subtitle}</p>
        </div>
      </div>

      {/* 集中度預警 */}
      {radar.warnings.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-200 space-y-1.5 text-xs">
          {radar.warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <span className="font-bold text-amber-400">⚠️</span>
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* 真實 Top 10 個股曝險排行榜 */}
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-[var(--text-secondary)]">
            {labels.topExposures} (總市值 {formatMoney(radar.totalPortfolioValue, 'tw')})
          </h4>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['name', '名稱'],
                ['symbol', '代號'],
                ['weightPct', '權重'],
                ['value', '金額'],
              ] as Array<[ExposureSortKey, string]>
            ).map(([k, label]) => (
              <SortControlButton
                key={k}
                label={label}
                active={exposureSort?.key === k}
                dir={exposureSort?.dir ?? 'asc'}
                onToggle={() =>
                  setExposureSort((cur) => nextSortState(cur, k, EXPOSURE_SORT_DEFAULT_DIR[k]))
                }
              />
            ))}
          </div>
        </div>
        <div className="space-y-3">
          {(exposureSort
            ? sortRows(
                radar.topExposures.map((exp, idx) => ({ exp, idx })),
                ({ exp }): SortValue => {
                  switch (exposureSort.key) {
                    case 'name': return exp.name
                    case 'symbol': return exp.symbol
                    case 'weightPct': return exp.weightPct
                    case 'value': return exp.totalExposedValue
                  }
                },
                exposureSort.dir,
              )
            : radar.topExposures.map((exp, idx) => ({ exp, idx }))
          ).map(({ exp, idx }) => (
            <div key={exp.symbol} className="bg-white/[0.02] border border-white/5 rounded-xl p-3">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[var(--accent)]">
                    #{idx + 1}
                  </span>
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    {exp.name}
                  </span>
                  <span className="text-xs text-[var(--text-secondary)] font-mono">
                    {exp.symbol}
                  </span>
                </div>
                <div className="text-right">
                  <span className="font-mono font-bold text-sm text-[var(--text-primary)]">
                    {exp.weightPct.toFixed(1)}%
                  </span>
                  <span className="text-xs text-[var(--text-secondary)] ml-2">
                    ({formatMoney(exp.totalExposedValue, 'tw')})
                  </span>
                </div>
              </div>

              <div className="w-full bg-white/5 rounded-full h-1.5 overflow-hidden mb-2">
                <div
                  className="bg-[var(--accent)] h-full rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, exp.weightPct)}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {exp.directValue > 0 && (
                  <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20">
                    {labels.directHolding}: {formatMoney(exp.directValue, 'tw')}
                  </span>
                )}
                {exp.etfContributions.map((c) => (
                  <span
                    key={c.etfSymbol}
                    className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20"
                  >
                    {labels.fromEtf} {c.etfName}: {formatMoney(c.value, 'tw')} ({c.weightInEtfPct}%)
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ETF 重疊度分析 */}
      {radar.overlaps.length > 0 && (
        <div className="border-t border-white/5 pt-4">
          <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-2">
            {labels.overlapTitle}
          </h4>
          <p className="text-xs text-[var(--text-secondary)] mb-3">{labels.overlapDesc}</p>
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                ['pair', '配對'],
                ['overlapCount', '重疊檔數'],
              ] as Array<[OverlapSortKey, string]>
            ).map(([k, label]) => (
              <SortControlButton
                key={k}
                label={label}
                active={overlapSort?.key === k}
                dir={overlapSort?.dir ?? 'asc'}
                onToggle={() =>
                  setOverlapSort((cur) => nextSortState(cur, k, OVERLAP_SORT_DEFAULT_DIR[k]))
                }
              />
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(overlapSort
              ? sortRows(
                  radar.overlaps,
                  (pair): SortValue =>
                    overlapSort.key === 'pair' ? `${pair.etfA} ${pair.etfB}` : pair.overlapCount,
                  overlapSort.dir,
                )
              : radar.overlaps
            ).map((pair, idx) => (
              <div key={idx} className="bg-white/[0.02] border border-white/5 rounded-xl p-3 text-xs">
                <div className="flex items-center justify-between font-medium mb-1.5 text-[var(--text-primary)]">
                  <span>{pair.etfA} × {pair.etfB}</span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono text-[10px]">
                    重疊 {pair.overlapCount} 檔成分股
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 text-[11px] text-[var(--text-secondary)]">
                  {pair.commonStocks.map((cs) => (
                    <span key={cs.symbol} className="bg-white/5 px-1.5 py-0.5 rounded border border-white/5">
                      {cs.name} ({(cs.weightA * 100).toFixed(1)}% / {(cs.weightB * 100).toFixed(1)}%)
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
