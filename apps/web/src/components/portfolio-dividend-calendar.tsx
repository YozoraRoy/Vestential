'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { CalendarDays, ChevronDown, Info, ShieldAlert } from 'lucide-react'
import { useI18n } from '@/i18n/LanguageProvider'
import type { Locale } from '@/i18n/config'
import {
  aggregateBySymbol,
  buildDividendCalendar,
  type CalendarDividendInput,
  type CalendarHoldingInput,
  type EstimateLookbackYears,
} from '@/lib/dividend-calendar'
import { SortControlButton } from '@/components/sort-th'
import { nextSortState, sortRows, type SortDir, type SortState, type SortValue } from '@/lib/table-sort'

// #443：年度股利貢獻排行排序（預設金額↓＝原排行順序）。
type RankingSortKey = 'amount' | 'share' | 'symbol' | 'paid' | 'pending' | 'payouts' | 'costYield'
const RANKING_SORT_DEFAULT_DIR: Record<RankingSortKey, SortDir> = {
  amount: 'desc', share: 'desc', symbol: 'asc', paid: 'desc', pending: 'desc', payouts: 'desc', costYield: 'desc',
}

const ESTIMATE_YEARS_STORAGE_KEY = 'vestential.portfolio.estimateYears'
const RANKING_OPEN_STORAGE_KEY = 'vestential.portfolio.rankingOpen'

interface PortfolioDividendCalendarProps {
  holdings: CalendarHoldingInput[]
  dividends: CalendarDividendInput[]
  today: string
  loading?: boolean
}

const COPY: Record<
  Locale,
  {
    title: string
    subtitle: string
    preTax: string
    postTax: string
    totalInvestedCost: string
    costYield: string
    symbolsCountLabel: string
    filterWholeLot: string
    filterAllShares: string
    excludedNoticePrefix: string
    excludedNoticeSuffix: string
    totalGross: string
    totalNhi: string
    totalNet: string
    taxCredit: string
    taxCreditHint: string
    nhiHint: string
    netYield: string
    emptyHoldings: string
    emptyEvents: string
    exPassed: string
    upcoming: string
    payPending: string
    nhiBadge: string
    sharesUnit: string
    perShare: string
    exDateLabel: string
    monthSuffix: string
    disclaimerTitle: string
    disclaimer1: string
    disclaimer2: string
    disclaimer3: string
    rankingTitle: string
    rankingPaid: string
    rankingPending: string
    rankingPayouts: string
    rankingEstBadge: string
    rankingTotal: string
    rankingTop3: string
    rankingNoDividend: string
    rankingShowAll: string
    rankingCollapse: string
    rankingFootnote: string
    rankingSortAmount: string
    rankingSortShare: string
    rankingSortSymbol: string
    payDateLabel: string
  }
