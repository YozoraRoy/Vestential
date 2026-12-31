/**
 * #436 持股訊號 server 組裝：讀持股紀錄 → Yahoo 基本面/歷史價＋TWSE BWIBBU band
 * → portfolio-signals 純引擎。單檔失敗降級，不整包 500。
 */
import { yahooFinanceProvider, type Fundamentals } from '@stock/market-data'
import { getPortfolioRecords, getPortfolioRecordsByGuest, migrate } from '@stock/database'
import { getCurrentUserFromCookies } from './auth'
import { getCurrentGuestFromCookies } from './guest'
import { evaluateHoldingHealth, type HealthMarket } from './portfolio-health'
import { evaluateHoldingSignal, type HoldingSignal } from './portfolio-signals'
import { getValuationBandData } from './valuation/band-data'
import { resolveHoldingSector } from './portfolio-risk'

const fin = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}
const clean = (s: string) => s.trim().toUpperCase().replace(/\.(TW|TWO)$/i, '')

async function mapLimit<T, R>(items: T[], limit: number, fn: (i: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let idx = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) { const i = idx++; out[i] = await fn(items[i]!) }
  }))
  return out
}

interface HoldingRow {
  market: HealthMarket; symbol: string; symbolName: string | null
  shares: number; cost: number; currentPrice: number
}

export async function loadSignalHoldings(): Promise<{ rows: HoldingRow[]; userId: number | null }> {
  await migrate()
  const user = await getCurrentUserFromCookies()
  const guestUid = user ? null : await getCurrentGuestFromCookies()
  if (!user && !guestUid) return { rows: [], userId: null }
  const records = user
    ? await getPortfolioRecords(user.id, 100)
    : await getPortfolioRecordsByGuest(guestUid as string, 100)
  const latest = new Map<string, (typeof records)[number]>()
  for (const r of records) {
    const m: HealthMarket = r.market === 'us' ? 'us' : 'tw'
    const sym = String(r.symbol ?? '').trim().toUpperCase()
    if (sym && !latest.has(`${m}:${sym}`)) latest.set(`${m}:${sym}`, r)
  }
  const rows = [...latest.values()].map((r) => ({
    market: (r.market === 'us' ? 'us' : 'tw') as HealthMarket,
    symbol: String(r.symbol).trim().toUpperCase(),
    symbolName: r.symbol_name ?? null,
    shares: fin(r.shares) ?? 0,
    cost: fin(r.cost) ?? 0,
    currentPrice: fin(r.current_price) ?? 0,
  })).filter((r) => r.shares > 0)
  return { rows, userId: user?.id ?? null }
}

