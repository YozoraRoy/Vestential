"use client";

import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";

type AlertType = "deviation" | "ex_dividend" | "gift" | "market_level";

interface Setting {
  alertType: AlertType;
  enabled: boolean;
  thresholdPct: number | null;
}

const META: { type: AlertType; title: string; desc: string }[] = [
  {
    type: "ex_dividend",
    title: "除息倒數提醒",
    desc: "持股除息最後買進日前 3 天寄信提醒",
  },
  {
    type: "gift",
    title: "紀念品最後買進提醒",
    desc: "持股股東會紀念品最後買進日前 3 天寄信提醒",
  },
  {
    type: "deviation",
    title: "季線乖離提醒",
    desc: "持股收盤乖離跌破門檻當天提醒（只在跌破當天寄，不會天天寄）",
  },
  {
    type: "market_level",
    title: "大盤水位變燈提醒",
    desc: "大盤水位燈號改變當天寄信（例如偏高轉過熱）",
  },
];

const THRESHOLDS = [-5, -10, -15, -20];

/**
 * Email 提醒設定卡（Issue #230）：放在 /portfolio 頁頭下方。
 * 未登入（訪客）時 API 回 401，整張卡不渲染。
 * 所有提醒預設關閉，由使用者主動開啟（Roy 2026-12-01 拍板）。
 */
export default function AlertSettingsCard() {
  const [settings, setSettings] = useState<Setting[] | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [saving, setSaving] = useState<AlertType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/email-alerts/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.success) {
          setSettings(data.settings);
          setEmail(data.email ?? null);
        } else {
          setSettings([]);
        }
      })
      .catch(() => setSettings([]));
  }, []);

  if (!settings || settings.length === 0) return null;

  const update = async (
    alertType: AlertType,
    enabled: boolean,
    thresholdPct?: number,
  ) => {
    setSaving(alertType);
    setError(null);
    try {
      const res = await fetch("/api/email-alerts/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alertType, enabled, thresholdPct }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "儲存失敗");
      setSettings((prev) =>
        (prev ?? []).map((s) =>
          s.alertType === alertType
            ? {
                ...s,
                enabled: data.setting.enabled,
                thresholdPct: data.setting.thresholdPct,
              }
            : s,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "儲存失敗，請稍後再試");
    } finally {
      setSaving(null);
    }
  };

  const byType = new Map(settings.map((s) => [s.alertType, s]));

  return (
    <section className="mb-6 rounded-2xl border border-white/10 bg-[var(--bg-secondary)] p-5">
      <div className="mb-1 flex items-center gap-2">
        <BellRing className="h-5 w-5 text-[var(--accent)]" />
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          Email 提醒
        </h2>
      </div>
      <p className="mb-4 text-sm text-[var(--text-secondary)]">
        不必盯盤，有事才寄信到 {email ?? "你的信箱"}
        。每天最多一封摘要，事件發生才寄；每封信都附退訂連結。
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {META.map((m) => {
          const s = byType.get(m.type);
          const enabled = s?.enabled ?? false;
          return (
            <div
              key={m.type}
              className="rounded-xl border border-white/10 px-4 py-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">
                    {m.title}
                  </div>
                  <div className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {m.desc}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  disabled={saving === m.type}
                  onClick={() =>
                    update(m.type, !enabled, s?.thresholdPct ?? undefined)
                  }
                  className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                    enabled ? "bg-[var(--accent)]" : "bg-white/15"
                  } disabled:opacity-50`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                      enabled ? "left-[22px]" : "left-0.5"
                    }`}
                  />
                </button>
              </div>
              {m.type === "deviation" && enabled && (
                <div className="mt-3 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <span>乖離門檻</span>
                  {THRESHOLDS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={saving === m.type}
                      onClick={() => update(m.type, true, t)}
                      className={`rounded-lg px-2.5 py-1 font-medium transition ${
                        (s?.thresholdPct ?? -10) === t
                          ? "bg-[var(--accent)] text-white"
                          : "bg-white/5 text-[var(--text-secondary)] hover:bg-white/10"
                      }`}
                    >
                      {t}%
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && <p className="mt-3 text-xs text-red-400">{error}</p>}
    </section>
  );
}
