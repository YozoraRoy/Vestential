import { NextResponse } from 'next/server'
import { isTaiwanSymbol, normalizeTaiwanSymbol } from '@/lib/taiwan-symbol'
import { getTdccChips } from '@/lib/tdcc-chips-data'

export const runtime = 'nodejs'

/**
 * GET /api/stocks/[symbol]/tdcc-chips?weeks=12
 * （Issue #292；規格 #291 原寫 /api/stock/ 單數，依站上既有慣例採複數 /api/stocks/）
 * 集保籌碼雷達：最新週 metrics（大戶比／散戶比／Δ／streak／四象限）＋週序列 history。
 * 無資料 → 200 空結果（metrics: null），不 500。
 */
export async function GET(req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol: rawParam } = await params
  const symbol = normalizeTaiwanSymbol((rawParam ?? '').replace(/\.(TW|TWO)$/i, ''))
  if (!symbol || !isTaiwanSymbol(symbol)) {
    return NextResponse.json({ error: 'invalid symbol' }, { status: 400 })
  }
  const weeksParam = Number(new URL(req.url).searchParams.get('weeks'))
  const weeks = Number.isFinite(weeksParam) && weeksParam > 0 ? Math.min(24, Math.floor(weeksParam)) : 12

  const result = await getTdccChips(symbol, weeks).catch(() => null)
  if (!result || result.weekCount === 0) {
    return NextResponse.json(
      { symbol, weeks, metrics: null, history: [] },
      { status: 200, headers: { 'Cache-Control': 'public, max-age=300' } },
    )
  }
  return NextResponse.json(
    {
      symbol,
      weeks,
      metrics: {
        ...result.latest,
        bigHolderStreak: result.bigHolderStreak,
        quadrant: result.quadrant,
        weekCount: result.weekCount,
        isSufficientData: result.isSufficientData,
        dataStatus: result.dataStatus,
        alertLight: result.alertLight,
      },
      history: result.history,
    },
    { headers: { 'Cache-Control': 'public, max-age=3600' } },
  )
}