async function buildSignal(row: HoldingRow, weightPct: number | null): Promise<HoldingSignal> {
  const candidates = row.market === 'tw'
    ? (/\.(TW|TWO)$/i.test(row.symbol) ? [row.symbol] : [`${clean(row.symbol)}.TW`, `${clean(row.symbol)}.TWO`])
    : [row.symbol]
  const today = new Date().toISOString().slice(0, 10)
  const start = `${Number(today.slice(0, 4)) - 5}${today.slice(4)}`
  let fundamentals: Fundamentals | null = null
  let quoteType: string | null = null
  let sector: string | null = null
  let closes: Array<{ date: string; close: number; rawClose?: number }> = []

  for (const cand of candidates) {
    const [f, p, h] = await Promise.all([
      yahooFinanceProvider.getFundamentals(cand, row.market === 'tw' ? 'TW' : 'US').catch(() => null),
      yahooFinanceProvider.getProfile(cand, row.market === 'tw' ? 'TW' : 'US').catch(() => null),
      yahooFinanceProvider.getHistory(cand, row.market === 'tw' ? 'TW' : 'US', start, today).catch(() => []),
    ])
    if (p?.quoteType) quoteType = p.quoteType
    if (p?.sector) sector = p.sector
    if (f && (f.peRatio != null || f.forwardPe != null || f.priceToBook != null || f.currentPrice != null)) {
      fundamentals = f
      if (!quoteType && f.quoteType) quoteType = f.quoteType
    }
    if (h.length > 0) {
      const map = new Map<string, { close: number; rawClose?: number }>()
      for (const bar of h) {
        // #464：rawClose（還原分割、未還原配息）供 ETF 年線位階，避免 adjclose 壓低歷史價
        if (bar.close > 0) map.set(new Date(bar.timestamp).toISOString().slice(0, 10),
          { close: bar.close, rawClose: bar.rawClose != null && bar.rawClose > 0 ? bar.rawClose : undefined })
      }
      closes = [...map.entries()].map(([date, v]) => ({ date, ...v }))
        .sort((a, b) => a.date.localeCompare(b.date))
    }
    if (fundamentals && closes.length > 0) break
  }

  const price = row.currentPrice > 0 ? row.currentPrice
    : fundamentals?.currentPrice ?? closes[closes.length - 1]?.close ?? 0
  const marketValue = row.shares * price
  const costBasis = row.shares * row.cost
  const pnlPct = costBasis > 0 ? ((marketValue - costBasis) / costBasis) * 100 : 0
  const resolvedSector = resolveHoldingSector({
    symbol: row.symbol, market: row.market, yahooSector: sector, quoteType,
    companyName: row.symbolName,
  }).sector

  const health = evaluateHoldingHealth({
    market: row.market, symbol: row.symbol, symbolName: row.symbolName,
    shares: row.shares, cost: row.cost, currentPrice: price, marketValue,
    unrealizedPnlPct: pnlPct, sector: resolvedSector,
    fundamentals: fundamentals ? { ...fundamentals, quoteType: quoteType ?? fundamentals.quoteType }
      : quoteType ? { quoteType } : null,
  })

  let band: Parameters<typeof evaluateHoldingSignal>[0]['band'] = null
  // #441：一般股 PE、金融股 PB；band 帶最新樣本日期供新鮮度（<=14 日曆日）判定
  const peNow = fundamentals?.peRatio ?? health.highlights.pe
  const fpeNow = fundamentals?.forwardPe ?? null
  const peUnusable = peNow != null && (peNow <= 0 || peNow > 100
    || (fpeNow != null && fpeNow > 0 && peNow > 0 && Math.max(peNow, fpeNow) / Math.min(peNow, fpeNow) > 2))
  const preferredBasis = health.assetCategory === 'financial' || peUnusable ? 'PB' : 'PE'
  if (row.market === 'tw' && health.assetCategory !== 'etf') {
    const data = await getValuationBandData(clean(row.symbol), preferredBasis).catch(() => null)
    if (data?.kind === 'ok') {
      band = {
        basis: data.band.basis, sampleCount: data.band.sampleCount,
        percentilePct: data.band.percentilePct,
        p20Price: data.band.p20Price, p50Price: data.band.p50Price, p80Price: data.band.p80Price,
        currentDate: data.band.currentDate,
      }
    }
  }
  const listing: Parameters<typeof evaluateHoldingSignal>[0]['listing'] =
    row.market === 'us' ? 'us'
      : /\.TWO$/i.test(row.symbol) ? 'tpex'
        : /\.TW$/i.test(row.symbol) || (band != null && band.basis !== 'PRICE') ? 'twse'
          : 'unknown'
  const referenceDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })

  const yieldPct = fundamentals?.trailingAnnualDividendYield != null
    ? fundamentals.trailingAnnualDividendYield * 100
    : fundamentals?.dividendYield != null
      ? (fundamentals.dividendYield > 1 ? fundamentals.dividendYield : fundamentals.dividendYield * 100)
      : health.highlights.dividendYieldPct

  return evaluateHoldingSignal({
    market: row.market, symbol: row.symbol, symbolName: row.symbolName,
    assetCategory: health.assetCategory,
    shares: row.shares, cost: row.cost, currentPrice: price, marketValue,
    unrealizedPnlPct: pnlPct, weightPct,
    pe: fundamentals?.peRatio ?? health.highlights.pe,
    forwardPe: fundamentals?.forwardPe ?? null,
    peg: fundamentals?.pegRatio ?? null,
    pb: fundamentals?.priceToBook ?? health.highlights.pb,
    dividendYieldPct: yieldPct,
    qualityDimensions: Object.values(health.dimensions),
    closes,
    fiftyTwoWeekHigh: fundamentals?.fiftyTwoWeekHigh ?? null,
    fiftyTwoWeekLow: fundamentals?.fiftyTwoWeekLow ?? null,
    band,
    listing,
    referenceDate,
  })
}

export async function buildPortfolioSignals(): Promise<{ signals: HoldingSignal[]; userId: number | null }> {
  const { rows, userId } = await loadSignalHoldings()
  const totals = { tw: 0, us: 0 }
  for (const r of rows) totals[r.market] += r.shares * Math.max(r.currentPrice, 0)
  const signals = await mapLimit(rows, 3, (row) =>
    buildSignal(row, totals[row.market] > 0
      ? ((row.shares * Math.max(row.currentPrice, 0)) / totals[row.market]) * 100 : null)
      .catch(() => evaluateHoldingSignal({
        market: row.market, symbol: row.symbol, symbolName: row.symbolName,
        assetCategory: 'equity', shares: row.shares, cost: row.cost,
        currentPrice: row.currentPrice, marketValue: row.shares * row.currentPrice,
        unrealizedPnlPct: 0, weightPct: null,
      })),
  )
  return { signals, userId }
}

export async function buildSingleSignal(market: HealthMarket, symbol: string): Promise<HoldingSignal | null> {
  const { signals } = await buildPortfolioSignals()
  return signals.find((s) => s.market === market && clean(s.symbol) === clean(symbol)) ?? null
}
