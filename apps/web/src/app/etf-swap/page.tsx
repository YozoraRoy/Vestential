'use client'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { useI18n } from '@/i18n/LanguageProvider'
import { isNonDistributingEtf } from '@/lib/non-distributing-etfs'
import { NextSteps } from '@/components/next-steps'
import {
  annualAfterTaxCashflow, annualNetAdvantage, breakevenYears, ETF_PRESETS, periodResult, scenarioTable, swapCosts,
  type SwapInput,
} from '@/lib/swap-calculator'

const money = (v: number) => `NT$ ${Math.round(v).toLocaleString('en-US')}`
const signed = (v: number) => `${v >= 0 ? '+' : '−'}NT$ ${Math.abs(Math.round(v)).toLocaleString('en-US')}`

const T = {
  'zh-TW': {
    back: 'ETF 換股追蹤', title: 'ETF 換股試算器：任意 2 檔比一比',
    intro: '把一檔 ETF 換成另一檔，到底划不划算？這個工具把換股成本、稅後配息現金流、和「不換的話原本能賺多少」放在同一張表上算。要現金流才有換的理由；要總報酬最大化，原則上不換。以下全為假設情境試算，不構成投資建議。',
    howTitle: '怎麼用、怎麼看',
    how: [
      '選來源與目標 ETF（或自訂代號），填持有市值與想換的比例。',
      '殖利率、價格成長、預期報酬都是可編輯的假設值，不是即時數據；預設值刻意設為中性（各檔合計約 7%），請依自己的看法調整。',
      '看三個結果：換股成本（一次付清）、年稅後現金流（每年領多少）、損益兩平（幾年把成本與機會成本賺回來）。',
      '選持有時間，看該期間的稅後淨差：正數代表假設下換了比較好，負數代表不換比較好。',
    ],
    source: '來源 ETF（現在持有）', target: '目標 ETF（想換成）', custom: '自訂代號…', customCode: '自訂代號',
    amount: '持有市值（元）', ratio: '換股比例 %',
    targetYield: '目標殖利率假設 %', targetGrowth: '目標年價格成長假設 %', sourceReturn: '來源年預期報酬假設 %（稅後）',
    assumptionNote: '假設值可修改，非即時/官方數據。配息自淨值扣除，高殖利率與價格成長通常存在取捨。來源預期報酬請輸入預期年化稅後總報酬；工具僅針對目標端拆解配息稅與補充保費。',
    sameWarning: '來源與目標為同一檔 ETF，換股只會產生交易成本。',
    nonDist: '目標為不配息（累積型）ETF：收益留在淨值裡，沒有除息/填息事件，不以填息力評論，現金流為 0。',
    years: '持有時間', yearUnit: '年',
    cost: '換股成本（證交稅 0.1%＋買賣手續費 6 折）', cash: '年稅後現金流（扣配息稅與補充保費）',
    breakeven: '損益兩平（含機會成本）', notWorth: '假設下不划算',
    periodNet: (y: number) => `${y} 年稅後淨差（vs 不換）`, periodCash: (y: number) => `${y} 年累積現金流`,
    linearNote: '各期間淨差與累積現金流均採單利線性估算，未計入配息再投入複利效果；持有期越長，與實際複利結果差距越大。',
    scenarioTitle: '情境表：指數位階 × 換股比例',
    scenarioNote: '殖利率以指數位階反比縮放（指數越高、殖利率被壓縮），為假設情境非預測。分批換仍優先，提高比例先看殖利率門檻。除息前買入的成本是稅務/現金流成本，建議除息後買入；填息以未還原價判定。',
    colIndex: '指數', colRatio: '比例', colNet: (y: number) => `${y}年淨差`, colCash: (y: number) => `${y}年現金流`, colBe: '兩平',
    chartTitle: '大盤位階折線圖：指數越高，換股越不利？', chartNote: '橫軸為大盤指數位階、縱軸為年淨優勢（稅後現金流＋價格成長−放棄的來源報酬）。殖利率以指數反比縮放為假設：指數越高、目標殖利率被壓縮，年淨優勢下降；線在 0 以上代表假設下換股有利，以下代表不換較好。三條線為換股比例 25%／50%／100%。', exampleTitle: '最佳範例：009816 換 0056，換一半',
    exampleIntro: '用一組具體數字走一遍。範例假設：持有 009816 市值 NT$ 1,000,000，換 50%（NT$ 500,000）到 0056；樂觀高息情境殖利率 9%、價格成長 2%、來源預期報酬 7%。',
    exampleSteps: [
      '換股成本：證交稅 0.1% = NT$ 500，手續費（買賣各 0.1425%×6 折）= NT$ 855，合計 NT$ 1,355，一次付清。',
      '年配息：500,000 × 9% = NT$ 45,000。配息稅：54C 占比 60% × 有效稅率 5% = NT$ 1,350。單次配息 54C 約 NT$ 6,750，未達 2 萬元，不扣 2.11% 補充保費。年稅後現金流 = NT$ 43,650。',
      '機會成本：換過去的 50 萬若不換，預期年報酬 7% = NT$ 35,000；換了之後價格成長 2% = NT$ 10,000。年淨優勢 = 43,650 + 10,000 − 35,000 = NT$ 18,650。',
      '結論怎麼讀：成本 1,355 ÷ 年淨優勢 18,650，損益兩平約 0.1 年；5 年淨差 +NT$ 91,895、累積現金流 NT$ 218,250。在這組樂觀假設下，換一半划算，而且現金流立刻進帳。',
      '但假設一變結論就翻：殖利率降到保守情境 5% 時，年淨優勢變成 −NT$ 750，怎麼換都不划算。所以先決定你相信的殖利率，再看比例；不需要現金流時，讓收益留在淨值裡通常摩擦更少。',
    ],
    taxNote: '稅費口徑（台灣稅制）：證交稅 0.1%、手續費 6 折假設、配息 54C 占比 60%、配息有效稅率 5%、二代健保補充保費 2.11%（單次配息 54C 達 2 萬元才扣，依標的配息頻率估算：0050/006208 每年 2 次、高股息類每年 4 次、不配息 0 次）。實際稅負依個人所得與配息組成而定。',
  },
  en: {
    back: 'ETF rebalance tracker', title: 'ETF Swap Calculator: any two ETFs',
    intro: 'Is swapping one ETF for another worth it? This tool puts swap costs, after-tax dividend cash flow, and the return you give up on one table. Swap for cash flow; for maximum total return, generally do not swap. All figures are hypothetical assumptions, not investment advice.',
    howTitle: 'How to use and read it',
    how: [
      'Pick the source and target ETF (or enter a custom ticker), then your holding value and swap ratio.',
      'Yield, price growth and expected return are editable assumptions, not live data. Defaults are deliberately neutral (about 7% total for each); adjust them to your own view.',
      'Read three results: swap cost (one-off), annual after-tax cash flow, and breakeven years including opportunity cost.',
      'Choose a holding period to see the after-tax net difference: positive means swapping wins under your assumptions, negative means staying wins.',
    ],
    source: 'Source ETF (currently held)', target: 'Target ETF (swap into)', custom: 'Custom ticker…', customCode: 'Custom ticker',
    amount: 'Holding value (NT$)', ratio: 'Swap ratio %',
    targetYield: 'Target yield %', targetGrowth: 'Target growth %/yr', sourceReturn: 'Source return %/yr (after tax)',
    assumptionNote: 'Assumptions are editable and are not live or official data. Dividends are paid out of NAV, so high yield and price growth usually trade off. Enter the source return as expected after-tax total return; the tool breaks down dividend tax and NHI premium only on the target side.',
    sameWarning: 'Source and target are the same ETF; swapping only creates transaction costs.',
    nonDist: 'The target is a non-distributing (accumulating) ETF: income stays in NAV, there are no ex-dividend/fill events, fill strength does not apply, and cash flow is zero.',
    years: 'Holding period', yearUnit: 'yr',
    cost: 'Swap cost (0.1% securities tax + discounted fees)', cash: 'Annual after-tax cash flow',
    breakeven: 'Breakeven (incl. opportunity cost)', notWorth: 'Not worthwhile under assumptions',
    periodNet: (y: number) => `${y}-yr after-tax net diff. (vs staying)`, periodCash: (y: number) => `${y}-yr cumulative cash flow`,
    linearNote: 'Period figures use simple linear estimates without dividend-reinvestment compounding; the longer the period, the larger the gap from compounded results.',
    scenarioTitle: 'Scenarios: index level × swap ratio',
    scenarioNote: 'Yield is scaled inversely with index level (higher index, compressed yield) as a hypothetical scenario, not a forecast. Prefer swapping in tranches; raise the ratio only past a yield threshold. Buying before ex-dividend carries tax/cash-flow cost; buying after is usually cleaner. Fill is judged on unadjusted prices.',
    colIndex: 'Index', colRatio: 'Ratio', colNet: (y: number) => `${y}yr net`, colCash: (y: number) => `${y}yr cash`, colBe: 'Breakeven',
    chartTitle: 'Index-level chart: does a higher market make swapping worse?', chartNote: 'X-axis: index level. Y-axis: annual net advantage (after-tax cash flow + price growth − source return given up). Yield is scaled inversely with the index as an assumption: the higher the index, the more target yield is compressed and the lower the advantage. Above zero, swapping wins under the assumptions; below zero, staying wins. Lines show 25% / 50% / 100% swap ratios.', exampleTitle: 'Worked example: swap half of 009816 into 0056',
    exampleIntro: 'Assumptions: NT$ 1,000,000 in 009816, swap 50% (NT$ 500,000) into 0056; optimistic high-yield scenario of 9% yield, 2% price growth, 7% source expected return.',
    exampleSteps: [
      'Swap cost: 0.1% securities tax = NT$ 500; fees (0.1425% × 60% discount, both sides) = NT$ 855; total NT$ 1,355 one-off.',
      'Annual dividend: 500,000 × 9% = NT$ 45,000. Dividend tax at 60% 54C share × 5% effective rate = NT$ 1,350. Per-payout 54C is about NT$ 6,750, below the NT$ 20,000 threshold, so no 2.11% NHI premium. Annual after-tax cash flow = NT$ 43,650.',
      'Opportunity cost: staying would earn 7% on NT$ 500,000 = NT$ 35,000; after swapping, price growth adds 2% = NT$ 10,000. Annual net advantage = 43,650 + 10,000 − 35,000 = NT$ 18,650.',
      'Reading the result: breakeven is about 0.1 years; 5-year net difference +NT$ 91,895 with NT$ 218,250 cumulative cash flow. Under these optimistic assumptions, swapping half pays off and cash flow starts immediately.',
      'Change the assumption and the answer flips: at a conservative 5% yield, annual net advantage becomes −NT$ 750 and swapping never pays. Decide which yield you believe first, then the ratio; if you do not need cash flow, keeping income inside NAV usually has less friction.',
    ],
    taxNote: 'Taiwan tax basis: 0.1% securities transaction tax, fees at 60% discount, 54C share 60%, 5% effective dividend tax, 2.11% NHI supplementary premium only when a single payout’s 54C reaches NT$ 20,000, estimated by payout frequency (0050/006208 twice a year, high-dividend ETFs quarterly, accumulating ETFs never). Actual tax depends on personal income and dividend composition.',
  },
  ja: {
    back: 'ETF入替トラッカー', title: 'ETF乗換試算：任意の2銘柄を比較',
    intro: 'あるETFを別のETFに乗り換える価値はあるか。乗換コスト、税引後配当キャッシュフロー、そして手放すリターンを同じ表で計算します。キャッシュフローが必要なら乗換、トータルリターン最大化なら原則乗り換えない。すべて仮定に基づく試算で、投資助言ではありません。',
    howTitle: '使い方と結果の読み方',
    how: [
      '保有中のETFと乗換先ETF（カスタムコードも可）を選び、保有額と乗換比率を入力します。',
      '利回り・価格成長・期待リターンは編集可能な仮定値で、リアルタイムデータではありません。初期値は中立（各銘柄合計約7%）に設定しています。',
      '結果は3つ：乗換コスト（一回限り）、年間税引後キャッシュフロー、機会コスト込みの損益分岐年数。',
      '保有期間を選ぶと、その期間の税引後純差が表示されます。プラスなら仮定上乗換が有利、マイナスなら保有継続が有利です。',
    ],
    source: '保有ETF（乗換元）', target: '乗換先ETF', custom: 'カスタムコード…', customCode: 'カスタムコード',
    amount: '保有額（NT$）', ratio: '乗換比率 %',
    targetYield: '乗換先利回り仮定 %', targetGrowth: '乗換先価格成長仮定 %/年', sourceReturn: '保有ETF期待リターン仮定 %/年（税引後）',
    assumptionNote: '仮定値は編集可能で、公式・リアルタイムデータではありません。分配金は基準価額から支払われるため、高利回りと価格成長は通常トレードオフです。保有ETFのリターンは税引後トータルリターンで入力してください。配当税と補充保険料の内訳は乗換先のみ計算します。',
    sameWarning: '乗換元と乗換先が同じETFです。乗り換えても取引コストが発生するだけです。',
    nonDist: '乗換先は無分配（累積型）ETFです。収益は基準価額内に留まり、権利落ち・填息イベントはなく、キャッシュフローは0です。',
    years: '保有期間', yearUnit: '年',
    cost: '乗換コスト（証券取引税0.1%＋手数料割引）', cash: '年間税引後キャッシュフロー',
    breakeven: '損益分岐（機会コスト込み）', notWorth: '仮定上は不利',
    periodNet: (y: number) => `${y}年税引後純差（継続比）`, periodCash: (y: number) => `${y}年累積キャッシュフロー`,
    linearNote: '期間の数値は単利の線形推定で、分配金再投資の複利効果は含みません。期間が長いほど複利結果との差は大きくなります。',
    scenarioTitle: 'シナリオ：指数水準 × 乗換比率',
    scenarioNote: '利回りは指数水準に反比例して調整（指数が高いほど利回り圧縮）する仮定シナリオで、予測ではありません。分割乗換を優先し、比率を上げるのは利回り基準を超えたとき。権利落ち前の買付は税務・キャッシュフローコストを伴うため、権利落ち後が通常きれいです。填息は未調整価格で判定します。',
    colIndex: '指数', colRatio: '比率', colNet: (y: number) => `${y}年純差`, colCash: (y: number) => `${y}年現金`, colBe: '分岐',
    chartTitle: '指数水準チャート：指数が高いほど乗換は不利？', chartNote: '横軸は指数水準、縦軸は年間純優位（税引後キャッシュフロー＋価格成長−手放すリターン）。利回りは指数に反比例する仮定で、指数が高いほど利回りが圧縮され純優位は低下します。0より上なら仮定上乗換が有利、下なら継続が有利。3本の線は乗換比率25%／50%／100%です。', exampleTitle: '計算例：009816の半分を0056へ',
    exampleIntro: '仮定：009816保有額 NT$ 1,000,000、50%（NT$ 500,000）を0056へ乗換。楽観的な高利回りシナリオ（利回り9%、価格成長2%、保有ETF期待リターン7%）。',
    exampleSteps: [
      '乗換コスト：証券取引税0.1% = NT$ 500、手数料（0.1425%×6割、売買両方）= NT$ 855、合計 NT$ 1,355。',
      '年間分配金：500,000 × 9% = NT$ 45,000。配当税は54C割合60%×実効税率5% = NT$ 1,350。1回あたり54Cは約 NT$ 6,750 で2万未満のため、2.11%補充保険料はかかりません。年間税引後キャッシュフロー = NT$ 43,650。',
      '機会コスト：継続すれば NT$ 500,000 × 7% = NT$ 35,000。乗換後は価格成長2% = NT$ 10,000。年間純優位 = 43,650 + 10,000 − 35,000 = NT$ 18,650。',
      '結果の読み方：損益分岐は約0.1年、5年純差 +NT$ 91,895、累積キャッシュフロー NT$ 218,250。この楽観仮定では半分の乗換が有利で、現金もすぐ入ります。',
      '仮定が変われば結論も逆転します。利回り5%の保守シナリオでは年間純優位が −NT$ 750 となり、乗換は不利です。まず信じる利回りを決め、それから比率を決めてください。現金が不要なら、収益を基準価額内に留める方が摩擦は少なくなります。',
    ],
    taxNote: '台湾税制の前提：証券取引税0.1%、手数料6割、54C割合60%、配当実効税率5%、二代健保補充保険料2.11%（1回の分配で54Cが2万NT$以上の場合のみ、分配頻度で推定：0050/006208は年2回、高配当は年4回、無分配はなし）。実際の税額は個人所得と分配構成によります。',
  },
} as const

