/**
 * 社群發布平台單一開關（2026-11 起只留 Threads）。
 *
 * 目的：Instagram／Facebook 的「發布」與「Token 偵測」全部停止，
 * 只保留 Threads；IG／FB 的發布實作與 DB 型別仍保留（不接線），
 * 日後要恢復只要改這裡（後台 UI 需一併還原）。
 */
import { getAgentSetting, setAgentSetting } from '@stock/database'
import type { SocialPostPlatform } from '@stock/database'

export const ACTIVE_SOCIAL_PLATFORMS = ['threads'] as const satisfies readonly SocialPostPlatform[]

export type ActiveSocialPlatform = (typeof ACTIVE_SOCIAL_PLATFORMS)[number]

/** Threads 總開關設定鍵（on＝啟用；off＝暫停所有 Threads 自動發送與 Token 告警，預設 off）。 */
export const THREADS_ENABLED_SETTING_KEY = 'social.threads_enabled'

/** 是否為目前啟用的社群平台（用於 API 過濾，避免手動指定 IG／FB 仍被執行）。 */
export function isActiveSocialPlatform(p: string): p is ActiveSocialPlatform {
  return (ACTIVE_SOCIAL_PLATFORMS as readonly string[]).includes(p)
}

/** 解析 DB 設定值：僅 'on' / 'true' / '1' 視為啟用，其餘（含空值）一律視為關閉。 */
export function parseThreadsEnabledValue(raw: string | null | undefined): boolean {
  if (!raw) return false
  const normalized = raw.trim().toLowerCase()
  return normalized === 'on' || normalized === 'true' || normalized === '1'
}

/** 讀取 Threads 自動發送總開關（DB 讀取異常時 fail-closed 回傳 false，避免誤發）。 */
export async function isThreadsEnabled(): Promise<boolean> {
  try {
    const raw = await getAgentSetting(THREADS_ENABLED_SETTING_KEY)
    return parseThreadsEnabledValue(raw)
  } catch (e) {
    console.warn('[Social] 讀取 social.threads_enabled 失敗，視為關閉:', e)
    return false
  }
}

/** 更新 Threads 自動發送總開關至 agent_settings。 */
export async function setThreadsEnabled(enabled: boolean): Promise<boolean> {
  await setAgentSetting({
    key: THREADS_ENABLED_SETTING_KEY,
    value: enabled ? 'on' : 'off',
    category: 'social',
    label: 'Threads 自動發送總開關',
  })
  return enabled
}
