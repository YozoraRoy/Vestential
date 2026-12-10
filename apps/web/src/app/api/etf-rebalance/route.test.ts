import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  migrate: vi.fn(async () => {}),
  getEtfRebalanceEvents: vi.fn(),
  getEtfRebalanceStatsSnapshot: vi.fn(),
  saveEtfRebalanceStatsSnapshot: vi.fn(async () => {}),
  resolveServerStockNames: vi.fn(),
  getHistory: vi.fn(),
  taipeiTodayStr: vi.fn(() => '2026-12-09'),
}))

vi.mock('@stock/database', () => ({
  migrate: mocks.migrate,
  getEtfRebalanceEvents: mocks.getEtfRebalanceEvents,
  getEtfRebalanceStatsSnapshot: mocks.getEtfRebalanceStatsSnapshot,
  saveEtfRebalanceStatsSnapshot: mocks.saveEtfRebalanceStatsSnapshot,
  taipeiTodayStr: mocks.taipeiTodayStr,
}))

vi.mock('@stock/market-data', () => ({
  yahooFinanceProvider: {
    getHistory: mocks.getHistory,
  },
}))

vi.mock('@/lib/stock-names-server', () => ({
  resolveServerStockNames: mocks.resolveServerStockNames,
}))

import { resetEtfRebalanceCacheForTests } from '@/lib/etf-rebalance-data'
import { GET, resetMigrateOnceForTests } from './route'

const STATS = {
  add: {
    pre10: { n: 12, mean: 0.01, median: 0.02 },
    pre5: { n: 12, mean: 0.005, median: 0.006 },
    post5: { n: 12, mean: -0.002, median: -0.001 },
    post10: { n: 12, mean: 0.003, median: 0.004 },
  },
  remove: {
    pre10: { n: 10, mean: -0.01, median: -0.008 },
    pre5: { n: 10, mean: -0.005, median: -0.004 },
    post5: { n: 10, mean: 0.002, median: 0.001 },
    post10: { n: 10, mean: -0.003, median: -0.002 },
  },
  eventCount: 12,
  roundTripCost: 0.00585,
  minSample: 8,
}

function snapshotRow(computedAt = '2026-12-09T00:00:00.000Z') {
  return {
    snapshot_key: 'stats',
    stats_json: JSON.stringify(STATS),
    computed_at: computedAt,
    created_at: computedAt,
    updated_at: computedAt,
  }
}

describe('Issue #342 /api/etf-rebalance DB 快照讀取', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetEtfRebalanceCacheForTests()
    resetMigrateOnceForTests()
    mocks.getEtfRebalanceEvents.mockResolvedValue([
      {
        id: 1,
        etf_symbol: '0050',
        index_name: '臺灣50',
        announce_date: '2026-09-01',
        effective_date: '2026-09-18',
        symbol: '2330',
        action: 'add',
        weight_before: null,
        weight_after: 1.5,
        aum_at_announce: 400000000000,
        est_flow_twd: 6000000000,
        source_url: 'https://example.com',
        source_note: null,
        updated_at: '2026-12-08T00:00:00Z',
      },
    ])
    mocks.resolveServerStockNames.mockResolvedValue({
      '2330': { symbol: '2330', nameZh: '台積電', nameEn: 'TSMC', nameJa: 'TSMC', market: 'TW' },
    })
    mocks.getEtfRebalanceStatsSnapshot.mockResolvedValue(null)
    mocks.getHistory.mockResolvedValue([])
  })

  it('無快照 → stats null、statsComputedAt null、快速、s-maxage=10，且請求路徑不抓 Yahoo', async () => {
    const t0 = Date.now()
    const res = await GET()
    const elapsed = Date.now() - t0
    expect(res.status).toBe(200)
    expect(elapsed).toBeLessThan(200)
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=10')
    const j = await res.json()
    expect(j.recent.length).toBeGreaterThan(0)
    expect(j.stats).toBeNull()
    expect(j.statsComputedAt).toBeNull()
    expect(mocks.getHistory).not.toHaveBeenCalled()
  })

  it('有快照 → stats＋statsComputedAt、s-maxage=300，且請求路徑不抓 Yahoo', async () => {
    mocks.getEtfRebalanceStatsSnapshot.mockResolvedValue(snapshotRow())
    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=300, stale-while-revalidate=3600')
    const j = await res.json()
    expect(j.stats).toEqual(STATS)
    expect(j.statsComputedAt).toBe('2026-12-09T00:00:00.000Z')
    expect(mocks.getHistory).not.toHaveBeenCalled()
  })

  it('快照過期照常回傳 stats＋舊時間戳，不阻塞、不重算', async () => {
    mocks.getEtfRebalanceStatsSnapshot.mockResolvedValue(snapshotRow('2026-12-01T00:00:00.000Z'))
    const t0 = Date.now()
    const res = await GET()
    expect(Date.now() - t0).toBeLessThan(200)
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.stats).toEqual(STATS)
    expect(j.statsComputedAt).toBe('2026-12-01T00:00:00.000Z')
    expect(mocks.getHistory).not.toHaveBeenCalled()
  })

  it('快照損壞（JSON 解析失敗）→ stats null 降級，仍回 200', async () => {
    mocks.getEtfRebalanceStatsSnapshot.mockResolvedValue({
      snapshot_key: 'stats',
      stats_json: '{not-json',
      computed_at: '2026-12-09T00:00:00.000Z',
      created_at: null,
      updated_at: null,
    })
    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=10')
    const j = await res.json()
    expect(j.stats).toBeNull()
    expect(j.statsComputedAt).toBeNull()
    expect(mocks.getHistory).not.toHaveBeenCalled()
  })

  it('migrate 僅執行一次，payload 快取命中不重打 DB', async () => {
    mocks.getEtfRebalanceStatsSnapshot.mockResolvedValue(snapshotRow())
    const res1 = await GET()
    expect(res1.status).toBe(200)
    const eventsCalls = mocks.getEtfRebalanceEvents.mock.calls.length
    const snapshotCalls = mocks.getEtfRebalanceStatsSnapshot.mock.calls.length
    const namesCalls = mocks.resolveServerStockNames.mock.calls.length

    const res2 = await GET()
    expect(res2.status).toBe(200)
    const res3 = await GET()
    expect(res3.status).toBe(200)

    expect(mocks.migrate).toHaveBeenCalledTimes(1)
    expect(mocks.getEtfRebalanceEvents).toHaveBeenCalledTimes(eventsCalls)
    expect(mocks.getEtfRebalanceStatsSnapshot).toHaveBeenCalledTimes(snapshotCalls)
    expect(mocks.resolveServerStockNames).toHaveBeenCalledTimes(namesCalls)
    expect(mocks.getHistory).not.toHaveBeenCalled()
  })
})
