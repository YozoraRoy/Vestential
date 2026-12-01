import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': { title: '零股情報｜熱門零股累積排行與小額存股觀察 — Vestential', description: '台股零股交易與累積動向整理，1 股也能開始。適合小資族用小額、紀律的方式慢慢累積部位。' },
  en: { title: 'Odd-Lot Intelligence｜Start Investing with a Single Share — Vestential', description: 'Taiwan odd-lot trading and accumulation trends. Start with one share and build your position with small, disciplined steps.' },
  ja: { title: '単元未満株情報｜1株から始める台湾株 — Vestential', description: '台湾の単元未満株取引と蓄積動向。1株から小さく規律よく。' },
}

export const generateMetadata = localizedMetadata('/odd-lot', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
