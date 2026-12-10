-- 047_recognition_field_edits.sql
-- 截圖 AI 辨識「欄位被改率」埋點（Issue #333 選配項）：
-- 使用者從辨識確認表格存檔時，比對確認值與辨識原值，僅記錄逐欄是否被改（0/1），
-- 作為欄位正確率的線上代理指標。禁止存放圖片、OCR 全文或個股明細。
-- Azure SQL 由 db.ts 的 getAzurePool() 建表（本檔為 SQLite/migrate 追蹤，冪等可重跑）。

CREATE TABLE IF NOT EXISTS recognition_field_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recognition_event_id INTEGER,
  user_id INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'unknown',
  edited_market INTEGER NOT NULL DEFAULT 0,
  edited_symbol INTEGER NOT NULL DEFAULT 0,
  edited_symbol_name INTEGER NOT NULL DEFAULT 0,
  edited_shares INTEGER NOT NULL DEFAULT 0,
  edited_cost INTEGER NOT NULL DEFAULT 0,
  edited_current_price INTEGER NOT NULL DEFAULT 0,
  edited_any INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_recognition_field_edits_created_at
  ON recognition_field_edits(created_at);
CREATE INDEX IF NOT EXISTS idx_recognition_field_edits_event
  ON recognition_field_edits(recognition_event_id);
