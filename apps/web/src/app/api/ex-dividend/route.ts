import { NextResponse, type NextRequest } from 'next/server'
import {
  getExDividendWithSwr,
  type ExDividendItem,
  type ExDividendTrackingItem,
} from '@/lib/ex-dividend-cache'
import { authorizeSync } from '@/lib/sync-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export type { ExDividendItem, ExDividendTrackingItem }

const CACHE_HEADERS = {
  'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600',
}
const DEGRADED_CACHE_HEADERS = {
  'Cache-Control': 'public, s-maxage=60',
}

/**
 * Issue #67 / #123 / #305：未來 30 天上市＋ETF 除權息清單＋每檔填息統計＋進度追蹤。
 *
 * - GET：公開唯讀入口，走 in-memory SWR + single-flight + DB 快照（agent_settings）。
 *   `?refresh=1` 僅在帶合法 SYNC_TOKEN 時允許強制重算，無 token 請求一律走 SWR 不得穿透快取。
 * - POST：供部署／排程主動預熱與同步刷新，強制驗證 SYNC_TOKEN（未授權回 401）。
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const refreshRequested = searchParams.get('refresh') === '1' || searchParams.get('refresh') === 'true'
    const forceRefresh = refreshRequested && authorizeSync(req)

    const result = await getExDividendWithSwr({ forceRefresh })

    const headers = forceRefresh
      ? { 'Cache-Control': 'no-store' }
      : (result.payload.degraded || result.stale ? DEGRADED_CACHE_HEADERS : CACHE_HEADERS)

    return NextResponse.json(
      {
        ...result.payload,
        from_cache: result.fromCache,
        stale: result.stale,
      },
      { headers },
    )
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'ex-dividend read failed'
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  if (!authorizeSync(req)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await getExDividendWithSwr({ forceRefresh: true })
    return NextResponse.json({
      ...result.payload,
      from_cache: result.fromCache,
      stale: result.stale,
    })
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'ex-dividend prewarm failed'
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}
