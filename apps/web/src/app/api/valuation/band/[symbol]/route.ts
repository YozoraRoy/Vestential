import { NextResponse, type NextRequest } from 'next/server'
import { yahooFinanceProvider } from '@stock/market-data'
import { getStockNameById, migrate } from '@stock/database'
import { classifyAssetKind } from '@/lib/ex-dividend-engine'
import { taipeiTodayStr } from '@/lib/twse-calendar'
import { computeValuationBand, type ValuationHistoryPoint } from '@/lib/valuation/pb-band'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ symbol: string }> },
) {
  try {
    const { symbol: rawParam } = await context.params
    const cleanSymbol = decodeURIComponent(rawParam ?? '')
      .trim()
      .toUpperCase()
      .replace(/\.(TW|TWO)$/i, '')

    if (!cleanSymbol || !/^[A-Z0-9]{1,8}$/.test(cleanSymbol)) {
      return NextResponse.json({ error: 'Invalid symbol' }, { status: 400 })
    }

    await migrate()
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
      return NextResponse.json({
        success: true,
        isEtf: true,
        symbol: cleanSymbol,
        name: displayName,
        updatedAt: new Date().toISOString(),
      })
    }

    if (historyBars.length === 0) {
      return NextResponse.json({ error: 'Symbol not found or no price history' }, { status: 404 })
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

    const band = computeValuationBand(points)
    if (!band) {
      return NextResponse.json({ error: 'Insufficient price history for valuation band' }, { status: 422 })
    }

    // 抽樣至多 160 點供前端 SVG 繪製，維持輕量
    const step = Math.max(1, Math.floor(band.series.length / 160))
    const sampledSeries = band.series.filter((_, i) => i % step === 0 || i === band.series.length - 1)

    return NextResponse.json({
      success: true,
      isEtf: false,
      symbol: cleanSymbol,
      name: displayName,
      ...band,
      series: sampledSeries,
      source: isTwNumeric ? 'TWSE BWIBBU + Yahoo Finance' : 'Yahoo Finance',
      updatedAt: new Date().toISOString(),
    })
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'valuation band failed'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
