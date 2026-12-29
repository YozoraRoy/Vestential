import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest'

// temp DB 隔離（必須在 import @stock/database 之前生效）
vi.hoisted(() => {
  const base = (process.env.TEMP || process.env.TMPDIR || '/tmp').replace(/\\/g, '/')
  process.env.DATABASE_PATH = `${base}/portfolio-signal-ai-cache-test-${process.pid}/cache.db`
  delete process.env.DATABASE_URL
})

import { mkdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { closeDb, migrate } from '@stock/database'
import {
  batchCacheKey, loadSignalAiCache, parseCachedAiResult, saveSignalAiCache, singleCacheKey,
} from './portfolio-signal-ai-cache-db'
import {
  containsForbiddenAiText, deterministicSummary, numbersWithinWhitelist, validateAiText,
} from './portfolio-signal-ai'
import { evaluateHoldingSignal, type SignalInput } from './portfolio-signals'
import { shouldReuseDailyCache } from './portfolio-signal-daily-cache'

const closes = Array.from({ length: 300 }, (_, i) => ({
  date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, close: 800 + i * 0.7,
}))
const base: SignalInput = {
  market: 'tw', symbol: '2330', assetCategory: 'equity', shares: 1000, cost: 900,
  currentPrice: 1000, marketValue: 1_000_000, unrealizedPnlPct: 11.1, weightPct: 20,
  pe: 20, forwardPe: 18, peg: 1, pb: 5, dividendYieldPct: 2,
  qualityDimensions: [
    { key: 'profitability', score: 80 }, { key: 'financialSafety', score: 70 },
    { key: 'shareholderReturn', score: 60 },
  ],
  closes, fiftyTwoWeekHigh: 1050, fiftyTwoWeekLow: 700,
  band: { basis: 'PE', sampleCount: 300, percentilePct: 50, p20Price: 850, p50Price: 1000, p80Price: 1150, currentDate: '2026-12-28' },
  listing: 'twse', referenceDate: '2026-12-29',
}

describe('#449 AI 白話摘要檢查', () => {
  it('禁用詞硬檢查：買賣建議詞一律不合格，客觀描述放行', () => {
    for (const bad of ['現在可以買進', '建議賣出', '適合加碼', '應該減碼', '目標價 1200', '建議入手價 850', '買入時機', '保證獲利']) {
      expect(containsForbiddenAiText(bad)).toBe(true)
      expect(validateAiText(bad, [850, 1200])).toBe(false)
    }
    expect(containsForbiddenAiText('估值普通、趨勢偏強，先觀察 MA60')).toBe(false)
  })

  it('數字白名單：數據包外數字不合格，容差內放行', () => {
    expect(numbersWithinWhitelist('現價 1000，百分位 50', [1000, 50])).toBe(true)
    expect(numbersWithinWhitelist('現價 1005', [1000])).toBe(true)
    expect(numbersWithinWhitelist('上看 1500', [1000])).toBe(false)
    expect(validateAiText('估值普通，現價 1000', [1000])).toBe(true)
    expect(validateAiText('估值普通，現價 1500', [1000])).toBe(false)
  })

  it('降級確定性摘要以結論卡白話開頭且不含禁用詞', () => {
    const signal = evaluateHoldingSignal(base)
    const result = deterministicSummary(signal)
    expect(result.source).toBe('deterministic')
    expect(result.summary).toContain(signal.conclusion.summary)
    expect(containsForbiddenAiText(JSON.stringify(result))).toBe(false)
  })
})

describe('#449 同日快取 DB 持久化', () => {
  beforeAll(async () => {
    mkdirSync(dirname(process.env.DATABASE_PATH!), { recursive: true })
    await migrate()
  })
  afterAll(() => {
    closeDb()
    rmSync(dirname(process.env.DATABASE_PATH!), { recursive: true, force: true })
  })

  it('同日保存後可讀回重用（跨重啟邏輯：只靠 DB 列判定）', async () => {
    const key = singleCacheKey('tw', '2330')
    const result = {
      summary: '估值普通、趨勢偏強', bullishPoints: [], bearishPoints: [], risks: [], watchPoints: [],
      source: 'ai', generatedAt: '2026-12-29T02:00:00.000Z', priceAtGeneration: 1000,
    }
    expect(await saveSignalAiCache(7, key, result)).toBe(true)
    const loaded = await loadSignalAiCache<{ summary: string; source: string; generatedAt: string }>(7, key)
    expect(loaded?.result.summary).toBe('估值普通、趨勢偏強')
    // 同台北日判定重用、不重送
    expect(shouldReuseDailyCache(loaded!.result, new Date('2026-12-29T10:00:00.000Z'))).toBe(true)
    // 跨日不重用（標過期可重新分析）
    expect(shouldReuseDailyCache(loaded!.result, new Date('2026-12-30T02:00:00.000Z'))).toBe(false)
    // 不同 user / 標的隔離
    expect(await loadSignalAiCache(8, key)).toBeNull()
    expect(await loadSignalAiCache(7, singleCacheKey('tw', '2317'))).toBeNull()
  })

  it('降級結果不入 DB、不鎖定，同日可重試', async () => {
    const key = batchCacheKey('tw')
    const fallback = {
      summary: '確定性摘要', source: 'deterministic', generatedAt: '2026-12-29T02:00:00.000Z',
    }
    expect(await saveSignalAiCache(7, key, fallback)).toBe(false)
    expect(await loadSignalAiCache(7, key)).toBeNull()
  })

  it('同日重存冪等覆寫，不重複列', async () => {
    const key = singleCacheKey('us', 'AAPL')
    const mk = (summary: string) => ({
      summary, source: 'ai', generatedAt: '2026-12-29T03:00:00.000Z',
    })
    await saveSignalAiCache(7, key, mk('第一版'))
    await saveSignalAiCache(7, key, mk('第二版'))
    expect((await loadSignalAiCache<{ summary: string; source: string; generatedAt: string }>(7, key))?.result.summary).toBe('第二版')
  })

  it('壞 JSON 與形狀不符視為無快取', () => {
    expect(parseCachedAiResult('not json')).toBeNull()
    expect(parseCachedAiResult('{"summary":"x"}')).toBeNull()
    expect(parseCachedAiResult(null)).toBeNull()
  })
})
