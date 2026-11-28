import { NextResponse, type NextRequest } from 'next/server'
import { dbQueryAll, getStockNameById, migrate } from '@stock/database'
import { yahooFinanceProvider } from '@stock/market-data'
import { getGiftCalendarData } from '@/lib/gift-map'
import { taipeiTodayStr } from '@/lib/twse-calendar'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SYMBOL_RE = /^\d{4,6}[A-Z]?$/

/**
 * Issue #202：單檔股東會紀念品資訊與行情快照 API。
 * GET /api/shareholder-gift?stockId=2002
 * - 不存在 stockId 回 404
 * - 資料未同步（無估值／無日期）回 200 且對應欄位為 null（不回傳假估值）
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const stockId = (searchParams.get('stockId') ?? '').trim().toUpperCase().replace(/\.(TW|TWO)$/i, '')
    if (!stockId || !SYMBOL_RE.test(stockId)) {
      return NextResponse.json({ error: 'Invalid stockId' }, { status: 400 })
    }

    await migrate()
    const [calendar, dbName, giftRows] = await Promise.all([
      getGiftCalendarData({ view: 'active', q: stockId, limit: 20 }).catch(() => ({ items: [] })),
      getStockNameById(stockId).catch(() => null),
      dbQueryAll<{
        stock_id: string
        stock_name: string | null
        gift_name: string | null
        meeting_date: string | null
        last_buy_date: string | null
      }>(
        `SELECT stock_id, stock_name, gift_name, meeting_date, last_buy_date
         FROM shareholder_gifts WHERE stock_id = @id ORDER BY meeting_date DESC`,
        { id: stockId },
      ).catch(() => []),
    ])

    const matchedCal = calendar.items.find((i) => i.stockId.toUpperCase() === stockId)
    const latestGift = giftRows[0] ?? null

    // 嘗試取得即時股價；若台股代號在 DB 與 Yahoo 都查不到則回 404
    let price: number | null = null
    for (const suffix of ['.TW', '.TWO']) {
      try {
        const q = await yahooFinanceProvider.getQuote(`${stockId}${suffix}`, 'TW')
        if (q && Number.isFinite(q.price) && q.price > 0) {
          price = q.price
          break
        }
      } catch {
        // try next
      }
    }

    if (!matchedCal && !latestGift && !dbName && price == null) {
      return NextResponse.json({ error: 'Stock not found' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      stockId,
      stockName: matchedCal?.stockName ?? latestGift?.stock_name ?? dbName ?? null,
      price,
      giftName: matchedCal?.giftName ?? latestGift?.gift_name ?? null,
      /** 市場參考估值目前無官方來源，未同步時明確回 null，不造假 */
      giftEstimatedValue: null as number | null,
      lastBuyDate: matchedCal?.lastBuyDateFull ?? null,
      meetingDate: matchedCal?.meetingDate ?? latestGift?.meeting_date ?? null,
      eligibility: matchedCal?.eligibility ?? 'UNKNOWN',
      eligibilityLabel: matchedCal?.eligibilityLabel ?? null,
      today: taipeiTodayStr(),
      source: 'MOPS / TWSE 公開資訊觀測站（紀念品估值需自行依市場參考價填寫）',
      updatedAt: new Date().toISOString(),
    })
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'shareholder-gift failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
