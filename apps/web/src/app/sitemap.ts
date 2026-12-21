import type { MetadataRoute } from 'next'
import { taipeiTodayStr } from '@stock/database'
import { SEO_ALL_SYMBOLS } from '@/lib/seo-symbols'
import { getGiftCalendarData } from '@/lib/gift-map'
import { listDividendMonths } from '@/lib/ex-dividend-month'

const BASE_URL = 'https://vestential.com'

// Issue #225：公開策略收斂 — 只列主軸頁面；en/ja 自 sitemap 移除（i18n 凍結 #229）；
// /agent-arena 凍結不推廣、/login 無 SEO 價值，一併移除；/dca-check 為定期定額單一入口。
const publicPaths = ['', '/about', '/changelog', '/privacy', '/terms', '/odd-lot', '/backtest', '/portfolio', '/portfolio/us', '/analyze', '/market-focus', '/cycle-entry', '/workspace', '/market-level', '/ex-dividend', '/dividend-refill', '/gift-map', '/cashflow-plan', '/dca-check', '/etf-rebalance', '/etf-swap', '/examples']

// 強制每次請求動態產生：正式站的 Next 靜態快取跨部署不刷新，revalidate 不足
// （2026-12-01 事故：程式碼已更新兩版，sitemap.xml 仍回 11/9 的舊清單）
export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date()
  const entries: MetadataRoute.Sitemap = publicPaths.map((path) => ({
    url: `${BASE_URL}${path}`,
    lastModified: now,
    changeFrequency: path === '' ? 'weekly' : 'monthly',
    priority: path === '' ? 1 : 0.7,
  }))

  // Issue #234：程式化 SEO 三類頁面（個股／紀念品公司／除息月曆）。
  for (const symbol of SEO_ALL_SYMBOLS) {
    entries.push({
      url: `${BASE_URL}/stock/${symbol}`,
      lastModified: now,
      changeFrequency: 'weekly',
      priority: 0.6,
    })
  }

  try {
    const giftIds = new Set<string>()
    for (const view of ['active', 'review'] as const) {
      const { items } = await getGiftCalendarData({ view, limit: 1000 })
      for (const i of items) giftIds.add(i.stockId)
    }
    for (const id of giftIds) {
      entries.push({
        url: `${BASE_URL}/gift-map/${id}`,
        lastModified: now,
        changeFrequency: 'weekly',
        priority: 0.6,
      })
    }
  } catch {
    // 資料源異常時只省略紀念品公司頁，不讓 sitemap 整體失敗
  }

  try {
    const months = await listDividendMonths(Number(taipeiTodayStr().slice(0, 4)))
    for (const key of months) {
      entries.push({
        url: `${BASE_URL}/ex-dividend/${key}`,
        lastModified: now,
        changeFrequency: 'monthly',
        priority: 0.5,
      })
    }
  } catch {
    // 同上：省略月曆頁
  }

  return entries
}
