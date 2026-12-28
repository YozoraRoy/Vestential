import { describe, expect, it } from 'vitest'
import { getEtfFact } from './etf-facts'
describe('etf-facts', () => {
  it('009816 不配息、不以填息評論', () => {
    expect(getEtfFact('009816')).toMatchObject({ distributing: false, payoutsPerYear: 0 })
  })
  it('未知代號回 null，不杜撰', () => { expect(getEtfFact('00406A')).toBeNull() })
})
