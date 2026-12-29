/**
 * 估值帶資料組裝（Issue #234 由 /api/valuation/band/[symbol] 抽出共用）：
 * API route 與 SSR 個股頁（/stock/[symbol]）共用同一份組裝邏輯，避免漂移。
 * 資料來源：Yahoo Finance 歷史價＋TWSE BWIBBU（PE/PB），computeValuationBand 計算。
 */
import { yahooFinanceProvider } from '@stock/market-data'
import { getStockNameById } from '@stock/database'
import { classifyAssetKind } from '@/lib/ex-dividend-engine'
import { taipeiTodayStr } from '@/lib/twse-calendar'
import { computeValuationBand, type ValuationBandResult, type ValuationHistoryPoint } from '@/lib/valuation/pb-band'

const CACHE_TTL_MS = 30 * 60 * 1000
const bwibbuCache = new Map<string, { data: Map<string, { pe: number | null; pb: number | null }>; cachedAt: number }>()

function parseRocDateToIso(roc: string): string | null {
  const m = String(roc ?? '').trim().match(/^(\d{2,3})年(\d{2})月(\d{2})日$/)
  if (!m) return null
  const year = Number(m[1]) + 1911
  return `${year}-${m[2]}-${m[3]}`
}

function toTaipeiDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

async function fetchTwseBwibbuHistory(symbol: string, months = 18): Promise<Map<string, { pe: number | null; pb: number | null }>> {
  const cached = bwibbuCache.get(symbol)
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return cached.data
  }

  const now = new Date()
  const monthDates: string[] = []
  for (let i = 0; i < months; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    const y = d.getUTCFullYear()
    const m = String(d.getUTCMonth() + 1).padStart(2, '0')
    monthDates.push(`${y}${m}01`)
  }

  const out = new Map<string, { pe: number | null; pb: number | null }>()
  const concurrency = 6
  let cursor = 0

  const workers = Array.from({ length: concurrency }, async () => {
    while (cursor < monthDates.length) {
      const yyyymmdd = monthDates[cursor++]!
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      try {
        const url = `https://www.twse.com.tw/rwd/zh/afterTrading/BWIBBU?date=${yyyymmdd}&stockNo=${encodeURIComponent(symbol)}&response=json`
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Vestential/1.0)', Accept: 'application/json' },
          signal: controller.signal,
        })
        if (!res.ok) continue
        const json: any = await res.json()
        if (json?.stat !== 'OK' || !Array.isArray(json?.data)) continue
        for (const row of json.data) {
          if (!Array.isArray(row)) continue
          const iso = parseRocDateToIso(String(row[0] ?? ''))
          if (!iso) continue
          const peRaw = Number(String(row[3] ?? '').replace(/,/g, ''))
          const pbRaw = Number(String(row[4] ?? '').replace(/,/g, ''))
          out.set(iso, {
            pe: Number.isFinite(peRaw) && peRaw > 0 ? peRaw : null,
            pb: Number.isFinite(pbRaw) && pbRaw > 0 ? pbRaw : null,
          })
        }
      } catch {
        // 單月抓取失敗不阻斷其餘月份
      } finally {
        clearTimeout(timer)
      }
    }
  })

  await Promise.all(workers)
  if (out.size > 0) {
    bwibbuCache.set(symbol, { data: out, cachedAt: Date.now() })
  }
  return out
}

export type ValuationBandData =
  | { kind: 'etf'; symbol: string; name: string | null }
  | { kind: 'notfound'; symbol: string }
  | { kind: 'insufficient'; symbol: string }
  | { kind: 'ok'; symbol: string; name: string | null; isTw: boolean; band: ValuationBandResult }

/**
 * 組裝單一標的的估值帶資料；symbol 需先由呼叫端清理（大寫、去 .TW/.TWO 後綴）。
 * preferredBasis（#441）：持股訊號依 assetCategory 傳入（一般股 PE／金融股 PB）；
 * 未傳時維持既有 PB 優先行為（個股頁河流圖）。
 */
export async function getValuationBandData(
  cleanSymbol: string,
  preferredBasis?: 'PE' | 'PB',
): Promise<ValuationBandData> {
  const isTwNumeric = /^\d{4,6}[A-Z]?$/.test(cleanSymbol)
  const dbName = isTwNumeric ? await getStockNameById(cleanSymbol).catch(() => null) : null

  const candidates = isTwNumeric ? [`${cleanSymbol}.TW`, `${cleanSymbol}.TWO`] : [cleanSymbol]
  let profile: { name?: string; quoteType?: string } | null = null
  let historyBars: Array<{ date: string; close: number }> = []
  const today = taipeiTodayStr()
  const startYear = Number(today.slice(0, 4)) - 2
  const startDate = `${startYear}-${today.slice(5)}`

  for (const cand of candidates) {
    try {
      const [prof, hist] = await Promise.all([
        yahooFinanceProvider.getProfile(cand, isTwNumeric ? 'TW' : 'US').catch(() => null),
        yahooFinanceProvider.getHistory(cand, isTwNumeric ? 'TW' : 'US', startDate, today).catch(() => []),
      ])
      if (prof && !profile) profile = prof
      if (hist && hist.length > 0) {
        const map = new Map<string, number>()
        for (const h of hist) {
          if (Number.isFinite(h.close) && h.close > 0) {
            map.set(toTaipeiDate(h.timestamp), h.close)
          }
        }
        historyBars = [...map.entries()]
          .map(([date, close]) => ({ date, close }))
          .sort((a, b) => a.date.localeCompare(b.date))
        break
      }
    } catch {
      // try next candidate
    }
  }

  const displayName = dbName ?? profile?.name ?? null
  const assetKind = classifyAssetKind(profile?.quoteType ?? null, cleanSymbol, displayName)
  if (assetKind === 'etf') {
    return { kind: 'etf', symbol: cleanSymbol, name: displayName }
  }

  if (historyBars.length === 0) {
    return { kind: 'notfound', symbol: cleanSymbol }
  }

  const bwibbuMap = isTwNumeric
    ? await fetchTwseBwibbuHistory(cleanSymbol, 18).catch(() => new Map())
    : new Map<string, { pe: number | null; pb: number | null }>()

  const points: ValuationHistoryPoint[] = historyBars.map((b) => {
    const v = bwibbuMap.get(b.date)
    return {
      date: b.date,
      close: b.close,
      pb: v?.pb ?? null,
      pe: v?.pe ?? null,
    }
  })

  const band = computeValuationBand(points, preferredBasis ? { preferredBasis } : undefined)
  if (!band) {
    return { kind: 'insufficient', symbol: cleanSymbol }
  }

  return { kind: 'ok', symbol: cleanSymbol, name: displayName, isTw: isTwNumeric, band }
}
