import { NextResponse } from "next/server";
import {
  getAlertSubscriptionsByUser,
  isAlertType,
  migrate,
  upsertAlertSubscription,
  type AlertType,
} from "@stock/database";
import { getCurrentUserFromCookies } from "../../../../lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALL_TYPES: AlertType[] = [
  "deviation",
  "ex_dividend",
  "gift",
  "market_level",
];

/** 讀取目前登入使用者的提醒設定（未設定的類型回傳預設關閉）。 */
export async function GET() {
  const user = await getCurrentUserFromCookies();
  if (!user)
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  await migrate();
  const rows = await getAlertSubscriptionsByUser(user.id);
  const byType = new Map(rows.map((r) => [r.alert_type, r]));
  const settings = ALL_TYPES.map((t) => {
    const row = byType.get(t);
    return {
      alertType: t,
      enabled: row?.status === "active",
      thresholdPct: row?.threshold_pct ?? (t === "deviation" ? -10 : null),
    };
  });
  return NextResponse.json({ success: true, email: user.email, settings });
}

/** 更新單一提醒設定。body: { alertType, enabled, thresholdPct? } */
export async function POST(req: Request) {
  const user = await getCurrentUserFromCookies();
  if (!user)
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  if (!user.email) {
    return NextResponse.json(
      { success: false, error: "帳號沒有 email，無法開啟 Email 提醒" },
      { status: 400 },
    );
  }
  const body = await req.json().catch(() => null);
  if (
    !body ||
    !isAlertType(body.alertType) ||
    typeof body.enabled !== "boolean"
  ) {
    return NextResponse.json(
      { success: false, error: "參數錯誤" },
      { status: 400 },
    );
  }
  let thresholdPct: number | null = null;
  if (body.alertType === "deviation") {
    const t = Number(body.thresholdPct ?? -10);
    if (![-5, -10, -15, -20].includes(t)) {
      return NextResponse.json(
        { success: false, error: "門檻僅支援 -5 / -10 / -15 / -20" },
        { status: 400 },
      );
    }
    thresholdPct = t;
  }
  await migrate();
  const row = await upsertAlertSubscription({
    userId: user.id,
    email: user.email,
    alertType: body.alertType,
    enabled: body.enabled,
    thresholdPct,
  });
  return NextResponse.json({
    success: true,
    setting: {
      alertType: row.alert_type,
      enabled: row.status === "active",
      thresholdPct: row.threshold_pct,
    },
  });
}
