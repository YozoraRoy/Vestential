import type { MarketDataProvider } from '../provider.js'
import type { OHLCV, Quote, Fundamentals, CompanyProfile, BatchQuote } from '../types.js'
import { MarketDataError } from '@stock/core'
import { TTLCache } from '../cache.js'
import { buildProfileFromSearch, emptyProfile, pickSearchQuote } from './yahoo-profile.js'
import type { YahooSearchQuote } from './yahoo-profile.js'

/** 歷史日線快取：盤中資料不劇烈變動，擋掉重複請求避免觸發 Yahoo Rate Limit。 */
const historyCache = new TTLCache<OHLCV[]>(15 * 60 * 1000)

/**
 * Issue #105：profile（name／sector／quoteType）快取，沿用原 assetTypeCache 的 TTLCache 模式。
 * 原本「quoteType 快取（1h）＋ detectQuoteType 另打一次 search」已整併成單一快取：
 * getProfile 一次 search 同時供 name／sector／quoteType，**同一 symbol 不再重複打兩次 search**。
 * - 成功：24h（名稱／產業／標的類型幾乎不變）。
 * - 失敗（逾時／非 2xx／無精確比對）：5 分鐘短 TTL 負面快取，避免每頁載入重複付 timeout
 *   （Azure 出口 IP 可能被 Yahoo 限流）。
 */
const PROFILE_TTL_MS = 24 * 60 * 60 * 1000
const PROFILE_MISS_TTL_MS = 5 * 60 * 1000
const profileCache = new TTLCache<CompanyProfile>(PROFILE_TTL_MS)
const profileMissCache = new TTLCache<true>(PROFILE_MISS_TTL_MS)

/** Issue #105：search 單次請求逾時（profile 屬加分資料，逾時即降級回空值，不拖住呼叫端）。 */
const PROFILE_SEARCH_TIMEOUT_MS = 6000

/** v7 finance/quote 的 crumb：連同 cookie 一起取得，2 小時 TTL。 */
const crumbCache = new TTLCache<{ cookies: string; crumb: string }>(2 * 60 * 60 * 1000)

/** Issue #173：基本面資料快取（成功 6 小時、失敗 10 分鐘負面快取，避免多持倉重複打 Yahoo 觸發限流）。 */
const FUNDAMENTALS_TTL_MS = 6 * 60 * 60 * 1000
const FUNDAMENTALS_MISS_TTL_MS = 10 * 60 * 1000
const FUNDAMENTALS_TIMEOUT_MS = 8000
const fundamentalsCache = new TTLCache<Fundamentals>(FUNDAMENTALS_TTL_MS)
const fundamentalsMissCache = new TTLCache<true>(FUNDAMENTALS_MISS_TTL_MS)

interface YahooResult {
  chart?: {
    result?: Array<{
      meta?: { regularMarketPrice?: number; regularMarketVolume?: number; symbol?: string }
      timestamp?: number[]
      indicators?: {
        quote?: Array<{
          open?: number[]
          high?: number[]
          low?: number[]
          close?: number[]
          volume?: number[]
        }>
        adjclose?: Array<{ adjclose?: number[] }>
      }
    }>
  }
}

const CHROME_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'

