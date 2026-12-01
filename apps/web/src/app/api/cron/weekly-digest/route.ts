import { NextResponse } from 'next/server'
import { migrate } from '@stock/database'
import { authorizeSync } from '@/lib/sync-auth'
import { sendWeeklyDigest } from '@/lib/weekly-digest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * 每週投資儀表板寄送（Issue #231）：週一早上（台北）由 VM systemd timer 觸發。
 * body { dryRun: true } 只組裝不寄送（回傳通用版與個人版範例）；{ force: true } 跳過同週防重寄。
 */
export async function POST(req: Request) {
  if (!authorizeSync(req)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }
  let body: { dryRun?: boolean; force?: boolean } = {}
  try {
    body = await req.json().catch(() => ({}))
  } catch {}
  try {
    await migrate()
    const result = await sendWeeklyDigest({ dryRun: body.dryRun === true, force: body.force === true })
    return NextResponse.json({ success: true, ...result })
  } catch (e) {
    console.error('[weekly-digest cron] failed:', e)
    return NextResponse.json({ success: false, error: String(e) }, { status: 500 })
  }
}