export default function EtfSwapPage() {
  const { locale } = useI18n()
  const t = T[locale]
  const [sourceCode, setSourceCode] = useState('009816')
  const [targetCode, setTargetCode] = useState('0056')
  const [customSource, setCustomSource] = useState('')
  const [customTarget, setCustomTarget] = useState('')
  const [amount, setAmount] = useState('1000000')
  const [ratio, setRatio] = useState('50')
  const [yieldPct, setYieldPct] = useState('6.5')
  const [growth, setGrowth] = useState('0.5')
  const [expected, setExpected] = useState('7')
  const [payouts, setPayouts] = useState(4)
  const [years, setYears] = useState(5)

  const effSource = sourceCode === 'custom' ? customSource.trim().toUpperCase() : sourceCode
  const effTarget = targetCode === 'custom' ? customTarget.trim().toUpperCase() : targetCode
  const sameCode = effSource !== '' && effSource === effTarget
  const targetNonDist = effTarget !== '' && isNonDistributingEtf(effTarget)

  const pickSource = (code: string) => {
    setSourceCode(code)
    const p = ETF_PRESETS.find((x) => x.code === code)
    if (p) setExpected(String(p.expectedReturnPct))
  }
  const pickTarget = (code: string) => {
    setTargetCode(code)
    const p = ETF_PRESETS.find((x) => x.code === code)
    if (p) { setYieldPct(String(p.yieldPct)); setGrowth(String(p.priceGrowthPct)); setPayouts(p.payoutsPerYear) }
    else setPayouts(4)
  }

  const input: SwapInput = useMemo(() => ({
    amount: Math.max(0, Number(amount) || 0),
    swapRatio: Math.min(1, Math.max(0, (Number(ratio) || 0) / 100)),
    feeDiscount: 0.6,
    targetYield: targetNonDist ? 0 : (Number(yieldPct) || 0) / 100,
    targetPriceGrowth: (Number(growth) || 0) / 100,
    sourceExpectedReturn: (Number(expected) || 0) / 100,
    dividendTaxRate: 0.05, ratio54c: 0.6,
    payoutsPerYear: targetNonDist ? 0 : payouts,
  }), [amount, ratio, yieldPct, growth, expected, payouts, targetNonDist])

  const costs = swapCosts(input)
  const be = breakevenYears(input)
  const period = periodResult(input, years)
  const rows = scenarioTable(input)

  const selectCls = 'mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2'
  const etfSelect = (label: string, value: string, onPick: (c: string) => void, custom: string, setCustom: (s: string) => void) => (
    <label className="block text-sm"><span className="block min-h-10 leading-5">{label}</span>
      <select value={value} onChange={(e) => onPick(e.target.value)} className={selectCls}>
        {ETF_PRESETS.map((p) => <option key={p.code} value={p.code}>{p.code} {p.name[locale]}</option>)}
        <option value="custom">{t.custom}</option>
      </select>
      {value === 'custom' && (
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={t.customCode}
          className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2" />
      )}
    </label>)
  const field = (label: string, v: string, set: (s: string) => void) => (
    <label className="block text-sm"><span className="block min-h-10 leading-5">{label}</span>
      <input value={v} onChange={(e) => set(e.target.value)} inputMode="decimal"
        className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2" />
    </label>)
  const card = (label: string, value: string, tone?: string) => (
    <div className="rounded-xl border border-[var(--border)] p-4">
      <div className="text-sm text-[var(--text-secondary)]">{label}</div>
      <div className={`mt-1 text-xl font-bold ${tone ?? ''}`}>{value}</div>
    </div>)

  return (
    <main className="max-w-5xl mx-auto w-full px-4 py-8 md:py-10">
      <Link href="/etf-rebalance" className="inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)]"><ArrowLeft size={16} />{t.back}</Link>
      <h1 className="mt-4 text-2xl font-bold">{t.title}</h1>
      <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">{t.intro}</p>

      <section className="mt-6 rounded-xl border border-[var(--border)] p-4">
        <h2 className="font-bold">{t.howTitle}</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-6 text-[var(--text-secondary)]">
          {t.how.map((s) => <li key={s}>{s}</li>)}
        </ol>
      </section>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {etfSelect(t.source, sourceCode, pickSource, customSource, setCustomSource)}
        {etfSelect(t.target, targetCode, pickTarget, customTarget, setCustomTarget)}
      </div>
      {sameCode && <p className="mt-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">{t.sameWarning}</p>}
      {targetNonDist && <p className="mt-3 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--text-secondary)]">{t.nonDist}</p>}

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {field(t.amount, amount, setAmount)}
        {field(t.ratio, ratio, setRatio)}
        {field(t.targetYield, targetNonDist ? '0' : yieldPct, setYieldPct)}
        {field(t.targetGrowth, growth, setGrowth)}
        {field(t.sourceReturn, expected, setExpected)}
      </div>
      <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">{t.assumptionNote}</p>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t.years}</span>
        {[1, 3, 5, 10].map((y) => (
          <button key={y} type="button" onClick={() => setYears(y)} aria-pressed={years === y}
            className={`rounded-full border px-4 py-1.5 text-sm ${years === y ? 'border-[var(--accent)] bg-[var(--accent)] font-bold text-white' : 'border-[var(--border)]'}`}>
            {y} {t.yearUnit}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {card(t.cost, money(costs.total))}
        {card(t.cash, money(annualAfterTaxCashflow(input)))}
        {card(t.breakeven, be === null ? t.notWorth : `${be.toFixed(1)} ${t.yearUnit}`)}
        {card(t.periodNet(years), signed(period.netDiff), period.netDiff >= 0 ? 'text-emerald-600' : 'text-red-500')}
        {card(t.periodCash(years), money(period.cashflow))}
      </div>
      <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">{t.linearNote}</p>

      <h2 className="mt-8 text-lg font-bold">{t.scenarioTitle}</h2>
      <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">{t.scenarioNote}</p>
      <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
        <thead><tr className="text-left text-[var(--text-secondary)]"><th className="py-2">{t.colIndex}</th><th>{t.colRatio}</th><th>{t.colNet(years)}</th><th>{t.colCash(years)}</th><th>{t.colBe}</th></tr></thead>
        <tbody>{[47000, 40000, 35000, 30000].map((lv) => [0.25, 0.5, 1].map((r) => {
          const g = rows.filter((x) => x.indexLevel === lv && x.ratio === r)
          const sel = periodResult({ ...input, swapRatio: r }, years, lv)
          return (<tr key={`${lv}-${r}`} className="border-t border-[var(--border)]">
            <td className="py-2">{lv.toLocaleString()}</td><td>{r * 100}%</td>
            <td className={sel.netDiff >= 0 ? 'text-emerald-600' : 'text-red-500'}>{signed(sel.netDiff)}</td>
            <td>{money(sel.cashflow)}</td>
            <td>{g[0]!.breakeven === null ? '—' : `${g[0]!.breakeven.toFixed(1)}${t.yearUnit}`}</td></tr>)
        }))}</tbody></table></div>


      <h2 className="mt-8 text-lg font-bold">{t.chartTitle}</h2>
      <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">{t.chartNote}</p>
      {(() => {
        const levels = Array.from({ length: 18 }, (_, i) => 30000 + i * 1000)
        const series = [0.25, 0.5, 1].map((r) => ({
          ratio: r,
          color: r === 0.25 ? '#38bdf8' : r === 0.5 ? '#10b981' : '#f59e0b',
          pts: levels.map((lv) => ({ lv, v: annualNetAdvantage({ ...input, swapRatio: r }, lv) })),
        }))
        const vals = series.flatMap((x) => x.pts.map((p) => p.v)).concat([0])
        const min = Math.min(...vals), max = Math.max(...vals)
        const pad = (max - min) * 0.12 || 1000
        const lo = min - pad, hi = max + pad
        const W = 720, H = 300, L = 78, R = 16, Tp = 14, B = 34
        const x = (lv: number) => L + ((lv - 30000) / 17000) * (W - L - R)
        const y = (v: number) => Tp + (1 - (v - lo) / (hi - lo)) * (H - Tp - B)
        return (
          <div className="mt-4 rounded-xl border border-[var(--border)] p-3">
            <div className="flex flex-wrap gap-4 px-1 text-sm">
              {series.map((sr) => (
                <span key={sr.ratio} className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-1 w-5 rounded" style={{ background: sr.color }} />{sr.ratio * 100}%
                </span>
              ))}
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={t.chartTitle}>
              {[lo + (hi - lo) * 0.25, lo + (hi - lo) * 0.5, lo + (hi - lo) * 0.75].map((v) => (
                <g key={v}>
                  <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity="0.12" />
                  <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="currentColor" opacity="0.6">{Math.round(v / 1000)}k</text>
                </g>
              ))}
              <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity="0.45" strokeDasharray="5 4" />
              <text x={L - 6} y={y(0) + 4} textAnchor="end" fontSize="11" fill="currentColor" opacity="0.7">0</text>
              {[30000, 35000, 40000, 45000, 47000].map((lv) => (
                <text key={lv} x={x(lv)} y={H - 10} textAnchor="middle" fontSize="11" fill="currentColor" opacity="0.6">{(lv / 1000).toFixed(0)}k</text>
              ))}
              {series.map((sr) => (
                <g key={sr.ratio}>
                  <polyline fill="none" stroke={sr.color} strokeWidth="2.5"
                    points={sr.pts.map((p) => `${x(p.lv)},${y(p.v)}`).join(' ')} />
                  {sr.pts.filter((p) => [30000, 40000, 47000].includes(p.lv)).map((p) => (
                    <circle key={p.lv} cx={x(p.lv)} cy={y(p.v)} r="3.5" fill={sr.color}>
                      <title>{`${p.lv.toLocaleString()} · ${sr.ratio * 100}% · ${signed(p.v)}`}</title>
                    </circle>
                  ))}
                </g>
              ))}
            </svg>
          </div>
        )
      })()}

      <section className="mt-8 rounded-xl border border-[var(--border)] p-4">
        <h2 className="text-lg font-bold">{t.exampleTitle}</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">{t.exampleIntro}</p>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-6">
          {t.exampleSteps.map((s) => <li key={s}>{s}</li>)}
        </ol>
      </section>

      <NextSteps steps={[
        { href: '/etf-rebalance', label: 'ETF 換股追蹤', desc: '看成分股調整事件與生效日，換股前先確認名單是否定版。' },
        { href: '/dividend-refill', label: '填息回顧', desc: '查目標 ETF 歷年除息後填息紀錄與配息組成。' },
      ]} />
      <p className="mt-6 text-xs leading-5 text-[var(--text-secondary)]">{t.taxNote}</p>
    </main>)
}
