import type { Metadata } from 'next'
import { getLocale } from './server'
import { buildAlternates } from './metadata'
import type { Locale } from './config'

export type LocalizedMeta = Record<Locale, { title: string; description: string }>

/**
 * 為 client component 頁面產生在地化 metadata（title/description/OG）。
 * 用法：在該路由的 layout.tsx 中
 *   export const generateMetadata = localizedMetadata('/gift-map', META)
 * 讓無法自行 export metadata 的 'use client' 頁面也能有獨立 SEO 描述。
 */
export function localizedMetadata(routePath: string, meta: LocalizedMeta) {
  return async function generateMetadata(): Promise<Metadata> {
    const locale = await getLocale()
    const m = meta[locale] ?? meta['zh-TW']
    const alts = buildAlternates(locale, routePath)
    return {
      title: m.title,
      description: m.description,
      alternates: alts,
      openGraph: {
        title: m.title,
        description: m.description,
        url: alts.canonical,
        siteName: 'Vestential',
        type: 'website',
      },
    }
  }
}
