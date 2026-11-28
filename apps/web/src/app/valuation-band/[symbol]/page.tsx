'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { AlertTriangle, ArrowRight, BarChart3, Search, Sparkles } from 'lucide-react'
import { WorkspaceBackLink } from '@/components/workspace-back-link'
import { useI18n } from '@/i18n/LanguageProvider'
import { localizePath } from '@/i18n/paths'
import type { Locale } from '@/i18n/config'
import type { ValuationBandResult, ValuationBasis, ValuationZone } from '@/lib/valuation/pb-band'

interface BandApiResponse extends Partial<ValuationBandResult> {
  success: boolean
  isEtf: boolean
  symbol: string
  name?: string | null
  source?: string
  updatedAt?: string
  error?: string
}

const SAMPLE_STOCKS = ['2330', '2884', '2317', '2454', '2881']

const COPY: Record<
  Locale,
  {
    title: string
    subtitle: string
    placeholder: string
    btnGo: string
    loading: string
    notFound: string
    etfTitle: string
    etfDesc: string
    etfToAnalyze: string
    etfToDca: string
    basisLabel: string
    basisMap: Record<ValuationBasis, string>
    percentileLabel: string
    impliedReturnLabel: string
    zoneMap: Record<ValuationZone, string>
    p20Label: string
    p50Label: string
    p80Label: string
    chartTitle: string
    disclaimer1: string
    disclaimer2: string
    termsLink: string
  }
> = {
  'zh-TW': {
    title: '股價淨值比河流圖（個股歷史位階）',
    subtitle: '以個股歷史 PB／PE 分位帶（P20 / P50 / P80）定位現價處於便宜、合理或昂貴區間，並推算均值回歸隱含預期報酬。',
    placeholder: '輸入台股或美股代號（如 2330、2884、AAPL）',
    btnGo: '查詢位階',
    loading: '載入歷史估值與價位帶中…',
    notFound: '查無此股票代號或歷史資料不足。',
    etfTitle: '此標的為 ETF，不適用 PB／PE 河流圖',
    etfDesc: 'ETF 是一籃子資產，沒有單一企業財報每股淨值（BPS）或 EPS，建議改用季線乖離與即時折溢價評估進場位階。',
    etfToAnalyze: '前往 AI ETF 分析 →',
    etfToDca: '前往定期定額加碼 →',
    basisLabel: '估值基準',
    basisMap: { PB: '股價淨值比 (PB 河流圖)', PE: '本益比 (PE 河流圖)', PRICE: '歷史股價分位帶 (無財報降級)' },
    percentileLabel: '目前歷史位階',
    impliedReturnLabel: '3 年均值回歸隱含年化報酬',
    zoneMap: { cheap: '🟢 便宜區 (< P20)', fair: '🟡 合理區 (P20–P80)', expensive: '🔴 偏貴區 (> P80)' },
    p20Label: '便宜帶 (P20)',
    p50Label: '中位數 (P50)',
    p80Label: '昂貴帶 (P80)',
    chartTitle: '歷史價位帶與收盤價走勢',
    disclaimer1: '本頁面歷史分位與隱含報酬僅供統計參考，不構成任何買賣或投資建議。',
    disclaimer2: '資料來源：TWSE BWIBBU 與 Yahoo Finance。過去估值分位不代表未來價格表現。',
    termsLink: '服務條款',
  },
  en: {
    title: 'Valuation Band (PB / PE River Chart)',
    subtitle: 'Locate current price across historical P20 / P50 / P80 valuation bands and estimate 3-year mean-reversion implied return.',
    placeholder: 'Enter stock symbol (e.g. 2330, 2884, AAPL)',
    btnGo: 'Analyze Band',
    loading: 'Loading historical valuation bands…',
    notFound: 'Symbol not found or insufficient history.',
    etfTitle: 'Not Applicable to ETFs',
    etfDesc: 'ETFs hold a basket of securities and lack single-company book value (PB) or EPS. Use ETF Analysis or Smart DCA instead.',
    etfToAnalyze: 'Go to ETF Analysis →',
    etfToDca: 'Go to Smart DCA →',
    basisLabel: 'Valuation Basis',
    basisMap: { PB: 'Price-to-Book (PB Band)', PE: 'Price-to-Earnings (PE Band)', PRICE: 'Historical Price Percentile' },
    percentileLabel: 'Current Historical Percentile',
    impliedReturnLabel: '3Y Implied Annualized Return',
    zoneMap: { cheap: 'Cheap (< P20)', fair: 'Fair (P20–P80)', expensive: 'Expensive (> P80)' },
    p20Label: 'Cheap (P20)',
    p50Label: 'Median (P50)',
    p80Label: 'Expensive (P80)',
    chartTitle: 'Historical Valuation Bands vs Close Price',
    disclaimer1: 'Historical percentiles and implied returns are for reference only; not investment advice.',
    disclaimer2: 'Source: TWSE BWIBBU & Yahoo Finance.',
    termsLink: 'Terms',
  },
  ja: {
    title: 'PBR / PER バリュエーションバンド',
    subtitle: '過去の PBR／PER 分位帯（P20 / P50 / P80）から現在株価の割安・割高水準と3年平均回帰の期待リターンを試算します。',
    placeholder: '銘柄コードを入力（例：2330, 2884, AAPL）',
    btnGo: '分析',
    loading: 'バリュエーションデータを読み込み中…',
    notFound: '銘柄が見つからないか、履歴データが不足しています。',
    etfTitle: 'ETF は PBR / PER バンドの対象外です',
    etfDesc: 'ETF は単一企業の財務指標（BPS・EPS）を持たないため、ETF 分析または積立買い増しガイドをご利用ください。',
    etfToAnalyze: 'ETF 分析へ →',
    etfToDca: '積立買い増しへ →',
    basisLabel: '評価基準',
    basisMap: { PB: 'PBR バンド (株価純資産倍率)', PE: 'PER バンド (株価収益率)', PRICE: '過去株価パーセンタイル' },
    percentileLabel: '現在の歴史的水準',
    impliedReturnLabel: '3年平均回帰 期待年率リターン',
    zoneMap: { cheap: '割安圏 (< P20)', fair: '適正圏 (P20–P80)', expensive: '割高圏 (> P80)' },
    p20Label: '割安 (P20)',
    p50Label: '中央値 (P50)',
    p80Label: '割高 (P80)',
    chartTitle: 'ヒストリカルバンドと終値推移',
    disclaimer1: '本試算は参考情報であり、投資助言ではありません。',
    disclaimer2: '出典：TWSE BWIBBU・Yahoo Finance。',
    termsLink: '利用規約',
  },
}

