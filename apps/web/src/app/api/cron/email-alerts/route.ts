import { NextResponse } from "next/server";
import { migrate } from "@stock/database";
import { authorizeSync } from "@/lib/sync-auth";
import { runEmailAlerts } from "@/lib/email-alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Email 提醒每日摘要（Issue #230）：平日 16:30（台北）由 VM systemd timer 觸發。
 * body { dryRun: true } 時只評估不寄送、不寫紀錄，供上線前乾跑驗證。
 */
export async function POST(req: Request) {
  if (!authorizeSync(req)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }
  let body: { dryRun?: boolean } = {};
  try {
    body = await req.json().catch(() => ({}));
  } catch {}
  try {
    await migrate();
    const result = await runEmailAlerts({ dryRun: body.dryRun === true });
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    console.error("[email-alerts cron] failed:", e);
    return NextResponse.json(
      { success: false, error: String(e) },
      { status: 500 },
    );
  }
}
