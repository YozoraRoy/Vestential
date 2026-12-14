import { NextResponse } from 'next/server'
import { isTaiwanSymbol, normalizeTaiwanSymbol } from '@/lib/taiwan-symbol'
import { getDividendRecovery } from '@/lib/dividend-recovery-data'
import type { FillMode } from '@/lib/fill-dividend-recovery'

export const runtime = 'nodejs'

/**
 * GET /api/dividend-recovery?symbol=00878&mode=close|high&period=3y|5y|6y
 * （#339，Spec #338：填息回測統計核心擴充；#340：年限擴充至 10 年）
 * 與 /api/stocks/[symbol]/dividend-recovery 相同回傳結構（完全相容舊版
 * 前端呼叫），摘要內含 distribution（P25／中位數／P75）、
 * conditionalProbabilities（30／60／90 天條件機率）與進行中事件進度
 * （ongoingCount／latestOngoing）。
 * - 不配息標的（#328，如 009816）回傳 grade: 'non_distributing'，
 *   distribution／fillRate 全為 null，不以填息統計呈現。
 * - 真實無配息紀錄 → 200 空摘要（grade: 'insufficient'）。
 * - 上游失敗且有 last-good 快取 → 200（stale: true）。
 * - 上游失敗且無快取 → 503 upstream_error。
 */
export async function GET(req: Request) {
  const searchParams = new URL(req.url).searchParams
  const symbol = normalizeTaiwanSymbol((searchParams.get('symbol') ?? '').replace(/\.(TW|TWO)$/i, ''))
  if (!symbol || !isTaiwanSymbol(symbol)) {
    return NextResponse.json({ error: 'invalid symbol' }, { status: 400 })
  }
  const modeParam = searchParams.get('mode')
  const mode: FillMode = modeParam === 'high' ? 'high' : 'close'
  const periodParam = searchParams.get('period')
  const periodYears = periodParam === '3y' ? 3 : periodParam === '6y' || periodParam === '10y' ? 6 : 5

  try {
    const result = await getDividendRecovery(symbol, mode, periodYears)
    if (result.upstreamError) {
      return NextResponse.json(
        {
          symbol,
          mode,
          period: periodYears,
          summary: null,
          error: 'upstream_error',
          message: result.upstreamError,
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': result.stale ? 'public, max-age=60' : 'public, max-age=3600',
      },
    })
  } catch (err) {
    console.error('[dividend-recovery] unexpected route error', { symbol, mode, periodYears, err })
    return NextResponse.json(
      { symbol, mode, period: periodYears, summary: null, error: 'upstream_error' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
