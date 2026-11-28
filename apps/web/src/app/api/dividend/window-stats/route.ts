import { NextResponse, type NextRequest } from 'next/server'
import { registry } from '@stock/market-data'
import { getTwseDividendsByYear, migrate } from '@stock/database'
import { taipeiTodayStr } from '@/lib/twse-calendar'
import {
  computeExDividendWindowStats,
  type ExDividendWindowInputEvent,
} from '@/lib/dividend/ex-dividend-window-stats'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SYMBOL_RE = /^\d{4,6}[A-Z]?$/
const LOOKBACK_YEARS = 5

function toTaipeiDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}

/**
 * Issue #168：除權息前後窗口報酬統計（前 5 日 / 後 20 日 / 跳空回填率 / 稅費後淨殖利率）。
 * GET /api/dividend/window-stats?symbol=2330&limit=3
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const rawSymbol = (searchParams.get('symbol') ?? '')
      .trim()
      .toUpperCase()
      .replace(/\.(TW|TWO)$/i, '')

    if (!rawSymbol || !SYMBOL_RE.test(rawSymbol)) {
      return NextResponse.json(
        { error: '請提供有效的台股或 ETF 代號（例如 2330、0056）' },
        { status: 400 },
      )
    }

    const rawLimit = searchParams.get('limit')
    let limit = 3
    if (rawLimit != null && rawLimit.trim() !== '') {
      const parsed = Number(rawLimit)
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10) {
        return NextResponse.json(
          { error: 'limit 參數須介於 1 至 10 之間' },
          { status: 400 },
        )
      }
      limit = Math.round(parsed)
    }

    await migrate()
    const today = taipeiTodayStr()
    const todayYear = Number(today.slice(0, 4))
    const startYear = todayYear - (LOOKBACK_YEARS - 1)
    const startDate = `${startYear}-01-01`

    const divEvents: Array<{ exDate: string; cashDividend: number }> = []
    for (let y = todayYear; y >= startYear; y--) {
      const rows = await getTwseDividendsByYear(String(y)).catch(() => [])
      for (const r of rows) {
        if (r.symbol.toUpperCase() !== rawSymbol) continue
        if (r.ex_date >= today || r.cash_dividend <= 0) continue
        divEvents.push({ exDate: r.ex_date, cashDividend: r.cash_dividend })
      }
    }
    divEvents.sort((a, b) => b.exDate.localeCompare(a.exDate))

    if (divEvents.length === 0) {
      return NextResponse.json({
        symbol: rawSymbol,
        events: [],
        summary: {
          validCount: 0,
          avgPre5Return: null,
          avgPost20Return: null,
          avgGapFillPct: null,
          avgNetYieldAfterTax: null,
        },
        reason: 'insufficient-history',
        updatedAt: new Date().toISOString(),
      })
    }

    const provider = registry.get('yahoo-finance')
    let bars: Array<{ date: string; close: number }> = []
    for (const suffix of ['.TW', '.TWO']) {
      try {
        const hist = await provider.getHistory(`${rawSymbol}${suffix}`, 'TW', startDate, today)
        if (hist && hist.length > 0) {
          const map = new Map<string, number>()
          for (const h of hist) {
            if (Number.isFinite(h.close) && h.close > 0) {
              map.set(toTaipeiDate(h.timestamp), h.close)
            }
          }
          bars = [...map.entries()]
            .map(([date, close]) => ({ date, close }))
            .sort((a, b) => a.date.localeCompare(b.date))
          break
        }
      } catch {
        // 換下一個後綴
      }
    }

    if (bars.length === 0) {
      return NextResponse.json({
        symbol: rawSymbol,
        events: [],
        summary: {
          validCount: 0,
          avgPre5Return: null,
          avgPost20Return: null,
          avgGapFillPct: null,
          avgNetYieldAfterTax: null,
        },
        reason: 'insufficient-history',
        updatedAt: new Date().toISOString(),
      })
    }

    const alignedEvents: ExDividendWindowInputEvent[] = divEvents.slice(0, limit).map((ev) => {
      const exIdx = bars.findIndex((b) => b.date >= ev.exDate)
      if (exIdx < 5) {
        return {
          exDate: ev.exDate,
          cashDividend: ev.cashDividend,
          prevClose: null,
          exClose: null,
          pre5Closes: [],
          post20Closes: [],
        }
      }
      const prevClose = bars[exIdx - 1]?.close ?? null
      const exClose = bars[exIdx]?.close ?? null
      const pre5Closes = bars.slice(exIdx - 5, exIdx).map((b) => b.close)
      const post20Closes = bars.slice(exIdx + 1, exIdx + 21).map((b) => b.close)
      return {
        exDate: ev.exDate,
        cashDividend: ev.cashDividend,
        prevClose,
        exClose,
        pre5Closes,
        post20Closes,
      }
    })

    const computed = computeExDividendWindowStats(alignedEvents, { limit })
    const hasAnyValid = computed.events.some((e) => e.enoughData)

    return NextResponse.json({
      symbol: rawSymbol,
      events: computed.events,
      summary: computed.summary,
      reason: hasAnyValid ? null : 'insufficient-history',
      updatedAt: new Date().toISOString(),
    })
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'window-stats failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
