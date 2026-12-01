import { NextResponse, type NextRequest } from 'next/server'
import { migrate } from '@stock/database'
import { getValuationBandData } from '@/lib/valuation/band-data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * 估值帶 API（Issue #234 起組裝邏輯抽至 lib/valuation/band-data.ts，
 * 與 SSR 個股頁 /stock/[symbol] 共用；本 route 只負責 HTTP 對應）。
 */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ symbol: string }> },
) {
  try {
    const { symbol: rawParam } = await context.params
    const cleanSymbol = decodeURIComponent(rawParam ?? '')
      .trim()
      .toUpperCase()
      .replace(/\.(TW|TWO)$/i, '')

    if (!cleanSymbol || !/^[A-Z0-9]{1,8}$/.test(cleanSymbol)) {
      return NextResponse.json({ error: 'Invalid symbol' }, { status: 400 })
    }

    await migrate()
    const data = await getValuationBandData(cleanSymbol)

    if (data.kind === 'etf') {
      return NextResponse.json({
        success: true,
        isEtf: true,
        symbol: data.symbol,
        name: data.name,
        updatedAt: new Date().toISOString(),
      })
    }
    if (data.kind === 'notfound') {
      return NextResponse.json({ error: 'Symbol not found or no price history' }, { status: 404 })
    }
    if (data.kind === 'insufficient') {
      return NextResponse.json({ error: 'Insufficient price history for valuation band' }, { status: 422 })
    }

    const { band } = data
    // 抽樣至多 160 點供前端 SVG 繪製，維持輕量
    const step = Math.max(1, Math.floor(band.series.length / 160))
    const sampledSeries = band.series.filter((_, i) => i % step === 0 || i === band.series.length - 1)

    return NextResponse.json({
      success: true,
      isEtf: false,
      symbol: data.symbol,
      name: data.name,
      ...band,
      series: sampledSeries,
      source: data.isTw ? 'TWSE BWIBBU + Yahoo Finance' : 'Yahoo Finance',
      updatedAt: new Date().toISOString(),
    })
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'valuation band failed'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
