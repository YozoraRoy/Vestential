import { NextResponse } from 'next/server'
import { isTaiwanSymbol, normalizeTaiwanSymbol } from '@/lib/taiwan-symbol'
import { getDividendRecovery } from '@/lib/dividend-recovery-data'
import type { FillMode } from '@/lib/fill-dividend-recovery'

export const runtime = 'nodejs'

/**
 * GET /api/stocks/[symbol]/dividend-recovery?mode=close|high（Issue #249）
 * 填息力評分卡資料：歷次除息填息明細＋三維評分摘要。
 * 無配息／無歷史資料 → 200 空摘要（graceful），不觸發 LLM。
 */
export async function GET(req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol: rawParam } = await params
  const symbol = normalizeTaiwanSymbol((rawParam ?? '').replace(/\.(TW|TWO)$/i, ''))
  if (!symbol || !isTaiwanSymbol(symbol)) {
    return NextResponse.json({ error: 'invalid symbol' }, { status: 400 })
  }
  const modeParam = new URL(req.url).searchParams.get('mode')
  const mode: FillMode = modeParam === 'high' ? 'high' : 'close'

  const result = await getDividendRecovery(symbol, mode).catch(() => null)
  if (!result) {
    return NextResponse.json(
      { symbol, mode, summary: null, error: 'data unavailable' },
      { status: 200, headers: { 'Cache-Control': 'public, max-age=300' } },
    )
  }
  return NextResponse.json(result, {
    headers: { 'Cache-Control': 'public, max-age=3600' },
  })
}
