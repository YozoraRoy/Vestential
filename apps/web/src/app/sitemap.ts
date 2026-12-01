import type { MetadataRoute } from 'next'

const BASE_URL = 'https://vestential.com'

// Issue #225：公開策略收斂 — 只列主軸頁面；en/ja 自 sitemap 移除（i18n 凍結 #229）；
// /agent-arena 凍結不推廣、/login 無 SEO 價值，一併移除；/dca-check 為定期定額單一入口。
const publicPaths = ['', '/about', '/privacy', '/terms', '/odd-lot', '/backtest', '/portfolio', '/portfolio/us', '/analyze', '/market-focus', '/cycle-entry', '/workspace', '/market-level', '/ex-dividend', '/dividend-refill', '/gift-map', '/cashflow-plan', '/dca-check']

// 強制每次請求動態產生：正式站的 Next 靜態快取跨部署不刷新，revalidate 不足
// （2026-12-01 事故：程式碼已更新兩版，sitemap.xml 仍回 11/9 的舊清單）
export const dynamic = 'force-dynamic'

export default function sitemap(): MetadataRoute.Sitemap {
  return publicPaths.map((path) => ({
    url: `${BASE_URL}${path}`,
    lastModified: new Date(),
    changeFrequency: path === '' ? 'weekly' : 'monthly',
    priority: path === '' ? 1 : 0.7,
  }))
}