> = {
  'zh-TW': {
    title: '未來 12 個月股利現金流月曆',
    subtitle: '依台股持股與 TWSE 除息快取試算每月現金股利、二代健保補充保費與可抵減稅額（2026 年適用稅制）。',
    preTax: '稅前金額',
    postTax: '稅後實拿',
    totalInvestedCost: '實際投入產生股利總金額',
    costYield: '領息成本殖利率',
    symbolsCountLabel: '檔領息標的',
    filterWholeLot: '僅 ≥ 1,000 股',
    filterAllShares: '含零股',
    excludedNoticePrefix: '已自動剔除',
    excludedNoticeSuffix: '檔不足 1,000 股之標的',
    totalGross: '年度預估總股利（稅前）',
    totalNhi: '二代健保補充保費（2.11%）',
    totalNet: '預估實拿現金流（稅後）',
    taxCredit: '可抵減稅額（單獨列示）',
    taxCreditHint: '合併計稅 8.5%，每戶上限 NT$80,000（不混入實拿）',
    nhiHint: '單檔單次 54C ≥ NT$20,000 扣繳 2.11%',
    netYield: '納入持股現值殖利率',
    emptyHoldings: '目前尚無台股持股紀錄，請先於「持股總覽」新增持股即可自動試算股利現金流。',
    emptyEvents: '所選年度尚無對應持股的除息紀錄，不顯示 0 元假事件。',
    exPassed: '已除息',
    upcoming: '待除息',
    payPending: '發放日：待公告',
    nhiBadge: '達二代健保門檻',
    sharesUnit: '股',
    perShare: '每股',
    exDateLabel: '除息日',
    monthSuffix: '月',
    rankingTitle: '年度股利貢獻排行',
    rankingPaid: '已領',
    rankingPending: '待發放／預估',
    rankingPayouts: '次配息',
    rankingEstBadge: '估',
    rankingTotal: '合計',
    rankingTop3: '前 3 大佔',
    rankingNoDividend: '檔今年無配息',
    rankingShowAll: '展開全部',
    rankingCollapse: '收合',
    rankingFootnote: '以目前持股股數試算全年，年中增減持股未逐筆還原；實心＝已領息，斜紋＝待發放／推估。',
    rankingSortAmount: '金額',
    rankingSortShare: '占比',
    rankingSortSymbol: '代號',
    payDateLabel: '發放日',
    disclaimerTitle: '試算口徑與免責聲明',
    disclaimer1: '1. 未來推估配息已還原已知股票分割（如 0050 2025/06 1拆4）；推估發放日遇週六／週日將順延至次一營業日，實際日期與金額以投信及公司公告為準。',
    disclaimer2: '2. 二代健保（2.11%）僅針對國內 54C 股利所得單次達 NT$20,000 計扣；可抵減稅額（8.5%、上限 80,000 元）僅供合併計稅參考（高所得另有 28% 分開計稅可選），不計入債券／海外 ETF（海外所得全戶滿 100 萬計入基本所得額，免稅額依現行 750 萬規範）。',
    disclaimer3: '3. 試算暫依現行 2026 年公布稅制參數；資料來源：TWSE／FinMind 除息與配息明細。',
  },
  en: {
    title: '12-Month Dividend Cashflow Calendar',
    subtitle: 'Estimates monthly cash dividends, 2.11% NHI supplementary premium, and 8.5% dividend tax credit (2026 rules).',
    preTax: 'Pre-tax',
    postTax: 'Net Take-home',
    totalInvestedCost: 'Invested Capital (Dividend Stocks)',
    costYield: 'Yield on Cost',
    symbolsCountLabel: 'dividend stocks',
    filterWholeLot: '≥ 1,000 sh only',
    filterAllShares: 'Incl. odd lots',
    excludedNoticePrefix: 'Excluded',
    excludedNoticeSuffix: 'odd-lot holdings (< 1,000 sh)',
    totalGross: 'Est. Annual Dividends (Pre-tax)',
    totalNhi: 'NHI Supplementary Fee (2.11%)',
    totalNet: 'Est. Net Cashflow',
    taxCredit: 'Dividend Tax Credit (Separate)',
    taxCreditHint: '8.5% up to NT$80,000 cap (not added to net cashflow)',
    nhiHint: '2.11% applies when single payout ≥ NT$20,000',
    netYield: 'Net Yield',
    emptyHoldings: 'No Taiwan stock holdings found. Add holdings in the Overview tab to compute your dividend calendar.',
    emptyEvents: 'No dividend events found for your holdings in the selected year.',
    exPassed: 'Ex-Dividend Passed',
    upcoming: 'Upcoming',
    payPending: 'Pay Date: Pending',
    nhiBadge: 'NHI 2.11%',
    sharesUnit: 'sh',
    perShare: 'DPS',
    exDateLabel: 'Ex-Date',
    monthSuffix: '',
    rankingTitle: 'Annual Dividend Contribution Ranking',
    rankingPaid: 'Paid',
    rankingPending: 'Pending / est.',
    rankingPayouts: 'payouts',
    rankingEstBadge: 'Est.',
    rankingTotal: 'Total',
    rankingTop3: 'Top 3 share',
    rankingNoDividend: 'holdings with no dividends this year',
    rankingShowAll: 'Show all',
    rankingCollapse: 'Collapse',
    rankingFootnote: 'Based on current share counts for the full year; mid-year trades are not reconstructed. Solid = paid, hatched = pending / estimated.',
    rankingSortAmount: 'Amount',
    rankingSortShare: 'Share',
    rankingSortSymbol: 'Symbol',
    payDateLabel: 'Pay date',
    disclaimerTitle: 'Methodology & Disclaimer',
    disclaimer1: '1. Unannounced payout dates are marked "Pending" and never fabricated; actual payouts follow official company announcements.',
    disclaimer2: '2. NHI premium (2.11% for single payout ≥ NT$20,000) and 8.5% tax credit (cap NT$80,000) are estimates only and not tax or investment advice.',
    disclaimer3: '3. Tax parameters effective year: 2026. Data source: TWSE twse_dividends.',
  },
  ja: {
    title: '年間配当キャッシュフロー・カレンダー',
    subtitle: '台湾株の保有銘柄と TWSE 配当データに基づく月別配当・二代健保（2.11%）・税額控除（8.5%）試算（2026年基準）。',
    preTax: '税引前',
    postTax: '手取り額',
    totalInvestedCost: '配当対象銘柄の投資元本合計',
    costYield: '取得利回り',
    symbolsCountLabel: '銘柄',
    filterWholeLot: '1,000株以上',
    filterAllShares: '単元未満含む',
    excludedNoticePrefix: '1,000株未満の',
    excludedNoticeSuffix: '銘柄を除外済',
    totalGross: '年間配当見込（税引前）',
    totalNhi: '二代健保追加保険料（2.11%）',
    totalNet: '手取りキャッシュフロー',
    taxCredit: '配当税額控除（別掲）',
    taxCreditHint: '8.5%・上限 NT$80,000（手取り額には含めません）',
    nhiHint: '1回 NT$20,000 以上で 2.11% 課徴',
    netYield: '実質配当利回り',
    emptyHoldings: '台湾株の保有データがありません。保有銘柄を追加すると自動で試算されます。',
    emptyEvents: '対象年度の配当イベントがありません。',
    exPassed: '権利落済',
    upcoming: '権利落前',
    payPending: '支払日：未公表',
    nhiBadge: '健保2.11%対象',
    sharesUnit: '株',
    perShare: '1株配当',
    exDateLabel: '権利落日',
    monthSuffix: '月',
    rankingTitle: '年間配当貢献ランキング',
    rankingPaid: '受取済',
    rankingPending: '支払待ち／予想',
    rankingPayouts: '回配当',
    rankingEstBadge: '予想',
    rankingTotal: '合計',
    rankingTop3: '上位3銘柄',
    rankingNoDividend: '銘柄は今年配当なし',
    rankingShowAll: 'すべて表示',
    rankingCollapse: '閉じる',
    rankingFootnote: '現在の保有株数で年間を試算しており、年中の売買は反映していません。実線＝受取済、斜線＝支払待ち／予想。',
    rankingSortAmount: '金額',
    rankingSortShare: '割合',
    rankingSortSymbol: '銘柄コード',
    payDateLabel: '支払日',
    disclaimerTitle: '試算基準・免責事項',
    disclaimer1: '1. 未公表の支払日は「未公表」と表示し、推測日付は作成しません。実際の支払日は各社の公式発表に準じます。',
    disclaimer2: '2. 二代健保および税額控除は参考試算であり、税務または投資助言ではありません。',
    disclaimer3: '3. 適用税制年度：2026年 / データソース：TWSE twse_dividends。',
  },
}

