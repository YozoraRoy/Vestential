import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': {
    title: '個股填息回顧｜5 年歷史填息成功率、天數分布與最大回撤 — Vestential',
    description: '查詢台股與 ETF 過去 5 年每次除息的填息天數、填息成功率、除息後 20 日表現與最大回撤，領息前先看歷史實證。',
  },
  en: {
    title: 'Dividend Refill History｜5-Year Refill Rate, Days & Drawdown — Vestential',
    description: 'Inspect 5-year ex-dividend refill success rates, refill-day histograms, and post-ex-date drawdowns for Taiwan stocks and ETFs.',
  },
  ja: {
    title: '配当埋め戻し履歴｜過去5年の成功率・日数分布・最大ドローダウン — Vestential',
    description: '台湾株・ETFの過去5年間の配当落ち後の埋め戻し成功率、所要日数分布、最大下落幅を実データで確認できます。',
  },
}

export const generateMetadata = localizedMetadata('/dividend-refill', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
