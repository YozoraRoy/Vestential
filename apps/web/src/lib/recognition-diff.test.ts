import { describe, expect, it } from 'vitest'
import { computeRecognitionFieldEdits, parseRecognitionAudit } from './recognition-diff'

describe('computeRecognitionFieldEdits', () => {
  it('完全一致（含大小寫與空白正規化）回傳全 false', () => {
    const res = computeRecognitionFieldEdits(
      { market: 'tw', symbol: ' 2330 ', symbolName: '台積電', shares: 1000, cost: 985.5, currentPrice: 1095 },
      { market: 'TW', symbol: '2330', symbolName: ' 台積電 ', shares: 1000, cost: 985.50001, currentPrice: 1095 },
    )
    expect(res).toEqual({
      editedMarket: false,
      editedSymbol: false,
      editedSymbolName: false,
      editedShares: false,
      editedCost: false,
      editedCurrentPrice: false,
      editedAny: false,
    })
  })

  it('偵測單欄與多欄修改並設定 editedAny = true', () => {
    const res = computeRecognitionFieldEdits(
      { market: 'tw', symbol: '0056', symbolName: '元六高股息', shares: 5000, cost: 36.2, currentPrice: 38.45 },
      { market: 'tw', symbol: '0056', symbolName: '元大高股息', shares: 5000, cost: 36.5, currentPrice: 38.45 },
    )
    expect(res.editedMarket).toBe(false)
    expect(res.editedSymbol).toBe(false)
    expect(res.editedSymbolName).toBe(true)
    expect(res.editedShares).toBe(false)
    expect(res.editedCost).toBe(true)
    expect(res.editedCurrentPrice).toBe(false)
    expect(res.editedAny).toBe(true)
  })
})

describe('parseRecognitionAudit', () => {
  it('合法 payload 正確解析', () => {
    const parsed = parseRecognitionAudit({
      eventId: 42,
      method: 'ocr',
      original: { market: 'tw', symbol: '2330', shares: 1000, cost: 985.5 },
    })
    expect(parsed).toEqual({
      eventId: 42,
      method: 'ocr',
      original: {
        market: 'tw',
        symbol: '2330',
        symbolName: undefined,
        shares: 1000,
        cost: 985.5,
        currentPrice: undefined,
      },
    })
  })

  it('無效或缺少 original 時回傳 null', () => {
    expect(parseRecognitionAudit(null)).toBeNull()
    expect(parseRecognitionAudit({})).toBeNull()
    expect(parseRecognitionAudit({ eventId: 1 })).toBeNull()
  })
})
