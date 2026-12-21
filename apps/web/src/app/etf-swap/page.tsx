'use client'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { annualAfterTaxCashflow, breakevenYears, scenarioTable, swapCosts, type SwapInput } from '@/lib/swap-calculator'

const money = (v: number) => `NT$ ${Math.round(v).toLocaleString('en-US')}`
export default function EtfSwapPage() {
  const [amount, setAmount] = useState('1000000')
  const [ratio, setRatio] = useState('50')
  const [yieldPct, setYieldPct] = useState('9')
  const [growth, setGrowth] = useState('2')
  const [expected, setExpected] = useState('7')
  const input: SwapInput = useMemo(() => ({
    amount: Math.max(0, Number(amount) || 0), swapRatio: Math.min(1, Math.max(0, (Number(ratio) || 0) / 100)),
    feeDiscount: 0.6, yieldAt40k: (Number(yieldPct) || 0) / 100, priceGrowth0056: (Number(growth) || 0) / 100,
    expectedReturn009816: (Number(expected) || 0) / 100, dividendTaxRate: 0.05, ratio54c: 0.6,
  }), [amount, ratio, yieldPct, growth, expected])
  const costs = swapCosts(input)
  const be = breakevenYears(input)
  const rows = scenarioTable(input)
  const field = (label: string, v: string, set: (s: string) => void) => (
    <label className="block text-sm">{label}
      <input value={v} onChange={(e) => set(e.target.value)} inputMode="decimal"
        className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2" />
    </label>)
  return (
    <main className="max-w-5xl mx-auto w-full px-4 py-8 md:py-10">
      <Link href="/etf-rebalance" className="inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)]"><ArrowLeft size={16} />ETF 換股追蹤</Link>
      <h1 className="mt-4 text-2xl font-bold">009816 換 0056 試算器</h1>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">把不配息累積型的資本利得曝險，換成季配息的現金流曝險。要現金流才有換股理由；要總報酬最大化，原則不換。以下為假設情境試算，不構成投資建議。</p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {field('持有市值（元）', amount, setAmount)}
        {field('換股比例 %', ratio, setRatio)}
        {field('0056 殖利率假設 %（指數4萬時）', yieldPct, setYieldPct)}
        {field('0056 年價格成長 %', growth, setGrowth)}
        {field('009816 年預期報酬 %', expected, setExpected)}
      </div>
      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[var(--border)] p-4"><div className="text-sm text-[var(--text-secondary)]">換股成本（證交稅0.1%＋買賣手續費6折）</div><div className="mt-1 text-xl font-bold">{money(costs.total)}</div></div>
        <div className="rounded-xl border border-[var(--border)] p-4"><div className="text-sm text-[var(--text-secondary)]">年稅後現金流（扣配息稅與補充保費）</div><div className="mt-1 text-xl font-bold">{money(annualAfterTaxCashflow(input))}</div></div>
        <div className="rounded-xl border border-[var(--border)] p-4"><div className="text-sm text-[var(--text-secondary)]">損益兩平（含機會成本）</div><div className="mt-1 text-xl font-bold">{be === null ? '假設下不划算' : `${be.toFixed(1)} 年`}</div></div>
      </div>
      <h2 className="mt-8 text-lg font-bold">情境表：指數位階 × 比例 × 持有期（稅後淨差 vs 不換）</h2>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">殖利率以指數位階反比縮放（高點殖利率被壓縮）；分批仍優先，提高比例看殖利率門檻。除息前買入的成本是稅務/現金流成本，建議除息後買入。0056 填息以未還原價判定；009816 不配息，不以填息力評論。</p>
      <div className="mt-4 overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-left text-[var(--text-secondary)]"><th className="py-2">指數</th><th>比例</th><th>1年淨差</th><th>3年淨差</th><th>5年淨差</th><th>5年現金流</th><th>兩平</th></tr></thead>
        <tbody>{[47000, 40000, 35000, 30000].map((lv) => [0.25, 0.5, 1].map((r) => {
          const g = rows.filter((x) => x.indexLevel === lv && x.ratio === r)
          return (<tr key={`${lv}-${r}`} className="border-t border-[var(--border)]">
            <td className="py-2">{lv.toLocaleString()}</td><td>{r * 100}%</td>
            {g.map((x) => <td key={x.years} className={x.netDiff >= 0 ? 'text-emerald-600' : 'text-red-500'}>{money(x.netDiff)}</td>)}
            <td>{money(g[2]!.cashflow)}</td><td>{g[2]!.breakeven === null ? '—' : `${g[2]!.breakeven.toFixed(1)}年`}</td></tr>)
        }))}</tbody></table></div>
      <p className="mt-6 text-xs text-[var(--text-secondary)]">假設：手續費6折、配息54C占比60%、配息有效稅率5%、二代健保補充保費2.11%（單季54C達2萬元才扣、僅配息時發生）。實際稅負依個人所得與配息組成而定。</p>
    </main>)
}
