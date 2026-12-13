import { describe, expect, it } from "vitest";
import {
  buildDigest,
  lastBuyAlertDaysLeft,
  maDeviation,
  type AlertDigestItem,
} from "./email-alerts";

describe("maDeviation", () => {
  it("資料不足 60 日回傳 null", () => {
    expect(maDeviation([100, 101, 102])).toBeNull();
  });
  it("收盤等於 MA60 時乖離為 0", () => {
    expect(maDeviation(Array(60).fill(100))).toBeCloseTo(0);
  });
  it("收盤低於 MA60 時為負乖離", () => {
    const closes = [...Array(59).fill(100), 90];
    const dev = maDeviation(closes);
    expect(dev).not.toBeNull();
    expect(dev!).toBeLessThan(0);
    expect(dev!).toBeCloseTo((90 / ((59 * 100 + 90) / 60) - 1) * 100);
  });
});

describe("buildDigest", () => {
  const item: AlertDigestItem = {
    alertType: "ex_dividend",
    symbol: "2330",
    headline: "台積電（2330）除息最後買進日剩 3 天",
    detail: "最後買進日 2026-12-08，除息日 2026-12-09。",
    eventKey: "ex_dividend:2330:2026-12-09",
    path: "/ex-dividend",
  };
  it("單則事件主旨即標題，內文含 utm 連結與退訂連結", () => {
    const { subject, text, html } = buildDigest([item], "a@b.com", "tok123");
    expect(subject).toBe(item.headline);
    expect(text).toContain("utm_source=email_alert");
    expect(text).toContain(
      "/api/email-alerts/unsubscribe?email=a%40b.com&token=tok123",
    );
    expect(html).toContain("退訂全部提醒");
  });
  it("多則事件主旨帶則數", () => {
    const { subject } = buildDigest(
      [item, { ...item, eventKey: "gift:2330:2026-12-08" }],
      "a@b.com",
      "t",
    );
    expect(subject).toContain("2 則");
  });
});

describe("lastBuyAlertDaysLeft", () => {
  it("窗口邊界：1–3 天回傳剩餘天數，0 與 4 天以上回傳 null", () => {
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-14")).toBeNull();
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-15")).toBe(1);
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-16")).toBe(2);
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-17")).toBe(3);
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-18")).toBeNull();
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-11")).toBeNull();
  });
  it("週末 T-3 情境：最後買進週二，週一執行補觸發剩 1 天", () => {
    // 00919：最後買進 2026-12-15（二），T-3 為 12/12（六）timer 不執行；
    // 週五 12/11 距最後買進 4 天尚在窗口外，週一 12/14 進窗口補寄。
    expect(lastBuyAlertDaysLeft("2026-12-11", "2026-12-15")).toBeNull();
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-15")).toBe(1);
  });
  it("本週三檔於週一 12/14 執行皆在窗口內（剩 1/2/3 天）", () => {
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-15")).toBe(1); // 00919
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-16")).toBe(2); // 00929
    expect(lastBuyAlertDaysLeft("2026-12-14", "2026-12-17")).toBe(3); // 00918
  });
});
