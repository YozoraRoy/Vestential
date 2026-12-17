'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { localizePath } from '@/i18n/paths'
import type { Locale } from '@/i18n/config'
import { trackEvent } from '@/lib/analytics'

export interface HomeRebalanceBannerItem {
  etfSymbols: string[]
  effectiveDate: string
  /** 已公告名單的納入／刪除檔數；名單未公布（upcomingReviews）為 null。 */
  adds: number | null
  removes: number | null
}

const COPY: Record<
  Locale,
  {
    prefix: string
    effective: (date: string) => string
    changes: (adds: number, removes: number) => string
    pending: string
    cta: string
    close: string
  }
> = {
  'zh-TW': {
    prefix: 'ETF 換股窗口期',
    effective: (date) => `${date} 生效`,
    changes: (adds, removes) => `${adds} 進 ${removes} 出`,
    pending: '名單待官方公告',
    cta: '看本輪名單 →',
    close: '關閉換股橫幅',
  },
  en: {
    prefix: 'ETF rebalance window',
    effective: (date) => `effective ${date}`,
    changes: (adds, removes) => `${adds} adds / ${removes} removals`,
    pending: 'list pending official announcement',
    cta: 'See this round →',
    close: 'Dismiss rebalance banner',
  },
  ja: {
    prefix: 'ETF銘柄入替期間',
    effective: (date) => `${date} 発効`,
    changes: (adds, removes) => `${adds} 追加 ${removes} 除外`,
    pending: 'リストは公式発表待ち',
    cta: '今回のリストを見る →',
    close: '入替バナーを閉じる',
  },
}

/**
 * 首頁 ETF 換股季橫幅（Issue #376）：資料驅動、窗口期外由 server 不渲染；
 * 關閉狀態以當期（最早）生效日為 key 存 localStorage，下一輪自動重現。
 */
export function HomeRebalanceBanner({
  locale,
  items,
}: {
  locale: Locale
  items: HomeRebalanceBannerItem[]
}) {
  const t = COPY[locale] ?? COPY['zh-TW']
  const dismissKey =
    items.length > 0
      ? `vestential:etf-rebalance-banner-dismissed:${items[0]!.effectiveDate}`
      : null
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!dismissKey) return
    try {
      setVisible(localStorage.getItem(dismissKey) !== '1')
    } catch {
      setVisible(true)
    }
  }, [dismissKey])

  if (!visible || items.length === 0) return null

  const summary = items
    .map((item) => {
      const detail =
        item.adds !== null && item.removes !== null
          ? t.changes(item.adds, item.removes)
          : t.pending
      return `${item.etfSymbols.join('／')} ${detail} · ${t.effective(item.effectiveDate)}`
    })
    .join('；')

  return (
    <div
      // 父容器 space-y-12 在 Tailwind v4 設 margin-block-end，與 mb-* 衝突會造成重疊，
      // 故間距用 inline style 固定；關閉時元件不渲染、不留空白（#380）。
      style={{ marginBottom: '1.5rem' }}
      className="flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-xs sm:items-center sm:text-sm"
    >
      <p className="min-w-[12rem] flex-1 text-[var(--text-primary)]">
        <span className="font-bold text-amber-300">{t.prefix}：</span>
        <span>{summary}</span>
      </p>
      <Link
        href={localizePath(locale, '/etf-rebalance')}
        onClick={() =>
          trackEvent('etf_rebalance_banner_click', {
            effective_date: items[0]!.effectiveDate,
          })
        }
        className="shrink-0 font-bold text-[var(--accent)] hover:underline"
      >
        {t.cta}
      </Link>
      <button
        type="button"
        aria-label={t.close}
        onClick={() => {
          setVisible(false)
          try {
            if (dismissKey) localStorage.setItem(dismissKey, '1')
          } catch {
            // localStorage 不可用時僅本次隱藏
          }
        }}
        className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  )
}
