import { localizedMetadata, type LocalizedMeta } from '@/i18n/page-metadata'

const META: LocalizedMeta = {
  'zh-TW': {
    title: '使用範例｜5 種投資情境怎麼用 Vestential — Vestential',
    description:
      '上班族定期定額、小資零股、學生第一次買股、存股領息、ETF 換股：5 個情境範例帶你走完水位、試算與追蹤動線，範例數字僅供示意。',
  },
  en: {
    title: 'Use Cases｜5 Investing Scenarios on Vestential — Vestential',
    description:
      'Office-worker DCA, small-budget odd lots, a student first buy, dividend income, and ETF rebalancing: five worked scenarios, figures illustrative only.',
  },
  ja: {
    title: '利用例｜5つの投資シナリオで使う Vestential — Vestential',
    description:
      '会社員の積立、少額の単元未満株、学生の初購入、配当生活、ETF銘柄入替：5つのシナリオで水準確認・試算・追跡の流れを紹介。数値は例示です。',
  },
}

export const generateMetadata = localizedMetadata('/examples', META)

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
