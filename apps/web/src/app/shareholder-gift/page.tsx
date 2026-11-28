'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Gift, Search, Clock, AlertTriangle } from 'lucide-react'
import { WorkspaceBackLink } from '@/components/workspace-back-link'
import { useI18n } from '@/i18n/LanguageProvider'
import { localizePath } from '@/i18n/paths'
import type { Locale } from '@/i18n/config'
import { calcShareholderGiftNetBenefit } from '@/lib/shareholder-gift'

interface GiftApiData {
  stockId: string
  stockName: string | null
  price: number | null
  giftName: string | null
  giftEstimatedValue: number | null
  lastBuyDate: string | null
  meetingDate: string | null
  eligibility: string
  eligibilityLabel: string | null
  today: string
  source: string
  updatedAt: string
}

const COPY: Record<
  Locale,
  {
    title: string
    subtitle: string
    toGiftMap: string
    stockLabel: string
    sharesLabel: string
    giftValueLabel: string
    proxyFeeLabel: string
    searchBtn: string
    loading: string
    notFound: string
    noGiftValue: string
    netBenefitLabel: string
    countdownLabel: string
    expiredText: string
    todayText: string
    daysLeftText: (d: number) => string
    noDateText: string
    stockCostLabel: string
    feeLabel: string
    totalOutlayLabel: string
    marketRefNote: string
    disclaimer: string
  }
> = {
  'zh-TW': {
    title: '股東會紀念品淨效益試算器',
    subtitle: '輸入持股股數、紀念品市場參考估值與代領費，試算扣除零股買進成本後的真實淨效益與最後過戶日倒數。',
    toGiftMap: '前往紀念品攻略地圖 →',
    stockLabel: '股票代號',
    sharesLabel: '參與股數（0 = 已持有/不買股）',
    giftValueLabel: '紀念品市場參考估值 (NT$)',
    proxyFeeLabel: '代領費／車資成本 (NT$)',
    searchBtn: '查詢標的',
    loading: '查詢中…',
    notFound: '查無此股票代號，請確認後重試。',
    noGiftValue: '資料未取得（請於上方輸入市場參考估值）',
    netBenefitLabel: '預估淨效益',
    countdownLabel: '最後買進日倒數',
    expiredText: '已錯過（最後買進日已過）',
    todayText: '🔥 今日最後買進！',
    daysLeftText: (d) => `剩 ${d} 天`,
    noDateText: '資料未取得',
    stockCostLabel: '零股買進成本',
    feeLabel: '券商手續費',
    totalOutlayLabel: '總現金支出',
    marketRefNote: '紀念品估值無官方來源，屬市場參考價；最後過戶日請以公開資訊觀測站及開會通知書為準。',
    disclaimer: '本試算僅供參考，不構成投資建議。零股買賣受市場價格波動與券商手續費低消影響。',
  },
  en: {
    title: 'Shareholder Gift Net Benefit Calculator',
    subtitle: 'Estimate net benefit after odd-lot purchase cost, brokerage fees, and proxy pickup fee, plus last-buy countdown.',
    toGiftMap: 'View Gift Map →',
    stockLabel: 'Stock Symbol',
    sharesLabel: 'Shares (0 = already held)',
    giftValueLabel: 'Market Ref Gift Value (NT$)',
    proxyFeeLabel: 'Proxy / Pickup Fee (NT$)',
    searchBtn: 'Lookup',
    loading: 'Loading…',
    notFound: 'Symbol not found.',
    noGiftValue: 'Not available (enter market reference value above)',
    netBenefitLabel: 'Estimated Net Benefit',
    countdownLabel: 'Last-Buy Countdown',
    expiredText: 'Expired (Missed)',
    todayText: 'Last Day Today!',
    daysLeftText: (d) => `${d} days left`,
    noDateText: 'Unavailable',
    stockCostLabel: 'Odd-Lot Purchase Cost',
    feeLabel: 'Brokerage Fee',
    totalOutlayLabel: 'Total Cash Outlay',
    marketRefNote: 'Gift values are unofficial market references. Verify official record dates on MOPS.',
    disclaimer: 'For informational reference only; not investment advice.',
  },
  ja: {
    title: '株主優待・記念品 純便益シミュレーター',
    subtitle: '単元未満株の買付コスト・手数料・代理受取費用を差し引いた純便益と最終買付日までの残日数を試算します。',
    toGiftMap: '記念品マップへ →',
    stockLabel: '銘柄コード',
    sharesLabel: '買付株数（0 = 保有済み）',
    giftValueLabel: '記念品市場参考価格 (NT$)',
    proxyFeeLabel: '代理受取・交通費 (NT$)',
    searchBtn: '照会',
    loading: '照会中…',
    notFound: '該当銘柄が見つかりません。',
    noGiftValue: '未取得（上の市場参考価格を入力してください）',
    netBenefitLabel: '予想純便益',
    countdownLabel: '最終買付日まで',
    expiredText: '期限切れ（対象外）',
    todayText: '本日が最終買付日！',
    daysLeftText: (d) => `残り ${d} 日`,
    noDateText: '未取得',
    stockCostLabel: '株式買付コスト',
    feeLabel: '売買手数料',
    totalOutlayLabel: '総現金支出',
    marketRefNote: '記念品の評価額は市場参考価格です。正確な権利確定日はMOPSでご確認ください。',
    disclaimer: '本試算は参考情報であり、投資助言ではありません。',
  },
}

