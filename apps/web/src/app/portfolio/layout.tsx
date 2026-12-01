import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': { title: '截圖損益｜券商截圖自動算損益、手續費、稅與健保費 — Vestential', description: '上傳券商 App 截圖，AI 自動辨識持股並精算手續費、證交稅與股利二代健保，給你扣完成本的真實報酬與集中度健檢。' },
  en: { title: 'Screenshot P&L｜Real Returns After Fees, Tax and NHI — Vestential', description: 'Upload your broker app screenshot; AI reads your holdings and computes fees, transaction tax and dividend NHI for your true return.' },
  ja: { title: 'スクショ損益｜手数料・税金込みの実質リターン — Vestential', description: '証券アプリのスクリーンショットから保有銘柄を読み取り、手数料・税金・保険料を精算。' },
}

export const generateMetadata = localizedMetadata('/portfolio', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
