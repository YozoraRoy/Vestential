import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': {
    title: '定期定額真實報酬健檢｜扣手續費與含息再投入 IRR 試算 — Vestential',
    description: '輸入台股或 ETF 代號與每月投入金額，以歷史真實價格試算定期定額含息再投入、扣除手續費後的總報酬率與年化 IRR。',
  },
  en: {
    title: 'DCA Real Return Check｜Dividend-Reinvested IRR & Fee Calculator — Vestential',
    description: 'Backtest monthly dollar-cost averaging on Taiwan stocks and ETFs with dividend reinvestment and broker fees to see true annualized IRR.',
  },
  ja: {
    title: '積立投資リアル利回り診断｜手数料・配当再投資込みIRR試算 — Vestential',
    description: '台湾株・ETFの毎月の積立投資を履歴データで検証。手数料控除・配当再投資込みの実質トータルリターンと年率IRRを試算。',
  },
}

export const generateMetadata = localizedMetadata('/dca-check', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
