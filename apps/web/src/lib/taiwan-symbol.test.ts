import { describe, expect, it } from 'vitest'
import { isTaiwanSymbol } from './taiwan-symbol'

describe('isTaiwanSymbol', () => {
  it('接受一般個股與數字型 ETF', () => {
    expect(isTaiwanSymbol('2330')).toBe(true)
    expect(isTaiwanSymbol('0056')).toBe(true)
    expect(isTaiwanSymbol('009816')).toBe(true)
  })

  it('接受借貸試算預設五檔（#352 Bug 5：前台曾以 /^[0-9]{4}[A-Z]?$/ 誤擋 5 碼）', () => {
    for (const sym of ['0050', '00878', '00919', '0056', '00929', '009816']) {
      expect(isTaiwanSymbol(sym)).toBe(true)
    }
  })

  it('接受英文字尾 ETF 代號（L／R／A／B／U）', () => {
    expect(isTaiwanSymbol('00631L')).toBe(true)
    expect(isTaiwanSymbol('00632R')).toBe(true)
    expect(isTaiwanSymbol('00981A')).toBe(true)
    expect(isTaiwanSymbol('00407A')).toBe(true)
    expect(isTaiwanSymbol('00679B')).toBe(true)
    expect(isTaiwanSymbol('00635U')).toBe(true)
  })

  it('接受 .TW／.TWO 後綴', () => {
    expect(isTaiwanSymbol('2330.TW')).toBe(true)
    expect(isTaiwanSymbol('00631L.TW')).toBe(true)
  })

  it('拒絕格式外字串', () => {
    expect(isTaiwanSymbol('ABC')).toBe(false)
    expect(isTaiwanSymbol('123')).toBe(false)
    expect(isTaiwanSymbol('1234567')).toBe(false)
    expect(isTaiwanSymbol('00631LL')).toBe(false)
    expect(isTaiwanSymbol('0063 1L')).toBe(false)
    expect(isTaiwanSymbol('')).toBe(false)
  })
})
