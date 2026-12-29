import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getGiftCalendarData, getGiftCompanyItem, type GiftCalendarItem } from '@/lib/gift-map'
import { isRetainedGiftSymbol, isSeoSymbol } from '@/lib/seo-symbols'
import { getStockNameById } from '@stock/database'
import { NextSteps } from '@/components/next-steps'

export const revalidate = 86400

const BASE = 'https://vestential.com'

/**
 * #447 保留策略：先以代號直查紀念品資料（不受清單 LIMIT 截斷）；
 * 查無資料但屬 SEO 個股清單者，保留誠實未公告頁，不直接 404、不杜撰品項。
 */
async function findGift(symbol: string): Promise<{ item: GiftCalendarItem; all: GiftCalendarItem[]; retained: boolean } | null> {
  const direct = await getGiftCompanyItem(symbol).catch(() => null)
  const { items: all } = await getGiftCalendarData({ view: 'active', limit: 30 }).catch(
    () => ({ items: [] as GiftCalendarItem[] }),
  )
  if (direct) return { item: direct, all, retained: false }
  if (!isRetainedGiftSymbol(symbol)) return null
  const stockName = (await getStockNameById(symbol).catch(() => null)) ?? symbol
  const item: GiftCalendarItem = {
    id: `${symbol}-retained`,
    stockId: symbol,
    stockName,
    giftName: '待公告',
    meetingDate: null,
    lastBuyDate: null,
    lastBuyDateFull: null,
    daysLeft: null,
    countdownTag: 'TBD',
    countdownLabel: '日期待公告',
    eligibility: 'UNKNOWN',
    eligibilityLabel: '待公司公告',
    eligibilityColor: 'blue',
    distributionMethod: null,
    distributionLocation: null,
    mopsGiftText: null,
    mopsSourceUrl: null,
    isPopular: false,
  }
  return { item, all, retained: true }
}

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const symbol = decodeURIComponent((await params).symbol ?? '').trim().toUpperCase()
  const found = await findGift(symbol)
  if (!found) return { title: '股東會紀念品｜Vestential' }
  const { item } = found
  const noGiftMeta = item.eligibility === 'NO_GIFT' || item.giftName === '-' || item.giftName === '不發放紀念品'
  const title = noGiftMeta
    ? `${item.stockName}（${symbol}）股東會紀念品：不發放｜最後買進日與領取方式｜Vestential`
    : `${item.stockName}（${symbol}）股東會紀念品：${item.giftName}｜最後買進日與領取方式｜Vestential`
  const description = found.retained
    ? `${item.stockName}（${symbol}）股東會紀念品目前尚未公告（本站尚無該公司紀念品資料）。2027 年股東會時程、最後買進日推算方式與零股領取注意事項一次看，公告後本頁更新，以公開資訊觀測站為準。`
    : noGiftMeta
    ? `${item.stockName}（${symbol}）目前公告不發放股東會紀念品。2027 年股東會時程、最後買進日推算方式與零股領取注意事項一次看，公告異動以公開資訊觀測站為準。`
    : `${item.stockName}（${symbol}）股東會紀念品為「${item.giftName}」${item.lastBuyDateFull ? `，最後買進日 ${item.lastBuyDateFull}` : ''}${item.meetingDate ? `，股東會 ${item.meetingDate}` : ''}。零股股東領取方式與注意事項一次看。`
  return {
    title,
    description,
    alternates: { canonical: `${BASE}/gift-map/${symbol}` },
    openGraph: { title, description, url: `${BASE}/gift-map/${symbol}`, siteName: 'Vestential', type: 'website' },
  }
}

