import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': { title: '季線乖離回測實驗室｜定期定額逢低加碼，5–15 年實測 — Vestential', description: '用季線乖離率決定進場與加碼時機，自訂停利停損，回測台股 5–15 年歷史。先驗證策略，再相信策略。' },
  en: { title: 'Backtest Lab｜Quarterly-Line Deviation Strategy, 5–15Y Tested — Vestential', description: 'Backtest Taiwan stocks with quarterly-line deviation entries, custom take-profit/stop-loss over 5–15 years of history.' },
  ja: { title: 'バックテスト｜季線乖離戦略を5–15年で検証 — Vestential', description: '季線乖離を使ったエントリーと追加購入を、台湾株5–15年の履歴で検証。' },
}

export const generateMetadata = localizedMetadata('/backtest', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
