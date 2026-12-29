import { NextResponse } from 'next/server'
import { withApiAudit } from '@/lib/api-audit'
import { getCurrentUserFromCookies } from '../../../../../lib/auth'
import {
  consumeSiteAnalysisQuota, refundSiteAnalysisQuota, ANALYSIS_QUOTA_EXHAUSTED_MESSAGE,
} from '../../../../../lib/analysis-quota'
import { buildPortfolioSignals, buildSingleSignal } from '../../../../../lib/portfolio-signals-server'
import {
  runBatchSignalAi, runSignalAi,
  type BatchSignalAiResult, type SignalAiResult,
} from '../../../../../lib/portfolio-signal-ai'
import { reportServerError } from '../../../../../lib/server-alert'
import {
  isStaleDailyCache, shouldReuseDailyCache,
} from '../../../../../lib/portfolio-signal-daily-cache'
import {
  batchCacheKey, loadSignalAiCache, saveSignalAiCache, singleCacheKey,
} from '../../../../../lib/portfolio-signal-ai-cache-db'

export const runtime = 'nodejs'
export const maxDuration = 120

// 當日快取以 user_id＋標的/範圍 隔離（#449 DB 持久化，記憶體為降級備援）：
// 同一台北日只送一次 AI，重按回保存結果不重送不扣額度（force 亦然）；
// 重啟後同日仍重用 DB 結果；隔日標過期可重新分析。
// AI 失敗降級的確定性摘要不入 DB、不鎖定，同日可重試。
const cache = new Map<string, SignalAiResult>()
const batchCache = new Map<string, { result: BatchSignalAiResult; fingerprint: string }>()
const inFlight = new Set<number>()

/** 產生新結果後清掉非今日條目，避免記憶體快取無限成長。 */
function pruneDailyCache() {
  for (const [key, value] of cache) {
    if (isStaleDailyCache(value)) cache.delete(key)
  }
  for (const [key, value] of batchCache) {
    if (isStaleDailyCache(value.result)) batchCache.delete(key)
  }
}

/**
 * POST /api/portfolio/signals/analyze — AI 解讀。
 * 需登入；一般帳號全站共用每日 1 次、管理者無限（#436）。
 * 單檔：{ market: 'tw'|'us', symbol: string, force?: boolean }，計 1 次。
 * 一鍵全分析：{ mode: 'all', scope?: 'all'|'tw'|'us', force?: boolean }。
 * force 僅對非今日的舊結果有效；今日結果一律回當日快取、不重送 AI。
 *   全分析是一次合併 LLM 呼叫解讀該範圍全部持股（上限 20 檔、依權重取前段），
 *   因此固定計 1 次額度、不按檔數計；快取重看免費，AI 失敗降級並返還。
 */
export async function POST(req: Request) {
  return withApiAudit(req, '/api/portfolio/signals/analyze', () => handlePost(req))
}

async function handlePost(req: Request) {
  const user = await getCurrentUserFromCookies()
  if (!user) return NextResponse.json({ error: 'login required' }, { status: 401 })
  const body = await req.json().catch(() => null)
  return body?.mode === 'all' ? handleBatch(user, body) : handleSingle(user, body)
}

type AuthedUser = NonNullable<Awaited<ReturnType<typeof getCurrentUserFromCookies>>>

