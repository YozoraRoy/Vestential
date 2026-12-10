import { NextResponse } from 'next/server'
import { registry } from '@stock/market-data'
import { getAgentSetting, getTwseDividendsInWindow, normalizeArenaDividendSymbol } from '@stock/database'
import { withApiAudit } from '@/lib/api-audit'
import { resolveYahooSymbol, DEFAULT_FEE_DISCOUNT } from '@/lib/portfolio'
import { DCA_SAVINGS_RATE_DEFAULT } from '@/lib/dca'
import { buildDcaCheckResult } from '@/lib/dca-irr'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function isValidIsoDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false
  const ms = Date.parse(`${s}T00:00:00Z`)
  if (!Number.isFinite(ms)) return false
  return new Date(ms).toISOString().slice(0, 10) === s
}

/**
 * GET /api/dca-check?symbol=0050&startDate=2023-01-01&endDate=2025-12-31&monthlyAmount=5000
 * 定期定額真實年化報酬（XIRR）體檢端點（唯讀試算，不寫 DB）。
 */
async function handleGet(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const rawSymbol = (searchParams.get('symbol') ?? '').trim().toUpperCase()
    const startDate = (searchParams.get('startDate') ?? '').trim()
    const endDate = (searchParams.get('endDate') ?? '').trim()
    const monthlyRaw = searchParams.get('monthlyAmount')
    const monthlyAmount = monthlyRaw === null || monthlyRaw.trim() === '' ? NaN : Number(monthlyRaw)

    if (!rawSymbol || !/^\d{4,6}[A-Z0-9]{0,2}$/.test(rawSymbol)) {
      return NextResponse.json({ error: 'invalid or missing symbol' }, { status: 400 })
    }
    if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || startDate >= endDate) {
      return NextResponse.json({ error: 'invalid startDate or endDate (expected YYYY-MM-DD, startDate < endDate)' }, { status: 400 })
    }
    if (!Number.isFinite(monthlyAmount) || monthlyAmount <= 0 || monthlyAmount > 10_000_000) {
      return NextResponse.json({ error: 'monthlyAmount must be a positive finite number' }, { status: 400 })
    }

    const feeDiscountParam = searchParams.get('feeDiscount')
    let feeDiscount: number | undefined
    if (feeDiscountParam !== null && feeDiscountParam.trim() !== '') {
      const n = Number(feeDiscountParam)
      if (!Number.isFinite(n) || n < 0 || n > 1) {
        return NextResponse.json({ error: 'feeDiscount must be between 0 and 1' }, { status: 400 })
      }
      feeDiscount = n
    } else {
      try {
        const raw = await getAgentSetting('portfolio.fee_discount').catch(() => null)
        const n = raw == null || raw === '' ? NaN : Number(raw)
        if (Number.isFinite(n) && n >= 0 && n <= 1) feeDiscount = n
        else feeDiscount = DEFAULT_FEE_DISCOUNT
      } catch {
        feeDiscount = DEFAULT_FEE_DISCOUNT
      }
    }

    const reinvestParam = searchParams.get('reinvestDividends')
    const modeParam = searchParams.get('dividendMode')
    const reinvestDividends =
      reinvestParam !== null ? reinvestParam !== '0' && reinvestParam !== 'false' : modeParam !== 'cash'
    const includeFees = (searchParams.get('includeFees') ?? '1') !== '0'

    let savingsRate = DCA_SAVINGS_RATE_DEFAULT
    try {
      const raw = await getAgentSetting('dca.savings_rate').catch(() => null)
      const n = raw == null || raw === '' ? NaN : Number(raw)
      if (Number.isFinite(n) && n >= 0 && n < 1) savingsRate = n
    } catch {}

    const yahooSymbol = await resolveYahooSymbol(rawSymbol, 'tw')
    const provider = registry.get('yahoo-finance')
    const history = await provider.getHistory(yahooSymbol, 'TW', startDate, endDate)
    if (history.length < 2) {
      return NextResponse.json({ error: '資料不足，無法試算（請放寬起訖日區間）' }, { status: 422 })
    }

    const bars = history.map((h) => ({
      date: new Date(h.timestamp).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }),
      close: h.close,
      // #352：保留未還原價，供領現模式以未還原價計市值（缺省時引擎退回 close）。
      ...(typeof h.rawClose === 'number' ? { rawClose: h.rawClose } : {}),
    }))

    const plain = normalizeArenaDividendSymbol(rawSymbol)
    const divRows = await getTwseDividendsInWindow([plain], startDate, endDate).catch(() => [])
    const dividends = (divRows ?? []).map((r) => ({ exDate: r.ex_date, cashPerShare: r.cash_dividend }))

    const result = buildDcaCheckResult({
      symbol: plain,
      monthlyAmount,
      startDate,
      endDate,
      bars,
      dividends,
      feeDiscount,
      includeFees,
      reinvestDividends,
      savingsAnnualRate: savingsRate,
    })

    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '試算失敗' }, { status: 500 })
  }
}

export async function GET(req: Request) {
  return withApiAudit(req, '/api/dca-check', () => handleGet(req))
}
