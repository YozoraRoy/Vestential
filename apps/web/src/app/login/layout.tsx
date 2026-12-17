import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// 登入頁不進搜尋索引，避免帶 ?next= 等參數產生無 canonical 的重複頁
export const metadata: Metadata = {
  title: '登入 — Vestential',
  robots: { index: false, follow: false },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
