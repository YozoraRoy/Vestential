/**
 * 同步階段耗時量測與時限護欄（Issue #240）。
 *
 * 背景：POST /api/portfolio/sync 曾因單一階段（官方股利表抓取逾時 120 秒等）
 * 拖過 Cloudflare 約 100 秒上限回 524。best-effort 階段一律以
 * withStageDeadline 包裝：逾時先回降級結果，背景工作繼續（ensure* 函式
 * 本身永不 throw，完成後結果會快取供下輪使用）。
 */

/** 量測一個 async 階段的耗時（ms，整數）。 */
export async function measureStage<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = Date.now()
  const value = await fn()
  return { value, ms: Date.now() - started }
}

/**
 * 與時限賽跑：promise 在 ms 內完成 → 回其結果（timedOut=false）；
 * 逾時 → 回 fallback（timedOut=true）。底層 promise 不取消（best-effort
 * 工作可在背景完成），並掛上 catch 避免背景失敗變成 unhandled rejection。
 */
export async function withStageDeadline<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
  onTimeout?: () => void,
): Promise<{ value: T; timedOut: boolean }> {
  promise.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<{ value: T; timedOut: boolean }>((resolve) => {
    timer = setTimeout(() => {
      onTimeout?.()
      resolve({ value: fallback, timedOut: true })
    }, ms)
  })
  const work = promise.then((value) => ({ value, timedOut: false }))
  try {
    return await Promise.race([work, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
