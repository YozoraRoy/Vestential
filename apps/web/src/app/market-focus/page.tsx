import { ArrowUpRight, Newspaper, Sparkles, RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { getDict, getLocale } from '@/i18n/server'
import { localizePath } from '@/i18n/paths'
import { buildAlternates } from '@/i18n/metadata'
import { getMarketFocus, getMarketFocusMeta, getMarketFocusWind } from '@stock/database'
import { SectionHeading } from '@/components/section-heading'
import { NewsCard } from '@/components/news-card'
import { MarketFocusSubscribe } from '@/components/market-focus-subscribe'
import { MarketFocusTtsBar } from '@/components/market-focus-tts-bar'
import { pickTopReads } from '@/lib/market-focus-top-reads'
import { splitSummaryParagraphs } from '@/lib/market-focus'

const BASE_URL = 'https://vestential.com'

export async function generateMetadata() {
  const dict = await getDict()
  const locale = await getLocale()
  const alts = buildAlternates(locale, '/market-focus')
  const title = `${dict.marketFocus.title} | Vestential`
  return {
    title,
    description: dict.marketFocus.metaDesc,
    alternates: alts,
    openGraph: {
      title,
      description: dict.marketFocus.metaDesc,
      url: alts.canonical,
      siteName: 'Vestential',
      type: 'website',
      locale: locale === 'zh-TW' ? 'zh_TW' : locale,
    },
    twitter: { card: 'summary_large_image' },
  }
}

function formatDateTime(s: string, locale: string): string {
  const dt = new Date(s)
  if (Number.isNaN(dt.getTime())) return s
  return dt.toLocaleDateString(locale) + ' ' + dt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
}

export default async function MarketFocusPage({
  searchParams,
}: {
  searchParams: Promise<{ dir?: string }>
}) {
  const dict = await getDict()
  const locale = await getLocale()
  const { dir } = await searchParams
  const activeDir = dir === 'positive' || dir === 'negative' || dir === 'neutral' ? dir : null
  // Issue #49：總覽 meta 讀取多帶 wind 欄（同一頁並行讀取，不新增 endpoint）
  const [focus, meta, wind] = await Promise.all([getMarketFocus(20, 2), getMarketFocusMeta(), getMarketFocusWind().catch(() => null)])

  // 風向燈只在 direction != none 時渲染；無新聞的日子頁面零變化
  const showWind = !!wind && wind.direction !== 'none' && !!wind.note
  let windUrls: string[] = []
  if (showWind && wind.related_urls) {
    try {
      const parsed: unknown = JSON.parse(wind.related_urls)
      if (Array.isArray(parsed)) windUrls = parsed.filter((u): u is string => typeof u === 'string').slice(0, 8)
    } catch {
      windUrls = []
    }
  }
  // Issue #322：方向篩選（?dir=）與「今日必讀」置頂挑選（篩選狀態不拆必讀區）
  const dirCounts = {
    positive: focus.filter((i) => i.impact_direction === 'positive').length,
    negative: focus.filter((i) => i.impact_direction === 'negative').length,
    neutral: focus.filter((i) => i.impact_direction === 'neutral').length,
  }
  const picked = activeDir ? null : pickTopReads(focus, 3)
  const filteredNews = activeDir ? focus.filter((i) => i.impact_direction === activeDir) : []
  const filterChipCls = (active: boolean) =>
    `text-xs px-3 py-1.5 rounded-full border font-semibold transition ${active ? 'bg-[var(--accent)]/15 border-[var(--accent)]/40 text-[var(--accent)]' : 'bg-white/5 border-white/10 text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`

  const windLamp =
    wind?.direction === 'bullish'
      ? { dot: 'bg-[var(--accent-green)]', ring: 'ring-[var(--accent-green)]/30', card: 'border-[var(--accent-green)]/30 bg-[var(--accent-green)]/5', bar: 'border-[var(--accent-green)]', label: dict.marketFocus.windBullish }
      : wind?.direction === 'bearish'
        ? { dot: 'bg-[var(--accent-red)]', ring: 'ring-[var(--accent-red)]/30', card: 'border-[var(--accent-red)]/30 bg-[var(--accent-red)]/5', bar: 'border-[var(--accent-red)]', label: dict.marketFocus.windBearish }
        : { dot: 'bg-amber-400', ring: 'ring-amber-400/30', card: 'border-amber-400/30 bg-amber-400/5', bar: 'border-amber-400', label: dict.marketFocus.windNeutral }

  // Issue #321：總覽四段式切分（第一段為一句話主標；舊格式單段資料退回原樣渲染）
  const summaryParas = splitSummaryParagraphs(meta?.summary ?? '')
  const leadPara = summaryParas.length > 1 ? summaryParas[0] : null
  const bodyParas = leadPara ? summaryParas.slice(1) : summaryParas
  const leadBarCls = showWind ? windLamp.bar : 'border-[var(--accent)]'
  // Issue #321：今日相關個股 chips（自當日精選新聞 related_symbols 去重聚合，最多 6 檔）
  const relatedToday: string[] = []
  for (const it of focus) {
    for (const s of (it.related_symbols ?? '').split(',').map((x) => x.trim())) {
      if (/^\d{4,6}$/.test(s) && !relatedToday.includes(s)) relatedToday.push(s)
      if (relatedToday.length >= 6) break
    }
    if (relatedToday.length >= 6) break
  }

  const graph: object[] = [
    {
      '@type': 'WebSite',
      name: 'Vestential',
      url: BASE_URL,
      description: dict.marketFocus.metaDesc,
      inLanguage: ['zh-TW', 'en', 'ja'],
    },
    {
      '@type': 'Organization',
      name: 'Vestential',
      url: BASE_URL,
      slogan: 'Vestential = Vest + Essential',
    },
    {
      '@type': 'WebPage',
      name: dict.marketFocus.title,
      description: dict.marketFocus.metaDesc,
      url: `${BASE_URL}${localizePath(locale, '/market-focus')}`,
      inLanguage: locale,
      isPartOf: { '@type': 'WebSite', name: 'Vestential', url: BASE_URL },
      dateModified: focus[0]?.published_at ? new Date(focus[0].published_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
    },
  ]
  if (focus.length > 0) {
    graph.push({
      '@type': 'ItemList',
      name: dict.marketFocus.title,
      itemListElement: focus.map((item, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: item.title,
        url: item.source_url || item.url,
        ...(item.published_at ? { datePublished: new Date(item.published_at).toISOString() } : {}),
      })),
    })
  }
  const schema = { '@context': 'https://schema.org', '@graph': graph }

  return (
    <div className="max-w-5xl mx-auto w-full px-4 py-8 md:py-10">
      <div className="flex items-center gap-2 mb-3">
        <Newspaper className="w-6 h-6 text-[var(--accent)]" />
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-[var(--text-secondary)]">{dict.marketFocus.aiPickBadge}</span>
      </div>
      <h1 className="text-3xl font-bold mb-3">{dict.marketFocus.title}</h1>
      <div className="mb-6 w-16 h-1 rounded-full bg-gradient-to-r from-[var(--accent)] to-[var(--accent-green)]" />
      <p className="max-w-2xl text-base text-[var(--text-secondary)] leading-relaxed mb-10">
        {dict.marketFocus.intro}
      </p>

      {/* 當日 AI 總覽 */}
      {meta?.summary ? (
        <section aria-labelledby="market-summary" className="mb-10">
          <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--accent)]/5 px-6 py-5">
            <div className="flex items-center gap-2 mb-2.5">
              <Sparkles className="w-4 h-4 text-[var(--accent)]" />
              <h2 id="market-summary" className="text-base font-semibold text-[var(--text-primary)]">{dict.marketFocus.summaryTitle}</h2>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-[var(--text-secondary)]">AI</span>
            </div>
            {/* Issue #49 川普風向燈小卡：只在 direction != none 時渲染，置於總覽文字上方 */}
            {showWind ? (
              <div aria-label={dict.marketFocus.windTitle} className={`mb-4 rounded-lg border px-4 py-4 ${windLamp.card}`}>
                <div className="flex items-center gap-2.5">
                  <span aria-hidden="true" className={`inline-block w-4 h-4 shrink-0 rounded-full ring-4 ${windLamp.dot} ${windLamp.ring}`} />
                  <span className="text-base font-bold text-[var(--text-primary)]">{dict.marketFocus.windTitle} · {windLamp.label}</span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-primary)]">{wind.note}</p>
                {windUrls.length > 0 ? (
                  <p className="mt-2 text-xs text-[var(--text-secondary)]">
                    {dict.marketFocus.windRelatedTitle}：
                    {windUrls.map((u, i) => (
                      <span key={u}>
                        {i > 0 ? '｜' : ''}
                        <a href={u} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] hover:underline">
                          {(() => {
                            try {
                              return new URL(u).hostname.replace(/^www\./, '')
                            } catch {
                              return `新聞${i + 1}`
                            }
                          })()}
                        </a>
                      </span>
                    ))}
                  </p>
                ) : null}
                <p className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
                  {wind.generated_at ? `${dict.marketFocus.updatedLabel}${formatDateTime(wind.generated_at, locale)} · ` : ''}{dict.marketFocus.windDisclaimer}
                </p>
              </div>
            ) : null}
            <MarketFocusTtsBar summary={meta.summary} locale={locale} t={dict.marketFocus} />
            {leadPara ? (
              <p className={`mt-4 border-l-4 pl-4 text-lg font-bold leading-relaxed text-[var(--text-primary)] ${leadBarCls}`}>
                {leadPara}
              </p>
            ) : null}
            {bodyParas.map((para, i) => (
              <p key={i} className="text-sm leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap mt-3">
                {para}
              </p>
            ))}
            {meta.generated_at && (
              <p className="flex items-center gap-1.5 mt-3 text-xs text-[var(--text-secondary)]">
                <RefreshCw className="w-3.5 h-3.5" />
                {dict.marketFocus.updatedLabel}{formatDateTime(meta.generated_at, locale)}
              </p>
            )}
            {relatedToday.length > 0 ? (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/5 pt-3">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">{dict.marketFocus.overviewRelatedTitle}</span>
                {relatedToday.map((sym) => (
                  <Link
                    key={sym}
                    href={localizePath(locale, `/stock/${sym}`)}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/25 bg-[var(--accent)]/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20"
                  >
                    {sym}
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* 電子報訂閱 */}
      <MarketFocusSubscribe
        t={dict.marketFocus}
        socialLinks={{
          threads: process.env.THREADS_PROFILE_URL || undefined,
        }}
      />

      <p className="mb-10 -mt-6 text-xs leading-relaxed text-[var(--text-secondary)]">{dict.marketFocus.newsletterRevampNote}</p>

      {/* 精選新聞 */}
      <section aria-labelledby="market-news" className="mb-10">
        <SectionHeading id="market-news" title={dict.marketFocus.selectedTitle} badge={dict.marketFocus.selectedBadge} />

        {/* Issue #322：影響方向篩選列（Server 端 ?dir= 切換，零 client JS） */}
        {focus.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 mb-6">
            <Link href={localizePath(locale, '/market-focus')} className={filterChipCls(!activeDir)}>
              {dict.marketFocus.filterAll} ({focus.length})
            </Link>
            {(['positive', 'negative', 'neutral'] as const).map((d) => (
              <Link key={d} href={localizePath(locale, `/market-focus?dir=${d}`)} className={filterChipCls(activeDir === d)}>
                {d === 'positive' ? dict.marketFocus.newsDirPositive : d === 'negative' ? dict.marketFocus.newsDirNegative : dict.marketFocus.newsDirNeutral} ({dirCounts[d]})
              </Link>
            ))}
          </div>
        ) : null}

        {activeDir ? (
          filteredNews.length > 0 ? (
            <ul className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2">
              {filteredNews.map((item) => (
                <NewsCard key={item.id} item={item} variant="full" />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--text-secondary)]">{dict.marketFocus.empty}</p>
          )
        ) : focus.length > 0 ? (
          <>
            {picked && picked.top.length > 0 ? (
              <div className="mb-8">
                <h3 className="flex items-center gap-2 text-lg font-bold text-[var(--text-primary)] mb-4">
                  <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                  {dict.marketFocus.topReadsTitle}
                </h3>
                <ul className="grid grid-cols-1 gap-4 md:gap-5">
                  {picked.top.map((item) => (
                    <NewsCard key={item.id} item={item} variant="full" />
                  ))}
                </ul>
              </div>
            ) : null}
            {picked && picked.rest.length > 0 ? (
              <ul className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2">
                {picked.rest.map((item) => (
                  <NewsCard key={item.id} item={item} variant="full" />
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-[var(--text-secondary)]">{dict.marketFocus.empty}</p>
        )}
      </section>

      {/* 方法與免責 */}
      <section aria-labelledby="market-method" className="mb-10">
        <SectionHeading id="market-method" title={dict.marketFocus.methodTitle} />
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed mb-4">
          {dict.marketFocus.methodDesc}
        </p>
        <div className="rounded-xl border border-[var(--accent-red)]/30 bg-[var(--accent-red)]/5 px-6 py-5">
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            {dict.marketFocus.riskDesc}
          </p>
          <div className="mt-3 pt-3 border-t border-[var(--accent-red)]/20">
            <Link href={localizePath(locale, '/terms')} className="text-xs text-[var(--accent)] hover:underline inline-flex items-center gap-1 font-medium">
              {dict.marketFocus.termsLink}
            </Link>
          </div>
        </div>
      </section>

      <div>
        <Link href={localizePath(locale, '/')} className="text-sm text-[var(--accent)] hover:underline">
          {dict.marketFocus.backHome}
        </Link>
      </div>

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
    </div>
  )
}