import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': { title: '除息月曆與最後買進日｜現金股利、填息進度與 5 年實證 — Vestential', description: '未來 30 天除息行事曆與最後買進日、現金股利金額、個股填息走到哪、近 5 年填息成功率。領息之前，先看填息紀錄。' },
  en: { title: 'Ex-Dividend Calendar & Last Buy Date｜Cash Dividends and Refill Stats — Vestential', description: 'Next-30-day Taiwan ex-dividend calendar with last buy dates, cash dividend amounts, refill progress and 5-year refill success rates.' },
  ja: { title: '配当落ちカレンダーと最終購入日｜配当金と埋め戻し実績 — Vestential', description: '今後30日の台湾株配当落ち日程、最終購入日、配当金額、埋め戻し進捗と過去5年の成功率。' },
}

export const generateMetadata = localizedMetadata('/ex-dividend', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
