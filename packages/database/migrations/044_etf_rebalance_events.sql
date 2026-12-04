-- 044_etf_rebalance_events.sql
-- ETF 換股事件表（Issue #304／提案 #156）：焦點 ETF（0050、0056、00878、00919、006208）
-- 成分股定期審核的納入／刪除事件，依指數公司（FTSE／MSCI／TIP）與投信公告人工建檔。
-- 一列 = 一檔個股在一次審核中的一次進／出。事件層級資訊（公告日／生效日）以列冗餘存放。
-- weight_before／weight_after 為百分比數值（如 2.35 = 2.35%），人工補錄，無則 NULL。
-- est_flow_twd 為估算被動資金流（元）：add = +aum_at_announce × weight_after / 100；
-- remove = −aum_at_announce × weight_before / 100；任一輸入缺漏則 NULL（UI 顯示 N/A）。
-- Azure SQL 由 db.ts 的 getAzurePool() 建表（本檔為 SQLite/migrate 追蹤，冪等可重跑）。

CREATE TABLE IF NOT EXISTS etf_rebalance_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  etf_symbol TEXT NOT NULL,              -- ETF 代號（0050、0056、00878、00919、006208）
  index_name TEXT NOT NULL,              -- 追蹤指數名稱
  announce_date TEXT NOT NULL,           -- 公告日 YYYY-MM-DD
  effective_date TEXT NOT NULL,          -- 生效日 YYYY-MM-DD
  symbol TEXT NOT NULL,                  -- 個股代號
  action TEXT NOT NULL,                  -- 'add' | 'remove'
  weight_before REAL,                    -- 生效前權重 %（人工補錄；無則 NULL）
  weight_after REAL,                     -- 生效後權重 %（人工補錄；無則 NULL）
  aum_at_announce REAL,                  -- 建事件當下記錄之 ETF 規模（元）；歷史回補事件 NULL
  est_flow_twd REAL,                     -- 估算被動資金流（元）；輸入不齊 NULL
  source_url TEXT NOT NULL,              -- 官方公告連結（無出處不建檔）
  source_note TEXT,                      -- 公告來源說明
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_etf_rebalance_key
  ON etf_rebalance_events(etf_symbol, effective_date, symbol, action);
CREATE INDEX IF NOT EXISTS idx_etf_rebalance_effective
  ON etf_rebalance_events(effective_date);
CREATE INDEX IF NOT EXISTS idx_etf_rebalance_etf
  ON etf_rebalance_events(etf_symbol, effective_date);
