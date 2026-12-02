-- 042_etf_dividend_composition.sql
-- ETF 配息來源透視（Issue #263 / 傘形 #219）：MOPS 分配收益公告逐期組成。
-- 一列 = 一則公告（版本鏈）：同一評價日可有多列（estimated → 更正 → final），
-- 以 announced_at 排序取最新；stage='final' 者優先於 'estimated'。
-- Azure SQL 由 db.ts 的 getAzurePool() 建表（本檔為 SQLite/migrate 追蹤，冪等可重跑）。

CREATE TABLE IF NOT EXISTS etf_dividend_composition (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,                  -- ETF 代號（如 00919）
  eval_date TEXT NOT NULL,               -- 收益評價日 YYYY-MM-DD
  ex_date TEXT,                          -- 除息交易日 YYYY-MM-DD
  pay_date TEXT,                         -- 收益分配發放日 YYYY-MM-DD
  amount_per_unit REAL,                  -- 每受益權單位配發金額（元）
  dividend_ratio REAL,                   -- 股利所得占比 0~1
  interest_ratio REAL,                   -- 利息所得占比 0~1
  equalization_ratio REAL,               -- 收益平準金占比 0~1
  capital_gain_ratio REAL,               -- 已實現資本利得占比 0~1
  other_ratio REAL,                      -- 其他所得占比 0~1
  dividend_54c_ratio REAL,               -- 股利中 54C 境內股利占比 0~1（PDF 明細可得時才有）
  dividend_71_ratio REAL,                -- 股利中 71 海外所得占比 0~1（PDF 明細可得時才有）
  components_json TEXT,                  -- PDF 所得類別明細列 JSON [{key,label,incomeType,taxCode,amountPerUnit,ratio}]
  stage TEXT NOT NULL,                   -- estimated | final
  announced_at TEXT NOT NULL,            -- 公告日期 YYYY-MM-DD
  source_url TEXT,                       -- MOPS 公告 PDF 連結
  announcement_key TEXT NOT NULL,        -- 冪等鍵 COMP:DATE1:SEQ_NO（如 A00016:20260914:1）
  parse_status TEXT NOT NULL DEFAULT 'parsed', -- parsed | needs_review
  parse_source TEXT,                     -- html | pdf | html+pdf
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_etf_div_comp_key
  ON etf_dividend_composition(announcement_key);
CREATE INDEX IF NOT EXISTS idx_etf_div_comp_symbol_eval
  ON etf_dividend_composition(symbol, eval_date);
