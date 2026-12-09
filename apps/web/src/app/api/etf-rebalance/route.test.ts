import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  migrate: vi.fn(async () => {}),
  getEtfRebalanceEvents: vi.fn(),
  resolveServerStockNames: vi.fn(),
  getHistory: vi.fn(),
  taipeiTodayStr: vi.fn(() => '2026-12-09'),
}))

vi.mock('@stock/database', () => ({
  migrate: mocks.migrate,
  getEtfRebalanceEvents: mocks.getEtfRebalanceEvents,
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
import { GET } from './route'

describe('Issue #342 /api/etf-rebalance SWR + 單例 migrate + TTL 快取', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetEtfRebalanceCacheForTests()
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
  })

  it('冷啟動不阻塞 stats 計算，暖機後回傳 stats 且快取命中不重複打 DB/migrate', async () => {
    mocks.getHistory.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 30))
      return [
        { timestamp: Date.parse('2026-09-17T05:30:00Z'), close: 1000 },
        { timestamp: Date.parse('2026-09-18T05:30:00Z'), close: 1010 },
        { timestamp: Date.parse('2026-09-25T05:30:00Z'), close: 1020 },
      ]
    })

    const t0 = Date.now()
    const res1 = await GET()
    const elapsed1 = Date.now() - t0
    expect(res1.status).toBe(200)
    expect(elapsed1).toBeLessThan(200)
    expect(res1.headers.get('cache-control')).toBe('public, s-maxage=10')
    const j1 = await res1.json()
    expect(j1.recent.length).toBeGreaterThan(0)
    expect(j1.stats).toBeNull()

    await new Promise((r) => setTimeout(r, 80))

    const res2 = await GET()
    expect(res2.status).toBe(200)
    expect(res2.headers.get('cache-control')).toBe('public, s-maxage=300, stale-while-revalidate=3600')
    const j2 = await res2.json()
    expect(j2.stats).not.toBeNull()

    const callsEventsBefore = mocks.getEtfRebalanceEvents.mock.calls.length
    const callsNamesBefore = mocks.resolveServerStockNames.mock.calls.length
    const res3 = await GET()
    expect(res3.status).toBe(200)
    expect(mocks.getEtfRebalanceEvents).toHaveBeenCalledTimes(callsEventsBefore)
    expect(mocks.resolveServerStockNames).toHaveBeenCalledTimes(callsNamesBefore)
    expect(mocks.migrate).toHaveBeenCalledTimes(1)
  })
})
