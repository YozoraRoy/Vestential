import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': {
    title: 'ETF 換股事件預警｜成分股納入刪除、生效日與被動資金流 — Vestential',
    description: '追蹤 0050、0056、00713、00878、00919、006208 定期審核的成分股調整：公告日、生效日、估算被動資金流與歷史事件統計，避開公告後追高殺低。',
  },
  en: {
    title: 'ETF Rebalance Event Radar｜Adds, Removals, Effective Dates & Passive Flows — Vestential',
    description: 'Track scheduled constituent changes for 0050, 0056, 00713, 00878, 00919 and 006208: announcement and effective dates, estimated passive flows and historical event statistics.',
  },
  ja: {
    title: 'ETF銘柄入替イベント予報｜追加・除外、発効日とパッシブフロー — Vestential',
    description: '0050、0056、00713、00878、00919、006208 の定期見直しによる構成銘柄入替を追跡：発表日、発効日、推定パッシブフローと過去イベント統計。',
  },
}

export const generateMetadata = localizedMetadata('/etf-rebalance', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
