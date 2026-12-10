import { NextResponse } from 'next/server'
import { yahooFinanceProvider } from '@stock/market-data'
import { getDividendRecovery } from '@/lib/dividend-recovery-data'
import { buildDividendProfile, computeHoldingBacktest } from '@/lib/loan-invest'
import { pickMonthlyFirstBars } from '@/lib/dca'
import { isTaiwanSymbol, normalizeTaiwanSymbol } from '@/lib/taiwan-symbol'

export const runtime = 'nodejs'

/**
 * GET /api/loan-invest?symbol=00878（#349 借貸投資划算試算的市場數據端）
 *
 * 回傳該標的近 5 年除息事件、月線（還原價）、3 年持有回測與 #339 填息統計，
 * 供前端純函式引擎（lib/loan-invest）依使用者輸入的貸款條件即時試算。
 * 貸款數學全在前端純函式內，本路由只提供市場數據，不做貸款計算。
 * - 不配息標的（#328，如 009816）：grade 'non_distributing'，配息剖面全為 0，
 *   前端明確標示不適用，不得以配息估算現金流。
 * - 上游失敗（DB／Yahoo）且無 last-good → 503 upstream_error。
 */
export async function GET(req: Request) {
  const searchParams = new URL(req.url).searchParams
  const symbol = normalizeTaiwanSymbol((searchParams.get('symbol') ?? '').replace(/\.(TW|TWO)$/i, ''))
  if (!symbol || !isTaiwanSymbol(symbol)) {
    return NextResponse.json({ error: 'invalid symbol' }, { status: 400 })
  }

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
  const year = Number(today.slice(0, 4))
  // #352：回測口徑為「過去 5 年內」最差 3 年滾動區間，僅抓 5 年日線（舊寫法抓 6 年，
  // worstWindow 起點會超出 5 年窗口）；computeHoldingBacktest 內亦裁切，雙重保障。
  const barStart = `${year - 5}-${today.slice(5)}`

  try {
    const [recovery, bars] = await Promise.all([
      getDividendRecovery(symbol, 'close', 5),
      (async () => {
        for (const cand of [`${symbol}.TW`, `${symbol}.TWO`]) {
          try {
            const hist = await yahooFinanceProvider.getHistory(cand, 'TW', barStart, today)
            if (hist && hist.length > 0) return hist
          } catch {
            // 換下一個候選市場
          }
        }
        return []
      })(),
    ])

    if (recovery.upstreamError || !recovery.summary) {
      return NextResponse.json(
        { symbol, error: 'upstream_error', message: recovery.upstreamError ?? 'dividend data unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    if (bars.length < 20) {
      return NextResponse.json(
        { symbol, error: 'upstream_error', message: 'Yahoo history unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    const summary = recovery.summary
    const events = summary.events.map((e) => ({ exDate: e.exDate, cashPerShare: e.cashDividend }))
    const dailyBars = bars
      .filter((b) => Number.isFinite(b.close) && b.close > 0)
      .map((b) => ({
        date: new Date(b.timestamp).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }),
        close: b.close,
        // #352：保留未還原價，供領現對照組以未還原價計市值（缺省時引擎退回 close）。
        ...(typeof b.rawClose === 'number' ? { rawClose: b.rawClose } : {}),
      }))
      .sort((a, b) => (a.date < b.date ? -1 : 1))
    const monthlyBars = pickMonthlyFirstBars(dailyBars).slice(-60)
    const lastBar = dailyBars[dailyBars.length - 1]!

    return NextResponse.json(
      {
        symbol,
        grade: summary.grade,
        gradeLabel: summary.gradeLabel,
        nonDistributing: summary.grade === 'non_distributing',
        currentPrice: lastBar.close,
        dataAsOf: lastBar.date,
        stale: recovery.stale ?? false,
        dividends: events,
        // #352：不配息標的強制歸零配息剖面（不被動依賴 events 為空，避免上游
        // 資料異常時誤算配息；009816 驗證剖面全 0）。
        dividendProfile: buildDividendProfile(
          summary.grade === 'non_distributing' ? [] : summary.events,
        ),
        monthlyBars,
        backtest: computeHoldingBacktest(dailyBars),
        fill: {
          eventCount: summary.eventCount,
          filledCount: summary.filledCount,
          fillRate: summary.fillRate,
          avgFillDays: summary.avgFillDays,
          medianFillDays: summary.medianFillDays,
          score: summary.score,
          worstDrawdownRate: summary.worstDrawdownRate,
          distribution: summary.distribution,
          conditionalProbabilities: summary.conditionalProbabilities,
          ongoingCount: summary.ongoingCount,
          latestOngoing: summary.latestOngoing,
        },
      },
      { headers: { 'Cache-Control': 'public, max-age=900' } },
    )
  } catch (err) {
    console.error('[loan-invest] unexpected route error', { symbol, err })
    return NextResponse.json(
      { symbol, error: 'upstream_error' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
