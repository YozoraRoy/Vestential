import { NextResponse } from 'next/server'
import { migrate } from '@stock/database'
import { authorizeSync } from '@/lib/sync-auth'
import { isThreadsEnabled, setThreadsEnabled } from '@/lib/social-platforms'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * 社群平台總開關 API（供 AI Control Center 與後台即時讀取／切換）。
 * - GET：回傳目前 Threads 總開關狀態
 * - PUT：{ threadsEnabled: boolean } 更新至 agent_settings（social.threads_enabled）
 */
export async function GET(req: Request) {
  if (!authorizeSync(req)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }
  try {
    await migrate()
    const threadsEnabled = await isThreadsEnabled()
    return NextResponse.json({ success: true, threadsEnabled })
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error?.message || 'Failed to read social settings' }, { status: 500 })
  }
}

export async function PUT(req: Request) {
  if (!authorizeSync(req)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }
  try {
    await migrate()
    const body = await req.json().catch(() => ({}))
    if (typeof body?.threadsEnabled !== 'boolean') {
      return NextResponse.json({ success: false, error: 'threadsEnabled (boolean) is required' }, { status: 400 })
    }
    const threadsEnabled = await setThreadsEnabled(body.threadsEnabled)
    return NextResponse.json({ success: true, threadsEnabled })
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error?.message || 'Failed to update social settings' }, { status: 500 })
  }
}
