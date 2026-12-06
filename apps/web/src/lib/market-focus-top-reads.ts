/**
 * 「今日必讀」置頂挑選（Issue #322）。
 * getMarketFocus 底層依 published_at DESC 排序（時間序，非重要性），
 * 頁面層以純函式挑選：優先「有相關個股且方向明確（positive／negative）」，
 * 不足額再依原順序補滿；其餘為 rest（維持原順序、不重複）。
 */
export interface TopReadsCandidate {
  related_symbols?: string | null
  impact_direction?: string | null
}

function hasRelatedSymbol(item: TopReadsCandidate): boolean {
  return (item.related_symbols ?? '')
    .split(',')
    .map((s) => s.trim())
    .some((s) => /^\d{4,6}$/.test(s))
}

function hasClearDirection(item: TopReadsCandidate): boolean {
  return item.impact_direction === 'positive' || item.impact_direction === 'negative'
}

export function pickTopReads<T extends TopReadsCandidate>(
  items: readonly T[],
  count = 3,
): { top: T[]; rest: T[] } {
  const top: T[] = []
  for (const item of items) {
    if (top.length >= count) break
    if (hasRelatedSymbol(item) && hasClearDirection(item)) top.push(item)
  }
  if (top.length < count) {
    for (const item of items) {
      if (top.length >= count) break
      if (!top.includes(item)) top.push(item)
    }
  }
  const rest = items.filter((item) => !top.includes(item))
  return { top, rest }
}
