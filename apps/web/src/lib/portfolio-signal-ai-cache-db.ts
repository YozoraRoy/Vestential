/**
 * #449 AI 持股解讀同日快取 DB 持久化。
 *
 * user＋cache_key（標的或全分析範圍）＋台北日冪等：重啟後同日仍重用
 * 已保存 AI 結果，不重送、不扣額度。只存成功 AI 結果（source='ai'）；
 * 降級確定性摘要不入表、不鎖定，使用者可同日重試。
 * DB 讀寫失敗一律降級（回 null／靜默），呼叫端退回記憶體快取，不中斷服務。
 */
import { dbExecute, dbQueryFirst } from '@stock/database'
import { taiwanDateStrOf } from './portfolio-signal-daily-cache'

export interface CachedAiResult {
  source: string
  generatedAt: string
}

export function singleCacheKey(market: string, symbol: string): string {
  return `single:${market}:${symbol.trim().toUpperCase()}`
}

export function batchCacheKey(scope: string): string {
  return `batch:${scope}`
}

/** 解析 DB 存的 result_json；形狀不符（缺 source/generatedAt）回 null 當作無快取。 */
export function parseCachedAiResult(json: string | null | undefined): CachedAiResult | null {
  if (!json) return null
  try {
    const obj = JSON.parse(json)
    if (!obj || typeof obj !== 'object') return null
    if (typeof obj.source !== 'string' || typeof obj.generatedAt !== 'string') return null
    return obj as CachedAiResult
  } catch {
    return null
  }
}

/** 讀最新一筆（同日優先由呼叫端以 shouldReuseDailyCache 判定，隔日標過期）。 */
export async function loadSignalAiCache<T extends CachedAiResult>(
  userId: number,
  cacheKey: string,
): Promise<{ result: T; fingerprint: string | null } | null> {
  try {
    const row = await dbQueryFirst<{ result_json: string; fingerprint: string | null }>(
      `SELECT result_json, fingerprint FROM portfolio_signal_ai_cache
       WHERE user_id = @userId AND cache_key = @cacheKey
       ORDER BY taipei_date DESC, id DESC LIMIT 1`,
      { userId, cacheKey },
    )
    const result = parseCachedAiResult(row?.result_json) as T | null
    if (!result) return null
    return { result, fingerprint: row?.fingerprint ?? null }
  } catch {
    return null
  }
}

/**
 * 保存成功 AI 結果（同 user＋key＋台北日先刪後寫，unique index 兜底競態）。
 * 降級結果（source != 'ai'）不保存，確保同日可重試。
 */
export async function saveSignalAiCache(
  userId: number,
  cacheKey: string,
  result: CachedAiResult,
  fingerprint?: string | null,
): Promise<boolean> {
  if (result.source !== 'ai') return false
  const taipeiDate = taiwanDateStrOf(new Date(result.generatedAt))
  if (!taipeiDate) return false
  try {
    await dbExecute(
      `DELETE FROM portfolio_signal_ai_cache
       WHERE user_id = @userId AND cache_key = @cacheKey AND taipei_date = @taipeiDate`,
      { userId, cacheKey, taipeiDate },
    )
    await dbExecute(
      `INSERT INTO portfolio_signal_ai_cache
         (user_id, cache_key, taipei_date, source, result_json, fingerprint, generated_at)
       VALUES (@userId, @cacheKey, @taipeiDate, @source, @resultJson, @fingerprint, @generatedAt)`,
      {
        userId,
        cacheKey,
        taipeiDate,
        source: result.source,
        resultJson: JSON.stringify(result),
        fingerprint: fingerprint ?? null,
        generatedAt: result.generatedAt,
      },
    )
    return true
  } catch {
    return false
  }
}
