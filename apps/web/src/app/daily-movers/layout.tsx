import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// Issue #225：重疊／隱藏工具保留可連，但不進搜尋索引，避免 SEO 權重分散
export const metadata: Metadata = {
  robots: { index: false, follow: true },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
