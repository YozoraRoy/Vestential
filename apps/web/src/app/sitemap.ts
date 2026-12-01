import type { MetadataRoute } from 'next'

const BASE_URL = 'https://vestential.com'

// Issue #225：公開策略收斂 — 只列主軸頁面；en/ja 自 sitemap 移除（i18n 凍結 #229）；
// /agent-arena 凍結不推廣、/login 無 SEO 價值，一併移除；/dca-check 為定期定額單一入口。
const publicPaths = ['', '/about', '/privacy', '/terms', '/odd-lot', '/backtest', '/portfolio', '/portfolio/us', '/analyze', '/market-focus', '/cycle-entry', '/workspace', '/market-level', '/ex-dividend', '/dividend-refill', '/gift-map', '/cashflow-plan', '/dca-check']

// 每小時重新產生，避免靜態快取長期回舊版（2026-12-01 正式站事故：lastmod 停在 11/9）
export const revalidate = 3600

export default function sitemap(): MetadataRoute.Sitemap {
  return publicPaths.map((path) => ({
    url: `${BASE_URL}${path}`,
    lastModified: new Date(),
    changeFrequency: path === '' ? 'weekly' : 'monthly',
    priority: path === '' ? 1 : 0.7,
  }))
}
