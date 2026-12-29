import { describe, expect, it } from 'vitest'
import { isSeoSymbol, SEO_ALL_SYMBOLS, SEO_ETF_SYMBOLS, SEO_STOCK_SYMBOLS, seoNeighbors } from './seo-symbols'

describe('seo-symbols', () => {
  it('個股 200 檔、ETF 31 檔且不重複', () => {
    expect(SEO_STOCK_SYMBOLS.length).toBe(200)
    expect(SEO_ETF_SYMBOLS.length).toBe(31)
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

import { isRetainedGiftSymbol, isSeoEtfSymbol, stockSeoTitle } from './seo-symbols'

describe('#447 標題模板與紀念品保留資格', () => {
  it('2610/2886 為保留頁資格，ETF 不保留', () => {
    expect(isRetainedGiftSymbol('2610')).toBe(true)
    expect(isRetainedGiftSymbol('2886')).toBe(true)
    expect(isRetainedGiftSymbol('0056')).toBe(false)
    expect(isRetainedGiftSymbol('9999')).toBe(false)
  })
  it('標題意圖詞依頁型適用，不配息 ETF 不宣稱填息', () => {
    expect(stockSeoTitle('兆豐金', '2886', 'stock')).toContain('配息填息')
    expect(stockSeoTitle('兆豐金', '2886', 'stock')).toContain('季線')
    expect(stockSeoTitle('元大高股息', '0056', 'etf')).toContain('成分股')
    expect(stockSeoTitle('凱基台灣TOP50', '009816', 'etf-non-distributing')).toContain('不配息')
    expect(stockSeoTitle('凱基台灣TOP50', '009816', 'etf-non-distributing')).not.toContain('填息')
    expect(isSeoEtfSymbol('0056')).toBe(true)
    expect(isSeoEtfSymbol('2886')).toBe(false)
  })
})