const MONTH_NAMES_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function fmtNtd(n: number): string {
  return `NT$${Math.round(n).toLocaleString('en-US')}`
}

export function PortfolioDividendCalendar({
  holdings,
  dividends,
  today,
  loading = false,
}: PortfolioDividendCalendarProps) {
  const { locale } = useI18n()
  const t = COPY[locale] ?? COPY['zh-TW']
  const currentYear = Number(today.slice(0, 4))
  const [selectedYear, setSelectedYear] = useState<number>(currentYear)
  const [taxMode, setTaxMode] = useState<'post' | 'pre'>('post')
  const [groupBy, setGroupBy] = useState<'pay' | 'ex'>('pay')
  const [excludeOddLots, setExcludeOddLots] = useState<boolean>(true)
  const [estimateYears, setEstimateYears] = useState<EstimateLookbackYears>(3)
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null)
  const [showAllRanking, setShowAllRanking] = useState(false)
  const [rankingOpen, setRankingOpen] = useState(false)
  const [rankingSort, setRankingSort] = useState<SortState<RankingSortKey>>({ key: 'amount', dir: 'desc' })

  useEffect(() => {
    try {
      const saved = localStorage.getItem(ESTIMATE_YEARS_STORAGE_KEY)
      if (saved === '1' || saved === '2' || saved === '3') {
        setEstimateYears(Number(saved) as EstimateLookbackYears)
      }
      if (localStorage.getItem(RANKING_OPEN_STORAGE_KEY) === '1') {
        setRankingOpen(true)
      }
    } catch {}
  }, [])

  const handleSelectEstimateYears = (next: EstimateLookbackYears) => {
    setEstimateYears(next)
    try {
      localStorage.setItem(ESTIMATE_YEARS_STORAGE_KEY, String(next))
    } catch {}
  }

  const handleToggleRanking = () => {
    setRankingOpen((prev) => {
      try {
        localStorage.setItem(RANKING_OPEN_STORAGE_KEY, prev ? '0' : '1')
      } catch {}
      return !prev
    })
  }

  const yearOptions = useMemo(() => [currentYear + 1, currentYear, currentYear - 1], [currentYear])

  const calendar = useMemo(
    () =>
      buildDividendCalendar(holdings, dividends, {
        today,
        year: selectedYear,
        groupBy,
        minShares: excludeOddLots ? 1000 : 0,
        estimateYears,
      }),
    [holdings, dividends, today, selectedYear, groupBy, excludeOddLots, estimateYears],
  )

  const ranking = useMemo(
    () => aggregateBySymbol(calendar.months, holdings, { minShares: excludeOddLots ? 1000 : 0 }),
    [calendar.months, holdings, excludeOddLots],
  )
  const rankingRows = useMemo(() => {
    const getValue = (row: (typeof ranking.rows)[number]): SortValue => {
      const pre = taxMode === 'pre'
      switch (rankingSort.key) {
        case 'amount': return pre ? row.grossAmount : row.netAmount
        case 'share': return pre ? row.shareGrossPct : row.shareNetPct
        case 'symbol': return row.symbol
        case 'paid': return pre ? row.paidGrossAmount : row.paidNetAmount
        case 'pending': return pre ? row.pendingGrossAmount : row.pendingNetAmount
        case 'payouts': return row.eventCount
        case 'costYield': return pre ? row.grossCostYieldPct : row.netCostYieldPct
      }
    }
    return sortRows(ranking.rows, getValue, rankingSort.dir)
  }, [ranking.rows, taxMode, rankingSort])
  const rankingMax = rankingRows.reduce(
    (max, r) => Math.max(max, taxMode === 'pre' ? r.grossAmount : r.netAmount),
    0,
  )
  const rankingTotal = taxMode === 'pre' ? ranking.totalGross : ranking.totalNet
  const rankingTop3 = taxMode === 'pre' ? ranking.top3GrossSharePct : ranking.top3NetSharePct

  return (
    <div className="space-y-5">
      {/* 控制列：標題 + 年份 + 稅前/稅後切換 */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="text-lg font-bold text-[var(--text-primary)]">{t.title}</h2>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">{t.subtitle}</p>
          {calendar.isEstimatedYear ? (
            <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-300">
              {locale === 'en'
                ? estimateYears === 1
                  ? 'Includes estimates from last 1 year of same-month payouts for unannounced months'
                  : `Includes estimates averaged from up to ${estimateYears} years of same-month payouts for unannounced months`
                : locale === 'ja'
                  ? estimateYears === 1
                    ? '未発表の月については直近1年間の同月実績による予想を含みます'
                    : `未発表の月については過去最大${estimateYears}年間の同月実績平均による予想を含みます`
                  : estimateYears === 1
                    ? '尚未公告之月份（如今年 12 月及明年）已依近 1 年同月份實際配息推估（實際以投信/公司公告為準）'
                    : `尚未公告之月份（如今年 12 月及明年）已依近 ${estimateYears} 年同月份歷史配息均算預估（實際以投信/公司公告為準）`}
            </p>
          ) : null}
          {calendar.hasQuarterlyCycleEstimates ? (
            <p className="mt-1.5 ml-0 sm:ml-2 inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-[11px] text-violet-300">
              {locale === 'en'
                ? 'Purple items: quarterly cycle estimates for newly listed ETFs (<1Y history)'
                : locale === 'ja'
                  ? '紫色：上場1年未満の四半期配当ETFの欠落四半期補完試算'
                  : '紫色標記：上市未滿一年季配 ETF 依現有配息平均補齊缺漏季別（僅供參考）'}
            </p>
          ) : null}
          {calendar.excludedHoldings.length > 0 ? (
            <p className="mt-1.5 ml-0 sm:ml-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-500/30 bg-slate-500/10 px-2.5 py-1 text-[11px] text-[var(--text-secondary)]">
              {t.excludedNoticePrefix} {calendar.excludedHoldings.length} {t.excludedNoticeSuffix}（
              {calendar.excludedHoldings
                .slice(0, 6)
                .map((h) => h.symbol)
                .join('、')}
              {calendar.excludedHoldings.length > 6 ? '…' : ''}）
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            aria-label="Year"
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Estimate lookback years"
            className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5 text-xs"
          >
            {([1, 2, 3] as const).map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => handleSelectEstimateYears(yr)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  estimateYears === yr ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)]'
                }`}
              >
                {locale === 'en' ? `${yr}Y` : locale === 'ja' ? `直近${yr}年` : `按近${yr}年`}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Group by month"
            className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setGroupBy('pay')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                groupBy === 'pay' ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              {locale === 'en' ? 'By Pay Month' : '依實際領錢月'}
            </button>
            <button
              type="button"
              onClick={() => setGroupBy('ex')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                groupBy === 'ex' ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              {locale === 'en' ? 'By Ex-Date' : '依除息月'}
            </button>
          </div>

          <div
            role="group"
            aria-label="Odd lot filter"
            className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setExcludeOddLots(true)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                excludeOddLots ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              {t.filterWholeLot}
            </button>
            <button
              type="button"
              onClick={() => setExcludeOddLots(false)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                !excludeOddLots ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)]'
              }`}
            >
              {t.filterAllShares}
            </button>
          </div>

          <div
            role="group"
            aria-label="Tax mode"
            className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5"
          >
            <button
              type="button"
              onClick={() => setTaxMode('pre')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                taxMode === 'pre'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.preTax}
            </button>
            <button
              type="button"
              onClick={() => setTaxMode('post')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                taxMode === 'post'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.postTax}
            </button>
          </div>
        </div>
      </div>

      {/* 摘要卡片：最上方第一張強調實際投入產生股利總金額 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-[var(--accent)]/40 bg-[var(--bg-card)] p-4">
          <div className="text-xs font-medium text-[var(--accent)]">{t.totalInvestedCost}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[var(--text-primary)]">
            {fmtNtd(calendar.totalInvestedCost)}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
            {calendar.dividendGeneratingSymbolCount} {t.symbolsCountLabel}
            {calendar.effectiveCostYieldPct != null
              ? ` · ${t.costYield} ${calendar.effectiveCostYieldPct.toFixed(2)}%`
              : ''}
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
          <div className="text-xs text-[var(--text-muted)]">{t.totalGross}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[var(--text-primary)]">
            {fmtNtd(calendar.totalGross)}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {calendar.eventCount} events
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
          <div className="text-xs text-[var(--text-muted)]">{t.totalNhi}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-amber-400">
            -{fmtNtd(calendar.totalNhiFee)}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{t.nhiHint}</div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
          <div className="text-xs text-[var(--text-muted)]">{t.totalNet}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-emerald-400">
            {fmtNtd(calendar.totalNet)}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
            {t.netYield}:{' '}
            {calendar.effectiveNetYieldPct != null ? `${calendar.effectiveNetYieldPct.toFixed(2)}%` : '—'}
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
          <div className="text-xs text-[var(--text-muted)]">{t.taxCredit}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[var(--accent)]">
            {fmtNtd(calendar.taxCredit)}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{t.taxCreditHint}</div>
        </div>
      </div>

      {/* 年度股利貢獻排行（#386）：摘要卡與月曆之間 */}
      {!loading && calendar.eventCount > 0 && rankingRows.length > 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5">
          <button
            type="button"
            aria-expanded={rankingOpen}
            onClick={handleToggleRanking}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <h3 className="text-sm font-bold text-[var(--text-primary)]">{t.rankingTitle}</h3>
            <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-[var(--text-secondary)]">
              {t.rankingTotal} {fmtNtd(rankingTotal)}
              <ChevronDown
                className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${rankingOpen ? 'rotate-180' : ''}`}
              />
            </span>
          </button>
          {rankingOpen ? (
          <>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                ['amount', t.rankingSortAmount],
                ['share', t.rankingSortShare],
                ['symbol', t.rankingSortSymbol],
                ['paid', t.rankingPaid],
                ['pending', t.rankingPending],
                ['payouts', t.rankingPayouts],
                ['costYield', t.costYield],
              ] as Array<[RankingSortKey, string]>
            ).map(([k, label]) => (
              <SortControlButton
                key={k}
                label={label}
                active={rankingSort.key === k}
                dir={rankingSort.dir}
                onToggle={() =>
                  setRankingSort((cur) => nextSortState(cur, k, RANKING_SORT_DEFAULT_DIR[k]) ?? cur)
                }
              />
            ))}
          </div>
          <div className="mt-3 space-y-1">
            {rankingRows.map((row, idx) => {
              const amount = taxMode === 'pre' ? row.grossAmount : row.netAmount
              const paid = taxMode === 'pre' ? row.paidGrossAmount : row.paidNetAmount
              const pending = taxMode === 'pre' ? row.pendingGrossAmount : row.pendingNetAmount
              const share = taxMode === 'pre' ? row.shareGrossPct : row.shareNetPct
              const costYield = taxMode === 'pre' ? row.grossCostYieldPct : row.netCostYieldPct
              const barWidth = rankingMax > 0 ? (amount / rankingMax) * 100 : 0
              const paidWidth = amount > 0 ? (paid / amount) * 100 : 0
              const expanded = expandedSymbol === row.symbol
              return (
                <div
                  key={row.symbol}
                  className={`rounded-xl px-2 py-2 hover:bg-[var(--bg-secondary)]/60 ${
                    idx >= 8 && !showAllRanking ? 'hidden sm:block' : ''
                  }`}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={expanded}
                    onClick={() => setExpandedSymbol(expanded ? null : row.symbol)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setExpandedSymbol(expanded ? null : row.symbol)
                      }
                    }}
                    className="block w-full cursor-pointer text-left"
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-sm font-bold text-[var(--text-primary)]">
                        <Link
                          href={`/dividend-refill?symbol=${encodeURIComponent(row.symbol)}`}
                          onClick={(e) => e.stopPropagation()}
                          className="hover:text-[var(--accent)]"
                        >
                          {row.symbol} {row.name ?? ''}
                        </Link>
                        {row.hasEstimated ? (
                          <span className="ml-1.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                            {t.rankingEstBadge}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-[var(--text-primary)]">
                        {fmtNtd(amount)}
                        <span className="ml-1.5 text-xs font-medium text-[var(--text-secondary)]">
                          {share.toFixed(1)}%
                        </span>
                        <ChevronDown
                          className={`ml-1 inline h-3.5 w-3.5 text-[var(--text-muted)] transition-transform ${expanded ? 'rotate-180' : ''}`}
                        />
                      </span>
                    </span>
                    <span className="mt-1.5 block h-2.5 overflow-hidden rounded-full bg-[var(--bg-secondary)]">
                      <span className="flex h-full" style={{ width: `${barWidth}%` }}>
                        <span className="h-full bg-emerald-500" style={{ width: `${paidWidth}%` }} />
                        <span
                          className="h-full flex-1 opacity-70"
                          style={{
                            backgroundImage:
                              'repeating-linear-gradient(45deg, var(--accent) 0 4px, transparent 4px 8px)',
                          }}
                        />
                      </span>
                    </span>
                    <span className="mt-1 block text-[11px] tabular-nums text-[var(--text-muted)]">
                      {t.rankingPaid} {fmtNtd(paid)} · {t.rankingPending} {fmtNtd(pending)} ·{' '}
                      {row.eventCount} {t.rankingPayouts}
                      {costYield != null ? ` · ${t.costYield} ${costYield.toFixed(2)}%` : ''}
                    </span>
                  </div>
                  {expanded ? (
                    <div className="mt-2 space-y-1 border-t border-[var(--border)] pt-2">
                      {row.events.map((ev) => (
                        <div
                          key={`${ev.symbol}:${ev.exDate}`}
                          className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--text-secondary)]"
                        >
                          <span>
                            {t.exDateLabel}: {ev.exDate} · {t.payDateLabel}: {ev.payDate ?? '—'} ·{' '}
                            {t.perShare} {ev.cashDividendPerShare}
                            {ev.isEstimated ? (
                              <span className="ml-1.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                                {t.rankingEstBadge}
                              </span>
                            ) : null}
                            <span className="ml-1.5">
                              {ev.payStatus === 'paid' ? t.rankingPaid : t.rankingPending}
                            </span>
                          </span>
                          <span className="font-semibold text-[var(--text-primary)]">
                            {fmtNtd(taxMode === 'pre' ? ev.grossAmount : ev.netAmount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
          {rankingRows.length > 8 ? (
            <button
              type="button"
              onClick={() => setShowAllRanking(!showAllRanking)}
              className="mt-2 text-xs font-medium text-[var(--accent)] sm:hidden"
            >
              {showAllRanking ? t.rankingCollapse : `${t.rankingShowAll} ${rankingRows.length}`}
            </button>
          ) : null}
          <div className="mt-3 border-t border-[var(--border)] pt-2 text-xs tabular-nums text-[var(--text-secondary)]">
            {t.rankingTotal} {fmtNtd(rankingTotal)} · {rankingRows.length} {t.symbolsCountLabel}
            {rankingTop3 != null ? ` · ${t.rankingTop3} ${rankingTop3.toFixed(1)}%` : ''}
            {ranking.noDividendCount > 0
              ? ` · ${ranking.noDividendCount} ${t.rankingNoDividend}`
              : ''}
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-muted)]">{t.rankingFootnote}</p>
          </>
          ) : null}
        </div>
      ) : null}

      {/* 空狀態 / 讀取骨架 */}
      {loading && dividends.length === 0 ? (
        <div className="space-y-4">
          <div className="text-xs text-[var(--text-secondary)] flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--accent)] animate-ping" />
            <span>{locale === 'en' ? 'Loading dividend calendar data...' : '讀取歷年除息資料與計算現金流中…'}</span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-3 animate-pulse"
              >
                <div className="flex justify-between">
                  <div className="h-4 w-14 rounded bg-white/10" />
                  <div className="h-4 w-20 rounded bg-white/10" />
                </div>
                <div className="h-12 rounded-xl bg-white/5" />
                <div className="h-12 rounded-xl bg-white/5" />
              </div>
            ))}
          </div>
        </div>
      ) : !calendar.hasHoldings ? (
        <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-secondary)]">
          {t.emptyHoldings}
        </div>
      ) : calendar.eventCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-secondary)]">
          {t.emptyEvents}
        </div>
      ) : (
        /* 12 個月月曆卡片網格 */
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {calendar.months.map((m) => {
            const monthAmount = taxMode === 'pre' ? m.totalGross : m.totalNet
            const monthLabel =
              locale === 'en' ? MONTH_NAMES_EN[m.month - 1] : `${m.month}${t.monthSuffix}`
            return (
              <div
                key={m.monthKey}
                className={`flex flex-col rounded-2xl border p-4 ${
                  m.events.length > 0
                    ? 'border-[var(--border)] bg-[var(--bg-card)]'
                    : 'border-[var(--border)]/50 bg-[var(--bg-secondary)]/30 opacity-70'
                }`}
              >
                <div className="mb-3 flex items-baseline justify-between border-b border-[var(--border)] pb-2">
                  <span className="text-sm font-bold text-[var(--text-primary)]">{monthLabel}</span>
                  <span className="text-sm font-bold tabular-nums text-[var(--accent)]">
                    {m.events.length > 0 ? fmtNtd(monthAmount) : '—'}
                  </span>
                </div>

                {m.events.length === 0 ? (
                  <div className="py-3 text-center text-xs text-[var(--text-muted)]">—</div>
                ) : (
                  <div className="space-y-2.5">
                    {m.events.map((ev) => {
                      const displayAmount = taxMode === 'pre' ? ev.grossAmount : ev.netAmount
                      return (
                        <div
                          key={`${ev.symbol}:${ev.exDate}`}
                          className={`rounded-xl border bg-[var(--bg-secondary)]/60 p-3 text-xs ${
                            ev.estimateKind === 'quarterly_cycle'
                              ? 'border-[var(--border)] border-l-2 border-l-violet-400/80'
                              : 'border-[var(--border)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <Link
                                href={`/dividend-refill?symbol=${encodeURIComponent(ev.symbol)}`}
                                className="font-bold text-[var(--text-primary)] hover:text-[var(--accent)]"
                              >
                                {ev.symbol} {ev.name ?? ''}
                              </Link>
                              <div className="mt-0.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                                {ev.payDate
                                  ? `${locale === 'en' ? 'Pay' : '發放日'}: ${ev.payDate} · `
                                  : ''}
                                {t.exDateLabel}: {ev.exDate} · {t.perShare} {ev.cashDividendPerShare} ·{' '}
                                {ev.shares.toLocaleString('en-US')} {t.sharesUnit}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <span className="font-bold tabular-nums text-[var(--text-primary)]">
                                {fmtNtd(displayAmount)}
                              </span>
                              {taxMode === 'post' && ev.nhiFee > 0 ? (
                                <div className="text-[10px] tabular-nums text-[var(--text-muted)]">
                                  {locale === 'en' ? 'Pre-tax' : '稅前'} {fmtNtd(ev.grossAmount)}
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                ev.exStatus === 'ex_passed'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-blue-500/15 text-blue-400'
                              }`}
                            >
                              {ev.exStatus === 'ex_passed' ? t.exPassed : t.upcoming}
                            </span>

                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                ev.payStatus === 'paid'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : ev.payStatus === 'scheduled'
                                    ? 'bg-sky-500/15 text-sky-300'
                                    : 'bg-[var(--bg-card)] text-[var(--text-muted)]'
                              }`}
                            >
                              {ev.payStatus === 'paid'
                                ? locale === 'en'
                                  ? 'Paid'
                                  : '已領息'
                                : ev.payStatus === 'scheduled'
                                  ? ev.payEstimated
                                    ? locale === 'en'
                                      ? 'Est. Pay Date'
                                      : '預估發放日'
                                    : locale === 'en'
                                      ? 'Scheduled Pay'
                                      : '待發放'
                                  : t.payPending}
                            </span>

                            {ev.dividend54cRatio < 1 ? (
                              <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-[var(--text-secondary)]">
                                54C {Math.round(ev.dividend54cRatio * 100)}%
                              </span>
                            ) : null}

                            {ev.isEstimated ? (
                              ev.estimateKind === 'quarterly_cycle' ? (
                                <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-300">
                                  {locale === 'en'
                                    ? 'Est. (Cycle)'
                                    : locale === 'ja'
                                      ? '四半期補完試算'
                                      : ev.estimateLabel || '季配補齊預估'}
                                </span>
                              ) : (
                                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                                  {locale === 'en'
                                    ? `Est. (${ev.sourceYear ?? '3Y avg'})`
                                    : ev.estimateLabel || `依 ${ev.sourceYear} 推估`}
                                </span>
                              )
                            ) : null}

                            {ev.nhiTriggered && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400">
                                <ShieldAlert className="h-3 w-3" />
                                {t.nhiBadge} (-{fmtNtd(ev.nhiFee)})
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* 免責聲明 */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-4 text-xs leading-relaxed text-[var(--text-muted)]">
        <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
          <Info className="h-3.5 w-3.5" />
          <span>{t.disclaimerTitle}</span>
        </div>
        <p>{t.disclaimer1}</p>
        <p className="mt-0.5">{t.disclaimer2}</p>
        <p className="mt-0.5">{t.disclaimer3}</p>
      </div>
    </div>
  )
}
