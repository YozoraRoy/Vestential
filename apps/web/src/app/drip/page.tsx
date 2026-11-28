'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
  Legend,
} from 'recharts'
import { Coins, TrendingUp } from 'lucide-react'
import { WorkspaceBackLink } from '@/components/workspace-back-link'
import { useI18n } from '@/i18n/LanguageProvider'
import { localizePath } from '@/i18n/paths'
import type { Locale } from '@/i18n/config'
import { simulateDrip, type DripTaxMode } from '@/lib/drip-simulator'

const COPY: Record<
  Locale,
  {
    title: string
    subtitle: string
    initialLabel: string
    annualLabel: string
    yieldLabel: string
    growthLabel: string
    yearsLabel: string
    taxModeLabel: string
    taxCombined: string
    taxSeparate: string
    taxNone: string
    nhiLabel: string
    dripWealth: string
    cashWealth: string
    wealthGap: string
    cagrGap: string
    chartTitle: string
    colYear: string
    colDripAsset: string
    colDripDiv: string
    colCashWealth: string
    colGap: string
    disclaimer1: string
    disclaimer2: string
    termsLink: string
  }
> = {
  'zh-TW': {
    title: '股利再投入 DRIP 複利試算器',
    subtitle: '比較「每年股利再投入 (DRIP)」與「股利領現金落袋」在長期複利與稅費下的資產差距。',
    initialLabel: '期初投入本金 (NT$)',
    annualLabel: '每年追加投入 (NT$)',
    yieldLabel: '期初殖利率 (%)',
    growthLabel: '股息年成長率 (%)',
    yearsLabel: '試算年數 (1-50)',
    taxModeLabel: '股利所得稅模式',
    taxCombined: '合併計稅 (8.5% 抵減)',
    taxSeparate: '分開計稅 (28%)',
    taxNone: '不計所得稅',
    nhiLabel: '納入二代健保補充保費 (2.11%，單筆 ≥ 2 萬)',
    dripWealth: 'DRIP 再投入期末資產',
    cashWealth: '現金落袋期末總資產',
    wealthGap: 'DRIP 複利多創造資產',
    cagrGap: '年化報酬率差距',
    chartTitle: '雙軌資產複利成長曲線（再投入 vs 現金落袋）',
    colYear: '年度',
    colDripAsset: 'DRIP 期末資產',
    colDripDiv: 'DRIP 當期再投入股利',
    colCashWealth: '現金落袋總資產',
    colGap: '雙軌資產差距',
    disclaimer1: '試算結果僅供財務教育與情境估算，非投資或報稅建議。',
    disclaimer2: '稅制基準：2026 年台灣股利所得（合併 8.5% 上限 8 萬 / 分開 28% / 補充保費 2.11% ≥ 2 萬），未含個人綜所稅率級距。',
    termsLink: '服務條款',
  },
  en: {
    title: 'Dividend Reinvestment (DRIP) Compounding Simulator',
    subtitle: 'Compare long-term wealth between reinvesting dividends (DRIP) and taking cash dividends with Taiwan tax & NHI rules.',
    initialLabel: 'Initial Capital (NT$)',
    annualLabel: 'Annual Contribution (NT$)',
    yieldLabel: 'Starting Yield (%)',
    growthLabel: 'Dividend Growth (%/yr)',
    yearsLabel: 'Horizon (1-50 Years)',
    taxModeLabel: 'Dividend Tax Mode',
    taxCombined: 'Combined (8.5% Credit)',
    taxSeparate: 'Separate (28%)',
    taxNone: 'Tax Off',
    nhiLabel: 'Include 2.11% NHI Surcharge (≥ NT$20,000)',
    dripWealth: 'DRIP Ending Wealth',
    cashWealth: 'Cash-Only Total Wealth',
    wealthGap: 'DRIP Compounding Advantage',
    cagrGap: 'CAGR Spread',
    chartTitle: 'Dual-Track Wealth Curve (DRIP vs Cash)',
    colYear: 'Year',
    colDripAsset: 'DRIP Asset',
    colDripDiv: 'Reinvested Div',
    colCashWealth: 'Cash Total Wealth',
    colGap: 'Gap',
    disclaimer1: 'Estimates are for informational reference only; not investment or tax advice.',
    disclaimer2: 'Tax baseline: 2026 Taiwan dividend tax (8.5% credit cap 80k / 28% flat / 2.11% NHI ≥ 20k).',
    termsLink: 'Terms',
  },
  ja: {
    title: '配当再投資 (DRIP) 複利シミュレーター',
    subtitle: '「配当再投資 (DRIP)」と「現金受取」の長期資産差額を税制・健保控除込みで試算します。',
    initialLabel: '初期投資額 (NT$)',
    annualLabel: '年間追加投資額 (NT$)',
    yieldLabel: '初期配当利回り (%)',
    growthLabel: '配当成長率 (%/年)',
    yearsLabel: '運用年数 (1-50年)',
    taxModeLabel: '配当課税モード',
    taxCombined: '総合課税 (8.5% 控除)',
    taxSeparate: '分離課税 (28%)',
    taxNone: '税金計算なし',
    nhiLabel: '健保追加保険料 2.11% を含める (≥ 2万元)',
    dripWealth: 'DRIP 期末資産',
    cashWealth: '現金受取 総資産',
    wealthGap: 'DRIP 複利効果差額',
    cagrGap: 'CAGR 差',
    chartTitle: '複利成長曲線（DRIP vs 現金受取）',
    colYear: '年次',
    colDripAsset: 'DRIP 期末資産',
    colDripDiv: '再投資配当金',
    colCashWealth: '現金受取 総資産',
    colGap: '資産差額',
    disclaimer1: '本試算は情報提供のみを目的とし、投資・税務助言ではありません。',
    disclaimer2: '税制基準：2026年台湾配当税制（8.5%控除上限8万 / 分離28% / 健保2.11% ≥ 2万）。',
    termsLink: '利用規約',
  },
}

