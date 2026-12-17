import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { getLocale } from '@/i18n/server'
import { buildAlternates } from '@/i18n/metadata'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ symbol: string }>
}): Promise<Metadata> {
  const raw = decodeURIComponent((await params).symbol ?? '').trim().toUpperCase()
  const symbol = raw || '2330'
  const locale = await getLocale()
  const routePath = `/valuation-band/${encodeURIComponent(symbol)}`
  const alts = buildAlternates(locale, routePath)

  const copy =
    locale === 'en'
      ? {
          title: `${symbol} Valuation Band (P/B & P/E Percentile) — Vestential`,
          description: `Historical P/B and P/E valuation band, percentile position, and implied return range for ${symbol}.`,
        }
      : locale === 'ja'
        ? {
            title: `${symbol} バリュエーションバンド（PBR・PER 水準）— Vestential`,
            description: `${symbol} の過去 PBR・PER バンド、パーセンタイル位置、期待リターン帯を確認できます。`,
          }
        : {
            title: `${symbol} 估值河流圖｜歷史本淨比／本益比分位與區間評估 — Vestential`,
            description: `查看 ${symbol} 的歷史本淨比（PB）與本益比（PE）估值河流圖、目前分位位置與區間隱含報酬，判斷股價相對便宜或昂貴。`,
          }

  return {
    title: copy.title,
    description: copy.description,
    alternates: alts,
    openGraph: {
      title: copy.title,
      description: copy.description,
      url: alts.canonical,
      siteName: 'Vestential',
      type: 'website',
    },
  }
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
