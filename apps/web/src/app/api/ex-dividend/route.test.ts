import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  migrate: vi.fn(async () => {}),
  getAgentSetting: vi.fn(),
  setAgentSetting: vi.fn(async () => true),
  getTwseDividendsByYear: vi.fn(),
  getBatchQuotes: vi.fn(),
  getHistory: vi.fn(),
  resolveServerStockNames: vi.fn(async () => ({})),
  getDividendsCacheInfo: vi.fn(async () => ({ cacheAsOf: '2026-12-04', isTradingDay: true })),
  taipeiTodayStr: vi.fn(() => '2026-12-04'),
  getLastCompletedTradingDay: vi.fn(() => '2026-12-04'),
  isTwseTradingDay: vi.fn(() => true),
  alertExDividendFetchFailed: vi.fn(async () => {}),
  alertExLastBuyCountdown: vi.fn(async () => {}),
  alertFillCompleted: vi.fn(async () => {}),
  reportServerError: vi.fn(async () => {}),
}))

vi.mock('@stock/database', () => ({
  migrate: mocks.migrate,
  getAgentSetting: mocks.getAgentSetting,
  setAgentSetting: mocks.setAgentSetting,
  getTwseDividendsByYear: mocks.getTwseDividendsByYear,
}))

vi.mock('@stock/market-data', () => ({
  registry: {
    get: () => ({
      getBatchQuotes: mocks.getBatchQuotes,
      getHistory: mocks.getHistory,
    }),
  },
}))

vi.mock('@/lib/stock-names-server', () => ({
  resolveServerStockNames: mocks.resolveServerStockNames,
}))

vi.mock('@/lib/twse-dividends', () => ({
  getDividendsCacheInfo: mocks.getDividendsCacheInfo,
}))

vi.mock('@/lib/twse-calendar', () => ({
  taipeiTodayStr: mocks.taipeiTodayStr,
  getLastCompletedTradingDay: mocks.getLastCompletedTradingDay,
  isTwseTradingDay: mocks.isTwseTradingDay,
}))

vi.mock('@/lib/ex-dividend-alerts', () => ({
  alertExDividendFetchFailed: mocks.alertExDividendFetchFailed,
  alertExLastBuyCountdown: mocks.alertExLastBuyCountdown,
  alertFillCompleted: mocks.alertFillCompleted,
}))

vi.mock('@/lib/server-alert', () => ({
  reportServerError: mocks.reportServerError,
}))

import {
  EX_DIVIDEND_CACHE_TTL_MS,
  EX_DIVIDEND_SNAPSHOT_KEY,
  getExDividendWithSwr,
  resetExDividendCacheForTests,
} from '@/lib/ex-dividend-cache'
import { GET, POST } from './route'

const VALID_TOKEN = 'test-sync-token-1234567890'