export default function ValuationBandPage() {
  const params = useParams<{ symbol: string }>()
  const router = useRouter()
  const { locale } = useI18n()
  const t = COPY[locale] ?? COPY['zh-TW']

  const symbol = decodeURIComponent(params?.symbol || '2330').toUpperCase()
  const [inputSym, setInputSym] = useState(symbol)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<BandApiResponse | null>(null)

  useEffect(() => {
    setInputSym(symbol)
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`/api/valuation/band/${encodeURIComponent(symbol)}`)
      .then(async (r) => {
        const json = await r.json()
        if (!r.ok) throw new Error(json?.error || t.notFound)
        return json as BandApiResponse
      })
      .then((json) => {
        if (!cancelled) setData(json)
      })
      .catch((e: any) => {
        if (!cancelled) {
          setData(null)
          setError(e?.message || t.notFound)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [symbol, t.notFound])

  const svgGeometry = useMemo(() => {
    const series = data?.series ?? []
    if (series.length < 2) return null
    const W = 720
    const H = 260
    const padX = 12
    const padY = 16
    const allY = series.flatMap((s) => [s.close, s.p20Price, s.p80Price])
    const minY = Math.min(...allY) * 0.96
    const maxY = Math.max(...allY) * 1.04
    const spanY = Math.max(1, maxY - minY)

    const toX = (i: number) => padX + (i / (series.length - 1)) * (W - padX * 2)
    const toY = (v: number) => H - padY - ((v - minY) / spanY) * (H - padY * 2)

    const buildLine = (pick: (s: (typeof series)[number]) => number) =>
      series.map((s, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(pick(s)).toFixed(1)}`).join(' ')

    const bandPolygon = [
      ...series.map((s, i) => `${toX(i).toFixed(1)},${toY(s.p80Price).toFixed(1)}`),
      ...[...series].reverse().map((s, ri) => {
        const i = series.length - 1 - ri
        return `${toX(i).toFixed(1)},${toY(s.p20Price).toFixed(1)}`
      }),
    ].join(' ')

    return {
      W,
      H,
      bandPolygon,
      p80Path: buildLine((s) => s.p80Price),
      p50Path: buildLine((s) => s.p50Price),
      p20Path: buildLine((s) => s.p20Price),
      closePath: buildLine((s) => s.close),
    }
  }, [data?.series])

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 space-y-6">
      <WorkspaceBackLink />

      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <BarChart3 className="w-6 h-6 text-[var(--accent)]" />
          <h1 className="text-2xl font-bold text-[var(--text-primary)]">{t.title}</h1>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">{t.subtitle}</p>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            const clean = inputSym.trim().toUpperCase()
            if (clean) router.push(localizePath(locale, `/valuation-band/${encodeURIComponent(clean)}`))
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={inputSym}
              onChange={(e) => setInputSym(e.target.value)}
              placeholder={t.placeholder}
              className="w-full h-10 rounded-xl border border-white/10 bg-[var(--bg-card)] pl-9 pr-3 text-sm"
            />
          </div>
          <button
            type="submit"
            className="h-10 px-4 rounded-xl bg-[var(--accent)] text-white text-sm font-medium hover:opacity-90"
          >
            {t.btnGo}
          </button>
          <div className="flex flex-wrap gap-1.5 ml-1">
            {SAMPLE_STOCKS.map((s) => (
              <Link
                key={s}
                href={localizePath(locale, `/valuation-band/${s}`)}
                className={`px-2.5 py-1 rounded-lg text-xs border ${
                  s === symbol
                    ? 'bg-[var(--accent)]/20 border-[var(--accent)]/40 text-[var(--accent)]'
                    : 'bg-white/5 border-white/10 text-[var(--text-secondary)]'
                }`}
              >
                {s}
              </Link>
            ))}
          </div>
        </form>
      </header>

      {loading && <p className="text-sm text-[var(--text-muted)]">{t.loading}</p>}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
        </div>
      )}

      {data?.isEtf && (
        <section className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-amber-200">
                {data.symbol} {data.name ?? ''} — {t.etfTitle}
              </h2>
              <p className="text-sm text-amber-100/80">{t.etfDesc}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href={localizePath(locale, `/analyze?symbol=${encodeURIComponent(data.symbol)}`)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-xs font-medium"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {t.etfToAnalyze}
            </Link>
            <Link
              href={localizePath(locale, '/dca-lab')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 text-white text-xs font-medium"
            >
              {t.etfToDca}
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </section>
      )}

      {data && !data.isEtf && data.basis && (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
              <div className="text-xs text-[var(--text-secondary)]">
                {data.symbol} {data.name ?? ''} · {t.basisLabel}
              </div>
              <div className="text-sm font-bold text-[var(--accent)] mt-1">
                {t.basisMap[data.basis]}
              </div>
              <div className="text-xs text-[var(--text-muted)] mt-1">
                {data.currentDate} · {data.currentPrice?.toFixed(2)}
                {data.basis !== 'PRICE' ? ` (${data.basis} ${data.currentRatio?.toFixed(2)})` : ''}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
              <div className="text-xs text-[var(--text-secondary)]">{t.percentileLabel}</div>
              <div className="text-xl font-bold font-mono mt-1">{data.percentilePct?.toFixed(1)}%</div>
              {data.zone && (
                <div className="text-xs font-medium mt-1">{t.zoneMap[data.zone]}</div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
              <div className="text-xs text-[var(--text-secondary)]">{t.impliedReturnLabel}</div>
              <div
                className={`text-xl font-bold font-mono mt-1 ${
                  (data.impliedAnnualReturnPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {(data.impliedAnnualReturnPct ?? 0) > 0 ? '+' : ''}
                {data.impliedAnnualReturnPct?.toFixed(2)}% / yr
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-rose-300">{t.p80Label}</span>
                <span className="font-mono font-semibold">{data.p80Price?.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-amber-300">{t.p50Label}</span>
                <span className="font-mono font-semibold">{data.p50Price?.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-emerald-300">{t.p20Label}</span>
                <span className="font-mono font-semibold">{data.p20Price?.toFixed(2)}</span>
              </div>
            </div>
          </section>

          {svgGeometry && (
            <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
              <h2 className="text-sm font-semibold">{t.chartTitle}</h2>
              <svg
                viewBox={`0 0 ${svgGeometry.W} ${svgGeometry.H}`}
                className="w-full h-64 overflow-visible"
                role="img"
                aria-label={t.chartTitle}
              >
                <polygon points={svgGeometry.bandPolygon} fill="rgba(59,130,246,0.12)" />
                <path d={svgGeometry.p80Path} fill="none" stroke="#fb7185" strokeWidth="1.5" strokeDasharray="4 4" />
                <path d={svgGeometry.p50Path} fill="none" stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="4 4" />
                <path d={svgGeometry.p20Path} fill="none" stroke="#34d399" strokeWidth="1.5" strokeDasharray="4 4" />
                <path d={svgGeometry.closePath} fill="none" stroke="#60a5fa" strokeWidth="2.2" />
              </svg>
            </section>
          )}

          <footer className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-4 text-xs text-[var(--text-muted)] space-y-1">
            <p>{t.disclaimer1}</p>
            <p>
              {t.disclaimer2}{' '}
              <Link href={localizePath(locale, '/terms')} className="text-[var(--accent)] underline">
                {t.termsLink}
              </Link>
            </p>
          </footer>
        </>
      )}
    </main>
  )
}
