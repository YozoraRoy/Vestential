/**
 * /ex-dividend 搜尋共用邏輯（Issue #359）：
 * 純函式、client-safe、零外部依賴。
 * 搜尋須跨「填息追蹤」與「未來預告」兩個分頁：使用者在預設追蹤分頁
 * 搜僅在預告的標的（如 00918）時，頁面應自動切到有結果的分頁，
 * 而非顯示「查無符合條件」。
 */

/** 代號／名稱是否符合搜尋字串（不分大小寫、前後空白忽略；空字串視為符合）。 */
export function matchesExDividendQuery(
  symbol: string,
  name: string | null | undefined,
  query: string,
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (symbol.toLowerCase().includes(q)) return true
  if (name && name.toLowerCase().includes(q)) return true
  return false
}

export type ExDividendTab = 'tracking' | 'upcoming'

/**
 * 依搜尋結果決定應顯示的分頁：
 * - 無搜尋字串 → 維持當前分頁。
 * - 當前分頁有結果 → 維持當前分頁。
 * - 當前分頁無結果、另一分頁有結果 → 切到另一分頁。
 * - 兩邊皆無結果 → 維持當前分頁（顯示原本的查無提示）。
 */
export function pickTabForSearch(
  activeTab: ExDividendTab,
  trackingMatches: number,
  upcomingMatches: number,
  query: string,
): ExDividendTab {
  if (!query.trim()) return activeTab
  const activeMatches = activeTab === 'tracking' ? trackingMatches : upcomingMatches
  if (activeMatches > 0) return activeTab
  const otherMatches = activeTab === 'tracking' ? upcomingMatches : trackingMatches
  if (otherMatches > 0) return activeTab === 'tracking' ? 'upcoming' : 'tracking'
  return activeTab
}
