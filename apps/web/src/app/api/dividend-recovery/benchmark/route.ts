import { NextResponse } from 'next/server'
import {
  getDividendRecoveryBenchmark,
  MAX_BENCHMARK_SYMBOLS,
  POPULAR_ETF_POOL,
} from '@/lib/dividend-recovery-data'
import type { FillMode } from '@/lib/fill-dividend-recovery'

export const runtime = 'nodejs'

/**
 * GET /api/dividend-recovery/benchmark?pool=popular-etf&mode=close|high&period=3y|5y|6y
 * GET /api/dividend-recovery/benchmark?symbols=0056,00878,00919&mode=close&period=5y
 * （#339，Spec #338 Q2：標竿池批次查詢）
 * - 預設標竿池 popular-etf：0050／0056／006208／00713／00878／00919／
 *   00929／00940（8 檔）；未帶參數時預設回傳此池。
 * - 自訂查詢 symbols 以逗號分隔，最多 8 檔，超過回 400。
 * - 12 小時 SWR 快照（Cache-Control: max-age=43200，
 *   stale-while-revalidate=86400）；上游全數失敗且有 24 小時內快照時
 *   降級回傳 stale 快照，否則 503 upstream_error。
 * - 不配息標的（#328，如 009816）於 items 內回傳 grade:
 *   'non_distributing' 且 distribution／fillRate 全為 null。
 */
export async function GET(req: Request) {
  const searchParams = new URL(req.url).searchParams
  const modeParam = searchParams.get('mode')
  const mode: FillMode = modeParam === 'high' ? 'high' : 'close'
  const periodParam = searchParams.get('period')
  const periodYears = periodParam === '3y' ? 3 : periodParam === '6y' || periodParam === '10y' ? 6 : 5

  const poolParam = searchParams.get('pool')
  const symbolsParam = searchParams.get('symbols')
  const symbols = symbolsParam
    ? symbolsParam
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined
  if (symbols && symbols.length > MAX_BENCHMARK_SYMBOLS) {
    return NextResponse.json(
      { error: 'too many symbols', message: `at most ${MAX_BENCHMARK_SYMBOLS} symbols` },
      { status: 400 },
    )
  }
  if (poolParam && poolParam !== 'popular-etf') {
    return NextResponse.json({ error: 'unknown pool', message: `unknown pool: ${poolParam}` }, { status: 400 })
  }

  try {
    const result = await getDividendRecoveryBenchmark({
      pool: poolParam ?? undefined,
      symbols,
      mode,
      periodYears,
    })
    const okCount = result.items.filter((it) => it.summary != null).length
    if (okCount === 0 && !result.stale) {
      return NextResponse.json(
        {
          pool: result.pool,
          symbols: result.symbols,
          mode,
          period: periodYears,
          items: result.items,
          error: 'upstream_error',
          message: result.items
            .map((it) => it.upstreamError)
            .filter(Boolean)
            .join('; '),
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': result.stale
          ? 'public, max-age=60'
          : 'public, max-age=43200, stale-while-revalidate=86400',
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[dividend-recovery-benchmark] unexpected route error', { pool: poolParam, symbols, err })
    return NextResponse.json(
      {
        pool: poolParam ?? 'popular-etf',
        symbols: symbols ?? POPULAR_ETF_POOL,
        mode,
        period: periodYears,
        items: [],
        error: 'upstream_error',
        message,
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
