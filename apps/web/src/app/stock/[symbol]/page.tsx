import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isSeoEtfSymbol, isSeoSymbol, seoNeighbors, stockSeoTitle } from '@/lib/seo-symbols'
import { isNonDistributingEtf } from '@/lib/non-distributing-etfs'
import { getStockPageData } from '@/lib/stock-page-data'
import { DividendRecoveryCard } from '@/components/dividend-recovery-card'
import { DividendRecoveryRadar } from '@/components/dividend-recovery-radar'
import { DividendCompositionCard } from '@/components/dividend-composition-card'
import { TdccChipRadarCard } from '@/components/tdcc-chip-radar-card'

export const revalidate = 3600

const BASE = 'https://vestential.com'

function cleanSymbol(raw: string): string {
  return decodeURIComponent(raw ?? '').trim().toUpperCase().replace(/\.(TW|TWO)$/i, '')
}

function fmt(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
function fmtPct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`
}

const ZONE_LABEL: Record<string, string> = {
  cheap: '便宜區（低於 P20）',
  fair: '合理區（P20–P80）',
  expensive: '偏貴區（高於 P80）',
}

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const symbol = cleanSymbol((await params).symbol)
  if (!isSeoSymbol(symbol)) return { title: '查無此標的｜Vestential' }
  const data = await getStockPageData(symbol)
  const name = data.name ?? symbol
  const seoKind = isSeoEtfSymbol(symbol)
    ? isNonDistributingEtf(symbol)
      ? 'etf-non-distributing'
      : 'etf'
    : 'stock'
  const title = stockSeoTitle(name, symbol, seoKind)
  const descParts = [
    `${name}（${symbol}）目前股價 ${fmt(data.lastClose)} 元`,
    data.deviationPct != null ? `季線乖離 ${fmtPct(data.deviationPct)}` : null,
    data.band.kind === 'ok' ? `歷史估值位階 ${fmt(data.band.band.percentilePct, 0)}%（${ZONE_LABEL[data.band.band.zone] ?? ''}）` : null,
    data.fillStats ? `近 ${data.fillStats.eventCount} 次除息填息率與平均填息天數統計` : null,
    data.gift ? `股東會紀念品：${data.gift.giftName}` : null,
  ].filter(Boolean)
  const intentTail =
    seoKind === 'etf'
      ? '免費查詢成分股、配息與填息紀錄、季線乖離與股東會紀念品資訊。'
      : seoKind === 'etf-non-distributing'
        ? '本檔為不配息累積型 ETF；免費查詢成分股、季線乖離與定期定額資訊。'
        : '免費查詢配息與填息紀錄、估值河流圖、季線乖離與股東會紀念品資訊。'
  const description = `${descParts.join('，')}。${intentTail}`
  return {
    title,
    description,
    alternates: { canonical: `${BASE}/stock/${symbol}` },
    openGraph: { title, description, url: `${BASE}/stock/${symbol}`, siteName: 'Vestential', type: 'website' },
  }
}

export default async function StockPage({ params }: { params: Promise<{ symbol: string }> }) {
  const symbol = cleanSymbol((await params).symbol)
  if (!isSeoSymbol(symbol)) notFound()
  const data = await getStockPageData(symbol)
  if (data.band.kind === 'notfound') notFound()
  const name = data.name ?? symbol
  const neighbors = seoNeighbors(symbol)
  const band = data.band.kind === 'ok' ? data.band.band : null
  const monthPath = data.upcomingEx ? `/ex-dividend/${data.upcomingEx.exDate.slice(0, 7)}` : null

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: stockSeoTitle(name, symbol, isSeoEtfSymbol(symbol) ? (isNonDistributingEtf(symbol) ? 'etf-non-distributing' : 'etf') : 'stock').replace('｜Vestential', ''),
    url: `${BASE}/stock/${symbol}`,
    inLanguage: 'zh-TW',
    isPartOf: { '@type': 'WebSite', name: 'Vestential', url: BASE },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首頁', item: BASE },
        { '@type': 'ListItem', position: 2, name: `${name}（${symbol}）`, item: `${BASE}/stock/${symbol}` },
      ],
    },
  }

  const card = 'rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4'
  const h2 = 'text-base font-semibold text-[var(--text-primary)] mb-2'
  const sub = 'text-sm text-[var(--text-secondary)] leading-relaxed'

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <p className="text-xs text-[var(--text-secondary)] mb-1">
        <Link href="/" className="underline">首頁</Link> ／ 個股估值
      </p>
      <h1 className="text-2xl font-bold text-[var(--text-primary)] mb-1">
        {name}（{symbol}）
      </h1>
      <p className={sub}>
        目前股價 {fmt(data.lastClose)} 元
        {data.deviationPct != null && <>，季線（MA60 {fmt(data.ma60)}）乖離 {fmtPct(data.deviationPct)}</>}
        {data.upcomingEx && (
          <>
            ；下次除息 {data.upcomingEx.exDate}（現金股利 {fmt(data.upcomingEx.cashDividend, 4)} 元，最後買進日 {data.upcomingEx.lastBuyDate}）
          </>
        )}
        。
      </p>

      <div className="grid gap-4 mt-6">
        {data.band.kind === 'etf' ? (
          <section className={card}>
            <h2 className={h2}>ETF 位階評估</h2>
            <p className={sub}>
              ETF 為一籃子資產，不適用 PB／PE 河流圖。請以季線乖離與折溢價評估位階，或使用 AI 分析與定期定額工具。
            </p>
            <p className="mt-3 flex gap-4 text-sm">
              <Link className="text-[var(--accent)] font-medium" href={`/analyze?symbol=${symbol}`}>AI 分析 {symbol} →</Link>
              <Link className="text-[var(--accent)] font-medium" href="/dca-check">定期定額體檢 →</Link>
            </p>
          </section>
        ) : band ? (
          <section className={card}>
            <h2 className={h2}>估值帶（{band.basis} 河流圖）</h2>
            <p className={sub}>
              目前{band.basis} {fmt(band.currentRatio)}，歷史位階 {fmt(band.percentilePct, 0)}%，落在
              <strong>{ZONE_LABEL[band.zone] ?? band.zone}</strong>。
              便宜帶（P20）{fmt(band.p20Price)} 元／中位數（P50）{fmt(band.p50Price)} 元／昂貴帶（P80）{fmt(band.p80Price)} 元；
              以 3 年回歸中位數推算的隱含年化報酬約 {fmtPct(band.impliedAnnualReturnPct)}。
            </p>
            <p className="mt-3 text-sm">
              <Link className="text-[var(--accent)] font-medium" href={`/valuation-band/${symbol}`}>看互動河流圖 →</Link>
            </p>
          </section>
        ) : (
          <section className={card}>
            <h2 className={h2}>估值帶</h2>
            <p className={sub}>歷史資料不足，暫無法計算估值帶；可改用 AI 分析查看此標的。</p>
            <p className="mt-3 text-sm">
              <Link className="text-[var(--accent)] font-medium" href={`/analyze?symbol=${symbol}`}>AI 分析 {symbol} →</Link>
            </p>
          </section>
        )}

        <section className={card}>
          <h2 className={h2}>近 5 年除息與填息</h2>
          {data.dividendHistory.length === 0 ? (
            <p className={sub}>
              {isNonDistributingEtf(symbol)
                ? '本檔為不配息（累積型）ETF，收益不分配，故無除息紀錄。'
                : '近 5 年無現金股利除息紀錄（或資料尚未收錄）。'}
            </p>
          ) : (
            <>
              {data.fillStats && (
                <p className={`${sub} mb-3`}>
                  填息統計（近 {data.fillStats.eventCount} 次）：填息力評分{' '}
                  <strong>{data.fillStats.fillScore != null ? fmt(data.fillStats.fillScore, 0) : '—'}</strong> 分，
                  平均填息天數 {data.fillStats.avgFillDays != null ? fmt(data.fillStats.avgFillDays, 1) : '—'} 天，
                  20 日內填息率 {data.fillStats.fillRateD20 != null ? `${fmt(data.fillStats.fillRateD20 * 100, 0)}%` : '—'}。
                </p>
              )}
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[var(--text-secondary)]">
                    <th className="py-1 pr-3 font-medium">除息日</th>
                    <th className="py-1 font-medium">現金股利（元）</th>
                  </tr>
                </thead>
                <tbody>
                  {data.dividendHistory.map((r) => (
                    <tr key={r.exDate} className="border-t border-[var(--border)]">
                      <td className="py-1 pr-3">
                        <Link className="text-[var(--accent)]" href={`/ex-dividend/${r.exDate.slice(0, 7)}`}>{r.exDate}</Link>
                      </td>
                      <td className="py-1">{fmt(r.cashDividend, 4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {monthPath && data.upcomingEx && (
            <p className="mt-3 text-sm">
              <Link className="text-[var(--accent)] font-medium" href={monthPath}>
                看 {data.upcomingEx.exDate.slice(0, 7)} 除息月曆 →
              </Link>
            </p>
          )}
          <DividendRecoveryCard symbol={symbol} />
          <DividendRecoveryRadar symbol={symbol} />
        </section>

        {data.composition && <DividendCompositionCard data={data.composition} />}

        <TdccChipRadarCard symbol={symbol} />

        {data.gift && (
          <section className={card}>
            <h2 className={h2}>股東會紀念品</h2>
            <p className={sub}>
              {name} 股東會紀念品：<strong>{data.gift.giftName}</strong>
              {data.gift.meetingDate && <>，股東會日期 {data.gift.meetingDate}</>}
              {data.gift.lastBuyDateFull && <>，最後買進日 {data.gift.lastBuyDateFull}</>}
              {data.gift.distributionMethod && <>，領取方式：{data.gift.distributionMethod}</>}
              。
            </p>
            <p className="mt-3 text-sm">
              <Link className="text-[var(--accent)] font-medium" href={`/gift-map/${symbol}`}>紀念品詳細資訊 →</Link>
            </p>
          </section>
        )}

        {data.analysisSummary && (
          <section className={card}>
            <h2 className={h2}>AI 分析摘要（12 位 AI）</h2>
            <p className={sub}>
              總評：<strong>{data.analysisSummary.ratingLabel}（{data.analysisSummary.rating}）</strong>
              {data.analysisSummary.updatedAt && <>，最近更新 {String(data.analysisSummary.updatedAt).slice(0, 10)}</>}
              。
            </p>
            {data.analysisSummary.thesis && (
              <p className={`${sub} mt-2`}>{data.analysisSummary.thesis.slice(0, 220)}{data.analysisSummary.thesis.length > 220 ? '…' : ''}</p>
            )}
            {data.analysisSummary.agents.length > 0 && (
              <ul className="mt-3 space-y-1.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                {data.analysisSummary.agents.slice(0, 6).map((a) => (
                  <li key={a.key}>
                    <span className="text-[var(--text-primary)] font-medium">{a.key}</span>：{a.conclusion}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-sm">
              <Link className="text-[var(--accent)] font-medium" href={`/analyze?symbol=${symbol}`}>看完整分析與全部 AI 結論 →</Link>
            </p>
          </section>
        )}

        <section className={card}>
          <h2 className={h2}>AI 分析與工具</h2>
          <p className="flex flex-wrap gap-4 text-sm">
            <Link className="text-[var(--accent)] font-medium" href={`/analyze?symbol=${symbol}`}>12 AI 個股分析 →</Link>
            <Link className="text-[var(--accent)] font-medium" href="/ex-dividend">除息行事曆 →</Link>
            <Link className="text-[var(--accent)] font-medium" href="/gift-map">紀念品地圖 →</Link>
            <Link className="text-[var(--accent)] font-medium" href="/market-level">大盤水位 →</Link>
          </p>
        </section>
      </div>

      {neighbors && (
        <nav className="flex justify-between mt-8 text-sm text-[var(--text-secondary)]">
          <Link className="text-[var(--accent)]" href={`/stock/${neighbors.prev}`}>← {neighbors.prev}</Link>
          <Link className="text-[var(--accent)]" href={`/stock/${neighbors.next}`}>{neighbors.next} →</Link>
        </nav>
      )}

      <p className="mt-8 text-xs text-[var(--text-secondary)] leading-relaxed">
        資料來源：TWSE 與 Yahoo Finance。本頁為資訊整理與統計參考，不構成任何買賣或投資建議；估值分位與填息統計基於歷史資料，不代表未來表現。
      </p>
    </main>
  )
}
