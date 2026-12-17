import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': {
    title: '美股持股損益與匯率拆解｜複委託與海外券商實算 — Vestential',
    description: '管理美股投資組合，拆解價差損益與匯率影響，支援複委託與海外券商手續費、攤平加碼與賣出試算與持股健檢。',
  },
  en: {
    title: 'US Portfolio P&L & FX Breakdown｜Sub-Brokerage & Overseas Calculator — Vestential',
    description: 'Track US stock holdings with price vs. FX return breakdown, sub-brokerage and overseas broker fees, and position health checks.',
  },
  ja: {
    title: '米国株ポートフォリオ損益・為替分解｜手数料込み試算 — Vestential',
    description: '米国株の保有損益を株価要因と為替要因に分解し、手数料込みのナンピン・売却シミュレーションと健全性チェックを提供。',
  },
}

export const generateMetadata = localizedMetadata('/portfolio/us', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
