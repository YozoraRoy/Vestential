import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { getCurrentUserFromReq, isAdminUser } from '@/lib/auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * [DEPRECATED 2026-12]
 * 原「AI 科技底圖工作室」手動重製底圖端點已停用。
 * Threads / IG 社群生圖提示詞已統一移轉至 AI Control Center（https://ai.vestential.com/social）
 * 獨立資料庫託管，並由 Remote MCP Bridge（get_social_prompts / build_social_image_prompt）供 Meta Muse 呼叫。
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUserFromReq(req)
  if (!user || !(await isAdminUser(user))) {
    return NextResponse.json({ error: '未登入或無管理員權限' }, { status: 401 })
  }

  return NextResponse.json(
    {
      success: false,
      deprecated: true,
      migratedTo: 'https://ai.vestential.com/social',
      error: '此生圖工作室端點已停用，社群生圖提示詞已統一移轉至 https://ai.vestential.com/social 管理。',
    },
    { status: 410 },
  )
}