async function yahooFetch(path: string): Promise<any> {
  // Issue #88：query1 被擋時換 query2 重試一次（10s timeout 不變；錯誤形狀不變）。
  let lastErr: unknown = null
  for (const host of ['query1', 'query2']) {
    const url = `https://${host}.finance.yahoo.com/v8/finance${path}`
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 10000)

    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/plain, */*',
        },
        signal: controller.signal,
      })
      if (!res.ok) throw new MarketDataError(`Yahoo Finance API error: ${res.status}`)
      return await res.json()
    } catch (err: any) {
      lastErr = err?.name === 'AbortError' ? new MarketDataError(`Yahoo Finance request timeout for ${path}`) : err
    } finally {
      clearTimeout(timeoutId)
    }
  }
  throw lastErr
}

type SearchOutcome = { ok: true; quote?: YahooSearchQuote } | { ok: false }

/**
 * Issue #105：打 `v1/finance/search` 並取出精確比對的那一筆（免 crumb）。
 *
 * 回傳三態：`{ ok: false }`＝請求失敗（逾時／非 2xx／JSON 壞），
 * `{ ok: true, quote: undefined }`＝有回應但沒有精確比對，`{ ok: true, quote }`＝命中。
 * **永不拋錯**：呼叫端（getProfile）據此決定要不要寫負面快取。
 */
async function fetchSearchQuote(symbol: string): Promise<SearchOutcome> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), PROFILE_SEARCH_TIMEOUT_MS)
  try {
    // v11/v10 quoteSummary 已失效（404／401 Invalid Crumb）；search 免 crumb 且不會被擋。
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=3`
    const res = await fetch(url, { headers: { 'User-Agent': CHROME_AGENT }, signal: controller.signal })
    if (!res.ok) return { ok: false }
    return { ok: true, quote: pickSearchQuote(symbol, await res.json()) }
  } catch {
    return { ok: false }
  } finally {
    clearTimeout(timeoutId)
  }
}

/** 取得 v7 quote 所需的 crumb + cookie（快取 2 小時）。 */
async function getCrumb(): Promise<{ cookies: string; crumb: string }> {
  const cached = crumbCache.get('crumb')
  if (cached) return cached
  const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'
  const fc = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': agent } })
  const setCookies = (fc.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
    || (fc.headers.get('set-cookie') ?? '')
  const crumbRes = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
    headers: { 'User-Agent': agent, Cookie: setCookies, Accept: 'text/plain' },
  })
  const crumb = (await crumbRes.text()).trim()
  const value = { cookies: setCookies, crumb }
  if (crumb) crumbCache.set('crumb', value)
  return value
}

/** 以 v7 finance/quote 一次抓多檔（每批 ≤100）的市值/價格/名稱/類型。批次數多就循序避限流。 */
export async function fetchBatchQuotes(symbols: string[]): Promise<BatchQuote[]> {
  const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'
  const { cookies, crumb } = await getCrumb()
  const out: BatchQuote[] = []

  for (let i = 0; i < symbols.length; i += 100) {
    const chunk = symbols.slice(i, i + 100)
    const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(chunk.join(','))}&crumb=${encodeURIComponent(crumb)}&lang=en-US&region=US`
    const res = await fetch(url, {
      headers: { 'User-Agent': agent, Cookie: cookies, Accept: 'application/json' },
    })
    if (!res.ok) throw new MarketDataError(`Yahoo batch quote error: ${res.status}`)
    const data: any = await res.json()
    for (const q of data?.quoteResponse?.result ?? []) {
      out.push({
        symbol: q.symbol,
        marketCap: typeof q.marketCap === 'number' && q.marketCap > 0 ? q.marketCap : undefined,
        price: typeof q.regularMarketPrice === 'number' ? q.regularMarketPrice : undefined,
        name: q.shortName ?? q.longname,
        quoteType: q.quoteType,
      })
    }
    if (i + 100 < symbols.length) await new Promise((r) => setTimeout(r, 300))
  }
  return out
}

/**
 * Issue #173：v10 quoteSummary 取數本體（原 v11 已下架回 404；v10 搭配 crumb+cookie 可正常取得台/美股完整財報）。
 * 一次帶齊 price,summaryDetail,financialData,defaultKeyStatistics 四個 module；
 * 401/403 時清除 crumb 快取重試一次；逾時 8s；全失敗回 null 由呼叫端三態降級。
 */
