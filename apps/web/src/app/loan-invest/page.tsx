'use client'

import { useEffect, useRef, useState } from 'react'
import { Search, Calculator, AlertTriangle, ShieldCheck, Info, Landmark } from 'lucide-react'
import { WorkspaceBackLink } from '@/components/workspace-back-link'
import { TableSkeleton } from '@/components/table-skeleton'
import { useTableTypography } from '@/lib/use-table-typography'
import { tableClass, headTrClass } from '@/lib/table-typography'
import { isTaiwanSymbol } from '@/lib/taiwan-symbol'
import { createRequestGate } from '@/lib/request-gate'
import { useI18n } from '@/i18n/LanguageProvider'
import type { Locale } from '@/i18n/config'
import { searchStocks, StockCandidateList, type StockCandidate } from '@/components/stock-search'
import {
  LABOR_RELIEF_LOAN_2026,
  buildAmortizationSchedule,
  buildCashflow,
  computeScenarios,
  computeDcaComparison,
  checkNhiSupplementPremium,
  type CashflowSummary,
  type ScenarioResult,
} from '@/lib/loan-invest'
import type { DcaSimulateResult } from '@/lib/dca'

const PRESET_SYMBOLS = [
  { symbol: '0050', name: '元大台灣50' },
  { symbol: '00878', name: '國泰永續高股息' },
  { symbol: '00919', name: '群益台灣精選高息' },
  { symbol: '0056', name: '元大高股息' },
  { symbol: '00929', name: '復華台灣科技優息' },
]

