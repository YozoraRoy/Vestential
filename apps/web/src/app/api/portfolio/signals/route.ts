import { NextResponse } from 'next/server'
import { withApiAudit } from '@/lib/api-audit'
import { buildPortfolioSignals } from '../../../../lib/portfolio-signals-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /api/portfolio/signals — 確定性持股訊號（零 LLM、不扣額度；登入/guest 皆可）。 */
export async function GET(req: Request) {
  return withApiAudit(req, '/api/portfolio/signals', async () => {
    try {
      const { signals, userId } = await buildPortfolioSignals()
      return NextResponse.json({
        success: true,
        asOf: new Date().toISOString(),
        loggedIn: userId != null,
        signals,
        disclaimer: '歷史估值參考區間非分析師目標價；本頁為客觀狀態檢視，非投資建議。資料來源：Yahoo Finance、TWSE BWIBBU（上市台股近 18 個月）。',
      })
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : '持股訊號載入失敗' },
        { status: 500 },
      )
    }
  })
}
