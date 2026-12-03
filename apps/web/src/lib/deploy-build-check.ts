export interface BuildInfo {
  version: string
  builtAt: string
}

/**
 * 判斷 `/api/health` 回傳是否確認已由目標版本（expectedVersion）的新容器服務。
 *
 * 四態契約（#157 / #186）：
 * - 版本相符且不為 `'unknown'` -> `true`
 * - 版本不符 -> `false`
 * - 缺 `build` 或 `build.version` 欄位／格式無效 -> `false`
 * - `version === 'unknown'` 或 `expectedVersion === 'unknown'` -> `false`
 */
export function isNewBuildServed(body: unknown, expectedVersion: string): boolean {
  if (!expectedVersion || expectedVersion === 'unknown') return false
  let payload: unknown = body
  if (typeof payload === 'string') {
    const trimmed = payload.trim()
    if (!trimmed) return false
    try {
      payload = JSON.parse(trimmed)
    } catch {
      return false
    }
  }
  if (!payload || typeof payload !== 'object') return false
  const build = (payload as { build?: unknown }).build
  if (!build || typeof build !== 'object') return false
  const version = (build as { version?: unknown }).version
  if (typeof version !== 'string' || !version || version === 'unknown') return false
  return version === expectedVersion
}

/**
 * Deploy 把關判定（#299）：新版 build 已被服務，且 app 本身活著（`appOk === true`）。
 *
 * 與過往 `ok === true && isNewBuildServed(...)` 的差異：health 的 `ok` 混入資料新鮮度
 * error（如 oddlot_stale），曾使 zipdeploy 成功、新版已上線的部署被誤標 failure。
 * 改以 `appOk` 把關後，資料管線落後只影響 health 的 `ok`（告警照常），不綁架部署結論。
 * - body 無法解析／缺 `build`／版本不符 -> `false`（沿用 isNewBuildServed 契約）
 * - 缺 `appOk` 欄位（舊版 build 尚未提供此欄位）-> `false`（保守：等新版上線再確認）
 */
export function isDeployHealthy(body: unknown, expectedVersion: string): boolean {
  if (!isNewBuildServed(body, expectedVersion)) return false
  let payload: unknown = body
  if (typeof payload === 'string') {
    const trimmed = payload.trim()
    if (!trimmed) return false
    try {
      payload = JSON.parse(trimmed)
    } catch {
      return false
    }
  }
  if (!payload || typeof payload !== 'object') return false
  return (payload as { appOk?: unknown }).appOk === true
}
