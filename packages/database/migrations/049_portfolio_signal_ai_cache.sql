-- 049_portfolio_signal_ai_cache.sql
-- #449 AI 持股解讀同日快取 DB 持久化：user＋標的/範圍＋台北日冪等，
-- 重啟後同日仍重用、不重送 AI、不重扣額度。只存成功 AI 結果，
-- 降級確定性摘要不入表（不鎖定、可同日重試）。
-- Additive 新表、IF NOT EXISTS 冪等，不改既有表與資料；
-- Azure SQL 由 db.ts 的 getAzurePool() 建表（本檔為 SQLite/migrate 追蹤）。

CREATE TABLE IF NOT EXISTS portfolio_signal_ai_cache (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  cache_key TEXT NOT NULL,
  taipei_date TEXT NOT NULL,
  source TEXT NOT NULL,
  result_json TEXT NOT NULL,
  fingerprint TEXT,
  generated_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_portfolio_signal_ai_cache_key
  ON portfolio_signal_ai_cache(user_id, cache_key, taipei_date);
CREATE INDEX IF NOT EXISTS idx_portfolio_signal_ai_cache_user
  ON portfolio_signal_ai_cache(user_id, cache_key, taipei_date);