const LOAN_COPY = {
  'zh-TW': {
    pageTitle: '借貸投資划算試算',
    pageSubtitle: '把貸款借出來買股，划不划算？用月付表、實際配息月份現金流與歷史回測，自己算清楚。',
    toolNote: '試算工具，僅呈現數字與情境，不構成投資或借貸建議。',
    sectionLoan: '貸款條件',
    schemeLabel: '貸款方案',
    schemeLabor: '勞保紓困貸款（116 年）',
    schemeCustom: '自訂貸款條件',
    schemeSource: '來源',
    schemeVerified: '查證日期',
    amountLabel: '借款金額（元）',
    rateLabel: '年利率（%）',
    termLabel: '期數（月）',
    graceLabel: '寬限期（月，只繳息）',
    feeLabel: '開辦費（元）',
    settleLabel: '預計第 N 期提前結清',
    settleOff: '持有到期（不提前結清）',
    settlePeriod: '結清期數',
    tradingCostLabel: '情境計入手續費與證交稅',
    symbolLabel: '投資標的',
    symbolPlaceholder: '輸入代號或名稱，如 0050',
    quickPicks: '預設標的',
    calcBtn: '開始試算',
    calculating: '試算中…',
    loadFail: '無法取得市場資料，請稍後再試。',
    invalidSymbol: '請輸入有效的台股代號。',
    invalidLoan: '貸款條件有誤，請檢查金額、期數與寬限期。',
    dcaUnavailable: '對照組回測資料不足，暫不顯示對照組。',
    dcaTruncated: '對照組僅取最近 36 期：貸款期數超過 36 期時，超出部分不納入對照。',
    settleFreeNote: '勞保紓困貸款無綁約，可隨時提前還款免違約金。',
    sourceMarket: '股價與填息：Yahoo Finance 還原收盤價；除息事件：證交所公開資訊（站內除息資料庫）；配息估算：近 5 年除息事件按實際配息月份跨年度平均，歷史不代表未來。',
    termsLink: '服務條款',
    resultTitle: '試算結果',
    dataAsOf: '股價基準日',
    currentPrice: '目前股價（還原價）',
    summaryTitle: '現金流摘要',
    monthlyPayment: '寬限期後月付',
    gracePayment: '寬限期月付息',
    worstNoDividend: '無配息月份單月自付額',
    totalOutOfPocket: '{n} 個月累計淨自掏腰包',
    totalInterest: '總利息',
    totalPaid: '總還款金額',
    cashflowTitle: '每月現金流（月付 − 當月預期配息）',
    cashflowNote: '配息按實際配息月份入帳，非配息月份為 0；配息以近 5 年平均推估，歷史不代表未來。',
    colPeriod: '期數',
    colMonth: '月份',
    colPayment: '月付',
    colDividend: '預期配息',
    colOutOfPocket: '自付額',
    scenarioTitle: '三情境期末淨損益（3 年）',
    scenarioNote: '漲跌幅為 3 年期末股價變動（不含息）。期末淨損益＝期末市值＋3 年估算配息 − 本金 − 總利息 − 開辦費。',
    scenarioDownNote: '下跌情境附註：空頭年配息可能同步縮水，實際虧損可能大於試算。',
    colChange: '股價變動',
    colEndValue: '期末市值',
    colTotalDiv: '3 年配息',
    colInterest: '總利息',
    colFee: '開辦費',
    colTradingCost: '交易成本',
    colNetPnl: '期末淨損益',
    dcaTitle: '對照組：不借錢、每月定期定額同額',
    dcaNote: '過去 {m} 個月回測：每月投入＝該期月付金{detail}，配息皆領現、手續費計入。注意：這是過去的回測，不是未來預測。',
    dcaGraceDetail: '（第 1～{g} 期投月息額、第 {g1} 期起投本息額）',
    dcaNoGraceDetail: '（無寬限期，全期投本息額）',
    dcaInvested: '累計投入',
    dcaTotal: '期末總值（含領現配息）',
    dcaNet: '扣費後淨值',
    dcaReturn: '含息總報酬',
    dcaDrawdown: '期間最大回撤',
    dcaMonths: '回測月數',
    backtestTitle: '持有回測（還原價）',
    backtest3y: '過去 3 年含息總報酬',
    backtestMdd: '過去 3 年最大回撤',
    backtestWorst: '過去 5 年內最差 3 年滾動區間',
    fillTitle: '填息風險指標',
    fillRate: '填息率',
    fillAvg: '平均填息天數',
    fillMedian: '中位數填息天數',
    fillDist: '填息天數分佈（P25／中位／P75）',
    fillWorstDd: '歷次最深貼息回撤',
    fillOngoing: '進行中未填息事件',
    fillEvents: '事件數',
    nhiTitle: '二代健保補充保費提醒',
    nhiBody:
      '單筆預估配息可能達 2 萬元門檻，股利所得達單筆 54C 2 萬元以上時，須繳納 2.11% 補充保費（以全額 54C 計）。實際 54C 占比依配息組成而定，精確試算請見配息健檢。',
    riskTitle: '風險提示',
    riskFloating: '機動利率風險：本方案年息隨勞保基金定存利率調整，試算以目前利率計，未來月付可能變動。',
    riskPension:
      '退休金扣抵風險：貸款期間若請領勞保老年給付，未清償的貸款將視為全部到期，勞保局會直接從老年給付中扣抵。',
    riskDividend: '配息風險：高股息 ETF 配息來源常含已實現資本利得，空頭年配息可能縮水；貼息時可能「賺了股息、賠了價差」。',
    disclaimerTitle: '免責聲明',
    disclaimer1: '本工具僅依輸入條件與歷史數據試算，不構成任何投資、借貸或財務建議。',
    disclaimer2: '歷史報酬與配息不代表未來表現，實際配息可能縮水或貼息。',
    disclaimer3: '政策型貸款多為機動利率，可能隨主管機關公告調整。',
    disclaimer4: '借貸投資具本金虧損與剛性還款風險（含勞保老年給付扣抵），請審慎評估自身還款能力。',
    sourceTitle: '資料來源',
    applyLink: '勞保紓困貸款申請資訊（勞保局）',
    nonDistTitle: '此標的不配息',
    nonDistBody:
      '本標的為不配息累積型 ETF，無配息可抵扣月付，{n} 個月月付須全額自付；上方現金流與情境的配息皆以 0 計。',
    noResult: '請先設定條件並開始試算。',
    daysUnit: '天',
    eventsUnit: '次',
    monthsUnit: '個月',
  },
  en: {
    pageTitle: 'Is Borrowing to Invest Worth It?',
    pageSubtitle: 'Borrow to buy stocks — does it pay off? Work it out with the payment schedule, real dividend-month cash flow and historical backtests.',
    toolNote: 'A calculator that shows numbers and scenarios only. Not investment or borrowing advice.',
    sectionLoan: 'Loan terms',
    schemeLabel: 'Loan program',
    schemeLabor: 'Labor Insurance Relief Loan (2027)',
    schemeCustom: 'Custom loan terms',
    schemeSource: 'Source',
    schemeVerified: 'Verified on',
    amountLabel: 'Loan amount (NT$)',
    rateLabel: 'Annual rate (%)',
    termLabel: 'Term (months)',
    graceLabel: 'Grace period (months, interest only)',
    feeLabel: 'Origination fee (NT$)',
    settleLabel: 'Settle early at period N',
    settleOff: 'Hold to maturity (no early settlement)',
    settlePeriod: 'Settlement period',
    tradingCostLabel: 'Include trading fees and taxes in scenarios',
    symbolLabel: 'Investment target',
    symbolPlaceholder: 'Enter code or name, e.g. 0050',
    quickPicks: 'Presets',
    calcBtn: 'Calculate',
    calculating: 'Calculating…',
    loadFail: 'Market data unavailable. Please try again later.',
    invalidSymbol: 'Please enter a valid Taiwan stock code.',
    invalidLoan: 'Invalid loan terms. Please check the amount, term and grace period.',
    dcaUnavailable: 'Control-group backtest data is insufficient, so the control group is hidden.',
    dcaTruncated: 'The control group uses only the latest 36 periods; payments beyond 36 periods are excluded from the comparison.',
    settleFreeNote: 'The Labor Insurance Relief Loan has no lock-in period; early repayment is free of penalties.',
    sourceMarket: 'Prices and fill data: Yahoo Finance adjusted closes; dividend events: TWSE public disclosures (on-site dividend database). Dividend estimates average the last 5 years of ex-dividend events by actual payout month; past payouts do not predict future ones.',
    termsLink: 'Terms of Service',
    resultTitle: 'Result',
    dataAsOf: 'Price as of',
    currentPrice: 'Current price (adjusted)',
    summaryTitle: 'Cash flow summary',
    monthlyPayment: 'Monthly payment after grace',
    gracePayment: 'Monthly interest during grace',
    worstNoDividend: 'Out-of-pocket in a no-dividend month',
    totalOutOfPocket: 'Net out-of-pocket over {n} months',
    totalInterest: 'Total interest',
    totalPaid: 'Total repayment',
    cashflowTitle: 'Monthly cash flow (payment − expected dividend)',
    cashflowNote: 'Dividends are booked in their actual payout months (0 in other months), estimated from the 5-year average. Past payouts do not predict future ones.',
    colPeriod: 'Period',
    colMonth: 'Month',
    colPayment: 'Payment',
    colDividend: 'Expected dividend',
    colOutOfPocket: 'Out-of-pocket',
    scenarioTitle: 'Three scenarios: net P&L at year 3',
    scenarioNote: 'Change means the 3-year share-price move (ex-dividend). Net P&L = ending value + 3-year dividends − principal − total interest − origination fee.',
    scenarioDownNote: 'Downside note: dividends may shrink in a bear year, so the actual loss could exceed this estimate.',
    colChange: 'Price change',
    colEndValue: 'Ending value',
    colTotalDiv: '3-year dividends',
    colInterest: 'Total interest',
    colFee: 'Origination fee',
    colTradingCost: 'Trading cost',
    colNetPnl: 'Net P&L',
    dcaTitle: 'Control: same cash flow as monthly DCA, no borrowing',
    dcaNote: 'Backtest over the past {m} months: monthly investment equals that period’s loan payment{detail}, dividends taken as cash, fees included. This is a historical backtest, not a forecast.',
    dcaGraceDetail: ' (periods 1–{g} invest the interest-only amount; from period {g1} invest the full payment)',
    dcaNoGraceDetail: ' (no grace period; every period invests the full payment)',
    dcaInvested: 'Total invested',
    dcaTotal: 'Ending value (incl. cash dividends)',
    dcaNet: 'Net value after fees',
    dcaReturn: 'Total return incl. dividends',
    dcaDrawdown: 'Max drawdown',
    dcaMonths: 'Backtest months',
    backtestTitle: 'Buy-and-hold backtest (adjusted prices)',
    backtest3y: '3-year total return incl. dividends',
    backtestMdd: '3-year max drawdown',
    backtestWorst: 'Worst 3-year rolling window in 5 years',
    fillTitle: 'Dividend-fill risk indicators',
    fillRate: 'Fill rate',
    fillAvg: 'Avg days to fill',
    fillMedian: 'Median days to fill',
    fillDist: 'Fill-days distribution (P25 / median / P75)',
    fillWorstDd: 'Deepest discount drawdown',
    fillOngoing: 'Ongoing unfilled events',
    fillEvents: 'Events',
    nhiTitle: 'NHI supplementary premium reminder',
    nhiBody:
      'A single estimated dividend may reach the NT$20,000 threshold. Dividend income of NT$20,000 or more per 54C payment is subject to a 2.11% supplementary premium (on the full 54C amount). The actual 54C share depends on the distribution mix; see the dividend health check for a precise estimate.',
    riskTitle: 'Risk notes',
    riskFloating: 'Floating-rate risk: the rate follows the Labor Insurance Fund deposit rate, so future payments may change.',
    riskPension:
      'Pension offset risk: if you claim old-age benefits during the loan, the unpaid balance becomes due at once and is deducted from your benefits.',
    riskDividend: 'Dividend risk: high-dividend ETF payouts often include realized capital gains and may shrink in a bear year; you may “gain dividends, lose on price”.',
    disclaimerTitle: 'Disclaimer',
    disclaimer1: 'This tool calculates from your inputs and historical data only. It is not investment, borrowing or financial advice.',
    disclaimer2: 'Past returns and dividends do not predict future performance; payouts may shrink or go unfilled.',
    disclaimer3: 'Policy loans usually carry floating rates that may change with official announcements.',
    disclaimer4: 'Borrowing to invest carries principal-loss and fixed-repayment risk (including pension offset). Assess your repayment capacity carefully.',
    sourceTitle: 'Sources',
    applyLink: 'Labor Insurance Relief Loan application info (Bureau of Labor Insurance)',
    nonDistTitle: 'This product pays no dividends',
    nonDistBody:
      'This is a non-distributing accumulating ETF. No dividends offset the monthly payments, so all {n} payments are fully out-of-pocket; dividends in the cash flow and scenarios are zero.',
    noResult: 'Set the terms and run the calculation first.',
    daysUnit: 'days',
    eventsUnit: 'events',
    monthsUnit: 'months',
  },
  ja: {
    pageTitle: '借りて投資は得か？試算',
    pageSubtitle: 'ローンを借りて株を買うのは得なのか。返済表、実際の配当月のキャッシュフロー、過去のバックテストで自分で確かめる。',
    toolNote: '数字とシナリオを示す試算ツールであり、投資・借入の助言ではない。',
    sectionLoan: 'ローン条件',
    schemeLabel: 'ローン制度',
    schemeLabor: '労工保険紓困貸款（2027年）',
    schemeCustom: 'カスタム条件',
    schemeSource: '出典',
    schemeVerified: '確認日',
    amountLabel: '借入金額（元）',
    rateLabel: '年利（%）',
    termLabel: '期間（月）',
    graceLabel: '据置期間（月・利息のみ）',
    feeLabel: '手数料（元）',
    settleLabel: '第N回で早期完済する',
    settleOff: '満期まで保有（早期完済なし）',
    settlePeriod: '完済回数',
    tradingCostLabel: 'シナリオに売買手数料・税金を含める',
    symbolLabel: '投資対象',
    symbolPlaceholder: '銘柄コードまたは名称（例：0050）',
    quickPicks: 'プリセット',
    calcBtn: '試算する',
    calculating: '試算中…',
    loadFail: '市場データを取得できない。しばらくしてから再度試す。',
    invalidSymbol: '有効な台湾株コードを入力する。',
    invalidLoan: 'ローン条件に誤りがある。金額・期間・据置期間を確認する。',
    dcaUnavailable: '対照群のバックテストデータが不足しているため、対照群を表示できない。',
    dcaTruncated: '対照群は直近36回分のみを使用する。ローン期間が36回を超える場合、超過分は対照に含まれない。',
    settleFreeNote: '労工保険紓困貸款は拘束期間がなく、早期返済は違約金なし。',
    sourceMarket: '株価と埋め：Yahoo Finance 調整後終値、除息イベント：台湾証券交易所の公開情報（站内除息データベース）。配当推計：過去5年の除息イベントを実際の配当月で年平均し、将来を保証しない。',
    termsLink: '利用規約',
    resultTitle: '試算結果',
    dataAsOf: '株価基準日',
    currentPrice: '現在株価（調整後）',
    summaryTitle: 'キャッシュフロー概要',
    monthlyPayment: '据置後の月々返済額',
    gracePayment: '据置期間の月々利息',
    worstNoDividend: '配当なし月の自己負担額',
    totalOutOfPocket: '{n}か月累計の自己負担額',
    totalInterest: '利息総額',
    totalPaid: '返済総額',
    cashflowTitle: '月次キャッシュフロー（返済額 − 当月予想配当）',
    cashflowNote: '配当は実際の配当月に計上し、それ以外の月は0。過去5年平均からの推計であり、将来を保証しない。',
    colPeriod: '回数',
    colMonth: '月',
    colPayment: '返済額',
    colDividend: '予想配当',
    colOutOfPocket: '自己負担額',
    scenarioTitle: '3シナリオの3年後損益',
    scenarioNote: '騰落率は3年後の株価変動（配当除く）。損益＝期末時価＋3年配当 − 元本 − 利息総額 − 手数料。',
    scenarioDownNote: '下落シナリオの注意：弱気相場では配当も縮小する可能性があり、実際の損失は試算より大きくなる場合がある。',
    colChange: '株価変動',
    colEndValue: '期末時価',
    colTotalDiv: '3年配当',
    colInterest: '利息総額',
    colFee: '手数料',
    colTradingCost: '取引コスト',
    colNetPnl: '期末損益',
    dcaTitle: '対照：借りずに同額を毎月積立',
    dcaNote: '過去{m}か月のバックテスト。毎月の積立額＝その回の返済額{detail}とし、配当は現金受取、手数料込み。過去のバックテストであり、将来の予測ではない。',
    dcaGraceDetail: '（第1～{g}回は利息分、第{g1}回以降は元利分）',
    dcaNoGraceDetail: '（据置期間なし、全回元利分）',
    dcaInvested: '累計投資額',
    dcaTotal: '期末総額（現金配当含む）',
    dcaNet: '手数料控除後の純額',
    dcaReturn: '配当込み総リターン',
    dcaDrawdown: '期間最大ドローダウン',
    dcaMonths: 'バックテスト月数',
    backtestTitle: '保有バックテスト（調整後株価）',
    backtest3y: '過去3年の配当込み総リターン',
    backtestMdd: '過去3年の最大ドローダウン',
    backtestWorst: '過去5年で最悪の3年ローリング区間',
    fillTitle: '配当埋めリスク指標',
    fillRate: '埋め率',
    fillAvg: '平均埋め日数',
    fillMedian: '中央値埋め日数',
    fillDist: '埋め日数分布（P25／中央値／P75）',
    fillWorstDd: '過去最大の未埋め下落率',
    fillOngoing: '未埋めの進行中イベント',
    fillEvents: 'イベント数',
    nhiTitle: '二代健保補充保険料の注意',
    nhiBody:
      '1回あたりの予想配当が2万元に達する可能性があり、54Cが1回2万元以上の場合、2.11%の補充保険料が課される（54C全額に対して）。実際の54C割合は配当構成によるため、正確な試算は配当健診を参照。',
    riskTitle: 'リスクの注意',
    riskFloating: '変動金利リスク：金利は労工保険基金の預金金利に連動するため、将来の返済額が変わる可能性がある。',
    riskPension:
      '年金相殺リスク：ローン期間中に老齢給付を受け取る場合、未返済分は全額期限到来となり、給付から直接差し引かれる。',
    riskDividend: '配当リスク：高配当ETFの配当には実現キャピタルゲインが含まれることが多く、弱気相場では縮小する可能性がある。「配当を得て、値下がりで失う」場合もある。',
    disclaimerTitle: '免責事項',
    disclaimer1: '本ツールは入力条件と過去データに基づく試算のみを示し、投資・借入・財務に関する助言ではない。',
    disclaimer2: '過去のリターンや配当は将来を保証せず、配当は縮小または未埋めとなる可能性がある。',
    disclaimer3: '政策ローンは多くの場合変動金利であり、主管機関の公告により変更される可能性がある。',
    disclaimer4: '借入投資には元本損失と固定返済のリスク（老齢給付の相殺を含む）がある。返済能力を慎重に評価すること。',
    sourceTitle: '出典',
    applyLink: '労工保険紓困貸款の申請情報（労工保険局）',
    nonDistTitle: 'この銘柄は無配当',
    nonDistBody:
      '無配当の累積型ETFのため、配当で返済を補うことはできず、{n}回分の返済は全額自己負担となる。キャッシュフローとシナリオの配当は0として計算している。',
    noResult: '条件を設定して試算を実行する。',
    daysUnit: '日',
    eventsUnit: '件',
    monthsUnit: 'か月',
  },
} satisfies Record<Locale, Record<string, string>>

