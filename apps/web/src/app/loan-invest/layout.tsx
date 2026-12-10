import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// Issue #349：工具頁保留可連，但不進搜尋索引，避免 SEO 權重分散（沿用 #225 dca-lab 做法）
export const metadata: Metadata = {
  robots: { index: false, follow: true },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
