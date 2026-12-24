'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, Link2, Sparkles, Wrench, Bug } from 'lucide-react'
import { useI18n } from '@/i18n/LanguageProvider'
import { localizePath } from '@/i18n/paths'
import {
  CHANGELOG_ENTRIES,
  CHANGELOG_READ_EVENT,
  CHANGELOG_STORAGE_KEY,
  LATEST_CHANGELOG_ID,
  type ChangelogCategory,
} from '@/data/changelog'

type FilterOption = 'all' | ChangelogCategory

const CATEGORY_META: Record<
  ChangelogCategory,
  { label: string; badgeClass: string; icon: typeof Sparkles }
> = {
  feature: {
    label: '新功能',
    badgeClass:
      'bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/30',
    icon: Sparkles,
  },
  improvement: {
    label: '優化',
    badgeClass:
      'bg-[var(--accent-green)]/15 text-[var(--accent-green)] border border-[var(--accent-green)]/30',
    icon: Wrench,
  },
  fix: {
    label: '修正',
    badgeClass:
      'bg-[var(--accent-amber)]/15 text-[var(--accent-amber)] border border-[var(--accent-amber)]/30',
    icon: Bug,
  },
}

const FILTER_LABELS: Record<FilterOption, string> = {
  all: '全部',
  feature: '新功能',
  improvement: '優化',
  fix: '修正',
}

export function ChangelogClient() {
  const { locale } = useI18n()
  const [filter, setFilter] = useState<FilterOption>('all')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // 進入更新日誌頁面即標記為已讀，同步清除 Header 未讀紅點
  useEffect(() => {
    if (!LATEST_CHANGELOG_ID) return
    try {
      window.localStorage.setItem(CHANGELOG_STORAGE_KEY, LATEST_CHANGELOG_ID)
      window.dispatchEvent(new Event(CHANGELOG_READ_EVENT))
    } catch {
      // 無痕模式或瀏覽器停用 storage 時靜默忽略
    }
  }, [])

  const counts = useMemo(() => {
    const map: Record<FilterOption, number> = {
      all: CHANGELOG_ENTRIES.length,
      feature: 0,
      improvement: 0,
      fix: 0,
    }
    for (const item of CHANGELOG_ENTRIES) {
      map[item.category] += 1
    }
    return map
  }, [])

  const visibleEntries = useMemo(() => {
    if (filter === 'all') return CHANGELOG_ENTRIES
    return CHANGELOG_ENTRIES.filter((entry) => entry.category === filter)
  }, [filter])

  const handleCopyAnchor = async (id: string) => {
    try {
      const url = `${window.location.origin}${window.location.pathname}#${id}`
      await navigator.clipboard.writeText(url)
      setCopiedId(id)
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev))
      }, 2000)
    } catch {
      // 瀏覽器不支援 clipboard API 時僅更新 hash
      window.location.hash = id
    }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-12 md:py-16">
      <header className="mb-8 md:mb-10">
        <div className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)]/10 border border-[var(--accent)]/25 px-3 py-1 text-xs font-medium text-[var(--accent)] mb-3">
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          <span>What&apos;s New</span>
        </div>
        <h1 className="text-2xl md:text-3xl font-bold text-[var(--text-primary)] tracking-tight mb-3">
          更新日誌
        </h1>
        <p className="text-base text-[var(--text-secondary)] leading-relaxed">
          追蹤 Vestential 最新上線的量化分析工具、介面優化與資料修正紀錄。
        </p>
      </header>

      <div
        role="tablist"
        aria-label="更新分類篩選"
        className="flex flex-wrap items-center gap-2 mb-8"
      >
        {(['all', 'feature', 'improvement', 'fix'] as FilterOption[]).map(
          (option) => {
            const active = filter === option
            return (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(option)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                  active
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-card)] text-[var(--text-secondary)] border border-white/5 hover:text-[var(--text-primary)] hover:border-white/15'
                }`}
              >
                <span>{FILTER_LABELS[option]}</span>
                <span
                  className={`text-xs ${
                    active ? 'text-white/80' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {counts[option]}
                </span>
              </button>
            )
          },
        )}
      </div>

      {visibleEntries.length === 0 ? (
        <div className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-8 text-center text-sm text-[var(--text-secondary)]">
          目前尚無此分類的更新紀錄。
        </div>
      ) : (
        <ol className="relative space-y-5 before:hidden sm:before:block sm:before:absolute sm:before:left-[7px] sm:before:top-3 sm:before:bottom-3 sm:before:w-px sm:before:bg-white/10">
          {visibleEntries.map((entry, idx) => {
            const meta = CATEGORY_META[entry.category]
            const Icon = meta.icon
            const isLatest = entry.id === LATEST_CHANGELOG_ID && idx === 0
            const isCopied = copiedId === entry.id
            const localized = entry.localized?.[locale]
            const title = localized?.title ?? entry.title
            const summary = localized?.summary ?? entry.summary
            const ctaLabel = localized?.ctaLabel ?? entry.ctaLabel

            return (
              <li
                key={entry.id}
                id={entry.id}
                className="relative sm:pl-7 scroll-mt-24"
              >
                <span
                  aria-hidden="true"
                  className={`hidden sm:block absolute left-0 top-6 w-3.5 h-3.5 rounded-full border-2 border-[var(--bg-primary)] ${
                    isLatest ? 'bg-[var(--accent)]' : 'bg-white/30'
                  }`}
                />
                <article className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-5 hover:border-white/10 transition">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <time
                        dateTime={entry.date}
                        className="text-xs font-mono text-[var(--text-secondary)]"
                      >
                        {entry.date}
                      </time>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}
                      >
                        <Icon className="w-3 h-3" aria-hidden="true" />
                        {meta.label}
                      </span>
                      {isLatest && (
                        <span className="inline-flex items-center rounded-full bg-[var(--accent-red)]/15 border border-[var(--accent-red)]/30 px-2 py-0.5 text-xs font-medium text-[var(--accent-red)]">
                          最新
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyAnchor(entry.id)}
                      className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
                      aria-label={`複製「${title}」的連結`}
                      title="複製此筆更新連結"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[var(--accent-green)]" aria-hidden="true" />
                          <span className="text-[var(--accent-green)]">已複製</span>
                        </>
                      ) : (
                        <>
                          <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span className="hidden sm:inline">連結</span>
                        </>
                      )}
                    </button>
                  </div>

                  <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-2">
                    {title}
                  </h2>
                  <p className="text-sm md:text-base text-[var(--text-secondary)] leading-relaxed">
                    {summary}
                  </p>

                  {entry.href && (
                    <div className="mt-4">
                      <Link
                        href={localizePath(locale, entry.href)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)]/15 hover:bg-[var(--accent)]/25 border border-[var(--accent)]/30 text-[var(--accent)] text-sm font-medium px-3.5 py-2 transition"
                      >
                        <span>{ctaLabel ?? '立即使用'}</span>
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </Link>
                    </div>
                  )}
                </article>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
