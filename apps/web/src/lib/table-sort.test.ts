import { describe, it, expect } from 'vitest'
import { compareSortValues, isMissingSortValue, nextSortState, sortRows } from './table-sort'

// Issue #443：portfolio 共用排序語意（空值永遠最後、穩定、zh-Hant／日期）。
describe('compareSortValues（#443）', () => {
  it('數值 asc/desc', () => {
    expect(compareSortValues(2, 10, 'asc')).toBeLessThan(0)
    expect(compareSortValues(2, 10, 'desc')).toBeGreaterThan(0)
    expect(compareSortValues(-5, 0, 'asc')).toBeLessThan(0)
  })

  it('文字 zh-Hant＋numeric collation（代號 0056 < 2330、2 < 10）', () => {
    expect(compareSortValues('0056', '2330', 'asc')).toBeLessThan(0)
    expect(compareSortValues('A2', 'A10', 'asc')).toBeLessThan(0)
    expect(compareSortValues('台積電', '鴻海', 'asc')).not.toBe(0)
    expect(compareSortValues('B', 'A', 'desc')).toBeLessThan(0)
  })

  it('日期字串與 Date 依時間排序', () => {
    expect(compareSortValues('2026-01-02', '2026-12-01', 'asc')).toBeLessThan(0)
    expect(compareSortValues('2026-12-01 09:30', '2026-01-02', 'desc')).toBeLessThan(0)
    expect(compareSortValues(new Date('2025-06-01'), '2026-01-01', 'asc')).toBeLessThan(0)
  })

  it('空值永遠最後，不隨方向翻轉', () => {
    for (const missing of [null, undefined, NaN, Infinity, '', '   ', '2026-13-45', new Date('bad')]) {
      expect(isMissingSortValue(missing)).toBe(true)
      expect(compareSortValues(missing, 0, 'asc')).toBeGreaterThan(0)
      expect(compareSortValues(missing, 0, 'desc')).toBeGreaterThan(0)
      expect(compareSortValues(0, missing, 'desc')).toBeLessThan(0)
      expect(compareSortValues(missing, '台積電', 'desc')).toBeGreaterThan(0)
    }
    expect(compareSortValues(null, undefined, 'asc')).toBe(0)
    expect(compareSortValues(null, NaN, 'desc')).toBe(0)
  })

  it('0 與空字串不同：0 是有效值', () => {
    expect(isMissingSortValue(0)).toBe(false)
    expect(compareSortValues(0, null, 'desc')).toBeLessThan(0)
  })
})

describe('sortRows（#443）', () => {
  const rows = [
    { id: 'a', v: 5 as number | null },
    { id: 'b', v: null },
    { id: 'c', v: 5 },
    { id: 'd', v: -1 },
    { id: 'e', v: NaN },
  ]

  it('desc：大到小、空值沉底、同值保序', () => {
    expect(sortRows(rows, (r) => r.v, 'desc').map((r) => r.id)).toEqual(['a', 'c', 'd', 'b', 'e'])
  })

  it('asc：小到大、空值仍沉底（不翻到最前）', () => {
    expect(sortRows(rows, (r) => r.v, 'asc').map((r) => r.id)).toEqual(['d', 'a', 'c', 'b', 'e'])
  })

  it('不 mutate 輸入', () => {
    const before = rows.map((r) => r.id)
    sortRows(rows, (r) => r.v, 'asc')
    expect(rows.map((r) => r.id)).toEqual(before)
  })

  it('複合欄逐鍵比較（股數相同再比均價）', () => {
    const composite = [
      { id: 'x', shares: 100, cost: 50 },
      { id: 'y', shares: 100, cost: 30 },
      { id: 'z', shares: 200, cost: 10 },
    ]
    expect(sortRows(composite, (r) => [r.shares, r.cost], 'asc').map((r) => r.id)).toEqual(['y', 'x', 'z'])
    expect(sortRows(composite, (r) => [r.shares, r.cost], 'desc').map((r) => r.id)).toEqual(['z', 'x', 'y'])
  })

  it('文字欄空字串沉底', () => {
    const named = [{ n: '鴻海' }, { n: '' }, { n: '台積電' }]
    expect(sortRows(named, (r) => r.n, 'desc').map((r) => r.n)).toEqual(['鴻海', '台積電', ''])
  })
})

describe('nextSortState（#443）', () => {
  it('換欄用預設方向、同欄翻轉', () => {
    expect(nextSortState(null, 'name', 'asc')).toEqual({ key: 'name', dir: 'asc' })
    expect(nextSortState({ key: 'name', dir: 'asc' }, 'name', 'asc')).toEqual({ key: 'name', dir: 'desc' })
    expect(nextSortState({ key: 'name', dir: 'desc' }, 'name', 'asc')).toEqual({ key: 'name', dir: 'asc' })
    expect(nextSortState({ key: 'name', dir: 'desc' }, 'shares', 'desc')).toEqual({ key: 'shares', dir: 'desc' })
  })

  it('clearOnThird：第三下回原順序', () => {
    expect(nextSortState({ key: 'shares', dir: 'asc' }, 'shares', 'desc', true)).toBeNull()
    expect(nextSortState({ key: 'symbol', dir: 'desc' }, 'symbol', 'asc', true)).toBeNull()
  })
})
