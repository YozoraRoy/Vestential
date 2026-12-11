/**
 * /dividend-refill 初次載入決策（Issue #362）：純函式、client-safe、零外部依賴。
 * 無 `?symbol=` 參數時不自動查詢（輸入框已預填 0056，待使用者按查詢或點範例觸發）；
 * 有參數時回傳該標的直接載入（深連結、站內跳轉不受影響）。
 * 標的正規化（大小寫、.TW 後綴）由 `loadSymbol` 負責，此處只判斷「是否自動載入」。
 */
export function resolveInitialSymbol(searchParams: URLSearchParams): string | null {
  const sym = searchParams.get('symbol')?.trim()
  if (!sym) return null
  return sym
}
