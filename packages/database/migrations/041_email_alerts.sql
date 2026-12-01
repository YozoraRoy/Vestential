-- 041_email_alerts.sql
-- Email 提醒系統（Issue #230）：訂閱設定與寄送紀錄。
-- 標的來源為使用者 /portfolio 持股（MVP 不做 watchlist）。
-- Azure SQL 由 getAzurePool() 建表（本檔為 SQLite/migrate 追蹤，且冪等可重跑）。

CREATE TABLE IF NOT EXISTS alert_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  alert_type TEXT NOT NULL,              -- deviation | ex_dividend | gift | market_level
  threshold_pct REAL,                    -- 僅 deviation 用（季線乖離門檻，負值，如 -10）
  status TEXT NOT NULL DEFAULT 'active', -- active | paused | unsubscribed
  unsubscribe_token TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_alert_subscriptions_user_type
  ON alert_subscriptions(user_id, alert_type);
CREATE INDEX IF NOT EXISTS idx_alert_subscriptions_status_type
  ON alert_subscriptions(status, alert_type);

CREATE TABLE IF NOT EXISTS alert_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  alert_type TEXT NOT NULL,
  symbol TEXT,                           -- market_level 用 'TAIEX'
  event_key TEXT NOT NULL,               -- 冪等鍵：類型+標的+事件識別（如 deviation:2330:2026-12-01）
  email_subject TEXT,
  sent_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_alert_events_key ON alert_events(event_key);
CREATE INDEX IF NOT EXISTS idx_alert_events_user_sent ON alert_events(user_id, sent_at);
