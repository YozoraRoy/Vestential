import { describe, expect, it } from 'vitest'
import { pickTopReads, type TopReadsCandidate } from './market-focus-top-reads'

interface Item extends TopReadsCandidate {
  id: number
}

const item = (id: number, related_symbols: string | null, impact_direction: string | null): Item => ({
  id,
  related_symbols,
  impact_direction,
})

describe('pickTopReads', () => {
  it('優先挑有相關個股且方向明確者，其餘不重複且維持原序', () => {
    const items = [
      item(1, null, 'positive'),
      item(2, '2330', 'neutral'),
      item(3, '2454', 'negative'),
      item(4, '2317', 'positive'),
      item(5, '2881', 'positive'),
      item(6, null, null),
    ]
    const { top, rest } = pickTopReads(items, 3)
    expect(top.map((i) => i.id)).toEqual([3, 4, 5])
    expect(rest.map((i) => i.id)).toEqual([1, 2, 6])
  })

  it('優先者不足額時依原順序補滿', () => {
    const items = [
      item(1, null, 'neutral'),
      item(2, '2330', 'positive'),
      item(3, null, 'negative'),
      item(4, '2317', null),
    ]
    const { top, rest } = pickTopReads(items, 3)
    expect(top.map((i) => i.id)).toEqual([2, 1, 3])
    expect(rest.map((i) => i.id)).toEqual([4])
  })

  it('總數小於挑選額時全部置頂、rest 為空', () => {
    const items = [item(1, '2330', 'positive'), item(2, null, null)]
    const { top, rest } = pickTopReads(items, 3)
    expect(top.map((i) => i.id)).toEqual([1, 2])
    expect(rest).toEqual([])
  })

  it('空陣列回傳空結果', () => {
    expect(pickTopReads([], 3)).toEqual({ top: [], rest: [] })
  })

  it('related_symbols 含空白與多代號時正確判定', () => {
    const items = [
      item(1, ' 2330 , 2454 ', 'negative'),
      item(2, 'abc', 'positive'),
      item(3, '', 'positive'),
    ]
    const { top } = pickTopReads(items, 1)
    expect(top.map((i) => i.id)).toEqual([1])
  })
})