interface LoanMarketData {
  symbol: string
  grade: string
  gradeLabel: string
  nonDistributing: boolean
  currentPrice: number
  dataAsOf: string
  stale?: boolean
  dividends: { exDate: string; cashPerShare: number }[]
  dividendProfile: {
    months: { month: number; avgCashPerShare: number; years: number }[]
    annualAvgPerShare: number
    threeYearEstimatePerShare: number
    maxSingleCashPerShare: number
    eventCount: number
    yearsCovered: number
  }
  monthlyBars: { date: string; close: number }[]
  backtest: {
    startDate: string | null
    endDate: string | null
    threeYearReturnPct: number | null
    threeYearStart: string | null
    maxDrawdownPct: number | null
    worstWindow: { start: string; end: string; returnPct: number } | null
    barsUsed: number
  }
  fill: {
    eventCount: number
    filledCount: number
    fillRate: number | null
    avgFillDays: number | null
    medianFillDays: number | null
    score: number | null
    worstDrawdownRate: number | null
    distribution: { p25: number | null; median: number | null; p75: number | null; maxFillDays: number | null; maxDiscountDays: number | null }
    conditionalProbabilities: {
      fillWithin30Days: number | null
      fillWithin60Days: number | null
      fillWithin90Days: number | null
      fillWithin30DaysGivenFilled: number | null
      fillWithin60DaysGivenFilled: number | null
      fillWithin90DaysGivenFilled: number | null
    }
    ongoingCount: number
    latestOngoing: { exDate: string; fillRatio: number; elapsedDays: number; maxDrawdownRate: number } | null
  }
}

