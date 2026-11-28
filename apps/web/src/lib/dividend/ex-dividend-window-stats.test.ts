import { describe, expect, it } from 'vitest'
import {
  computeExDividendWindowStats,
  evaluateExDividendWindowEvent,
  type ExDividendWindowInputEvent,
} from './ex-dividend-window-stats'

function makeEvent(overrides: Partial<ExDividendWindowInputEvent> = {}): ExDividendWindowInputEvent {
  return {
    exDate: '2026-06-18',
    cashDividend: 5,
    prevClose: 100,
    exOpen: 95,
    exClose: 96,
    pre5Closes: [96, 97, 98, 99, 100],
    post20Closes: [
      96, 96.5, 97, 97, 97.5, 98, 98, 98.5, 99, 99,
      99.2, 99.5, 99.8, 100, 100.2, 100.5, 101, 101.5, 101.8, 102,
    ],
    ...overrides,
  }
}

describe('ex-dividend-window-stats (Issue #168)', () => {
  it('正常事件精確計算 pre5Return、post20Return、gapFillPct 與 netYieldAfterTax', () => {
    // pre5Return: 100 / 96 - 1 = 0.041666...
    // post20Return: 102 / 96 - 1 = 0.0625
    // refPrice = 95, gapFillPct = (102 - 95) / 5 = 1.4
    // netYieldAfterTax (1000股 -> 5000 < 20000, 無二代健保): (5 - 100*(0.00285+0.003)) / 100 = (5 - 0.585)/100 = 0.04415
    const ev = evaluateExDividendWindowEvent(makeEvent(), 1000)
    expect(ev.enoughData).toBe(true)
    expect(ev.pre5Return).toBeCloseTo(100 / 96 - 1, 8)
    expect(ev.post20Return).toBeCloseTo(102 / 96 - 1, 8)
    expect(ev.gapFillPct).toBeCloseTo(1.4, 8)
    expect(ev.netYieldAfterTax).toBeCloseTo(0.04415, 8)
  })

  it('二代健保補充保費門檻：股利總額 19,999 vs 20,000', () => {
    const base = makeEvent({ cashDividend: 10, prevClose: 100 })
    const under = evaluateExDividendWindowEvent(base, 1999) // 19,990 < 20,000
    const over = evaluateExDividendWindowEvent(base, 2000)  // 20,000 >= 20,000
    expect(under.netYieldAfterTax).toBeCloseTo((10 - 0.585) / 100, 8)
    expect(over.netYieldAfterTax).toBeCloseTo((10 - 0.585 - 10 * 0.0211) / 100, 8)
  })

  it('股利為 0 時分母為 0，gapFillPct 安全回傳 null', () => {
    const ev = evaluateExDividendWindowEvent(makeEvent({ cashDividend: 0 }))
    expect(ev.enoughData).toBe(true)
    expect(ev.gapFillPct).toBeNull()
  })

  it('缺 pre5 或 post20 資料時標記 enoughData=false 且不污染平均值', () => {
    const validEv = makeEvent({ exDate: '2026-06-18' })
    const invalidEv = makeEvent({ exDate: '2025-06-18', post20Closes: [96, 97] })
    const res = computeExDividendWindowStats([validEv, invalidEv], { limit: 3 })
    expect(res.events).toHaveLength(2)
    expect(res.events[1]?.enoughData).toBe(false)
    expect(res.events[1]?.pre5Return).toBeNull()
    expect(res.summary.validCount).toBe(1)
    expect(res.summary.avgPost20Return).toBeCloseTo(res.events[0]!.post20Return!, 8)
  })
})