describe('Issue #305 /api/ex-dividend SWR + DB snapshot + single-flight + SYNC_TOKEN', () => {
  const originalSyncToken = process.env.SYNC_TOKEN

  beforeEach(() => {
    vi.clearAllMocks()
    resetExDividendCacheForTests()
    process.env.SYNC_TOKEN = VALID_TOKEN

    mocks.getAgentSetting.mockResolvedValue(null)
    mocks.getTwseDividendsByYear.mockResolvedValue([
      { symbol: '2330', ex_date: '2026-12-10', cash_dividend: 4.0, prev_close: 1000 },
    ])
    mocks.getBatchQuotes.mockResolvedValue([
      { symbol: '2330.TW', quoteType: 'EQUITY', name: '台積電' },
    ])
    mocks.getHistory.mockResolvedValue([
      { timestamp: Date.parse('2026-12-03T05:30:00Z'), close: 1020 },
    ])
  })

  afterEach(() => {
    if (originalSyncToken === undefined) {
      delete process.env.SYNC_TOKEN
    } else {
      process.env.SYNC_TOKEN = originalSyncToken
    }
  })

  it('無 DB 快照首次冷啟動：計算並持久化快照至 agent_settings', async () => {
    const req = new NextRequest('http://localhost/api/ex-dividend')
    const res = await GET(req)
    expect(res.status).toBe(200)
    const json = await res.json()

    expect(json.success).toBe(true)
    expect(json.from_cache).toBe(false)
    expect(json.stale).toBe(false)
    expect(json.items).toHaveLength(1)
    expect(mocks.setAgentSetting).toHaveBeenCalledTimes(1)
    expect(mocks.setAgentSetting).toHaveBeenCalledWith(
      expect.objectContaining({ key: EX_DIVIDEND_SNAPSHOT_KEY, category: 'cache' }),
    )
  })

  it('重啟後有過期或跨日 DB 快照：秒回舊快照、不觸發告警、並於背景 single-flight 刷新', async () => {
    const staleCachedAt = Date.now() - EX_DIVIDEND_CACHE_TTL_MS - 60_000
    const dbSnapshot = {
      cachedAt: staleCachedAt,
      date: '2026-12-03',
      payload: {
        success: true,
        today: '2026-12-03',
        window_end: '2027-01-02',
        cache_as_of: '2026-12-03',
        is_trading_day: true,
        degraded: true,
        degraded_reason: 'stale-cache',
        notice: 'test',
        source: 'test',
        coverage: [],
        truncated: false,
        total: 1,
        tracking_items: [],
        items: [{ symbol: '0056', ex_date: '2026-12-09', cash_dividend: 1.0 }],
        cached_at: new Date(staleCachedAt).toISOString(),
      },
    }
    mocks.getAgentSetting.mockResolvedValue(JSON.stringify(dbSnapshot))

    // 讓背景刷新可控地延後完成，驗證同時併發請求不會重複打 Yahoo Finance
    let releaseBatch!: (val: unknown[]) => void
    const batchDeferred = new Promise<unknown[]>((resolve) => {
      releaseBatch = resolve
    })
    mocks.getBatchQuotes.mockImplementation(() => batchDeferred)

    const [res1, res2] = await Promise.all([
      GET(new NextRequest('http://localhost/api/ex-dividend')),
      GET(new NextRequest('http://localhost/api/ex-dividend')),
    ])

    const j1 = await res1.json()
    const j2 = await res2.json()

    expect(j1.from_cache).toBe(true)
    expect(j1.stale).toBe(true)
    expect(j1.items[0].symbol).toBe('0056')
    expect(j2.from_cache).toBe(true)
    expect(j2.stale).toBe(true)

    // 重啟讀取舊快照期間不應觸發告警
    expect(mocks.alertExDividendFetchFailed).not.toHaveBeenCalled()
    // single-flight：兩個併發請求只觸發一次背景重算
    await vi.waitFor(() => {
      expect(mocks.getBatchQuotes).toHaveBeenCalledTimes(1)
    })

    releaseBatch([{ symbol: '2330.TW', quoteType: 'EQUITY', name: '台積電' }])
    await vi.waitFor(() => {
      expect(mocks.setAgentSetting).toHaveBeenCalledTimes(1)
    })

    // 背景刷新完成後，下一次請求拿到最新快照
    const res3 = await GET(new NextRequest('http://localhost/api/ex-dividend'))
    const j3 = await res3.json()
    expect(j3.from_cache).toBe(true)
    expect(j3.stale).toBe(false)
    expect(j3.items[0].symbol).toBe('2330')
  })

  it('SWR 背景刷新失敗時：保留既有可用快照不被覆蓋', async () => {
    const staleCachedAt = Date.now() - EX_DIVIDEND_CACHE_TTL_MS - 10_000
    const dbSnapshot = {
      cachedAt: staleCachedAt,
      date: '2026-12-04',
      payload: {
        success: true,
        today: '2026-12-04',
        window_end: '2027-01-03',
        cache_as_of: '2026-12-04',
        is_trading_day: true,
        degraded: false,
        degraded_reason: null,
        notice: 'test',
        source: 'test',
        coverage: [],
        truncated: false,
        total: 1,
        tracking_items: [],
        items: [{ symbol: '0050', ex_date: '2026-12-15', cash_dividend: 2.0 }],
        cached_at: new Date(staleCachedAt).toISOString(),
      },
    }
    mocks.getAgentSetting.mockResolvedValue(JSON.stringify(dbSnapshot))
    // 模擬計算階段中斷拋錯
    mocks.getDividendsCacheInfo.mockRejectedValueOnce(new Error('DB transient error'))

    const res1 = await GET(new NextRequest('http://localhost/api/ex-dividend'))
    const j1 = await res1.json()
    expect(j1.items[0].symbol).toBe('0050')

    await new Promise((r) => setTimeout(r, 30))

    const res2 = await GET(new NextRequest('http://localhost/api/ex-dividend'))
    const j2 = await res2.json()
    expect(res2.status).toBe(200)
    expect(j2.items[0].symbol).toBe('0050')
  })

  it('快取穿透防護：無 SYNC_TOKEN 呼叫 POST 回 401；無 token 帶 ?refresh=1 不得打穿快取', async () => {
    // 先預熱一次
    await GET(new NextRequest('http://localhost/api/ex-dividend'))
    expect(mocks.getBatchQuotes).toHaveBeenCalledTimes(1)

    // 1. 無 token 呼叫 POST -> 401
    const postUnauth = await POST(new NextRequest('http://localhost/api/ex-dividend', { method: 'POST' }))
    expect(postUnauth.status).toBe(401)
    expect(mocks.getBatchQuotes).toHaveBeenCalledTimes(1)

    // 2. 無 token 呼叫 GET ?refresh=1 -> 不得穿透快取
    const getRefreshUnauth = await GET(new NextRequest('http://localhost/api/ex-dividend?refresh=1'))
    expect(getRefreshUnauth.status).toBe(200)
    const unauthJson = await getRefreshUnauth.json()
    expect(unauthJson.from_cache).toBe(true)
    expect(mocks.getBatchQuotes).toHaveBeenCalledTimes(1)

    // 3. 帶合法 token 呼叫 POST -> 強制刷新成功
    const postAuth = await POST(
      new NextRequest('http://localhost/api/ex-dividend', {
        method: 'POST',
        headers: { Authorization: `Bearer ${VALID_TOKEN}` },
      }),
    )
    expect(postAuth.status).toBe(200)
    const authJson = await postAuth.json()
    expect(authJson.from_cache).toBe(false)
    expect(mocks.getBatchQuotes).toHaveBeenCalledTimes(2)
  })

  it('Issue #336：inFlightRefresh 逾時後釋放鎖定，下次請求可重新刷新並上報告警', async () => {
    // 1. 先塞入一份過期快照
    const staleSnap = {
      date: '2026-12-04',
      cachedAt: Date.now() - EX_DIVIDEND_CACHE_TTL_MS - 1000,
      payload: {
        success: true,
        today: '2026-12-04',
        window_end: '2027-01-03',
        cache_as_of: '2026-12-03',
        is_trading_day: true,
        degraded: true,
        degraded_reason: 'stale-cache',
        notice: 'test',
        source: 'test',
        coverage: [],
        truncated: false,
        total: 1,
        tracking_items: [],
        items: [{ symbol: '2330' }],
        cached_at: new Date(Date.now() - EX_DIVIDEND_CACHE_TTL_MS - 1000).toISOString(),
      },
    }
    mocks.getAgentSetting.mockResolvedValueOnce(JSON.stringify(staleSnap))

    // 2. 讓第一次背景刷新永遠 hang 住，觸發短 timeout (20ms)
    mocks.getTwseDividendsByYear.mockImplementationOnce(() => new Promise(() => {}))

    const r1 = await getExDividendWithSwr({ today: '2026-12-04', refreshTimeoutMs: 20 })
    expect(r1.stale).toBe(true)
    expect(r1.payload.degraded).toBe(true)

    // 等待超時釋放與告警寫入
    await new Promise((r) => setTimeout(r, 60))
    expect(mocks.reportServerError).toHaveBeenCalledTimes(1)

    // 3. 恢復正常 DB 與 cache_as_of=2026-12-04，再次請求應能啟動新一次背景刷新並恢復
    mocks.getTwseDividendsByYear.mockResolvedValue([
      { symbol: '0050', ex_date: '2026-12-10', cash_dividend: 2.0, prev_close: 190 },
    ])
    mocks.getDividendsCacheInfo.mockResolvedValueOnce({ cacheAsOf: '2026-12-04', isTradingDay: true })

    const r2 = await getExDividendWithSwr({ today: '2026-12-04', refreshTimeoutMs: 1000 })
    expect(r2.stale).toBe(true)
    await new Promise((r) => setTimeout(r, 40))

    const r3 = await getExDividendWithSwr({ today: '2026-12-04', refreshTimeoutMs: 1000 })
    expect(r3.stale).toBe(false)
    expect(r3.payload.degraded).toBe(false)
    expect(r3.payload.cache_as_of).toBe('2026-12-04')
    expect(r3.payload.items[0].symbol).toBe('0050')
  })

  it('Issue #336：degraded=true 或 stale=true 時降級 Cache-Control（不給長效 CDN 快取）', async () => {
    mocks.getDividendsCacheInfo.mockResolvedValueOnce({ cacheAsOf: '2026-12-03', isTradingDay: true })
    const resDegraded = await GET(new NextRequest('http://localhost/api/ex-dividend'))
    expect(resDegraded.status).toBe(200)
    expect(resDegraded.headers.get('cache-control')).toBe('public, s-maxage=60')

    // 正常新鮮且未降級時才給長效快取
    resetExDividendCacheForTests()
    mocks.getDividendsCacheInfo.mockResolvedValueOnce({ cacheAsOf: '2026-12-04', isTradingDay: true })
    const resFresh = await GET(new NextRequest('http://localhost/api/ex-dividend'))
    expect(resFresh.status).toBe(200)
    expect(resFresh.headers.get('cache-control')).toBe('public, s-maxage=1800, stale-while-revalidate=3600')
  })
})
