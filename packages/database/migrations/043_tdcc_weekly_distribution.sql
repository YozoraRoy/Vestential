-- 043_tdcc_weekly_distribution.sql
-- 集保股權分散週快照（Issue #292／規格 #291）：TDCC OpenData「集保戶股權分散表」
-- 每週一檔 CSV 僅含最新一週，故由 sync-tdcc 排程逐週存檔累積歷史。
-- 一列 = 一檔股票某一週的一個持股分級（僅存分級 1–15；16 差異數調整／17 合計於匯入時排除）。
-- Azure SQL 由 db.ts 的 getAzurePool() 建表（本檔為 SQLite/migrate 追蹤，冪等可重跑）。

CREATE TABLE IF NOT EXISTS tdcc_weekly_distribution (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,                  -- 個股／ETF 代號（如 2330、00878）
  data_date TEXT NOT NULL,               -- 資料日期（週五）YYYY-MM-DD
  level INTEGER NOT NULL,                -- 持股分級 1..15（15 = 1,000,001 股以上，千張大戶）
  people INTEGER NOT NULL,               -- 該分級人數
  shares INTEGER NOT NULL,               -- 該分級股數
  ratio_pct REAL NOT NULL,               -- 占集保庫存數比例 %
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tdcc_dist_key
  ON tdcc_weekly_distribution(symbol, data_date, level);
CREATE INDEX IF NOT EXISTS idx_tdcc_dist_symbol_date
  ON tdcc_weekly_distribution(symbol, data_date);