async function fetchFundamentalsRaw(symbol: string): Promise<any | null> {
  const modules = 'price,summaryDetail,financialData,defaultKeyStatistics,fundProfile,topHoldings'
  const base = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules}`
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), FUNDAMENTALS_TIMEOUT_MS)
    try {
      const { cookies, crumb } = await getCrumb()
      if (!crumb) break
      const res = await fetch(`${base}&crumb=${encodeURIComponent(crumb)}`, {
        headers: { 'User-Agent': CHROME_AGENT, Cookie: cookies, Accept: 'application/json' },
        signal: controller.signal,
      })
      if (res.status === 401 || res.status === 403) {
        crumbCache.clear()
        continue
      }
      if (!res.ok) break
      const data: any = await res.json()
      if (data?.quoteSummary?.result?.[0]) return data
      break
    } catch {
      break
    } finally {
      clearTimeout(timeoutId)
    }
  }
  return null
}

/**
 * Issue #176 / #177：從 Yahoo v8 chart `events=div` 彙總近 1 / 2 / 3 年滾動年均每股配息與 TTM 殖利率。
 * 一次請求 `range=3y&interval=1mo&events=div`，不增加額外 API 次數；無配息事件回 null。
 */
async function fetchTtmDividendFromChart(
  symbol: string,
): Promise<{
  rate: number
  yieldDecimal?: number
  rates: { avg1y?: number; avg2y?: number; avg3y?: number; spanYears: number }
} | null> {
  try {
    const data: any = await yahooFetch(`/chart/${encodeURIComponent(symbol)}?range=3y&interval=1mo&events=div`)
    const r = data?.chart?.result?.[0]
    const divsObj = r?.events?.dividends
    if (!divsObj || typeof divsObj !== 'object') return null

    const nowSec = Math.floor(Date.now() / 1000)
    const sec1y = nowSec - 365 * 86400
    const sec2y = nowSec - 2 * 365 * 86400
    const sec3y = nowSec - 3 * 365 * 86400

    let sum1y = 0
    let sum2y = 0
    let sum3y = 0
    let earliestSec = nowSec

    for (const d of Object.values(divsObj) as Array<{ amount?: number; date?: number }>) {
      const amt = Number(d?.amount)
      const ts = Number(d?.date)
      if (!Number.isFinite(amt) || amt <= 0) continue
      if (Number.isFinite(ts) && ts > 0) {
        if (ts < earliestSec) earliestSec = ts
        if (ts >= sec1y) sum1y += amt
        if (ts >= sec2y) sum2y += amt
        if (ts >= sec3y) sum3y += amt
      } else {
        sum1y += amt
        sum2y += amt
        sum3y += amt
      }
    }

    if (!(sum1y > 0) && !(sum3y > 0)) return null

    const spanYears = Math.max(0.25, Math.min(3, Math.round(((nowSec - earliestSec) / (365 * 86400)) * 10) / 10))
    const round4 = (v: number) => Math.round(v * 10000) / 10000
    const avg1y = sum1y > 0 ? round4(sum1y) : undefined
    const avg2y = sum2y > 0 ? round4(sum2y / Math.min(2, Math.max(1, spanYears))) : undefined
    const avg3y = sum3y > 0 ? round4(sum3y / Math.min(3, Math.max(1, spanYears))) : undefined

    const rate = avg1y ?? avg2y ?? avg3y ?? 0
    if (!(rate > 0)) return null

    const price = r?.meta?.regularMarketPrice
    const yieldDecimal =
      typeof price === 'number' && Number.isFinite(price) && price > 0 ? rate / price : undefined

    return {
      rate,
      yieldDecimal,
      rates: { avg1y, avg2y, avg3y, spanYears },
    }
  } catch {
    return null
  }
}

export interface YahooEtfParsedFields {
  expenseRatio?: number
  totalAssets?: number
  navPrice?: number
  bondMaturityYears?: number
  topHoldings?: Array<{ symbol: string; name: string; weight: number }>
}

/** #212：純函式解析 Yahoo quoteSummary 的 ETF 相關模組（fundProfile / topHoldings / summaryDetail）。 */
export function parseYahooEtfModules(root: any): YahooEtfParsedFields {
  if (!root || typeof root !== 'object') return {}
  const num = (v: any): number | undefined => {
    const raw = typeof v === 'object' && v !== null ? v.raw : v
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
  }
  const pos = (v: number | undefined): number | undefined =>
    v != null && v > 0 ? v : undefined

  const summary = root.summaryDetail ?? {}
  const stats = root.defaultKeyStatistics ?? {}
  const fundProfile = root.fundProfile ?? {}
  const topHoldingsNode = root.topHoldings ?? {}

  const expenseRatio = pos(num(fundProfile?.feesExpensesInvestment?.annualReportExpenseRatio))
  const totalAssets = pos(num(summary.totalAssets) ?? num(stats.totalAssets))
  const navPrice = pos(num(summary.navPrice) ?? num(stats.navPrice))
  const bondMaturityYears = pos(num(topHoldingsNode?.bondHoldings?.maturity))

  const rawHoldings: any[] = Array.isArray(topHoldingsNode?.holdings) ? topHoldingsNode.holdings : []
  const topHoldings = rawHoldings
    .map((h) => {
      const sym = String(h?.symbol ?? '').trim()
      const name = String(h?.holdingName ?? sym).trim()
      const weight = num(h?.holdingPercent)
      if (!name || weight == null || weight <= 0) return null
      return { symbol: sym || name, name, weight }
    })
    .filter((x): x is { symbol: string; name: string; weight: number } => x !== null)
    .slice(0, 10)

  return {
    expenseRatio,
    totalAssets,
    navPrice,
    bondMaturityYears,
    topHoldings: topHoldings.length > 0 ? topHoldings : undefined,
  }
}

export const yahooFinanceProvider: MarketDataProvider = {
  name: 'yahoo-finance',

  async getQuote(symbol: string): Promise<Quote> {
    const data: YahooResult = await yahooFetch(`/chart/${symbol}?range=1d&interval=1d`)
    const result = data.chart?.result?.[0]
    const meta = result?.meta
    if (!meta) throw new MarketDataError(`No quote data for ${symbol}`)

    return {
      symbol: meta.symbol ?? symbol,
      price: meta.regularMarketPrice ?? 0,
      change: 0,
      changePercent: 0,
      volume: meta.regularMarketVolume ?? 0,
      timestamp: Date.now(),
    }
  },

  async getHistory(symbol: string, _market: string, start?: string, end?: string): Promise<OHLCV[]> {
    const cacheKey = `${symbol}|${start ?? ''}|${end ?? ''}`
    const cached = historyCache.get(cacheKey)
    if (cached) return cached

    // start/end 為 ISO 日期字串（YYYY-MM-DD）；未給時維持預設 range=1y。
    let query = 'range=1y&interval=1d'
    if (start) {
      const p1 = Math.floor(new Date(start).getTime() / 1000)
      // Issue #87：Yahoo period2 為 exclusive 上界；舊寫法取 end 當日 00:00，
      // 當日整根被排除（每日掃描永遠少一天，如 cycle 顯示前收）。改 +86400 含入 end 當日全天。
      const p2 = end ? Math.floor(new Date(end).getTime() / 1000) + 86400 : ''
      query = `period1=${p1}${p2 ? `&period2=${p2}` : ''}&interval=1d`
    }

    const data: YahooResult = await yahooFetch(`/chart/${symbol}?${query}`)

    const result = data.chart?.result?.[0]
    if (!result?.timestamp || !result.indicators?.quote?.[0]) return []

    const quote = result.indicators.quote[0]
    const adjclose = result.indicators.adjclose?.[0]?.adjclose

    // 全域等比例還原：Ratio = AdjClose / Close，將 Open/High/Low 全乘上 Ratio，
    // 確保回傳序列是完全還原價格（引擎只吃全還原數據）。
    // #352：同時保留未還原收盤 rawClose——領現（cash）模式須以未還原價計市值，
    // 否則還原價已內含配息價值、再加現金股利即重複計息。
    // 口徑備查：Yahoo quote.close／quote.high 已還原股票分割、未還原配息，
    // 故 rawClose／rawHigh 適用於填息判定（分割如 0050 1 拆 4 不造成假跳空，
    // 除息跳空則如實保留）；adjclose 才同時還原分割與配息。
    const rows: OHLCV[] = result.timestamp
      .map((ts, i) => {
        const rawClose = quote.close?.[i] ?? 0
        const adj = adjclose?.[i] ?? rawClose
        const ratio = rawClose > 0 ? adj / rawClose : 1
        return {
          timestamp: ts * 1000,
          open: (quote.open?.[i] ?? 0) * ratio,
          high: (quote.high?.[i] ?? 0) * ratio,
          low: (quote.low?.[i] ?? 0) * ratio,
          close: adj,
          rawClose,
          rawHigh: quote.high?.[i] ?? 0,
          volume: quote.volume?.[i] ?? 0,
        }
      })
      .filter((v) => v.timestamp && v.close > 0)

    if (rows.length > 0) historyCache.set(cacheKey, rows)
    return rows
  },

  async getFundamentals(symbol: string): Promise<Fundamentals> {
    const key = (symbol ?? '').trim().toUpperCase()
    if (!key) return { symbol }

    const cached = fundamentalsCache.get(key)
    if (cached) return cached
    if (fundamentalsMissCache.get(key)) return { symbol }

    const data = await fetchFundamentalsRaw(key)
    const root = data?.quoteSummary?.result?.[0]
    if (!root) {
      fundamentalsMissCache.set(key, true)
      return { symbol }
    }

    const price = root.price ?? {}
    const summary = root.summaryDetail ?? {}
    const fin = root.financialData ?? {}
    const stats = root.defaultKeyStatistics ?? {}

    const num = (v: any): number | undefined => {
      const raw = typeof v === 'object' && v !== null ? v.raw : v
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
    }
    const pos = (v: number | undefined): number | undefined =>
      v != null && v > 0 ? v : undefined

    const quoteType = typeof price.quoteType === 'string' ? price.quoteType : undefined
    const isEtf = quoteType?.toUpperCase() === 'ETF'

    let dividendYield = pos(num(summary.dividendYield))
    const trailingAnnualDividendYield = pos(num(summary.trailingAnnualDividendYield))
    let dividendRate = pos(num(summary.dividendRate)) ?? pos(num(summary.trailingAnnualDividendRate))
    let dividendRates: Fundamentals['dividendRates']

    const ttmDiv = await fetchTtmDividendFromChart(key)
    if (ttmDiv) {
      dividendRates = ttmDiv.rates
      if (isEtf || !dividendRate) {
        dividendRate = ttmDiv.rate
      }
      if (isEtf || !dividendYield) {
        dividendYield = ttmDiv.yieldDecimal ?? pos(num(summary.yield))
      }
    } else if (isEtf) {
      dividendYield = dividendYield ?? pos(num(summary.yield))
    }

    const etfFields = parseYahooEtfModules(root)

    const result: Fundamentals = {
      symbol,
      marketCap: num(price.marketCap) ?? num(summary.marketCap),
      peRatio: num(summary.trailingPE) ?? num(summary.forwardPE),
      forwardPe: num(summary.forwardPE) ?? num(stats.forwardPE),
      priceToBook: num(stats.priceToBook),
      pegRatio: num(stats.pegRatio),
      eps: num(stats.trailingEps) ?? num(summary.trailingEps),
      dividendYield,
      trailingAnnualDividendYield,
      dividendRate,
      dividendRates,
      payoutRatio: num(summary.payoutRatio),
      returnOnEquity: num(fin.returnOnEquity),
      operatingMargins: num(fin.operatingMargins),
      grossMargins: num(fin.grossMargins),
      profitMargins: num(fin.profitMargins) ?? num(stats.profitMargins),
      revenueGrowth: num(fin.revenueGrowth),
      earningsGrowth: num(fin.earningsGrowth),
      debtToEquity: num(fin.debtToEquity),
      currentRatio: num(fin.currentRatio),
      freeCashflow: num(fin.freeCashflow),
      operatingCashflow: num(fin.operatingCashflow),
      fiftyTwoWeekHigh: num(summary.fiftyTwoWeekHigh),
      fiftyTwoWeekLow: num(summary.fiftyTwoWeekLow),
      currentPrice: num(fin.currentPrice) ?? num(price.regularMarketPrice),
      quoteType,
      expenseRatio: etfFields.expenseRatio,
      totalAssets: etfFields.totalAssets,
      navPrice: etfFields.navPrice,
      bondMaturityYears: etfFields.bondMaturityYears,
      topHoldings: etfFields.topHoldings,
      revenue: num(fin.totalRevenue),
      netIncome: num(stats.netIncomeToCommon),
      sector: price.sector,
      industry: price.industry,
    }
    fundamentalsCache.set(key, result)
    return result
  },

  /**
   * Issue #105：原本打 `v11/finance/quoteSummary/{symbol}?modules=assetProfile`（HTTP 404，已下架；
   * v10 則回 401 Invalid Crumb）導致所有標的 sector／name 全空。改以 `v1/finance/search`（免 crumb）
   * 取 `sector`／`industry`／`longname`／`shortname`／`quoteType`，一次請求同時供 name／sector／
   * quoteType（不再額外呼叫 detectQuoteType，避免同 symbol 打兩次 search）。
   *
   * - `sector` 回傳 zh-TW 中文（`Technology`→`科技`…11 類）；對照不到原樣英文、查無資料 undefined。
   * - 失敗／逾時／無精確比對：回空值（`name` 退回代號）且**不拋錯**，由呼叫端降級
   *   （apps/web 的風險層再走 ETF 歸類 → FALLBACK_SECTOR_MAP → 未分類）。
   * - 快取：成功 24h／失敗（含無精確比對）5 分鐘負面快取，見上方 profileCache。
   *
   * 已知取捨：search 端點沒有 `longBusinessSummary`／`exchange` 的完整資料，故 `description`
   * 不再回傳（改動前 quoteSummary 已 404，實際上同樣是空值，非本次退化）。
   */
  async getProfile(symbol: string): Promise<CompanyProfile> {
    const key = (symbol ?? '').trim().toUpperCase()
    if (!key) return emptyProfile(symbol)

    const cached = profileCache.get(key)
    if (cached) return cached
    // 負面快取：近期已知失敗／查無資料者不再重打（擋每頁載入的 4 秒 timeout 疊加）。
    if (profileMissCache.get(key)) return emptyProfile(symbol)

    const outcome = await fetchSearchQuote(key)
    if (!outcome.ok || !outcome.quote) {
      profileMissCache.set(key, true)
      return emptyProfile(symbol)
    }

    const profile = buildProfileFromSearch(symbol, outcome.quote)
    profileCache.set(key, profile)
    return profile
  },

  async searchSymbols(query: string): Promise<Array<{ symbol: string; name: string; market: string; quoteType?: string }>> {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10`
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
    const data: any = await res.json()
    return (data.quotes ?? []).map((q: any) => ({
      symbol: q.symbol,
      name: q.shortname ?? q.longname ?? q.symbol,
      market: q.exchange ?? 'US',
      quoteType: q.quoteType,
    }))
  },

  async getBatchQuotes(symbols: string[]): Promise<BatchQuote[]> {
    return fetchBatchQuotes(symbols)
  },
}
