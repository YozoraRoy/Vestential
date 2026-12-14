import { NextResponse } from 'next/server'
import { isTaiwanSymbol, normalizeTaiwanSymbol } from '@/lib/taiwan-symbol'
import { getDividendRecovery } from '@/lib/dividend-recovery-data'
import type { FillMode } from '@/lib/fill-dividend-recovery'

export const runtime = 'nodejs'

/**
 * GET /api/stocks/[symbol]/dividend-recovery?mode=close|high&period=3y|5y|6y
 * （Issue #249；period 與三態／回撤／進度欄位為 #276；#318 區分上游失敗與資料不足；
 *  #340 年限擴充至 10 年，與 /api/dividend-recovery 一致）
 * 填息力評分卡資料：歷次除息填息明細＋三維評分摘要。
 * - 真實無配息紀錄 → 200 空摘要（grade: 'insufficient'）。
 * - 上游（DB／Yahoo）失敗且有 last-good 快取 → 200（stale: true）。
 * - 上游失敗且無快取 → 503 upstream_error（不再偽裝成資料不足）。
 */
export async function GET(req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol: rawParam } = await params
  const symbol = normalizeTaiwanSymbol((rawParam ?? '').replace(/\.(TW|TWO)$/i, ''))
  if (!symbol || !isTaiwanSymbol(symbol)) {
    return NextResponse.json({ error: 'invalid symbol' }, { status: 400 })
  }
  const searchParams = new URL(req.url).searchParams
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
