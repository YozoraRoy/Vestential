/**
 * Email 提醒引擎（Issue #230）。
 *
 * 標的來源：使用者 /portfolio 持股（MVP 不做 watchlist，Roy 2026-12-01 拍板）。
 * 三類提醒：
 * A deviation — 持股季線（MA60）乖離「跌破門檻當天」提醒（穿越才寄，避免天天重複）
 * B ex_dividend — 持股除息最後買進日前 1–3 天窗口提醒
 * B gift — 持股紀念品最後買進日前 1–3 天窗口提醒
 * C market_level — 大盤水位燈號與前一交易日不同時提醒（只寄主動開啟者）
 *
 * 護欄（沿用 2026-11-05 半夜寄信事故教訓）：
 * - 冪等鍵 event_key 含類型＋標的＋事件日期，寄前查 alert_events、寄成功才寫入
 * - 同一使用者同一天合併為一封摘要；每日寄送人數警戒線 300（Roy 拍板）
 * - dryRun 模式只評估不寄送、不寫紀錄，供上線前乾跑驗證
 */
import {
  countAlertEventsOnDate,
  getPortfolioRecords,
  getTwseDividendsByYear,
  hasAlertEvent,
  listActiveAlertSubscriptions,
  recordAlertEvent,
  taipeiTodayStr,
  type AlertSubscriptionRow,
  type AlertType,
  type PortfolioRecord,
} from "@stock/database";
import { yahooFinanceProvider } from "@stock/market-data";
import { sendMailCore } from "@/lib/email";
import { computeExLastBuyDate } from "@/lib/ex-dividend-engine";
import { normalizeTwSymbol } from "@/lib/ex-dividend-alerts";
import { getGiftCalendarData } from "@/lib/gift-map";
import {
  getMarketLevelDashboardData,
  MARKET_LEVEL_META,
} from "@/lib/market-level";
import { isTwseTradingDay } from "@/lib/twse-calendar";

export const DAILY_SEND_CAP = 300;
const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://vestential.com"
).replace(/\/$/, "");

export interface AlertDigestItem {
  alertType: AlertType;
  symbol: string | null;
  headline: string;
  detail: string;
  eventKey: string;
  path: string;
}

