'use client'

import { Suspense, useState, type FormEvent } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { AlertTriangle, ArrowLeft, Calculator, Info } from 'lucide-react'
import { useI18n } from '@/i18n/LanguageProvider'
import { localizePath } from '@/i18n/paths'
import { useTableTypography } from '@/lib/use-table-typography'
import { headTrClass, tableClass } from '@/lib/table-typography'
import type { DcaCheckResult } from '@/lib/dca-irr'
import { trackEvent } from '@/lib/analytics'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const SYMBOL_RE = /^\d{4,6}[A-Z0-9]{0,2}$/

function formatPctFromDecimal(v: number | null, fallback = '—'): string {
  if (v === null || !Number.isFinite(v)) return fallback
  const pct = v * 100
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
}

function formatMoney(v: number): string {
  if (!Number.isFinite(v)) return '—'
  return `NT$ ${Math.round(v).toLocaleString('en-US')}`
}

function defaultDateRange(): { start: string; end: string } {
  const now = new Date()
  const end = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
  const startDt = new Date(now)
  startDt.setFullYear(startDt.getFullYear() - 3)
  const start = startDt.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
  return { start, end }
}

function DcaCheckInner() {
  const searchParams = useSearchParams()
  // URL 預填（Issue #375）：非法參數退回預設，不報錯。
  const symbolParam = (searchParams.get('symbol') ?? '').trim().toUpperCase()
  const monthlyParam = Number(searchParams.get('monthly'))
  const initialSymbol = SYMBOL_RE.test(symbolParam) ? symbolParam : '0050'
  const initialMonthly =
    Number.isInteger(monthlyParam) && monthlyParam > 0 && monthlyParam <= 10_000_000
      ? String(monthlyParam)
      : '5000'
  const { dict, locale } = useI18n()
  const t = dict.dcaCheck
  const typo = useTableTypography()

  const defaults = defaultDateRange()
  const [symbol, setSymbol] = useState(initialSymbol)
  const [startDate, setStartDate] = useState(defaults.start)
  const [endDate, setEndDate] = useState(defaults.end)
  const [monthlyAmount, setMonthlyAmount] = useState(initialMonthly)
  const [feeDiscount, setFeeDiscount] = useState('0.6')
  const [reinvestDividends, setReinvestDividends] = useState(true)
  const [includeFees, setIncludeFees] = useState(true)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [result, setResult] = useState<DcaCheckResult | null>(null)

  const validate = (): string | null => {
    const cleanSym = symbol.trim().toUpperCase()
    if (!SYMBOL_RE.test(cleanSym)) return t.errSymbol
    if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate) || startDate >= endDate) return t.errDates
    const m = Number(monthlyAmount)
    if (!Number.isFinite(m) || m <= 0 || m > 10_000_000) return t.errMonthly
    const d = Number(feeDiscount)
    if (!Number.isFinite(d) || d < 0 || d > 1) return t.errDiscount
    return null
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const validationError = validate()
    if (validationError) {
      setErrorMsg(validationError)
      return
    }
    setErrorMsg(null)
    setLoading(true)
    try {
      const qs = new URLSearchParams({
        symbol: symbol.trim().toUpperCase(),
        startDate: startDate.trim(),
        endDate: endDate.trim(),
        monthlyAmount: String(Number(monthlyAmount)),
        feeDiscount: String(Number(feeDiscount)),
        reinvestDividends: reinvestDividends ? 'true' : 'false',
        includeFees: includeFees ? '1' : '0',
      })
      const res = await fetch(`/api/dca-check?${qs.toString()}`, { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (!res.ok) {
        setErrorMsg(typeof body?.error === 'string' ? body.error : t.errFetch)
        return
      }
      setResult(body as DcaCheckResult)
      trackEvent('dca_check_submit', { symbol: symbol.trim().toUpperCase() })
    } catch {
      setErrorMsg(t.errFetch)
    } finally {
      setLoading(false)
    }
  }

  const localizeWarning = (w: string): string => {
    if (w.includes('配息缺漏')) return t.warningNoDividend
    if (w.includes('無法求解')) return t.warningNoRoot
    return w
  }

  return (
    <main className="max-w-5xl mx-auto w-full px-4 py-8 md:py-10">
      <div className="mb-6">
        <Link
          href={localizePath(locale, '/dca')}
          className="inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.backToDca}</span>
        </Link>
      </div>

      <header className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Calculator className="w-7 h-7 text-[var(--accent)]" />
          <h1 className="text-2xl md:text-3xl font-bold text-[var(--text-primary)]">{t.title}</h1>
        </div>
        <p className="text-sm md:text-base text-[var(--text-secondary)] max-w-3xl">{t.subtitle}</p>
      </header>

      <section
        aria-label={t.title}
        className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-5 md:p-6 mb-8"
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">{t.labelSymbol}</span>
              <input
                type="text"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder={t.placeholderSymbol}
                className="w-full rounded-lg bg-black/25 border border-white/10 px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">{t.labelStartDate}</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-lg bg-black/25 border border-white/10 px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">{t.labelEndDate}</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-lg bg-black/25 border border-white/10 px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">{t.labelMonthly}</span>
              <input
                type="number"
                min={1}
                max={10000000}
                step="100"
                value={monthlyAmount}
                onChange={(e) => setMonthlyAmount(e.target.value)}
                className="w-full rounded-lg bg-black/25 border border-white/10 px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">{t.labelFeeDiscount}</span>
              <input
                type="number"
                min={0}
                max={1}
                step="0.05"
                value={feeDiscount}
                onChange={(e) => setFeeDiscount(e.target.value)}
                className="w-full rounded-lg bg-black/25 border border-white/10 px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">{t.labelDivMode}</span>
              <select
                value={reinvestDividends ? 'reinvest' : 'cash'}
                onChange={(e) => setReinvestDividends(e.target.value === 'reinvest')}
                className="w-full rounded-lg bg-black/25 border border-white/10 px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="reinvest">{t.reinvest}</option>
                <option value="cash">{t.cashOut}</option>
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">{t.labelIncludeFees}</span>
              <select
                value={includeFees ? '1' : '0'}
                onChange={(e) => setIncludeFees(e.target.value === '1')}
                className="w-full rounded-lg bg-black/25 border border-white/10 px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="1">{t.withFees}</option>
                <option value="0">{t.noFees}</option>
              </select>
            </label>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--accent-red)]/40 bg-[var(--accent-red)]/10 px-4 py-3 text-sm text-[var(--accent-red)]"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="bg-[var(--accent)] text-white font-semibold rounded-xl px-6 py-3 text-sm hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {loading ? t.running : t.runBtn}
            </button>
          </div>
        </form>
      </section>

      {result && (
        <div className="space-y-8">
          {result.warnings.length > 0 && (
            <section
              aria-label={t.warningsTitle}
              className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-5 py-4 space-y-1.5"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
                <AlertTriangle className="w-4 h-4" />
                <span>{t.warningsTitle}</span>
              </div>
              <ul className="list-disc list-inside text-sm text-[var(--text-primary)] space-y-1">
                {result.warnings.map((w, idx) => (
                  <li key={idx}>{localizeWarning(w)}</li>
                ))}
              </ul>
            </section>
          )}

          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5">
            <div className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-5">
              <div className="text-xs text-[var(--text-secondary)] mb-1">{t.cardXirrTitle}</div>
              <div className="text-2xl font-bold text-[var(--text-primary)]">
                {result.xirr === null ? t.cardXirrNull : formatPctFromDecimal(result.xirr)}
              </div>
              <div className="text-xs text-[var(--text-secondary)] mt-1">{t.cardXirrSub}</div>
            </div>

            <div className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-5">
              <div className="text-xs text-[var(--text-secondary)] mb-1">{t.cardLumpSumTitle}</div>
              <div className="text-2xl font-bold text-[var(--text-primary)]">
                {formatPctFromDecimal(result.lumpSumXirr, t.cardXirrNull)}
              </div>
              <div className="text-xs text-[var(--text-secondary)] mt-1">{t.cardLumpSumSub}</div>
            </div>

            <div className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-5">
              <div className="text-xs text-[var(--text-secondary)] mb-1">{t.cardSavingsTitle}</div>
              <div className="text-2xl font-bold text-[var(--text-primary)]">
                {formatMoney(result.savingsValue)}
              </div>
              <div className="text-xs text-[var(--text-secondary)] mt-1">
                {t.cardSavingsSub}（{(result.savingsAnnualRate * 100).toFixed(2)}%）
              </div>
            </div>

            <div className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-5">
              <div className="text-xs text-[var(--text-secondary)] mb-1">{t.cardFeeDragTitle}</div>
              <div className="text-2xl font-bold text-[var(--text-primary)]">
                {result.feeDragPp === null ? '—' : `-${result.feeDragPp.toFixed(2)}%`}
              </div>
              <div className="text-xs text-[var(--text-secondary)] mt-1">{t.cardFeeDragSub}</div>
            </div>
          </section>

          <section className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-5">
            <h2 className="text-base font-semibold text-[var(--text-primary)] mb-4">{t.compareTitle}</h2>
            <div className="overflow-x-auto">
              <table className={tableClass(typo, 'w-full text-left border-collapse')}>
                <thead>
                  <tr className={headTrClass(typo, 'border-b border-white/10 text-[var(--text-secondary)]')}>
                    <th className="py-2.5 pr-4">{t.colStrategy}</th>
                    <th className="py-2.5 pr-4">{t.colInvested}</th>
                    <th className="py-2.5 pr-4">{t.colFinalValue}</th>
                    <th className="py-2.5 pr-4">{t.colAnnualized}</th>
                    <th className="py-2.5">{t.colDiffNote}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-[var(--text-primary)]">
                  <tr>
                    <td className="py-3 pr-4 font-medium">{t.rowDca}</td>
                    <td className="py-3 pr-4">{formatMoney(result.totalInvested)}</td>
                    <td className="py-3 pr-4">{formatMoney(result.finalValue)}</td>
                    <td className="py-3 pr-4 font-semibold">
                      {result.xirr === null ? t.cardXirrNull : formatPctFromDecimal(result.xirr)}
                    </td>
                    <td className="py-3 text-[var(--text-secondary)]">
                      {result.startDate} ~ {result.endDate}（{result.periods}）
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium">{t.rowLumpSum}</td>
                    <td className="py-3 pr-4">{formatMoney(result.totalInvested)}</td>
                    <td className="py-3 pr-4">{formatMoney(result.lumpSumFinalValue)}</td>
                    <td className="py-3 pr-4 font-semibold">
                      {formatPctFromDecimal(result.lumpSumXirr, t.cardXirrNull)}
                    </td>
                    <td className="py-3 text-[var(--text-secondary)]">{t.cardLumpSumSub}</td>
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium">{t.rowSavings}</td>
                    <td className="py-3 pr-4">{formatMoney(result.totalInvested)}</td>
                    <td className="py-3 pr-4">{formatMoney(result.savingsValue)}</td>
                    <td className="py-3 pr-4">{(result.savingsAnnualRate * 100).toFixed(2)}%</td>
                    <td className="py-3 text-[var(--text-secondary)]">{t.cardSavingsSub}</td>
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 font-medium">{t.rowCagrRef}</td>
                    <td className="py-3 pr-4">{formatMoney(result.totalInvested)}</td>
                    <td className="py-3 pr-4">{formatMoney(result.grossFinalValue)}</td>
                    <td className="py-3 pr-4">{result.cagrPct.toFixed(2)}%</td>
                    <td className="py-3 text-[var(--text-secondary)]">CAGR</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-[var(--bg-card)] rounded-xl border border-white/5 p-5">
            <h2 className="text-base font-semibold text-[var(--text-primary)] mb-3 flex items-center gap-2">
              <Info className="w-4 h-4 text-[var(--accent)]" />
              <span>{t.feeDetailTitle}</span>
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm">
              <div>
                <div className="text-xs text-[var(--text-secondary)]">{t.feeBuy}</div>
                <div className="font-medium text-[var(--text-primary)]">{formatMoney(result.buyFeesTotal)}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)]">{t.feeSell}</div>
                <div className="font-medium text-[var(--text-primary)]">{formatMoney(result.sellFee)}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)]">{t.feeTax}</div>
                <div className="font-medium text-[var(--text-primary)]">{formatMoney(result.tax)}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)]">{t.feeTotal}</div>
                <div className="font-semibold text-[var(--text-primary)]">{formatMoney(result.feesTotal)}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-secondary)]">{t.divBonusLabel}</div>
                <div className="font-medium text-[var(--text-primary)]">{formatMoney(result.dividendReinvestBonus)}</div>
              </div>
            </div>
          </section>
        </div>
      )}

      <footer className="mt-10 rounded-xl border border-[var(--accent-red)]/30 bg-[var(--accent-red)]/5 px-6 py-5 space-y-2 text-xs text-[var(--text-secondary)]">
        <div className="font-semibold text-[var(--text-primary)]">{t.disclaimerTitle}</div>
        <p>{t.disclaimerBody}</p>
        <p>{t.disclaimerSource}</p>
        <p className="text-[var(--accent-red)]">{t.disclaimerNotAdvice}</p>
        <div>
          <Link href={localizePath(locale, '/terms')} className="underline hover:text-[var(--text-primary)]">
            {t.termsLink}
          </Link>
        </div>
      </footer>
    </main>
  )
}

export default function DcaCheckPage() {
  return (
    <Suspense fallback={null}>
      <DcaCheckInner />
    </Suspense>
  )
}
