import { describe, expect, it } from 'vitest'
import { isSeoSymbol, SEO_ALL_SYMBOLS, SEO_ETF_SYMBOLS, SEO_STOCK_SYMBOLS, seoNeighbors } from './seo-symbols'

describe('seo-symbols', () => {
  it('個股 200 檔、ETF 30 檔且不重複', () => {
    expect(SEO_STOCK_SYMBOLS.length).toBe(200)
    expect(SEO_ETF_SYMBOLS.length).toBe(30)
    expect(new Set(SEO_ALL_SYMBOLS).size).toBe(SEO_ALL_SYMBOLS.length)
  })
  it('代號格式合法（4–6 碼數字＋可選字母）', () => {
    for (const s of SEO_ALL_SYMBOLS) expect(s).toMatch(/^\d{4,6}[A-Z]?$/)
  })
  it('isSeoSymbol 大小寫不敏感', () => {
    expect(isSeoSymbol('2330')).toBe(true)
    expect(isSeoSymbol('00981a')).toBe(true)
    expect(isSeoSymbol('9999')).toBe(false)
  })
  it('neighbors 循環且不回傳自己', () => {
    const n = seoNeighbors('2330')
    expect(n).not.toBeNull()
    expect(n!.prev).not.toBe('2330')
    expect(n!.next).not.toBe('2330')
    expect(seoNeighbors('9999')).toBeNull()
  })
})