function daysBetween(fromDate: string, toDate: string): number {
  const a = new Date(`${fromDate}T12:00:00+08:00`).getTime();
  const b = new Date(`${toDate}T12:00:00+08:00`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/**
 * 最後買進日提醒窗口：距最後買進日 1–3 天回傳剩餘天數，否則 null。
 * 用窗口而非「剛好 T-3」：timer 只在平日執行，最後買進日落在週二/三時
 * T-3 正好是週末，剛好 3 天的條件會靜默漏寄且無補寄（Issue #365）。
 * 不含 0 天：最後買進日當天 16:30 執行時已收盤，提醒無意義。
 * 同一事件窗口內多日皆可觸發，靠 eventKey 冪等擋重複寄。
 */
export function lastBuyAlertDaysLeft(
  today: string,
  lastBuyDate: string,
): number | null {
  const daysLeft = daysBetween(today, lastBuyDate);
  return daysLeft >= 1 && daysLeft <= 3 ? daysLeft : null;
}

function twHoldings(records: PortfolioRecord[]): Map<string, PortfolioRecord> {
  const map = new Map<string, PortfolioRecord>();
  for (const r of records) {
    if (r.market !== "tw") continue;
    const sym = normalizeTwSymbol(r.symbol);
    if (sym && !map.has(sym)) map.set(sym, r);
  }
  return map;
}

// ─── B1：除息最後買進日前 1–3 天窗口 ─────────────────────────────
async function evaluateExDividend(
  holdings: Map<string, PortfolioRecord>,
  today: string,
): Promise<AlertDigestItem[]> {
  const items: AlertDigestItem[] = [];
  const year = Number(today.slice(0, 4));
  const years =
    today.slice(5, 7) === "12"
      ? [String(year), String(year + 1)]
      : [String(year)];
  const nextExBySymbol = new Map<string, string>();
  for (const y of years) {
    const list = await getTwseDividendsByYear(y).catch(() => []);
    for (const r of list) {
      if (r.ex_date <= today) continue;
      const prev = nextExBySymbol.get(r.symbol);
      if (!prev || r.ex_date < prev) nextExBySymbol.set(r.symbol, r.ex_date);
    }
  }
  for (const [symbol, record] of holdings) {
    const exDate = nextExBySymbol.get(symbol);
    if (!exDate) continue;
    const lastBuy = computeExLastBuyDate(exDate, isTwseTradingDay);
    if (!lastBuy) continue;
    const daysLeft = lastBuyAlertDaysLeft(today, lastBuy);
    if (daysLeft === null) continue;
    const name = record.symbol_name || symbol;
    items.push({
      alertType: "ex_dividend",
      symbol,
      headline: `${name}（${symbol}）除息最後買進日剩 ${daysLeft} 天`,
      detail: `最後買進日 ${lastBuy}，除息日 ${exDate}。想領這次股息的話，要在最後買進日收盤前持有；這只是行事曆提醒，不是買賣建議。`,
      eventKey: `ex_dividend:${symbol}:${exDate}`,
      path: "/ex-dividend",
    });
  }
  return items;
}

// ─── B2：紀念品最後買進日前 1–3 天窗口 ───────────────────────────
async function evaluateGift(
  holdings: Map<string, PortfolioRecord>,
  today: string,
): Promise<AlertDigestItem[]> {
  const items: AlertDigestItem[] = [];
  const { items: gifts } = await getGiftCalendarData({
    view: "active",
    limit: 1000,
  }).catch(() => ({ items: [] }));
  const giftBySymbol = new Map<string, (typeof gifts)[number]>();
  for (const g of gifts) {
    if (g.lastBuyDateFull && !giftBySymbol.has(g.stockId))
      giftBySymbol.set(g.stockId, g);
  }
  for (const [symbol, record] of holdings) {
    const g = giftBySymbol.get(symbol);
    if (!g || !g.lastBuyDateFull) continue;
    const daysLeft = lastBuyAlertDaysLeft(today, g.lastBuyDateFull);
    if (daysLeft === null) continue;
    const name = record.symbol_name || g.stockName || symbol;
    items.push({
      alertType: "gift",
      symbol,
      headline: `${name}（${symbol}）紀念品最後買進日剩 ${daysLeft} 天`,
      detail: `最後買進日 ${g.lastBuyDateFull}，紀念品：${g.giftName || "股東會紀念品"}。零股股東能否領取依各公司規定，出席或委託前請再確認。`,
      eventKey: `gift:${symbol}:${g.lastBuyDateFull}`,
      path: "/gift-map",
    });
  }
  return items;
}

// ─── A：季線乖離穿越門檻 ─────────────────────────────────────────
export function maDeviation(closes: number[], window = 60): number | null {
  if (closes.length < window) return null;
  const slice = closes.slice(-window);
  const ma = slice.reduce((a, b) => a + b, 0) / window;
  if (!ma) return null;
  return (closes[closes.length - 1] / ma - 1) * 100;
}

async function evaluateDeviation(
  holdings: Map<string, PortfolioRecord>,
  thresholdPct: number,
  today: string,
): Promise<AlertDigestItem[]> {
  const items: AlertDigestItem[] = [];
  const start = new Date(`${today}T12:00:00+08:00`);
  start.setDate(start.getDate() - 200);
  const startStr = start.toISOString().slice(0, 10);
  for (const [symbol, record] of holdings) {
    const history = await yahooFinanceProvider
      .getHistory(symbol, "TW", startStr, today)
      .catch(() => []);
    const closes = history
      .map((h) => h.close)
      .filter((c) => Number.isFinite(c) && c > 0);
    const todayDev = maDeviation(closes);
    if (todayDev === null) continue;
    // 穿越判定：昨日乖離仍在門檻之上、今日跌破才提醒（避免連日重複）
    const yesterdayDev = maDeviation(closes.slice(0, -1));
    if (yesterdayDev !== null && yesterdayDev <= thresholdPct) continue;
    if (todayDev > thresholdPct) continue;
    const name = record.symbol_name || symbol;
    items.push({
      alertType: "deviation",
      symbol,
      headline: `${name}（${symbol}）季線乖離 ${todayDev.toFixed(1)}%，跌破你設的 ${thresholdPct}%`,
      detail: `收盤價相對季線（60 日均線）乖離 ${todayDev.toFixed(1)}%。這只是提醒，不是買賣建議；你的定期定額紀律不需因此改變，除非大盤水位燈號也變了。`,
      eventKey: `deviation:${symbol}:${today}`,
      path: "/portfolio",
    });
  }
  return items;
}

// ─── C：大盤水位跨燈號 ───────────────────────────────────────────
async function evaluateMarketLevel(
  today: string,
): Promise<AlertDigestItem | null> {
  const { current, history } = await getMarketLevelDashboardData();
  const prev =
    history.find((h) => h.trade_date < current.tradeDate) ?? history[1];
  const prevStatus = (prev as any)?.level_status ?? (prev as any)?.levelStatus;
  if (!prevStatus || prevStatus === current.levelStatus) return null;
  const meta = MARKET_LEVEL_META[current.levelStatus];
  const prevMeta =
    MARKET_LEVEL_META[prevStatus as keyof typeof MARKET_LEVEL_META];
  return {
    alertType: "market_level",
    symbol: "TAIEX",
    headline: `大盤水位燈號變了：${prevMeta?.label ?? prevStatus} → ${meta.label}`,
    detail: `今日加權指數 ${current.taiex != null ? current.taiex.toLocaleString() : "—"} 點，綜合估值分位 ${current.compositePercentile != null ? current.compositePercentile.toFixed(0) : "—"}%。${meta.description}`,
    eventKey: `market_level:${current.levelStatus}:${today}`,
    path: "/market-level",
  };
}

// ─── 摘要信組裝 ──────────────────────────────────────────────────
export function buildDigest(
  items: AlertDigestItem[],
  email: string,
  token: string,
): { subject: string; text: string; html: string } {
  const subject =
    items.length === 1
      ? items[0].headline
      : `今日投資提醒 ${items.length} 則｜${items[0].headline}`;
  const unsubUrl = `${SITE_URL}/api/email-alerts/unsubscribe?email=${encodeURIComponent(email)}&token=${encodeURIComponent(token)}`;
  const textBody = items
    .map((i) => `\n${i.detail}\n→ ${SITE_URL}${i.path}?utm_source=email_alert`)
    .join("\n\n");
  const text = `${textBody}\n\n—\n這是你在 Vestential 主動開啟的提醒，只在事件發生時寄出，不是買賣建議。\n管理提醒：${SITE_URL}/portfolio\n退訂全部提醒：${unsubUrl}`;
  const htmlBody = items
    .map(
      (i) =>
        `<div style="margin:0 0 20px"><h3 style="margin:0 0 6px;font-size:16px">${i.headline}</h3><p style="margin:0 0 8px;line-height:1.7;color:#334155">${i.detail}</p><a href="${SITE_URL}${i.path}?utm_source=email_alert" style="color:#2563eb;font-weight:600">前往查看 →</a></div>`,
    )
    .join("");
  const html = `<div style="font-family:-apple-system,'Segoe UI','Microsoft JhengHei',sans-serif;max-width:560px;margin:0 auto;padding:24px">${htmlBody}<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0"><p style="font-size:12px;color:#94a3b8;line-height:1.8">這是你在 Vestential 主動開啟的提醒，只在事件發生時寄出，不是買賣建議。<br><a href="${SITE_URL}/portfolio" style="color:#64748b">管理提醒</a>｜<a href="${unsubUrl}" style="color:#64748b">退訂全部提醒</a></p></div>`;
  return { subject, text, html };
}

// ─── 主流程 ──────────────────────────────────────────────────────
export interface EmailAlertsRunResult {
  today: string;
  dryRun: boolean;
  skipped?: string;
  usersEvaluated: number;
  emailsSent: number;
  capReached: boolean;
  details: {
    userId: number;
    email: string;
    items: AlertDigestItem[];
    sent: boolean;
  }[];
}

export async function runEmailAlerts(
  options: { dryRun?: boolean } = {},
): Promise<EmailAlertsRunResult> {
  const dryRun = options.dryRun === true;
  const today = taipeiTodayStr();
  const result: EmailAlertsRunResult = {
    today,
    dryRun,
    usersEvaluated: 0,
    emailsSent: 0,
    capReached: false,
    details: [],
  };
  if (!isTwseTradingDay(today)) {
    return { ...result, skipped: "non-trading-day" };
  }

  const subs = await listActiveAlertSubscriptions();
  const byUser = new Map<number, AlertSubscriptionRow[]>();
  for (const s of subs) {
    const arr = byUser.get(s.user_id) ?? [];
    arr.push(s);
    byUser.set(s.user_id, arr);
  }

  // C 類與持股無關，先算一次
  let marketLevelItem: AlertDigestItem | null = null;
  if (subs.some((s) => s.alert_type === "market_level")) {
    marketLevelItem = await evaluateMarketLevel(today).catch(() => null);
  }
  // B 類共用資料在各使用者迴圈內計算（持股不同）；除息/紀念品資料量小，直接逐人評估

  let sentToday = dryRun ? 0 : await countAlertEventsOnDate(today);

  for (const [userId, userSubs] of byUser) {
    result.usersEvaluated++;
    const email = userSubs[0].email;
    const token = userSubs[0].unsubscribe_token;
    const types = new Set(userSubs.map((s) => s.alert_type));
    let holdings: Map<string, PortfolioRecord> | null = null;
    const getHoldings = async () => {
      if (!holdings)
        holdings = twHoldings(await getPortfolioRecords(userId, 200));
      return holdings;
    };

    const items: AlertDigestItem[] = [];
    if (types.has("ex_dividend")) {
      items.push(
        ...(await evaluateExDividend(await getHoldings(), today).catch(
          () => [],
        )),
      );
    }
    if (types.has("gift")) {
      items.push(
        ...(await evaluateGift(await getHoldings(), today).catch(() => [])),
      );
    }
    if (types.has("deviation")) {
      const sub = userSubs.find((s) => s.alert_type === "deviation");
      const threshold = sub?.threshold_pct ?? -10;
      items.push(
        ...(await evaluateDeviation(
          await getHoldings(),
          threshold,
          today,
        ).catch(() => [])),
      );
    }
    if (types.has("market_level") && marketLevelItem) {
      items.push(marketLevelItem);
    }

    // 冪等過濾：已寄過的事件不重寄
    const fresh: AlertDigestItem[] = [];
    for (const item of items) {
      if (!(await hasAlertEvent(item.eventKey).catch(() => false)))
        fresh.push(item);
    }
    if (fresh.length === 0) continue;

    if (!dryRun && sentToday >= DAILY_SEND_CAP) {
      result.capReached = true;
      result.details.push({ userId, email, items: fresh, sent: false });
      continue;
    }

    let sent = false;
    if (dryRun) {
      sent = false;
    } else {
      const { subject, text, html } = buildDigest(fresh, email, token);
      sent = await sendMailCore(subject, text, html, email);
      if (sent) {
        result.emailsSent++;
        sentToday++;
        for (const item of fresh) {
          await recordAlertEvent({
            userId,
            alertType: item.alertType,
            symbol: item.symbol,
            eventKey: item.eventKey,
            emailSubject: subject,
          }).catch(() => {});
        }
      }
    }
    result.details.push({ userId, email, items: fresh, sent });
  }

  return result;
}
