import type { Metadata } from 'next'
import { getLocale } from '@/i18n/server'
import { buildAlternates } from '@/i18n/metadata'
import { ChangelogClient } from './ChangelogClient'

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale()
  const title = '更新日誌與最新功能 | Vestential'
  const description =
    '查看 Vestential 台股量化分析平台最新上線的工具、介面優化與資料修正紀錄。'
  return {
    title,
    description,
    alternates: buildAlternates(locale, '/changelog'),
    openGraph: {
      title,
      description,
      url: 'https://vestential.com/changelog',
      siteName: 'Vestential',
      type: 'website',
    },
  }
}

export default function ChangelogPage() {
  return <ChangelogClient />
}
