import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { taipeiTodayStr } from '@stock/database'
import { getMonthDividends, listDividendMonths, parseMonthParam, shiftMonth, summarizeMonth } from '@/lib/ex-dividend-month'
import { isSeoSymbol } from '@/lib/seo-symbols'
import type { StockMultilingualName } from '@stock/core'
import { resolveServerStockNames, resolveStockDisplayName } from '@/lib/stock-names-server'

export const revalidate = 86400

const BASE = 'https://vestential.com'

function fmt(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export async function generateMetadata({ params }: { params: Promise<{ month: string }> }): Promise<Metadata> {
  const p = parseMonthParam((await params).month)
  if (!p) return { title: '除息月曆｜Vestential' }
  const rows = await getMonthDividends(p.key)
  const title = `${p.year} 年 ${p.month} 月除息月曆：${rows.length} 家除息清單、最後買進日與現金股利｜Vestential`
  const description = `${p.key} 台股除息行事曆：共 ${rows.length} 家公司除息，含除息日、最後買進日、現金股利與預定入帳日，並連結各公司配息、填息紀錄與估值。`
  return {
    title,
    description,
    alternates: { canonical: `${BASE}/ex-dividend/${p.key}` },
    openGraph: { title, description, url: `${BASE}/ex-dividend/${p.key}`, siteName: 'Vestential', type: 'website' },
  }
}

export default async function ExDividendMonthPage({ params }: { params: Promise<{ month: string }> }) {
  const p = parseMonthParam((await params).month)
  if (!p) notFound()
  const rows = await getMonthDividends(p.key)
  if (rows.length === 0) notFound()
  const summary = summarizeMonth(rows)
  const today = taipeiTodayStr()
  const months: string[] = await listDividendMonths(Number(today.slice(0, 4))).catch(() => [] as string[])
  const prevKey = shiftMonth(p.key, -1)
  const nextKey = shiftMonth(p.key, 1)

  const names: Record<string, StockMultilingualName> = await resolveServerStockNames(
    rows.map((r) => r.symbol),
    { marketHint: 'TW', source: 'ex_dividend_month', syncIfNeeded: false },
  ).catch(() => ({}))

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: `${p.year} 年 ${p.month} 月除息月曆`,
    url: `${BASE}/ex-dividend/${p.key}`,
    inLanguage: 'zh-TW',
    isPartOf: { '@type': 'WebSite', name: 'Vestential', url: BASE },
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <p className="text-xs text-[var(--text-secondary)] mb-1">
        <Link href="/" className="underline">首頁</Link> ／ <Link href="/ex-dividend" className="underline">除息行事曆</Link> ／ 月曆
      </p>
      <h1 className="text-2xl font-bold text-[var(--text-primary)] mb-2">
        {p.year} 年 {p.month} 月除息月曆
      </h1>
      <p className="text-sm text-[var(--text-secondary)] leading-relaxed mb-6">
        本月共 {summary.count} 家公司除息（分布於 {summary.tradingDays} 個除息日）
        {summary.announcedCount > 0 && <>，已公告 {summary.announcedCount} 家平均現金股利 {fmt(summary.avgCash, 4)} 元、最高 {fmt(summary.maxCash, 4)} 元</>}
        {summary.pendingCount > 0 && <>，另 {summary.pendingCount} 家金額待公告（不計入平均）</>}。
        點公司代號可看估值帶與歷年填息紀錄；除息前請留意最後買進日與預定入帳日。
      </p>

      <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[var(--text-secondary)] bg-[var(--surface)]">
              <th className="px-4 py-2 font-medium">除息日</th>
              <th className="px-4 py-2 font-medium">公司</th>
              <th className="px-4 py-2 font-medium">現金股利（元）</th>
              <th className="px-4 py-2 font-medium">最後買進日</th>
              <th className="px-4 py-2 font-medium">預定入帳日</th>
              <th className="px-4 py-2 font-medium">填息回顧</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const name = names[r.symbol.toUpperCase()] ? resolveStockDisplayName(r.symbol, names[r.symbol.toUpperCase()], 'zh-TW') : null
              return (
                <tr key={`${r.symbol}-${r.exDate}`} className="border-t border-[var(--border)]">
                  <td className="px-4 py-2 whitespace-nowrap">{r.exDate}</td>
                  <td className="px-4 py-2">
                    {isSeoSymbol(r.symbol) ? (
                      <Link className="text-[var(--accent)] font-medium" href={`/stock/${r.symbol}`}>
                        {name ?? r.symbol}（{r.symbol}）
                      </Link>
                    ) : (
                      <Link className="text-[var(--accent)]" href={`/valuation-band/${r.symbol}`}>
                        {name ?? r.symbol}（{r.symbol}）
                      </Link>
                    )}
                  </td>
                  <td className="px-4 py-2">{r.announced ? fmt(r.cashDividend, 4) : <span className="text-[var(--text-secondary)]">待公告</span>}</td>
                  <td className="px-4 py-2 whitespace-nowrap">{r.lastBuyDate}</td>
                  <td className="px-4 py-2 whitespace-nowrap">{r.payDate ?? '待公告'}</td>
                  <td className="px-4 py-2 whitespace-nowrap"><Link className="text-[var(--accent)]" href={`/dividend-refill?symbol=${r.symbol}&utm_source=vestential&utm_medium=next_step`}>填息紀錄 →</Link></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <nav className="flex justify-between mt-8 text-sm">
        {months.includes(prevKey) ? (
          <Link className="text-[var(--accent)]" href={`/ex-dividend/${prevKey}`}>← {prevKey} 月曆</Link>
        ) : <span />}
        {months.includes(nextKey) ? (
          <Link className="text-[var(--accent)]" href={`/ex-dividend/${nextKey}`}>{nextKey} 月曆 →</Link>
        ) : <span />}
      </nav>

      <p className="mt-8 text-xs text-[var(--text-secondary)] leading-relaxed">
        資料來源：TWSE 除權除息預告與本地快取，預告內容可能異動，請以 TWSE 公告為準。本頁為資訊整理，不構成投資建議。
      </p>
    </main>
  )
}
