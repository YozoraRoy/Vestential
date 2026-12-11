import { describe, expect, it } from 'vitest'
import { matchesExDividendQuery, pickTabForSearch } from './ex-dividend-search'

describe('matchesExDividendQuery', () => {
  it('空字串視為符合（不過濾）', () => {
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '')).toBe(true)
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '   ')).toBe(true)
  })

  it('代號子字串符合，不分大小寫', () => {
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '00918')).toBe(true)
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '0091')).toBe(true)
    expect(matchesExDividendQuery('2330', '台積電', '2330')).toBe(true)
  })

  it('名稱子字串符合', () => {
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '優利')).toBe(true)
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '大華')).toBe(true)
  })

  it('代號與名稱皆不符合時回傳 false', () => {
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '0056')).toBe(false)
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '台積電')).toBe(false)
  })

  it('名稱為 null 時只比對代號', () => {
    expect(matchesExDividendQuery('00918', null, '00918')).toBe(true)
    expect(matchesExDividendQuery('00918', null, '大華')).toBe(false)
  })

  it('前後空白忽略', () => {
    expect(matchesExDividendQuery('00918', '大華優利高填息30', '  00918  ')).toBe(true)
  })
})

describe('pickTabForSearch', () => {
  it('無搜尋字串時維持當前分頁', () => {
    expect(pickTabForSearch('tracking', 30, 53, '')).toBe('tracking')
    expect(pickTabForSearch('upcoming', 30, 53, '   ')).toBe('upcoming')
  })

  it('當前分頁有結果時維持當前分頁', () => {
    expect(pickTabForSearch('tracking', 2, 5, '009')).toBe('tracking')
    expect(pickTabForSearch('upcoming', 2, 5, '009')).toBe('upcoming')
  })

  it('追蹤分頁無結果、預告有結果時切到預告（00918 案例）', () => {
    expect(pickTabForSearch('tracking', 0, 1, '00918')).toBe('upcoming')
  })

  it('預告分頁無結果、追蹤有結果時切回追蹤', () => {
    expect(pickTabForSearch('upcoming', 1, 0, '2236')).toBe('tracking')
  })

  it('兩邊皆無結果時維持當前分頁（顯示查無提示）', () => {
    expect(pickTabForSearch('tracking', 0, 0, '99999')).toBe('tracking')
    expect(pickTabForSearch('upcoming', 0, 0, '99999')).toBe('upcoming')
  })
})
