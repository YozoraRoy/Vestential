import { NextResponse } from 'next/server'
import {
  getPortfolioRecords,
  getPortfolioRecordsByGuest,
  listPortfolioRecordsForSync,
  migrate,
  updatePortfolioSyncedPrice,
  type PortfolioRecord,
} from '@stock/database'
import { getCurrentUserFromCookies } from '../../../../lib/auth'
import { applyGuestCookie, getCurrentGuestFromCookies, newGuestUid } from '../../../../lib/guest'
import { authorizeSync } from '../../../../lib/sync-auth'
import { reportServerError } from '../../../../lib/server-alert'
import { isTwseTradingDay, taipeiTodayStr } from '../../../../lib/twse-calendar'
import {
  computePnL,
  syncPortfolioPrices,
  PORTFOLIO_SYNC_MAX_PER_REQUEST,
  PORTFOLIO_SYNC_MAX_PER_RUN,
  type SyncableHolding,
} from '../../../../lib/portfolio'
import {
  ensureTodayDividends,
  ensureYieldHistoryBackfill,
  type EnsureDividendsResult,
  type YieldBackfillResult,
} from '../../../../lib/twse-dividends'
import { measureStage, withStageDeadline } from '../../../../lib/sync-stage'
import { refreshExDividendSnapshot } from '../../../../lib/ex-dividend-cache'
import { parseSyncMarket, shouldRunTwStages } from '../../../../lib/portfolio-sync-scope'

/**
 * Issue #240：各階段時限（ms）。Cloudflare 回應上限約 100 秒，價格同步之後的
 * best-effort 階段（除息預告／殖利率回填）必須在預算內回應：逾時回降級結果，
 * 背景工作繼續、成果快取供下輪使用，不再拖垮整體回應觸發 524。
 */
const DIVIDENDS_STAGE_DEADLINE_MS = 30_000
const BACKFILL_STAGE_DEADLINE_MS = 45_000
const BACKFILL_OFFICIAL_TIMEOUT_MS = 20_000
const BACKFILL_WORK_DEADLINE_MS = 40_000

