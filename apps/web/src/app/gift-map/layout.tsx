import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': { title: '股東會紀念品地圖｜最後買進日倒數與領取地點 — Vestential', description: '全台股東會紀念品清單、最後買進日倒數提醒與領取方式地圖。買 1 股零股，也能把紀念品領回家。' },
  en: { title: 'Shareholder Gift Map｜Last-Buy-Date Countdown — Vestential', description: 'Taiwan shareholder-meeting gift list, last-buy-date countdown and pickup map. One odd-lot share is enough.' },
  ja: { title: '株主総会記念品マップ｜最終購入日カウントダウン — Vestential', description: '台湾の株主総会記念品リスト、最終購入日のカウントダウンと受取マップ。' },
}

export const generateMetadata = localizedMetadata('/gift-map', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