export default function ShareholderGiftPage() {
  const { locale } = useI18n()
  const t = COPY[locale] ?? COPY['zh-TW']

  const [stockInput, setStockInput] = useState('2002')
  const [shares, setShares] = useState(1)
  const [giftValueInput, setGiftValueInput] = useState('150')
  const [proxyFee, setProxyFee] = useState(30)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<GiftApiData | null>(null)

  const lookup = async (target: string) => {
    const clean = target.trim().toUpperCase()
    if (!clean) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/shareholder-gift?stockId=${encodeURIComponent(clean)}`)
      if (res.status === 404) {
        setData(null)
        setError(t.notFound)
        return
      }
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error || t.notFound)
      setData(json)
    } catch (e: any) {
      setError(e?.message || t.notFound)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void lookup('2002')
  }, [])

  const parsedGiftValue = giftValueInput.trim() === '' ? null : Number(giftValueInput)
  const effectiveGiftValue =
    data?.giftEstimatedValue ??
    (parsedGiftValue != null && Number.isFinite(parsedGiftValue) && parsedGiftValue >= 0
      ? parsedGiftValue
      : null)

  const benefit = useMemo(() => {
    if (!data) return null
    return calcShareholderGiftNetBenefit({
      shares,
      price: data.price,
      giftValue: effectiveGiftValue,
      proxyFee,
      lastBuyDate: data.lastBuyDate,
      meetingDate: data.meetingDate,
      today: data.today,
    })
  }, [data, shares, effectiveGiftValue, proxyFee])

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <WorkspaceBackLink />
        <Link
          href={localizePath(locale, '/gift-map')}
          className="text-xs font-medium text-[var(--accent)] hover:underline"
        >
          {t.toGiftMap}
        </Link>
      </div>

      <header className="space-y-2">
        <div className="flex items-center gap-2.5">
          <Gift className="w-6 h-6 text-[var(--accent)]" />
          <h1 className="text-2xl font-bold text-[var(--text-primary)]">{t.title}</h1>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">{t.subtitle}</p>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void lookup(stockInput)
        }}
        className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.stockLabel}</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={stockInput}
              onChange={(e) => setStockInput(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-3 py-2 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:opacity-90 shrink-0 flex items-center gap-1"
            >
              <Search className="w-3.5 h-3.5" />
              {t.searchBtn}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.sharesLabel}</label>
          <input
            type="number"
            min={0}
            value={shares}
            onChange={(e) => setShares(Math.max(0, Number(e.target.value) || 0))}
            className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.giftValueLabel}</label>
          <input
            type="number"
            min={0}
            value={giftValueInput}
            onChange={(e) => setGiftValueInput(e.target.value)}
            className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.proxyFeeLabel}</label>
          <input
            type="number"
            min={0}
            value={proxyFee}
            onChange={(e) => setProxyFee(Math.max(0, Number(e.target.value) || 0))}
            className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </div>
      </form>

      {loading && <p className="text-sm text-[var(--text-muted)]">{t.loading}</p>}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
        </div>
      )}

      {data && benefit && (
        <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h2 className="text-lg font-bold text-[var(--text-primary)]">
                {data.stockId} {data.stockName ?? ''}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                {data.giftName ?? t.noDateText} · {data.eligibilityLabel ?? data.eligibility}
              </p>
            </div>
            <div className="text-right text-xs text-[var(--text-secondary)] tabular-nums">
              <div>{data.price != null ? `NT$ ${data.price.toFixed(2)}` : '—'}</div>
              <div>{data.updatedAt.slice(0, 10)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm tabular-nums">
            <div className="rounded-lg bg-white/5 p-3.5">
              <div className="text-xs text-[var(--text-secondary)]">{t.netBenefitLabel}</div>
              <div
                className={`text-xl font-bold font-mono mt-1 ${
                  benefit.netBenefit == null
                    ? 'text-[var(--text-muted)]'
                    : benefit.netBenefit > 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                }`}
              >
                {benefit.netBenefit == null
                  ? '—'
                  : `${benefit.netBenefit > 0 ? '+' : benefit.netBenefit < 0 ? '-' : ''}NT$ ${Math.abs(benefit.netBenefit).toLocaleString()}`}
              </div>
              {effectiveGiftValue == null && (
                <p className="text-[11px] text-amber-300 mt-1">{t.noGiftValue}</p>
              )}
            </div>

            <div className="rounded-lg bg-white/5 p-3.5">
              <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                {t.countdownLabel}
              </div>
              <div className="text-base font-bold mt-1">
                {benefit.daysLeft == null
                  ? t.noDateText
                  : benefit.isExpired
                    ? <span className="text-rose-400">{t.expiredText}</span>
                    : benefit.daysLeft === 0
                      ? <span className="text-amber-300">{t.todayText}</span>
                      : <span className="text-emerald-400">{t.daysLeftText(benefit.daysLeft)}</span>}
              </div>
              {data.lastBuyDate && (
                <div className="text-[11px] text-[var(--text-secondary)] mt-1">{data.lastBuyDate}</div>
              )}
            </div>

            <div className="rounded-lg bg-white/5 p-3.5">
              <div className="text-xs text-[var(--text-secondary)]">{t.stockCostLabel}</div>
              <div className="text-base font-bold font-mono mt-1">
                {benefit.stockCost != null ? `NT$ ${benefit.stockCost.toLocaleString()}` : '—'}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-1">
                {t.feeLabel}: {benefit.brokerFee != null ? `NT$ ${benefit.brokerFee.toLocaleString()}` : '—'}
              </div>
            </div>

            <div className="rounded-lg bg-white/5 p-3.5">
              <div className="text-xs text-[var(--text-secondary)]">{t.totalOutlayLabel}</div>
              <div className="text-base font-bold font-mono mt-1">
                {benefit.totalCashOutlay != null ? `NT$ ${benefit.totalCashOutlay.toLocaleString()}` : '—'}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 border border-amber-500/20 p-3 text-xs text-amber-200/90">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p>{t.marketRefNote}</p>
              <p className="mt-1 text-[var(--text-muted)]">{t.disclaimer}</p>
            </div>
          </div>
        </section>
      )}
    </main>
  )
}