export default function DripPage() {
  const { locale } = useI18n()
  const t = COPY[locale] ?? COPY['zh-TW']

  const [initialCapital, setInitialCapital] = useState(500_000)
  const [annualContribution, setAnnualContribution] = useState(120_000)
  const [initialYieldPct, setInitialYieldPct] = useState(5)
  const [dividendGrowthPct, setDividendGrowthPct] = useState(2)
  const [years, setYears] = useState(20)
  const [taxMode, setTaxMode] = useState<DripTaxMode>('combined')
  const [includeNhi, setIncludeNhi] = useState(true)

  const result = useMemo(
    () =>
      simulateDrip({
        initialCapital,
        annualContribution,
        initialYieldPct,
        dividendGrowthPct,
        years,
        taxMode,
        includeNhiSurcharge: includeNhi,
      }),
    [initialCapital, annualContribution, initialYieldPct, dividendGrowthPct, years, taxMode, includeNhi],
  )

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <WorkspaceBackLink />

      <header className="space-y-2">
        <div className="flex items-center gap-2.5">
          <Coins className="w-6 h-6 text-emerald-400" />
          <h1 className="text-2xl font-bold text-[var(--text-primary)]">{t.title}</h1>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">{t.subtitle}</p>
      </header>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.initialLabel}</label>
            <input
              type="number"
              min={0}
              step={10000}
              value={initialCapital}
              onChange={(e) => setInitialCapital(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.annualLabel}</label>
            <input
              type="number"
              min={0}
              step={10000}
              value={annualContribution}
              onChange={(e) => setAnnualContribution(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.yieldLabel}</label>
            <input
              type="number"
              min={0}
              max={30}
              step={0.5}
              value={initialYieldPct}
              onChange={(e) => setInitialYieldPct(Math.max(0, Math.min(30, Number(e.target.value) || 0)))}
              className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.growthLabel}</label>
            <input
              type="number"
              min={-20}
              max={30}
              step={0.5}
              value={dividendGrowthPct}
              onChange={(e) => setDividendGrowthPct(Math.max(-20, Math.min(30, Number(e.target.value) || 0)))}
              className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.yearsLabel}</label>
            <input
              type="number"
              min={1}
              max={50}
              value={years}
              onChange={(e) => setYears(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
              className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">{t.taxModeLabel}</label>
            <select
              value={taxMode}
              onChange={(e) => setTaxMode(e.target.value as DripTaxMode)}
              className="w-full rounded-lg border border-white/10 bg-[var(--bg-secondary)] px-3 py-2 text-sm"
            >
              <option value="combined">{t.taxCombined}</option>
              <option value="separate">{t.taxSeparate}</option>
              <option value="none">{t.taxNone}</option>
            </select>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={includeNhi}
            onChange={(e) => setIncludeNhi(e.target.checked)}
            className="rounded border-white/20"
          />
          {t.nhiLabel}
        </label>
      </section>

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div className="rounded-xl border border-emerald-500/30 bg-[var(--bg-card)] p-4">
          <div className="text-xs text-[var(--text-secondary)]">{t.dripWealth}</div>
          <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
            NT$ {result.drip.finalTotalWealth.toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">CAGR {result.drip.cagrPct.toFixed(2)}%</div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
          <div className="text-xs text-[var(--text-secondary)]">{t.cashWealth}</div>
          <div className="text-xl font-bold font-mono text-sky-400 mt-1">
            NT$ {result.cashOnly.finalTotalWealth.toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">CAGR {result.cashOnly.cagrPct.toFixed(2)}%</div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
          <div className="text-xs text-[var(--text-secondary)]">{t.wealthGap}</div>
          <div className="text-xl font-bold font-mono text-amber-300 mt-1">
            +NT$ {result.wealthGap.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
          <div className="text-xs text-[var(--text-secondary)]">{t.cagrGap}</div>
          <div className="text-xl font-bold font-mono text-[var(--text-primary)] mt-1">
            +{result.cagrGapPct.toFixed(2)}%
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-5">
        <div className="flex items-center gap-2 mb-4">
          <TrendingUp className="w-4 h-4 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold">{t.chartTitle}</h2>
        </div>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={result.rows}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
              <XAxis dataKey="year" stroke="rgba(255,255,255,0.4)" fontSize={11} />
              <YAxis
                stroke="rgba(255,255,255,0.4)"
                fontSize={11}
                tickFormatter={(v) => `${Math.round(Number(v) / 10000)}萬`}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(20, 24, 33, 0.95)',
                  borderColor: 'rgba(255,255,255,0.1)',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                }}
              />
              <Legend />
              <Line type="monotone" dataKey="dripEndAsset" name={t.dripWealth} stroke="#10b981" strokeWidth={2.5} dot={false} />
              <Line type="monotone" dataKey="cashEndTotalWealth" name={t.cashWealth} stroke="#38bdf8" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-5 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-xs tabular-nums">
          <thead>
            <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
              <th className="px-3 py-2 text-left font-medium">{t.colYear}</th>
              <th className="px-3 py-2 text-right font-medium">{t.colDripAsset}</th>
              <th className="px-3 py-2 text-right font-medium">{t.colDripDiv}</th>
              <th className="px-3 py-2 text-right font-medium">{t.colCashWealth}</th>
              <th className="px-3 py-2 text-right font-medium">{t.colGap}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {result.rows.map((r) => (
              <tr key={r.year}>
                <td className="px-3 py-2 font-mono">{r.year}</td>
                <td className="px-3 py-2 text-right font-mono text-emerald-400">NT$ {r.dripEndAsset.toLocaleString()}</td>
                <td className="px-3 py-2 text-right font-mono">NT$ {r.dripReinvested.toLocaleString()}</td>
                <td className="px-3 py-2 text-right font-mono text-sky-400">NT$ {r.cashEndTotalWealth.toLocaleString()}</td>
                <td className="px-3 py-2 text-right font-mono text-amber-300">
                  +NT$ {(r.dripEndAsset - r.cashEndTotalWealth).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <footer className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-4 text-xs text-[var(--text-muted)] space-y-1">
        <p>{t.disclaimer1}</p>
        <p>
          {t.disclaimer2}{' '}
          <Link href={localizePath(locale, '/terms')} className="text-[var(--accent)] underline">
            {t.termsLink}
          </Link>
        </p>
      </footer>
    </main>
  )
}
