'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { BellRing, CheckCircle2 } from 'lucide-react'
import { localizePath } from '@/i18n/paths'
import type { Locale } from '@/i18n/config'
import { trackEvent } from '@/lib/analytics'

const COPY: Record<
  Locale,
  {
    enable: string
    enabled: string
    manage: string
    login: string
    saving: string
    error: string
    success: string
  }
> = {
  'zh-TW': {
    enable: '水位變燈時 Email 通知我（免上傳持股）',
    enabled: '已開啟水位變燈通知',
    manage: '管理設定',
    login: '登入開啟水位變燈 Email 通知（免上傳持股）',
    saving: '開啟中…',
    error: '開啟失敗，請稍後再試',
    success: '已開啟，水位變燈當天寄信通知你',
  },
  en: {
    enable: 'Email me when the market level changes (no holdings upload)',
    enabled: 'Market-level email alerts are on',
    manage: 'Manage settings',
    login: 'Log in to enable market-level email alerts (no holdings upload)',
    saving: 'Enabling…',
    error: 'Could not enable alerts; please try again',
    success: 'Enabled — we will email you when the level changes',
  },
  ja: {
    enable: '水準変化時にメール通知（保有アップロード不要）',
    enabled: '水準変化メール通知は有効です',
    manage: '設定を管理',
    login: 'ログインして水準変化メール通知を有効化（保有アップロード不要）',
    saving: '有効化中…',
    error: '有効化に失敗しました。後でもう一度お試しください',
    success: '有効化しました。水準変化の当日にメールします',
  },
}

type State = 'loading' | 'unauthenticated' | 'disabled' | 'enabled' | 'saving'

/**
 * 首頁水位卡 Email 輕量入口（Issue #376）：沿用既有會員 API，
 * 已登入一鍵開啟 market_level（不要求先上傳持股），未登入導向登入後回首頁。
 * 與 /portfolio 的 AlertSettingsCard 共用同一份後端設定。
 */
export function HomeMarketLevelAlertCta({
  locale,
  isLoggedIn,
}: {
  locale: Locale
  isLoggedIn: boolean
}) {
  const t = COPY[locale] ?? COPY['zh-TW']
  const [state, setState] = useState<State>(isLoggedIn ? 'loading' : 'unauthenticated')
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!isLoggedIn) return
    let cancelled = false
    fetch('/api/email-alerts/settings')
      .then(async (res) => {
        if (cancelled) return
        if (res.status === 401) {
          setState('unauthenticated')
          return
        }
        const data = await res.json().catch(() => null)
        if (cancelled) return
        const setting = Array.isArray(data?.settings)
          ? data.settings.find(
              (s: { alertType?: string }) => s.alertType === 'market_level',
            )
          : null
        setState(setting?.enabled ? 'enabled' : 'disabled')
      })
      .catch(() => {
        if (!cancelled) setState('disabled')
      })
    return () => {
      cancelled = true
    }
  }, [isLoggedIn])

  const enable = async () => {
    setState('saving')
    setMessage(null)
    try {
      const res = await fetch('/api/email-alerts/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alertType: 'market_level', enabled: true }),
      })
      if (res.status === 401) {
        setState('unauthenticated')
        return
      }
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.success) throw new Error('save failed')
      setState('enabled')
      setMessage(t.success)
      trackEvent('market_level_alert_toggle', { enabled: true, source: 'home' })
    } catch {
      setState('disabled')
      setMessage(t.error)
    }
  }

  // 載入中保留同等高度佔位，避免已登入用戶水位卡高度跳動（CLS）
  if (state === 'loading') return <div className="mt-3 h-7" aria-hidden="true" />

  return (
    <div className="mt-3">
      {state === 'unauthenticated' ? (
        <Link
          href={`${localizePath(locale, '/login')}?redirect=${encodeURIComponent(localizePath(locale, '/'))}`}
          onClick={() => trackEvent('market_level_alert_login_click', { source: 'home' })}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline"
        >
          <BellRing className="w-3.5 h-3.5" />
          <span>{t.login}</span>
        </Link>
      ) : state === 'enabled' ? (
        <p className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-emerald-300">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{t.enabled}</span>
          <span aria-hidden="true">·</span>
          <Link href={localizePath(locale, '/portfolio')} className="text-[var(--accent)] hover:underline">
            {t.manage}
          </Link>
        </p>
      ) : (
        <button
          type="button"
          disabled={state === 'saving'}
          onClick={enable}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/20 disabled:opacity-50 transition"
        >
          <BellRing className="w-3.5 h-3.5" />
          <span>{state === 'saving' ? t.saving : t.enable}</span>
        </button>
      )}
      {message && (
        <p role="status" className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
          {message}
        </p>
      )}
    </div>
  )
}
