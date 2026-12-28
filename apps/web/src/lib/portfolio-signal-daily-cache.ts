/**
 * AI 持股訊號當日快取判定（#436 後續，Roy 2026-12-29）。
 *
 * 同一台北日曆日內，同一使用者＋同一標的（或同一全分析範圍）只送一次 AI：
 * 重按只回保存結果、不重送、不扣額度，即使前端帶 force、價格大動或持股
 * 組合變動也一樣——同日重複分析沒有新資訊。隔日結果標過期，可重新分析。
 *
 * 例外：AI 失敗降級的確定性摘要（source='deterministic'）不鎖定，
 * 使用者可同日重試 AI（額度在降級時已返還）。
 */

export interface DailyCacheCandidate {
  generatedAt: string
  source: string
}

/** 台北日曆日字串 YYYY-MM-DD；無效日期回 null。 */
export function taiwanDateStrOf(date: Date): string | null {
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(date)
}

export function isSameTaiwanDay(generatedAt: string, now: Date = new Date()): boolean {
  const generated = taiwanDateStrOf(new Date(generatedAt))
  const today = taiwanDateStrOf(now)
  return generated != null && today != null && generated === today
}

/** 今日已成功產生的 AI 結果：同日一律重用，不重送。 */
export function shouldReuseDailyCache(
  candidate: DailyCacheCandidate | null | undefined,
  now: Date = new Date(),
): boolean {
  return candidate?.source === 'ai' && isSameTaiwanDay(candidate.generatedAt, now)
}

/** 非今日的 AI 結果：可免費重看，但標過期、允許重新分析。 */
export function isStaleDailyCache(
  candidate: DailyCacheCandidate | null | undefined,
  now: Date = new Date(),
): boolean {
  return candidate?.source === 'ai' && !isSameTaiwanDay(candidate.generatedAt, now)
}
