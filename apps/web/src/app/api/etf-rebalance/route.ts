import { NextResponse } from 'next/server'
import { migrate } from '@stock/database'
import { getEtfRebalancePayload } from '@/lib/etf-rebalance-data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Issue #304（提案 #156）：ETF 換股事件衝擊預警（唯讀）。
 *
 * - 事件源＝etf_rebalance_events 人工事件表（指數公司／投信公告摘錄，附出處）；
 * - 資金流 estFlowTwd 為估算值（規模 × 權重），輸入未補錄時為 null（前端顯示 N/A）；
 * - 歷史統計以 Yahoo 還原收盤即時計算（程序內快取 6 小時），跨 ETF 依方向合併，
 *   n < 8 的窗口 mean/median 為 null（N/A）；主數字已扣來回交易成本 0.585%。
 * - GET /api/etf-rebalance
 */
export async function GET() {
  try {
    await migrate()
    const payload = await getEtfRebalancePayload()
    // 資料為人工建檔事件＋日頻統計，短時快取即可（Issue #342）；SWR 讓
    // 重複請求由 HTTP 快取吸收，背景重驗不阻塞訪客。
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600' },
    })
  } catch (error) {
    console.error('[API/etf-rebalance] Failed:', error)
    return NextResponse.json(
      { updatedAt: null, upcoming: [], recent: [], upcomingReviews: [], stats: null },
      { status: 200 },
    )
  }
}
