import { NextResponse } from 'next/server'
import { withApiAudit } from '@/lib/api-audit'
import { getCurrentUserFromCookies } from '../../../../../lib/auth'
import {
  consumeSiteAnalysisQuota, refundSiteAnalysisQuota, ANALYSIS_QUOTA_EXHAUSTED_MESSAGE,
} from '../../../../../lib/analysis-quota'
import { buildSingleSignal } from '../../../../../lib/portfolio-signals-server'
import { runSignalAi, type SignalAiResult } from '../../../../../lib/portfolio-signal-ai'
import { reportServerError } from '../../../../../lib/server-alert'

export const runtime = 'nodejs'
export const maxDuration = 120

// 快取以 user_id＋symbol 隔離（記憶體；7 天或價格變動 >10% 標過期，仍可重看不扣額度）
const cache = new Map<string, SignalAiResult>()
const inFlight = new Set<number>()

/**
 * POST /api/portfolio/signals/analyze — 單檔 AI 解讀。
 * 需登入；一般帳號全站共用每日 1 次、管理者無限（#436）。
 * body: { market: 'tw'|'us', symbol: string, force?: boolean }
 */
export async function POST(req: Request) {
  return withApiAudit(req, '/api/portfolio/signals/analyze', () => handlePost(req))
}

async function handlePost(req: Request) {
  const user = await getCurrentUserFromCookies()
  if (!user) return NextResponse.json({ error: 'login required' }, { status: 401 })
  const body = await req.json().catch(() => null)
  const market = body?.market === 'us' ? 'us' : body?.market === 'tw' ? 'tw' : null
  const symbol = typeof body?.symbol === 'string' ? body.symbol.trim().toUpperCase() : ''
  if (!market || !symbol) return NextResponse.json({ error: 'market 與 symbol 為必填' }, { status: 400 })
  if (inFlight.has(user.id)) {
    return NextResponse.json({ error: '已有 AI 分析進行中，請稍候' }, { status: 429 })
  }

  const signal = await buildSingleSignal(market, symbol).catch(() => null)
  if (!signal) return NextResponse.json({ error: '找不到該持股，請先於持股總覽新增' }, { status: 404 })

  const cacheKey = `${user.id}:${market}:${symbol}`
  const cached = cache.get(cacheKey)
  if (cached && body?.force !== true) {
    const ageDays = (Date.now() - new Date(cached.generatedAt).getTime()) / 86_400_000
    const priceMoved = cached.priceAtGeneration > 0
      ? Math.abs(signal.currentPrice - cached.priceAtGeneration) / cached.priceAtGeneration > 0.1
      : false
    return NextResponse.json({
      success: true, result: cached, cached: true, stale: ageDays > 7 || priceMoved,
    })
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
    cache.set(cacheKey, result)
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
