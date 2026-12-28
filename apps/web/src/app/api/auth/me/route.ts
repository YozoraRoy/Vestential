import { NextResponse } from 'next/server'
import { getCurrentUserFromCookies, isAdminUser } from '../../../../lib/auth'
import { getSiteAnalysisQuota } from '../../../../lib/analysis-quota'

export async function GET() {
  try {
    const user = await getCurrentUserFromCookies()
    if (!user) {
      return NextResponse.json({ success: false, error: 'not authenticated' }, { status: 401 })
    }
    const isAdmin = await isAdminUser(user)
    // #436：一般每日 1 次／管理者無限（remaining/max=null、unlimited=true）。
    const quota = await getSiteAnalysisQuota(user)
    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        displayName: user.display_name,
        email: user.email,
        avatarUrl: user.avatar_url,
        createdAt: user.created_at,
        isAdmin,
      },
      quota,
    })
  } catch (error) {
    console.error('[API/Auth/Me] Failed:', error)
    return NextResponse.json({ success: false, error: 'internal error' }, { status: 500 })
  }
}
