import { describe, expect, it } from 'vitest'
import { parseSyncMarket, shouldRunTwStages } from './portfolio-sync-scope'

describe('portfolio sync scope (#466)', () => {
  it('market=us 只同步美股且不跑台股階段', () => {
    expect(parseSyncMarket({ market: 'us' })).toBe('us')
    expect(shouldRunTwStages('us')).toBe(false)
  })
  it('無 market 維持全持倉＋台股階段', () => {
    expect(parseSyncMarket({})).toBe('all')
    expect(parseSyncMarket(null)).toBe('all')
    expect(shouldRunTwStages('all')).toBe(true)
  })
  it('未知 market 退回 all', () => {
    expect(parseSyncMarket({ market: 'tw' })).toBe('all')
  })
})
