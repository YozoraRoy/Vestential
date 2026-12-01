import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': { title: '大盤水位｜台股現在貴不貴？本益比與歷史分位一次看 — Vestential', description: '台股大盤本益比、歷史百分位（PR）與五段燈號，每週更新。定期定額族先看水位，再決定本週要照扣、加碼還是停看。' },
  en: { title: 'Market Level｜Is Taiwan Stock Market Expensive Now? — Vestential', description: 'Taiwan market PE ratio, historical percentile rank and five-stage gauge, updated weekly. Check the level before your next DCA move.' },
  ja: { title: '市場水準｜台湾株は今割高？PERと歴史的パーセンタイル — Vestential', description: '台湾市場全体のPER、歴史的パーセンタイル（PR）と5段階ゲージを毎週更新。積立前に水準を確認。' },
}

export const generateMetadata = localizedMetadata('/market-level', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
