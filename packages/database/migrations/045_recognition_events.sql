-- 045_recognition_events.sql
-- 截圖 AI 辨識結果埋點（Issue #333）：每次通過額度閘門的 /api/portfolio/recognize 嘗試記一筆，
-- 供計算真實分母（success / empty / error）、vision vs ocr 路徑占比與各自成功率。
-- 禁止存放圖片內容與 OCR 全文。
-- Azure SQL 由 db.ts 的 getAzurePool() 建表（本檔為 SQLite/migrate 追蹤，冪等可重跑）。

CREATE TABLE IF NOT EXISTS recognition_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  method TEXT NOT NULL,
  used_fallback INTEGER NOT NULL DEFAULT 0,
  positions_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL,
  error_class TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_recognition_events_created_at
  ON recognition_events(created_at);
CREATE INDEX IF NOT EXISTS idx_recognition_events_user
  ON recognition_events(user_id, created_at);
