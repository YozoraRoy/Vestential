'use client'

/**
 * ETF 換股事件衝擊預警（Issue #304／提案 #156）：
 * 即將生效／最近生效的成分股調整事件（人工建檔，附官方出處）、
 * 已排定但名單未公布的審核輪次（事件殼）、跨 ETF 合併的歷史事件統計。
 * 資金流為估算值（規模 × 權重），未補錄權重時顯示 N/A，不造假。
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { CalendarClock, ExternalLink, Info, LineChart, Radar, RefreshCcw } from 'lucide-react'
import { useI18n } from '@/i18n/LanguageProvider'
import { localizePath } from '@/i18n/paths'
import type { Locale } from '@/i18n/config'
import {
  WINDOW_KEYS,
  type EtfRebalancePayload,
  type RebalanceEventItem,
  type RebalanceRound,
  type RebalanceStats,
  type WindowKey,
} from '@/lib/etf-rebalance'

type Payload = EtfRebalancePayload
type RebalanceCopy = ReturnType<typeof useI18n>['dict']['etfRebalance']

function pickName(item: RebalanceEventItem, locale: Locale): string | null {
  if (locale === 'en') return item.nameEn ?? item.nameZh
  if (locale === 'ja') return item.nameJa ?? item.nameEn ?? item.nameZh
  return item.nameZh
}

function fmtPct(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return 'N/A'
  const pct = v * 100
  return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`
}

function fmtFlow(v: number | null, na: string): string {
  if (v == null || !Number.isFinite(v)) return na
  const yi = v / 100_000_000
  return `${yi > 0 ? '+' : ''}${yi.toFixed(1)} 億`
}

/** 快照計算時間（ISO UTC）→ 台北時間顯示；解析失敗回原文。 */
function fmtSnapshotTime(iso: string, locale: Locale): string {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return iso
  const tag = locale === 'ja' ? 'ja-JP' : locale === 'en' ? 'en-US' : 'zh-TW'
  return d.toLocaleString(tag, {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function DaysChip({ days, t }: { days: number; t: RebalanceCopy }) {
  const label = days === 0 ? t.todayLabel : days > 0 ? t.daysLeft.replace('{days}', String(days)) : t.daysAgo.replace('{days}', String(-days))
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-[var(--text-secondary)]">
      <CalendarClock className="h-3.5 w-3.5" />
      {label}
    </span>
  )
}

function EventList({ items, kind, locale, t }: { items: RebalanceEventItem[]; kind: 'add' | 'remove'; locale: Locale; t: RebalanceCopy }) {
  const color = kind === 'add' ? 'text-[var(--accent-green)]' : 'text-[var(--accent-red)]'
  return (
    <div>
      <div className={`mb-2 text-sm font-semibold ${color}`}>
        {kind === 'add' ? t.addLabel : t.removeLabel}（{items.length}）
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">—</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={`${item.symbol}-${item.action}`} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <span>
                <Link href={localizePath(locale, `/stock/${item.symbol}`)} className="font-medium text-[var(--accent)] hover:underline">
                  {item.symbol}
                </Link>{' '}
                <span className="text-[var(--text-primary)]">{pickName(item, locale) ?? ''}</span>
              </span>
              <span className="text-xs text-[var(--text-secondary)]">
                {t.estFlowLabel} {fmtFlow(item.estFlowTwd, t.naLabel)}
                {item.estFlowTwd != null && (
                  <span className="ml-1 rounded bg-white/10 px-1 py-px text-[10px]">{t.estBadge}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RoundCard({ round, locale, t }: { round: RebalanceRound; locale: Locale; t: RebalanceCopy }) {
  return (
    <section className="rounded-xl border border-white/10 bg-[var(--bg-card)] px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <span className="text-lg font-bold text-[var(--text-primary)]">{round.etfSymbol}</span>
          <span className="text-sm text-[var(--text-secondary)]">{round.indexName}</span>
        </div>
        <DaysChip days={round.daysUntilEffective} t={t} />
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
        <span>
          {t.announceLabel}：{round.announceDate}
        </span>
        <span>
          {t.effectiveLabel}：{round.effectiveDate}
        </span>
        <a href={round.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline">
          {t.sourceLinkLabel}
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      <div className="mt-4 grid gap-5 md:grid-cols-2">
        <EventList items={round.adds} kind="add" locale={locale} t={t} />
        <EventList items={round.removes} kind="remove" locale={locale} t={t} />
      </div>
      {round.etfSymbol === '0056' && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {t.transitionNote}
        </p>
      )}
    </section>
  )
}

function StatsTable({ stats, t }: { stats: RebalanceStats; t: RebalanceCopy }) {
  const windowLabel: Record<WindowKey, string> = {
    pre10: t.windowPre10,
    pre5: t.windowPre5,
    post5: t.windowPost5,
    post10: t.windowPost10,
  }
  const cell = (v: number | null) => (
    <span className={v == null ? 'text-[var(--text-secondary)]' : v >= 0 ? 'text-[var(--accent-green)]' : 'text-[var(--accent-red)]'}>
      {fmtPct(v)}
    </span>
  )
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b border-white/10 text-left text-xs text-[var(--text-secondary)]">
            <th className="py-2 pr-3 font-medium">{t.colWindow}</th>
            <th className="py-2 pr-3 font-medium" colSpan={3}>
              {t.addLabel}
            </th>
            <th className="py-2 font-medium" colSpan={3}>
              {t.removeLabel}
            </th>
          </tr>
          <tr className="border-b border-white/10 text-left text-xs text-[var(--text-secondary)]">
            <th className="py-1 pr-3" />
            <th className="py-1 pr-3 font-medium">{t.colMean}</th>
            <th className="py-1 pr-3 font-medium">{t.colMedian}</th>
            <th className="py-1 pr-3 font-medium">{t.colN}</th>
            <th className="py-1 pr-3 font-medium">{t.colMean}</th>
            <th className="py-1 pr-3 font-medium">{t.colMedian}</th>
            <th className="py-1 font-medium">{t.colN}</th>
          </tr>
        </thead>
        <tbody>
          {WINDOW_KEYS.map((k) => {
            const a = stats.add[k]
            const r = stats.remove[k]
            return (
              <tr key={k} className="border-b border-white/5">
                <td className="py-2 pr-3 text-[var(--text-primary)]">{windowLabel[k]}</td>
                <td className="py-2 pr-3">{cell(a.mean)}</td>
                <td className="py-2 pr-3">{cell(a.median)}</td>
                <td className="py-2 pr-3 text-[var(--text-secondary)]">{a.n}</td>
                <td className="py-2 pr-3">{cell(r.mean)}</td>
                <td className="py-2 pr-3">{cell(r.median)}</td>
                <td className="py-2 text-[var(--text-secondary)]">{r.n}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-[var(--text-secondary)]">
        {t.insufficientNote} · {t.statsNote}
      </p>
    </div>
  )
}

export default function EtfRebalancePage() {
  const { dict, locale } = useI18n()
  const t = dict.etfRebalance
  const [data, setData] = useState<Payload | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    fetch('/api/etf-rebalance')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => {
        if (alive) setData(j as Payload)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [])

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-6">
      <header className="border-b border-white/10 pb-6">
        <div className="flex items-center gap-2.5">
          <RefreshCcw className="h-6 w-6 text-[var(--accent)]" />
          <h1 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary)] md:text-3xl">{t.title}</h1>
        </div>
        <p className="mt-2 max-w-3xl text-sm text-[var(--text-secondary)]">{t.subtitle}</p>
        {data?.updatedAt && (
          <p className="mt-2 text-xs text-[var(--text-secondary)]">
            {t.updatedAtLabel}：{data.updatedAt}
          </p>
        )}
      </header>

      {failed && (
        <div className="mt-8 rounded-xl border border-white/10 bg-[var(--bg-card)] px-5 py-6 text-sm text-[var(--accent-red)]">
          {t.loadFail}
        </div>
      )}
      {!data && !failed && (
        <div className="mt-8 animate-pulse rounded-xl border border-white/10 bg-[var(--bg-card)] px-5 py-6 text-sm text-[var(--text-secondary)]" aria-label={t.loading}>
          {t.loading}
        </div>
      )}

      {data && (
        <div className="mt-8 space-y-10">
          {data.upcomingReviews.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-bold text-[var(--text-primary)]">{t.pendingTitle}</h2>
              <div className="space-y-3">
                {data.upcomingReviews.map((rev) => (
                  <div key={`${rev.etfSymbols.join('-')}-${rev.effectiveDate}`} className="rounded-xl border border-dashed border-white/15 bg-[var(--bg-secondary)] px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-baseline gap-2">
                        <span className="text-lg font-bold text-[var(--text-primary)]">{rev.etfSymbols.join(' / ')}</span>
                        <span className="text-sm text-[var(--text-secondary)]">{rev.indexName}</span>
                      </div>
                      <DaysChip days={rev.daysUntilEffective} t={t} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                      <span>
                        {t.announceLabel}：{rev.announceDate}
                      </span>
                      <span>
                        {t.effectiveLabel}：{rev.effectiveDate}
                      </span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5">{t.pendingBadge}</span>
                      <a href={rev.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline">
                        {t.sourceLinkLabel}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    {rev.transitionNote && (
                      <p className="mt-3 flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        {t.transitionNote}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <h2 className="mb-3 text-lg font-bold text-[var(--text-primary)]">{t.upcomingTitle}</h2>
            {data.upcoming.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">{t.emptyUpcoming}</p>
            ) : (
              <div className="space-y-3">
                {data.upcoming.map((r) => (
                  <RoundCard key={`${r.etfSymbol}-${r.effectiveDate}`} round={r} locale={locale} t={t} />
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-3 text-lg font-bold text-[var(--text-primary)]">{t.recentTitle}</h2>
            {data.recent.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">{t.emptyRecent}</p>
            ) : (
              <div className="space-y-3">
                {data.recent.map((r) => (
                  <RoundCard key={`${r.etfSymbol}-${r.effectiveDate}`} round={r} locale={locale} t={t} />
                ))}
              </div>
            )}
          </section>

          {data.stats && (
            <section>
              <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-[var(--text-primary)]">
                <LineChart className="h-5 w-5 text-[var(--accent)]" />
                {t.statsTitle}
              </h2>
              <div className="rounded-xl border border-white/10 bg-[var(--bg-card)] px-5 py-4">
                <StatsTable stats={data.stats} t={t} />
              </div>
              {data.statsComputedAt && (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">
                  {t.statsComputedAtLabel.replace('{time}', fmtSnapshotTime(data.statsComputedAt, locale))}
                </p>
              )}
            </section>
          )}

          <section>
            <h2 className="mb-3 text-lg font-bold text-[var(--text-primary)]">{t.crossLinksTitle}</h2>
            <div className="grid gap-3 md:grid-cols-2">
              <Link href={localizePath(locale, '/daily-movers' + '?utm_source=vestential&utm_medium=next_step')} className="rounded-xl border border-white/10 bg-[var(--bg-card)] px-5 py-4 transition hover:border-[var(--accent)]">
                <div className="font-semibold text-[var(--text-primary)]">/daily-movers</div>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">{t.dailyMoversDesc}</p>
              </Link>
              <Link href={localizePath(locale, '/chip-radar' + '?utm_source=vestential&utm_medium=next_step')} className="rounded-xl border border-white/10 bg-[var(--bg-card)] px-5 py-4 transition hover:border-[var(--accent)]">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <Radar className="h-4 w-4 text-[var(--accent)]" />
                  /chip-radar
                </div>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">{t.chipRadarDesc}</p>
              </Link>
              <Link href={localizePath(locale, '/etf-swap' + '?utm_source=vestential&utm_medium=next_step')} className="rounded-xl border border-white/10 bg-[var(--bg-card)] px-5 py-4 transition hover:border-[var(--accent)] md:col-span-2">
                <div className="font-semibold text-[var(--text-primary)]">/etf-swap</div>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">{t.swapDesc}</p>
              </Link>
            </div>
          </section>

          <footer className="border-t border-white/10 pt-4 text-xs leading-relaxed text-[var(--text-secondary)]">
            {t.disclaimer}
          </footer>
        </div>
      )}
    </div>
  )
}
