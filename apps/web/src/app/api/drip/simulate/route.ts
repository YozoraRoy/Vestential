import { NextResponse, type NextRequest } from 'next/server'
import { simulateDrip, type DripTaxMode } from '@/lib/drip-simulator'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Issue #138：股利再投入 DRIP 複利試算 API。
 * GET / POST `/api/drip/simulate`
 */
function parseAndValidate(params: Record<string, unknown>) {
  const initialCapital = Number(params.initialCapital ?? 500_000)
  const annualContribution = Number(params.annualContribution ?? 120_000)
  const initialYieldPct = Number(params.initialYieldPct ?? 5)
  const dividendGrowthPct = Number(params.dividendGrowthPct ?? 2)
  const priceGrowthPct = Number(params.priceGrowthPct ?? 0)
  const years = Number(params.years ?? 20)
  const taxMode = String(params.taxMode ?? 'combined') as DripTaxMode
  const includeNhiSurcharge = params.includeNhiSurcharge !== false && params.includeNhiSurcharge !== 'false'

  if (!Number.isFinite(initialCapital) || initialCapital < 0 || initialCapital > 1_000_000_000) {
    return { error: 'initialCapital 須介於 0 至 10 億之間' }
  }
  if (!Number.isFinite(annualContribution) || annualContribution < 0 || annualContribution > 100_000_000) {
    return { error: 'annualContribution 須介於 0 至 1 億之間' }
  }
  if (!Number.isFinite(initialYieldPct) || initialYieldPct < 0 || initialYieldPct > 30) {
    return { error: 'initialYieldPct 須介於 0 至 30 之間' }
  }
  if (!Number.isFinite(dividendGrowthPct) || dividendGrowthPct < -20 || dividendGrowthPct > 30) {
    return { error: 'dividendGrowthPct 須介於 -20 至 30 之間' }
  }
  if (!Number.isFinite(priceGrowthPct) || priceGrowthPct < -20 || priceGrowthPct > 30) {
    return { error: 'priceGrowthPct 須介於 -20 至 30 之間' }
  }
  if (!Number.isFinite(years) || years < 1 || years > 50) {
    return { error: 'years 須介於 1 至 50 之間' }
  }
  if (!['combined', 'separate', 'none'].includes(taxMode)) {
    return { error: 'taxMode 須為 combined、separate 或 none' }
  }

  return {
    input: {
      initialCapital,
      annualContribution,
      initialYieldPct,
      dividendGrowthPct,
      priceGrowthPct,
      years: Math.round(years),
      taxMode,
      includeNhiSurcharge,
    },
  }
}

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const parsed = parseAndValidate(Object.fromEntries(sp.entries()))
  if ('error' in parsed) {
    return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
  }
  const result = simulateDrip(parsed.input)
  return NextResponse.json({
    success: true,
    input: parsed.input,
    ...result,
    taxYear: 2026,
    updatedAt: new Date().toISOString(),
  })
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {}
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = parseAndValidate(body)
  if ('error' in parsed) {
    return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
  }
  const result = simulateDrip(parsed.input)
  return NextResponse.json({
    success: true,
    input: parsed.input,
    ...result,
    taxYear: 2026,
    updatedAt: new Date().toISOString(),
  })
}
