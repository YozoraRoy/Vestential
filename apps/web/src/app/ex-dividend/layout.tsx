import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': { title: '除權息與填息追蹤｜除息日曆、填息進度與 5 年實證 — Vestential', description: '未來 30 天除息行事曆、個股填息走到哪、近 5 年填息成功率與天數分布。領息之前，先看填息紀錄。' },
  en: { title: 'Ex-Dividend & Refill Tracker｜Calendar and 5Y Refill Stats — Vestential', description: 'Next-30-day ex-dividend calendar, refill progress, and 5-year refill success rates for Taiwan stocks.' },
  ja: { title: '配当落ち・埋め戻し追跡｜日程と5年実績 — Vestential', description: '今後30日の配当落ち日程、埋め戻し進捗、過去5年の成功率。' },
}

export const generateMetadata = localizedMetadata('/ex-dividend', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
