'use client'

/**
 * Issue #443：portfolio 表格／排行列表共用可排序欄頭
 * （docs/ui-table-checklist.md §1：th aria-sort＋button＋▲▼，當前欄高亮、其餘 none）。
 * 排序語意（空值永遠最後、穩定）見 lib/table-sort.ts。
 */

import type { ReactNode } from 'react'
import type { SortDir } from '@/lib/table-sort'

function SortIndicator({ active, dir }: { active: boolean; dir: SortDir }) {
  return (
    <span
      aria-hidden="true"
      className={`text-[10px] leading-none ${active ? 'text-[var(--accent)]' : 'opacity-30'}`}
    >
      {active ? (dir === 'asc' ? '▲' : '▼') : '▲▼'}
    </span>
  )
}

export function SortTh({
  label,
  active,
  dir,
  onToggle,
  align = 'left',
  className = 'px-3 py-2.5',
  ascLabel,
  descLabel,
  children,
}: {
  label: string
  active: boolean
  dir: SortDir
  onToggle: () => void
  align?: 'left' | 'right' | 'center'
  /** th 額外 class（padding 等沿用各表既有值；對齊由 align 處理）。 */
  className?: string
  ascLabel?: string
  descLabel?: string
  /** 欄頭附加元素（如 FieldHelp「?」），渲染於排序按鈕之後。 */
  children?: ReactNode
}) {
  const alignClass = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
  return (
    <th
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`${className} whitespace-nowrap font-medium ${alignClass}`}
    >
      <span className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={onToggle}
          aria-label={
            active && (ascLabel || descLabel)
              ? `${label} ${dir === 'asc' ? (ascLabel ?? '') : (descLabel ?? '')}`.trim()
              : label
          }
          className={`inline-flex items-center gap-1 hover:text-[var(--text-primary)] transition ${
            active ? 'text-[var(--accent)] font-semibold' : ''
          }`}
        >
          {label}
          <SortIndicator active={active} dir={dir} />
        </button>
        {children}
      </span>
    </th>
  )
}

/** 非 table 排行列表的排序控制鈕（aria-pressed 表示當前排序欄）。 */
export function SortControlButton({
  label,
  active,
  dir,
  onToggle,
}: {
  label: string
  active: boolean
  dir: SortDir
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
        active
          ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
          : 'border-white/10 bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
      }`}
    >
      {label}
      <SortIndicator active={active} dir={dir} />
    </button>
  )
}