interface LoanResult {
  market: LoanMarketData
  shares: number
  monthlyPayment: number
  gracePayment: number
  totalInterest: number
  totalPaid: number
  cashflow: CashflowSummary
  scenarios: ScenarioResult[]
  dca: DcaSimulateResult | null
  dcaError: string | null
  nhiHit: boolean
  maxSingleDividend: number
  /** 實際貸款月數（攤還表列數；提前結清時小於期數）——動態文案用。 */
  loanMonths: number
  /** 試算當時的寬限期（月）——對照組文案用。 */
  graceMonths: number
  /** 對照組是否僅取最近 36 期（期數＞36 時截斷，頁面須揭露）。 */
  dcaTruncated: boolean
}

export default function LoanInvestPage() {
  const { locale } = useI18n()
  const copy = LOAN_COPY[locale]
  const typo = useTableTypography()
  const nf = new Intl.NumberFormat(locale === 'ja' ? 'ja-JP' : locale === 'en' ? 'en-US' : 'zh-TW')
  const fmt = (n: number) => nf.format(Math.round(n))
  // #352：現價顯示小數兩位（舊寫法 Math.round 至整數，如 27.44 顯示為 27，失真約 1.6%）。
  const priceFmt = new Intl.NumberFormat(locale === 'ja' ? 'ja-JP' : locale === 'en' ? 'en-US' : 'zh-TW', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  const fmtPrice = (n: number) => priceFmt.format(n)
  const fmtPct = (n: number | null | undefined) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`)
  const fmtSigned = (n: number) => `${n < 0 ? '−' : ''}${nf.format(Math.abs(Math.round(n)))}`
  /** 文案模板填值（{n}／{m}／{g}／{g1}／{detail}）。 */
  const tpl = (s: string, vars: Record<string, number | string>) =>
    Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), s)

  const [schemeId, setSchemeId] = useState<string>('labor-relief-2026')
  const [principal, setPrincipal] = useState(100000)
  const [annualRatePct, setAnnualRatePct] = useState(2.335)
  const [termMonths, setTermMonths] = useState(36)
  const [graceMonths, setGraceMonths] = useState(6)
  const [fee, setFee] = useState(0)
  const [settleEnabled, setSettleEnabled] = useState(false)
  const [settleAt, setSettleAt] = useState(24)
  const [includeTradingCost, setIncludeTradingCost] = useState(true)
  const [symbol, setSymbol] = useState('0050')
  const [symbolInput, setSymbolInput] = useState('0050')
  const [candidates, setCandidates] = useState<StockCandidate[]>([])
  const [searching, setSearching] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<LoanResult | null>(null)
  // #356：hydration 完成前按鈕不可點——SSR 按鈕在 hydration 前沒有 handler，
  // 冷載入後立即點擊會直接遺失（輸入框仍停在 0050）。
  const [hydrated, setHydrated] = useState(false)
  // #356：請求序號閘門——重疊的 runCalc 只有最後發起者可以提交結果，
  // 首次載入的 0050（冷啟動慢）不得覆蓋使用者後點的標的。
  const calcGateRef = useRef(createRequestGate())

  const applyScheme = (id: string) => {
    setSchemeId(id)
    if (id === 'labor-relief-2026') {
      setPrincipal(Math.min(principal, LABOR_RELIEF_LOAN_2026.maxAmount))
      setAnnualRatePct(LABOR_RELIEF_LOAN_2026.annualRatePct)
      setTermMonths(LABOR_RELIEF_LOAN_2026.termMonths)
      setGraceMonths(LABOR_RELIEF_LOAN_2026.graceMonths)
      setFee(LABOR_RELIEF_LOAN_2026.fee)
    }
  }

  const runCalc = async (targetSymbol: string) => {
    const sym = targetSymbol.trim().toUpperCase()
    // #352：與後端共用 isTaiwanSymbol（4–6 碼）；舊正則 /^[0-9]{4}[A-Z]?$/ 誤擋
    // 00878／00919／00929／009816，連預設按鈕也被擋（僅 0050／0056 可用）。
    if (!isTaiwanSymbol(sym)) {
      setError(copy.invalidSymbol)
      return
    }
    // #356：取本次請求序號；後續所有 setState 前都先驗證仍為最新請求，
    // 過期請求直接丟棄，不碰 state。
    const seq = calcGateRef.current.next()
    const isLatest = () => calcGateRef.current.isLatest(seq)
    setLoading(true)
    setError(null)
    // #352：上游失敗（取數／HTTP）與參數驗證失敗分開報錯——舊寫法空 catch 一律
    // 誤報「無法取得市場資料」，連非法貸款條件也一樣。
    let market: LoanMarketData
    try {
      const res = await fetch(`/api/loan-invest?symbol=${encodeURIComponent(sym)}`)
      if (!res.ok) throw new Error('upstream')
      market = (await res.json()) as LoanMarketData
    } catch {
      if (!isLatest()) return
      setError(copy.loadFail)
      setLoading(false)
      return
    }
    try {
      const schedule = buildAmortizationSchedule({
        principal,
        annualRatePct,
        termMonths,
        graceMonths,
        fee,
        settleAtPeriod: settleEnabled ? settleAt : null,
      })
      const shares = principal / market.currentPrice
      const cashflow = buildCashflow(schedule, market.dividendProfile, shares, market.dataAsOf.slice(0, 7))
      const scenarios = computeScenarios({
        symbol: sym,
        principal,
        totalDividends: cashflow.totalDividends,
        totalInterest: schedule.totalInterest,
        fee,
        includeTradingCost,
      })
      let dca: DcaSimulateResult | null = null
      let dcaError: string | null = null
      try {
        dca = computeDcaComparison({
          symbol: sym,
          monthlyAmounts: schedule.rows.map((r) => r.payment),
          bars: market.monthlyBars,
          dividends: market.dividends,
        })
      } catch {
        dcaError = copy.dcaUnavailable
      }
      const maxSingleDividend = shares * market.dividendProfile.maxSingleCashPerShare
      if (!isLatest()) return
      setResult({
        market,
        shares,
        monthlyPayment: schedule.monthlyPayment,
        gracePayment: schedule.gracePayment,
        totalInterest: schedule.totalInterest,
        totalPaid: schedule.totalPaid,
        cashflow,
        scenarios,
        dca,
        dcaError,
        nhiHit: checkNhiSupplementPremium(maxSingleDividend).hit,
        maxSingleDividend,
        loanMonths: schedule.rows.length,
        graceMonths,
        dcaTruncated: schedule.rows.length > 36,
      })
    } catch {
      if (!isLatest()) return
      setError(copy.invalidLoan)
    } finally {
      if (isLatest()) setLoading(false)
    }
  }

  const handleSelectSymbol = (sym: string) => {
    const s = sym.trim().toUpperCase()
    setSymbol(s)
    setSymbolInput(s)
    setCandidates([])
    void runCalc(s)
  }

  const handleSearchInput = async (val: string) => {
    setSymbolInput(val)
    if (!val.trim()) {
      setCandidates([])
      return
    }
    setSearching(true)
    try {
      const list = await searchStocks(val.trim(), 'tw')
      setCandidates(list)
    } catch {
      setCandidates([])
    } finally {
      setSearching(false)
    }
  }

  // 首次載入以預設條件試算一次；同時標記 hydration 完成，按鈕才可點。
  useEffect(() => {
    setHydrated(true)
    void runCalc('0050')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const numInput =
    'w-full h-10 bg-[var(--bg-card)] border border-white/10 rounded-xl px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]'
  const labelCls = 'block text-xs font-medium text-[var(--text-secondary)] mb-1.5'
  const cardCls = 'rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5'

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <WorkspaceBackLink className="mb-4" />
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
            <Landmark className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">{copy.pageTitle}</h1>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5">{copy.pageSubtitle}</p>
            <p className="text-xs text-[var(--text-secondary)] mt-1 flex items-center gap-1">
              <Info className="w-3.5 h-3.5 shrink-0" />
              {copy.toolNote}
            </p>
          </div>
        </div>
      </div>

      {/* 輸入區 */}
      <div className={`${cardCls} mb-6`}>
        <h2 className="text-base font-semibold mb-4">{copy.sectionLoan}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className={labelCls}>{copy.schemeLabel}</label>
            <select
              value={schemeId}
              onChange={(e) => applyScheme(e.target.value)}
              className={numInput}
            >
              <option value="labor-relief-2026">{copy.schemeLabor}</option>
              <option value="custom">{copy.schemeCustom}</option>
            </select>
            {schemeId === 'labor-relief-2026' && (
              <p className="text-xs text-[var(--text-secondary)] mt-1.5">
                {copy.schemeSource}：{LABOR_RELIEF_LOAN_2026.sourceName} · {copy.schemeVerified}{' '}
                {LABOR_RELIEF_LOAN_2026.verifiedDate}
              </p>
            )}
          </div>
          <div>
            <label className={labelCls}>{copy.amountLabel}</label>
            <input
              type="number"
              min={1000}
              max={schemeId === 'labor-relief-2026' ? LABOR_RELIEF_LOAN_2026.maxAmount : 10000000}
              step={1000}
              value={principal}
              onChange={(e) => setPrincipal(Number(e.target.value))}
              className={numInput}
            />
          </div>
          <div>
            <label className={labelCls}>{copy.rateLabel}</label>
            <input
              type="number"
              min={0}
              max={30}
              step={0.001}
              value={annualRatePct}
              onChange={(e) => setAnnualRatePct(Number(e.target.value))}
              className={numInput}
            />
          </div>
          <div>
            <label className={labelCls}>{copy.termLabel}</label>
            <input
              type="number"
              min={1}
              max={360}
              step={1}
              value={termMonths}
              onChange={(e) => setTermMonths(Number(e.target.value))}
              className={numInput}
            />
          </div>
          <div>
            <label className={labelCls}>{copy.graceLabel}</label>
            <input
              type="number"
              min={0}
              max={termMonths}
              step={1}
              value={graceMonths}
              onChange={(e) => setGraceMonths(Number(e.target.value))}
              className={numInput}
            />
          </div>
          <div>
            <label className={labelCls}>{copy.feeLabel}</label>
            <input
              type="number"
              min={0}
              step={100}
              value={fee}
              onChange={(e) => setFee(Number(e.target.value))}
              className={numInput}
            />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={settleEnabled}
              onChange={(e) => setSettleEnabled(e.target.checked)}
              className="w-4 h-4"
            />
            {copy.settleLabel}
          </label>
          {settleEnabled && (
            <label className="flex items-center gap-2 text-sm">
              {copy.settlePeriod}
              <input
                type="number"
                min={1}
                max={termMonths}
                step={1}
                value={settleAt}
                onChange={(e) => setSettleAt(Number(e.target.value))}
                className="w-20 h-9 bg-[var(--bg-card)] border border-white/10 rounded-lg px-2 text-sm focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
          )}
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={includeTradingCost}
              onChange={(e) => setIncludeTradingCost(e.target.checked)}
              className="w-4 h-4"
            />
            {copy.tradingCostLabel}
          </label>
        </div>
        {schemeId === 'labor-relief-2026' && (
          <p className="text-xs text-[var(--text-secondary)] mt-2">{copy.settleFreeNote}</p>
        )}

        <div className="mt-5">
          <label className={labelCls}>{copy.symbolLabel}</label>
          <div className="flex flex-col sm:flex-row gap-2.5 max-w-xl">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={symbolInput}
                onChange={(e) => void handleSearchInput(e.target.value)}
                placeholder={copy.symbolPlaceholder}
                aria-label={copy.symbolPlaceholder}
                className="w-full h-10 bg-[var(--bg-card)] border border-white/10 rounded-xl pl-10 pr-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:outline-none focus:border-[var(--accent)]"
              />
              {(candidates.length > 0 || searching) && (
                <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl bg-[var(--bg-card)] border border-white/10 shadow-2xl overflow-hidden">
                  <StockCandidateList candidates={candidates} loading={searching} onPick={(c) => handleSelectSymbol(c.symbol)} layout="stack" />
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => void runCalc(symbolInput)}
              disabled={!hydrated || loading || !symbolInput.trim()}
              className="h-10 px-5 rounded-xl bg-[var(--accent)] text-white text-sm font-medium hover:opacity-90 disabled:opacity-50 transition shrink-0 whitespace-nowrap flex items-center gap-2"
            >
              <Calculator className="w-4 h-4" />
              {loading ? copy.calculating : copy.calcBtn}
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-[var(--text-secondary)] mr-1">{copy.quickPicks}：</span>
            {PRESET_SYMBOLS.map((item) => (
              <button
                key={item.symbol}
                type="button"
                onClick={() => handleSelectSymbol(item.symbol)}
                disabled={!hydrated}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition border ${
                  symbol === item.symbol
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-white/5 text-[var(--text-secondary)] border-white/10 hover:bg-white/10'
                }`}
              >
                {item.symbol} {item.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 text-red-300 text-sm px-4 py-3 mb-6 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {loading && !result && !error && <TableSkeleton message={copy.calculating} />}
      {!loading && !result && !error && (
        <p className="text-sm text-[var(--text-secondary)]">{copy.noResult}</p>
      )}

      {result && (
        <div className="space-y-6">
          {result.market.nonDistributing && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-sm px-4 py-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">{copy.nonDistTitle}</p>
                <p className="mt-0.5 opacity-90">{tpl(copy.nonDistBody, { n: result.loanMonths })}</p>
              </div>
            </div>
          )}

          {/* 摘要 */}
          <section className={cardCls}>
            <h2 className="text-base font-semibold mb-1">{copy.resultTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mb-4">
              {result.market.symbol} · {copy.currentPrice} {fmtPrice(result.market.currentPrice)} · {copy.dataAsOf}{' '}
              {result.market.dataAsOf}
            </p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-[var(--text-secondary)]">{copy.monthlyPayment}</p>
                <p className="text-lg font-bold mt-0.5">{fmt(result.monthlyPayment)}</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {copy.gracePayment} {fmt(result.gracePayment)}
                </p>
              </div>
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-[var(--text-secondary)]">{copy.worstNoDividend}</p>
                <p className="text-lg font-bold mt-0.5">{fmt(result.cashflow.worstNoDividendMonthOutOfPocket)}</p>
              </div>
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-[var(--text-secondary)]">{tpl(copy.totalOutOfPocket, { n: result.loanMonths })}</p>
                <p className="text-lg font-bold mt-0.5">{fmt(result.cashflow.totalOutOfPocket)}</p>
              </div>
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-[var(--text-secondary)]">{copy.totalInterest}</p>
                <p className="text-lg font-bold mt-0.5">{fmt(result.totalInterest)}</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {copy.totalPaid} {fmt(result.totalPaid)}
                </p>
              </div>
            </div>
          </section>

          {/* 三情境 */}
          <section className={cardCls}>
            <h2 className="text-base font-semibold">{copy.scenarioTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 mb-3">{copy.scenarioNote}</p>
            <div className="overflow-x-auto">
              <table className={tableClass(typo, 'w-full min-w-[640px] tabular-nums')}>
                <thead>
                  <tr className={headTrClass(typo, 'text-left text-[var(--text-secondary)] border-b border-white/10')}>
                    <th className="py-2 pr-2">{copy.colChange}</th>
                    <th className="py-2 pr-2 text-right">{copy.colEndValue}</th>
                    <th className="py-2 pr-2 text-right">{copy.colTotalDiv}</th>
                    <th className="py-2 pr-2 text-right">{copy.colInterest}</th>
                    <th className="py-2 pr-2 text-right">{copy.colFee}</th>
                    <th className="py-2 pr-2 text-right">{copy.colTradingCost}</th>
                    <th className="py-2 text-right">{copy.colNetPnl}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.scenarios.map((s) => (
                    <tr key={s.changePct} className="border-b border-white/5">
                      <td className="py-2 pr-2 font-medium">{fmtSigned(s.changePct)}%</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.endMarketValue)}</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.totalDividends)}</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.totalInterest)}</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.fee)}</td>
                      <td className="py-2 pr-2 text-right">{fmt(s.tradingCost)}</td>
                      <td className={`py-2 text-right font-bold ${s.netPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {fmtSigned(s.netPnl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-amber-300/90 mt-3 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              {copy.scenarioDownNote}
            </p>
          </section>

          {/* 對照組 */}
          <section className={cardCls}>
            <h2 className="text-base font-semibold">{copy.dcaTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 mb-3">
              {tpl(copy.dcaNote, {
                m: result.dca?.nMonths ?? Math.min(result.loanMonths, 36),
                detail:
                  result.graceMonths > 0
                    ? tpl(copy.dcaGraceDetail, { g: result.graceMonths, g1: result.graceMonths + 1 })
                    : copy.dcaNoGraceDetail,
              })}
            </p>
            {result.dcaTruncated && (
              <p className="text-xs text-amber-300/90 mt-1 mb-3">{copy.dcaTruncated}</p>
            )}
            {result.dca ? (
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-sm">
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaInvested}</p>
                  <p className="text-base font-bold mt-0.5">{fmt(result.dca.invested)}</p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaTotal}</p>
                  <p className="text-base font-bold mt-0.5">{fmt(result.dca.totalValue)}</p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaNet}</p>
                  <p className="text-base font-bold mt-0.5">{fmt(result.dca.netTotal)}</p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaReturn}</p>
                  <p className={`text-base font-bold mt-0.5 ${result.dca.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {fmtPct(result.dca.totalReturnPct)}
                  </p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <p className="text-xs text-[var(--text-secondary)]">{copy.dcaDrawdown}</p>
                  <p className="text-base font-bold mt-0.5">{fmtPct(result.dca.maxDrawdownPct)}</p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {result.dca.nMonths} {copy.monthsUnit}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">{result.dcaError ?? copy.loadFail}</p>
            )}
          </section>

          {/* 回測＋填息 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className={cardCls}>
              <h2 className="text-base font-semibold mb-3">{copy.backtestTitle}</h2>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.backtest3y}</dt>
                  <dd className="font-bold">{fmtPct(result.market.backtest.threeYearReturnPct)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.backtestMdd}</dt>
                  <dd className="font-bold">{fmtPct(result.market.backtest.maxDrawdownPct)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.backtestWorst}</dt>
                  <dd className="font-bold text-right">
                    {result.market.backtest.worstWindow
                      ? `${result.market.backtest.worstWindow.start} ~ ${result.market.backtest.worstWindow.end}：${fmtPct(result.market.backtest.worstWindow.returnPct)}`
                      : '—'}
                  </dd>
                </div>
              </dl>
            </section>
            <section className={cardCls}>
              <h2 className="text-base font-semibold mb-3">{copy.fillTitle}</h2>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillRate}</dt>
                  <dd className="font-bold">
                    {result.market.fill.fillRate != null ? `${(result.market.fill.fillRate * 100).toFixed(1)}%` : '—'}（
                    {result.market.fill.filledCount}/{result.market.fill.eventCount}）
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillAvg}</dt>
                  <dd className="font-bold">
                    {result.market.fill.avgFillDays != null ? `${result.market.fill.avgFillDays.toFixed(1)} ${copy.daysUnit}` : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillDist}</dt>
                  <dd className="font-bold">
                    {result.market.fill.distribution.p25 ?? '—'}／{result.market.fill.distribution.median ?? '—'}／
                    {result.market.fill.distribution.p75 ?? '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillWorstDd}</dt>
                  <dd className="font-bold">{fmtPct(result.market.fill.worstDrawdownRate)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">{copy.fillOngoing}</dt>
                  <dd className="font-bold">
                    {result.market.fill.ongoingCount} {copy.eventsUnit}
                  </dd>
                </div>
              </dl>
            </section>
          </div>

          {/* 每月現金流 */}
          <section className={cardCls}>
            <h2 className="text-base font-semibold">{copy.cashflowTitle}</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 mb-3">{copy.cashflowNote}</p>
            <div className="overflow-auto max-h-96">
              <table className={tableClass(typo, 'w-full min-w-[560px] tabular-nums')}>
                <thead className="sticky top-0 bg-[var(--bg-card)]">
                  <tr className={headTrClass(typo, 'text-left text-[var(--text-secondary)] border-b border-white/10')}>
                    <th className="py-2 pr-2">{copy.colPeriod}</th>
                    <th className="py-2 pr-2">{copy.colMonth}</th>
                    <th className="py-2 pr-2 text-right">{copy.colPayment}</th>
                    <th className="py-2 pr-2 text-right">{copy.colDividend}</th>
                    <th className="py-2 text-right">{copy.colOutOfPocket}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.cashflow.rows.map((r) => (
                    <tr key={r.period} className="border-b border-white/5">
                      <td className="py-1.5 pr-2">{r.period}</td>
                      <td className="py-1.5 pr-2">{r.yearMonth}</td>
                      <td className="py-1.5 pr-2 text-right">{fmt(r.payment)}</td>
                      <td className="py-1.5 pr-2 text-right">{r.dividend > 0 ? fmt(r.dividend) : '—'}</td>
                      <td className={`py-1.5 text-right font-medium ${r.outOfPocket < 0 ? 'text-emerald-400' : ''}`}>
                        {fmtSigned(r.outOfPocket)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* NHI 提醒 */}
          {result.nhiHit && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-sm px-4 py-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">{copy.nhiTitle}</p>
                <p className="mt-0.5 opacity-90">{copy.nhiBody}</p>
              </div>
            </div>
          )}

          {/* 風險＋免責＋來源 */}
          <section className={cardCls}>
            <h2 className="text-base font-semibold mb-3 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              {copy.riskTitle}
            </h2>
            <ul className="space-y-2 text-sm text-[var(--text-secondary)] list-disc pl-5">
              <li>{copy.riskFloating}</li>
              <li>{copy.riskPension}</li>
              <li>{copy.riskDividend}</li>
            </ul>
            <h3 className="text-sm font-semibold mt-5 mb-2">{copy.disclaimerTitle}</h3>
            <ol className="space-y-1.5 text-sm text-[var(--text-secondary)] list-decimal pl-5">
              <li>{copy.disclaimer1}</li>
              <li>{copy.disclaimer2}</li>
              <li>{copy.disclaimer3}</li>
              <li>{copy.disclaimer4}</li>
            </ol>
            <h3 className="text-sm font-semibold mt-5 mb-2">{copy.sourceTitle}</h3>
            <p className="text-sm text-[var(--text-secondary)]">
              <a
                href={LABOR_RELIEF_LOAN_2026.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--accent)] hover:underline"
              >
                {copy.applyLink}
              </a>{' '}
              · {LABOR_RELIEF_LOAN_2026.sourceName} · {copy.schemeVerified} {LABOR_RELIEF_LOAN_2026.verifiedDate}
            </p>
            <p className="text-sm text-[var(--text-secondary)] mt-2">{copy.sourceMarket}</p>
            <p className="text-sm mt-2">
              <a href="/terms" className="text-[var(--accent)] hover:underline">
                {copy.termsLink}
              </a>
            </p>
          </section>
        </div>
      )}
    </div>
  )
}
