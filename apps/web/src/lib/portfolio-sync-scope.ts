export type SyncMarket = 'all' | 'us'

/** #466：排程 body {market:'us'} 只同步美股；其餘維持全持倉。 */
export function parseSyncMarket(body: unknown): SyncMarket {
  if (body && typeof body === 'object' && (body as { market?: unknown }).market === 'us') return 'us'
  return 'all'
}

/** 美股專用同步不跑除息快取與殖利率回填（台股階段）。 */
export function shouldRunTwStages(market: SyncMarket): boolean {
  return market === 'all'
}