export default async function GiftCompanyPage({ params }: { params: Promise<{ symbol: string }> }) {
  const symbol = decodeURIComponent((await params).symbol ?? '').trim().toUpperCase()
  const found = await findGift(symbol)
  if (!found) notFound()
  const { item, all, retained } = found
  const others = all.filter((i) => i.stockId !== symbol && i.giftName && i.giftName !== '-' && i.giftName !== '不發放紀念品').slice(0, 6)
  const noGift = item.eligibility === 'NO_GIFT' || item.giftName === '-' || item.giftName === '不發放紀念品'
  const pending = !noGift && (item.eligibility === 'UNKNOWN' || item.giftName === '待公告')
  const giftLabel = noGift ? '不發放紀念品' : pending ? '待公司公告' : item.giftName

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: `${item.stockName}（${symbol}）股東會紀念品：${item.giftName}`,
    url: `${BASE}/gift-map/${symbol}`,
    inLanguage: 'zh-TW',
    isPartOf: { '@type': 'WebSite', name: 'Vestential', url: BASE },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首頁', item: BASE },
        { '@type': 'ListItem', position: 2, name: '紀念品地圖', item: `${BASE}/gift-map` },
        { '@type': 'ListItem', position: 3, name: `${item.stockName}（${symbol}）`, item: `${BASE}/gift-map/${symbol}` },
      ],
    },
  }

  const row = (label: string, value: string | null) =>
    value ? (
      <div className="flex gap-3 py-1.5 text-sm">
        <span className="w-28 shrink-0 text-[var(--text-secondary)]">{label}</span>
        <span className="text-[var(--text-primary)]">{value}</span>
      </div>
    ) : null

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <p className="text-xs text-[var(--text-secondary)] mb-1">
        <Link href="/" className="underline">首頁</Link> ／ <Link href="/gift-map" className="underline">紀念品地圖</Link> ／ {item.stockName}
      </p>
      <h1 className="text-2xl font-bold text-[var(--text-primary)] mb-2">
        {item.stockName}（{symbol}）股東會紀念品
      </h1>
      <p className="text-sm text-[var(--text-secondary)] leading-relaxed mb-6">
        今年紀念品：<strong className="text-[var(--text-primary)]">{giftLabel}</strong>
        {noGift && <>。目前公告不發放，不必為了紀念品買進；若之後公告異動，以公開資訊觀測站為準。</>}
        {pending && !retained && <>。品項尚未公告，先看下方時程推算與提醒入口，公告後本頁會更新。</>}
        {retained && <>。本站目前尚無這家公司的紀念品公告資料，先看下方時程推算與提醒入口；公司公告後本頁會更新，實際品項以公開資訊觀測站為準。</>}
        {!noGift && item.lastBuyDateFull && <>。想領取請在 <strong className="text-[var(--text-primary)]">{item.lastBuyDateFull}</strong> 前買進（含零股）並持有至股東會。</>}
      </p>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
        {row('紀念品品項', giftLabel)}
        {row('股東會日期', item.meetingDate)}
        {row('最後買進日', item.lastBuyDateFull)}
        {row('領取資格', item.eligibilityLabel)}
        {row('領取方式', item.distributionMethod)}
        {row('領取地點', item.distributionLocation)}
        {item.mopsSourceUrl && (
          <div className="flex gap-3 py-1.5 text-sm">
            <span className="w-28 shrink-0 text-[var(--text-secondary)]">官方來源</span>
            <a className="text-[var(--accent)]" href={item.mopsSourceUrl} target="_blank" rel="noreferrer">公開資訊觀測站公告 →</a>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4 mt-4">
        <h2 className="text-base font-semibold text-[var(--text-primary)] mb-2">2027 年時程與零股領取注意事項</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--text-secondary)]">
          <li>股東常會多在 5–6 月召開；停止過戶日為股東會前 60 天，最後買進日再往前推 2 個營業日（T+2 交割），多落在 3 月底至 4 月中，確切日期以公司公告為準。</li>
          <li>零股股東能否領取看公司公告：部分公司限電子投票股東、部分限親自出席，領取資格欄位已標示本檔規則。</li>
          <li>電子投票（股東 e 票通）與 eGift 電子紀念品越來越常見；未電子投票可能無法領取，投票期間通常在股東會前約一個月開放。</li>
          <li>代領通常需身分證件與委託書，各公司規定不同，出發前先確認領取地點與期間。</li>
        </ul>
        <p className="mt-3 text-sm">
          <Link className="text-[var(--accent)] font-medium" href="/portfolio?utm_source=vestential&utm_medium=next_step">設定 Email 提醒（最後買進日前通知）→</Link>
        </p>
      </section>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4 mt-4">
        <h2 className="text-base font-semibold text-[var(--text-primary)] mb-2">這家公司還可以看</h2>
        <p className="flex flex-wrap gap-4 text-sm">
          {isSeoSymbol(symbol) ? (
            <Link className="text-[var(--accent)] font-medium" href={`/stock/${symbol}`}>{item.stockName} 估值與填息 →</Link>
          ) : (
            <Link className="text-[var(--accent)] font-medium" href={`/valuation-band/${symbol}`}>{item.stockName} 估值河流圖 →</Link>
          )}
          <Link className="text-[var(--accent)] font-medium" href={`/analyze?symbol=${symbol}`}>AI 分析 {symbol} →</Link>
          <Link className="text-[var(--accent)] font-medium" href="/gift-map">全部紀念品地圖 →</Link>
        </p>
      </section>

      {others.length > 0 && (
        <section className="mt-6">
          <h2 className="text-base font-semibold text-[var(--text-primary)] mb-2">其他熱門紀念品</h2>
          <ul className="grid gap-2 text-sm">
            {others.map((o) => (
              <li key={o.id}>
                <Link className="text-[var(--accent)]" href={`/gift-map/${o.stockId}`}>
                  {o.stockName}（{o.stockId}）：{o.giftName}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <NextSteps steps={[
        { href: '/gift-map', label: '全部紀念品地圖', desc: '依最後買進日倒數看其他公司紀念品與領取資格。' },
        { href: '/ex-dividend', label: '除息行事曆', desc: '同一檔股票的除息日、現金股利與最後買進日。' },
      ]} />

      <p className="mt-8 text-xs text-[var(--text-secondary)] leading-relaxed">
        資料來源：公開資訊觀測站股東會公告，品項與領取方式以公司公告為準。本頁為資訊整理，不構成投資建議。
      </p>
    </main>
  )
}
