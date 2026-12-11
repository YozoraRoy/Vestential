import { describe, expect, it } from 'vitest'
import { resolveInitialSymbol } from './dividend-refill-init'

describe('resolveInitialSymbol（#362 初次載入決策）', () => {
  it('無參數時回傳 null（不自動查詢）', () => {
    expect(resolveInitialSymbol(new URLSearchParams(''))).toBeNull()
    expect(resolveInitialSymbol(new URLSearchParams('foo=bar'))).toBeNull()
  })

  it('參數為空白時回傳 null', () => {
    expect(resolveInitialSymbol(new URLSearchParams('symbol='))).toBeNull()
    expect(resolveInitialSymbol(new URLSearchParams('symbol=   '))).toBeNull()
  })

  it('有 ?symbol= 時回傳該標的（直接載入）', () => {
    expect(resolveInitialSymbol(new URLSearchParams('symbol=00918'))).toBe('00918')
    expect(resolveInitialSymbol(new URLSearchParams('symbol=2330&foo=bar'))).toBe('2330')
  })

  it('前後空白忽略', () => {
    expect(resolveInitialSymbol(new URLSearchParams('symbol=  0056  '))).toBe('0056')
  })
})
