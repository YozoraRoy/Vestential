import { consumeAnalysisQuota, getUsageCount, refundAnalysisQuota } from '@stock/database'
import type { UserRow } from '@stock/database'
import { getDailyAnalysisLimit, getTaiwanDateStr, isAdminUser } from './auth'
import { reportServerError } from './server-alert'

export interface AnalysisQuota {
  allowed: boolean
  used: number
  remaining: number | null
  max: number | null
  unlimited: boolean
}

/** 管理者計數用的內部上限（只為記錄用量與高用量告警，不是產品額度）。 */
const ADMIN_COUNTING_CAP = 1_000_000
export const ADMIN_HIGH_USAGE_ALERT_AT = 50

export async function consumeSiteAnalysisQuota(user: UserRow): Promise<AnalysisQuota> {
  const date = getTaiwanDateStr()
  const admin = await isAdminUser(user)
  const limit = getDailyAnalysisLimit(admin)
  const raw = await consumeAnalysisQuota(user.id, date, limit ?? ADMIN_COUNTING_CAP)
  if (admin) {
    if (raw.used === ADMIN_HIGH_USAGE_ALERT_AT) {
      void reportServerError({
        route: 'AI analysis quota',
        status: 429,
        error: `管理者單日 AI 分析已達 ${ADMIN_HIGH_USAGE_ALERT_AT} 次高用量門檻（無限額度，僅告警）`,
      })
    }
    return { allowed: raw.allowed, used: raw.used, remaining: null, max: null, unlimited: true }
  }
  return { allowed: raw.allowed, used: raw.used, remaining: raw.remaining, max: raw.max, unlimited: false }
}

export async function getSiteAnalysisQuota(user: UserRow): Promise<Omit<AnalysisQuota, 'allowed'>> {
  const admin = await isAdminUser(user)
  const limit = getDailyAnalysisLimit(admin)
  const used = await getUsageCount(user.id, getTaiwanDateStr())
  if (admin) return { used, remaining: null, max: null, unlimited: true }
  return { used, remaining: Math.max(0, (limit ?? 0) - used), max: limit, unlimited: false }
}

export async function refundSiteAnalysisQuota(userId: number): Promise<void> {
  await refundAnalysisQuota(userId, getTaiwanDateStr())
}

export const ANALYSIS_QUOTA_EXHAUSTED_MESSAGE =
  '今日 AI 分析額度已用完（一般帳號全站共用每日 1 次；管理者無限），請明天再試'
