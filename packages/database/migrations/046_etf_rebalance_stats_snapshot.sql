-- 046_etf_rebalance_stats_snapshot.sql
-- ETF 換股歷史統計快照（Issue #342）：computeStats 逐檔抓 Yahoo 歷史價，
-- 單次重算數秒至數十秒，放在請求路徑上阻塞 /api/etf-rebalance（實測 8.5–16.4s，
-- 兩輪程序內快取修復仍有 9.30s／522 逾時）。改由排程預算後寫入本表單列快照，
-- API 只讀快照，不再即時計算。
-- snapshot_key 固定 'stats'（單列快照；保留 key 欄位供日後擴充多 key）。
-- Azure SQL 由 db.ts 的 getAzurePool() 建表（本檔為 SQLite/migrate 追蹤，冪等可重跑）。

CREATE TABLE IF NOT EXISTS etf_rebalance_stats_snapshot (
  snapshot_key TEXT PRIMARY KEY,           -- 快照鍵，固定 'stats'
  stats_json TEXT NOT NULL,                -- RebalanceStats JSON
  computed_at TEXT NOT NULL,               -- 統計計算完成時間（ISO 8601 UTC）
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);
