import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'
const META: LocalizedMeta = {
  'zh-TW': { title: 'ETF 換股試算器｜任意 2 檔比較、稅費與損益兩平 — Vestential', description: '任意選 2 檔台灣 ETF 試算換股：證交稅、手續費、配息稅負、二代健保補充保費、稅後現金流與損益兩平，含持有時間選項、指數位階情境表與完整範例。' },
  en: { title: 'ETF Swap Calculator: Compare Any Two Taiwan ETFs — Vestential', description: 'Pick any two Taiwan ETFs and estimate swap taxes, fees, after-tax dividend cash flow and breakeven years, with holding-period options, scenarios and a worked example.' },
  ja: { title: 'ETF乗換試算：任意の台湾ETF2銘柄を比較 — Vestential', description: '台湾ETF任意の2銘柄で乗換コスト・配当税・税引後キャッシュフロー・損益分岐年数を試算。保有期間選択、シナリオ表、計算例付き。' },
}
export const generateMetadata = localizedMetadata('/etf-swap', META)
export default function Layout({ children }: { children: React.ReactNode }) { return children }