const DIVIDENDS_DEADLINE_FALLBACK: EnsureDividendsResult = {
  status: 'failed',
  fetched: 0,
  written: 0,
  skippedParse: 0,
  reason: 'deadline-exceeded',
}
const BACKFILL_DEADLINE_FALLBACK: YieldBackfillResult = {
  status: 'failed',
  years: [],
  fetchedDays: 0,
  written: 0,
  deleted: 0,
  officialOverrides: 0,
  cursor: null,
  reason: 'deadline-exceeded',
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type RouteFailureReason = 'quote' | 'resolve' | 'save'

interface FailedItem {
  id: number
  symbol: string
  reason: RouteFailureReason
}

function toHoldings(records: PortfolioRecord[]): SyncableHolding[] {
  return records
    .filter((r) => r.id != null)
    .map((r) => ({
      id: r.id!,
      market: r.market === 'us' ? 'us' : 'tw',
      symbol: r.symbol,
      shares: r.shares,
      cost: r.cost,
      // #44：股息欄已移除（寫入一律 0；DB 欄保留，舊值不讀）。
      dividend: 0,
    }))
}

function byId(records: PortfolioRecord[]): Map<number, PortfolioRecord> {
  const m = new Map<number, PortfolioRecord>()
  for (const r of records) if (r.id != null) m.set(r.id, r)
  return m
}

/**
 * Issue #33：持倉現價同步 API（單一路徑三分支，選邊註明）。
 *
 * 選邊：不另開 /sync/schedule，統一 POST /api/portfolio/sync，
 * 以 SYNC_TOKEN 有無分流——排程呼叫帶 Bearer Token 走全掃分支，
 * 手動按鈕靠 cookie（登入掃本人／訪客掃 guest_uid）。
 * 理由：排程與手動共用同一份 best-effort＋寫回邏輯，避免雙份實作漂移；
 * 權限以 authorizeSync（沿用 cycle-entry refresh 慣例）區隔。
 *
   * 回傳：{ success, scope, scanned, updated, failed[{symbol,reason}], syncedAt, rateLimited }
  * - 排程重跑冪等：直接蓋 current_price＋price_synced_at，以最後一次同步時間為準，不產生重複列；
  * - #44：手填股息欄已移除（全程不讀不寫 dividend，總報酬以裸價差重算）；
  * - #94：手動分支不再附殖利率參考（原回傳欄位已下架，同步不再打 Yahoo quoteSummary）；
  * - #35：排程／手動皆順帶更新當年除息快取（ensureTodayDividends，缺檔才抓；回傳 dividends{status,...}）；
  * - #44／#95：同步鈕／排程順帶觸發殖利率歷史回填（ensureYieldHistoryBackfill，#95 起改 6 年窗
  *   `(Y-5)-01..本月`＋月粒度 TWT49U＋官方 `t187ap45_L` 覆寫，每輪封頂 6 個月，best-effort）；
  * - Yahoo 限流：記 console log＋reportServerError（#24 通道 30 分鐘同 key 去重＝告警節流），其餘持倉照常完成。
 */
export async function POST(req: Request) {
  try {
    await migrate()

    // ── 分支 1：排程（SYNC_TOKEN）全掃：登入戶＋訪客（guest_uid）皆含 ──
    if (authorizeSync(req)) {
      const today = taipeiTodayStr()
      // #466：美股專用同步（body market=us）不受台股休市擋、只掃美股、不跑台股階段。
      const syncMarket = parseSyncMarket(await req.json().catch(() => null))
      if (syncMarket === 'all' && !isTwseTradingDay(today)) {
        return NextResponse.json({
          success: true,
          scope: 'schedule',
          skipped: true,
          reason: 'non-trading-day',
          date: today,
        })
      }
      const targets: SyncableHolding[] = []
      const PAGE = 200
      for (let offset = 0; offset < PORTFOLIO_SYNC_MAX_PER_RUN; offset += PAGE) {
        const page = await listPortfolioRecordsForSync(PAGE, offset)
        if (page.length === 0) break
        for (const t of page) {
          if (syncMarket === 'us' && t.market !== 'us') continue
          targets.push({
            id: t.id,
            market: t.market === 'us' ? 'us' : 'tw',
            symbol: t.symbol,
            shares: t.shares,
            cost: t.cost,
            // #44：股息欄已移除（寫入一律 0；DB 欄保留，舊值不讀）。
            dividend: 0,
          })
        }
        if (page.length < PAGE) break
      }
      const syncStartedAt = Date.now()
      // #94：同步只同步現價（不再逐檔抓 Yahoo quoteSummary 殖利率參考）。
      const result = await syncPortfolioPrices(targets)
      const failed: FailedItem[] = result.failed.map((f) => ({ ...f }))
      let written = 0
      const targetById = new Map(targets.map((t) => [t.id, t]))
      for (const u of result.updated) {
        const base = targetById.get(u.id)
        if (!base) continue
        // #44：裸價差重算（不再讀舊 dividend 值）。
        const pnl = computePnL({ market: base.market, shares: base.shares, cost: base.cost, currentPrice: u.price })
        const ok = await updatePortfolioSyncedPrice(u.id, {
          currentPrice: u.price,
          marketValue: pnl.marketValue,
          unrealizedPnl: pnl.unrealizedPnl,
          unrealizedPnlPct: pnl.unrealizedPnlPct,
          totalReturn: pnl.totalReturn,
          totalReturnPct: pnl.totalReturnPct,
          syncedAt: result.syncedAt,
        })
        if (ok) written++
        else failed.push({ id: u.id, symbol: u.symbol, reason: 'save' })
      }
      if (result.rateLimited) {
        console.error(`[PortfolioSync/schedule] Yahoo rate limited: scanned=${targets.length} written=${written} failed=${failed.length}`)
        void reportServerError({ route: 'POST /api/portfolio/sync (schedule)', status: 429, error: `Yahoo rate limited during scheduled sync (scanned ${targets.length})` })
      }
      const pricesMs = Date.now() - syncStartedAt
      // #35：排程順帶更新當年除息快取（缺檔才抓；best-effort，不擋現價同步主流程）。
      // #44／#95：順帶觸發殖利率歷史回填（6 年窗、月粒度、每輪封頂 6 個月，best-effort）。
      // Issue #240：兩階段皆設時限＋量測，回應新增 timings（additive，既有欄位不變）。
      const runTw = shouldRunTwStages(syncMarket)
      const divStage = runTw
        ? await measureStage(() =>
            withStageDeadline(
              ensureTodayDividends(today, { deadlineMs: DIVIDENDS_STAGE_DEADLINE_MS }),
              DIVIDENDS_STAGE_DEADLINE_MS,
              DIVIDENDS_DEADLINE_FALLBACK,
              () => console.warn('[PortfolioSync/schedule] dividends stage deadline exceeded'),
            ),
          )
        : { ms: 0, value: { value: { status: 'skipped', fetched: 0, written: 0, skippedParse: 0, reason: 'us-only' } as unknown as EnsureDividendsResult } }
      const backfillStage = runTw
        ? await measureStage(() =>
            withStageDeadline(
              ensureYieldHistoryBackfill(today, {
                officialTimeoutMs: BACKFILL_OFFICIAL_TIMEOUT_MS,
                deadlineMs: BACKFILL_WORK_DEADLINE_MS,
              }),
              BACKFILL_STAGE_DEADLINE_MS,
              BACKFILL_DEADLINE_FALLBACK,
              () => console.warn('[PortfolioSync/schedule] yield backfill stage deadline exceeded'),
            ),
          )
        : { ms: 0, value: { value: { ...BACKFILL_DEADLINE_FALLBACK, reason: 'us-only' } } }
      // #336：若除息資料剛更新，主動預熱並翻新 /api/ex-dividend 快照（best-effort，受 15s 時限保護）
      if (divStage.value.value.status === 'updated') {
        await withStageDeadline(
          refreshExDividendSnapshot(today, 15_000).catch((err) => {
            console.warn('[PortfolioSync/schedule] ex-dividend snapshot prewarm failed:', (err as Error)?.message || err)
          }),
          15_000,
          undefined,
          () => console.warn('[PortfolioSync/schedule] ex-dividend snapshot prewarm deadline exceeded'),
        )
      }
      return NextResponse.json({
        success: true,
        scope: 'schedule',
        market: syncMarket,
        scanned: targets.length,
        updated: written,
        failed,
        syncedAt: result.syncedAt,
        rateLimited: result.rateLimited,
        dividends: divStage.value.value,
        yieldBackfill: backfillStage.value.value,
        timings: {
          pricesMs,
          dividendsMs: divStage.ms,
          yieldBackfillMs: backfillStage.ms,
          totalMs: Date.now() - syncStartedAt,
        },
      })
    }

    // ── 分支 2/3：手動（登入掃本人／訪客掃 guest_uid），只同步現價 ──
    const user = await getCurrentUserFromCookies()
    let records: PortfolioRecord[]
    let scope: 'user' | 'guest'
    let guestUid: string | null = null
    let createdGuest = false
    if (user) {
      scope = 'user'
      records = await getPortfolioRecords(user.id, PORTFOLIO_SYNC_MAX_PER_REQUEST)
    } else {
      scope = 'guest'
      guestUid = await getCurrentGuestFromCookies()
      if (!guestUid) {
        guestUid = newGuestUid()
        createdGuest = true
      }
      records = await getPortfolioRecordsByGuest(guestUid, PORTFOLIO_SYNC_MAX_PER_REQUEST)
    }

    const holdings = toHoldings(records)
    const recordById = byId(records)
    const syncStartedAt = Date.now()
    const result = await syncPortfolioPrices(holdings)
    const failed: FailedItem[] = result.failed.map((f) => ({ ...f }))
    let written = 0
    for (const u of result.updated) {
      const base = recordById.get(u.id)
      if (!base) continue
      // #44：裸價差重算（不再讀舊 dividend 值）。
      const pnl = computePnL({ market: base.market, shares: base.shares, cost: base.cost, currentPrice: u.price })
      const ok = await updatePortfolioSyncedPrice(u.id, {
        currentPrice: u.price,
        marketValue: pnl.marketValue,
        unrealizedPnl: pnl.unrealizedPnl,
        unrealizedPnlPct: pnl.unrealizedPnlPct,
        totalReturn: pnl.totalReturn,
        totalReturnPct: pnl.totalReturnPct,
        syncedAt: result.syncedAt,
      })
      if (ok) written++
      else failed.push({ id: u.id, symbol: u.symbol, reason: 'save' })
    }
    if (result.rateLimited) {
      console.error(`[PortfolioSync/${scope}] Yahoo rate limited: scanned=${holdings.length} written=${written} failed=${failed.length}`)
      void reportServerError({ route: 'POST /api/portfolio/sync', status: 429, error: `Yahoo rate limited during manual sync (scanned ${holdings.length})` })
    }
    const pricesMs = Date.now() - syncStartedAt
    // #35：同步鈕順帶更新當年除息快取（缺檔才抓；best-effort，不擋主流程）。
    // #44／#95：順帶觸發殖利率歷史回填（6 年窗、月粒度、每輪封頂 6 個月，best-effort）。
    // Issue #240：同排程分支，兩階段設時限＋量測，回應新增 timings。
    const today = taipeiTodayStr()
    const divStage = await measureStage(() =>
      withStageDeadline(
        ensureTodayDividends(today, { deadlineMs: DIVIDENDS_STAGE_DEADLINE_MS }),
        DIVIDENDS_STAGE_DEADLINE_MS,
        DIVIDENDS_DEADLINE_FALLBACK,
        () => console.warn(`[PortfolioSync/${scope}] dividends stage deadline exceeded`),
      ),
    )
    const backfillStage = await measureStage(() =>
      withStageDeadline(
        ensureYieldHistoryBackfill(today, {
          officialTimeoutMs: BACKFILL_OFFICIAL_TIMEOUT_MS,
          deadlineMs: BACKFILL_WORK_DEADLINE_MS,
        }),
        BACKFILL_STAGE_DEADLINE_MS,
        BACKFILL_DEADLINE_FALLBACK,
        () => console.warn(`[PortfolioSync/${scope}] yield backfill stage deadline exceeded`),
      ),
    )
    const res = NextResponse.json({
      success: true,
      scope,
      scanned: holdings.length,
      updated: written,
      failed,
      syncedAt: result.syncedAt,
      rateLimited: result.rateLimited,
      dividends: divStage.value.value,
      yieldBackfill: backfillStage.value.value,
      timings: {
        pricesMs,
        dividendsMs: divStage.ms,
        yieldBackfillMs: backfillStage.ms,
        totalMs: Date.now() - syncStartedAt,
      },
    })
    if (createdGuest && guestUid) await applyGuestCookie(res, guestUid)
    return res
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'sync failed'
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}
