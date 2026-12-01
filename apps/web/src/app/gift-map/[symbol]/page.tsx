import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getGiftCalendarData, type GiftCalendarItem } from '@/lib/gift-map'
import { isSeoSymbol } from '@/lib/seo-symbols'

export const revalidate = 86400

const BASE = 'https://vestential.com'

async function findGift(symbol: string): Promise<{ item: GiftCalendarItem; all: GiftCalendarItem[] } | null> {
  const all: GiftCalendarItem[] = []
  for (const view of ['active', 'review'] as const) {
    const { items } = await getGiftCalendarData({ view, limit: 1000 }).catch(() => ({ items: [] as GiftCalendarItem[] }))
    all.push(...items)
  }
  const item = all.find((i) => i.stockId === symbol)
  return item ? { item, all } : null
}

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const symbol = decodeURIComponent((await params).symbol ?? '').trim().toUpperCase()
  const found = await findGift(symbol)
  if (!found) return { title: '股東會紀念品｜Vestential' }
  const { item } = found
  const title = `${item.stockName}（${symbol}）股東會紀念品：${item.giftName}｜最後買進日與領取方式｜Vestential`
  const description = `${item.stockName}（${symbol}）股東會紀念品為「${item.giftName}」${item.lastBuyDateFull ? `，最後買進日 ${item.lastBuyDateFull}` : ''}${item.meetingDate ? `，股東會 ${item.meetingDate}` : ''}。零股股東領取方式與注意事項一次看。`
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
  const { item, all } = found
  const others = all.filter((i) => i.stockId !== symbol).slice(0, 6)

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
        今年紀念品：<strong className="text-[var(--text-primary)]">{item.giftName}</strong>
        {item.lastBuyDateFull && <>。想領取請在 <strong className="text-[var(--text-primary)]">{item.lastBuyDateFull}</strong> 前買進（含零股）並持有至股東會。</>}
      </p>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
        {row('紀念品品項', item.giftName)}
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

      <p className="mt-8 text-xs text-[var(--text-secondary)] leading-relaxed">
        資料來源：公開資訊觀測站股東會公告，品項與領取方式以公司公告為準。本頁為資訊整理，不構成投資建議。
      </p>
    </main>
  )
}
