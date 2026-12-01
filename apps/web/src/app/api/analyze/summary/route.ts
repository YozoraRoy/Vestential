import { NextRequest, NextResponse } from 'next/server'
import { migrate } from '@stock/database'
import { getPublicAnalysisSummary } from '@/lib/analysis-summary'
import { isTaiwanSymbol, normalizeTaiwanSymbol } from '@/lib/taiwan-symbol'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * AI 分析公開摘要（Issue #232）：未登入可讀。
 * 只讀已儲存的分析紀錄組裝摘要，絕不觸發 LLM 生成（成本護欄）。
 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('symbol') ?? ''
  const symbol = normalizeTaiwanSymbol(raw.replace(/\.(TW|TWO)$/i, ''))
  if (!symbol || !isTaiwanSymbol(symbol)) {
    return NextResponse.json({ success: false, error: 'invalid symbol' }, { status: 400 })
  }
  await migrate()
  const summary = await getPublicAnalysisSummary(symbol)
  if (!summary) {
    return NextResponse.json({ success: false, error: 'no analysis yet' }, { status: 404 })
  }
  return NextResponse.json(
    { success: true, summary },
    { headers: { 'Cache-Control': 'public, max-age=300' } },
  )
}
