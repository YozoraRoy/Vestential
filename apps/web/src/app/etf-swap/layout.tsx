import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'
const META: LocalizedMeta = {
  'zh-TW': { title: '009816 換 0056 試算器｜換股比例、稅費與損益兩平 — Vestential', description: '試算把凱基台灣TOP50（009816）換成元大高股息（0056）的證交稅、手續費、配息稅負、補充保費與損益兩平年數，含指數位階情境表。' },
  en: { title: 'ETF Swap Calculator 009816 to 0056 — Vestential', description: 'Estimate taxes, fees, after-tax cash flow and breakeven years for swapping Taiwan ETF 009816 into 0056.' },
  ja: { title: 'ETF乗換試算 009816→0056 — Vestential', description: '台湾ETF 009816から0056への乗換コスト・税後キャッシュフロー・損益分岐年数を試算。' },
}
export const generateMetadata = localizedMetadata('/etf-swap', META)
export default function Layout({ children }: { children: React.ReactNode }) { return children }
