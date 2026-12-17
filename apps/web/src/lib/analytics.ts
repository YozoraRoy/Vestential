/**
 * GA4 自訂事件輕量 helper（Issue #374）。
 * 站內連結不再帶 utm_*（會覆蓋外部歸因並切斷 session），改以自訂事件量測。
 * SSR 安全；window.gtag 不存在（未載入／被封鎖）時靜默跳過，絕不拋錯。
 */
export type AnalyticsParams = Record<string, string | number | boolean>

type GtagWindow = Window & {
  gtag?: (command: 'event', eventName: string, params?: AnalyticsParams) => void
}

export function trackEvent(eventName: string, params?: AnalyticsParams): void {
  if (typeof window === 'undefined') return
  try {
    ;(window as GtagWindow).gtag?.('event', eventName, params)
  } catch {
    // 量測失敗不影響使用者操作
  }
}
