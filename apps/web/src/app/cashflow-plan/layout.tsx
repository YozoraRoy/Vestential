import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': { title: '股利現金流試算｜從月領 3,000 開始規劃你的領息藍圖 — Vestential', description: '設定每月想領的股利目標，依 54C 與二代健保精算稅後實拿，估算所需本金與 12 個月入帳分布，小資尺度也算得出來。' },
  en: { title: 'Dividend Cashflow Planner｜Start from NT$3,000 a Month — Vestential', description: 'Set a monthly dividend target; we compute post-tax payouts with 54C and NHI rules, required capital and the 12-month distribution.' },
  ja: { title: '配当キャッシュフロー試算｜月3,000元から設計 — Vestential', description: '毎月の配当目標を設定し、税引後の受取額、必要元本と12ヶ月の分布を試算。' },
}

export const generateMetadata = localizedMetadata('/cashflow-plan', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