async function handleSingle(user: AuthedUser, body: Record<string, unknown> | null) {
  const market = body?.market === 'us' ? 'us' : body?.market === 'tw' ? 'tw' : null
  const symbol = typeof body?.symbol === 'string' ? body.symbol.trim().toUpperCase() : ''
  if (!market || !symbol) return NextResponse.json({ error: 'market 與 symbol 為必填' }, { status: 400 })

  const signal = await buildSingleSignal(market, symbol).catch(() => null)
  if (!signal) return NextResponse.json({ error: '找不到該持股，請先於持股總覽新增' }, { status: 404 })

  const cacheKey = `${user.id}:${market}:${symbol}`
  const dbKey = singleCacheKey(market, symbol)
  const cached =
    (await loadSignalAiCache<SignalAiResult>(user.id, dbKey))?.result ?? cache.get(cacheKey)
  if (shouldReuseDailyCache(cached)) {
    // 今日已分析：同日不重送 AI、不扣額度，force 也不例外
    return NextResponse.json({
      success: true, result: cached, cached: true, stale: false, dailyCache: true,
    })
  }
  if (cached && body?.force !== true && isStaleDailyCache(cached)) {
    // 非今日舊結果：免費重看並標過期，使用者按重新分析才送 AI
    return NextResponse.json({
      success: true, result: cached, cached: true, stale: true, dailyCache: false,
    })
  }
  if (inFlight.has(user.id)) {
    return NextResponse.json({ error: '已有 AI 分析進行中，請稍候' }, { status: 429 })
  }

  const quota = await consumeSiteAnalysisQuota(user)
  if (!quota.allowed) {
    return NextResponse.json({ error: ANALYSIS_QUOTA_EXHAUSTED_MESSAGE, quota }, { status: 429 })
  }

  inFlight.add(user.id)
  try {
    const result = await runSignalAi(signal)
    if (result.source === 'deterministic') {
      // AI 失敗降級：返還額度（管理者無限亦返還計數，保持用量正確）
      await refundSiteAnalysisQuota(user.id).catch(() => {})
    }
    pruneDailyCache()
    cache.set(cacheKey, result)
    await saveSignalAiCache(user.id, dbKey, result)
    return NextResponse.json({ success: true, result, cached: false, stale: false, quota })
  } catch (e) {
    await refundSiteAnalysisQuota(user.id).catch(() => {})
    void reportServerError({
      route: 'POST /api/portfolio/signals/analyze', status: 500,
      error: e instanceof Error ? e.message : e,
    })
    return NextResponse.json({ error: 'AI 分析失敗，額度已返還' }, { status: 500 })
  } finally {
    inFlight.delete(user.id)
  }
}

async function handleBatch(user: AuthedUser, body: Record<string, unknown>) {
  const scope = body.scope === 'tw' || body.scope === 'us' ? body.scope : 'all'
  const { signals } = await buildPortfolioSignals().catch(() => ({ signals: [] }))
  const scoped = scope === 'all' ? signals : signals.filter((s) => s.market === scope)
  if (scoped.length === 0) {
    // 無持股在呼叫 LLM 前擋下，不扣額度
    return NextResponse.json({ error: '此範圍尚無持股，無法全分析' }, { status: 400 })
  }
  const fingerprint = scoped.map((s) => `${s.market}:${s.symbol}`).sort().join(',')
  const cacheKey = `${user.id}:batch:${scope}`
  const dbKey = batchCacheKey(scope)
  const dbCached = await loadSignalAiCache<BatchSignalAiResult>(user.id, dbKey)
  const cached = dbCached
    ? { result: dbCached.result, fingerprint: dbCached.fingerprint ?? fingerprint }
    : batchCache.get(cacheKey)
  if (cached && shouldReuseDailyCache(cached.result)) {
    // 今日已全分析：同日不重送 AI、不扣額度，持股變動或 force 也不例外；
    // 新加入的持股可改用單檔解讀，全分析明日再更新。
    return NextResponse.json({
      success: true, result: cached.result, cached: true, stale: false, dailyCache: true,
    })
  }
  if (cached && body.force !== true && isStaleDailyCache(cached.result)) {
    return NextResponse.json({
      success: true, result: cached.result, cached: true, stale: true, dailyCache: false,
    })
  }
  if (inFlight.has(user.id)) {
    return NextResponse.json({ error: '已有 AI 分析進行中，請稍候' }, { status: 429 })
  }

  // 一次合併呼叫固定計 1 次（BATCH_QUOTA_COST），不按檔數計
  const quota = await consumeSiteAnalysisQuota(user)
  if (!quota.allowed) {
    return NextResponse.json({ error: ANALYSIS_QUOTA_EXHAUSTED_MESSAGE, quota }, { status: 429 })
  }

  inFlight.add(user.id)
  try {
    const result = await runBatchSignalAi(scoped)
    if (result.source === 'deterministic') {
      await refundSiteAnalysisQuota(user.id).catch(() => {})
    }
    pruneDailyCache()
    batchCache.set(cacheKey, { result, fingerprint })
    await saveSignalAiCache(user.id, dbKey, result, fingerprint)
    return NextResponse.json({ success: true, result, cached: false, stale: false, quota })
  } catch (e) {
    await refundSiteAnalysisQuota(user.id).catch(() => {})
    void reportServerError({
      route: 'POST /api/portfolio/signals/analyze (batch)', status: 500,
      error: e instanceof Error ? e.message : e,
    })
    return NextResponse.json({ error: 'AI 分析失敗，額度已返還' }, { status: 500 })
  } finally {
    inFlight.delete(user.id)
  }
}
