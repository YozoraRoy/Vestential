import { NextResponse } from 'next/server'
import { migrate } from '@stock/database'
import { authorizeSync } from '@/lib/sync-auth'
import { refreshEtfRebalanceStatsSnapshot } from '@/lib/etf-rebalance-data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * ETF 換股歷史統計快照刷新（Issue #342）：週一至週五台北 16:00 收盤後由
 * GitHub Actions（sync-etf-rebalance-stats.yml）觸發。
 * 讀事件 → computeStats（逐檔抓 Yahoo 歷史價，耗時數秒至數十秒，僅允許在
 * 排程路徑執行）→ 寫入 etf_rebalance_stats_snapshot；GET /api/etf-rebalance
 * 只讀快照，不再即時計算。無歷史事件可算時不覆寫既有快照。
 */
export async function POST(req: Request) {
  if (!authorizeSync(req)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }
  try {
    await migrate()
    const t0 = Date.now()
    const result = await refreshEtfRebalanceStatsSnapshot()
    return NextResponse.json({
      success: true,
      written: result.written,
      hasStats: result.stats != null,
      eventCount: result.stats?.eventCount ?? null,
      computedAt: result.computedAt,
      durationMs: Date.now() - t0,
    })
  } catch (e) {
    console.error('[etf-rebalance-stats cron] failed:', e)
    return NextResponse.json({ success: false, error: String(e) }, { status: 500 })
  }
}
