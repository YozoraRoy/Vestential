import { NextResponse } from 'next/server'
import { migrate } from '@stock/database'
import { getEtfRebalancePayloadWithTiming } from '@/lib/etf-rebalance-data'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

let migrateOncePromise: Promise<void> | null = null

/** Process 層級單例 migrate()，避免每次請求都對 Azure SQL Basic 執行 schema 檢查；失敗時重置允許重試。 */
function ensureMigratedOnce(): Promise<void> {
  if (!migrateOncePromise) {
    migrateOncePromise = migrate().catch((err) => {
      migrateOncePromise = null
      throw err
    })
  }
  return migrateOncePromise
}

/**
 * Issue #304（提案 #156）／Issue #342：ETF 換股事件衝擊預警（唯讀）。
 *
 * - 事件源＝etf_rebalance_events 人工事件表（指數公司／投信公告摘錄，附出處）；
 * - 歷史統計改走 SWR（無快取時背景暖機，不阻塞主回應）＋ Node 記憶體 5 分鐘 TTL 快取；
 * - GET /api/etf-rebalance
 */
export async function GET() {
  const t0 = Date.now()
  try {
    const tMig = Date.now()
    await ensureMigratedOnce()
    const migrateMs = Date.now() - tMig

    const { payload, cacheHit, timings } = await getEtfRebalancePayloadWithTiming()
    const totalMs = Date.now() - t0
    console.log(
      `[API/etf-rebalance] cache=${cacheHit ? 'hit' : 'miss'} migrateMs=${migrateMs} eventsMs=${timings.eventsMs} namesMs=${timings.namesMs} statsMs=${timings.statsMs} totalMs=${totalMs} hasStats=${payload.stats != null}`,
    )

    const headers = payload.stats
      ? { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600' }
      : { 'Cache-Control': 'public, s-maxage=10' }

    return NextResponse.json(payload, { headers })
  } catch (error) {
    console.error('[API/etf-rebalance] Failed:', error)
    return NextResponse.json(
      { updatedAt: null, upcoming: [], recent: [], upcomingReviews: [], stats: null },
      { status: 200 },
    )
  }
}
