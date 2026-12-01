import { NextResponse } from "next/server";
import { migrate, unsubscribeAlertsByToken } from "@stock/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const PAGE_CSS = `
  body{margin:0;background:#0f172a;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft JhengHei",sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;}
  .card{max-width:420px;width:100%;margin:24px;padding:32px;border-radius:16px;background:#1e293b;border:1px solid #334155;text-align:center;}
  h1{font-size:20px;margin:0 0 12px;}
  p{font-size:14px;line-height:1.8;color:#94a3b8;margin:0 0 20px;}
  a{display:inline-block;color:#60a5fa;text-decoration:none;font-size:14px;font-weight:600;}
  .tag{display:inline-block;font-size:12px;padding:4px 12px;border-radius:9999px;background:#334155;color:#94a3b8;margin-bottom:16px;}
`;

function renderPage(title: string, message: string): Response {
  return new Response(
    `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${PAGE_CSS}</style></head><body><div class="card"><span class="tag">Vestential 投資提醒</span><h1>${title}</h1><p>${message}</p><a href="/portfolio">← 回到我的持股</a></div></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

/** 公開退訂：提醒信 footer 的連結帶 email + token，免登入一次退訂全部提醒。 */
export async function GET(req: Request) {
  await migrate();
  const { searchParams } = new URL(req.url);
  const email = (searchParams.get("email") ?? "").trim().toLowerCase();
  const token = (searchParams.get("token") ?? "").trim();
  if (!email || !token) {
    return NextResponse.json(
      { success: false, error: "缺少 email 或 token" },
      { status: 400 },
    );
  }
  const ok = await unsubscribeAlertsByToken(email, token).catch(() => false);
  if (ok) {
    return renderPage(
      "已退訂全部提醒",
      `信箱 ${email} 的投資提醒已全部關閉，之後不會再收到提醒信。若想重新開啟，登入後到「我的持股」頁面即可設定。`,
    );
  }
  return renderPage(
    "退訂連結無效",
    '無法完成退訂：連結可能已失效，或提醒已是關閉狀態。若持續遇到問題，請寄信至 <a href="mailto:service@vestential.com">service@vestential.com</a>。',
  );
}
