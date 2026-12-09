import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  getEtfRebalanceEvents: vi.fn(),
  getEtfRebalanceStatsSnapshot: vi.fn(),
  saveEtfRebalanceStatsSnapshot: vi.fn(async (_statsJson: string, _computedAt: string) => {}),
  resolveServerStockNames: vi.fn(),
  getHistory: vi.fn(),
  taipeiTodayStr: vi.fn(() => '2026-12-09'),
}))

vi.mock('@stock/database', () => ({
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

import {
  getEtfRebalancePayload,
  refreshEtfRebalanceStatsSnapshot,
  resetEtfRebalanceCacheForTests,
} from '@/lib/etf-rebalance-data'

function pastEvent() {
  return {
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
  }
}

/** 2026-09-01～09-30 連續日線（05:30Z＝台北同日 13:30），供窗口報酬計算。 */
function septemberBars() {
  const bars = []
  for (let d = 1; d <= 30; d += 1) {
    const day = String(d).padStart(2, '0')
    bars.push({ timestamp: Date.parse(`2026-09-${day}T05:30:00Z`), close: 1000 + d })
  }
  return bars
}

describe('Issue #342 refreshEtfRebalanceStatsSnapshot（排程預算寫快照）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetEtfRebalanceCacheForTests()
    mocks.resolveServerStockNames.mockResolvedValue({
      '2330': { symbol: '2330', nameZh: '台積電', nameEn: 'TSMC', nameJa: 'TSMC', market: 'TW' },
    })
    mocks.getEtfRebalanceStatsSnapshot.mockResolvedValue(null)
    mocks.getHistory.mockResolvedValue(septemberBars())
  })

  it('有歷史事件 → 抓 Yahoo 算統計、寫入快照，written=true', async () => {
    mocks.getEtfRebalanceEvents.mockResolvedValue([pastEvent()])
    const result = await refreshEtfRebalanceStatsSnapshot()
    expect(result.written).toBe(true)
    expect(result.stats).not.toBeNull()
    expect(result.stats!.eventCount).toBe(1)
    expect(result.computedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(mocks.getHistory).toHaveBeenCalled()
    expect(mocks.saveEtfRebalanceStatsSnapshot).toHaveBeenCalledTimes(1)
    const [statsJson, computedAt] = mocks.saveEtfRebalanceStatsSnapshot.mock.calls[0]!
    expect(JSON.parse(statsJson).eventCount).toBe(1)
    expect(computedAt).toBe(result.computedAt)
  })

  it('無歷史事件可算 → stats null、不覆寫既有快照，written=false', async () => {
    mocks.getEtfRebalanceEvents.mockResolvedValue([])
    const result = await refreshEtfRebalanceStatsSnapshot()
    expect(result).toEqual({ stats: null, computedAt: null, written: false })
    expect(mocks.saveEtfRebalanceStatsSnapshot).not.toHaveBeenCalled()
  })

  it('寫入後清除 payload 記憶體快取，下一請求立刻讀到新快照', async () => {
    mocks.getEtfRebalanceEvents.mockResolvedValue([pastEvent()])
    const first = await getEtfRebalancePayload()
    expect(first.stats).toBeNull()

    await refreshEtfRebalanceStatsSnapshot()

    const savedJson = mocks.saveEtfRebalanceStatsSnapshot.mock.calls[0]![0] as string
    mocks.getEtfRebalanceStatsSnapshot.mockResolvedValue({
      snapshot_key: 'stats',
      stats_json: savedJson,
      computed_at: '2026-12-10T00:00:00.000Z',
      created_at: null,
      updated_at: null,
    })
    const second = await getEtfRebalancePayload()
    expect(second.stats).not.toBeNull()
    expect(second.stats!.eventCount).toBe(1)
    expect(second.statsComputedAt).toBe('2026-12-10T00:00:00.000Z')
  })
})
