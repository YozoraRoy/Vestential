import Database from 'better-sqlite3'
import sql from 'mssql'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MIGRATIONS } from './generated/migrations.js'
import { SEED_TRADES, SEED_GIFTS } from './seed-data.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DATA_DIR = join(__dirname, '..', 'data')
const DB_PATH = process.env.DATABASE_PATH || join(DATA_DIR, 'stock.db')

// ─── Backend detection ───────────────────────────────────────────
const DATABASE_URL = process.env.DATABASE_URL || ''
const isAzureSql = DATABASE_URL.length > 0

// ─── SQLite (local) ──────────────────────────────────────────────
let _db: Database.Database | null = null
let _dbFailed = false

// ─── Azure SQL (cloud) ───────────────────────────────────────────
let _pool: sql.ConnectionPool | null = null
let _poolConnectPromise: Promise<sql.ConnectionPool | null> | null = null
let _poolRetryAfter = 0
const AZURE_RETRY_COOLDOWN_MS = 30_000
// Issue #461：schema 初始化（28 段建表／補欄 DDL）每程序只跑一次。
// 斷線重連時跳過，避免 DB 剛恢復就被 DDL 拖到查詢逾時、放大故障窗口。
let _azureSchemaInitialized = false

/** Issue #461：Azure pool 參數明確化，避免閒置回收後冷啟動成本與無上限等待。 */
export function buildAzurePoolConfig(connectionString: string) {
  const config = sql.ConnectionPool.parseConnectionString(connectionString)
  config.pool = { ...config.pool, max: 10, min: 2, idleTimeoutMillis: 30_000 }
  config.connectionTimeout = config.connectionTimeout || 15_000
  config.requestTimeout = config.requestTimeout || 30_000
  return config
}

// ─── Shared state ────────────────────────────────────────────────
let _giftsSeeded = false
let _oddLotSeeded = false
const memoryStore: AnalysisRecord[] = []
let memoryIdCounter = 1
const portfolioMemoryStore: PortfolioRecord[] = []
let portfolioMemoryIdCounter = 1
// Issue #35：TWSE 除息快取記憶體兜底（SQLite/Azure 皆不可用時；僅程序生命週期內有效）。
const twseDividendMemoryStore: TwseDividendRow[] = []
// Issue #54：競技場股利入帳去重記憶體兜底（同上；僅程序生命週期內有效）。
const arenaDividendCreditMemoryStore: ArenaDividendCreditRow[] = []
// Issue #69：dca_plans 記憶體兜底（同上）。
const dcaPlanMemoryStore: DcaPlanRow[] = []
let dcaPlanMemoryIdCounter = 1

// ─── SQLite connection ───────────────────────────────────────────
function getSqliteDb(): Database.Database | null {
  if (_db) return _db
  if (_dbFailed) return null

  try {
    const dbDir = dirname(DB_PATH)
    if (!existsSync(dbDir)) {
      mkdirSync(dbDir, { recursive: true })
    }

    _db = new Database(DB_PATH)
    _db.pragma('journal_mode = WAL')
    _db.pragma('foreign_keys = ON')

    _db.exec(`
      CREATE TABLE IF NOT EXISTS odd_lot_trades (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL,
        stock_id TEXT NOT NULL,
        stock_name TEXT NOT NULL,
        price REAL,
        volume INTEGER,
        bid_price REAL,
        bid_volume INTEGER,
        ask_price REAL,
        ask_volume INTEGER,
        UNIQUE(date, stock_id)
      );
      CREATE TABLE IF NOT EXISTS shareholder_gifts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stock_id TEXT NOT NULL,
        stock_name TEXT NOT NULL,
        meeting_date TEXT,
        last_buy_date TEXT,
        gift_name TEXT,
        gift_status TEXT,
        claim_rule TEXT,
        claim_rule_source TEXT,
        mops_gift_text TEXT,
        mops_meeting_date TEXT,
        mops_source_url TEXT,
        mops_updated_at TEXT,
        distribution_method TEXT,
        distribution_location TEXT,
        source_url TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(stock_id, meeting_date)
      );
    `)

    let countRow: { cnt: number } | undefined
    try {
      countRow = _db.prepare("SELECT count(*) as cnt FROM odd_lot_trades").get() as { cnt: number }
    } catch (_) {}

    if (!countRow || countRow.cnt < 50) {
      console.log(`[SQLite] Auto populating ${SEED_TRADES.length} trades and ${SEED_GIFTS.length} gifts...`)

      const insertTrade = _db.prepare(`
        INSERT OR REPLACE INTO odd_lot_trades (date, stock_id, stock_name, price, volume, bid_price, bid_volume, ask_price, ask_volume)
        VALUES (@date, @stock_id, @stock_name, @price, @volume, @bid_price, @bid_volume, @ask_price, @ask_volume)
      `)
      const insertGift = _db.prepare(`
        INSERT OR REPLACE INTO shareholder_gifts (stock_id, stock_name, meeting_date, last_buy_date, gift_name, distribution_method, distribution_location, source_url)
        VALUES (@stock_id, @stock_name, @meeting_date, @last_buy_date, @gift_name, @distribution_method, @distribution_location, @source_url)
      `)

      const populateTx = _db.transaction(() => {
        for (const trade of SEED_TRADES) insertTrade.run(trade)
        for (const gift of SEED_GIFTS) insertGift.run(gift)
      })
      populateTx()

      const checkCount = _db.prepare("SELECT count(*) as cnt FROM odd_lot_trades").get() as { cnt: number }
      console.log(`[SQLite] Seeded! Total trades: ${checkCount?.cnt || 0}`)
    }

    _db.exec(`
      CREATE TABLE IF NOT EXISTS historical_shareholder_gifts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stock_id TEXT NOT NULL,
        stock_name TEXT,
        year INTEGER NOT NULL,
        gift_name TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(stock_id, year)
      );
      CREATE TABLE IF NOT EXISTS analysis_records (
        id                   INTEGER PRIMARY KEY AUTOINCREMENT,
        ticker               TEXT    NOT NULL,
        recommendation       TEXT    NOT NULL,
        summary              TEXT,
        full_report_json     TEXT    NOT NULL,
        model_usage          TEXT,
        primary_models       TEXT,
        fallback_used        TEXT,
        fallback_count       INTEGER DEFAULT 0,
        user_id              INTEGER,
        deleted_at           TEXT,
        deleted_by           INTEGER,
        created_at           TEXT    DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_analysis_ticker ON analysis_records(ticker);
      CREATE INDEX IF NOT EXISTS idx_analysis_created ON analysis_records(created_at);
      CREATE INDEX IF NOT EXISTS idx_historical_gifts_stock ON historical_shareholder_gifts(stock_id);
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT,
        display_name TEXT,
        avatar_url TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE IF NOT EXISTS user_identities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        provider TEXT NOT NULL,
        provider_user_id TEXT NOT NULL,
        provider_email TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        UNIQUE(provider, provider_user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities(user_id);
      CREATE TABLE IF NOT EXISTS api_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        usage_date TEXT NOT NULL,
        count INTEGER DEFAULT 0,
        UNIQUE(user_id, usage_date)
      );
      CREATE INDEX IF NOT EXISTS idx_api_usage_user ON api_usage(user_id);
      CREATE TABLE IF NOT EXISTS recognition_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        usage_date TEXT NOT NULL,
        count INTEGER DEFAULT 0,
        UNIQUE(user_id, usage_date)
      );
      CREATE INDEX IF NOT EXISTS idx_recognition_usage_user ON recognition_usage(user_id);
      CREATE TABLE IF NOT EXISTS placement_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event TEXT NOT NULL,
        symbol TEXT,
        user_id INTEGER,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_placement_event ON placement_events(event, created_at);
      CREATE INDEX IF NOT EXISTS idx_placement_user ON placement_events(user_id);
      CREATE TABLE IF NOT EXISTS portfolio_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        guest_uid TEXT,
        market TEXT NOT NULL,
        symbol TEXT NOT NULL,
        symbol_name TEXT,
        shares REAL NOT NULL,
        cost REAL NOT NULL,
        current_price REAL NOT NULL,
        dividend REAL NOT NULL,
        cost_basis REAL NOT NULL,
        market_value REAL NOT NULL,
        unrealized_pnl REAL NOT NULL,
        unrealized_pnl_pct REAL NOT NULL,
        total_return REAL NOT NULL,
        total_return_pct REAL NOT NULL,
        yield_on_cost REAL NOT NULL,
        strategy TEXT,
        recommendation TEXT,
        summary TEXT,
        report_json TEXT,
        price_synced_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_portfolio_user ON portfolio_records(user_id, id);
      CREATE TABLE IF NOT EXISTS portfolio_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 0,
        guest_uid TEXT,
        market TEXT NOT NULL,
        symbol TEXT NOT NULL,
        symbol_name TEXT,
        side TEXT NOT NULL,
        shares REAL NOT NULL,
        price REAL NOT NULL,
        fee REAL NOT NULL DEFAULT 0,
        tax REAL NOT NULL DEFAULT 0,
        total_amount REAL NOT NULL,
        realized_pnl REAL,
        realized_pnl_pct REAL,
        trade_date TEXT NOT NULL,
        note TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_ptx_user ON portfolio_transactions(user_id, id);
      CREATE INDEX IF NOT EXISTS idx_ptx_guest ON portfolio_transactions(guest_uid, id);
      CREATE TABLE IF NOT EXISTS claim_codes (
        code_hash TEXT PRIMARY KEY,
        guest_uid TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_claim_guest ON claim_codes(guest_uid);
      CREATE TABLE IF NOT EXISTS market_focus (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        source TEXT,
        published_at TEXT,
        reason TEXT,
        summary TEXT,
        content TEXT,
        source_url TEXT,
        impact_direction TEXT,
        scope TEXT,
        horizon TEXT,
        affected_sectors TEXT,
        action TEXT,
        related_symbols TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_market_focus_created ON market_focus(created_at);
      CREATE TABLE IF NOT EXISTS market_focus_meta (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        summary TEXT NOT NULL,
        generated_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      -- Issue #49 川普風向燈（只新增表，不動現有表）
      CREATE TABLE IF NOT EXISTS market_focus_wind (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        direction TEXT NOT NULL DEFAULT 'none',
        note TEXT,
        related_urls TEXT,
        generated_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_market_focus_wind_generated ON market_focus_wind(generated_at);
      CREATE TABLE IF NOT EXISTS market_focus_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        level TEXT NOT NULL,
        code TEXT,
        job_id TEXT,
        edition_key TEXT,
        message TEXT NOT NULL,
        detail TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_mf_logs_created ON market_focus_logs(created_at);
      CREATE INDEX IF NOT EXISTS idx_mf_logs_source ON market_focus_logs(source);
      CREATE TABLE IF NOT EXISTS arena_seasons (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'registration',
        start_date TEXT,
        end_date TEXT,
        registration_start TEXT,
        registration_end TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_arena_season_status ON arena_seasons(status);
      CREATE TABLE IF NOT EXISTS arena_agents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        season_id INTEGER NOT NULL,
        owner_user_id INTEGER NOT NULL DEFAULT 0,
        name TEXT NOT NULL,
        division TEXT NOT NULL DEFAULT 'season',
        strategy_id TEXT NOT NULL,
        tone TEXT NOT NULL DEFAULT 'neutral',
        initial_capital REAL NOT NULL DEFAULT 500000,
        cash REAL NOT NULL DEFAULT 500000,
        status TEXT NOT NULL DEFAULT 'active',
        is_system INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT,
        adjust_count INTEGER NOT NULL DEFAULT 0,
        last_round_date TEXT,
        reset_note TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_arena_agent_owner ON arena_agents(owner_user_id);
      CREATE INDEX IF NOT EXISTS idx_arena_agent_season ON arena_agents(season_id, status);
      CREATE TABLE IF NOT EXISTS arena_holdings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id INTEGER NOT NULL,
        symbol TEXT NOT NULL,
        symbol_name TEXT,
        shares REAL NOT NULL DEFAULT 0,
        avg_cost REAL NOT NULL DEFAULT 0,
        updated_round_date TEXT,
        UNIQUE(agent_id, symbol)
      );
      CREATE INDEX IF NOT EXISTS idx_arena_holding_agent ON arena_holdings(agent_id);
      CREATE TABLE IF NOT EXISTS arena_trades (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id INTEGER NOT NULL,
        round_date TEXT NOT NULL,
        action TEXT NOT NULL,
        symbol TEXT,
        symbol_name TEXT,
        shares REAL,
        price REAL,
        fee REAL,
        tax REAL,
        reason TEXT,
        model TEXT,
        fallback_used INTEGER DEFAULT 0,
        error TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_arena_trade_agent ON arena_trades(agent_id, round_date);
      CREATE TABLE IF NOT EXISTS arena_equity_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id INTEGER NOT NULL,
        season_id INTEGER NOT NULL,
        round_date TEXT NOT NULL,
        cash REAL NOT NULL,
        equity REAL NOT NULL,
        return_pct REAL NOT NULL DEFAULT 0,
        UNIQUE(agent_id, round_date)
      );
      CREATE INDEX IF NOT EXISTS idx_arena_snapshot_agent ON arena_equity_snapshots(agent_id, round_date);

      UPDATE odd_lot_trades SET price = 34.15, volume = 19443, bid_price = 34.15, bid_volume = 8943, ask_price = 34.20, ask_volume = 6092 WHERE stock_id = '2887';
      UPDATE shareholder_gifts SET gift_name = '多用途矽膠隔熱餐墊(二入)', last_buy_date = '08/14' WHERE stock_id = '2887';
      UPDATE odd_lot_trades SET price = COALESCE(NULLIF(price, 0), bid_price, ask_price, 50.0) WHERE price IS NULL OR price <= 0;
      UPDATE odd_lot_trades SET price = bid_price WHERE price > 4000 AND stock_id NOT IN ('3008', '5274', '6669', '3661') AND bid_price > 0 AND bid_price < 2000;
    `)

    // 既有 portfolio_records 表補上 guest_uid（冪等；全新 DB 的 column 已存在時 ALTER 會拋錯，故獨立 try/catch）。
    try {
      _db.exec('ALTER TABLE portfolio_records ADD COLUMN guest_uid TEXT;')
    } catch {}
    // Issue #33：現價同步時間戳（冪等；migration 025 亦 covering，既有庫走任一條都可）。
    try {
      _db.exec('ALTER TABLE portfolio_records ADD COLUMN price_synced_at TEXT;')
    } catch {}
    try {
      _db.exec('CREATE INDEX IF NOT EXISTS idx_portfolio_guest ON portfolio_records(guest_uid, id)')
    } catch {}
    try {
      _db.exec('ALTER TABLE market_focus ADD COLUMN summary TEXT;')
    } catch {}
    // Issue #19 新聞影響結構化欄位（冪等；全新 DB 欄位已存在時 ALTER 會拋錯，故獨立 try/catch）。
    for (const col of [
      'impact_direction TEXT',
      'scope TEXT',
      'horizon TEXT',
      'affected_sectors TEXT',
      'action TEXT',
      'related_symbols TEXT',
    ]) {
      try {
        _db.exec(`ALTER TABLE market_focus ADD COLUMN ${col};`)
      } catch {}
    }

    // 既有 arena_agents 表補齊較晚期加入的欄位（冪等；全新 DB 欄位已存在時 ALTER 會拋錯，故獨立 try/catch）。
    try {
      _db.exec('ALTER TABLE arena_agents ADD COLUMN cash REAL NOT NULL DEFAULT 500000;')
    } catch {}
    try {
      _db.exec('ALTER TABLE arena_agents ADD COLUMN adjust_count INTEGER NOT NULL DEFAULT 0;')
    } catch {}
    try {
      _db.exec('ALTER TABLE arena_agents ADD COLUMN last_round_date TEXT;')
    } catch {}
    try {
      _db.exec('ALTER TABLE arena_agents ADD COLUMN reset_note TEXT;')
    } catch {}
    // Issue #198：analysis_records 建立者與軟刪除欄位（冪等補欄）。
    for (const col of ['user_id INTEGER', 'deleted_at TEXT', 'deleted_by INTEGER']) {
      try {
        _db.exec(`ALTER TABLE analysis_records ADD COLUMN ${col};`)
      } catch {}
    }
    try {
      _db.exec('ALTER TABLE arena_agents ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0;')
    } catch {}
    try {
      _db.exec('ALTER TABLE arena_agents ADD COLUMN personality TEXT;')
    } catch {}
    try {
      _db.exec('ALTER TABLE arena_agents ADD COLUMN strategy_params TEXT;')
    } catch {}
    try {
      _db.exec('ALTER TABLE arena_trades ADD COLUMN slot INTEGER;')
    } catch {}
    // Issue #101：twse_dividends 補 prev_close（除息日昨收；冪等；全新 DB 由 CREATE TABLE 帶欄位）。
    try {
      _db.exec('ALTER TABLE twse_dividends ADD COLUMN prev_close REAL;')
    } catch {}

    _db.exec(`
      CREATE TABLE IF NOT EXISTS arena_intraday_prices (
        round_date TEXT NOT NULL,
        symbol TEXT NOT NULL,
        slot INTEGER NOT NULL,
        time_label TEXT,
        price REAL NOT NULL,
        change_pct REAL,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        PRIMARY KEY (round_date, symbol, slot)
      );
      CREATE INDEX IF NOT EXISTS idx_arena_intraday_date ON arena_intraday_prices(round_date);

      CREATE TABLE IF NOT EXISTS arena_market_briefings (
        round_date TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        model TEXT,
        fallback_used INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );

      CREATE TABLE IF NOT EXISTS arena_decision_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id INTEGER NOT NULL,
        season_id INTEGER,
        round_date TEXT NOT NULL,
        phase TEXT NOT NULL,
        slot INTEGER,
        content TEXT NOT NULL,
        model TEXT,
        fallback_used INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_arena_decision_agent_date ON arena_decision_logs(agent_id, round_date);
      CREATE INDEX IF NOT EXISTS idx_arena_decision_round_date ON arena_decision_logs(round_date);

      CREATE TABLE IF NOT EXISTS arena_discussions (
        round_date TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        model TEXT,
        fallback_used INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );

      CREATE TABLE IF NOT EXISTS arena_round_progress (
        round_date TEXT NOT NULL,
        phase TEXT NOT NULL,
        note TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        PRIMARY KEY (round_date, phase)
      );

      CREATE TABLE IF NOT EXISTS arena_round_universe (
        round_date TEXT NOT NULL,
        symbol TEXT NOT NULL,
        name TEXT,
        PRIMARY KEY (round_date, symbol)
      );

      CREATE TABLE IF NOT EXISTS arena_tick_jobs (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        round_date TEXT    NOT NULL,
        phase      TEXT    NOT NULL,   -- premarket | slot | close
        slot       INTEGER,            -- phase=slot 時指定 slot index
        status     TEXT    NOT NULL DEFAULT 'running',  -- running | done | failed
        result     TEXT,               -- JSON：ArenaTickResult（done 時寫入）
        error      TEXT,               -- 失敗訊息（failed 時寫入）
        created_at TEXT    DEFAULT (datetime('now','localtime')),
        updated_at TEXT    DEFAULT (datetime('now','localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_arena_tick_jobs_round_phase_slot ON arena_tick_jobs(round_date, phase, slot);
      CREATE INDEX IF NOT EXISTS idx_arena_tick_jobs_status ON arena_tick_jobs(status);

      CREATE TABLE IF NOT EXISTS social_posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform TEXT NOT NULL,
        edition_key TEXT NOT NULL,
        content TEXT NOT NULL,
        image_url TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        container_id TEXT,
        external_id TEXT,
        error TEXT,
        published_at TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        UNIQUE (platform, edition_key)
      );
      CREATE INDEX IF NOT EXISTS idx_social_posts_platform_created ON social_posts(platform, created_at);

      CREATE TABLE IF NOT EXISTS social_card_images (
        edition_key TEXT NOT NULL,
        style TEXT NOT NULL,
        image_data BLOB NOT NULL,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        PRIMARY KEY (edition_key, style)
      );

CREATE TABLE IF NOT EXISTS market_focus_subscribers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active',
        token TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT DEFAULT (datetime('now','localtime')),
        unsubscribed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_market_focus_subscribers_status ON market_focus_subscribers(status);

      CREATE TABLE IF NOT EXISTS alert_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        email TEXT NOT NULL,
        alert_type TEXT NOT NULL,
        threshold_pct REAL,
        status TEXT NOT NULL DEFAULT 'active',
        unsubscribe_token TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_alert_subscriptions_user_type ON alert_subscriptions(user_id, alert_type);
      CREATE INDEX IF NOT EXISTS idx_alert_subscriptions_status_type ON alert_subscriptions(status, alert_type);

      CREATE TABLE IF NOT EXISTS alert_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        alert_type TEXT NOT NULL,
        symbol TEXT,
        event_key TEXT NOT NULL,
        email_subject TEXT,
        sent_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_alert_events_key ON alert_events(event_key);
      CREATE INDEX IF NOT EXISTS idx_alert_events_user_sent ON alert_events(user_id, sent_at);

      CREATE TABLE IF NOT EXISTS etf_dividend_composition (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT NOT NULL,
        eval_date TEXT NOT NULL,
        ex_date TEXT,
        pay_date TEXT,
        amount_per_unit REAL,
        dividend_ratio REAL,
        interest_ratio REAL,
        equalization_ratio REAL,
        capital_gain_ratio REAL,
        other_ratio REAL,
        dividend_54c_ratio REAL,
        dividend_71_ratio REAL,
        components_json TEXT,
        stage TEXT NOT NULL,
        announced_at TEXT NOT NULL,
        source_url TEXT,
        announcement_key TEXT NOT NULL,
        parse_status TEXT NOT NULL DEFAULT 'parsed',
        parse_source TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_etf_div_comp_key ON etf_dividend_composition(announcement_key);
      CREATE INDEX IF NOT EXISTS idx_etf_div_comp_symbol_eval ON etf_dividend_composition(symbol, eval_date);

      CREATE TABLE IF NOT EXISTS tdcc_weekly_distribution (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT NOT NULL,
        data_date TEXT NOT NULL,
        level INTEGER NOT NULL,
        people INTEGER NOT NULL,
        shares INTEGER NOT NULL,
        ratio_pct REAL NOT NULL,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tdcc_dist_key ON tdcc_weekly_distribution(symbol, data_date, level);
      CREATE INDEX IF NOT EXISTS idx_tdcc_dist_symbol_date ON tdcc_weekly_distribution(symbol, data_date);

      CREATE TABLE IF NOT EXISTS etf_rebalance_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        etf_symbol TEXT NOT NULL,
        index_name TEXT NOT NULL,
        announce_date TEXT NOT NULL,
        effective_date TEXT NOT NULL,
        symbol TEXT NOT NULL,
        action TEXT NOT NULL,
        weight_before REAL,
        weight_after REAL,
        aum_at_announce REAL,
        est_flow_twd REAL,
        source_url TEXT NOT NULL,
        source_note TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_etf_rebalance_key ON etf_rebalance_events(etf_symbol, effective_date, symbol, action);
      CREATE INDEX IF NOT EXISTS idx_etf_rebalance_effective ON etf_rebalance_events(effective_date);
      CREATE INDEX IF NOT EXISTS idx_etf_rebalance_etf ON etf_rebalance_events(etf_symbol, effective_date);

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
      CREATE INDEX IF NOT EXISTS idx_recognition_events_created_at ON recognition_events(created_at);
      CREATE INDEX IF NOT EXISTS idx_recognition_events_user ON recognition_events(user_id, created_at);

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
      CREATE INDEX IF NOT EXISTS idx_recognition_field_edits_created_at ON recognition_field_edits(created_at);
      CREATE INDEX IF NOT EXISTS idx_recognition_field_edits_event ON recognition_field_edits(recognition_event_id);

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

      CREATE TABLE IF NOT EXISTS etf_rebalance_stats_snapshot (
        snapshot_key TEXT PRIMARY KEY,
        stats_json TEXT NOT NULL,
        computed_at TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT DEFAULT (datetime('now','localtime'))
      );

      CREATE TABLE IF NOT EXISTS cycle_entry_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        edition_date TEXT NOT NULL,
        symbol TEXT NOT NULL,
        name TEXT,
        market_cap REAL,
        signal_rank INTEGER,
        price REAL,
        entry_price_hint REAL,
        score INTEGER NOT NULL DEFAULT 0,
        matched_rules TEXT NOT NULL DEFAULT '',
        cycle_stage TEXT,
        pct_off_52w_high REAL,
        pct_off_52w_low REAL,
        rsi REAL,
        ma20 REAL,
        ma60 REAL,
        macd_hist REAL,
        llm_note TEXT,
        bt_total_signals INTEGER DEFAULT 0,
        bt_wins INTEGER DEFAULT 0,
        bt_losses INTEGER DEFAULT 0,
        bt_neutral INTEGER DEFAULT 0,
        bt_win_rate REAL,
        bt_avg_days REAL,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_cycle_entry_signals_date ON cycle_entry_signals(edition_date);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_cycle_entry_signals_unique ON cycle_entry_signals(edition_date, symbol);

      CREATE TABLE IF NOT EXISTS cycle_entry_meta (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        edition_date TEXT NOT NULL UNIQUE,
        summary TEXT,
        signal_count INTEGER NOT NULL DEFAULT 0,
        generated_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_cycle_entry_meta_date ON cycle_entry_meta(edition_date);

      CREATE TABLE IF NOT EXISTS sync_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_type TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'running',
        stage TEXT,
        count INTEGER,
        edition_key TEXT,
        error TEXT,
        payload TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_sync_jobs_type_status ON sync_jobs(job_type, status);
      CREATE INDEX IF NOT EXISTS idx_sync_jobs_updated ON sync_jobs(updated_at);

      CREATE TABLE IF NOT EXISTS stock_names (
        symbol     TEXT PRIMARY KEY,
        name_zh    TEXT,
        name_en    TEXT,
        name_ja    TEXT,
        market     TEXT NOT NULL DEFAULT 'TW',
        source     TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_stock_names_market ON stock_names(market);

      CREATE TABLE IF NOT EXISTS llm_usage_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project TEXT DEFAULT 'vestential',
        agent TEXT NOT NULL,
        model TEXT NOT NULL,
        usedFallback INTEGER DEFAULT 0,
        promptTokens INTEGER DEFAULT 0,
        completionTokens INTEGER DEFAULT 0,
        totalTokens INTEGER DEFAULT 0,
        cost_twd REAL DEFAULT 0.0,
        execution_ms INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_llm_usage_created ON llm_usage_logs(created_at);
      CREATE INDEX IF NOT EXISTS idx_llm_usage_agent ON llm_usage_logs(agent);
      CREATE INDEX IF NOT EXISTS idx_llm_usage_project ON llm_usage_logs(project);

      CREATE TABLE IF NOT EXISTS api_error_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        route TEXT NOT NULL,
        method TEXT NOT NULL DEFAULT 'GET',
        status_code INTEGER DEFAULT 500,
        duration_ms INTEGER DEFAULT 0,
        actor_type TEXT NOT NULL DEFAULT 'guest',
        user_id INTEGER,
        user_email TEXT,
        client_ip TEXT,
        user_agent TEXT,
        recovered INTEGER DEFAULT 0,
        error_message TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_api_error_created ON api_error_logs(created_at);
      CREATE INDEX IF NOT EXISTS idx_api_error_category ON api_error_logs(category);

      CREATE TABLE IF NOT EXISTS analysis_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        ticker TEXT NOT NULL,
        date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'running',
        enabled_agents TEXT NOT NULL DEFAULT '[]',
        agent_states TEXT NOT NULL DEFAULT '{}',
        state_snapshot TEXT NOT NULL DEFAULT '{}',
        failed_agent TEXT,
        error TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_analysis_jobs_user ON analysis_jobs(user_id);
      CREATE INDEX IF NOT EXISTS idx_analysis_jobs_ticker ON analysis_jobs(ticker);
      CREATE INDEX IF NOT EXISTS idx_analysis_jobs_status ON analysis_jobs(status);

      CREATE TABLE IF NOT EXISTS trade_journal (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        trade_date TEXT NOT NULL,
        symbol TEXT NOT NULL,
        direction TEXT NOT NULL,
        entry_price REAL NOT NULL,
        exit_price REAL NOT NULL,
        shares REAL NOT NULL,
        reason TEXT NOT NULL,
        stop_loss_obeyed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_trade_journal_user ON trade_journal(user_id, id);
      CREATE INDEX IF NOT EXISTS idx_trade_journal_date ON trade_journal(user_id, trade_date);

      -- Issue #35：TWSE 除息快取（TWT48U；UNIQUE 防重抓冪等）。
      -- Issue #101：prev_close（除息日昨收＝TWT49U「除權息前收盤價」）供逐年已實現殖利率。
      CREATE TABLE IF NOT EXISTS twse_dividends (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT NOT NULL,
        ex_date TEXT NOT NULL,
        cash_dividend REAL NOT NULL,
        prev_close REAL,
        pay_date TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        UNIQUE (symbol, ex_date)
      );
      CREATE INDEX IF NOT EXISTS idx_twse_dividends_ex_date ON twse_dividends(ex_date);
      CREATE INDEX IF NOT EXISTS idx_twse_dividends_symbol ON twse_dividends(symbol);

      -- Issue #54：競技場股利入帳去重（UNIQUE(agent_id, symbol, ex_date) 防重發冪等）。
      CREATE TABLE IF NOT EXISTS arena_dividend_credits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id INTEGER NOT NULL,
        symbol TEXT NOT NULL,
        ex_date TEXT NOT NULL,
        shares REAL NOT NULL,
        amount REAL NOT NULL,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        UNIQUE (agent_id, symbol, ex_date)
      );
      CREATE INDEX IF NOT EXISTS idx_arena_dividend_credits_agent ON arena_dividend_credits(agent_id);
      CREATE INDEX IF NOT EXISTS idx_arena_dividend_credits_symbol_ex ON arena_dividend_credits(symbol, ex_date);

      -- Issue #69：零股存股試算所計畫儲存（獨立表 dca_plans，不混入 portfolio_records 真實持倉；
      -- 「計畫 vs 實際」對帳才乾淨；訪客以 guest_uid 隔離，沿 portfolio_records 訪客模式）。
      CREATE TABLE IF NOT EXISTS dca_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 0,
        guest_uid TEXT,
        symbol TEXT NOT NULL,
        symbol_name TEXT,
        monthly_amount REAL NOT NULL,
        years INTEGER NOT NULL,
        dividend_mode TEXT NOT NULL DEFAULT 'reinvest',
        include_fees INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_dca_plans_user ON dca_plans(user_id);
      CREATE INDEX IF NOT EXISTS idx_dca_plans_guest ON dca_plans(guest_uid);

      -- Issue #121：零股頁「板塊」篩選用的 TWSE 官方產業別（t187ap03_L）。
      -- stock_id 主鍵 ⇒ 重複同步為 upsert（INSERT OR REPLACE / MERGE）不長重複列。
      CREATE TABLE IF NOT EXISTS stock_industry (
        stock_id      TEXT PRIMARY KEY,
        industry_code TEXT,
        industry_name TEXT,
        market        TEXT,
        updated_at    TEXT
      );
      -- Issue #74：大盤水位儀表板（加權指數 PER/PBR/殖利率歷史分位與水位燈號）。
      CREATE TABLE IF NOT EXISTS market_levels (
        trade_date           TEXT PRIMARY KEY,
        taiex                REAL,
        pe_ratio             REAL,
        pb_ratio             REAL,
        dividend_yield       REAL,
        pe_percentile        REAL,
        pb_percentile        REAL,
        composite_percentile REAL,
        level_status         TEXT,
        updated_at           TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_market_levels_trade_date ON market_levels(trade_date DESC);

      -- Issue #78：daily_movers（收盤異動日報：漲跌停、爆量、處置注意、法人大買賣超與量比歷史）。
      CREATE TABLE IF NOT EXISTS daily_movers (
        trade_date           TEXT PRIMARY KEY,
        summary_text         TEXT,
        breadth_json         TEXT,
        limit_up_json        TEXT,
        limit_down_json      TEXT,
        volume_surge_json    TEXT,
        punish_json          TEXT,
        notice_json          TEXT,
        inst_buy_json        TEXT,
        inst_sell_json       TEXT,
        volume_history_json  TEXT,
        degraded             INTEGER DEFAULT 0,
        degraded_reason      TEXT,
        updated_at           TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_daily_movers_trade_date ON daily_movers(trade_date DESC);


    `)

    try {
      const cols = _db.prepare('PRAGMA table_info(twse_dividends)').all() as { name: string }[]
      if (!cols.some((c) => c.name === 'pay_date')) {
        _db.exec('ALTER TABLE twse_dividends ADD COLUMN pay_date TEXT')
      }
    } catch {}

    return _db
  } catch (err) {
    console.error('[SQLite] Failed to initialize (falling back to memory):', err)
    _dbFailed = true
    return null
  }
}

// ─── Azure SQL connection pool ───────────────────────────────────
async function getAzurePool(): Promise<sql.ConnectionPool | null> {
  if (_pool) {
    if (_pool.connected) return _pool
    _pool = null
  }
  if (Date.now() < _poolRetryAfter) return null
  if (_poolConnectPromise) return _poolConnectPromise

  _poolConnectPromise = (async () => {
    try {
      const pool = await new sql.ConnectionPool(buildAzurePoolConfig(DATABASE_URL)).connect()
      pool.on('error', (err) => {
        console.error('[AzureSQL] Pool error (resetting pool for reconnect):', err)
        if (_pool === pool) _pool = null
      })
      _pool = pool
      _poolRetryAfter = 0
      console.log('[AzureSQL] Connected successfully')
      // Issue #461：重連跳過已完成的 schema 初始化，直接回傳 pool 供查詢。
      if (_azureSchemaInitialized) return _pool

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'odd_lot_trades')
      BEGIN
        CREATE TABLE odd_lot_trades (
          id         INT IDENTITY(1,1) PRIMARY KEY,
          date       NVARCHAR(20) NOT NULL,
          stock_id   NVARCHAR(20) NOT NULL,
          stock_name NVARCHAR(100) NOT NULL,
          price      FLOAT,
          volume     INT,
          bid_price  FLOAT,
          bid_volume INT,
          ask_price  FLOAT,
          ask_volume INT,
          created_at DATETIME DEFAULT GETDATE(),
          CONSTRAINT uq_odd_lot UNIQUE (date, stock_id)
        );
        CREATE INDEX idx_odd_lot_date ON odd_lot_trades(date);
        CREATE INDEX idx_odd_lot_stock ON odd_lot_trades(stock_id);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'shareholder_gifts')
      BEGIN
        CREATE TABLE shareholder_gifts (
          id                   INT IDENTITY(1,1) PRIMARY KEY,
          stock_id             NVARCHAR(20) NOT NULL,
          stock_name           NVARCHAR(100) NOT NULL,
          meeting_date         NVARCHAR(20),
          last_buy_date        NVARCHAR(20),
          gift_name            NVARCHAR(500),
          gift_status          NVARCHAR(50),
          claim_rule           NVARCHAR(50),
          claim_rule_source    NVARCHAR(50),
          mops_gift_text       NVARCHAR(MAX),
          mops_meeting_date    NVARCHAR(50),
          mops_source_url      NVARCHAR(1000),
          mops_updated_at      NVARCHAR(50),
          distribution_method  NVARCHAR(200),
          distribution_location NVARCHAR(500),
          source_url           NVARCHAR(1000),
          created_at           DATETIME DEFAULT GETDATE(),
          CONSTRAINT uq_gift UNIQUE (stock_id, meeting_date)
        );
        CREATE INDEX idx_gift_stock ON shareholder_gifts(stock_id);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'analysis_records')
      BEGIN
        CREATE TABLE analysis_records (
          id                   INT IDENTITY(1,1) PRIMARY KEY,
          ticker               NVARCHAR(20) NOT NULL,
          recommendation       NVARCHAR(50) NOT NULL,
          summary              NVARCHAR(MAX),
          full_report_json     NVARCHAR(MAX) NOT NULL,
          model_usage          NVARCHAR(4000),
          primary_models       NVARCHAR(500),
          fallback_used        NVARCHAR(10),
          fallback_count       INT DEFAULT 0,
          user_id              INT NULL,
          deleted_at           NVARCHAR(40) NULL,
          deleted_by           INT NULL,
          created_at           DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_analysis_ticker ON analysis_records(ticker);
        CREATE INDEX idx_analysis_created ON analysis_records(created_at);
      END
      IF COL_LENGTH('analysis_records', 'user_id') IS NULL
        ALTER TABLE analysis_records ADD user_id INT NULL;
      IF COL_LENGTH('analysis_records', 'deleted_at') IS NULL
        ALTER TABLE analysis_records ADD deleted_at NVARCHAR(40) NULL;
      IF COL_LENGTH('analysis_records', 'deleted_by') IS NULL
        ALTER TABLE analysis_records ADD deleted_by INT NULL;
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'historical_shareholder_gifts')
      BEGIN
        CREATE TABLE historical_shareholder_gifts (
          id           INT IDENTITY(1,1) PRIMARY KEY,
          stock_id     NVARCHAR(20) NOT NULL,
          stock_name   NVARCHAR(100),
          year         INT NOT NULL,
          gift_name    NVARCHAR(500) NOT NULL,
          created_at   DATETIME DEFAULT GETDATE(),
          CONSTRAINT uq_hist_gift UNIQUE (stock_id, year)
        );
        CREATE INDEX idx_historical_gifts_stock ON historical_shareholder_gifts(stock_id);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'users')
      BEGIN
        CREATE TABLE users (
          id           INT IDENTITY(1,1) PRIMARY KEY,
          email        NVARCHAR(255),
          display_name NVARCHAR(100),
          avatar_url   NVARCHAR(500),
          created_at   DATETIME DEFAULT GETDATE()
        );
        CREATE TABLE user_identities (
          id               INT IDENTITY(1,1) PRIMARY KEY,
          user_id          INT NOT NULL,
          provider         NVARCHAR(20) NOT NULL,
          provider_user_id NVARCHAR(100) NOT NULL,
          provider_email   NVARCHAR(255),
          created_at       DATETIME DEFAULT GETDATE(),
          CONSTRAINT uq_identity UNIQUE (provider, provider_user_id)
        );
        CREATE INDEX idx_identities_user ON user_identities(user_id);
        CREATE TABLE api_usage (
          id         INT IDENTITY(1,1) PRIMARY KEY,
          user_id    INT NOT NULL,
          usage_date NVARCHAR(10) NOT NULL,
          count      INT DEFAULT 0,
          CONSTRAINT uq_api_usage UNIQUE (user_id, usage_date)
        );
        CREATE INDEX idx_api_usage_user ON api_usage(user_id);
      END
    `)

    // 即使 users 已存在，也要確保後續加入的表有建立：
    // 若是把這些 CREATE 包在「users 不存在才建」的守衛內，已上線的 DB 會永遠漏建，
    // 造成 consumeRecognitionQuota / 存持股永遠失敗。改用 per-table 獨立守衛。
    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'recognition_usage')
      BEGIN
        CREATE TABLE recognition_usage (
          id         INT IDENTITY(1,1) PRIMARY KEY,
          user_id    INT NOT NULL,
          usage_date NVARCHAR(10) NOT NULL,
          count      INT DEFAULT 0,
          CONSTRAINT uq_recognition_usage UNIQUE (user_id, usage_date)
        );
        CREATE INDEX idx_recognition_usage_user ON recognition_usage(user_id);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'agent_settings')
      BEGIN
        CREATE TABLE agent_settings (
          setting_key NVARCHAR(120) PRIMARY KEY,
          value       NVARCHAR(MAX),
          category    NVARCHAR(50),
          label       NVARCHAR(200),
          updated_at  DATETIME DEFAULT GETDATE()
        );
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'placement_events')
      BEGIN
        CREATE TABLE placement_events (
          id         INT IDENTITY(1,1) PRIMARY KEY,
          event      NVARCHAR(30) NOT NULL,
          symbol     NVARCHAR(20),
          user_id    INT,
          created_at DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_placement_event ON placement_events(event, created_at);
        CREATE INDEX idx_placement_user ON placement_events(user_id);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'portfolio_records')
      BEGIN
        CREATE TABLE portfolio_records (
          id                   INT IDENTITY(1,1) PRIMARY KEY,
          user_id              INT NOT NULL,
          guest_uid            NVARCHAR(64),
          market               NVARCHAR(10) NOT NULL,
          symbol               NVARCHAR(30) NOT NULL,
          symbol_name          NVARCHAR(255),
          shares               FLOAT NOT NULL,
          cost                 FLOAT NOT NULL,
          current_price        FLOAT NOT NULL,
          dividend             FLOAT NOT NULL,
          cost_basis           FLOAT NOT NULL,
          market_value         FLOAT NOT NULL,
          unrealized_pnl       FLOAT NOT NULL,
          unrealized_pnl_pct   FLOAT NOT NULL,
          total_return         FLOAT NOT NULL,
          total_return_pct     FLOAT NOT NULL,
          yield_on_cost        FLOAT NOT NULL,
          strategy             NVARCHAR(50),
          recommendation       NVARCHAR(20),
          summary              NVARCHAR(MAX),
          report_json          NVARCHAR(MAX),
          price_synced_at      DATETIME,
          created_at           DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_portfolio_user ON portfolio_records(user_id, id);
      END
    `)

    // 既有表補 guest_uid（冪等）+ guest 索引 + 認領碼表
    await _pool.request().query(`
      IF COL_LENGTH('portfolio_records', 'guest_uid') IS NULL
        ALTER TABLE portfolio_records ADD guest_uid NVARCHAR(64);
      IF COL_LENGTH('portfolio_records', 'price_synced_at') IS NULL
        ALTER TABLE portfolio_records ADD price_synced_at DATETIME;
      IF NOT EXISTS (SELECT * FROM sys.indexes WHERE name = 'idx_portfolio_guest')
        CREATE INDEX idx_portfolio_guest ON portfolio_records(guest_uid, id);
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'portfolio_transactions')
      BEGIN
        CREATE TABLE portfolio_transactions (
          id                INT IDENTITY(1,1) PRIMARY KEY,
          user_id           INT NOT NULL DEFAULT 0,
          guest_uid         NVARCHAR(64),
          market            NVARCHAR(10) NOT NULL,
          symbol            NVARCHAR(30) NOT NULL,
          symbol_name       NVARCHAR(255),
          side              NVARCHAR(10) NOT NULL,
          shares            FLOAT NOT NULL,
          price             FLOAT NOT NULL,
          fee               FLOAT NOT NULL DEFAULT 0,
          tax               FLOAT NOT NULL DEFAULT 0,
          total_amount      FLOAT NOT NULL,
          realized_pnl      FLOAT,
          realized_pnl_pct  FLOAT,
          trade_date        NVARCHAR(20) NOT NULL,
          note              NVARCHAR(500),
          created_at        DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_ptx_user ON portfolio_transactions(user_id, id);
        CREATE INDEX idx_ptx_guest ON portfolio_transactions(guest_uid, id);
      END
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'claim_codes')
      BEGIN
        CREATE TABLE claim_codes (
          code_hash  NVARCHAR(64) PRIMARY KEY,
          guest_uid  NVARCHAR(64) NOT NULL,
          created_at DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_claim_guest ON claim_codes(guest_uid);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'market_focus')
      BEGIN
        CREATE TABLE market_focus (
          id           INT IDENTITY(1,1) PRIMARY KEY,
          title        NVARCHAR(500) NOT NULL,
          url          NVARCHAR(2000) NOT NULL,
          source       NVARCHAR(200),
          published_at NVARCHAR(100),
          reason       NVARCHAR(MAX),
          content      NVARCHAR(MAX),
          source_url   NVARCHAR(2000),
          impact_direction NVARCHAR(20),
          scope        NVARCHAR(200),
          horizon      NVARCHAR(200),
          affected_sectors NVARCHAR(500),
          action       NVARCHAR(500),
          related_symbols NVARCHAR(200),
          created_at   DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_market_focus_created ON market_focus(created_at);
        CREATE TABLE market_focus_meta (
          id           INT IDENTITY(1,1) PRIMARY KEY,
          summary      NVARCHAR(MAX) NOT NULL,
          generated_at NVARCHAR(100),
          created_at   DATETIME DEFAULT GETDATE()
        );
      END
    `)

    // 既有 market_focus 表補齊新欄位（冪等），並建立 market_focus_meta（若尚未存在）。
    await _pool.request().query(`
      IF COL_LENGTH('market_focus', 'content') IS NULL
        ALTER TABLE market_focus ADD content NVARCHAR(MAX);
      IF COL_LENGTH('market_focus', 'source_url') IS NULL
        ALTER TABLE market_focus ADD source_url NVARCHAR(2000);
      IF COL_LENGTH('market_focus', 'reason') IS NULL
        ALTER TABLE market_focus ADD reason NVARCHAR(MAX);
      IF COL_LENGTH('market_focus', 'summary') IS NULL
        ALTER TABLE market_focus ADD summary NVARCHAR(MAX);
      IF COL_LENGTH('market_focus', 'impact_direction') IS NULL
        ALTER TABLE market_focus ADD impact_direction NVARCHAR(20);
      IF COL_LENGTH('market_focus', 'scope') IS NULL
        ALTER TABLE market_focus ADD scope NVARCHAR(200);
      IF COL_LENGTH('market_focus', 'horizon') IS NULL
        ALTER TABLE market_focus ADD horizon NVARCHAR(200);
      IF COL_LENGTH('market_focus', 'affected_sectors') IS NULL
        ALTER TABLE market_focus ADD affected_sectors NVARCHAR(500);
      IF COL_LENGTH('market_focus', 'action') IS NULL
        ALTER TABLE market_focus ADD action NVARCHAR(500);
      IF COL_LENGTH('market_focus', 'related_symbols') IS NULL
        ALTER TABLE market_focus ADD related_symbols NVARCHAR(200);
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'market_focus_meta')
      BEGIN
        CREATE TABLE market_focus_meta (
          id           INT IDENTITY(1,1) PRIMARY KEY,
          summary      NVARCHAR(MAX) NOT NULL,
          generated_at NVARCHAR(100),
          created_at   DATETIME DEFAULT GETDATE()
        );
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'market_focus_logs')
      BEGIN
        CREATE TABLE market_focus_logs (
          id          INT IDENTITY(1,1) PRIMARY KEY,
          source      NVARCHAR(60) NOT NULL,
          level       NVARCHAR(10) NOT NULL,
          code        NVARCHAR(60),
          job_id      NVARCHAR(80),
          edition_key NVARCHAR(100),
          message     NVARCHAR(MAX) NOT NULL,
          detail      NVARCHAR(MAX),
          created_at  DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_mf_logs_created ON market_focus_logs(created_at);
        CREATE INDEX idx_mf_logs_source ON market_focus_logs(source);
      END

      -- Issue #49 川普風向燈：只新增表，不動現有表
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'market_focus_wind')
      BEGIN
        CREATE TABLE market_focus_wind (
          id           INT IDENTITY(1,1) PRIMARY KEY,
          direction    NVARCHAR(20) NOT NULL DEFAULT 'none',
          note         NVARCHAR(500),
          related_urls NVARCHAR(MAX),
          generated_at NVARCHAR(100),
          created_at   DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_market_focus_wind_generated ON market_focus_wind(generated_at);
      END
    `)

    // ── AI Agent 競技場 (arena_*)：沿用 per-table 獨立守衛，已上線 DB 也能補建 ──
    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_seasons')
      BEGIN
        CREATE TABLE arena_seasons (
          id INT IDENTITY(1,1) PRIMARY KEY,
          name NVARCHAR(100) NOT NULL UNIQUE,
          status NVARCHAR(20) NOT NULL DEFAULT 'registration',
          start_date NVARCHAR(20),
          end_date NVARCHAR(20),
          registration_start NVARCHAR(20),
          registration_end NVARCHAR(20),
          created_at DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_arena_season_status ON arena_seasons(status);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_agents')
      BEGIN
        CREATE TABLE arena_agents (
          id INT IDENTITY(1,1) PRIMARY KEY,
          season_id INT NOT NULL,
          owner_user_id INT NOT NULL DEFAULT 0,
          name NVARCHAR(80) NOT NULL,
          division NVARCHAR(10) NOT NULL DEFAULT 'season',
          strategy_id NVARCHAR(40) NOT NULL,
          tone NVARCHAR(20) NOT NULL DEFAULT 'neutral',
          initial_capital FLOAT NOT NULL DEFAULT 500000,
          cash FLOAT NOT NULL DEFAULT 500000,
          status NVARCHAR(10) NOT NULL DEFAULT 'active',
          is_system INT NOT NULL DEFAULT 0,
          joined_at NVARCHAR(20),
          adjust_count INT NOT NULL DEFAULT 0,
          last_round_date NVARCHAR(20),
          reset_note NVARCHAR(200),
          created_at DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_arena_agent_owner ON arena_agents(owner_user_id);
        CREATE INDEX idx_arena_agent_season ON arena_agents(season_id, status);
      END

      IF COL_LENGTH('arena_agents', 'cash') IS NULL
        ALTER TABLE arena_agents ADD cash FLOAT NOT NULL DEFAULT 500000;
      IF COL_LENGTH('arena_agents', 'adjust_count') IS NULL
        ALTER TABLE arena_agents ADD adjust_count INT NOT NULL DEFAULT 0;
      IF COL_LENGTH('arena_agents', 'last_round_date') IS NULL
        ALTER TABLE arena_agents ADD last_round_date NVARCHAR(20);
      IF COL_LENGTH('arena_agents', 'reset_note') IS NULL
        ALTER TABLE arena_agents ADD reset_note NVARCHAR(200);
      IF COL_LENGTH('arena_agents', 'is_system') IS NULL
        ALTER TABLE arena_agents ADD is_system INT NOT NULL DEFAULT 0;
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_holdings')
      BEGIN
        CREATE TABLE arena_holdings (
          id INT IDENTITY(1,1) PRIMARY KEY,
          agent_id INT NOT NULL,
          symbol NVARCHAR(20) NOT NULL,
          symbol_name NVARCHAR(100),
          shares FLOAT NOT NULL DEFAULT 0,
          avg_cost FLOAT NOT NULL DEFAULT 0,
          updated_round_date NVARCHAR(20),
          CONSTRAINT uq_arena_holding UNIQUE (agent_id, symbol)
        );
        CREATE INDEX idx_arena_holding_agent ON arena_holdings(agent_id);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_trades')
      BEGIN
        CREATE TABLE arena_trades (
          id INT IDENTITY(1,1) PRIMARY KEY,
          agent_id INT NOT NULL,
          round_date NVARCHAR(20) NOT NULL,
          action NVARCHAR(10) NOT NULL,
          symbol NVARCHAR(20),
          symbol_name NVARCHAR(100),
          shares FLOAT,
          price FLOAT,
          fee FLOAT,
          tax FLOAT,
          reason NVARCHAR(MAX),
          model NVARCHAR(100),
          fallback_used INT DEFAULT 0,
          error NVARCHAR(500),
          created_at DATETIME DEFAULT GETDATE()
        );
        CREATE INDEX idx_arena_trade_agent ON arena_trades(agent_id, round_date);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_equity_snapshots')
      BEGIN
        CREATE TABLE arena_equity_snapshots (
          id INT IDENTITY(1,1) PRIMARY KEY,
          agent_id INT NOT NULL,
          season_id INT NOT NULL,
          round_date NVARCHAR(20) NOT NULL,
          cash FLOAT NOT NULL,
          equity FLOAT NOT NULL,
          return_pct FLOAT NOT NULL DEFAULT 0,
          CONSTRAINT uq_arena_snapshot UNIQUE (agent_id, round_date)
        );
        CREATE INDEX idx_arena_snapshot_agent ON arena_equity_snapshots(agent_id, round_date);
      END

      IF COL_LENGTH('arena_agents', 'personality') IS NULL
        ALTER TABLE arena_agents ADD personality NVARCHAR(100);
      IF COL_LENGTH('arena_agents', 'strategy_params') IS NULL
        ALTER TABLE arena_agents ADD strategy_params NVARCHAR(MAX);
      IF COL_LENGTH('arena_trades', 'slot') IS NULL
        ALTER TABLE arena_trades ADD slot INT;

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_intraday_prices')
      BEGIN
        CREATE TABLE arena_intraday_prices (
          round_date NVARCHAR(20) NOT NULL,
          symbol NVARCHAR(20) NOT NULL,
          slot INT NOT NULL,
          time_label NVARCHAR(20),
          price FLOAT NOT NULL,
          change_pct FLOAT,
          created_at DATETIME2 DEFAULT GETDATE(),
          CONSTRAINT pk_arena_intraday PRIMARY KEY (round_date, symbol, slot)
        );
        CREATE INDEX idx_arena_intraday_date ON arena_intraday_prices(round_date);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_market_briefings')
      BEGIN
        CREATE TABLE arena_market_briefings (
          round_date NVARCHAR(20) PRIMARY KEY,
          content NVARCHAR(MAX) NOT NULL,
          model NVARCHAR(100),
          fallback_used INT DEFAULT 0,
          created_at DATETIME2 DEFAULT GETDATE()
        );
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_decision_logs')
      BEGIN
        CREATE TABLE arena_decision_logs (
          id INT IDENTITY(1,1) PRIMARY KEY,
          agent_id INT NOT NULL,
          season_id INT,
          round_date NVARCHAR(20) NOT NULL,
          phase NVARCHAR(20) NOT NULL,
          slot INT,
          content NVARCHAR(MAX) NOT NULL,
          model NVARCHAR(100),
          fallback_used INT DEFAULT 0,
          created_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_arena_decision_agent_date ON arena_decision_logs(agent_id, round_date);
        CREATE INDEX idx_arena_decision_round_date ON arena_decision_logs(round_date);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_discussions')
      BEGIN
        CREATE TABLE arena_discussions (
          round_date NVARCHAR(20) PRIMARY KEY,
          content NVARCHAR(MAX) NOT NULL,
          model NVARCHAR(100),
          fallback_used INT DEFAULT 0,
          created_at DATETIME2 DEFAULT GETDATE()
        );
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_round_progress')
      BEGIN
        CREATE TABLE arena_round_progress (
          round_date NVARCHAR(20) NOT NULL,
          phase NVARCHAR(40) NOT NULL,
          note NVARCHAR(500),
          created_at DATETIME2 DEFAULT GETDATE(),
          CONSTRAINT pk_arena_round_progress PRIMARY KEY (round_date, phase)
        );
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_round_universe')
      BEGIN
        CREATE TABLE arena_round_universe (
          round_date NVARCHAR(20) NOT NULL,
          symbol NVARCHAR(20) NOT NULL,
          name NVARCHAR(100),
          CONSTRAINT pk_arena_round_universe PRIMARY KEY (round_date, symbol)
        );
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_tick_jobs')
      BEGIN
        CREATE TABLE arena_tick_jobs (
          id         INT IDENTITY(1,1) PRIMARY KEY,
          round_date NVARCHAR(20) NOT NULL,
          phase      NVARCHAR(40) NOT NULL,   -- premarket | slot | close
          slot       INT,
          status     NVARCHAR(20) NOT NULL DEFAULT 'running',  -- running | done | failed
          result     NVARCHAR(MAX),           -- JSON：ArenaTickResult（done 時寫入）
          error      NVARCHAR(MAX),           -- 失敗訊息（failed 時寫入）
          created_at DATETIME2 DEFAULT GETDATE(),
          updated_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_arena_tick_jobs_key ON arena_tick_jobs(round_date, phase, slot);
        CREATE INDEX idx_arena_tick_jobs_status ON arena_tick_jobs(status);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'sync_jobs')
      BEGIN
        CREATE TABLE sync_jobs (
          id          INT IDENTITY(1,1) PRIMARY KEY,
          job_type    NVARCHAR(40) NOT NULL,                -- cycle-entry | market-focus
          kind        NVARCHAR(40) NOT NULL,                -- refresh | dry | publish
          status      NVARCHAR(20) NOT NULL DEFAULT 'running',  -- running | done | failed
          stage       NVARCHAR(60),
          count       INT,
          edition_key NVARCHAR(100),
          error       NVARCHAR(MAX),
          payload     NVARCHAR(MAX),                        -- JSON：乾跑結果／社群結果
          created_at  DATETIME2 DEFAULT GETDATE(),
          updated_at  DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_sync_jobs_type_status ON sync_jobs(job_type, status);
        CREATE INDEX idx_sync_jobs_updated ON sync_jobs(updated_at);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'stock_names')
      BEGIN
        CREATE TABLE stock_names (
          symbol     NVARCHAR(32) PRIMARY KEY,
          name_zh    NVARCHAR(200),
          name_en    NVARCHAR(200),
          name_ja    NVARCHAR(200),
          market     NVARCHAR(16) NOT NULL DEFAULT 'TW',
          source     NVARCHAR(64),
          updated_at NVARCHAR(40) NOT NULL
        );
        CREATE INDEX idx_stock_names_market ON stock_names(market);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'social_posts')
      BEGIN
        CREATE TABLE social_posts (
          id INT IDENTITY(1,1) PRIMARY KEY,
          platform NVARCHAR(20) NOT NULL,
          edition_key NVARCHAR(100) NOT NULL,
          content NVARCHAR(MAX) NOT NULL,
          image_url NVARCHAR(500),
          status NVARCHAR(30) NOT NULL DEFAULT 'pending',
          container_id NVARCHAR(100),
          external_id NVARCHAR(100),
          error NVARCHAR(MAX),
          published_at DATETIME2,
          created_at DATETIME2 DEFAULT GETDATE(),
          CONSTRAINT uq_social_post UNIQUE (platform, edition_key)
        );
        CREATE INDEX idx_social_posts_platform_created ON social_posts(platform, created_at);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'social_card_images')
      BEGIN
        CREATE TABLE social_card_images (
          edition_key NVARCHAR(100) NOT NULL,
          style NVARCHAR(20) NOT NULL,
          image_data VARBINARY(MAX) NOT NULL,
          created_at DATETIME2 DEFAULT GETDATE(),
          CONSTRAINT pk_social_card_images PRIMARY KEY (edition_key, style)
        );
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'market_focus_subscribers')
      BEGIN
        CREATE TABLE market_focus_subscribers (
          id INT IDENTITY(1,1) PRIMARY KEY,
          email NVARCHAR(255) NOT NULL UNIQUE,
          status NVARCHAR(20) NOT NULL DEFAULT 'active',
          token NVARCHAR(100) NOT NULL,
          created_at DATETIME2 DEFAULT GETDATE(),
          updated_at DATETIME2 DEFAULT GETDATE(),
          unsubscribed_at DATETIME2
        );
        CREATE INDEX idx_market_focus_subscribers_status ON market_focus_subscribers(status);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'alert_subscriptions')
      BEGIN
        CREATE TABLE alert_subscriptions (
          id INT IDENTITY(1,1) PRIMARY KEY,
          user_id INT NOT NULL,
          email NVARCHAR(255) NOT NULL,
          alert_type NVARCHAR(20) NOT NULL,
          threshold_pct FLOAT,
          status NVARCHAR(20) NOT NULL DEFAULT 'active',
          unsubscribe_token NVARCHAR(100) NOT NULL,
          created_at DATETIME2 DEFAULT GETDATE(),
          updated_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE UNIQUE INDEX idx_alert_subscriptions_user_type ON alert_subscriptions(user_id, alert_type);
        CREATE INDEX idx_alert_subscriptions_status_type ON alert_subscriptions(status, alert_type);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'alert_events')
      BEGIN
        CREATE TABLE alert_events (
          id INT IDENTITY(1,1) PRIMARY KEY,
          user_id INT NOT NULL,
          alert_type NVARCHAR(20) NOT NULL,
          symbol NVARCHAR(30),
          event_key NVARCHAR(200) NOT NULL,
          email_subject NVARCHAR(500),
          sent_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE UNIQUE INDEX idx_alert_events_key ON alert_events(event_key);
        CREATE INDEX idx_alert_events_user_sent ON alert_events(user_id, sent_at);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'etf_dividend_composition')
      BEGIN
        CREATE TABLE etf_dividend_composition (
          id INT IDENTITY(1,1) PRIMARY KEY,
          symbol NVARCHAR(20) NOT NULL,
          eval_date NVARCHAR(10) NOT NULL,
          ex_date NVARCHAR(10),
          pay_date NVARCHAR(10),
          amount_per_unit FLOAT,
          dividend_ratio FLOAT,
          interest_ratio FLOAT,
          equalization_ratio FLOAT,
          capital_gain_ratio FLOAT,
          other_ratio FLOAT,
          dividend_54c_ratio FLOAT,
          dividend_71_ratio FLOAT,
          components_json NVARCHAR(MAX),
          stage NVARCHAR(20) NOT NULL,
          announced_at NVARCHAR(10) NOT NULL,
          source_url NVARCHAR(500),
          announcement_key NVARCHAR(60) NOT NULL,
          parse_status NVARCHAR(20) NOT NULL DEFAULT 'parsed',
          parse_source NVARCHAR(20),
          created_at DATETIME2 DEFAULT GETDATE(),
          updated_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE UNIQUE INDEX idx_etf_div_comp_key ON etf_dividend_composition(announcement_key);
        CREATE INDEX idx_etf_div_comp_symbol_eval ON etf_dividend_composition(symbol, eval_date);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'tdcc_weekly_distribution')
      BEGIN
        CREATE TABLE tdcc_weekly_distribution (
          id INT IDENTITY(1,1) PRIMARY KEY,
          symbol NVARCHAR(20) NOT NULL,
          data_date NVARCHAR(10) NOT NULL,
          level INT NOT NULL,
          people INT NOT NULL,
          shares BIGINT NOT NULL,
          ratio_pct FLOAT NOT NULL,
          created_at DATETIME2 DEFAULT GETDATE(),
          updated_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE UNIQUE INDEX idx_tdcc_dist_key ON tdcc_weekly_distribution(symbol, data_date, level);
        CREATE INDEX idx_tdcc_dist_symbol_date ON tdcc_weekly_distribution(symbol, data_date);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'etf_rebalance_events')
      BEGIN
        CREATE TABLE etf_rebalance_events (
          id INT IDENTITY(1,1) PRIMARY KEY,
          etf_symbol NVARCHAR(20) NOT NULL,
          index_name NVARCHAR(120) NOT NULL,
          announce_date NVARCHAR(10) NOT NULL,
          effective_date NVARCHAR(10) NOT NULL,
          symbol NVARCHAR(20) NOT NULL,
          action NVARCHAR(10) NOT NULL,
          weight_before FLOAT,
          weight_after FLOAT,
          aum_at_announce FLOAT,
          est_flow_twd FLOAT,
          source_url NVARCHAR(500) NOT NULL,
          source_note NVARCHAR(500),
          created_at DATETIME2 DEFAULT GETDATE(),
          updated_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE UNIQUE INDEX idx_etf_rebalance_key ON etf_rebalance_events(etf_symbol, effective_date, symbol, action);
        CREATE INDEX idx_etf_rebalance_effective ON etf_rebalance_events(effective_date);
        CREATE INDEX idx_etf_rebalance_etf ON etf_rebalance_events(etf_symbol, effective_date);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'recognition_events')
      BEGIN
        CREATE TABLE recognition_events (
          id INT IDENTITY(1,1) PRIMARY KEY,
          user_id INT NOT NULL,
          method NVARCHAR(16) NOT NULL,
          used_fallback BIT NOT NULL DEFAULT 0,
          positions_count INT NOT NULL DEFAULT 0,
          duration_ms INT NOT NULL DEFAULT 0,
          outcome NVARCHAR(16) NOT NULL,
          error_class NVARCHAR(80),
          created_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_recognition_events_created_at ON recognition_events(created_at);
        CREATE INDEX idx_recognition_events_user ON recognition_events(user_id, created_at);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'recognition_field_edits')
      BEGIN
        CREATE TABLE recognition_field_edits (
          id INT IDENTITY(1,1) PRIMARY KEY,
          recognition_event_id INT NULL,
          user_id INT NOT NULL,
          method NVARCHAR(16) NOT NULL DEFAULT 'unknown',
          edited_market BIT NOT NULL DEFAULT 0,
          edited_symbol BIT NOT NULL DEFAULT 0,
          edited_symbol_name BIT NOT NULL DEFAULT 0,
          edited_shares BIT NOT NULL DEFAULT 0,
          edited_cost BIT NOT NULL DEFAULT 0,
          edited_current_price BIT NOT NULL DEFAULT 0,
          edited_any BIT NOT NULL DEFAULT 0,
          created_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_recognition_field_edits_created_at ON recognition_field_edits(created_at);
        CREATE INDEX idx_recognition_field_edits_event ON recognition_field_edits(recognition_event_id);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'portfolio_signal_ai_cache')
      BEGIN
        CREATE TABLE portfolio_signal_ai_cache (
          id INT IDENTITY(1,1) PRIMARY KEY,
          user_id INT NOT NULL,
          cache_key NVARCHAR(120) NOT NULL,
          taipei_date NVARCHAR(10) NOT NULL,
          source NVARCHAR(20) NOT NULL,
          result_json NVARCHAR(MAX) NOT NULL,
          fingerprint NVARCHAR(1000) NULL,
          generated_at NVARCHAR(40) NOT NULL,
          created_at DATETIME2 DEFAULT GETDATE(),
          updated_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE UNIQUE INDEX idx_portfolio_signal_ai_cache_key
          ON portfolio_signal_ai_cache(user_id, cache_key, taipei_date);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'etf_rebalance_stats_snapshot')
      BEGIN
        CREATE TABLE etf_rebalance_stats_snapshot (
          snapshot_key NVARCHAR(40) PRIMARY KEY,
          stats_json NVARCHAR(MAX) NOT NULL,
          computed_at NVARCHAR(30) NOT NULL,
          created_at DATETIME2 DEFAULT GETDATE(),
          updated_at DATETIME2 DEFAULT GETDATE()
        );
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'cycle_entry_signals')
      BEGIN
        CREATE TABLE cycle_entry_signals (
          id INT IDENTITY(1,1) PRIMARY KEY,
          edition_date NVARCHAR(20) NOT NULL,
          symbol NVARCHAR(30) NOT NULL,
          name NVARCHAR(100),
          market_cap FLOAT,
          signal_rank INT,
          price FLOAT,
          entry_price_hint FLOAT,
          score INT NOT NULL DEFAULT 0,
          matched_rules NVARCHAR(50) NOT NULL DEFAULT '',
          cycle_stage NVARCHAR(30),
          pct_off_52w_high FLOAT,
          pct_off_52w_low FLOAT,
          rsi FLOAT,
          ma20 FLOAT,
          ma60 FLOAT,
          macd_hist FLOAT,
          llm_note NVARCHAR(2000),
          bt_total_signals INT DEFAULT 0,
          bt_wins INT DEFAULT 0,
          bt_losses INT DEFAULT 0,
          bt_neutral INT DEFAULT 0,
          bt_win_rate FLOAT,
          bt_avg_days FLOAT,
          created_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_cycle_entry_signals_date ON cycle_entry_signals(edition_date);
        CREATE UNIQUE INDEX idx_cycle_entry_signals_unique ON cycle_entry_signals(edition_date, symbol);
      END

      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'cycle_entry_meta')
      BEGIN
        CREATE TABLE cycle_entry_meta (
          id INT IDENTITY(1,1) PRIMARY KEY,
          edition_date NVARCHAR(20) NOT NULL UNIQUE,
          summary NVARCHAR(MAX),
          signal_count INT NOT NULL DEFAULT 0,
          generated_at DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_cycle_entry_meta_date ON cycle_entry_meta(edition_date);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'llm_usage_logs')
      BEGIN
        CREATE TABLE llm_usage_logs (
          id               INT IDENTITY(1,1) PRIMARY KEY,
          project          NVARCHAR(50) DEFAULT 'vestential',
          agent            NVARCHAR(80) NOT NULL,
          model            NVARCHAR(100) NOT NULL,
          usedFallback     INT DEFAULT 0,
          promptTokens     INT DEFAULT 0,
          completionTokens INT DEFAULT 0,
          totalTokens      INT DEFAULT 0,
          cost_twd         FLOAT DEFAULT 0.0,
          execution_ms     INT DEFAULT 0,
          created_at       DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_llm_usage_created ON llm_usage_logs(created_at);
        CREATE INDEX idx_llm_usage_agent ON llm_usage_logs(agent);
        CREATE INDEX idx_llm_usage_project ON llm_usage_logs(project);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'api_error_logs')
      BEGIN
        CREATE TABLE api_error_logs (
          id            INT IDENTITY(1,1) PRIMARY KEY,
          category      NVARCHAR(30) NOT NULL,
          route         NVARCHAR(120) NOT NULL,
          method        NVARCHAR(12) NOT NULL DEFAULT 'GET',
          status_code   INT DEFAULT 500,
          duration_ms   INT DEFAULT 0,
          actor_type    NVARCHAR(16) NOT NULL DEFAULT 'guest',
          user_id       INT NULL,
          user_email    NVARCHAR(160) NULL,
          client_ip     NVARCHAR(80) NULL,
          user_agent    NVARCHAR(80) NULL,
          recovered     INT DEFAULT 0,
          error_message NVARCHAR(500) NULL,
          created_at    DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_api_error_created ON api_error_logs(created_at);
        CREATE INDEX idx_api_error_category ON api_error_logs(category);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'analysis_jobs')
      BEGIN
        CREATE TABLE analysis_jobs (
          id             INT IDENTITY(1,1) PRIMARY KEY,
          user_id        INT NOT NULL,
          ticker         NVARCHAR(40) NOT NULL,
          date           NVARCHAR(20) NOT NULL,
          status         NVARCHAR(20) NOT NULL DEFAULT 'running',
          enabled_agents NVARCHAR(MAX) NOT NULL DEFAULT '[]',
          agent_states   NVARCHAR(MAX) NOT NULL DEFAULT '{}',
          state_snapshot NVARCHAR(MAX) NOT NULL DEFAULT '{}',
          failed_agent   NVARCHAR(80),
          error          NVARCHAR(MAX),
          created_at     DATETIME2 DEFAULT GETDATE(),
          updated_at     DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_analysis_jobs_user ON analysis_jobs(user_id);
        CREATE INDEX idx_analysis_jobs_ticker ON analysis_jobs(ticker);
        CREATE INDEX idx_analysis_jobs_status ON analysis_jobs(status);
      END
    `)

    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'trade_journal')
      BEGIN
        CREATE TABLE trade_journal (
          id               INT IDENTITY(1,1) PRIMARY KEY,
          user_id          INT NOT NULL,
          trade_date       NVARCHAR(20) NOT NULL,
          symbol           NVARCHAR(30) NOT NULL,
          direction        NVARCHAR(10) NOT NULL,
          entry_price      FLOAT NOT NULL,
          exit_price       FLOAT NOT NULL,
          shares           FLOAT NOT NULL,
          reason           NVARCHAR(MAX) NOT NULL,
          stop_loss_obeyed INT NOT NULL DEFAULT 0,
          created_at       DATETIME2 DEFAULT GETDATE(),
          updated_at       DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_trade_journal_user ON trade_journal(user_id, id);
        CREATE INDEX idx_trade_journal_date ON trade_journal(user_id, trade_date);
      END
    `)

    // Issue #35：TWSE 除息快取（TWT48U；UNIQUE 防重抓冪等）。
    // Issue #101：prev_close（除息日昨收＝TWT49U「除權息前收盤價」）供逐年已實現殖利率。
    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'twse_dividends')
      BEGIN
        CREATE TABLE twse_dividends (
          id            INT IDENTITY(1,1) PRIMARY KEY,
          symbol        NVARCHAR(30) NOT NULL,
          ex_date       NVARCHAR(20) NOT NULL,
          cash_dividend FLOAT NOT NULL,
          prev_close    FLOAT NULL,
          pay_date      NVARCHAR(20) NULL,
          created_at    DATETIME2 DEFAULT GETDATE(),
          CONSTRAINT uq_twse_dividends UNIQUE (symbol, ex_date)
        );
        CREATE INDEX idx_twse_dividends_ex_date ON twse_dividends(ex_date);
        CREATE INDEX idx_twse_dividends_symbol ON twse_dividends(symbol);
      END
      IF COL_LENGTH('twse_dividends', 'pay_date') IS NULL
        ALTER TABLE twse_dividends ADD pay_date NVARCHAR(20) NULL;
    `)
    // Issue #101：既有 twse_dividends 補 prev_close（冪等；migration 032 亦 covering）。
    await _pool.request().query(`
      IF COL_LENGTH('twse_dividends', 'prev_close') IS NULL
        ALTER TABLE twse_dividends ADD prev_close FLOAT;
      IF COL_LENGTH('llm_usage_logs', 'project') IS NULL
        ALTER TABLE llm_usage_logs ADD project NVARCHAR(50) DEFAULT 'vestential';
      IF COL_LENGTH('llm_usage_logs', 'cost_twd') IS NULL
        ALTER TABLE llm_usage_logs ADD cost_twd FLOAT DEFAULT 0.0;
      IF COL_LENGTH('llm_usage_logs', 'execution_ms') IS NULL
        ALTER TABLE llm_usage_logs ADD execution_ms INT DEFAULT 0;
    `)

    // Issue #54：競技場股利入帳去重（UNIQUE 防重發冪等）。
    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'arena_dividend_credits')
      BEGIN
        CREATE TABLE arena_dividend_credits (
          id         INT IDENTITY(1,1) PRIMARY KEY,
          agent_id   INT NOT NULL,
          symbol     NVARCHAR(30) NOT NULL,
          ex_date    NVARCHAR(20) NOT NULL,
          shares     FLOAT NOT NULL,
          amount     FLOAT NOT NULL,
          created_at DATETIME2 DEFAULT GETDATE(),
          CONSTRAINT uq_arena_dividend_credit UNIQUE (agent_id, symbol, ex_date)
        );
        CREATE INDEX idx_arena_dividend_credits_agent ON arena_dividend_credits(agent_id);
        CREATE INDEX idx_arena_dividend_credits_symbol_ex ON arena_dividend_credits(symbol, ex_date);
      END
    `)

    // Issue #69：dca_plans 獨立表（計畫儲存；不混真實持倉）。
    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'dca_plans')
      BEGIN
        CREATE TABLE dca_plans (
          id             INT IDENTITY(1,1) PRIMARY KEY,
          user_id        INT NOT NULL DEFAULT 0,
          guest_uid      NVARCHAR(64),
          symbol         NVARCHAR(30) NOT NULL,
          symbol_name    NVARCHAR(100),
          monthly_amount FLOAT NOT NULL,
          years          INT NOT NULL,
          dividend_mode  NVARCHAR(10) NOT NULL DEFAULT 'reinvest',
          include_fees   INT NOT NULL DEFAULT 1,
          created_at     DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_dca_plans_user ON dca_plans(user_id);
        CREATE INDEX idx_dca_plans_guest ON dca_plans(guest_uid);
      END
    `)

    // Issue #121：stock_industry（TWSE 官方產業別；stock_id 主鍵 ⇒ MERGE 冪等）。
    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'stock_industry')
      BEGIN
        CREATE TABLE stock_industry (
          stock_id      NVARCHAR(20) NOT NULL PRIMARY KEY,
          industry_code NVARCHAR(10),
          industry_name NVARCHAR(50),
          market        NVARCHAR(20),
          updated_at    NVARCHAR(30)
        );
      END
    `)

    // Issue #74：market_levels（大盤水位歷史分位與燈號）。
    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'market_levels')
      BEGIN
        CREATE TABLE market_levels (
          trade_date           NVARCHAR(20) NOT NULL PRIMARY KEY,
          taiex                FLOAT NULL,
          pe_ratio             FLOAT NULL,
          pb_ratio             FLOAT NULL,
          dividend_yield       FLOAT NULL,
          pe_percentile        FLOAT NULL,
          pb_percentile        FLOAT NULL,
          composite_percentile FLOAT NULL,
          level_status         NVARCHAR(30) NULL,
          updated_at           DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_market_levels_trade_date ON market_levels(trade_date DESC);
      END
    `)

    // Issue #78：daily_movers（收盤異動日報）。
    await _pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'daily_movers')
      BEGIN
        CREATE TABLE daily_movers (
          trade_date           NVARCHAR(20) NOT NULL PRIMARY KEY,
          summary_text         NVARCHAR(MAX) NULL,
          breadth_json         NVARCHAR(MAX) NULL,
          limit_up_json        NVARCHAR(MAX) NULL,
          limit_down_json      NVARCHAR(MAX) NULL,
          volume_surge_json    NVARCHAR(MAX) NULL,
          punish_json          NVARCHAR(MAX) NULL,
          notice_json          NVARCHAR(MAX) NULL,
          inst_buy_json        NVARCHAR(MAX) NULL,
          inst_sell_json       NVARCHAR(MAX) NULL,
          volume_history_json  NVARCHAR(MAX) NULL,
          degraded             BIT DEFAULT 0,
          degraded_reason      NVARCHAR(200) NULL,
          updated_at           DATETIME2 DEFAULT GETDATE()
        );
        CREATE INDEX idx_daily_movers_trade_date ON daily_movers(trade_date DESC);
      END
    `)

      _azureSchemaInitialized = true
      return _pool
    } catch (err) {
      console.error(`[AzureSQL] Failed to connect (retry after ${AZURE_RETRY_COOLDOWN_MS / 1000}s):`, err)
      _pool = null
      _poolRetryAfter = Date.now() + AZURE_RETRY_COOLDOWN_MS
      return null
    } finally {
      _poolConnectPromise = null
    }
  })()

  return _poolConnectPromise
}

// ─── Unified public API ──────────────────────────────────────────

/**
 * Returns the raw SQLite database handle (local only).
 * Returns null when using Azure SQL or on failure.
 */
export function getDb(): Database.Database | null {
  if (isAzureSql) return null
  return getSqliteDb()
}

/**
 * Check if we have a working database connection (either backend).
 */
export function getAzurePoolPublic(): Promise<sql.ConnectionPool | null> {
  return getAzurePool()
}

export function hasDb(): boolean {
  if (isAzureSql) {
    if (_pool) return _pool.connected
    return Date.now() >= _poolRetryAfter
  }
  return getSqliteDb() !== null
}

/**
 * Azure SQL (T-SQL) has no LIMIT clause — translate `... LIMIT n` to `SELECT TOP (n) ...`.
 * SQLite keeps native LIMIT. Only applies when a trailing LIMIT n is present.
 */
export function translateLimitForAzure(sqlStr: string): string {
  // SQLite → T-SQL: LIMIT n → TOP (n)
  const applyTop = (sql: string): string =>
    sql.replace(
      /^\s*SELECT\s+(.*)\s+LIMIT\s+(\d+|@\w+)\s*;?\s*$/is,
      (_all, rest, n) => `SELECT TOP (${n}) ${rest}`,
    )

  // `SELECT DISTINCT x ... ORDER BY ... LIMIT n` breaks in T-SQL
  // (ORDER BY items must appear in the select list when DISTINCT is used).
  // Fix by deduping inside a derived table and ordering outside of it.
  const distinctWithOrder = sqlStr.match(
    /^\s*SELECT\s+DISTINCT\s+([\s\S]+?)\s+FROM\s+([\s\S]*?)\s+ORDER\s+BY\s+([\s\S]+?)\s+LIMIT\s+(\d+|@\w+)\s*;?\s*$/is,
  )
  if (distinctWithOrder) {
    const [, cols, body, orderBy, n] = distinctWithOrder
    return `SELECT TOP (${n}) * FROM (SELECT DISTINCT ${cols.trim()} FROM ${body.trim()}) t ORDER BY ${orderBy.trim()}`
  }

  return applyTop(sqlStr)
}

/**
 * Query all rows. Works with both SQLite and Azure SQL.
 */
export async function dbQueryAll<T = any>(sqlStr: string, params?: Record<string, any>): Promise<T[]> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return []
    const req = pool.request()
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        req.input(k, v ?? null)
      }
    }
    const result = await req.query(translateLimitForAzure(sqlStr))
    return result.recordset
  }

  const db = getSqliteDb()
  if (!db) return []

  if (params) {
    return db.prepare(sqlStr).all(params) as any[]
  }
  return db.prepare(sqlStr).all() as any[]
}

/**
 * Query first row. Works with both SQLite and Azure SQL.
 */
export async function dbQueryFirst<T = any>(sqlStr: string, params?: Record<string, any>): Promise<T | undefined> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return undefined
    const req = pool.request()
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        req.input(k, v ?? null)
      }
    }
    const result = await req.query(translateLimitForAzure(sqlStr))
    return result.recordset[0] as T | undefined
  }

  const db = getSqliteDb()
  if (!db) return undefined

  if (params) {
    return db.prepare(sqlStr).get(params) as T | undefined
  }
  return db.prepare(sqlStr).get() as T | undefined
}

/**
 * Execute a statement (INSERT/UPDATE/DELETE). Works with both backends.
 */
export async function dbExecute(sqlStr: string, params?: Record<string, any>): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    const req = pool.request()
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        req.input(k, v ?? null)
      }
    }
    await req.query(sqlStr)
    return
  }

  const db = getSqliteDb()
  if (!db) return

  if (params) {
    db.prepare(sqlStr).run(params)
  } else {
    db.exec(sqlStr)
  }
}

/**
 * Run a raw SQL string (multi-statement). Azure SQL splits on GO; SQLite uses exec.
 */
export async function dbExecRaw(sqlStr: string): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    const batches = sqlStr.split(/\bGO\b/i).filter(b => b.trim())
    for (const batch of batches) {
      if (batch.trim()) {
        await pool.request().query(batch)
      }
    }
    return
  }

  const db = getSqliteDb()
  if (!db) return
  db.exec(sqlStr)
}

// ─── Placement Events (page_view / backtest_run 追蹤) ────────────

/**
 * 記錄一次功能使用事件（如頁面造訪、回測啟動），可帶對應 symbol 與登入 user_id。
 * DB 失敗一律靜默吞掉，絕不影響主功能。
 */
export async function logPlacementEvent(
  event: 'page_view' | 'backtest_run',
  opts?: { symbol?: string | null; userId?: number | null },
): Promise<void> {
  try {
    await dbExecute(
      'INSERT INTO placement_events (event, symbol, user_id) VALUES (@event, @symbol, @user_id)',
      {
        event,
        symbol: opts?.symbol ?? null,
        user_id: opts?.userId ?? null,
      },
    )
  } catch (e) {
    console.error(`[DB] logPlacementEvent failed (${event}):`, e)
  }
}

/** 回測頁使用統計，供簡易報表/監看。 */
export async function getPlacementEventStats(): Promise<{
  pageViews: number
  runCount: number
  runBySymbol: Array<{ symbol: string | null; count: number }>
  runByUser: Array<{ user_id: number | null; display_name: string | null; count: number }>
}> {
  const pageViews = (
    await dbQueryFirst<{ c: number }>("SELECT COUNT(*) AS c FROM placement_events WHERE event = 'page_view'")
  )?.c ?? 0
  const runCount = (
    await dbQueryFirst<{ c: number }>("SELECT COUNT(*) AS c FROM placement_events WHERE event = 'backtest_run'")
  )?.c ?? 0
  const runBySymbol = await dbQueryAll<{ symbol: string | null; count: number }>(
    `SELECT symbol, COUNT(*) AS count FROM placement_events
     WHERE event = 'backtest_run' GROUP BY symbol ORDER BY count DESC LIMIT 20`,
  )
  const runByUser = await dbQueryAll<{ user_id: number | null; display_name: string | null; count: number }>(
    `SELECT e.user_id, u.display_name, COUNT(*) AS count
     FROM placement_events e
     LEFT JOIN users u ON u.id = e.user_id
     WHERE e.event = 'backtest_run' GROUP BY e.user_id, u.display_name ORDER BY count DESC LIMIT 20`,
  )
  return { pageViews, runCount, runBySymbol, runByUser }
}

// ─── ensureSeedData (async version) ──────────────────────────────

export async function ensureSeedData(): Promise<number> {
  if (isAzureSql) {
    return ensureSeedDataAzure()
  }
  return ensureSeedDataSqlite()
}

async function ensureSeedDataAzure(): Promise<number> {
  const pool = await getAzurePool()
  if (!pool) return 0

  // 只在初次呼叫時確認資料筆數並（必要時）seed；之後以 per-process flag 略過，
  // 避免每頁/每次 API request 都對逐日累積的 odd_lot_trades 跑 COUNT(*)。
  let cnt = _oddLotSeeded ? -1 : 0
  if (!_oddLotSeeded) {
    const countResult = await pool.request().query('SELECT COUNT(*) as cnt FROM odd_lot_trades')
    cnt = countResult.recordset[0]?.cnt ?? 0
  }
  const batchSize = 200

  if (cnt < 50) {
    console.log(`[AzureSQL] Seeding ${SEED_TRADES.length} trades and ${SEED_GIFTS.length} gifts...`)

    try {
      for (let i = 0; i < SEED_TRADES.length; i += batchSize) {
        const batch = SEED_TRADES.slice(i, i + batchSize)
        const req = pool.request()
        const values: string[] = []
        batch.forEach((t, idx) => {
          const p = `t${idx}`
          values.push(`(@${p}_date, @${p}_sid, @${p}_sname, @${p}_price, @${p}_vol, @${p}_bp, @${p}_bv, @${p}_ap, @${p}_av)`)
          req.input(`${p}_date`, sql.NVarChar(20), t.date)
          req.input(`${p}_sid`, sql.NVarChar(20), t.stock_id)
          req.input(`${p}_sname`, sql.NVarChar(100), t.stock_name)
          req.input(`${p}_price`, sql.Float, t.price)
          req.input(`${p}_vol`, sql.Int, t.volume)
          req.input(`${p}_bp`, sql.Float, t.bid_price)
          req.input(`${p}_bv`, sql.Int, t.bid_volume)
          req.input(`${p}_ap`, sql.Float, t.ask_price)
          req.input(`${p}_av`, sql.Int, t.ask_volume)
        })
        await req.query(`
          INSERT INTO odd_lot_trades (date, stock_id, stock_name, price, volume, bid_price, bid_volume, ask_price, ask_volume)
          VALUES ${values.join(',')}
        `)
      }

      for (let i = 0; i < SEED_GIFTS.length; i += batchSize) {
        const batch = SEED_GIFTS.slice(i, i + batchSize)
        const req = pool.request()
        const values: string[] = []
        batch.forEach((g, idx) => {
          const p = `g${idx}`
          values.push(`(@${p}_sid, @${p}_sname, @${p}_md, @${p}_lbd, @${p}_gn, @${p}_dm, @${p}_dl, @${p}_su)`)
          req.input(`${p}_sid`, sql.NVarChar(20), g.stock_id)
          req.input(`${p}_sname`, sql.NVarChar(100), g.stock_name)
          req.input(`${p}_md`, sql.NVarChar(20), g.meeting_date)
          req.input(`${p}_lbd`, sql.NVarChar(20), g.last_buy_date)
          req.input(`${p}_gn`, sql.NVarChar(500), g.gift_name)
          req.input(`${p}_dm`, sql.NVarChar(200), g.distribution_method)
          req.input(`${p}_dl`, sql.NVarChar(500), g.distribution_location)
          req.input(`${p}_su`, sql.NVarChar(1000), g.source_url)
        })
        await req.query(`
          MERGE INTO shareholder_gifts AS target
          USING (VALUES ${values.join(',')}) AS source (stock_id, stock_name, meeting_date, last_buy_date, gift_name, distribution_method, distribution_location, source_url)
          ON target.stock_id = source.stock_id AND target.meeting_date = source.meeting_date
          WHEN MATCHED THEN
            UPDATE SET stock_name = source.stock_name, last_buy_date = source.last_buy_date,
                       gift_name = source.gift_name, distribution_method = source.distribution_method,
                       distribution_location = source.distribution_location, source_url = source.source_url
          WHEN NOT MATCHED THEN
            INSERT (stock_id, stock_name, meeting_date, last_buy_date, gift_name, distribution_method, distribution_location, source_url)
            VALUES (source.stock_id, source.stock_name, source.meeting_date, source.last_buy_date, source.gift_name, source.distribution_method, source.distribution_location, source.source_url);
        `)
      }
    } catch (e: any) {
      if (e.number === 2627) {
        console.log('[AzureSQL] Seed data already present (duplicate key), skipping')
      } else {
        throw e
      }
    }

    _giftsSeeded = true
    console.log('[AzureSQL] Seed data inserted')
  }

  // 無論資料是否已存在，確認過一次後就標記已做，後續呼叫略過 COUNT(*) 與 seed。
  _oddLotSeeded = true

  if (!_giftsSeeded) {
    console.log(`[AzureSQL] Ensuring ${SEED_GIFTS.length} seed gifts...`)
    try {
      for (let i = 0; i < SEED_GIFTS.length; i += batchSize) {
        const batch = SEED_GIFTS.slice(i, i + batchSize)
        const req = pool.request()
        const values: string[] = []
        batch.forEach((g, idx) => {
          const p = `g${idx}`
          values.push(`(@${p}_sid, @${p}_sname, @${p}_md, @${p}_lbd, @${p}_gn, @${p}_dm, @${p}_dl, @${p}_su)`)
          req.input(`${p}_sid`, sql.NVarChar(20), g.stock_id)
          req.input(`${p}_sname`, sql.NVarChar(100), g.stock_name)
          req.input(`${p}_md`, sql.NVarChar(20), g.meeting_date)
          req.input(`${p}_lbd`, sql.NVarChar(20), g.last_buy_date)
          req.input(`${p}_gn`, sql.NVarChar(500), g.gift_name)
          req.input(`${p}_dm`, sql.NVarChar(200), g.distribution_method)
          req.input(`${p}_dl`, sql.NVarChar(500), g.distribution_location)
          req.input(`${p}_su`, sql.NVarChar(1000), g.source_url)
        })
        await req.query(`
          MERGE INTO shareholder_gifts AS target
          USING (VALUES ${values.join(',')}) AS source (stock_id, stock_name, meeting_date, last_buy_date, gift_name, distribution_method, distribution_location, source_url)
          ON target.stock_id = source.stock_id AND target.meeting_date = source.meeting_date
          WHEN MATCHED THEN
            UPDATE SET stock_name = source.stock_name, last_buy_date = source.last_buy_date,
                       gift_name = source.gift_name, distribution_method = source.distribution_method,
                       distribution_location = source.distribution_location, source_url = source.source_url
          WHEN NOT MATCHED THEN
            INSERT (stock_id, stock_name, meeting_date, last_buy_date, gift_name, distribution_method, distribution_location, source_url)
            VALUES (source.stock_id, source.stock_name, source.meeting_date, source.last_buy_date, source.gift_name, source.distribution_method, source.distribution_location, source.source_url);
        `)
      }
      _giftsSeeded = true
    } catch (e: any) {
      if (e.number === 2627) {
        console.log('[AzureSQL] Gifts already seeded (duplicate key), skipping')
        _giftsSeeded = true
      } else {
        throw e
      }
    }
  }

  // 已確認過（cnt >= 0）就直接回傳已知筆數，避免再跑一次 COUNT(*)。
  return cnt >= 0 ? cnt : -1
}

function ensureSeedDataSqlite(): number {
  const db = getSqliteDb()
  if (!db) return 0

  const countRow = db.prepare("SELECT count(*) as cnt FROM odd_lot_trades").get() as { cnt: number }
  if (!countRow || countRow.cnt < 50) {
    console.log(`[SQLite] Force populating ${SEED_TRADES.length} trades and ${SEED_GIFTS.length} gifts...`)

    const insertTrade = db.prepare(`
      INSERT OR REPLACE INTO odd_lot_trades (date, stock_id, stock_name, price, volume, bid_price, bid_volume, ask_price, ask_volume)
      VALUES (@date, @stock_id, @stock_name, @price, @volume, @bid_price, @bid_volume, @ask_price, @ask_volume)
    `)
    const insertGift = db.prepare(`
      INSERT OR REPLACE INTO shareholder_gifts (stock_id, stock_name, meeting_date, last_buy_date, gift_name, distribution_method, distribution_location, source_url)
      VALUES (@stock_id, @stock_name, @meeting_date, @last_buy_date, @gift_name, @distribution_method, @distribution_location, @source_url)
    `)

    const populateTx = db.transaction(() => {
      for (const trade of SEED_TRADES) insertTrade.run(trade)
      for (const gift of SEED_GIFTS) insertGift.run(gift)
    })
    populateTx()

    const checkCount = db.prepare("SELECT count(*) as cnt FROM odd_lot_trades").get() as { cnt: number }
    return checkCount?.cnt || 0
  }

  if (!_giftsSeeded) {
    console.log(`[SQLite] Ensuring ${SEED_GIFTS.length} seed gifts...`)
    const insertGift = db.prepare(`
      INSERT OR REPLACE INTO shareholder_gifts (stock_id, stock_name, meeting_date, last_buy_date, gift_name, distribution_method, distribution_location, source_url)
      VALUES (@stock_id, @stock_name, @meeting_date, @last_buy_date, @gift_name, @distribution_method, @distribution_location, @source_url)
    `)
    const insertGiftsTx = db.transaction(() => {
      for (const gift of SEED_GIFTS) insertGift.run(gift)
    })
    insertGiftsTx()
    _giftsSeeded = true
  }

  return countRow.cnt
}

// ─── migrate (async) ─────────────────────────────────────────────
export async function migrate(): Promise<void> {
  if (isAzureSql) {
    return migrateAzure()
  }
  return migrateSqlite()
}

async function migrateAzure(): Promise<void> {
  const pool = await getAzurePool()
  if (!pool) return

  try {
    await pool.request().query(`
      IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'migrations')
      CREATE TABLE migrations (
        id         INT IDENTITY(1,1) PRIMARY KEY,
        name       NVARCHAR(200) NOT NULL UNIQUE,
        applied_at DATETIME DEFAULT GETDATE()
      )
    `)

    const applied = new Set(
      (await pool.request().query('SELECT name FROM migrations')).recordset.map((r: any) => r.name)
    )

    for (const { name: file, sql: raw } of MIGRATIONS) {
      if (applied.has(file)) continue
      const batches = raw.split(/\bGO\b/i).filter(b => b.trim())
      for (const batch of batches) {
        if (!batch.trim()) continue
        try {
          await pool.request().query(batch)
        } catch (e: any) {
          const msg = String(e?.message ?? e).toLowerCase()
          const isDup =
            e?.number === 2705 ||
            e?.number === 4928 ||
            (msg.includes('already exists') && msg.includes('column'))
          if (isDup) {
            console.log(`[AzureSQL] migration ${file}: column already exists, skipping statement`)
          } else {
            // 001/002 為 SQLite 語法（CREATE TABLE IF NOT EXISTS）在 T-SQL 不合法，
            // 但表格已由 getAzurePool 建立。記錄並跳過，避免中止整個 migrate。
            console.warn(`[AzureSQL] migration ${file}: statement failed, skipping (${msg.split('\n')[0]})`)
          }
        }
      }
      await pool.request()
        .input('name', sql.NVarChar(200), file)
        .query('INSERT INTO migrations (name) VALUES (@name)')
      console.log(`Applied migration: ${file}`)
    }
  } catch (e) {
    console.error('[AzureSQL] Migration failed:', e)
  }
}

function migrateSqlite(): void {
  const db = getSqliteDb()
  if (!db) return

  try {
    db.exec(`CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT DEFAULT (datetime('now', 'localtime'))
    )`)

    const applied = new Set(
      db.prepare('SELECT name FROM migrations').all().map((r: any) => r.name)
    )

    const insert = db.prepare('INSERT INTO migrations (name) VALUES (?)')
    for (const { name: file, sql } of MIGRATIONS) {
      if (applied.has(file)) continue
      const statements = sql
        .split(';')
        .map(s => s.trim())
        .filter(s => s.length > 0)
      for (const stmt of statements) {
        try {
          db.exec(stmt)
        } catch (e: any) {
          const msg = String(e?.message ?? e).toLowerCase()
          if (msg.includes('duplicate column name')) {
            console.log(`[SQLite] migration ${file}: column already exists, skipping statement`)
            continue
          }
          throw e
        }
      }
      insert.run(file)
      console.log(`Applied migration: ${file}`)
    }
  } catch (e) {
    console.error('[SQLite] Migration failed:', e)
  }
}

// ─── closeDb ─────────────────────────────────────────────────────
export function closeDb(): void {
  if (_db) {
    try { _db.close() } catch (_) {}
    _db = null
  }
  if (_pool) {
    try { _pool.close() } catch (_) {}
    _pool = null
  }
}

// ─── Analysis Records ────────────────────────────────────────────
export interface AnalysisRecord {
  id?: number
  ticker: string
  recommendation: string
  summary?: string
  full_report_json: string
  model_usage?: string
  primary_models?: string
  fallback_used?: string
  fallback_count?: number
  user_id?: number | null
  deleted_at?: string | null
  deleted_by?: number | null
  created_at?: string
}

export async function saveAnalysisRecord(record: {
  ticker: string
  recommendation: string
  summary?: string
  fullReport: any
  modelUsage?: string
  primaryModels?: string
  fallbackUsed?: boolean
  fallbackCount?: number
  userId?: number | null
}): Promise<number> {
  const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19)
  const reportJson = typeof record.fullReport === 'string' ? record.fullReport : JSON.stringify(record.fullReport)
  const summaryStr = typeof record.summary === 'string' ? record.summary : JSON.stringify(record.summary || '')
  const modelUsageStr = record.modelUsage ?? null
  const primaryModelsStr = record.primaryModels ?? null
  const fallbackUsedStr = record.fallbackUsed ? '1' : '0'
  const fallbackCount = record.fallbackCount ?? 0
  const userId = record.userId ?? null
  let insertedId = -1

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('ticker', sql.NVarChar(20), record.ticker)
          .input('rec', sql.NVarChar(50), record.recommendation || 'Hold')
          .input('summary', sql.NVarChar(sql.MAX), summaryStr)
          .input('report', sql.NVarChar(sql.MAX), reportJson)
          .input('modelUsage', sql.NVarChar(4000), modelUsageStr)
          .input('primaryModels', sql.NVarChar(500), primaryModelsStr)
          .input('fallbackUsed', sql.NVarChar(10), fallbackUsedStr)
          .input('fallbackCount', sql.Int, fallbackCount)
          .input('userId', sql.Int, userId)
          .query(`
            INSERT INTO analysis_records (ticker, recommendation, summary, full_report_json, model_usage, primary_models, fallback_used, fallback_count, user_id)
            VALUES (@ticker, @rec, @summary, @report, @modelUsage, @primaryModels, @fallbackUsed, @fallbackCount, @userId);
            SELECT SCOPE_IDENTITY() as id
          `)
        insertedId = Number(result.recordset[0]?.id ?? -1)
      } catch (e) {
        console.error('[AzureSQL] saveAnalysisRecord error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const stmt = db.prepare(`
          INSERT INTO analysis_records (ticker, recommendation, summary, full_report_json, model_usage, primary_models, fallback_used, fallback_count, user_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        const info = stmt.run(record.ticker, record.recommendation || 'Hold', summaryStr, reportJson, modelUsageStr, primaryModelsStr, fallbackUsedStr, fallbackCount, userId)
        insertedId = Number(info.lastInsertRowid)
      } catch (e) {
        console.error('[SQLite] saveAnalysisRecord error:', e)
      }
    }
  }

  const id = insertedId > 0 ? insertedId : memoryIdCounter++
  memoryStore.unshift({
    id, ticker: record.ticker, recommendation: record.recommendation,
    summary: summaryStr, full_report_json: reportJson, created_at: nowStr,
    model_usage: modelUsageStr ?? undefined,
    primary_models: primaryModelsStr ?? undefined,
    fallback_used: fallbackUsedStr,
    fallback_count: fallbackCount,
    user_id: userId,
    deleted_at: null,
    deleted_by: null,
  })
  return id
}

export async function getAnalysisRecords(limit: number = 20, symbol?: string): Promise<AnalysisRecord[]> {
  const cleanSymbol = symbol?.trim().toUpperCase()

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const req = pool.request()
        req.input('limit', sql.Int, limit)
        if (cleanSymbol) {
          req.input('pattern', sql.NVarChar(50), `%${cleanSymbol}%`)
          const result = await req.query(`
            SELECT TOP (@limit) id, ticker, recommendation, summary, full_report_json, model_usage, primary_models, fallback_used, fallback_count, user_id, created_at
            FROM analysis_records WHERE deleted_at IS NULL AND UPPER(ticker) LIKE @pattern ORDER BY id DESC
          `)
          return result.recordset as AnalysisRecord[]
        }
        const result = await req.query(`
          SELECT TOP (@limit) id, ticker, recommendation, summary, full_report_json, model_usage, primary_models, fallback_used, fallback_count, user_id, created_at
          FROM analysis_records WHERE deleted_at IS NULL ORDER BY id DESC
        `)
        return result.recordset as AnalysisRecord[]
      } catch (e) {
        console.error('[AzureSQL] getAnalysisRecords error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        if (cleanSymbol) {
          return db.prepare(`
            SELECT id, ticker, recommendation, summary, full_report_json, model_usage, primary_models, fallback_used, fallback_count, user_id, created_at
            FROM analysis_records WHERE deleted_at IS NULL AND UPPER(ticker) LIKE ? ORDER BY id DESC LIMIT ?
          `).all(`%${cleanSymbol}%`, limit) as AnalysisRecord[]
        }
        return db.prepare(`
          SELECT id, ticker, recommendation, summary, full_report_json, model_usage, primary_models, fallback_used, fallback_count, user_id, created_at
          FROM analysis_records WHERE deleted_at IS NULL ORDER BY id DESC LIMIT ?
        `).all(limit) as AnalysisRecord[]
      } catch (e) {
        console.error('[SQLite] getAnalysisRecords error:', e)
      }
    }
  }

  const active = memoryStore.filter(r => !r.deleted_at)
  if (cleanSymbol) {
    return active.filter(r => r.ticker.toUpperCase().includes(cleanSymbol)).slice(0, limit)
  }
  return active.slice(0, limit)
}

// ─── Analysis Jobs（跑多少看多少＋斷點續跑）────────────────────────
export type AnalysisJobStatus = 'running' | 'partial' | 'completed' | 'failed'

/** 單一 agent 的執行狀態（存於 analysis_jobs.agent_states JSON） */
export interface AnalysisJobAgentState {
  state: 'completed' | 'failed' | 'pending'
  reportField?: string
  content?: string
  error?: string
}

export interface AnalysisJobRow {
  id: number
  user_id: number
  ticker: string
  date: string
  status: AnalysisJobStatus
  enabled_agents: string
  agent_states: string
  state_snapshot: string
  failed_agent?: string | null
  error?: string | null
  created_at?: string
  updated_at?: string
}

export interface AnalysisJobInput {
  userId: number
  ticker: string
  date: string
  enabledAgents: string[]
}

export interface AnalysisJobUpdate {
  status?: AnalysisJobStatus
  agentStates?: Record<string, AnalysisJobAgentState>
  stateSnapshot?: any
  failedAgent?: string
  error?: string
}

export async function saveAnalysisJob(job: AnalysisJobInput): Promise<number> {
  const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19)
  const enabledAgentsStr = JSON.stringify(job.enabledAgents ?? [])
  let insertedId = -1

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('userId', sql.Int, job.userId)
          .input('ticker', sql.NVarChar(40), job.ticker)
          .input('date', sql.NVarChar(20), job.date)
          .input('enabledAgents', sql.NVarChar(sql.MAX), enabledAgentsStr)
          .query(`
            INSERT INTO analysis_jobs (user_id, ticker, date, status, enabled_agents, agent_states, state_snapshot, created_at, updated_at)
            VALUES (@userId, @ticker, @date, 'running', @enabledAgents, '{}', '{}', GETDATE(), GETDATE());
            SELECT SCOPE_IDENTITY() as id
          `)
        insertedId = Number(result.recordset[0]?.id ?? -1)
      } catch (e) {
        console.error('[AzureSQL] saveAnalysisJob error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const stmt = db.prepare(`
          INSERT INTO analysis_jobs (user_id, ticker, date, status, enabled_agents, agent_states, state_snapshot, created_at, updated_at)
          VALUES (?, ?, ?, 'running', ?, '{}', '{}', ?, ?)
        `)
        const info = stmt.run(job.userId, job.ticker, job.date, enabledAgentsStr, nowStr, nowStr)
        insertedId = Number(info.lastInsertRowid)
      } catch (e) {
        console.error('[SQLite] saveAnalysisJob error:', e)
      }
    }
  }

  return insertedId > 0 ? insertedId : -1
}

export async function updateAnalysisJob(jobId: number, patch: AnalysisJobUpdate): Promise<boolean> {
  const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19)
  const cls: string[] = []
  const params: any[] = []

  if (patch.status !== undefined) {
    cls.push('status = ?')
    params.push(patch.status)
  }
  if (patch.agentStates !== undefined) {
    cls.push('agent_states = ?')
    params.push(JSON.stringify(patch.agentStates))
  }
  if (patch.stateSnapshot !== undefined) {
    cls.push('state_snapshot = ?')
    params.push(JSON.stringify(patch.stateSnapshot))
  }
  if (patch.failedAgent !== undefined) {
    cls.push('failed_agent = ?')
    params.push(patch.failedAgent)
  }
  if (patch.error !== undefined) {
    cls.push('error = ?')
    params.push(patch.error)
  }

  if (cls.length === 0) return true
  cls.push('updated_at = ?')
  params.push(nowStr)
  params.push(jobId)

  const setClause = cls.join(', ')

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const req = pool.request()
      const azureClauses: string[] = []
      if (patch.status !== undefined) { req.input('status', sql.NVarChar(20), patch.status); azureClauses.push('status = @status') }
      if (patch.agentStates !== undefined) { req.input('agentStates', sql.NVarChar(sql.MAX), JSON.stringify(patch.agentStates)); azureClauses.push('agent_states = @agentStates') }
      if (patch.stateSnapshot !== undefined) { req.input('stateSnapshot', sql.NVarChar(sql.MAX), JSON.stringify(patch.stateSnapshot)); azureClauses.push('state_snapshot = @stateSnapshot') }
      if (patch.failedAgent !== undefined) { req.input('failedAgent', sql.NVarChar(80), patch.failedAgent); azureClauses.push('failed_agent = @failedAgent') }
      if (patch.error !== undefined) { req.input('error', sql.NVarChar(sql.MAX), patch.error); azureClauses.push('error = @error') }
      azureClauses.push('updated_at = @updatedAt')
      req.input('updatedAt', sql.DateTime2, new Date())
      req.input('jobId', sql.Int, jobId)
      await req.query(`
        UPDATE analysis_jobs SET ${azureClauses.join(', ')} WHERE id = @jobId
      `)
      return true
    } catch (e) {
      console.error('[AzureSQL] updateAnalysisJob error:', e)
      return false
    }
  }

  const db = getSqliteDb()
  if (!db) return false
  try {
    db.prepare(`UPDATE analysis_jobs SET ${setClause} WHERE id = ?`).run(...params)
    return true
  } catch (e) {
    console.error('[SQLite] updateAnalysisJob error:', e)
    return false
  }
}

export async function getAnalysisJobById(jobId: number): Promise<AnalysisJobRow | null> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('jobId', sql.Int, jobId)
          .query(`
            SELECT id, user_id, ticker, date, status, enabled_agents, agent_states, state_snapshot, failed_agent, error, created_at, updated_at
            FROM analysis_jobs WHERE id = @jobId
          `)
        const row = result.recordset[0]
        if (row) return row as AnalysisJobRow
      } catch (e) {
        console.error('[AzureSQL] getAnalysisJobById error:', e)
      }
    }
    return null
  }

  const db = getSqliteDb()
  if (!db) return null
  try {
    const row = db.prepare(`
      SELECT id, user_id, ticker, date, status, enabled_agents, agent_states, state_snapshot, failed_agent, error, created_at, updated_at
      FROM analysis_jobs WHERE id = ?
    `).get(jobId) as AnalysisJobRow | undefined
    return row ?? null
  } catch (e) {
    console.error('[SQLite] getAnalysisJobById error:', e)
    return null
  }
}

// ─── Arena tick jobs（非同步分段 tick）─────────────────────────────

export interface ArenaTickJobRow {
  id: number
  round_date: string
  phase: string          // premarket | slot | close
  slot: number | null
  status: 'running' | 'done' | 'failed'
  result: string | null  // JSON：ArenaTickResult（done 時寫入）
  error: string | null   // 失敗訊息（failed 時寫入）
  created_at?: string
  updated_at?: string
}

export interface ArenaTickJobInput {
  roundDate: string
  phase: string
  slot?: number | null
}

export async function saveArenaTickJob(job: ArenaTickJobInput): Promise<number> {
  const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19)
  let insertedId = -1

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('roundDate', sql.NVarChar(20), job.roundDate)
          .input('phase', sql.NVarChar(40), job.phase)
          .input('slot', sql.Int, job.slot ?? null)
          .query(`
            INSERT INTO arena_tick_jobs (round_date, phase, slot, status, created_at, updated_at)
            OUTPUT INSERTED.id
            VALUES (@roundDate, @phase, @slot, 'running', GETDATE(), GETDATE())
          `)
        insertedId = Number(result.recordset[0]?.id ?? -1)
      } catch (e) {
        console.error('[AzureSQL] saveArenaTickJob error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const stmt = db.prepare(`
          INSERT INTO arena_tick_jobs (round_date, phase, slot, status, created_at, updated_at)
          VALUES (?, ?, ?, 'running', ?, ?)
        `)
        const info = stmt.run(job.roundDate, job.phase, job.slot ?? null, nowStr, nowStr)
        insertedId = Number(info.lastInsertRowid)
      } catch (e) {
        console.error('[SQLite] saveArenaTickJob error:', e)
      }
    }
  }

  return insertedId > 0 ? insertedId : -1
}

export interface ArenaTickJobUpdate {
  status?: 'running' | 'done' | 'failed'
  result?: string
  error?: string
}

export async function updateArenaTickJob(jobId: number, patch: ArenaTickJobUpdate): Promise<boolean> {
  const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19)
  const sets: string[] = []
  const params: any[] = []

  if (patch.status !== undefined) {
    sets.push('status = ?')
    params.push(patch.status)
  }
  if (patch.result !== undefined) {
    sets.push('result = ?')
    params.push(patch.result)
  }
  if (patch.error !== undefined) {
    sets.push('error = ?')
    params.push(patch.error)
  }
  if (sets.length === 0) return true
  sets.push('updated_at = ?')
  params.push(nowStr, jobId)

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const req = pool.request()
      const azureSets: string[] = []
      if (patch.status !== undefined) {
        req.input('status', sql.NVarChar(20), patch.status)
        azureSets.push('status = @status')
      }
      if (patch.result !== undefined) {
        req.input('result', sql.NVarChar(sql.MAX), patch.result)
        azureSets.push('result = @result')
      }
      if (patch.error !== undefined) {
        req.input('error', sql.NVarChar(sql.MAX), patch.error)
        azureSets.push('error = @error')
      }
      azureSets.push('updated_at = @updatedAt')
      req.input('updatedAt', sql.DateTime2, new Date())
      req.input('jobId', sql.Int, jobId)
      await req.query(`UPDATE arena_tick_jobs SET ${azureSets.join(', ')} WHERE id = @jobId`)
      return true
    } catch (e) {
      console.error('[AzureSQL] updateArenaTickJob error:', e)
      return false
    }
  }

  const db = getSqliteDb()
  if (!db) return false
  try {
    db.prepare(`UPDATE arena_tick_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...params)
    return true
  } catch (e) {
    console.error('[SQLite] updateArenaTickJob error:', e)
    return false
  }
}

export async function getArenaTickJobById(jobId: number): Promise<ArenaTickJobRow | null> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('jobId', sql.Int, jobId)
          .query(`
            SELECT id, round_date, phase, slot, status, result, error, created_at, updated_at
            FROM arena_tick_jobs WHERE id = @jobId
          `)
        const row = result.recordset[0]
        if (row) return row as unknown as ArenaTickJobRow
      } catch (e) {
        console.error('[AzureSQL] getArenaTickJobById error:', e)
      }
    }
    return null
  }

  const db = getSqliteDb()
  if (!db) return null
  try {
    const row = db.prepare(`
      SELECT id, round_date, phase, slot, status, result, error, created_at, updated_at
      FROM arena_tick_jobs WHERE id = ?
    `).get(jobId) as ArenaTickJobRow | undefined
    return row ?? null
  } catch (e) {
    console.error('[SQLite] getArenaTickJobById error:', e)
    return null
  }
}

/**
 * 去重查詢：同 (round_date, phase, slot) 是否存在仍 running 的 job。
 * startArenaTickJob 依此避免同一分段被重疊執行（M3）。
 */
export async function findRunningArenaTickJob(
  roundDate: string,
  phase: string,
  slot: number | null = null,
): Promise<ArenaTickJobRow | null> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const req = pool.request()
          .input('roundDate', sql.NVarChar(20), roundDate)
          .input('phase', sql.NVarChar(40), phase)
        const slotClause = slot !== null ? 'AND slot = @slot' : 'AND slot IS NULL'
        if (slot !== null) req.input('slot', sql.Int, slot)
        const result = await req.query(`
            SELECT TOP (1) id, round_date, phase, slot, status, result, error, created_at, updated_at
            FROM arena_tick_jobs
            WHERE round_date = @roundDate AND phase = @phase ${slotClause} AND status = 'running'
            ORDER BY id DESC
          `)
        const row = result.recordset[0]
        if (row) return row as unknown as ArenaTickJobRow
      } catch (e) {
        console.error('[AzureSQL] findRunningArenaTickJob error:', e)
      }
    }
    return null
  }

  const db = getSqliteDb()
  if (!db) return null
  try {
    const slotClause = slot !== null ? 'AND slot = ?' : 'AND slot IS NULL'
    const row = db.prepare(`
      SELECT id, round_date, phase, slot, status, result, error, created_at, updated_at
      FROM arena_tick_jobs
      WHERE round_date = ? AND phase = ? ${slotClause} AND status = 'running'
      ORDER BY id DESC LIMIT 1
    `).get(...[roundDate, phase, ...(slot !== null ? [slot] : [])]) as ArenaTickJobRow | undefined
    return row ?? null
  } catch (e) {
    console.error('[SQLite] findRunningArenaTickJob error:', e)
    return null
  }
}

/** 清理超過 retentionDays（預設 7）天前已結束（done/failed）的 tick job，回傳刪除筆數。 */
export async function cleanupArenaTickJobs(retentionDays = 7): Promise<number> {
  try {
    const n = Math.max(1, Math.floor(retentionDays))
    let deleted = 0
    if (isAzureSql) {
      const pool = await getAzurePool()
      if (!pool) return 0
      const r = await pool
        .request()
        .input('days', sql.Int, n)
        .query(`
          DELETE FROM arena_tick_jobs
          WHERE status IN ('done', 'failed')
            AND updated_at < DATEADD(day, -@days, GETDATE());
          SELECT @@ROWCOUNT AS n
        `)
      deleted = r.recordset?.[0]?.n ?? 0
    } else {
      const db = getSqliteDb()
      if (!db) return 0
      const r = db
        .prepare(
          `DELETE FROM arena_tick_jobs
           WHERE status IN ('done', 'failed')
             AND updated_at < datetime('now','localtime','-${n} days')`,
        )
        .run()
      deleted = r.changes
    }
    return deleted
  } catch (e) {
    console.error('[DB] cleanupArenaTickJobs failed:', e)
    return 0
  }
}

// ─── Sync jobs（排程背景 job 狀態，跨容器重啟存活；Issue #146）────────
// cycle-entry / market-focus 的背景 job 原本只存在 Node process 記憶體，Azure
// App Service 重啟或平台搬移 worker 後 job 憑空消失，呼叫端只能拿到 404 並盲等
// 到 timeout。改存 DB：updated_at 由執行中的 job 每 60 秒心跳刷新，超過門檻即
// 可判定「實例已回收」，status 端點直接回終態 failed。

export type SyncJobStatus = 'running' | 'done' | 'failed'

export interface SyncJobRow {
  id: number
  job_type: string
  kind: string
  status: SyncJobStatus
  stage: string | null
  count: number | null
  edition_key: string | null
  error: string | null
  payload: string | null
  /** ISO 8601（UTC），由 normalizeSyncJobRow 統一轉換。 */
  created_at: string | null
  updated_at: string | null
}

export interface SyncJobInput {
  jobType: string
  kind: string
}

export interface SyncJobUpdate {
  status?: SyncJobStatus
  stage?: string | null
  count?: number | null
  editionKey?: string | null
  error?: string | null
  payload?: string | null
}

/** UTC 的 'YYYY-MM-DD HH:mm:ss'（SQLite 文字比較用；Azure 走 DATETIME2）。 */
function nowUtcStr(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

/**
 * 統一時間戳格式：Azure SQL 的 DATETIME2 會回傳 Date 物件，SQLite 回傳字串。
 * 一律轉成 ISO 8601 UTC，避免上層要分方言處理。
 */
function toIsoUtc(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  const s = String(value)
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(s)) {
    const hasTz = /Z$|[+-]\d{2}:?\d{2}$/.test(s)
    const iso = s.replace(' ', 'T') + (hasTz ? '' : 'Z')
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

function normalizeSyncJobRow(row: any): SyncJobRow {
  return {
    id: Number(row.id),
    job_type: String(row.job_type),
    kind: String(row.kind),
    status: row.status as SyncJobStatus,
    stage: row.stage ?? null,
    count: row.count === null || row.count === undefined ? null : Number(row.count),
    edition_key: row.edition_key ?? null,
    error: row.error ?? null,
    payload: row.payload ?? null,
    created_at: toIsoUtc(row.created_at),
    updated_at: toIsoUtc(row.updated_at),
  }
}

/** 建立 job（status=running），回傳 DB id；失敗回 -1。 */
export async function saveSyncJob(job: SyncJobInput): Promise<number> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return -1
    try {
      const result = await pool
        .request()
        .input('jobType', sql.NVarChar(40), job.jobType)
        .input('kind', sql.NVarChar(40), job.kind)
        .query(`
          INSERT INTO sync_jobs (job_type, kind, status, created_at, updated_at)
          OUTPUT INSERTED.id
          VALUES (@jobType, @kind, 'running', GETDATE(), GETDATE())
        `)
      return Number(result.recordset?.[0]?.id ?? -1)
    } catch (e) {
      console.error('[AzureSQL] saveSyncJob error:', e)
      return -1
    }
  }

  const db = getSqliteDb()
  if (!db) return -1
  try {
    const now = nowUtcStr()
    const info = db
      .prepare(
        `INSERT INTO sync_jobs (job_type, kind, status, created_at, updated_at)
         VALUES (?, ?, 'running', ?, ?)`,
      )
      .run(job.jobType, job.kind, now, now)
    return Number(info.lastInsertRowid)
  } catch (e) {
    console.error('[SQLite] saveSyncJob error:', e)
    return -1
  }
}

/**
 * 更新 job。任何呼叫都會刷新 updated_at（= 心跳），空 patch 即單純 touch。
 */
export async function updateSyncJob(jobId: number, patch: SyncJobUpdate = {}): Promise<boolean> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const req = pool.request()
      const sets: string[] = []
      if (patch.status !== undefined) {
        req.input('status', sql.NVarChar(20), patch.status)
        sets.push('status = @status')
      }
      if (patch.stage !== undefined) {
        req.input('stage', sql.NVarChar(60), patch.stage)
        sets.push('stage = @stage')
      }
      if (patch.count !== undefined) {
        req.input('count', sql.Int, patch.count)
        sets.push('count = @count')
      }
      if (patch.editionKey !== undefined) {
        req.input('editionKey', sql.NVarChar(100), patch.editionKey)
        sets.push('edition_key = @editionKey')
      }
      if (patch.error !== undefined) {
        req.input('error', sql.NVarChar(sql.MAX), patch.error)
        sets.push('error = @error')
      }
      if (patch.payload !== undefined) {
        req.input('payload', sql.NVarChar(sql.MAX), patch.payload)
        sets.push('payload = @payload')
      }
      sets.push('updated_at = @updatedAt')
      req.input('updatedAt', sql.DateTime2, new Date())
      req.input('jobId', sql.Int, jobId)
      await req.query(`UPDATE sync_jobs SET ${sets.join(', ')} WHERE id = @jobId`)
      return true
    } catch (e) {
      console.error('[AzureSQL] updateSyncJob error:', e)
      return false
    }
  }

  const db = getSqliteDb()
  if (!db) return false
  try {
    const sets: string[] = []
    const params: any[] = []
    if (patch.status !== undefined) {
      sets.push('status = ?')
      params.push(patch.status)
    }
    if (patch.stage !== undefined) {
      sets.push('stage = ?')
      params.push(patch.stage)
    }
    if (patch.count !== undefined) {
      sets.push('count = ?')
      params.push(patch.count)
    }
    if (patch.editionKey !== undefined) {
      sets.push('edition_key = ?')
      params.push(patch.editionKey)
    }
    if (patch.error !== undefined) {
      sets.push('error = ?')
      params.push(patch.error)
    }
    if (patch.payload !== undefined) {
      sets.push('payload = ?')
      params.push(patch.payload)
    }
    sets.push('updated_at = ?')
    params.push(nowUtcStr(), jobId)
    db.prepare(`UPDATE sync_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...params)
    return true
  } catch (e) {
    console.error('[SQLite] updateSyncJob error:', e)
    return false
  }
}

export async function getSyncJobById(jobId: number): Promise<SyncJobRow | null> {
  const cols =
    'id, job_type, kind, status, stage, count, edition_key, error, payload, created_at, updated_at'
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return null
    try {
      const result = await pool
        .request()
        .input('jobId', sql.Int, jobId)
        .query(`SELECT TOP 1 ${cols} FROM sync_jobs WHERE id = @jobId`)
      const row = result.recordset?.[0]
      return row ? normalizeSyncJobRow(row) : null
    } catch (e) {
      console.error('[AzureSQL] getSyncJobById error:', e)
      return null
    }
  }

  const db = getSqliteDb()
  if (!db) return null
  try {
    const row = db.prepare(`SELECT ${cols} FROM sync_jobs WHERE id = ?`).get(jobId)
    return row ? normalizeSyncJobRow(row) : null
  } catch (e) {
    console.error('[SQLite] getSyncJobById error:', e)
    return null
  }
}

/**
 * 找出該 job_type 仍 running 的最新 job（跨 process／跨容器，供去重與接管用）。
 * 是否 stale 由呼叫端用 updated_at 判定（見 lib/sync-job.ts）。
 */
export async function findRunningSyncJob(jobType: string): Promise<SyncJobRow | null> {
  const cols =
    'id, job_type, kind, status, stage, count, edition_key, error, payload, created_at, updated_at'
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return null
    try {
      const result = await pool
        .request()
        .input('jobType', sql.NVarChar(40), jobType)
        .query(`
          SELECT TOP 1 ${cols} FROM sync_jobs
          WHERE job_type = @jobType AND status = 'running'
          ORDER BY id DESC
        `)
      const row = result.recordset?.[0]
      return row ? normalizeSyncJobRow(row) : null
    } catch (e) {
      console.error('[AzureSQL] findRunningSyncJob error:', e)
      return null
    }
  }

  const db = getSqliteDb()
  if (!db) return null
  try {
    const row = db
      .prepare(
        `SELECT ${cols} FROM sync_jobs
         WHERE job_type = ? AND status = 'running'
         ORDER BY id DESC LIMIT 1`,
      )
      .get(jobType)
    return row ? normalizeSyncJobRow(row) : null
  } catch (e) {
    console.error('[SQLite] findRunningSyncJob error:', e)
    return null
  }
}

/** 清理超過 retentionDays（預設 30）天前已結束的 job，回傳刪除筆數。 */
export async function cleanupSyncJobs(jobType: string, retentionDays = 30): Promise<number> {
  try {
    const days = Math.max(1, Math.floor(retentionDays))
    if (isAzureSql) {
      const pool = await getAzurePool()
      if (!pool) return 0
      const r = await pool
        .request()
        .input('jobType', sql.NVarChar(40), jobType)
        .input('days', sql.Int, days)
        .query(`
          DELETE FROM sync_jobs
          WHERE job_type = @jobType
            AND status IN ('done', 'failed')
            AND updated_at < DATEADD(day, -@days, GETDATE());
          SELECT @@ROWCOUNT AS n
        `)
      return r.recordset?.[0]?.n ?? 0
    }

    const db = getSqliteDb()
    if (!db) return 0
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ')
    const r = db
      .prepare(
        `DELETE FROM sync_jobs
         WHERE job_type = ?
           AND status IN ('done', 'failed')
           AND updated_at < ?`,
      )
      .run(jobType, cutoff)
    return r.changes
  } catch (e) {
    console.error('[DB] cleanupSyncJobs failed:', e)
    return 0
  }
}

export async function listAnalysisJobsByUser(userId: number, limit: number = 20): Promise<AnalysisJobRow[]> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('userId', sql.Int, userId)
          .input('limit', sql.Int, limit)
          .query(`
            SELECT TOP (@limit) id, user_id, ticker, date, status, enabled_agents, agent_states, state_snapshot, failed_agent, error, created_at, updated_at
            FROM analysis_jobs WHERE user_id = @userId ORDER BY id DESC
          `)
        return (result.recordset ?? []) as AnalysisJobRow[]
      } catch (e) {
        console.error('[AzureSQL] listAnalysisJobsByUser error:', e)
      }
    }
    return []
  }

  const db = getSqliteDb()
  if (!db) return []
  try {
    return db.prepare(`
      SELECT id, user_id, ticker, date, status, enabled_agents, agent_states, state_snapshot, failed_agent, error, created_at, updated_at
      FROM analysis_jobs WHERE user_id = ? ORDER BY id DESC LIMIT ?
    `).all(userId, limit) as AnalysisJobRow[]
  } catch (e) {
    console.error('[SQLite] listAnalysisJobsByUser error:', e)
    return []
  }
}

// ─── Portfolio Records ───────────────────────────────────────────
export interface PortfolioRecord {
  id?: number
  user_id: number
  guest_uid?: string | null
  market: 'tw' | 'us'
  symbol: string
  symbol_name?: string | null
  shares: number
  cost: number
  current_price: number
  dividend: number
  cost_basis: number
  market_value: number
  unrealized_pnl: number
  unrealized_pnl_pct: number
  total_return: number
  total_return_pct: number
  yield_on_cost: number
  strategy?: string | null
  recommendation?: string | null
  summary?: string | null
  report_json?: string | null
  price_synced_at?: string | null
  created_at?: string
}

export interface PortfolioRecordInput {
  user_id: number
  guestUid?: string | null
  market: 'tw' | 'us'
  symbol: string
  symbolName?: string | null
  shares: number
  cost: number
  currentPrice: number
  dividend: number
  costBasis: number
  marketValue: number
  unrealizedPnl: number
  unrealizedPnlPct: number
  totalReturn: number
  totalReturnPct: number
  yieldOnCost: number
  strategy?: string | null
  recommendation?: string | null
  summary?: string | null
  reportJson?: string | null
}

const PORTFOLIO_COLUMNS =
  'id, user_id, guest_uid, market, symbol, symbol_name, shares, cost, current_price, dividend, cost_basis, market_value, ' +
  'unrealized_pnl, unrealized_pnl_pct, total_return, total_return_pct, yield_on_cost, strategy, recommendation, summary, report_json, price_synced_at, created_at'

export async function savePortfolioRecord(record: PortfolioRecordInput): Promise<number> {
  const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19)
  const reportStr = record.reportJson ?? null
  const summaryStr = record.summary ?? null
  const strategyStr = record.strategy ?? null
  const recommendationStr = record.recommendation ?? null
  const symbolName = record.symbolName ?? null
  let insertedId = -1

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('userId', sql.Int, record.user_id)
          .input('guestUid', sql.NVarChar(64), record.guestUid ?? null)
          .input('market', sql.NVarChar(10), record.market)
          .input('symbol', sql.NVarChar(30), record.symbol)
          .input('symbolName', sql.NVarChar(255), symbolName)
          .input('shares', sql.Float, record.shares)
          .input('cost', sql.Float, record.cost)
          .input('currentPrice', sql.Float, record.currentPrice)
          .input('dividend', sql.Float, record.dividend)
          .input('costBasis', sql.Float, record.costBasis)
          .input('marketValue', sql.Float, record.marketValue)
          .input('pnl', sql.Float, record.unrealizedPnl)
          .input('pnlPct', sql.Float, record.unrealizedPnlPct)
          .input('totalReturn', sql.Float, record.totalReturn)
          .input('totalReturnPct', sql.Float, record.totalReturnPct)
          .input('yieldOnCost', sql.Float, record.yieldOnCost)
          .input('strategy', sql.NVarChar(50), strategyStr)
          .input('recommendation', sql.NVarChar(20), recommendationStr)
          .input('summary', sql.NVarChar(sql.MAX), summaryStr)
          .input('report', sql.NVarChar(sql.MAX), reportStr)
          .query(`
            INSERT INTO portfolio_records (
              user_id, guest_uid, market, symbol, symbol_name, shares, cost, current_price, dividend, cost_basis, market_value,
              unrealized_pnl, unrealized_pnl_pct, total_return, total_return_pct, yield_on_cost, strategy, recommendation, summary, report_json
            ) VALUES (
              @userId, @guestUid, @market, @symbol, @symbolName, @shares, @cost, @currentPrice, @dividend, @costBasis, @marketValue,
              @pnl, @pnlPct, @totalReturn, @totalReturnPct, @yieldOnCost, @strategy, @recommendation, @summary, @report
            );
            SELECT SCOPE_IDENTITY() AS id
          `)
        insertedId = Number(result.recordset?.[0]?.id ?? -1)
      } catch (e) {
        console.error('[AzureSQL] savePortfolioRecord error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const info = db.prepare(`
          INSERT INTO portfolio_records (
            user_id, guest_uid, market, symbol, symbol_name, shares, cost, current_price, dividend, cost_basis, market_value,
            unrealized_pnl, unrealized_pnl_pct, total_return, total_return_pct, yield_on_cost, strategy, recommendation, summary, report_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          record.user_id, record.guestUid ?? null, record.market, record.symbol, symbolName, record.shares, record.cost,
          record.currentPrice, record.dividend, record.costBasis, record.marketValue, record.unrealizedPnl,
          record.unrealizedPnlPct, record.totalReturn, record.totalReturnPct, record.yieldOnCost, strategyStr,
          recommendationStr, summaryStr, reportStr,
        )
        insertedId = Number(info.lastInsertRowid)
      } catch (e) {
        console.error('[SQLite] savePortfolioRecord error:', e)
      }
    }
  }

  const id = insertedId > 0 ? insertedId : portfolioMemoryIdCounter++
  const row: PortfolioRecord = {
    id,
    user_id: record.user_id,
    guest_uid: record.guestUid ?? null,
    market: record.market,
    symbol: record.symbol,
    symbol_name: symbolName,
    shares: record.shares,
    cost: record.cost,
    current_price: record.currentPrice,
    dividend: record.dividend,
    cost_basis: record.costBasis,
    market_value: record.marketValue,
    unrealized_pnl: record.unrealizedPnl,
    unrealized_pnl_pct: record.unrealizedPnlPct,
    total_return: record.totalReturn,
    total_return_pct: record.totalReturnPct,
    yield_on_cost: record.yieldOnCost,
    strategy: strategyStr,
    recommendation: recommendationStr,
    summary: summaryStr,
    report_json: reportStr,
    price_synced_at: null,
    created_at: nowStr,
  }
  portfolioMemoryStore.unshift(row)
  return id
}

/** 查訪客（匿名）損益紀錄：依 guest_uid 過濾，與登入使用者資料完全隔離。 */
export async function getPortfolioRecordsByGuest(guestUid: string, limit: number = 20): Promise<PortfolioRecord[]> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('guestUid', sql.NVarChar(64), guestUid)
          .input('limit', sql.Int, limit)
          .query(`
            SELECT TOP (@limit) ${PORTFOLIO_COLUMNS}
            FROM portfolio_records WHERE guest_uid = @guestUid ORDER BY id DESC
          `)
        return result.recordset as PortfolioRecord[]
      } catch (e) {
        console.error('[AzureSQL] getPortfolioRecordsByGuest error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        return db.prepare(`
          SELECT ${PORTFOLIO_COLUMNS}
          FROM portfolio_records WHERE guest_uid = ? ORDER BY id DESC LIMIT ?
        `).all(guestUid, limit) as PortfolioRecord[]
      } catch (e) {
        console.error('[SQLite] getPortfolioRecordsByGuest error:', e)
      }
    }
  }

  return portfolioMemoryStore.filter(r => r.guest_uid === guestUid).slice(0, limit)
}

// ─── Claim Codes（訪客認領碼）────────────────────────────────────
const claimMemoryStore = new Map<string, string>()

/** 存入認領碼（只存 hash，不存明文）。 */
export async function saveClaimCode(guestUid: string, codeHash: string): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        await pool.request()
          .input('codeHash', sql.NVarChar(64), codeHash)
          .input('guestUid', sql.NVarChar(64), guestUid)
          .query('INSERT INTO claim_codes (code_hash, guest_uid) VALUES (@codeHash, @guestUid)')
        return
      } catch (e) {
        console.error('[AzureSQL] saveClaimCode error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        db.prepare('INSERT INTO claim_codes (code_hash, guest_uid) VALUES (?, ?)').run(codeHash, guestUid)
        return
      } catch (e) {
        console.error('[SQLite] saveClaimCode error:', e)
      }
    }
  }
  claimMemoryStore.set(codeHash, guestUid)
}

/** 依認領碼 hash 找回對應的 guest_uid（無則 null）。 */
export async function findGuestByClaimCode(codeHash: string): Promise<string | null> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('codeHash', sql.NVarChar(64), codeHash)
          .query('SELECT TOP (1) guest_uid FROM claim_codes WHERE code_hash = @codeHash')
        return result.recordset?.[0]?.guest_uid ?? null
      } catch (e) {
        console.error('[AzureSQL] findGuestByClaimCode error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const row = db.prepare('SELECT guest_uid FROM claim_codes WHERE code_hash = ?').get(codeHash)
        return (row as { guest_uid?: string } | undefined)?.guest_uid ?? null
      } catch (e) {
        console.error('[SQLite] findGuestByClaimCode error:', e)
      }
    }
  }
  return claimMemoryStore.get(codeHash) ?? null
}

/** 兌換認領碼時，把本機（fromGid）既有的訪客紀錄改掛到認領的 workspace（toGid）。 */
export async function reassignGuestRecords(fromGid: string, toGid: string): Promise<void> {
  if (fromGid === toGid) return
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        await pool.request()
          .input('fromGid', sql.NVarChar(64), fromGid)
          .input('toGid', sql.NVarChar(64), toGid)
          .query('UPDATE portfolio_records SET guest_uid = @toGid WHERE guest_uid = @fromGid AND user_id = 0')
        return
      } catch (e) {
        console.error('[AzureSQL] reassignGuestRecords error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        db.prepare('UPDATE portfolio_records SET guest_uid = ? WHERE guest_uid = ? AND user_id = 0').run(toGid, fromGid)
        return
      } catch (e) {
        console.error('[SQLite] reassignGuestRecords error:', e)
      }
    }
  }
  for (const row of portfolioMemoryStore) {
    if (row.guest_uid === fromGid && row.user_id === 0) row.guest_uid = toGid
  }
}

export async function getPortfolioRecords(userId: number, limit: number = 20): Promise<PortfolioRecord[]> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('userId', sql.Int, userId)
          .input('limit', sql.Int, limit)
          .query(`
            SELECT TOP (@limit) ${PORTFOLIO_COLUMNS}
            FROM portfolio_records WHERE user_id = @userId ORDER BY id DESC
          `)
        return result.recordset as PortfolioRecord[]
      } catch (e) {
        console.error('[AzureSQL] getPortfolioRecords error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        return db.prepare(`
          SELECT ${PORTFOLIO_COLUMNS}
          FROM portfolio_records WHERE user_id = ? ORDER BY id DESC LIMIT ?
        `).all(userId, limit) as PortfolioRecord[]
      } catch (e) {
        console.error('[SQLite] getPortfolioRecords error:', e)
      }
    }
  }
  return portfolioMemoryStore.filter(r => r.user_id === userId).slice(0, limit)
}

/**
 * 刪除一筆持股紀錄（限本人，Issue #25）。
 * 沿用 deleteTradeJournalEntry 模式：WHERE 同時限定 id ＋ user_id，
 * 他人 id 刪不到（回 false → API 層回 404，避免洩漏存在性）。
 */
export async function deletePortfolioRecord(id: number, userId: number): Promise<boolean> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('id', sql.Int, id)
          .input('userId', sql.Int, userId)
          .query('DELETE FROM portfolio_records WHERE id = @id AND user_id = @userId')
        return (result.rowsAffected[0] ?? 0) > 0
      } catch (e) {
        console.error('[AzureSQL] deletePortfolioRecord error:', e)
        return false
      }
    }
    return false
  }
  const db = getSqliteDb()
  if (db) {
    try {
      const info = db.prepare('DELETE FROM portfolio_records WHERE id = ? AND user_id = ?').run(id, userId)
      if (info.changes > 0) return true
    } catch (e) {
      console.error('[SQLite] deletePortfolioRecord error:', e)
      return false
    }
  }
  const idx = portfolioMemoryStore.findIndex(r => r.id === id && r.user_id === userId)
  if (idx >= 0) {
    portfolioMemoryStore.splice(idx, 1)
    return true
  }
  return false
}

export interface PortfolioRecordUpdate {
  market: 'tw' | 'us'
  symbol: string
  symbolName?: string | null
  shares: number
  cost: number
  currentPrice: number
  dividend: number
  costBasis: number
  marketValue: number
  unrealizedPnl: number
  unrealizedPnlPct: number
  totalReturn: number
  totalReturnPct: number
  yieldOnCost: number
  strategy?: string | null
}

/**
 * 更新一筆持股紀錄（限本人，Issue #26）。
 * 沿用 updateTradeJournalEntry／deletePortfolioRecord 模式：WHERE 同時限定 id ＋ user_id，
 * 他人 id 更新不到（回 false → API 層回 404，避免洩漏存在性）。
 */
export async function updatePortfolioRecord(
  id: number,
  userId: number,
  patch: PortfolioRecordUpdate,
): Promise<boolean> {
  const symbolName = patch.symbolName ?? null
  const strategyStr = patch.strategy ?? null
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const result = await pool.request()
        .input('id', sql.Int, id)
        .input('userId', sql.Int, userId)
        .input('market', sql.NVarChar(10), patch.market)
        .input('symbol', sql.NVarChar(30), patch.symbol)
        .input('symbolName', sql.NVarChar(255), symbolName)
        .input('shares', sql.Float, patch.shares)
        .input('cost', sql.Float, patch.cost)
        .input('currentPrice', sql.Float, patch.currentPrice)
        .input('dividend', sql.Float, patch.dividend)
        .input('costBasis', sql.Float, patch.costBasis)
        .input('marketValue', sql.Float, patch.marketValue)
        .input('pnl', sql.Float, patch.unrealizedPnl)
        .input('pnlPct', sql.Float, patch.unrealizedPnlPct)
        .input('totalReturn', sql.Float, patch.totalReturn)
        .input('totalReturnPct', sql.Float, patch.totalReturnPct)
        .input('yieldOnCost', sql.Float, patch.yieldOnCost)
        .input('strategy', sql.NVarChar(50), strategyStr)
        .query(`
          UPDATE portfolio_records SET
            market = @market, symbol = @symbol, symbol_name = @symbolName,
            shares = @shares, cost = @cost, current_price = @currentPrice, dividend = @dividend,
            cost_basis = @costBasis, market_value = @marketValue,
            unrealized_pnl = @pnl, unrealized_pnl_pct = @pnlPct,
            total_return = @totalReturn, total_return_pct = @totalReturnPct,
            yield_on_cost = @yieldOnCost, strategy = @strategy
          WHERE id = @id AND user_id = @userId
        `)
      return (result.rowsAffected[0] ?? 0) > 0
    } catch (e) {
      console.error('[AzureSQL] updatePortfolioRecord error:', e)
      return false
    }
  }
  const db = getSqliteDb()
  if (db) {
    try {
      const info = db.prepare(`
        UPDATE portfolio_records SET
          market = ?, symbol = ?, symbol_name = ?,
          shares = ?, cost = ?, current_price = ?, dividend = ?,
          cost_basis = ?, market_value = ?,
          unrealized_pnl = ?, unrealized_pnl_pct = ?,
          total_return = ?, total_return_pct = ?,
          yield_on_cost = ?, strategy = ?
        WHERE id = ? AND user_id = ?
      `).run(
        patch.market, patch.symbol, symbolName,
        patch.shares, patch.cost, patch.currentPrice, patch.dividend,
        patch.costBasis, patch.marketValue,
        patch.unrealizedPnl, patch.unrealizedPnlPct,
        patch.totalReturn, patch.totalReturnPct,
        patch.yieldOnCost, strategyStr,
        id, userId,
      )
      if (info.changes > 0) return true
    } catch (e) {
      console.error('[SQLite] updatePortfolioRecord error:', e)
      return false
    }
  }
  const row = portfolioMemoryStore.find(r => r.id === id && r.user_id === userId)
  if (!row) return false
  row.market = patch.market
  row.symbol = patch.symbol
  row.symbol_name = symbolName
  row.shares = patch.shares
  row.cost = patch.cost
  row.current_price = patch.currentPrice
  row.dividend = patch.dividend
  row.cost_basis = patch.costBasis
  row.market_value = patch.marketValue
  row.unrealized_pnl = patch.unrealizedPnl
  row.unrealized_pnl_pct = patch.unrealizedPnlPct
  row.total_return = patch.totalReturn
  row.total_return_pct = patch.totalReturnPct
  row.yield_on_cost = patch.yieldOnCost
  row.strategy = strategyStr
  return true
}

export interface PortfolioOwnerFilter {
  userId?: number | null
  guestUid?: string | null
}

/** 依 userId 或 guestUid 安全更新持股紀錄（支援會員與訪客）。 */
export async function updatePortfolioRecordByOwner(
  id: number,
  owner: PortfolioOwnerFilter,
  patch: PortfolioRecordUpdate,
): Promise<boolean> {
  if (owner.userId) {
    return updatePortfolioRecord(id, owner.userId, patch)
  }
  const guestUid = owner.guestUid?.trim()
  if (!guestUid) return false
  const symbolName = patch.symbolName ?? null
  const strategyStr = patch.strategy ?? null
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const result = await pool.request()
        .input('id', sql.Int, id)
        .input('guestUid', sql.NVarChar(64), guestUid)
        .input('market', sql.NVarChar(10), patch.market)
        .input('symbol', sql.NVarChar(30), patch.symbol)
        .input('symbolName', sql.NVarChar(255), symbolName)
        .input('shares', sql.Float, patch.shares)
        .input('cost', sql.Float, patch.cost)
        .input('currentPrice', sql.Float, patch.currentPrice)
        .input('dividend', sql.Float, patch.dividend)
        .input('costBasis', sql.Float, patch.costBasis)
        .input('marketValue', sql.Float, patch.marketValue)
        .input('pnl', sql.Float, patch.unrealizedPnl)
        .input('pnlPct', sql.Float, patch.unrealizedPnlPct)
        .input('totalReturn', sql.Float, patch.totalReturn)
        .input('totalReturnPct', sql.Float, patch.totalReturnPct)
        .input('yieldOnCost', sql.Float, patch.yieldOnCost)
        .input('strategy', sql.NVarChar(50), strategyStr)
        .query(`
          UPDATE portfolio_records SET
            market = @market, symbol = @symbol, symbol_name = @symbolName,
            shares = @shares, cost = @cost, current_price = @currentPrice, dividend = @dividend,
            cost_basis = @costBasis, market_value = @marketValue,
            unrealized_pnl = @pnl, unrealized_pnl_pct = @pnlPct,
            total_return = @totalReturn, total_return_pct = @totalReturnPct,
            yield_on_cost = @yieldOnCost, strategy = @strategy
          WHERE id = @id AND guest_uid = @guestUid
        `)
      return (result.rowsAffected[0] ?? 0) > 0
    } catch (e) {
      console.error('[AzureSQL] updatePortfolioRecordByOwner error:', e)
      return false
    }
  }
  const db = getSqliteDb()
  if (db) {
    try {
      const info = db.prepare(`
        UPDATE portfolio_records SET
          market = ?, symbol = ?, symbol_name = ?,
          shares = ?, cost = ?, current_price = ?, dividend = ?,
          cost_basis = ?, market_value = ?,
          unrealized_pnl = ?, unrealized_pnl_pct = ?,
          total_return = ?, total_return_pct = ?,
          yield_on_cost = ?, strategy = ?
        WHERE id = ? AND guest_uid = ?
      `).run(
        patch.market, patch.symbol, symbolName,
        patch.shares, patch.cost, patch.currentPrice, patch.dividend,
        patch.costBasis, patch.marketValue,
        patch.unrealizedPnl, patch.unrealizedPnlPct,
        patch.totalReturn, patch.totalReturnPct,
        patch.yieldOnCost, strategyStr,
        id, guestUid,
      )
      if (info.changes > 0) return true
    } catch (e) {
      console.error('[SQLite] updatePortfolioRecordByOwner error:', e)
      return false
    }
  }
  const row = portfolioMemoryStore.find(r => r.id === id && r.guest_uid === guestUid)
  if (!row) return false
  row.market = patch.market
  row.symbol = patch.symbol
  row.symbol_name = symbolName
  row.shares = patch.shares
  row.cost = patch.cost
  row.current_price = patch.currentPrice
  row.dividend = patch.dividend
  row.cost_basis = patch.costBasis
  row.market_value = patch.marketValue
  row.unrealized_pnl = patch.unrealizedPnl
  row.unrealized_pnl_pct = patch.unrealizedPnlPct
  row.total_return = patch.totalReturn
  row.total_return_pct = patch.totalReturnPct
  row.yield_on_cost = patch.yieldOnCost
  row.strategy = strategyStr
  return true
}

/** 依 userId 或 guestUid 安全刪除持股紀錄（清倉移除）。 */
export async function deletePortfolioRecordByOwner(
  id: number,
  owner: PortfolioOwnerFilter,
): Promise<boolean> {
  if (owner.userId) {
    return deletePortfolioRecord(id, owner.userId)
  }
  const guestUid = owner.guestUid?.trim()
  if (!guestUid) return false
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const result = await pool.request()
        .input('id', sql.Int, id)
        .input('guestUid', sql.NVarChar(64), guestUid)
        .query('DELETE FROM portfolio_records WHERE id = @id AND guest_uid = @guestUid')
      return (result.rowsAffected[0] ?? 0) > 0
    } catch (e) {
      console.error('[AzureSQL] deletePortfolioRecordByOwner error:', e)
      return false
    }
  }
  const db = getSqliteDb()
  if (db) {
    try {
      const info = db.prepare('DELETE FROM portfolio_records WHERE id = ? AND guest_uid = ?').run(id, guestUid)
      if (info.changes > 0) return true
    } catch (e) {
      console.error('[SQLite] deletePortfolioRecordByOwner error:', e)
      return false
    }
  }
  const idx = portfolioMemoryStore.findIndex(r => r.id === id && r.guest_uid === guestUid)
  if (idx >= 0) {
    portfolioMemoryStore.splice(idx, 1)
    return true
  }
  return false
}

export interface PortfolioTransactionInput {
  userId?: number
  guestUid?: string | null
  market: string
  symbol: string
  symbolName?: string | null
  side: 'buy' | 'sell'
  shares: number
  price: number
  fee: number
  tax: number
  totalAmount: number
  realizedPnl?: number | null
  realizedPnlPct?: number | null
  tradeDate: string
  note?: string | null
}

export interface PortfolioTransactionRow {
  id: number
  user_id: number
  guest_uid: string | null
  market: string
  symbol: string
  symbol_name: string | null
  side: 'buy' | 'sell'
  shares: number
  price: number
  fee: number
  tax: number
  total_amount: number
  realized_pnl: number | null
  realized_pnl_pct: number | null
  trade_date: string
  note: string | null
  created_at: string
}

const portfolioTransactionsMemoryStore: PortfolioTransactionRow[] = []
let portfolioTransactionsMemorySeq = 1

export async function insertPortfolioTransaction(tx: PortfolioTransactionInput): Promise<number> {
  const userId = tx.userId ?? 0
  const guestUid = tx.guestUid ?? null
  const symbolName = tx.symbolName ?? null
  const realizedPnl = tx.realizedPnl ?? null
  const realizedPnlPct = tx.realizedPnlPct ?? null
  const note = tx.note ?? null

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('userId', sql.Int, userId)
          .input('guestUid', sql.NVarChar(64), guestUid)
          .input('market', sql.NVarChar(10), tx.market)
          .input('symbol', sql.NVarChar(30), tx.symbol)
          .input('symbolName', sql.NVarChar(255), symbolName)
          .input('side', sql.NVarChar(10), tx.side)
          .input('shares', sql.Float, tx.shares)
          .input('price', sql.Float, tx.price)
          .input('fee', sql.Float, tx.fee)
          .input('tax', sql.Float, tx.tax)
          .input('totalAmount', sql.Float, tx.totalAmount)
          .input('realizedPnl', sql.Float, realizedPnl)
          .input('realizedPnlPct', sql.Float, realizedPnlPct)
          .input('tradeDate', sql.NVarChar(20), tx.tradeDate)
          .input('note', sql.NVarChar(500), note)
          .query(`
            INSERT INTO portfolio_transactions (
              user_id, guest_uid, market, symbol, symbol_name, side,
              shares, price, fee, tax, total_amount, realized_pnl, realized_pnl_pct, trade_date, note
            )
            OUTPUT INSERTED.id
            VALUES (
              @userId, @guestUid, @market, @symbol, @symbolName, @side,
              @shares, @price, @fee, @tax, @totalAmount, @realizedPnl, @realizedPnlPct, @tradeDate, @note
            )
          `)
        return Number(result.recordset?.[0]?.id ?? 0)
      } catch (e) {
        console.error('[AzureSQL] insertPortfolioTransaction error:', e)
        throw e
      }
    }
  }

  const db = getSqliteDb()
  if (db) {
    try {
      const info = db.prepare(`
        INSERT INTO portfolio_transactions (
          user_id, guest_uid, market, symbol, symbol_name, side,
          shares, price, fee, tax, total_amount, realized_pnl, realized_pnl_pct, trade_date, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId, guestUid, tx.market, tx.symbol, symbolName, tx.side,
        tx.shares, tx.price, tx.fee, tx.tax, tx.totalAmount, realizedPnl, realizedPnlPct, tx.tradeDate, note,
      )
      return Number(info.lastInsertRowid)
    } catch (e) {
      console.error('[SQLite] insertPortfolioTransaction error:', e)
      throw e
    }
  }

  const id = portfolioTransactionsMemorySeq++
  portfolioTransactionsMemoryStore.unshift({
    id,
    user_id: userId,
    guest_uid: guestUid,
    market: tx.market,
    symbol: tx.symbol,
    symbol_name: symbolName,
    side: tx.side,
    shares: tx.shares,
    price: tx.price,
    fee: tx.fee,
    tax: tx.tax,
    total_amount: tx.totalAmount,
    realized_pnl: realizedPnl,
    realized_pnl_pct: realizedPnlPct,
    trade_date: tx.tradeDate,
    note,
    created_at: new Date().toISOString(),
  })
  return id
}

export async function getPortfolioTransactions(userId: number, limit = 100): Promise<PortfolioTransactionRow[]> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('userId', sql.Int, userId)
          .input('limit', sql.Int, limit)
          .query(`
            SELECT TOP (@limit) *
            FROM portfolio_transactions
            WHERE user_id = @userId
            ORDER BY trade_date DESC, id DESC
          `)
        return result.recordset as PortfolioTransactionRow[]
      } catch (e) {
        console.error('[AzureSQL] getPortfolioTransactions error:', e)
      }
    }
  }
  const db = getSqliteDb()
  if (db) {
    try {
      return db.prepare(
        'SELECT * FROM portfolio_transactions WHERE user_id = ? ORDER BY trade_date DESC, id DESC LIMIT ?'
      ).all(userId, limit) as PortfolioTransactionRow[]
    } catch (e) {
      console.error('[SQLite] getPortfolioTransactions error:', e)
    }
  }
  return portfolioTransactionsMemoryStore.filter(r => r.user_id === userId).slice(0, limit)
}

export async function getPortfolioTransactionsByGuest(guestUid: string, limit = 100): Promise<PortfolioTransactionRow[]> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('guestUid', sql.NVarChar(64), guestUid)
          .input('limit', sql.Int, limit)
          .query(`
            SELECT TOP (@limit) *
            FROM portfolio_transactions
            WHERE guest_uid = @guestUid AND user_id = 0
            ORDER BY trade_date DESC, id DESC
          `)
        return result.recordset as PortfolioTransactionRow[]
      } catch (e) {
        console.error('[AzureSQL] getPortfolioTransactionsByGuest error:', e)
      }
    }
  }
  const db = getSqliteDb()
  if (db) {
    try {
      return db.prepare(
        'SELECT * FROM portfolio_transactions WHERE guest_uid = ? AND user_id = 0 ORDER BY trade_date DESC, id DESC LIMIT ?'
      ).all(guestUid, limit) as PortfolioTransactionRow[]
    } catch (e) {
      console.error('[SQLite] getPortfolioTransactionsByGuest error:', e)
    }
  }
  return portfolioTransactionsMemoryStore.filter(r => r.guest_uid === guestUid && r.user_id === 0).slice(0, limit)
}

export interface PortfolioTransactionUpdatePatch {
  tradeDate?: string
  shares?: number
  price?: number
  fee?: number
  tax?: number
  totalAmount?: number
  realizedPnl?: number | null
  realizedPnlPct?: number | null
  note?: string | null
}

function matchPortfolioTxOwner(row: PortfolioTransactionRow, owner: PortfolioOwnerFilter): boolean {
  if (owner.userId && owner.userId > 0) return row.user_id === owner.userId
  return !!owner.guestUid && row.guest_uid === owner.guestUid && row.user_id === 0
}

export async function getPortfolioTransactionByOwner(
  id: number,
  owner: PortfolioOwnerFilter,
): Promise<PortfolioTransactionRow | undefined> {
  const byUser = !!(owner.userId && owner.userId > 0)
  if (!byUser && !owner.guestUid) return undefined

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return undefined
    try {
      const req = pool.request().input('id', sql.Int, id)
      const whereOwner = byUser ? 'user_id = @userId' : 'guest_uid = @guestUid AND user_id = 0'
      if (byUser) req.input('userId', sql.Int, owner.userId!)
      else req.input('guestUid', sql.NVarChar(64), owner.guestUid!)
      const result = await req.query(`SELECT TOP 1 * FROM portfolio_transactions WHERE id = @id AND ${whereOwner}`)
      return result.recordset[0] as PortfolioTransactionRow | undefined
    } catch (e) {
      console.error('[AzureSQL] getPortfolioTransactionByOwner error:', e)
      return undefined
    }
  }

  const db = getSqliteDb()
  if (db) {
    try {
      return (
        byUser
          ? db.prepare('SELECT * FROM portfolio_transactions WHERE id = ? AND user_id = ?').get(id, owner.userId!)
          : db.prepare('SELECT * FROM portfolio_transactions WHERE id = ? AND guest_uid = ? AND user_id = 0').get(id, owner.guestUid!)
      ) as PortfolioTransactionRow | undefined
    } catch (e) {
      console.error('[SQLite] getPortfolioTransactionByOwner error:', e)
      return undefined
    }
  }

  return portfolioTransactionsMemoryStore.find((r) => r.id === id && matchPortfolioTxOwner(r, owner))
}

export async function updatePortfolioTransactionByOwner(
  id: number,
  owner: PortfolioOwnerFilter,
  patch: PortfolioTransactionUpdatePatch,
): Promise<boolean> {
  const byUser = !!(owner.userId && owner.userId > 0)
  if (!byUser && !owner.guestUid) return false

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const sets: string[] = []
      const req = pool.request().input('id', sql.Int, id)
      const whereOwner = byUser ? 'user_id = @userId' : 'guest_uid = @guestUid AND user_id = 0'
      if (byUser) req.input('userId', sql.Int, owner.userId!)
      else req.input('guestUid', sql.NVarChar(64), owner.guestUid!)

      if (patch.tradeDate !== undefined) { sets.push('trade_date = @tradeDate'); req.input('tradeDate', sql.NVarChar(20), patch.tradeDate) }
      if (patch.shares !== undefined) { sets.push('shares = @shares'); req.input('shares', sql.Float, patch.shares) }
      if (patch.price !== undefined) { sets.push('price = @price'); req.input('price', sql.Float, patch.price) }
      if (patch.fee !== undefined) { sets.push('fee = @fee'); req.input('fee', sql.Float, patch.fee) }
      if (patch.tax !== undefined) { sets.push('tax = @tax'); req.input('tax', sql.Float, patch.tax) }
      if (patch.totalAmount !== undefined) { sets.push('total_amount = @totalAmount'); req.input('totalAmount', sql.Float, patch.totalAmount) }
      if (patch.realizedPnl !== undefined) { sets.push('realized_pnl = @realizedPnl'); req.input('realizedPnl', sql.Float, patch.realizedPnl) }
      if (patch.realizedPnlPct !== undefined) { sets.push('realized_pnl_pct = @realizedPnlPct'); req.input('realizedPnlPct', sql.Float, patch.realizedPnlPct) }
      if (patch.note !== undefined) { sets.push('note = @note'); req.input('note', sql.NVarChar(500), patch.note) }
      if (sets.length === 0) return false

      const result = await req.query(`UPDATE portfolio_transactions SET ${sets.join(', ')} WHERE id = @id AND ${whereOwner}`)
      return result.rowsAffected[0] > 0
    } catch (e) {
      console.error('[AzureSQL] updatePortfolioTransactionByOwner error:', e)
      return false
    }
  }

  const db = getSqliteDb()
  if (db) {
    try {
      const sets: string[] = []
      const params: unknown[] = []
      if (patch.tradeDate !== undefined) { sets.push('trade_date = ?'); params.push(patch.tradeDate) }
      if (patch.shares !== undefined) { sets.push('shares = ?'); params.push(patch.shares) }
      if (patch.price !== undefined) { sets.push('price = ?'); params.push(patch.price) }
      if (patch.fee !== undefined) { sets.push('fee = ?'); params.push(patch.fee) }
      if (patch.tax !== undefined) { sets.push('tax = ?'); params.push(patch.tax) }
      if (patch.totalAmount !== undefined) { sets.push('total_amount = ?'); params.push(patch.totalAmount) }
      if (patch.realizedPnl !== undefined) { sets.push('realized_pnl = ?'); params.push(patch.realizedPnl) }
      if (patch.realizedPnlPct !== undefined) { sets.push('realized_pnl_pct = ?'); params.push(patch.realizedPnlPct) }
      if (patch.note !== undefined) { sets.push('note = ?'); params.push(patch.note) }
      if (sets.length === 0) return false

      if (byUser) {
        params.push(id, owner.userId!)
        return db.prepare(`UPDATE portfolio_transactions SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...params).changes > 0
      }
      params.push(id, owner.guestUid!)
      return db.prepare(`UPDATE portfolio_transactions SET ${sets.join(', ')} WHERE id = ? AND guest_uid = ? AND user_id = 0`).run(...params).changes > 0
    } catch (e) {
      console.error('[SQLite] updatePortfolioTransactionByOwner error:', e)
      return false
    }
  }

  const target = portfolioTransactionsMemoryStore.find((r) => r.id === id && matchPortfolioTxOwner(r, owner))
  if (!target) return false
  if (patch.tradeDate !== undefined) target.trade_date = patch.tradeDate
  if (patch.shares !== undefined) target.shares = patch.shares
  if (patch.price !== undefined) target.price = patch.price
  if (patch.fee !== undefined) target.fee = patch.fee
  if (patch.tax !== undefined) target.tax = patch.tax
  if (patch.totalAmount !== undefined) target.total_amount = patch.totalAmount
  if (patch.realizedPnl !== undefined) target.realized_pnl = patch.realizedPnl
  if (patch.realizedPnlPct !== undefined) target.realized_pnl_pct = patch.realizedPnlPct
  if (patch.note !== undefined) target.note = patch.note
  return true
}

export async function deletePortfolioTransactionByOwner(
  id: number,
  owner: PortfolioOwnerFilter,
): Promise<boolean> {
  const byUser = !!(owner.userId && owner.userId > 0)
  if (!byUser && !owner.guestUid) return false

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const req = pool.request().input('id', sql.Int, id)
      const whereOwner = byUser ? 'user_id = @userId' : 'guest_uid = @guestUid AND user_id = 0'
      if (byUser) req.input('userId', sql.Int, owner.userId!)
      else req.input('guestUid', sql.NVarChar(64), owner.guestUid!)
      const result = await req.query(`DELETE FROM portfolio_transactions WHERE id = @id AND ${whereOwner}`)
      return result.rowsAffected[0] > 0
    } catch (e) {
      console.error('[AzureSQL] deletePortfolioTransactionByOwner error:', e)
      return false
    }
  }

  const db = getSqliteDb()
  if (db) {
    try {
      const info = byUser
        ? db.prepare('DELETE FROM portfolio_transactions WHERE id = ? AND user_id = ?').run(id, owner.userId!)
        : db.prepare('DELETE FROM portfolio_transactions WHERE id = ? AND guest_uid = ? AND user_id = 0').run(id, owner.guestUid!)
      return info.changes > 0
    } catch (e) {
      console.error('[SQLite] deletePortfolioTransactionByOwner error:', e)
      return false
    }
  }

  const idx = portfolioTransactionsMemoryStore.findIndex((r) => r.id === id && matchPortfolioTxOwner(r, owner))
  if (idx >= 0) {
    portfolioTransactionsMemoryStore.splice(idx, 1)
    return true
  }
  return false
}

// ─── Portfolio 現價同步（Issue #33）───────────────────────────────────
// 只更新現價＋衍生欄位＋price_synced_at；dividend（使用者手填股息）絕不異動。

export interface PortfolioSyncedPricePatch {
  currentPrice: number
  marketValue: number
  unrealizedPnl: number
  unrealizedPnlPct: number
  totalReturn: number
  totalReturnPct: number
  /** 'YYYY-MM-DD HH:mm:ss'；呼叫端（sync route）統一產生，排程重跑冪等＝最後一次寫入為準。 */
  syncedAt: string
}

/**
 * 以現價覆寫一筆持倉（server-trusted：呼叫端已把 id 限定在持有人範圍內，故此處不做 owner 檢查）。
 * dividend／cost_basis／yield_on_cost 不碰。
 */
export async function updatePortfolioSyncedPrice(
  id: number,
  patch: PortfolioSyncedPricePatch,
): Promise<boolean> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const result = await pool.request()
        .input('id', sql.Int, id)
        .input('currentPrice', sql.Float, patch.currentPrice)
        .input('marketValue', sql.Float, patch.marketValue)
        .input('pnl', sql.Float, patch.unrealizedPnl)
        .input('pnlPct', sql.Float, patch.unrealizedPnlPct)
        .input('totalReturn', sql.Float, patch.totalReturn)
        .input('totalReturnPct', sql.Float, patch.totalReturnPct)
        .input('syncedAt', sql.NVarChar(19), patch.syncedAt)
        .query(`
          UPDATE portfolio_records SET
            current_price = @currentPrice, market_value = @marketValue,
            unrealized_pnl = @pnl, unrealized_pnl_pct = @pnlPct,
            total_return = @totalReturn, total_return_pct = @totalReturnPct,
            price_synced_at = @syncedAt
          WHERE id = @id
        `)
      return (result.rowsAffected[0] ?? 0) > 0
    } catch (e) {
      console.error('[AzureSQL] updatePortfolioSyncedPrice error:', e)
      return false
    }
  }
  const db = getSqliteDb()
  if (db) {
    try {
      const info = db.prepare(`
        UPDATE portfolio_records SET
          current_price = ?, market_value = ?,
          unrealized_pnl = ?, unrealized_pnl_pct = ?,
          total_return = ?, total_return_pct = ?,
          price_synced_at = ?
        WHERE id = ?
      `).run(
        patch.currentPrice, patch.marketValue,
        patch.unrealizedPnl, patch.unrealizedPnlPct,
        patch.totalReturn, patch.totalReturnPct,
        patch.syncedAt,
        id,
      )
      if (info.changes > 0) return true
    } catch (e) {
      console.error('[SQLite] updatePortfolioSyncedPrice error:', e)
      return false
    }
  }
  const row = portfolioMemoryStore.find(r => r.id === id)
  if (!row) return false
  row.current_price = patch.currentPrice
  row.market_value = patch.marketValue
  row.unrealized_pnl = patch.unrealizedPnl
  row.unrealized_pnl_pct = patch.unrealizedPnlPct
  row.total_return = patch.totalReturn
  row.total_return_pct = patch.totalReturnPct
  row.price_synced_at = patch.syncedAt
  return true
}

export interface PortfolioSyncTarget {
  id: number
  user_id: number
  guest_uid?: string | null
  market: 'tw' | 'us'
  symbol: string
  shares: number
  cost: number
  dividend: number
}

/** 排程全掃用：id 升冪分頁（limit／offset），呼叫端以 MAX_SYNC_RECORDS_PER_RUN 封頂。 */
export async function listPortfolioRecordsForSync(limit: number = 200, offset: number = 0): Promise<PortfolioSyncTarget[]> {
  const cols = 'id, user_id, guest_uid, market, symbol, shares, cost, dividend'
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('limit', sql.Int, limit)
          .input('offset', sql.Int, offset)
          .query(`
            SELECT ${cols} FROM portfolio_records
            ORDER BY id ASC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
          `)
        return result.recordset as PortfolioSyncTarget[]
      } catch (e) {
        console.error('[AzureSQL] listPortfolioRecordsForSync error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        return db.prepare(`
          SELECT ${cols} FROM portfolio_records ORDER BY id ASC LIMIT ? OFFSET ?
        `).all(limit, offset) as PortfolioSyncTarget[]
      } catch (e) {
        console.error('[SQLite] listPortfolioRecordsForSync error:', e)
      }
    }
  }
  return portfolioMemoryStore.slice(offset, offset + limit).map(r => ({
    id: r.id!, user_id: r.user_id, guest_uid: r.guest_uid, market: r.market,
    symbol: r.symbol, shares: r.shares, cost: r.cost, dividend: r.dividend,
  }))
}

// ─── TWSE 除息快取（Issue #35，TWT48U）─────────────────────────────
export interface TwseDividendRow {
  id?: number
  symbol: string
  /** 除息日 'YYYY-MM-DD'（即 TWT48U date 參數所指日期，YTD 以此歸屬年份）。 */
  ex_date: string
  /** 每股現金股利（元）。 */
  cash_dividend: number
  /**
   * Issue #101：除息日昨收（TWT49U「除權息前收盤價」第 4 欄；元/股）。
   * TWT48U 每日預告（未來事件）與查無精確值的權／權息列為 null（UI 顯示「—」）。
   */
  prev_close?: number | null
  /** 現金股利發放日 'YYYY-MM-DD'（由 FinMind 回填，未公告為 null）。 */
  pay_date?: string | null
  created_at?: string
}

export interface TwseDividendInput {
  symbol: string
  ex_date: string
  cash_dividend: number
  /** Issue #101：除息日昨收；null／未帶＝不覆寫既有值（見 upsertTwseDividends）。 */
  prev_close?: number | null
  /** 現金股利發放日 'YYYY-MM-DD'；null／未帶＝不覆寫既有值。 */
  pay_date?: string | null
}

const TWSE_DIVIDEND_COLUMNS = 'id, symbol, ex_date, cash_dividend, prev_close, pay_date, created_at'

function normalizeTwseDividendInput(r: TwseDividendInput): TwseDividendInput | null {
  const symbol = (r.symbol ?? '').trim().toUpperCase()
  const exDate = (r.ex_date ?? '').trim()
  const cash = Number(r.cash_dividend)
  if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(exDate)) return null
  if (!Number.isFinite(cash) || cash < 0) return null
  // #101：prev_close 非法（非正數／非有限）一律視為 null（＝無值，不寫 0）。
  const pc = r.prev_close == null ? null : Number(r.prev_close)
  const prevClose = pc != null && Number.isFinite(pc) && pc > 0 ? pc : null
  const pd = (r.pay_date ?? '').trim()
  const payDate = /^\d{4}-\d{2}-\d{2}$/.test(pd) ? pd : null
  return { symbol, ex_date: exDate, cash_dividend: cash, prev_close: prevClose, pay_date: payDate }
}

/**
 * 寫入除息快取（UNIQUE(symbol, ex_date) 冪等：重抓直接覆寫，不產生重複列）。
 * 回傳實際寫入筆數（非法列直接略過，不 throw、不擋主流程）。
 *
 * #101：`prev_close` 一併寫入；**UPDATE 時只在傳入值非 null 才覆蓋**
 * （COALESCE(excluded.prev_close, 既有值)）——TWT48U 每日預告與查無前收的列
 * 傳 null，若直接覆寫會把 TWT49U 回填好的歷史前收抹掉。
 */
export async function upsertTwseDividends(rows: TwseDividendInput[]): Promise<number> {
  const clean = rows.map(normalizeTwseDividendInput).filter((r): r is TwseDividendInput => r != null)
  if (clean.length === 0) return 0
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      let written = 0
      for (const r of clean) {
        try {
          await pool.request()
            .input('symbol', sql.NVarChar(30), r.symbol)
            .input('exDate', sql.NVarChar(20), r.ex_date)
            .input('cash', sql.Float, r.cash_dividend)
            .input('prevClose', sql.Float, r.prev_close ?? null)
            .input('payDate', sql.NVarChar(20), r.pay_date ?? null)
            .query(`
              IF EXISTS (SELECT 1 FROM twse_dividends WHERE symbol = @symbol AND ex_date = @exDate)
                UPDATE twse_dividends SET cash_dividend = CASE WHEN @cash > 0 THEN @cash ELSE cash_dividend END, prev_close = COALESCE(@prevClose, prev_close), pay_date = COALESCE(@payDate, pay_date) WHERE symbol = @symbol AND ex_date = @exDate
              ELSE
                INSERT INTO twse_dividends (symbol, ex_date, cash_dividend, prev_close, pay_date) VALUES (@symbol, @exDate, @cash, @prevClose, @payDate)
            `)
          written++
        } catch (e) {
          console.error('[AzureSQL] upsertTwseDividends error:', e)
        }
      }
      return written
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const stmt = db.prepare(`
          INSERT INTO twse_dividends (symbol, ex_date, cash_dividend, prev_close, pay_date)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(symbol, ex_date) DO UPDATE SET
            cash_dividend = CASE WHEN excluded.cash_dividend > 0 THEN excluded.cash_dividend ELSE twse_dividends.cash_dividend END,
            prev_close = COALESCE(excluded.prev_close, twse_dividends.prev_close),
            pay_date = COALESCE(excluded.pay_date, twse_dividends.pay_date)
        `)
        const tx = db.transaction((list: TwseDividendInput[]) => {
          for (const r of list) stmt.run(r.symbol, r.ex_date, r.cash_dividend, r.prev_close ?? null, r.pay_date ?? null)
        })
        tx(clean)
        return clean.length
      } catch (e) {
        console.error('[SQLite] upsertTwseDividends error:', e)
        return 0
      }
    }
  }
  // 記憶體兜底（同鍵覆寫；#101：prev_close 只在非 null 才覆蓋）。
  for (const r of clean) {
    const idx = twseDividendMemoryStore.findIndex(m => m.symbol === r.symbol && m.ex_date === r.ex_date)
    if (idx >= 0) {
      const prev = twseDividendMemoryStore[idx]!
      twseDividendMemoryStore[idx] = {
        ...prev,
        cash_dividend: r.cash_dividend > 0 ? r.cash_dividend : prev.cash_dividend,
        prev_close: r.prev_close ?? prev.prev_close ?? null,
        pay_date: r.pay_date ?? prev.pay_date ?? null,
      }
    } else twseDividendMemoryStore.push({ id: twseDividendMemoryStore.length + 1, ...r })
  }
  return clean.length
}

/** 取某年全部除息快取（ex_date LIKE 'YYYY-%'），供 YTD 估算。 */
export async function getTwseDividendsByYear(year: string): Promise<TwseDividendRow[]> {
  if (!/^\d{4}$/.test(year)) return []
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('prefix', sql.NVarChar(8), `${year}-%`)
          .query(`SELECT ${TWSE_DIVIDEND_COLUMNS} FROM twse_dividends WHERE ex_date LIKE @prefix ORDER BY ex_date ASC`)
        return result.recordset as TwseDividendRow[]
      } catch (e) {
        console.error('[AzureSQL] getTwseDividendsByYear error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        return db.prepare(
          `SELECT ${TWSE_DIVIDEND_COLUMNS} FROM twse_dividends WHERE ex_date LIKE ? ORDER BY ex_date ASC`,
        ).all(`${year}-%`) as TwseDividendRow[]
      } catch (e) {
        console.error('[SQLite] getTwseDividendsByYear error:', e)
      }
    }
  }
  return twseDividendMemoryStore
    .filter(m => m.ex_date.startsWith(`${year}-`))
    .sort((a, b) => (a.ex_date < b.ex_date ? -1 : 1))
}

/** 某除息日是否已有快取（排程／同步鈕「缺檔才抓」的判斷依據）。 */
export async function hasTwseDividendsForDate(exDate: string): Promise<boolean> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exDate)) return false
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('exDate', sql.NVarChar(20), exDate)
          .query('SELECT COUNT(*) AS cnt FROM twse_dividends WHERE ex_date = @exDate')
        return Number(result.recordset?.[0]?.cnt ?? 0) > 0
      } catch (e) {
        console.error('[AzureSQL] hasTwseDividendsForDate error:', e)
        return false
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const row = db.prepare('SELECT COUNT(*) AS cnt FROM twse_dividends WHERE ex_date = ?').get(exDate) as { cnt: number }
        return Number(row?.cnt ?? 0) > 0
      } catch (e) {
        console.error('[SQLite] hasTwseDividendsForDate error:', e)
        return false
      }
    }
  }
  return twseDividendMemoryStore.some(m => m.ex_date === exDate)
}

/**
 * 條件式刪除單筆除息快取（Issue #95：移除「價差推導」產生的失真列）。
 *
 * 只有當 DB 內該 (symbol, ex_date) 的現金股利「等於呼叫端算出的推導值」
 * （|diff| ≤ tolerance，預設 0.0005）時才刪除，回傳實際刪除筆數（0 或 1）。
 * 用意：權／權息列的價差推導值不可信（含無償配股價值），需刪除不留；
 * 但 `UNIQUE(symbol, ex_date)` 下同一格可能已被 TWT48U／官方表寫入精確值，
 * 值不同即代表不是推導列 → 不刪（寧留不誤刪）。
 */
export async function deleteTwseDividendIfMatches(
  symbol: string,
  exDate: string,
  expectedCash: number,
  tolerance = 0.0005,
): Promise<number> {
  const sym = (symbol ?? '').trim().toUpperCase()
  if (!sym || !/^\d{4}-\d{2}-\d{2}$/.test(exDate)) return 0
  if (!Number.isFinite(expectedCash)) return 0
  const tol = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0.0005
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('symbol', sql.NVarChar(30), sym)
          .input('exDate', sql.NVarChar(20), exDate)
          .input('cash', sql.Float, expectedCash)
          .input('tol', sql.Float, tol)
          .query(`
            DELETE FROM twse_dividends
            WHERE symbol = @symbol AND ex_date = @exDate AND ABS(cash_dividend - @cash) <= @tol
          `)
        return Number(result.rowsAffected?.[0] ?? 0)
      } catch (e) {
        console.error('[AzureSQL] deleteTwseDividendIfMatches error:', e)
        return 0
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const res = db.prepare(
          'DELETE FROM twse_dividends WHERE symbol = ? AND ex_date = ? AND ABS(cash_dividend - ?) <= ?',
        ).run(sym, exDate, expectedCash, tol)
        return Number(res.changes ?? 0)
      } catch (e) {
        console.error('[SQLite] deleteTwseDividendIfMatches error:', e)
        return 0
      }
    }
  }
  // 記憶體兜底。
  const idx = twseDividendMemoryStore.findIndex(m => m.symbol === sym && m.ex_date === exDate)
  if (idx >= 0 && Math.abs(Number(twseDividendMemoryStore[idx]!.cash_dividend) - expectedCash) <= tol) {
    twseDividendMemoryStore.splice(idx, 1)
    return 1
  }
  return 0
}

// ─── 競技場股利入帳去重（Issue #54，arena_dividend_credits）───────
export interface ArenaDividendCreditRow {
  id?: number
  agent_id: number
  /** 正規化後代號（去 .TW／.TWO，大寫；見 normalizeArenaDividendSymbol）。 */
  symbol: string
  /** 除息日 'YYYY-MM-DD'。 */
  ex_date: string
  /** 結算時持有股數。 */
  shares: number
  /** 入帳金額 = round2(shares × cash_dividend)。 */
  amount: number
  created_at?: string
}

export interface ArenaDividendCreditInput {
  agentId: number
  symbol: string
  exDate: string
  shares: number
  amount: number
}

/**
 * 股利 symbol 正規化（兩邊對齊用）：去 `.TW`／`.TWO` 尾綴、轉大寫。
 * 只對「數字代號＋尾綴」做剝離（`2330.TW`→`2330`）；其餘原樣大寫
 * （twse_dividends 快取本就存無尾綴代號，如 `2330`／`00400A`）。
 */
export function normalizeArenaDividendSymbol(symbol: string): string {
  const s = (symbol ?? '').trim().toUpperCase()
  const m = s.match(/^(\d{4,6}[A-Z]?)\.(TW|TWO)$/)
  return m ? m[1]! : s
}

function normalizeArenaDividendCreditInput(r: ArenaDividendCreditInput): ArenaDividendCreditRow | null {
  const agentId = Number(r.agentId)
  const symbol = normalizeArenaDividendSymbol(r.symbol)
  const exDate = (r.exDate ?? '').trim()
  const shares = Number(r.shares)
  const amount = Number(r.amount)
  if (!Number.isInteger(agentId) || agentId <= 0) return null
  if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(exDate)) return null
  if (!Number.isFinite(shares) || shares <= 0) return null
  if (!Number.isFinite(amount) || amount <= 0) return null
  return { agent_id: agentId, symbol, ex_date: exDate, shares, amount }
}

/**
 * 寫入股利入帳列（UNIQUE(agent_id, symbol, ex_date) 冪等：重跑不重發）。
 * @returns true＝本次新入帳；false＝已入帳過（或非法列／DB 不可用）。
 */
export async function saveArenaDividendCredit(input: ArenaDividendCreditInput): Promise<boolean> {
  const clean = normalizeArenaDividendCreditInput(input)
  if (!clean) return false
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('agentId', sql.Int, clean.agent_id)
          .input('symbol', sql.NVarChar(30), clean.symbol)
          .input('exDate', sql.NVarChar(20), clean.ex_date)
          .input('shares', sql.Float, clean.shares)
          .input('amount', sql.Float, clean.amount)
          .query(`
            IF NOT EXISTS (SELECT 1 FROM arena_dividend_credits WHERE agent_id = @agentId AND symbol = @symbol AND ex_date = @exDate)
              INSERT INTO arena_dividend_credits (agent_id, symbol, ex_date, shares, amount) VALUES (@agentId, @symbol, @exDate, @shares, @amount)
          `)
        return Number(result.rowsAffected?.[0] ?? 0) > 0
      } catch (e) {
        console.error('[AzureSQL] saveArenaDividendCredit error:', e)
        return false
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const info = db.prepare(`
          INSERT INTO arena_dividend_credits (agent_id, symbol, ex_date, shares, amount)
          VALUES (@agent_id, @symbol, @ex_date, @shares, @amount)
          ON CONFLICT(agent_id, symbol, ex_date) DO NOTHING
        `).run(clean)
        return Number(info.changes ?? 0) > 0
      } catch (e) {
        console.error('[SQLite] saveArenaDividendCredit error:', e)
        return false
      }
    }
  }
  // 記憶體兜底（同鍵即視為已入帳，不重複）。
  const exists = arenaDividendCreditMemoryStore.some(
    m => m.agent_id === clean.agent_id && m.symbol === clean.symbol && m.ex_date === clean.ex_date,
  )
  if (exists) return false
  arenaDividendCreditMemoryStore.push({ id: arenaDividendCreditMemoryStore.length + 1, ...clean })
  return true
}

/** 某 (agent, symbol, ex_date) 是否已入帳（重跑守衛的讀端）。 */
export async function hasArenaDividendCredit(agentId: number, symbol: string, exDate: string): Promise<boolean> {
  const sym = normalizeArenaDividendSymbol(symbol)
  if (!Number.isInteger(agentId) || agentId <= 0 || !sym || !/^\d{4}-\d{2}-\d{2}$/.test(exDate)) return false
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('agentId', sql.Int, agentId)
          .input('symbol', sql.NVarChar(30), sym)
          .input('exDate', sql.NVarChar(20), exDate)
          .query('SELECT COUNT(*) AS cnt FROM arena_dividend_credits WHERE agent_id = @agentId AND symbol = @symbol AND ex_date = @exDate')
        return Number(result.recordset?.[0]?.cnt ?? 0) > 0
      } catch (e) {
        console.error('[AzureSQL] hasArenaDividendCredit error:', e)
        return false
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const row = db.prepare(
          'SELECT COUNT(*) AS cnt FROM arena_dividend_credits WHERE agent_id = ? AND symbol = ? AND ex_date = ?',
        ).get(agentId, sym, exDate) as { cnt: number }
        return Number(row?.cnt ?? 0) > 0
      } catch (e) {
        console.error('[SQLite] hasArenaDividendCredit error:', e)
        return false
      }
    }
  }
  return arenaDividendCreditMemoryStore.some(
    m => m.agent_id === agentId && m.symbol === sym && m.ex_date === exDate,
  )
}

/** 取某 agent 的股利入帳列（engine 重跑守衛／對帳用；依 ex_date ASC）。 */
export async function getArenaDividendCredits(agentId: number): Promise<ArenaDividendCreditRow[]> {
  if (!Number.isInteger(agentId) || agentId <= 0) return []
  const cols = 'id, agent_id, symbol, ex_date, shares, amount, created_at'
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('agentId', sql.Int, agentId)
          .query(`SELECT ${cols} FROM arena_dividend_credits WHERE agent_id = @agentId ORDER BY ex_date ASC`)
        return result.recordset as ArenaDividendCreditRow[]
      } catch (e) {
        console.error('[AzureSQL] getArenaDividendCredits error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        return db.prepare(
          `SELECT ${cols} FROM arena_dividend_credits WHERE agent_id = ? ORDER BY ex_date ASC`,
        ).all(agentId) as ArenaDividendCreditRow[]
      } catch (e) {
        console.error('[SQLite] getArenaDividendCredits error:', e)
      }
    }
  }
  return arenaDividendCreditMemoryStore
    .filter(m => m.agent_id === agentId)
    .sort((a, b) => (a.ex_date < b.ex_date ? -1 : 1))
}

/**
 * 取窗內除息快取（ex_date ∈ [fromDate, toDate]，symbol ∈ symbols；沿 getTwseDividendsByYear 模式）。
 * 呼叫端先正規化 symbols（本函式亦會正規化一次，雙保險）。
 * 缺快取／非法窗 → 回空陣列（呼叫端視為跳過，不 throw）。
 */
export async function getTwseDividendsInWindow(
  symbols: string[],
  fromDate: string,
  toDate: string,
): Promise<TwseDividendRow[]> {
  const cleanSyms = [...new Set((symbols ?? []).map(normalizeArenaDividendSymbol).filter(Boolean))]
  if (cleanSyms.length === 0) return []
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate) return []
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const req = pool.request()
          .input('fromDate', sql.NVarChar(20), fromDate)
          .input('toDate', sql.NVarChar(20), toDate)
        const inList = cleanSyms.map((s, i) => {
          req.input(`s${i}`, sql.NVarChar(30), s)
          return `@s${i}`
        }).join(', ')
        const result = await req.query(
          `SELECT ${TWSE_DIVIDEND_COLUMNS} FROM twse_dividends WHERE symbol IN (${inList}) AND ex_date >= @fromDate AND ex_date <= @toDate ORDER BY ex_date ASC`,
        )
        return result.recordset as TwseDividendRow[]
      } catch (e) {
        console.error('[AzureSQL] getTwseDividendsInWindow error:', e)
        return []
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const placeholders = cleanSyms.map(() => '?').join(', ')
        return db.prepare(
          `SELECT ${TWSE_DIVIDEND_COLUMNS} FROM twse_dividends WHERE symbol IN (${placeholders}) AND ex_date >= ? AND ex_date <= ? ORDER BY ex_date ASC`,
        ).all(...cleanSyms, fromDate, toDate) as TwseDividendRow[]
      } catch (e) {
        console.error('[SQLite] getTwseDividendsInWindow error:', e)
        return []
      }
    }
  }
  return twseDividendMemoryStore
    .filter(m => cleanSyms.includes(m.symbol) && m.ex_date >= fromDate && m.ex_date <= toDate)
    .sort((a, b) => (a.ex_date < b.ex_date ? -1 : 1))
}

// ─── DCA 存股計畫（Issue #69，dca_plans 獨立表）──────────────────────
// 選邊（P1 定案）：獨立 `dca_plans` 表（不走 portfolio_records kind='plan'），
// 「計畫 vs 實際」對帳乾淨＋/portfolio 列表與損益零污染；訪客沿用 guest_uid 隔離。
export interface DcaPlanRow {
  id: number
  user_id: number
  guest_uid: string | null
  symbol: string
  symbol_name: string | null
  monthly_amount: number
  years: number
  dividend_mode: string
  include_fees: number
  created_at?: string
}

export interface DcaPlanInput {
  userId: number
  guestUid?: string | null
  symbol: string
  symbolName?: string | null
  monthlyAmount: number
  years: number
  dividendMode?: string
  includeFees?: boolean
}

const DCA_PLAN_COLUMNS = 'id, user_id, guest_uid, symbol, symbol_name, monthly_amount, years, dividend_mode, include_fees, created_at'

function normalizeDcaPlanInput(r: DcaPlanInput): DcaPlanRow | null {
  const userId = Number(r.userId)
  const symbol = (r.symbol ?? '').trim().toUpperCase()
  const monthlyAmount = Number(r.monthlyAmount)
  const years = Math.floor(Number(r.years))
  if (!Number.isInteger(userId) || userId < 0) return null
  if (!symbol) return null
  if (!Number.isFinite(monthlyAmount) || monthlyAmount <= 0) return null
  if (![1, 3, 5, 10].includes(years)) return null
  const dividendMode = r.dividendMode === 'cash' ? 'cash' : 'reinvest'
  return {
    id: 0,
    user_id: userId,
    guest_uid: r.guestUid ?? null,
    symbol,
    symbol_name: r.symbolName ?? null,
    monthly_amount: monthlyAmount,
    years,
    dividend_mode: dividendMode,
    include_fees: r.includeFees === false ? 0 : 1,
  }
}

/** 儲存一筆 DCA 計畫（獨立表，不寫 portfolio_records；回傳 id）。 */
export async function saveDcaPlan(input: DcaPlanInput): Promise<number> {
  const row = normalizeDcaPlanInput(input)
  if (!row) throw new Error('invalid dca plan')
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('userId', sql.Int, row.user_id)
          .input('guestUid', sql.NVarChar(64), row.guest_uid)
          .input('symbol', sql.NVarChar(30), row.symbol)
          .input('symbolName', sql.NVarChar(100), row.symbol_name)
          .input('monthlyAmount', sql.Float, row.monthly_amount)
          .input('years', sql.Int, row.years)
          .input('dividendMode', sql.NVarChar(10), row.dividend_mode)
          .input('includeFees', sql.Int, row.include_fees)
          .query(`
            INSERT INTO dca_plans (user_id, guest_uid, symbol, symbol_name, monthly_amount, years, dividend_mode, include_fees)
            VALUES (@userId, @guestUid, @symbol, @symbolName, @monthlyAmount, @years, @dividendMode, @includeFees);
            SELECT SCOPE_IDENTITY() AS id
          `)
        const id = Number(result.recordset?.[0]?.id ?? -1)
        if (id > 0) return id
      } catch (e) {
        console.error('[AzureSQL] saveDcaPlan error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        const info = db.prepare(`
          INSERT INTO dca_plans (user_id, guest_uid, symbol, symbol_name, monthly_amount, years, dividend_mode, include_fees)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          row.user_id, row.guest_uid, row.symbol, row.symbol_name,
          row.monthly_amount, row.years, row.dividend_mode, row.include_fees,
        )
        const id = Number(info.lastInsertRowid)
        if (id > 0) return id
      } catch (e) {
        console.error('[SQLite] saveDcaPlan error:', e)
      }
    }
  }
  const id = dcaPlanMemoryIdCounter++
  dcaPlanMemoryStore.unshift({ ...row, id })
  return id
}

/** 取 DCA 計畫（登入 user_id 或訪客 guest_uid 二選一；依 id DESC；limit 封頂 50）。 */
export async function getDcaPlans(opts: { userId?: number; guestUid?: string | null; limit?: number }): Promise<DcaPlanRow[]> {
  const limit = Math.min(Math.max(Math.floor(Number(opts.limit)) || 20, 1), 50)
  const userId = Number(opts.userId)
  const guestUid = (opts.guestUid ?? '') || null
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        if (Number.isInteger(userId) && userId > 0) {
          const result = await pool.request()
            .input('userId', sql.Int, userId)
            .input('limit', sql.Int, limit)
            .query(`SELECT TOP (@limit) ${DCA_PLAN_COLUMNS} FROM dca_plans WHERE user_id = @userId ORDER BY id DESC`)
          return result.recordset as DcaPlanRow[]
        }
        if (guestUid) {
          const result = await pool.request()
            .input('guestUid', sql.NVarChar(64), guestUid)
            .input('limit', sql.Int, limit)
            .query(`SELECT TOP (@limit) ${DCA_PLAN_COLUMNS} FROM dca_plans WHERE guest_uid = @guestUid ORDER BY id DESC`)
          return result.recordset as DcaPlanRow[]
        }
      } catch (e) {
        console.error('[AzureSQL] getDcaPlans error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        if (Number.isInteger(userId) && userId > 0) {
          return db.prepare(
            `SELECT ${DCA_PLAN_COLUMNS} FROM dca_plans WHERE user_id = ? ORDER BY id DESC LIMIT ?`,
          ).all(userId, limit) as DcaPlanRow[]
        }
        if (guestUid) {
          return db.prepare(
            `SELECT ${DCA_PLAN_COLUMNS} FROM dca_plans WHERE guest_uid = ? ORDER BY id DESC LIMIT ?`,
          ).all(guestUid, limit) as DcaPlanRow[]
        }
      } catch (e) {
        console.error('[SQLite] getDcaPlans error:', e)
      }
    }
  }
  const mem = dcaPlanMemoryStore.filter((m) =>
    (Number.isInteger(userId) && userId > 0 ? m.user_id === userId : guestUid ? m.guest_uid === guestUid : false),
  )
  return mem.slice(0, limit)
}

/** DCA 事件埋點（dca_page_view／dca_simulate／dca_plan_save／dca_share；沿 placement_events，不另建表）。 */
export async function logDcaEvent(
  event: 'dca_page_view' | 'dca_simulate' | 'dca_plan_save' | 'dca_share' | 'dca_og_view',
  opts?: { symbol?: string | null; userId?: number | null },
): Promise<void> {
  try {
    await dbExecute(
      'INSERT INTO placement_events (event, symbol, user_id) VALUES (@event, @symbol, @user_id)',
      { event, symbol: opts?.symbol ?? null, user_id: opts?.userId ?? null },
    )
  } catch (e) {
    console.error(`[DB] logDcaEvent failed (${event}):`, e)
  }
}

/** DCA 事件統計（新客佔比／圖卡分享數口徑：page_view vs simulate／share 計數）。 */
export async function getDcaEventStats(): Promise<Record<string, number>> {
  const events = ['dca_page_view', 'dca_simulate', 'dca_plan_save', 'dca_share', 'dca_og_view']
  const out: Record<string, number> = {}
  for (const e of events) {
    try {
      const row = await dbQueryFirst<{ c: number }>('SELECT COUNT(*) AS c FROM placement_events WHERE event = @event', { event: e })
      out[e] = Number(row?.c ?? 0)
    } catch {
      out[e] = 0
    }
  }
  return out
}

// ─── Trade Journal（交易日誌，Issue #21）───────────────────────────
export type TradeJournalDirection = 'long' | 'short'

export interface TradeJournalEntry {
  id?: number
  user_id: number
  trade_date: string
  symbol: string
  direction: TradeJournalDirection
  entry_price: number
  exit_price: number
  shares: number
  reason: string
  stop_loss_obeyed: number
  created_at?: string
  updated_at?: string
}

export interface TradeJournalInput {
  userId: number
  tradeDate: string
  symbol: string
  direction: TradeJournalDirection
  entryPrice: number
  exitPrice: number
  shares: number
  reason: string
  stopLossObeyed: boolean
}

const TRADE_JOURNAL_COLUMNS =
  'id, user_id, trade_date, symbol, direction, entry_price, exit_price, shares, reason, stop_loss_obeyed, created_at, updated_at'

export async function saveTradeJournalEntry(input: TradeJournalInput): Promise<number> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('userId', sql.Int, input.userId)
          .input('tradeDate', sql.NVarChar(20), input.tradeDate)
          .input('symbol', sql.NVarChar(30), input.symbol)
          .input('direction', sql.NVarChar(10), input.direction)
          .input('entryPrice', sql.Float, input.entryPrice)
          .input('exitPrice', sql.Float, input.exitPrice)
          .input('shares', sql.Float, input.shares)
          .input('reason', sql.NVarChar(sql.MAX), input.reason)
          .input('stopLossObeyed', sql.Int, input.stopLossObeyed ? 1 : 0)
          .query(`
            INSERT INTO trade_journal (user_id, trade_date, symbol, direction, entry_price, exit_price, shares, reason, stop_loss_obeyed)
            VALUES (@userId, @tradeDate, @symbol, @direction, @entryPrice, @exitPrice, @shares, @reason, @stopLossObeyed);
            SELECT SCOPE_IDENTITY() AS id
          `)
        return Number(result.recordset?.[0]?.id ?? -1)
      } catch (e) {
        console.error('[AzureSQL] saveTradeJournalEntry error:', e)
      }
    }
    return -1
  }
  const db = getSqliteDb()
  if (!db) return -1
  try {
    const info = db.prepare(`
      INSERT INTO trade_journal (user_id, trade_date, symbol, direction, entry_price, exit_price, shares, reason, stop_loss_obeyed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.userId, input.tradeDate, input.symbol, input.direction,
      input.entryPrice, input.exitPrice, input.shares, input.reason,
      input.stopLossObeyed ? 1 : 0,
    )
    return Number(info.lastInsertRowid)
  } catch (e) {
    console.error('[SQLite] saveTradeJournalEntry error:', e)
    return -1
  }
}

export async function listTradeJournalEntries(
  userId: number,
  opts?: { limit?: number; month?: string },
): Promise<TradeJournalEntry[]> {
  const limit = Math.min(Math.max(opts?.limit ?? 100, 1), 500)
  const month = opts?.month?.trim()
  const monthCond = month && /^\d{4}-\d{2}$/.test(month) ? 'AND trade_date LIKE @prefix' : ''
  const params: Record<string, any> = { userId, limit }
  if (monthCond) params.prefix = `${month}%`

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const req = pool.request()
          .input('userId', sql.Int, userId)
          .input('limit', sql.Int, limit)
        if (monthCond) req.input('prefix', sql.NVarChar(10), `${month}%`)
        const result = await req.query(`
          SELECT TOP (@limit) ${TRADE_JOURNAL_COLUMNS}
          FROM trade_journal WHERE user_id = @userId ${monthCond.replaceAll('@prefix', '@prefix')}
          ORDER BY trade_date DESC, id DESC
        `)
        return result.recordset as TradeJournalEntry[]
      } catch (e) {
        console.error('[AzureSQL] listTradeJournalEntries error:', e)
      }
    }
    return []
  }
  const db = getSqliteDb()
  if (!db) return []
  try {
    const sqliteCond = monthCond ? 'AND trade_date LIKE @prefix' : ''
    return db.prepare(`
      SELECT ${TRADE_JOURNAL_COLUMNS}
      FROM trade_journal WHERE user_id = @userId ${sqliteCond}
      ORDER BY trade_date DESC, id DESC LIMIT @limit
    `).all(params) as TradeJournalEntry[]
  } catch (e) {
    console.error('[SQLite] listTradeJournalEntries error:', e)
    return []
  }
}

/** 依 id 取單筆（含 user_id 歸屬檢查；非本人回 null）。 */
export async function getTradeJournalEntryById(id: number, userId: number): Promise<TradeJournalEntry | null> {
  const row = await dbQueryFirst<TradeJournalEntry>(
    `SELECT ${TRADE_JOURNAL_COLUMNS} FROM trade_journal WHERE id = @id AND user_id = @userId LIMIT 1`,
    { id, userId },
  )
  return row ?? null
}

export interface TradeJournalUpdate {
  tradeDate?: string
  symbol?: string
  direction?: TradeJournalDirection
  entryPrice?: number
  exitPrice?: number
  shares?: number
  reason?: string
  stopLossObeyed?: boolean
}

export async function updateTradeJournalEntry(
  id: number,
  userId: number,
  patch: TradeJournalUpdate,
): Promise<boolean> {
  const sets: string[] = []
  const params: Record<string, any> = { id, userId }
  if (patch.tradeDate !== undefined) { sets.push('trade_date = @tradeDate'); params.tradeDate = patch.tradeDate }
  if (patch.symbol !== undefined) { sets.push('symbol = @symbol'); params.symbol = patch.symbol }
  if (patch.direction !== undefined) { sets.push('direction = @direction'); params.direction = patch.direction }
  if (patch.entryPrice !== undefined) { sets.push('entry_price = @entryPrice'); params.entryPrice = patch.entryPrice }
  if (patch.exitPrice !== undefined) { sets.push('exit_price = @exitPrice'); params.exitPrice = patch.exitPrice }
  if (patch.shares !== undefined) { sets.push('shares = @shares'); params.shares = patch.shares }
  if (patch.reason !== undefined) { sets.push('reason = @reason'); params.reason = patch.reason }
  if (patch.stopLossObeyed !== undefined) { sets.push('stop_loss_obeyed = @stopLossObeyed'); params.stopLossObeyed = patch.stopLossObeyed ? 1 : 0 }
  if (sets.length === 0) return true

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const req = pool.request().input('id', sql.Int, id).input('userId', sql.Int, userId)
      const azureSets: string[] = []
      if (patch.tradeDate !== undefined) { req.input('tradeDate', sql.NVarChar(20), patch.tradeDate); azureSets.push('trade_date = @tradeDate') }
      if (patch.symbol !== undefined) { req.input('symbol', sql.NVarChar(30), patch.symbol); azureSets.push('symbol = @symbol') }
      if (patch.direction !== undefined) { req.input('direction', sql.NVarChar(10), patch.direction); azureSets.push('direction = @direction') }
      if (patch.entryPrice !== undefined) { req.input('entryPrice', sql.Float, patch.entryPrice); azureSets.push('entry_price = @entryPrice') }
      if (patch.exitPrice !== undefined) { req.input('exitPrice', sql.Float, patch.exitPrice); azureSets.push('exit_price = @exitPrice') }
      if (patch.shares !== undefined) { req.input('shares', sql.Float, patch.shares); azureSets.push('shares = @shares') }
      if (patch.reason !== undefined) { req.input('reason', sql.NVarChar(sql.MAX), patch.reason); azureSets.push('reason = @reason') }
      if (patch.stopLossObeyed !== undefined) { req.input('stopLossObeyed', sql.Int, patch.stopLossObeyed ? 1 : 0); azureSets.push('stop_loss_obeyed = @stopLossObeyed') }
      const result = await req.query(`
        UPDATE trade_journal SET ${azureSets.join(', ')}, updated_at = GETDATE()
        WHERE id = @id AND user_id = @userId
      `)
      return (result.rowsAffected[0] ?? 0) > 0
    } catch (e) {
      console.error('[AzureSQL] updateTradeJournalEntry error:', e)
      return false
    }
  }

  const db = getSqliteDb()
  if (!db) return false
  try {
    const positional = sets.map(s => s.replace(/@\w+/g, '?')).join(', ')
    const values = sets.map(s => {
      const key = s.match(/@(\w+)/)?.[1] ?? ''
      return params[key]
    })
    const info = db.prepare(`
      UPDATE trade_journal SET ${positional}, updated_at = datetime('now','localtime')
      WHERE id = ? AND user_id = ?
    `).run(...values, id, userId)
    return info.changes > 0
  } catch (e) {
    console.error('[SQLite] updateTradeJournalEntry error:', e)
    return false
  }
}

export async function deleteTradeJournalEntry(id: number, userId: number): Promise<boolean> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return false
    try {
      const result = await pool.request()
        .input('id', sql.Int, id)
        .input('userId', sql.Int, userId)
        .query('DELETE FROM trade_journal WHERE id = @id AND user_id = @userId')
      return (result.rowsAffected[0] ?? 0) > 0
    } catch (e) {
      console.error('[AzureSQL] deleteTradeJournalEntry error:', e)
      return false
    }
  }
  const db = getSqliteDb()
  if (!db) return false
  try {
    const info = db.prepare('DELETE FROM trade_journal WHERE id = ? AND user_id = ?').run(id, userId)
    return info.changes > 0
  } catch (e) {
    console.error('[SQLite] deleteTradeJournalEntry error:', e)
    return false
  }
}

export async function getAnalysisRecordById(id: number): Promise<AnalysisRecord | undefined> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('id', sql.Int, id)
          .query(`SELECT id, ticker, recommendation, summary, full_report_json, model_usage, primary_models, fallback_used, fallback_count, user_id, created_at FROM analysis_records WHERE id = @id AND deleted_at IS NULL`)
        return result.recordset[0] as AnalysisRecord | undefined
      } catch (e) {
        console.error('[AzureSQL] getAnalysisRecordById error:', e)
      }
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      try {
        return db.prepare(`
          SELECT id, ticker, recommendation, summary, full_report_json, model_usage, primary_models, fallback_used, fallback_count, user_id, created_at
          FROM analysis_records WHERE id = ? AND deleted_at IS NULL
        `).get(id) as AnalysisRecord | undefined
      } catch (e) {
        console.error('[SQLite] getAnalysisRecordById error:', e)
      }
    }
  }

  return memoryStore.find(r => r.id === id && !r.deleted_at)
}

/** 軟刪除分析紀錄（設定 deleted_at 與 deleted_by，不實際刪除資料庫列）。 */
export async function deleteAnalysisRecord(id: number, deletedBy?: number | null): Promise<boolean> {
  const deletedAt = new Date().toISOString()
  const actor = deletedBy ?? null

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('id', sql.Int, id)
          .input('deletedAt', sql.NVarChar(40), deletedAt)
          .input('deletedBy', sql.Int, actor)
          .query('UPDATE analysis_records SET deleted_at = @deletedAt, deleted_by = @deletedBy WHERE id = @id AND deleted_at IS NULL')
        return result.rowsAffected[0] > 0
      } catch (e) {
        console.error('[AzureSQL] deleteAnalysisRecord error:', e)
        return false
      }
    }
    return false
  }

  const db = getSqliteDb()
  if (db) {
    try {
      const info = db
        .prepare('UPDATE analysis_records SET deleted_at = ?, deleted_by = ? WHERE id = ? AND deleted_at IS NULL')
        .run(deletedAt, actor, id)
      return info.changes > 0
    } catch (e) {
      console.error('[SQLite] deleteAnalysisRecord error:', e)
      return false
    }
  }

  const target = memoryStore.find(r => r.id === id && !r.deleted_at)
  if (target) {
    target.deleted_at = deletedAt
    target.deleted_by = actor
    return true
  }
  return false
}

// ─── Historical Gifts ────────────────────────────────────────────
export interface HistoricalGift {
  id?: number
  stock_id: string
  stock_name?: string
  year: number
  gift_name: string
}

export async function getHistoricalGifts(stockId: string): Promise<HistoricalGift[]> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('stock_id', sql.NVarChar(20), stockId)
          .query(`
            SELECT id, stock_id, stock_name, year, gift_name
            FROM historical_shareholder_gifts WHERE stock_id = @stock_id ORDER BY year DESC
          `)
        return result.recordset as HistoricalGift[]
      } catch (e) {
        console.error('[AzureSQL] getHistoricalGifts error:', e)
      }
    }
    return []
  }

  const db = getSqliteDb()
  if (db) {
    try {
      return db.prepare(`
        SELECT id, stock_id, stock_name, year, gift_name
        FROM historical_shareholder_gifts WHERE stock_id = ? ORDER BY year DESC
      `).all(stockId) as HistoricalGift[]
    } catch (e) {
      console.error('[SQLite] getHistoricalGifts error:', e)
    }
  }
  return []
}

// ─── Market Focus (首頁 AI 篩選新聞) ─────────────────────────────
export interface MarketFocusItem {
  id?: number
  title: string
  url: string
  source: string | null
  published_at: string | null
  reason: string | null
  /** AI 依據全文提煉的說人話重點摘要（約 100~180 字）。 */
  summary?: string | null
  /** 抓取到的文章全文摘錄（節錄前 4000 字，僅短存最新一輪）。 */
  content?: string | null
  /** 解析後的原始新聞來源 URL（優先 Google 轉址後的網址）。 */
  source_url?: string | null
  /** Issue #19 新聞影響結構化：對台股的影響方向（positive 偏多／negative 偏空／neutral 中性）。 */
  impact_direction?: 'positive' | 'negative' | 'neutral' | string | null
  /** 影響範圍（如：大盤／半導體族群／個股）。 */
  scope?: string | null
  /** 影響時程（如：短線數日／中期數季）。 */
  horizon?: string | null
  /** 受影響族群／產業（逗號分隔）。 */
  affected_sectors?: string | null
  /** 投資人可採取的關注行動（非投資建議）。 */
  action?: string | null
  /** 文中提及的台股代號（逗號分隔，如 2330,2317），供新聞卡連回回測。 */
  related_symbols?: string | null
  created_at?: string
  /** Issue #49：候選池標籤（'trump' 為川普政策新聞），記憶體內傳遞用，不落 DB（save/get 皆忽略）。 */
  tag?: string | null
}

export interface MarketFocusMeta {
  id?: number
  summary: string | null
  generated_at: string | null
}

/** 儲存市場焦點新聞：保留歷史資料不刪除，依 url 進行去重與更新。 */
export async function saveMarketFocus(items: MarketFocusItem[]): Promise<void> {
  for (const it of items) {
    if (!it.title || !it.url) continue
    const existing = await dbQueryFirst<{ id: number }>('SELECT id FROM market_focus WHERE url = @url', { url: it.url })
    if (existing?.id) {
      await dbExecute(
        'UPDATE market_focus SET title = @title, source = @source, published_at = @published_at, reason = @reason, summary = @summary, content = @content, source_url = @source_url, impact_direction = @impact_direction, scope = @scope, horizon = @horizon, affected_sectors = @affected_sectors, action = @action, related_symbols = @related_symbols WHERE id = @id',
        {
          id: existing.id,
          title: it.title.slice(0, 500),
          source: it.source ? it.source.slice(0, 200) : null,
          published_at: it.published_at ? it.published_at.slice(0, 100) : null,
          reason: it.reason ?? null,
          summary: it.summary ?? null,
          content: it.content ?? null,
          source_url: it.source_url ? it.source_url.slice(0, 2000) : null,
          impact_direction: it.impact_direction ? String(it.impact_direction).slice(0, 20) : null,
          scope: it.scope ? it.scope.slice(0, 200) : null,
          horizon: it.horizon ? it.horizon.slice(0, 200) : null,
          affected_sectors: it.affected_sectors ? it.affected_sectors.slice(0, 500) : null,
          action: it.action ? it.action.slice(0, 500) : null,
          related_symbols: it.related_symbols ? it.related_symbols.slice(0, 200) : null,
        },
      )
    } else {
      await dbExecute(
        'INSERT INTO market_focus (title, url, source, published_at, reason, summary, content, source_url, impact_direction, scope, horizon, affected_sectors, action, related_symbols) VALUES (@title, @url, @source, @published_at, @reason, @summary, @content, @source_url, @impact_direction, @scope, @horizon, @affected_sectors, @action, @related_symbols)',
        {
          title: it.title.slice(0, 500),
          url: it.url.slice(0, 2000),
          source: it.source ? it.source.slice(0, 200) : null,
          published_at: it.published_at ? it.published_at.slice(0, 100) : null,
          reason: it.reason ?? null,
          summary: it.summary ?? null,
          content: it.content ?? null,
          source_url: it.source_url ? it.source_url.slice(0, 2000) : null,
          impact_direction: it.impact_direction ? String(it.impact_direction).slice(0, 20) : null,
          scope: it.scope ? it.scope.slice(0, 200) : null,
          horizon: it.horizon ? it.horizon.slice(0, 200) : null,
          affected_sectors: it.affected_sectors ? it.affected_sectors.slice(0, 500) : null,
          action: it.action ? it.action.slice(0, 500) : null,
          related_symbols: it.related_symbols ? it.related_symbols.slice(0, 200) : null,
        },
      )
    }
  }
}

/** 讀取市場焦點新聞：預設過濾近 days 天（預設 2 天），若遇假期新聞較少則 fallback 回傳最新資料避免開天窗。 */
export async function getMarketFocus(limit: number = 6, days: number = 2): Promise<MarketFocusItem[]> {
  const sinceDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const recent = await dbQueryAll<MarketFocusItem>(
    `SELECT id, title, url, source, published_at, reason, summary, content, source_url, impact_direction, scope, horizon, affected_sectors, action, related_symbols FROM market_focus WHERE published_at >= @sinceDate ORDER BY published_at DESC, id DESC LIMIT ${limit}`,
    { sinceDate },
  )
  if (recent.length > 0) {
    return recent
  }
  // 遇週末或長假時若無 2 天內新聞，回傳最新資料以維持介面體驗
  return dbQueryAll<MarketFocusItem>(
    `SELECT id, title, url, source, published_at, reason, summary, content, source_url, impact_direction, scope, horizon, affected_sectors, action, related_symbols FROM market_focus ORDER BY published_at DESC, id DESC LIMIT ${limit}`,
  )
}

/** 覆寫當日市場焦點 AI 總覽（僅保留最新一輪，維持單一列）。 */
export async function saveMarketFocusMeta(meta: { summary: string; generatedAt: string }): Promise<void> {
  await dbExecute('DELETE FROM market_focus_meta')
  await dbExecute(
    'INSERT INTO market_focus_meta (summary, generated_at) VALUES (@summary, @generated_at)',
    { summary: meta.summary.slice(0, 20000), generated_at: meta.generatedAt.slice(0, 100) },
  )
}

/** 讀取最新市場焦點 AI 總覽。 */
export async function getMarketFocusMeta(): Promise<MarketFocusMeta | null> {
  const rows = await dbQueryAll<MarketFocusMeta>(
    'SELECT id, summary, generated_at FROM market_focus_meta ORDER BY id DESC LIMIT 1',
  )
  return rows[0] ?? null
}

// ─── Market Focus 川普風向燈（market_focus_wind，Issue #49）─────────
// 每日事件風險提示（偏多 / 偏空 / 觀望＋一句話），與當日總覽同一次 LLM
// 呼叫產出後落此表；僅保留最新一輪（維持單一列，與 market_focus_meta 同慣例）。
// 無相關新聞的日子 direction='none'，前台不渲染燈卡（頁面零變化）。

/** 風向燈方向：bullish 偏多／bearish 偏空／neutral 觀望／none 無相關新聞（不顯示）。 */
export type MarketFocusWindDirection = 'bullish' | 'bearish' | 'neutral' | 'none'

export interface MarketFocusWind {
  id?: number
  direction: MarketFocusWindDirection | string | null
  note: string | null
  /** 相關新聞 URL 的 JSON 陣列字串（最多 8 則）。 */
  related_urls: string | null
  generated_at: string | null
}

/** 覆寫當日川普風向燈（僅保留最新一輪，維持單一列）。 */
export async function saveMarketFocusWind(wind: {
  direction: string
  note: string | null
  relatedUrls: string | null
  generatedAt: string
}): Promise<void> {
  await dbExecute('DELETE FROM market_focus_wind')
  await dbExecute(
    'INSERT INTO market_focus_wind (direction, note, related_urls, generated_at) VALUES (@direction, @note, @related_urls, @generated_at)',
    {
      direction: wind.direction.slice(0, 20),
      note: wind.note ? wind.note.slice(0, 500) : null,
      related_urls: wind.relatedUrls ? wind.relatedUrls.slice(0, 20000) : null,
      generated_at: wind.generatedAt.slice(0, 100),
    },
  )
}

/** 讀取最新川普風向燈；無紀錄回傳 null（前台視為不渲染）。 */
export async function getMarketFocusWind(): Promise<MarketFocusWind | null> {
  const rows = await dbQueryAll<MarketFocusWind>(
    'SELECT id, direction, note, related_urls, generated_at FROM market_focus_wind ORDER BY id DESC LIMIT 1',
  )
  return rows[0] ?? null
}

// ─── Market Focus 管線事件日誌（market_focus_logs）────────────────
// 結構化記錄市場焦點管線的 LLM 失敗／兜底／回填等事件，供後續查詢診斷。
// 與 Azure 容器 log 互補：Log Analytics / log stream 只有原始 stdout，實例回收即流失；
// DB 層既可跨實例存活，也可直接餵進告警信與後台查詢。

export interface MarketFocusLogRow {
  id: number
  source: string
  level: 'info' | 'warn' | 'error'
  code: string | null
  job_id: string | null
  edition_key: string | null
  message: string
  detail: string | null
  created_at: string | null
}

export interface MarketFocusLogInput {
  source: string
  level: 'info' | 'warn' | 'error'
  code?: string | null
  jobId?: string | null
  editionKey?: string | null
  message: string
  detail?: Record<string, unknown> | string | null
}

/** 記錄一筆市場焦點管線日誌。DB 失敗一律靜默吞掉，絕不影響主流程。 */
export async function logMarketFocusEvent(input: MarketFocusLogInput): Promise<void> {
  try {
    const detail =
      input.detail == null
        ? null
        : typeof input.detail === 'string'
          ? input.detail
          : JSON.stringify(input.detail)
    await dbExecute(
      `INSERT INTO market_focus_logs (source, level, code, job_id, edition_key, message, detail)
       VALUES (@source, @level, @code, @job_id, @edition_key, @message, @detail)`,
      {
        source: input.source,
        level: input.level,
        code: input.code ?? null,
        job_id: input.jobId ?? null,
        edition_key: input.editionKey ?? null,
        message: input.message,
        detail,
      },
    )
  } catch (e) {
    console.error(`[DB] logMarketFocusEvent failed (${input.source}/${input.level}):`, e)
  }
}

/** 取出某來源最近一筆日誌（同來源依時間新到舊）。 */
export async function getLatestMarketFocusLog(source: string, level?: 'info' | 'warn' | 'error'): Promise<MarketFocusLogRow | null> {
  const cond = level ? 'source = @source AND level = @level' : 'source = @source'
  const rows = await dbQueryAll<MarketFocusLogRow>(
    `SELECT id, source, level, code, job_id, edition_key, message, detail, created_at
     FROM market_focus_logs WHERE ${cond} ORDER BY id DESC LIMIT 1`,
    level ? { source, level } : { source },
  )
  return rows[0] ?? null
}

/** 列出最近 N 筆市場焦點管線日誌（新到舊），供後台／健康檢查查詢。 */
export async function listMarketFocusLogs(limit = 50, opts?: { level?: 'info' | 'warn' | 'error'; source?: string }): Promise<MarketFocusLogRow[]> {
  const conds: string[] = []
  const params: Record<string, any> = {}
  if (opts?.level) {
    conds.push('level = @level')
    params.level = opts.level
  }
  if (opts?.source) {
    conds.push('source = @source')
    params.source = opts.source
  }
  const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : ''
  return dbQueryAll<MarketFocusLogRow>(
    `SELECT id, source, level, code, job_id, edition_key, message, detail, created_at
     FROM market_focus_logs${where} ORDER BY id DESC LIMIT ${Math.max(1, Math.min(limit, 500))}`,
    params,
  )
}

/** 清理超過 retentionDays（預設 7）天前的日誌，回傳刪除筆數。保留最新 retentionDays 天。 */
export async function cleanupMarketFocusLogs(retentionDays = 7): Promise<number> {
  try {
    const n = Math.max(1, Math.floor(retentionDays))
    let deleted = 0
    if (isAzureSql) {
      const pool = await getAzurePool()
      if (!pool) return 0
      const r = await pool
        .request()
        .input('days', sql.Int, n)
        .query('DELETE FROM market_focus_logs WHERE created_at < DATEADD(day, @days, GETDATE()); SELECT @@ROWCOUNT AS n')
      deleted = r.recordset?.[0]?.n ?? 0
    } else {
      const db = getSqliteDb()
      if (!db) return 0
      const r = db.prepare(`DELETE FROM market_focus_logs WHERE created_at < datetime('now','localtime','-${n} days')`).run()
      deleted = r.changes
    }
    return deleted
  } catch (e) {
    console.error('[DB] cleanupMarketFocusLogs failed:', e)
    return 0
  }
}

/** 清理社交圖卡快照：只保留最近 keepEditions（預設 30）個 edition，其餘（每版最多 3 張 BLOB）刪除。回傳刪除筆數。 */
export async function cleanupSocialCardImages(keepEditions = 30): Promise<number> {
  try {
    const n = Math.max(1, Math.floor(keepEditions))
    let deleted = 0
    if (isAzureSql) {
      const pool = await getAzurePool()
      if (!pool) return 0
      const r = await pool
        .request()
        .input('keep', sql.Int, n)
        .query(
          `DELETE FROM social_card_images
           WHERE edition_key NOT IN (
             SELECT TOP (@keep) edition_key FROM (
               SELECT DISTINCT edition_key FROM social_card_images
             ) t ORDER BY edition_key DESC
           );
           SELECT @@ROWCOUNT AS n`,
        )
      deleted = r.recordset?.[0]?.n ?? 0
    } else {
      const db = getSqliteDb()
      if (!db) return 0
      const r = db
        .prepare(
          `DELETE FROM social_card_images
           WHERE edition_key NOT IN (
             SELECT edition_key FROM (
               SELECT DISTINCT edition_key FROM social_card_images ORDER BY edition_key DESC LIMIT @keep
             )
           )`,
        )
        .run({ keep: n })
      deleted = r.changes
    }
    return deleted
  } catch (e) {
    console.error('[DB] cleanupSocialCardImages failed:', e)
    return 0
  }
}

// ─── Cycle Entry (週期進場模型預估) ───────────────────────────────
export interface CycleEntrySignalRow {
  id?: number
  editionDate: string
  symbol: string
  name: string | null
  marketCap: number | null
  signalRank: number | null
  price: number | null
  entryPriceHint: number | null
  score: number
  matchedRules: string
  cycleStage: string | null
  pctOff52wHigh: number | null
  pctOff52wLow: number | null
  rsi: number | null
  ma20: number | null
  ma60: number | null
  macdHist: number | null
  llmNote: string | null
  btTotalSignals: number | null
  btWins: number | null
  btLosses: number | null
  btNeutral: number | null
  btWinRate: number | null
  btAvgDays: number | null
  createdAt?: string
}

export interface CycleEntryMetaRow {
  id?: number
  editionDate: string
  summary: string | null
  signalCount: number
  generatedAt: string | null
}

/** 置換指定版次的週期進場訊號清單（先清除同版次既有資料再寫入）。 */
export async function saveCycleEntrySignals(
  editionDate: string,
  items: Omit<CycleEntrySignalRow, 'editionDate'>[],
): Promise<void> {
  await dbExecute('DELETE FROM cycle_entry_signals WHERE edition_date = @editionDate', { editionDate })
  for (const it of items) {
    await dbExecute(
      `INSERT INTO cycle_entry_signals (
        edition_date, symbol, name, market_cap, signal_rank, price, entry_price_hint,
        score, matched_rules, cycle_stage, pct_off_52w_high, pct_off_52w_low,
        rsi, ma20, ma60, macd_hist, llm_note,
        bt_total_signals, bt_wins, bt_losses, bt_neutral, bt_win_rate, bt_avg_days
      ) VALUES (
        @editionDate, @symbol, @name, @marketCap, @signalRank, @price, @entryPriceHint,
        @score, @matchedRules, @cycleStage, @pctOff52wHigh, @pctOff52wLow,
        @rsi, @ma20, @ma60, @macdHist, @llmNote,
        @btTotalSignals, @btWins, @btLosses, @btNeutral, @btWinRate, @btAvgDays
      )`,
      {
        editionDate,
        symbol: it.symbol.slice(0, 30),
        name: it.name ? it.name.slice(0, 100) : null,
        marketCap: it.marketCap,
        signalRank: it.signalRank,
        price: it.price,
        entryPriceHint: it.entryPriceHint,
        score: it.score,
        matchedRules: it.matchedRules.slice(0, 50),
        cycleStage: it.cycleStage ? it.cycleStage.slice(0, 30) : null,
        pctOff52wHigh: it.pctOff52wHigh,
        pctOff52wLow: it.pctOff52wLow,
        rsi: it.rsi,
        ma20: it.ma20,
        ma60: it.ma60,
        macdHist: it.macdHist,
        llmNote: it.llmNote ? it.llmNote.slice(0, 2000) : null,
        btTotalSignals: it.btTotalSignals ?? 0,
        btWins: it.btWins ?? 0,
        btLosses: it.btLosses ?? 0,
        btNeutral: it.btNeutral ?? 0,
        btWinRate: it.btWinRate,
        btAvgDays: it.btAvgDays,
      },
    )
  }
}

/** 讀取指定版次的週期進場訊號（依 signal_rank 排序）。 */
export async function getCycleEntrySignalsByEdition(
  editionDate: string,
): Promise<CycleEntrySignalRow[]> {
  return dbQueryAll<CycleEntrySignalRow>(
    `SELECT id, edition_date AS editionDate, symbol, name, market_cap AS marketCap,
            signal_rank AS signalRank, price, entry_price_hint AS entryPriceHint,
            score, matched_rules AS matchedRules, cycle_stage AS cycleStage,
            pct_off_52w_high AS pctOff52wHigh, pct_off_52w_low AS pctOff52wLow,
            rsi, ma20, ma60, macd_hist AS macdHist, llm_note AS llmNote,
            bt_total_signals AS btTotalSignals, bt_wins AS btWins, bt_losses AS btLosses,
            bt_neutral AS btNeutral, bt_win_rate AS btWinRate, bt_avg_days AS btAvgDays,
            created_at AS createdAt
     FROM cycle_entry_signals WHERE edition_date = @editionDate
     ORDER BY signal_rank ASC`,
    { editionDate },
  )
}

/** 覆寫指定版次的週期進場 meta（單列/版次，upsert）。 */
export async function saveCycleEntryMeta(meta: {
  editionDate: string
  summary: string | null
  signalCount: number
  generatedAt: string
}): Promise<void> {
  await dbExecute('DELETE FROM cycle_entry_meta WHERE edition_date = @editionDate', {
    editionDate: meta.editionDate,
  })
  await dbExecute(
    'INSERT INTO cycle_entry_meta (edition_date, summary, signal_count, generated_at) VALUES (@editionDate, @summary, @signalCount, @generatedAt)',
    {
      editionDate: meta.editionDate,
      summary: meta.summary ? meta.summary.slice(0, 20000) : null,
      signalCount: meta.signalCount,
      generatedAt: meta.generatedAt.slice(0, 100),
    },
  )
}

/** 讀取最新版次的 meta（供首頁/公開 API/健康檢查）。 */
export async function getLatestCycleEntryMeta(): Promise<CycleEntryMetaRow | null> {
  const rows = await dbQueryAll<CycleEntryMetaRow>(
    `SELECT id, edition_date AS editionDate, summary, signal_count AS signalCount, generated_at AS generatedAt
     FROM cycle_entry_meta ORDER BY edition_date DESC LIMIT 1`,
  )
  return rows[0] ?? null
}

/** 讀取指定版次的 meta。 */
export async function getCycleEntryMetaByEdition(editionDate: string): Promise<CycleEntryMetaRow | null> {
  const rows = await dbQueryAll<CycleEntryMetaRow>(
    `SELECT id, edition_date AS editionDate, summary, signal_count AS signalCount, generated_at AS generatedAt
     FROM cycle_entry_meta WHERE edition_date = @editionDate LIMIT 1`,
    { editionDate },
  )
  return rows[0] ?? null
}

/** 列出歷史版次（後台瀏覽用）。 */
export async function listCycleEntryEditions(limit = 20): Promise<
  { editionDate: string; count: number; generatedAt: string | null }[]
> {
  return dbQueryAll(
    `SELECT edition_date AS editionDate, COUNT(*) AS count,
            MAX(created_at) AS generatedAt
     FROM cycle_entry_signals
     GROUP BY edition_date
     ORDER BY edition_date DESC
     LIMIT @limit`,
    { limit: Number(limit) || 20 },
  )
}

/** 統計全部訊號筆數（健康檢查用）。 */
export async function countCycleEntrySignals(): Promise<number> {
  const row = await dbQueryFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM cycle_entry_signals')
  return row?.cnt ?? 0
}

// ─── Users / Auth / Quota ────────────────────────────────────────
export type AuthProvider = 'google' | 'line'

export interface UserRow {
  id: number
  email: string | null
  display_name: string | null
  avatar_url: string | null
  created_at?: string
}

export interface IdentityInput {
  provider: AuthProvider
  providerUserId: string
  email?: string | null
  displayName?: string | null
  avatarUrl?: string | null
  /** 是否以 email 綁定到既有使用者。預設 true（Google 等維持原行為）；LINE 設 false 以保持既有 Email 使用者登入方式不變。 */
  mergeByEmail?: boolean
}

export interface QuotaResult {
  allowed: boolean
  used: number
  remaining: number
  max: number
}

  const USER_COLUMNS = 'id, email, display_name, avatar_url, created_at'
  const USER_COLUMNS_ALIASED = 'u.id, u.email, u.display_name, u.avatar_url, u.created_at'

export async function getUserById(userId: number): Promise<UserRow | null> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return null
    try {
      const result = await pool.request()
        .input('id', sql.Int, userId)
        .query(`SELECT ${USER_COLUMNS} FROM users WHERE id = @id`)
      return (result.recordset[0] as UserRow) ?? null
    } catch (e) {
      console.error('[AzureSQL] getUserById error:', e)
      return null
    }
  }

  const db = getSqliteDb()
  if (!db) return null
  try {
    return (db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(userId) as UserRow) ?? null
  } catch (e) {
    console.error('[SQLite] getUserById error:', e)
    return null
  }
}

export interface UserIdentityRow {
  provider: string
  provider_user_id: string
  provider_email: string | null
}

export async function getUserIdentities(userId: number): Promise<UserIdentityRow[]> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('id', sql.Int, userId)
          .query('SELECT provider, provider_user_id, provider_email FROM user_identities WHERE user_id = @id')
        return result.recordset as UserIdentityRow[]
      } catch (e) {
        console.error('[AzureSQL] getUserIdentities error:', e)
      }
    }
    return []
  }

  const db = getSqliteDb()
  if (db) {
    try {
      return db.prepare('SELECT provider, provider_user_id, provider_email FROM user_identities WHERE user_id = ?').all(userId) as UserIdentityRow[]
    } catch (e) {
      console.error('[SQLite] getUserIdentities error:', e)
    }
  }
  return []
}

export async function findOrCreateUser(input: IdentityInput): Promise<UserRow | null> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return null
    try {
      const ident = await pool.request()
        .input('p', sql.NVarChar(20), input.provider)
        .input('pid', sql.NVarChar(100), input.providerUserId)
        .query(`
          SELECT ${USER_COLUMNS_ALIASED}
          FROM users u JOIN user_identities i ON i.user_id = u.id
          WHERE i.provider = @p AND i.provider_user_id = @pid
        `)
      if (ident.recordset[0]) {
        await pool.request()
          .input('id', sql.Int, ident.recordset[0].id)
          .input('name', sql.NVarChar(100), input.displayName ?? null)
          .input('avatar', sql.NVarChar(500), input.avatarUrl ?? null)
          .input('email', sql.NVarChar(255), input.email ?? null)
          .query(`UPDATE users SET display_name = COALESCE(@name, display_name), avatar_url = COALESCE(@avatar, avatar_url), email = COALESCE(@email, email) WHERE id = @id`)
        return ident.recordset[0] as UserRow
      }

      let userId: number
      if (input.email && input.mergeByEmail !== false) {
        const byEmail = await pool.request()
          .input('email', sql.NVarChar(255), input.email)
          .query('SELECT id FROM users WHERE email = @email')
        if (byEmail.recordset[0]) {
          userId = byEmail.recordset[0].id
        } else {
          const ins = await pool.request()
            .input('email', sql.NVarChar(255), input.email)
            .input('name', sql.NVarChar(100), input.displayName ?? null)
            .input('avatar', sql.NVarChar(500), input.avatarUrl ?? null)
            .query(`INSERT INTO users (email, display_name, avatar_url) VALUES (@email, @name, @avatar); SELECT SCOPE_IDENTITY() AS id`)
          userId = Number(ins.recordset[0]?.id ?? -1)
        }
      } else {
        const ins = await pool.request()
          .input('email', sql.NVarChar(255), input.email ?? null)
          .input('name', sql.NVarChar(100), input.displayName ?? null)
          .input('avatar', sql.NVarChar(500), input.avatarUrl ?? null)
          .query(`INSERT INTO users (email, display_name, avatar_url) VALUES (@email, @name, @avatar); SELECT SCOPE_IDENTITY() AS id`)
        userId = Number(ins.recordset[0]?.id ?? -1)
      }

      if (userId > 0) {
        await pool.request()
          .input('uid', sql.Int, userId)
          .input('p', sql.NVarChar(20), input.provider)
          .input('pid', sql.NVarChar(100), input.providerUserId)
          .input('pe', sql.NVarChar(255), input.email ?? null)
          .query(`INSERT INTO user_identities (user_id, provider, provider_user_id, provider_email) VALUES (@uid, @p, @pid, @pe)`)
        const u = await pool.request().input('id', sql.Int, userId).query(`SELECT ${USER_COLUMNS} FROM users WHERE id = @id`)
        return (u.recordset[0] as UserRow) ?? null
      }
      return null
    } catch (e) {
      console.error('[AzureSQL] findOrCreateUser error:', e)
      return null
    }
  }

  const db = getSqliteDb()
  if (!db) return null
  try {
    const existing = db.prepare(`
      SELECT ${USER_COLUMNS_ALIASED}
      FROM users u JOIN user_identities i ON i.user_id = u.id
      WHERE i.provider = ? AND i.provider_user_id = ?
    `).get(input.provider, input.providerUserId) as UserRow | undefined

    if (existing) {
      db.prepare(
        `UPDATE users SET display_name = COALESCE(?, display_name), avatar_url = COALESCE(?, avatar_url), email = COALESCE(?, email) WHERE id = ?`,
      ).run(input.displayName ?? null, input.avatarUrl ?? null, input.email ?? null, existing.id)
      return db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(existing.id) as UserRow
    }

    let userId: number
    if (input.email && input.mergeByEmail !== false) {
      const byEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(input.email) as { id: number } | undefined
      if (byEmail) {
        userId = byEmail.id
      } else {
        userId = Number(db.prepare('INSERT INTO users (email, display_name, avatar_url) VALUES (?, ?, ?)').run(input.email, input.displayName ?? null, input.avatarUrl ?? null).lastInsertRowid)
      }
    } else {
      userId = Number(db.prepare('INSERT INTO users (email, display_name, avatar_url) VALUES (?, ?, ?)').run(input.email ?? null, input.displayName ?? null, input.avatarUrl ?? null).lastInsertRowid)
    }

    if (userId > 0) {
      db.prepare('INSERT INTO user_identities (user_id, provider, provider_user_id, provider_email) VALUES (?, ?, ?, ?)').run(userId, input.provider, input.providerUserId, input.email ?? null)
      return db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(userId) as UserRow
    }
    return null
  } catch (e) {
    console.error('[SQLite] findOrCreateUser error:', e)
    return null
  }
}

export async function getUsageCount(userId: number, date: string): Promise<number> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return 0
    try {
      const result = await pool.request()
        .input('uid', sql.Int, userId)
        .input('d', sql.NVarChar(10), date)
        .query('SELECT count FROM api_usage WHERE user_id = @uid AND usage_date = @d')
      return Number(result.recordset[0]?.count ?? 0)
    } catch (e) {
      console.error('[AzureSQL] getUsageCount error:', e)
      return 0
    }
  }

  const db = getSqliteDb()
  if (!db) return 0
  try {
    const row = db.prepare('SELECT count FROM api_usage WHERE user_id = ? AND usage_date = ?').get(userId, date) as { count: number } | undefined
    return Number(row?.count ?? 0)
  } catch (e) {
    console.error('[SQLite] getUsageCount error:', e)
    return 0
  }
}

/**
 * Atomically consume one AI-analysis quota for the given user/date.
 * If the user has reached `max` usages, the call fails (allowed=false).
 */
export async function consumeAnalysisQuota(userId: number, date: string, max: number): Promise<QuotaResult> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return { allowed: false, used: 0, remaining: 0, max }
    try {
      await pool.request()
        .input('uid', sql.Int, userId)
        .input('d', sql.NVarChar(10), date)
        .query(`
          IF NOT EXISTS (SELECT 1 FROM api_usage WHERE user_id = @uid AND usage_date = @d)
          BEGIN
            INSERT INTO api_usage (user_id, usage_date, count) VALUES (@uid, @d, 0)
          END
        `)
      const res = await pool.request()
        .input('uid', sql.Int, userId)
        .input('d', sql.NVarChar(10), date)
        .input('max', sql.Int, max)
        .query('UPDATE api_usage SET count = count + 1 WHERE user_id = @uid AND usage_date = @d AND count < @max')
      const allowed = (res.rowsAffected[0] ?? 0) > 0
      const used = await getUsageCount(userId, date)
      return { allowed, used, remaining: Math.max(0, max - used), max }
    } catch (e) {
      console.error('[AzureSQL] consumeAnalysisQuota error:', e)
      return { allowed: false, used: 0, remaining: 0, max }
    }
  }

  const db = getSqliteDb()
  if (!db) return { allowed: false, used: 0, remaining: 0, max }
  try {
    db.prepare('INSERT OR IGNORE INTO api_usage (user_id, usage_date, count) VALUES (?, ?, 0)').run(userId, date)
    const res = db.prepare('UPDATE api_usage SET count = count + 1 WHERE user_id = ? AND usage_date = ? AND count < ?').run(userId, date, max)
    const allowed = res.changes > 0
    const used = await getUsageCount(userId, date)
    return { allowed, used, remaining: Math.max(0, max - used), max }
  } catch (e) {
    console.error('[SQLite] consumeAnalysisQuota error:', e)
    return { allowed: false, used: 0, remaining: 0, max }
  }
}

export async function getRecognitionUsage(userId: number, date: string): Promise<number> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return 0
    try {
      const result = await pool.request()
        .input('uid', sql.Int, userId)
        .input('d', sql.NVarChar(10), date)
        .query('SELECT count FROM recognition_usage WHERE user_id = @uid AND usage_date = @d')
      return Number(result.recordset[0]?.count ?? 0)
    } catch (e) {
      console.error('[AzureSQL] getRecognitionUsage error:', e)
      return 0
    }
  }

  const db = getSqliteDb()
  if (!db) return 0
  try {
    const row = db.prepare('SELECT count FROM recognition_usage WHERE user_id = ? AND usage_date = ?').get(userId, date) as { count: number } | undefined
    return Number(row?.count ?? 0)
  } catch (e) {
    console.error('[SQLite] getRecognitionUsage error:', e)
    return 0
  }
}

/**
 * 辨識失敗或結果為空（技術性失敗，非使用者責任）時補回一單位額度，
 * 避免測試/OCR 不佳把每日額度燒光。
 */
export async function refundRecognitionQuota(userId: number, date: string): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('uid', sql.Int, userId)
        .input('d', sql.NVarChar(10), date)
        .query('UPDATE recognition_usage SET count = count - 1 WHERE user_id = @uid AND usage_date = @d AND count > 0')
    } catch (e) {
      console.error('[AzureSQL] refundRecognitionQuota error:', e)
    }
    return
  }

  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare('UPDATE recognition_usage SET count = count - 1 WHERE user_id = ? AND usage_date = ? AND count > 0').run(userId, date)
  } catch (e) {
    console.error('[SQLite] refundRecognitionQuota error:', e)
  }
}

/**
 * AI 分析失敗或例外（技術性失敗，非使用者責任）時補回一單位額度，
 * 照抄 refundRecognitionQuota（count-1 where count>0，Azure＋SQLite 雙寫），
 * 寫表 api_usage。續跑/resume 本不扣故不退，避免重複退。
 */
export async function refundAnalysisQuota(userId: number, date: string): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('uid', sql.Int, userId)
        .input('d', sql.NVarChar(10), date)
        .query('UPDATE api_usage SET count = count - 1 WHERE user_id = @uid AND usage_date = @d AND count > 0')
    } catch (e) {
      console.error('[AzureSQL] refundAnalysisQuota error:', e)
    }
    return
  }

  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare('UPDATE api_usage SET count = count - 1 WHERE user_id = ? AND usage_date = ? AND count > 0').run(userId, date)
  } catch (e) {
    console.error('[SQLite] refundAnalysisQuota error:', e)
  }
}

/**
 * 依中文（或部分）股票名稱查詢候選代號；TWSE 零股交易表優先（涵蓋上市上櫃/ETF），
 * 找不到再於股東會紀念品表找。同時支援本機 SQLite 與線上 AzureSQL。
 * 回傳一組 { stock_id, stock_name }（stock_id 依市場為純數字代號，如 "2330"、"0050"）。
 */
export async function searchStocksByName(keyword: string): Promise<Array<{ stock_id: string; stock_name: string }>> {
  const trimmed = keyword.trim()
  if (!trimmed) return []
  const kw = `%${trimmed}%`
  const prefix = `${trimmed}%`
  // 0. 最優先查詢 stock_names 主檔（僅數千筆且有 PK symbol，避免掃描數十萬筆 odd_lot_trades）
  try {
    const masterRows = await dbQueryAll(
      `SELECT symbol AS stock_id, name_zh AS stock_name FROM stock_names
       WHERE market = 'TW' AND name_zh IS NOT NULL AND name_zh != ''
         AND (symbol LIKE @kw OR name_zh LIKE @kw)
       ORDER BY CASE
         WHEN symbol = @exact THEN 0
         WHEN name_zh = @exact THEN 1
         WHEN symbol LIKE @prefix THEN 2
         WHEN name_zh LIKE @prefix THEN 3
         ELSE 4
       END, symbol
       LIMIT 15`,
      { kw, exact: trimmed.toUpperCase(), prefix },
    )
    if (masterRows.length) return masterRows as Array<{ stock_id: string; stock_name: string }>
  } catch {
    // 舊庫尚未建 stock_names 時降級至 odd_lot_trades
  }

  // 1. 優先查詢 odd_lot_trades 表（涵蓋上市上櫃與 ETF，名稱最標準最新）
  // 支援同時比對 stock_name 或 stock_id；且排除少數 stock_name 純為代號的紀錄以取得正式中文
  const rows = await dbQueryAll(
    `SELECT stock_id, stock_name FROM odd_lot_trades
     WHERE (stock_name LIKE @kw OR stock_id LIKE @kw)
       AND stock_name != stock_id
     GROUP BY stock_id, stock_name
     ORDER BY CASE 
       WHEN stock_id = @exact THEN 0 
       WHEN stock_name = @exact THEN 1 
       WHEN stock_id LIKE @prefix THEN 2
       WHEN stock_name LIKE @prefix THEN 3
       ELSE 4 
     END, stock_id
     LIMIT 15`,
    { kw, exact: trimmed, prefix },
  )
  if (rows.length) return rows as Array<{ stock_id: string; stock_name: string }>

  // 2. 備援查詢股東會紀念品表 shareholder_gifts
  const gifts = await dbQueryAll(
    `SELECT DISTINCT stock_id, stock_name FROM shareholder_gifts
     WHERE stock_name LIKE @kw OR stock_id LIKE @kw
     ORDER BY CASE 
       WHEN stock_id = @exact THEN 0 
       WHEN stock_name = @exact THEN 1 
       WHEN stock_id LIKE @prefix THEN 2
       ELSE 3 
     END, stock_id
     LIMIT 15`,
    { kw, exact: trimmed, prefix },
  )
  if (gifts.length) return gifts as Array<{ stock_id: string; stock_name: string }>

  // 3. 若皆無正式中文，最後容許 stock_name == stock_id 的保底紀錄
  const fallbackRows = await dbQueryAll(
    `SELECT stock_id, stock_name FROM odd_lot_trades
     WHERE stock_name LIKE @kw OR stock_id LIKE @kw
     GROUP BY stock_id, stock_name
     ORDER BY CASE WHEN stock_id = @exact THEN 0 ELSE 1 END, stock_id
     LIMIT 15`,
    { kw, exact: trimmed },
  )
  return fallbackRows as Array<{ stock_id: string; stock_name: string }>
}

/**
 * 依台股代號取中文正名（Issue #114：`/analyze` 身分鎖定用）。
 * - 來源：`odd_lot_trades`（名稱最標準最新）→ `shareholder_gifts` 備援。
 * - 精確比對 `stock_id`；排除 `stock_name = stock_id`（純代號不是正名）。
 * - 去尾端 `*` 註記（例：`國巨*` → `國巨`），其他字元不動。
 * - 查無／DB 異常一律回 `null`（呼叫端 fail-open，不擋分析）。
 */
export async function getStockNameById(stockId: string): Promise<string | null> {
  const id = (stockId ?? '').trim().toUpperCase().replace(/\.(TW|TWO)$/i, '')
  if (!id) return null
  const clean = (raw: unknown): string | null => {
    const t = typeof raw === 'string' ? raw.trim().replace(/\*+$/, '').trim() : ''
    return t && t.toUpperCase() !== id ? t : null
  }
  try {
    const master = await dbQueryFirst<{ name_zh: string | null }>(
      `SELECT name_zh FROM stock_names WHERE symbol = @id`,
      { id },
    )
    const hitMaster = clean(master?.name_zh)
    if (hitMaster) return hitMaster
  } catch {
    // 落回零股成交表
  }
  try {
    const rows = await dbQueryAll<{ stock_name: string }>(
      `SELECT stock_name FROM odd_lot_trades
       WHERE stock_id = @id AND stock_name <> stock_id
       ORDER BY date DESC
       LIMIT 1`,
      { id },
    )
    const hit = clean(rows[0]?.stock_name)
    if (hit) return hit
  } catch {
    // 落回紀念品表
  }
  try {
    const gifts = await dbQueryAll<{ stock_name: string }>(
      `SELECT stock_name FROM shareholder_gifts
       WHERE stock_id = @id AND stock_name <> stock_id
       LIMIT 1`,
      { id },
    )
    return clean(gifts[0]?.stock_name)
  } catch {
    return null
  }
}

/**
 * Optimal String Alignment Damerau-Levenshtein 距離（插入/刪除/取代/相鄰交換）。
 * 供模糊比對用；兩個字串相同回 0。
 */
export function damerauLevenshtein(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  for (let i = 0; i <= m; i++) dp[i][0] = i
  for (let j = 0; j <= n; j++) dp[0][j] = j
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + cost)
      }
    }
  }
  return dp[m][n]
}

/**
 * 模糊股票名稱搜尋：依查詢前兩個中文字（發行商前綴）撈候選池，
 * 再用 Damerau-Levenshtein 距離排序，撈回與 OCR 誤讀名稱最接近的正名。
 * 只處理「整段名稱幾乎正確、僅單字誤讀」的典型 OCR 錯誤
 * （如「國泰永績高股息」→「國泰永續高股息」），距離超過門檻一律丟棄。
 */
export async function fuzzySearchStocksByName(
  query: string,
  limit = 8,
): Promise<Array<{ stock_id: string; stock_name: string; dist: number }>> {
  const trimmed = query.trim()
  if (!trimmed || trimmed.length < 3) return []
  const prefix = trimmed.match(/[\u4e00-\u9fff]{2}/)?.[0] ?? ''
  if (!prefix || prefix.length < 2) return []

  const pool = (await dbQueryAll(
    `SELECT stock_id, stock_name FROM odd_lot_trades
     WHERE stock_name LIKE @prefix
     GROUP BY stock_id, stock_name
     ORDER BY stock_id
     LIMIT 80`,
    { prefix: `${prefix}%` },
  )) as Array<{ stock_id: string; stock_name: string }>

  let poolSet = pool
  if (pool.length < limit) {
    const gifts = (await dbQueryAll(
      `SELECT DISTINCT stock_id, stock_name FROM shareholder_gifts
       WHERE stock_name LIKE @prefix
       ORDER BY stock_id
       LIMIT 80`,
      { prefix: `${prefix}%` },
    )) as Array<{ stock_id: string; stock_name: string }>
    if (gifts.length) {
      const seen = new Set(pool.map(r => r.stock_id))
      poolSet = [...pool, ...gifts.filter(r => !seen.has(r.stock_id))]
    }
  }

  if (!poolSet.length) return []
  const threshold = Math.max(3, Math.ceil(trimmed.length / 2))
  const scored = poolSet
    .map(r => ({ ...r, dist: damerauLevenshtein(r.stock_name, trimmed) }))
    .filter(r => r.dist <= threshold)
    .sort((x, y) => x.dist - y.dist || x.stock_id.localeCompare(y.stock_id))
    .slice(0, limit)
  return scored
}

/**
 * Atomically consume one image-recognition quota for the given user/date.
 * Separate from `consumeAnalysisQuota` (uses its own table/limit).
 */
export async function consumeRecognitionQuota(userId: number, date: string, max: number): Promise<QuotaResult> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return { allowed: false, used: 0, remaining: 0, max }
    try {
      await pool.request()
        .input('uid', sql.Int, userId)
        .input('d', sql.NVarChar(10), date)
        .query(`
          IF NOT EXISTS (SELECT 1 FROM recognition_usage WHERE user_id = @uid AND usage_date = @d)
          BEGIN
            INSERT INTO recognition_usage (user_id, usage_date, count) VALUES (@uid, @d, 0)
          END
        `)
      const res = await pool.request()
        .input('uid', sql.Int, userId)
        .input('d', sql.NVarChar(10), date)
        .input('max', sql.Int, max)
        .query('UPDATE recognition_usage SET count = count + 1 WHERE user_id = @uid AND usage_date = @d AND count < @max')
      const allowed = (res.rowsAffected[0] ?? 0) > 0
      const used = await getRecognitionUsage(userId, date)
      return { allowed, used, remaining: Math.max(0, max - used), max }
    } catch (e) {
      console.error('[AzureSQL] consumeRecognitionQuota error:', e)
      return { allowed: false, used: 0, remaining: 0, max }
    }
  }

  const db = getSqliteDb()
  if (!db) return { allowed: false, used: 0, remaining: 0, max }
  try {
    db.prepare('INSERT OR IGNORE INTO recognition_usage (user_id, usage_date, count) VALUES (?, ?, 0)').run(userId, date)
    const res = db.prepare('UPDATE recognition_usage SET count = count + 1 WHERE user_id = ? AND usage_date = ? AND count < ?').run(userId, date, max)
    const allowed = res.changes > 0
    const used = await getRecognitionUsage(userId, date)
    return { allowed, used, remaining: Math.max(0, max - used), max }
  } catch (e) {
    console.error('[SQLite] consumeRecognitionQuota error:', e)
    return { allowed: false, used: 0, remaining: 0, max }
  }
}

// ─── AI Agent 競技場 (arena_*) ──────────────────────────────────

export const ARENA_MAX_AGENTS_PER_USER = 1

export interface ArenaSeasonRow {
  id: number
  name: string
  status: 'registration' | 'live' | 'closed'
  start_date: string | null
  end_date: string | null
  registration_start: string | null
  registration_end: string | null
  created_at?: string
}

export interface ArenaAgentRow {
  id: number
  season_id: number
  owner_user_id: number
  name: string
  division: 'season' | 'open'
  strategy_id: string
  tone: 'aggressive' | 'neutral' | 'conservative'
  personality: string | null
  strategy_params: string | null
  initial_capital: number
  cash: number
  status: 'active' | 'paused' | 'reset'
  is_system: number
  joined_at: string | null
  adjust_count: number
  last_round_date: string | null
  reset_note: string | null
  created_at?: string
}

export interface ArenaHoldingRow {
  agent_id: number
  symbol: string
  symbol_name: string | null
  shares: number
  avg_cost: number
  updated_round_date: string | null
}

export interface ArenaTradeRow {
  id: number
  agent_id: number
  round_date: string
  slot: number | null
  action: string
  symbol: string | null
  symbol_name: string | null
  shares: number | null
  price: number | null
  fee: number | null
  tax: number | null
  reason: string | null
  model: string | null
  fallback_used: number
  error: string | null
  created_at?: string
}

export interface ArenaSnapshotRow {
  id: number
  agent_id: number
  season_id: number
  round_date: string
  cash: number
  equity: number
  return_pct: number
}

export interface ArenaIntradayPriceRow {
  round_date: string
  symbol: string
  slot: number
  time_label: string | null
  price: number
  change_pct: number | null
  created_at?: string
}

export interface ArenaMarketBriefingRow {
  round_date: string
  content: string
  model: string | null
  fallback_used: number
  created_at?: string
}

export interface ArenaDecisionLogRow {
  id: number
  agent_id: number
  season_id: number | null
  round_date: string
  phase: string
  slot: number | null
  content: string
  model: string | null
  fallback_used: number
  created_at?: string
}

export interface ArenaDiscussionRow {
  round_date: string
  content: string
  model: string | null
  fallback_used: number
  created_at?: string
}

export interface ArenaAgentInput {
  name: string
  division: 'season' | 'open'
  strategyId: string
  tone: 'aggressive' | 'neutral' | 'conservative'
  personality?: string | null
  strategyParams?: Record<string, unknown> | null
  initialCapital?: number
}

export async function saveArenaSeason(input: {
  name: string
  status?: ArenaSeasonRow['status']
  startDate?: string
  endDate?: string
  registrationStart?: string
  registrationEnd?: string
}): Promise<number> {
  const status = input.status ?? 'registration'
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const result = await pool.request()
          .input('name', sql.NVarChar(100), input.name)
          .input('status', sql.NVarChar(20), status)
          .input('start', sql.NVarChar(20), input.startDate ?? null)
          .input('end', sql.NVarChar(20), input.endDate ?? null)
          .input('regStart', sql.NVarChar(20), input.registrationStart ?? null)
          .input('regEnd', sql.NVarChar(20), input.registrationEnd ?? null)
          .query(`
            INSERT INTO arena_seasons (name, status, start_date, end_date, registration_start, registration_end)
            VALUES (@name, @status, @start, @end, @regStart, @regEnd);
            SELECT SCOPE_IDENTITY() AS id
          `)
        return Number(result.recordset?.[0]?.id ?? -1)
      } catch (e) {
        console.error('[AzureSQL] saveArenaSeason error:', e)
      }
    }
    return -1
  }
  const db = getSqliteDb()
  if (!db) return -1
  try {
    const info = db.prepare(`
      INSERT INTO arena_seasons (name, status, start_date, end_date, registration_start, registration_end)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(input.name, status, input.startDate ?? null, input.endDate ?? null, input.registrationStart ?? null, input.registrationEnd ?? null)
    return Number(info.lastInsertRowid)
  } catch (e) {
    console.error('[SQLite] saveArenaSeason error:', e)
    return -1
  }
}

export async function getArenaSeasonById(id: number): Promise<ArenaSeasonRow | undefined> {
  return dbQueryFirst<ArenaSeasonRow>('SELECT * FROM arena_seasons WHERE id = @id LIMIT 1', { id })
}

export async function getActiveArenaSeason(): Promise<ArenaSeasonRow | undefined> {
  const existing = await dbQueryFirst<ArenaSeasonRow>(
    "SELECT * FROM arena_seasons WHERE status IN ('registration', 'live') ORDER BY id DESC LIMIT 1",
  )
  if (existing) {
    // 已有進行中賽季：確認該賽季已種入系統示範 agent。
    await ensureSystemArenaAgents(existing.id)
    return existing
  }
  // 沒有進行中賽季時自動建立一筆預設常駐賽季（live），確保賽場隨時可加入。
  return ensureActiveArenaSeason()
}

export async function ensureActiveArenaSeason(): Promise<ArenaSeasonRow | undefined> {
  const name = `${new Date().getFullYear()} 常駐賽季`
  const id = await saveArenaSeason({ name, status: 'live' })
  if (id <= 0) return undefined
  await ensureSystemArenaAgents(id)
  return getArenaSeasonById(id)
}

const SYSTEM_DEMO_AGENTS: Array<{
  name: string
  strategy_id: string
  tone: string
  personality: string
  strategy_params: Record<string, number>
}> = [
  {
    name: '存股老阿伯',
    strategy_id: 'buffett',
    tone: 'conservative',
    personality: 'zen',
    strategy_params: { maxPositionPct: 25, stopLossPct: 20, minCashBufferPct: 10, maxTradesPerSlot: 2 },
  },
  {
    name: '少年股神阿虎',
    strategy_id: 'growth',
    tone: 'aggressive',
    personality: 'decisive',
    strategy_params: { maxPositionPct: 40, stopLossPct: 10, minCashBufferPct: 0, maxTradesPerSlot: 5 },
  },
  {
    name: '股息包租嬤',
    strategy_id: 'dividend',
    tone: 'conservative',
    personality: 'risk_averse',
    strategy_params: { maxPositionPct: 20, stopLossPct: 15, minCashBufferPct: 15, maxTradesPerSlot: 2 },
  },
  {
    name: '佛系平衡嬤',
    strategy_id: 'balanced',
    tone: 'neutral',
    personality: 'contrarian',
    strategy_params: { maxPositionPct: 30, stopLossPct: 15, minCashBufferPct: 5, maxTradesPerSlot: 3 },
  },
]

// 內建系統示範 agent：一律 owner_user_id = 0、division = 'open'、is_system = 1。
// 不佔一般使用者名額，並隨每日 tick 一起參與（含 ETF 池），顯示於公開排行榜。
export async function ensureSystemArenaAgents(seasonId: number): Promise<number> {
  const existing = await dbQueryFirst<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM arena_agents WHERE season_id = @seasonId AND owner_user_id = 0',
    { seasonId },
  )
  const today = new Date().toISOString().slice(0, 10)
  if ((existing?.cnt ?? 0) > 0) {
    // 冪等補齊既有系統 agent 的性格與參數
    for (const demo of SYSTEM_DEMO_AGENTS) {
      await dbExecute(
        `UPDATE arena_agents
         SET personality = @personality, strategy_params = @params
         WHERE season_id = @seasonId AND owner_user_id = 0 AND name = @name AND (personality IS NULL OR strategy_params IS NULL)`,
        { seasonId, name: demo.name, personality: demo.personality, params: JSON.stringify(demo.strategy_params) },
      )
    }
    return existing?.cnt ?? 0
  }

  for (const demo of SYSTEM_DEMO_AGENTS) {
    await dbExecute(
      `INSERT INTO arena_agents
        (season_id, owner_user_id, name, division, strategy_id, tone,
         personality, strategy_params, initial_capital, cash, status, is_system, joined_at)
       VALUES (@seasonId, 0, @name, 'open', @strategyId, @tone,
         @personality, @params, 500000, 500000, 'active', 1, @joinedAt)`,
      {
        seasonId,
        name: demo.name,
        strategyId: demo.strategy_id,
        tone: demo.tone,
        personality: demo.personality,
        params: JSON.stringify(demo.strategy_params),
        joinedAt: today,
      },
    )
  }
  return SYSTEM_DEMO_AGENTS.length
}

export async function listArenaSeasons(): Promise<ArenaSeasonRow[]> {
  return dbQueryAll<ArenaSeasonRow>('SELECT * FROM arena_seasons ORDER BY id DESC')
}

export async function updateArenaSeasonStatus(id: number, status: ArenaSeasonRow['status']): Promise<void> {
  await dbExecute('UPDATE arena_seasons SET status = @status WHERE id = @id', { id, status })
}

export async function createArenaAgent(ownerUserId: number, input: ArenaAgentInput): Promise<number> {
  const capital = input.initialCapital ?? 500000
  const nowStr = new Date().toISOString().substring(0, 10)
  const personality = input.personality ?? null
  const strategyParams = input.strategyParams ? JSON.stringify(input.strategyParams) : null

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      try {
        const season = await getActiveArenaSeason()
        const seasonId = season?.id ?? -1
        const result = await pool.request()
          .input('seasonId', sql.Int, seasonId)
          .input('owner', sql.Int, ownerUserId)
          .input('name', sql.NVarChar(80), input.name)
          .input('division', sql.NVarChar(10), input.division)
          .input('strategy', sql.NVarChar(40), input.strategyId)
          .input('tone', sql.NVarChar(20), input.tone)
          .input('personality', sql.NVarChar(100), personality)
          .input('params', sql.NVarChar(sql.MAX), strategyParams)
          .input('capital', sql.Float, capital)
          .input('joined', sql.NVarChar(20), nowStr)
          .query(`
            INSERT INTO arena_agents (season_id, owner_user_id, name, division, strategy_id, tone, personality, strategy_params, initial_capital, cash, joined_at)
            VALUES (@seasonId, @owner, @name, @division, @strategy, @tone, @personality, @params, @capital, @capital, @joined);
            SELECT SCOPE_IDENTITY() AS id
          `)
        return Number(result.recordset?.[0]?.id ?? -1)
      } catch (e) {
        console.error('[AzureSQL] createArenaAgent error:', e)
      }
    }
    return -1
  }
  const db = getSqliteDb()
  if (!db) return -1
  try {
    const season = await getActiveArenaSeason()
    const seasonId = season?.id ?? -1
    const info = db.prepare(`
      INSERT INTO arena_agents (season_id, owner_user_id, name, division, strategy_id, tone, personality, strategy_params, initial_capital, cash, joined_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(seasonId, ownerUserId, input.name, input.division, input.strategyId, input.tone, personality, strategyParams, capital, capital, nowStr)
    return Number(info.lastInsertRowid)
  } catch (e) {
    console.error('[SQLite] createArenaAgent error:', e)
    return -1
  }
}

export function getActiveArenaAgentByOwner(ownerUserId: number): Promise<ArenaAgentRow | undefined> {
  return dbQueryFirst<ArenaAgentRow>(
    "SELECT * FROM arena_agents WHERE owner_user_id = @owner AND status = 'active' ORDER BY id DESC LIMIT 1",
    { owner: ownerUserId },
  )
}

export function countArenaAgentsByOwner(ownerUserId: number): Promise<number> {
  return dbQueryFirst<{ cnt: number }>(
    "SELECT COUNT(*) AS cnt FROM arena_agents WHERE owner_user_id = @owner AND status IN ('active', 'paused')",
    { owner: ownerUserId },
  ).then((r) => r?.cnt ?? 0)
}

export function getArenaAgentById(id: number): Promise<ArenaAgentRow | undefined> {
  return dbQueryFirst<ArenaAgentRow>('SELECT * FROM arena_agents WHERE id = @id LIMIT 1', { id })
}

export function listActiveArenaAgents(): Promise<ArenaAgentRow[]> {
  return dbQueryAll<ArenaAgentRow>("SELECT * FROM arena_agents WHERE status = 'active' ORDER BY id")
}

export function listArenaAgentsBySeason(seasonId: number): Promise<ArenaAgentRow[]> {
  return dbQueryAll<ArenaAgentRow>("SELECT * FROM arena_agents WHERE season_id = @seasonId AND status = 'active' ORDER BY id", { seasonId })
}

export async function updateArenaAgentConfig(
  id: number,
  patch: { name?: string; strategyId?: string; tone?: string; personality?: string | null; strategyParams?: Record<string, unknown> | null },
): Promise<boolean> {
  const agent = await getArenaAgentById(id)
  if (!agent) return false
  const name = patch.name ?? agent.name
  const strategyId = patch.strategyId ?? agent.strategy_id
  const tone = patch.tone ?? agent.tone
  const personality = patch.personality !== undefined ? patch.personality : agent.personality
  const strategyParams = patch.strategyParams !== undefined ? (patch.strategyParams ? JSON.stringify(patch.strategyParams) : null) : agent.strategy_params
  const changed = strategyId !== agent.strategy_id || tone !== agent.tone
  await dbExecute(
    `UPDATE arena_agents
     SET name = @name, strategy_id = @strategyId, tone = @tone, personality = @personality, strategy_params = @strategyParams, adjust_count = adjust_count + @delta
     WHERE id = @id`,
    { id, name, strategyId, tone, personality, strategyParams, delta: changed ? 1 : 0 },
  )
  return true
}

export async function setArenaAgentStatus(id: number, status: ArenaAgentRow['status'], resetNote?: string): Promise<boolean> {
  const agent = await getArenaAgentById(id)
  if (!agent) return false
  await dbExecute(
    'UPDATE arena_agents SET status = @status, reset_note = @resetNote WHERE id = @id',
    { id, status, resetNote: resetNote ?? agent.reset_note ?? null },
  )
  return true
}

export async function updateArenaAgentLastRound(id: number, roundDate: string): Promise<void> {
  await dbExecute('UPDATE arena_agents SET last_round_date = @roundDate WHERE id = @id', { id, roundDate })
}

export async function updateArenaAgentCash(id: number, cash: number): Promise<void> {
  await dbExecute('UPDATE arena_agents SET cash = @cash WHERE id = @id', { id, cash })
}

export function getArenaHoldings(agentId: number): Promise<ArenaHoldingRow[]> {
  return dbQueryAll<ArenaHoldingRow>('SELECT * FROM arena_holdings WHERE agent_id = @agentId ORDER BY symbol', { agentId })
}

export async function replaceArenaHoldings(
  agentId: number,
  holdings: Array<{ symbol: string; symbolName?: string | null; shares: number; avgCost: number; roundDate: string }>,
): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request().input('agentId', sql.Int, agentId).query('DELETE FROM arena_holdings WHERE agent_id = @agentId')
      for (const h of holdings) {
        if (h.shares <= 0) continue
        await pool.request()
          .input('agentId', sql.Int, agentId)
          .input('symbol', sql.NVarChar(20), h.symbol)
          .input('name', sql.NVarChar(100), h.symbolName ?? null)
          .input('shares', sql.Float, h.shares)
          .input('cost', sql.Float, h.avgCost)
          .input('round', sql.NVarChar(20), h.roundDate)
          .query(`
            INSERT INTO arena_holdings (agent_id, symbol, symbol_name, shares, avg_cost, updated_round_date)
            VALUES (@agentId, @symbol, @name, @shares, @cost, @round)
          `)
      }
    } catch (e) {
      console.error('[AzureSQL] replaceArenaHoldings error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    const del = db.prepare('DELETE FROM arena_holdings WHERE agent_id = ?')
    const ins = db.prepare(`
      INSERT INTO arena_holdings (agent_id, symbol, symbol_name, shares, avg_cost, updated_round_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    const tx = db.transaction((rows: typeof holdings) => {
      del.run(agentId)
      for (const h of rows) {
        if (h.shares <= 0) continue
        ins.run(agentId, h.symbol, h.symbolName ?? null, h.shares, h.avgCost, h.roundDate)
      }
    })
    tx(holdings)
  } catch (e) {
    console.error('[SQLite] replaceArenaHoldings error:', e)
  }
}

export async function insertArenaTrade(record: {
  agentId: number
  roundDate: string
  slot?: number | null
  action: string
  symbol?: string | null
  symbolName?: string | null
  shares?: number | null
  price?: number | null
  fee?: number | null
  tax?: number | null
  reason?: string | null
  model?: string | null
  fallbackUsed?: boolean
  error?: string | null
}): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('agentId', sql.Int, record.agentId)
        .input('round', sql.NVarChar(20), record.roundDate)
        .input('slot', sql.Int, record.slot ?? null)
        .input('action', sql.NVarChar(10), record.action)
        .input('symbol', sql.NVarChar(20), record.symbol ?? null)
        .input('name', sql.NVarChar(100), record.symbolName ?? null)
        .input('shares', sql.Float, record.shares ?? null)
        .input('price', sql.Float, record.price ?? null)
        .input('fee', sql.Float, record.fee ?? null)
        .input('tax', sql.Float, record.tax ?? null)
        .input('reason', sql.NVarChar(sql.MAX), record.reason ?? null)
        .input('model', sql.NVarChar(100), record.model ?? null)
        .input('fb', sql.Int, record.fallbackUsed ? 1 : 0)
        .input('error', sql.NVarChar(500), record.error ?? null)
        .query(`
          INSERT INTO arena_trades (agent_id, round_date, slot, action, symbol, symbol_name, shares, price, fee, tax, reason, model, fallback_used, error)
          VALUES (@agentId, @round, @slot, @action, @symbol, @name, @shares, @price, @fee, @tax, @reason, @model, @fb, @error)
        `)
    } catch (e) {
      console.error('[AzureSQL] insertArenaTrade error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare(`
      INSERT INTO arena_trades (agent_id, round_date, slot, action, symbol, symbol_name, shares, price, fee, tax, reason, model, fallback_used, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(record.agentId, record.roundDate, record.slot ?? null, record.action, record.symbol ?? null, record.symbolName ?? null,
      record.shares ?? null, record.price ?? null, record.fee ?? null, record.tax ?? null, record.reason ?? null,
      record.model ?? null, record.fallbackUsed ? 1 : 0, record.error ?? null)
  } catch (e) {
    console.error('[SQLite] insertArenaTrade error:', e)
  }
}

export function getArenaTrades(agentId: number, limit = 50): Promise<ArenaTradeRow[]> {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200))
  return dbQueryAll<ArenaTradeRow>(`SELECT * FROM arena_trades WHERE agent_id = @agentId ORDER BY round_date DESC, id DESC LIMIT ${safeLimit}`, { agentId })
}

export async function upsertArenaSnapshot(snapshot: {
  agentId: number
  seasonId: number
  roundDate: string
  cash: number
  equity: number
  returnPct: number
}): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('agentId', sql.Int, snapshot.agentId)
        .input('round', sql.NVarChar(20), snapshot.roundDate)
        .input('seasonId', sql.Int, snapshot.seasonId)
        .input('cash', sql.Float, snapshot.cash)
        .input('equity', sql.Float, snapshot.equity)
        .input('returnPct', sql.Float, snapshot.returnPct)
        .query(`
          UPDATE arena_equity_snapshots SET season_id = @seasonId, cash = @cash, equity = @equity, return_pct = @returnPct
          WHERE agent_id = @agentId AND round_date = @round;
          IF @@ROWCOUNT = 0
            INSERT INTO arena_equity_snapshots (agent_id, season_id, round_date, cash, equity, return_pct)
            VALUES (@agentId, @seasonId, @round, @cash, @equity, @returnPct)
        `)
    } catch (e) {
      console.error('[AzureSQL] upsertArenaSnapshot error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare(`
      INSERT INTO arena_equity_snapshots (agent_id, season_id, round_date, cash, equity, return_pct)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(agent_id, round_date) DO UPDATE SET
        season_id = excluded.season_id,
        cash = excluded.cash,
        equity = excluded.equity,
        return_pct = excluded.return_pct
    `).run(snapshot.agentId, snapshot.seasonId, snapshot.roundDate, snapshot.cash, snapshot.equity, snapshot.returnPct)
  } catch (e) {
    console.error('[SQLite] upsertArenaSnapshot error:', e)
  }
}

// Issue #38 選邊：維持 ORDER BY round_date ASC（時間序）。
// 取「最新快照」一律用最後一筆（見 @stock/ai-engine arena/returns.ts latestArenaSnapshot）：
// admin `/api/admin/arena/round` 的 equitySeries 依賴 ASC 時間序，改排序會連動影響，故不動 DB。
export function getArenaSnapshots(agentId: number): Promise<ArenaSnapshotRow[]> {
  return dbQueryAll<ArenaSnapshotRow>('SELECT * FROM arena_equity_snapshots WHERE agent_id = @agentId ORDER BY round_date', { agentId })
}

export interface ArenaLeaderboardRow {
  agent_id: number
  agent_name: string
  owner_name: string | null
  division: 'season' | 'open'
  strategy_id: string
  tone: string
  status: string
  is_system: number
  initial_capital: number | null
  equity: number | null
  cash: number | null
  return_pct: number | null
  round_date: string | null
  rounds: number
  joined_at: string | null
}

export function getArenaLeaderboard(seasonId: number, division: 'season' | 'open' | null): Promise<ArenaLeaderboardRow[]> {
  const divisionSql = division ? 'AND a.division = @division' : ''
  return dbQueryAll<ArenaLeaderboardRow>(
    `
      SELECT
        a.id AS agent_id,
        a.name AS agent_name,
        u.display_name AS owner_name,
        a.division,
        a.strategy_id,
        a.tone,
        a.status,
        a.is_system,
        a.initial_capital AS initial_capital,
        s.equity,
        s.cash,
        s.return_pct,
        s.round_date,
        (SELECT COUNT(*) FROM arena_equity_snapshots c WHERE c.agent_id = a.id) AS rounds,
        a.joined_at
      FROM arena_agents a
      LEFT JOIN users u ON u.id = a.owner_user_id
      LEFT JOIN arena_equity_snapshots s ON s.agent_id = a.id
        AND s.round_date = (SELECT MAX(s2.round_date) FROM arena_equity_snapshots s2 WHERE s2.agent_id = a.id)
      WHERE a.season_id = @seasonId ${divisionSql}
      ORDER BY a.division, s.return_pct DESC, s.equity DESC, a.id ASC
    `,
    division ? { seasonId, division } : { seasonId },
  )
}

export function resetArenaAgentLedger(agentId: number): Promise<void> {
  return (async () => {
    await dbExecute('DELETE FROM arena_holdings WHERE agent_id = @agentId', { agentId })
    await dbExecute('DELETE FROM arena_trades WHERE agent_id = @agentId', { agentId })
    await dbExecute('DELETE FROM arena_equity_snapshots WHERE agent_id = @agentId', { agentId })
  })()
}

// ── 盤中時點路徑 (arena_intraday_prices) ──────────────────────
export async function saveArenaIntradayPrices(
  rows: Array<{
    roundDate: string
    symbol: string
    slot: number
    timeLabel?: string | null
    price: number
    changePct?: number | null
  }>,
): Promise<void> {
  if (rows.length === 0) return
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      for (const r of rows) {
        await pool.request()
          .input('round', sql.NVarChar(20), r.roundDate)
          .input('symbol', sql.NVarChar(20), r.symbol)
          .input('slot', sql.Int, r.slot)
          .input('timeLabel', sql.NVarChar(20), r.timeLabel ?? null)
          .input('price', sql.Float, r.price)
          .input('change', sql.Float, r.changePct ?? null)
          .query(`
            UPDATE arena_intraday_prices
            SET time_label = @timeLabel, price = @price, change_pct = @change
            WHERE round_date = @round AND symbol = @symbol AND slot = @slot;
            IF @@ROWCOUNT = 0
              INSERT INTO arena_intraday_prices (round_date, symbol, slot, time_label, price, change_pct)
              VALUES (@round, @symbol, @slot, @timeLabel, @price, @change)
          `)
      }
    } catch (e) {
      console.error('[AzureSQL] saveArenaIntradayPrices error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    const ins = db.prepare(`
      INSERT INTO arena_intraday_prices (round_date, symbol, slot, time_label, price, change_pct)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(round_date, symbol, slot) DO UPDATE SET
        time_label = excluded.time_label,
        price = excluded.price,
        change_pct = excluded.change_pct
    `)
    const tx = db.transaction((items: typeof rows) => {
      for (const r of items) {
        ins.run(r.roundDate, r.symbol, r.slot, r.timeLabel ?? null, r.price, r.changePct ?? null)
      }
    })
    tx(rows)
  } catch (e) {
    console.error('[SQLite] saveArenaIntradayPrices error:', e)
  }
}

export function getArenaIntradayPrices(roundDate: string, symbol?: string): Promise<ArenaIntradayPriceRow[]> {
  if (symbol) {
    return dbQueryAll<ArenaIntradayPriceRow>(
      'SELECT * FROM arena_intraday_prices WHERE round_date = @roundDate AND symbol = @symbol ORDER BY slot ASC',
      { roundDate, symbol },
    )
  }
  return dbQueryAll<ArenaIntradayPriceRow>(
    'SELECT * FROM arena_intraday_prices WHERE round_date = @roundDate ORDER BY symbol ASC, slot ASC',
    { roundDate },
  )
}

// ── 盤前簡報 (arena_market_briefings) ─────────────────────────
export async function saveArenaMarketBriefing(
  roundDate: string,
  content: string,
  model?: string | null,
  fallbackUsed?: boolean | null,
): Promise<void> {
  const fb = fallbackUsed ? 1 : 0
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('round', sql.NVarChar(20), roundDate)
        .input('content', sql.NVarChar(sql.MAX), content)
        .input('model', sql.NVarChar(100), model ?? null)
        .input('fb', sql.Int, fb)
        .query(`
          UPDATE arena_market_briefings
          SET content = @content, model = @model, fallback_used = @fb
          WHERE round_date = @round;
          IF @@ROWCOUNT = 0
            INSERT INTO arena_market_briefings (round_date, content, model, fallback_used)
            VALUES (@round, @content, @model, @fb)
        `)
    } catch (e) {
      console.error('[AzureSQL] saveArenaMarketBriefing error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare(`
      INSERT INTO arena_market_briefings (round_date, content, model, fallback_used)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(round_date) DO UPDATE SET
        content = excluded.content,
        model = excluded.model,
        fallback_used = excluded.fallback_used
    `).run(roundDate, content, model ?? null, fb)
  } catch (e) {
    console.error('[SQLite] saveArenaMarketBriefing error:', e)
  }
}

export function getArenaMarketBriefing(roundDate: string): Promise<ArenaMarketBriefingRow | undefined> {
  return dbQueryFirst<ArenaMarketBriefingRow>(
    'SELECT * FROM arena_market_briefings WHERE round_date = @roundDate LIMIT 1',
    { roundDate },
  )
}

// ── 分段 tick 進度 (arena_round_progress) ──────────────────────
export async function getArenaRoundProgress(roundDate: string, phase: string): Promise<boolean> {
  const row = await dbQueryFirst<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM arena_round_progress WHERE round_date = @roundDate AND phase = @phase',
    { roundDate, phase },
  )
  return (row?.cnt ?? 0) > 0
}

export async function listArenaRoundProgress(roundDate: string): Promise<Array<{ phase: string; note: string | null; created_at: string | null }>> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return []
    try {
      const rs = await pool.request()
        .input('round', sql.NVarChar(20), roundDate)
        .query('SELECT phase, note, created_at FROM arena_round_progress WHERE round_date = @round')
      return (rs.recordset ?? []).map((r: any) => ({
        phase: r.phase,
        note: r.note,
        created_at: r.created_at,
      }))
    } catch (e) {
      console.error('[AzureSQL] listArenaRoundProgress error:', e)
      return []
    }
  }
  const db = getSqliteDb()
  if (!db) return []
  try {
    const rows = db.prepare(
      'SELECT phase, note, created_at FROM arena_round_progress WHERE round_date = ?',
    ).all(roundDate) as Array<{ phase: string; note: string | null; created_at: string | null }>
    return rows
  } catch (e) {
    console.error('[SQLite] listArenaRoundProgress error:', e)
    return []
  }
}

export async function markArenaRoundProgress(roundDate: string, phase: string, note?: string | null): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('round', sql.NVarChar(20), roundDate)
        .input('phase', sql.NVarChar(40), phase)
        .input('note', sql.NVarChar(500), note ?? null)
        .query(`
          IF NOT EXISTS (SELECT 1 FROM arena_round_progress WHERE round_date = @round AND phase = @phase)
            INSERT INTO arena_round_progress (round_date, phase, note) VALUES (@round, @phase, @note)
        `)
    } catch (e) {
      console.error('[AzureSQL] markArenaRoundProgress error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare(`
      INSERT INTO arena_round_progress (round_date, phase, note)
      VALUES (?, ?, ?)
      ON CONFLICT(round_date, phase) DO NOTHING
    `).run(roundDate, phase, note ?? null)
  } catch (e) {
    console.error('[SQLite] markArenaRoundProgress error:', e)
  }
}

export async function clearArenaRoundProgress(roundDate: string, phase: string): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('round', sql.NVarChar(20), roundDate)
        .input('phase', sql.NVarChar(40), phase)
        .query('DELETE FROM arena_round_progress WHERE round_date = @round AND phase = @phase')
    } catch (e) {
      console.error('[AzureSQL] clearArenaRoundProgress error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare('DELETE FROM arena_round_progress WHERE round_date = ? AND phase = ?').run(roundDate, phase)
  } catch (e) {
    console.error('[SQLite] clearArenaRoundProgress error:', e)
  }
}

// ── 每日股票池固化 (arena_round_universe) ───────────────────────
export async function replaceArenaRoundUniverse(
  roundDate: string,
  items: Array<{ symbol: string; name?: string | null }>,
): Promise<void> {
  if (items.length === 0) return
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      const tx = new sql.Transaction(pool)
      await tx.begin()
      try {
        await tx.request()
          .input('round', sql.NVarChar(20), roundDate)
          .query('DELETE FROM arena_round_universe WHERE round_date = @round')
        if (items.length > 0) {
          const rows = items
            .map((i) => `(@round, N'${i.symbol.replace(/'/g, "''")}', ${i.name ? `N'${i.name.replace(/'/g, "''")}'` : 'NULL'})`)
            .join(',\n')
          await tx.request()
            .input('round', sql.NVarChar(20), roundDate)
            .query(`INSERT INTO arena_round_universe (round_date, symbol, name) VALUES ${rows}`)
        }
        await tx.commit()
      } catch (e) {
        await tx.rollback()
        throw e
      }
    } catch (e) {
      console.error('[AzureSQL] replaceArenaRoundUniverse error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    const del = db.prepare('DELETE FROM arena_round_universe WHERE round_date = ?')
    const ins = db.prepare('INSERT INTO arena_round_universe (round_date, symbol, name) VALUES (?, ?, ?)')
    const tx = db.transaction((rowsItems: typeof items) => {
      del.run(roundDate)
      for (const i of rowsItems) ins.run(roundDate, i.symbol, i.name ?? null)
    })
    tx(items)
  } catch (e) {
    console.error('[SQLite] replaceArenaRoundUniverse error:', e)
  }
}

export async function getArenaRoundUniverse(roundDate: string): Promise<Array<{ symbol: string; name: string | null }>> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return []
    try {
      const rs = await pool.request()
        .input('round', sql.NVarChar(20), roundDate)
        .query('SELECT symbol, name FROM arena_round_universe WHERE round_date = @round ORDER BY symbol ASC')
      return (rs.recordset ?? []).map((r: any) => ({ symbol: r.symbol, name: r.name }))
    } catch (e) {
      console.error('[AzureSQL] getArenaRoundUniverse error:', e)
      return []
    }
  }
  const db = getSqliteDb()
  if (!db) return []
  try {
    const rows = db.prepare('SELECT symbol, name FROM arena_round_universe WHERE round_date = ? ORDER BY symbol ASC')
      .all(roundDate) as Array<{ symbol: string; name: string | null }>
    return rows
  } catch (e) {
    console.error('[SQLite] getArenaRoundUniverse error:', e)
    return []
  }
}

// ── 分段重跑清理（force）──────────────────────────────────────
export async function clearArenaPhaseArtifacts(roundDate: string, phase: string, slot?: number | null): Promise<void> {
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      if (phase === 'premarket') {
        await pool.request()
          .input('round', sql.NVarChar(20), roundDate)
          .query('DELETE FROM arena_decision_logs WHERE round_date = @round AND phase = \'premarket\'')
        await pool.request()
          .input('round', sql.NVarChar(20), roundDate)
          .query('DELETE FROM arena_market_briefings WHERE round_date = @round')
        return
      }
      if (phase === 'close') {
        await pool.request()
          .input('round', sql.NVarChar(20), roundDate)
          .query('DELETE FROM arena_equity_snapshots WHERE round_date = @round')
        await pool.request()
          .input('round', sql.NVarChar(20), roundDate)
          .query('DELETE FROM arena_decision_logs WHERE round_date = @round AND phase = \'postclose\'')
        await pool.request()
          .input('round', sql.NVarChar(20), roundDate)
          .query('DELETE FROM arena_discussions WHERE round_date = @round')
        return
      }
      if (phase === 'slot' && slot !== undefined && slot !== null) {
        await pool.request()
          .input('round', sql.NVarChar(20), roundDate)
          .input('slot', sql.Int, slot)
          .query('DELETE FROM arena_trades WHERE round_date = @round AND slot = @slot')
        await pool.request()
          .input('round', sql.NVarChar(20), roundDate)
          .input('slot', sql.Int, slot)
          .query('DELETE FROM arena_decision_logs WHERE round_date = @round AND phase = \'trade\' AND slot = @slot')
        await pool.request()
          .input('round', sql.NVarChar(20), roundDate)
          .input('slot', sql.Int, slot)
          .query('DELETE FROM arena_intraday_prices WHERE round_date = @round AND slot = @slot')
        return
      }
    } catch (e) {
      console.error('[AzureSQL] clearArenaPhaseArtifacts error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    if (phase === 'premarket') {
      db.prepare('DELETE FROM arena_decision_logs WHERE round_date = ? AND phase = ?').run(roundDate, 'premarket')
      db.prepare('DELETE FROM arena_market_briefings WHERE round_date = ?').run(roundDate)
      return
    }
    if (phase === 'close') {
      db.prepare('DELETE FROM arena_equity_snapshots WHERE round_date = ?').run(roundDate)
      db.prepare('DELETE FROM arena_decision_logs WHERE round_date = ? AND phase = ?').run(roundDate, 'postclose')
      db.prepare('DELETE FROM arena_discussions WHERE round_date = ?').run(roundDate)
      return
    }
    if (phase === 'slot' && slot !== undefined && slot !== null) {
      db.prepare('DELETE FROM arena_trades WHERE round_date = ? AND slot = ?').run(roundDate, slot)
      db.prepare('DELETE FROM arena_decision_logs WHERE round_date = ? AND phase = ? AND slot = ?').run(roundDate, 'trade', slot)
      db.prepare('DELETE FROM arena_intraday_prices WHERE round_date = ? AND slot = ?').run(roundDate, slot)
      return
    }
  } catch (e) {
    console.error('[SQLite] clearArenaPhaseArtifacts error:', e)
  }
}

export function getArenaTradesByRound(agentId: number, roundDate: string): Promise<ArenaTradeRow[]> {
  return dbQueryAll<ArenaTradeRow>(
    'SELECT * FROM arena_trades WHERE agent_id = @agentId AND round_date = @roundDate ORDER BY slot ASC, id ASC',
    { agentId, roundDate },
  )
}

export function getArenaTradesAllByRound(roundDate: string): Promise<ArenaTradeRow[]> {
  return dbQueryAll<ArenaTradeRow>(
    'SELECT * FROM arena_trades WHERE round_date = @roundDate ORDER BY agent_id ASC, slot ASC, id ASC',
    { roundDate },
  )
}

// ── 決策時間軸記錄 (arena_decision_logs) ──────────────────────
export async function insertArenaDecisionLog(record: {
  agentId: number
  seasonId?: number | null
  roundDate: string
  phase: string
  slot?: number | null
  content: string
  model?: string | null
  fallbackUsed?: boolean | null
}): Promise<void> {
  const fb = record.fallbackUsed ? 1 : 0
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('agentId', sql.Int, record.agentId)
        .input('seasonId', sql.Int, record.seasonId ?? null)
        .input('round', sql.NVarChar(20), record.roundDate)
        .input('phase', sql.NVarChar(20), record.phase)
        .input('slot', sql.Int, record.slot ?? null)
        .input('content', sql.NVarChar(sql.MAX), record.content)
        .input('model', sql.NVarChar(100), record.model ?? null)
        .input('fb', sql.Int, fb)
        .query(`
          INSERT INTO arena_decision_logs (agent_id, season_id, round_date, phase, slot, content, model, fallback_used)
          VALUES (@agentId, @seasonId, @round, @phase, @slot, @content, @model, @fb)
        `)
    } catch (e) {
      console.error('[AzureSQL] insertArenaDecisionLog error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare(`
      INSERT INTO arena_decision_logs (agent_id, season_id, round_date, phase, slot, content, model, fallback_used)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(record.agentId, record.seasonId ?? null, record.roundDate, record.phase, record.slot ?? null, record.content, record.model ?? null, fb)
  } catch (e) {
    console.error('[SQLite] insertArenaDecisionLog error:', e)
  }
}

export function getArenaDecisionLogs(agentId: number, roundDate?: string): Promise<ArenaDecisionLogRow[]> {
  if (roundDate) {
    return dbQueryAll<ArenaDecisionLogRow>(
      'SELECT * FROM arena_decision_logs WHERE agent_id = @agentId AND round_date = @roundDate ORDER BY id ASC',
      { agentId, roundDate },
    )
  }
  return dbQueryAll<ArenaDecisionLogRow>(
    'SELECT * FROM arena_decision_logs WHERE agent_id = @agentId ORDER BY round_date DESC, id ASC LIMIT 100',
    { agentId },
  )
}

export function getArenaRoundDecisionLogs(roundDate: string): Promise<ArenaDecisionLogRow[]> {
  return dbQueryAll<ArenaDecisionLogRow>(
    'SELECT * FROM arena_decision_logs WHERE round_date = @roundDate ORDER BY agent_id ASC, id ASC',
    { roundDate },
  )
}

// ── 圓桌討論 (arena_discussions) ──────────────────────────────
export async function saveArenaDiscussion(
  roundDate: string,
  content: string,
  model?: string | null,
  fallbackUsed?: boolean | null,
): Promise<void> {
  const fb = fallbackUsed ? 1 : 0
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('round', sql.NVarChar(20), roundDate)
        .input('content', sql.NVarChar(sql.MAX), content)
        .input('model', sql.NVarChar(100), model ?? null)
        .input('fb', sql.Int, fb)
        .query(`
          UPDATE arena_discussions
          SET content = @content, model = @model, fallback_used = @fb
          WHERE round_date = @round;
          IF @@ROWCOUNT = 0
            INSERT INTO arena_discussions (round_date, content, model, fallback_used)
            VALUES (@round, @content, @model, @fb)
        `)
    } catch (e) {
      console.error('[AzureSQL] saveArenaDiscussion error:', e)
    }
    return
  }
  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare(`
      INSERT INTO arena_discussions (round_date, content, model, fallback_used)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(round_date) DO UPDATE SET
        content = excluded.content,
        model = excluded.model,
        fallback_used = excluded.fallback_used
    `).run(roundDate, content, model ?? null, fb)
  } catch (e) {
    console.error('[SQLite] saveArenaDiscussion error:', e)
  }
}

export function getArenaDiscussion(roundDate: string): Promise<ArenaDiscussionRow | undefined> {
  return dbQueryFirst<ArenaDiscussionRow>(
    'SELECT * FROM arena_discussions WHERE round_date = @roundDate LIMIT 1',
    { roundDate },
  )
}

/**
 * 歷史輪次日期清單（keyset 分頁，供 agent-arena 時間軸回看用）。
 * 以 arena_equity_snapshots 的 distinct round_date 為權威輪次列表（每輪跑完必寫 snapshots）。
 * @param limit 每頁筆數（呼叫端已夾取 1~30）
 * @param cursor 僅回傳早於此日期（YYYY-MM-DD）的輪次；省略則從最新開始
 */
export function listArenaRoundDates(limit: number, cursor?: string): Promise<Array<{ round_date: string }>> {
  const safeLimit = Math.min(Math.max(Math.floor(limit) || 10, 1), 30)
  if (cursor) {
    return dbQueryAll<{ round_date: string }>(
      'SELECT DISTINCT round_date FROM arena_equity_snapshots WHERE round_date < @cursor ORDER BY round_date DESC LIMIT @limit',
      { cursor, limit: safeLimit },
    )
  }
  return dbQueryAll<{ round_date: string }>(
    'SELECT DISTINCT round_date FROM arena_equity_snapshots ORDER BY round_date DESC LIMIT @limit',
    { limit: safeLimit },
  )
}

// ─── 社群小編 (social_posts) ─────────────────────────────────────
export type SocialPostPlatform = 'instagram' | 'threads' | 'facebook'
export type SocialPostStatus = 'pending' | 'container_created' | 'published' | 'failed' | 'dry_run' | 'deferred'

export interface SocialPostRow {
  id: number
  platform: SocialPostPlatform
  edition_key: string
  content: string
  image_url: string | null
  status: SocialPostStatus
  container_id: string | null
  external_id: string | null
  error: string | null
  published_at: string | null
  /** IG：發布後自動貼上的第一則留言狀態（posted | failed；其他平台為 null）。 */
  comment_status: string | null
  comment_external_id: string | null
  comment_error: string | null
  /**
   * Issue #31 首回覆問 Meta AI（social_posts 加欄定案，不另建表）：
   * - 去重鍵：同 (platform, edition_key) 列 first_reply_status='posted' 即不重發。
   * - first_reply_category：本次輪換類別（value｜news｜risk｜mood）。
   * - first_reply_text：實際發出的首回覆全文（含 @meta.ai 或去 tag 版）。
   * - first_reply_checked_at＋first_reply_verdict：驗證協議執行記錄
   *  （pending｜keep_tag 常駐｜downgraded 降級去 tag）。
   * 舊庫未跑 024 migration 時這些欄位為 undefined，讀取端一律以 ?? null 承接。
   */
  first_reply_status?: string | null
  first_reply_external_id?: string | null
  first_reply_error?: string | null
  first_reply_category?: string | null
  first_reply_text?: string | null
  first_reply_checked_at?: string | null
  first_reply_verdict?: string | null
  /**
   * Issue #62 冷卻延後重打（social_posts 加欄定案，不另建表）：
   * - next_retry_at：首次 deferred 記「下一個 00 UTC」到期（ISO UTC）；終態清 NULL。
   * - retry_count：deferred 記次（含首次＋重打）。
   * - first_error：保留首次 2207051 根因（error 記末次）。
   * 舊庫未跑 030 migration 時這些欄位為 undefined，讀取端一律以 ?? 承接。
   */
  next_retry_at?: string | null
  retry_count?: number | null
  first_error?: string | null
  created_at: string
}

export interface SocialPostInput {
  platform: SocialPostPlatform
  editionKey: string
  content: string
  imageUrl?: string | null
}

/** 這期 edition 是否已對該平台發布過任何紀錄（含失敗），用於去重。 */
/**
 * 該平台該 edition 是否「已發布成功」。只認 status='published'；
 * failed / container_created 等未完成狀態允許重試。
 */
export async function hasSocialPosted(platform: string, editionKey: string): Promise<boolean> {
  const row = await dbQueryFirst<{ n: number }>(
    `SELECT COUNT(*) AS n FROM social_posts WHERE platform = @platform AND edition_key = @editionKey AND status = 'published' LIMIT 1`,
    { platform, editionKey },
  )
  return (row?.n ?? 0) > 0
}

/** 計算該平台已「成功發布」的總數（只算 published），用於 IG 圖卡風格的每 N 則輪換。 */
export async function countSocialPublishedPosts(platform: string): Promise<number> {
  const row = await dbQueryFirst<{ n: number }>(
    `SELECT COUNT(*) AS n FROM social_posts WHERE platform = @platform AND status = 'published'`,
    { platform },
  )
  return row?.n ?? 0
}

/**
 * Issue #79：計算自 `since`（含）起全平台已「成功發布」的筆數。
 * `since` 取 UTC 日曆日邊界的 wall-clock 字串（`YYYY-MM-DD HH:MM:SS`，
 * 呼叫端以 `getSocialDayStartUtcWall` 產生）：published_at 寫入即此慣例
 *（social-publish.ts 全平台皆 `toISOString().slice(0,19).replace('T',' ')`），
 * created_at 亦同形（SQLite `datetime('now','localtime')`／MSSQL `GETDATE()`）。
 * 同形 wall-clock 字串比較即時間比較，SQLite TEXT＋MSSQL DATETIME2
 *（字串參數隱式轉換）雙後端皆可用；勿傳 T/Z 形 ISO（`' ' < 'T'` 會使同日列
 * 整批失準，MSSQL DATETIME2 亦拒收 `Z` 後綴）。
 * 只認 status='published'；failed／deferred 不計入、不阻擋當日 gate。
 * published_at 為 NULL 的異常列退回以 created_at 判斷（COALESCE 兜底）。
 */
export async function countSocialPublishedSince(since: string, platform?: string): Promise<number> {
  const row = await dbQueryFirst<{ n: number }>(
    `SELECT COUNT(*) AS n FROM social_posts WHERE status = 'published' AND (@platform IS NULL OR platform = @platform) AND COALESCE(published_at, created_at) >= @since`,
    { since, platform: platform ?? null },
  )
  return row?.n ?? 0
}

/** Issue #79 / #19：自 `since`（含）起是否已有任一 published（若傳入 platform 則只查該平台）。 */
export async function hasAnySocialPublishedSince(since: string, platform?: string): Promise<boolean> {
  return (await countSocialPublishedSince(since, platform)) > 0
}

/** 讀取該平台該 edition 的發文紀錄（含 #31 首回覆欄位）；無紀錄回傳 undefined。 */
export async function getSocialPost(platform: string, editionKey: string): Promise<SocialPostRow | undefined> {
  return dbQueryFirst<SocialPostRow>(
    'SELECT * FROM social_posts WHERE platform = @platform AND edition_key = @editionKey LIMIT 1',
    { platform, editionKey },
  )
}

/** 建立一筆發文紀錄。若同 (platform, edition_key) 已存在則回傳既有紀錄，不重複插入。 */
export async function createSocialPost(input: SocialPostInput): Promise<SocialPostRow> {
  const existing = await dbQueryFirst<SocialPostRow>(
    'SELECT * FROM social_posts WHERE platform = @platform AND edition_key = @editionKey LIMIT 1',
    { platform: input.platform, editionKey: input.editionKey },
  )
  if (existing) return existing

  try {
    await dbExecute(
      `INSERT INTO social_posts (platform, edition_key, content, image_url)
       VALUES (@platform, @editionKey, @content, @imageUrl)`,
      {
        platform: input.platform,
        editionKey: input.editionKey.slice(0, 100),
        content: input.content.slice(0, 4000),
        imageUrl: input.imageUrl ? input.imageUrl.slice(0, 500) : null,
      },
    )
  } catch (e) {
    if (String(e).includes('UNIQUE')) {
      const raced = await dbQueryFirst<SocialPostRow>(
        'SELECT * FROM social_posts WHERE platform = @platform AND edition_key = @editionKey LIMIT 1',
        { platform: input.platform, editionKey: input.editionKey },
      )
      if (raced) return raced
    }
    throw e
  }

  const row = await dbQueryFirst<SocialPostRow>(
    'SELECT * FROM social_posts WHERE platform = @platform AND edition_key = @editionKey LIMIT 1',
    { platform: input.platform, editionKey: input.editionKey },
  )
  if (!row) throw new Error('createSocialPost: inserted row not found')
  return row
}

/** 更新發文紀錄狀態與欄位（失敗原因 / container / external id / IG 留言狀態 / #31 首回覆 …）。 */
export async function updateSocialPost(
  id: number,
  patch: Partial<
    Pick<
      SocialPostRow,
      'status' | 'container_id' | 'external_id' | 'error' | 'published_at' | 'image_url' | 'comment_status' | 'comment_external_id' | 'comment_error' | 'first_reply_status' | 'first_reply_external_id' | 'first_reply_error' | 'first_reply_category' | 'first_reply_text' | 'first_reply_checked_at' | 'first_reply_verdict' | 'next_retry_at' | 'retry_count' | 'first_error'
    >
  >,
): Promise<void> {
  const sets: string[] = []
  const params: Record<string, any> = { id }
  if (patch.status !== undefined) {
    sets.push('status = @status')
    params.status = patch.status
  }
  if (patch.container_id !== undefined) {
    sets.push('container_id = @container_id')
    params.container_id = patch.container_id
  }
  if (patch.external_id !== undefined) {
    sets.push('external_id = @external_id')
    params.external_id = patch.external_id
  }
  if (patch.error !== undefined) {
    sets.push('error = @error')
    params.error = patch.error
  }
  if (patch.published_at !== undefined) {
    sets.push('published_at = @published_at')
    params.published_at = patch.published_at
  }
  if (patch.image_url !== undefined) {
    sets.push('image_url = @image_url')
    params.image_url = patch.image_url
  }
  if (patch.comment_status !== undefined) {
    sets.push('comment_status = @comment_status')
    params.comment_status = patch.comment_status
  }
  if (patch.comment_external_id !== undefined) {
    sets.push('comment_external_id = @comment_external_id')
    params.comment_external_id = patch.comment_external_id
  }
  if (patch.comment_error !== undefined) {
    sets.push('comment_error = @comment_error')
    params.comment_error = patch.comment_error
  }
  if (patch.first_reply_status !== undefined) {
    sets.push('first_reply_status = @first_reply_status')
    params.first_reply_status = patch.first_reply_status
  }
  if (patch.first_reply_external_id !== undefined) {
    sets.push('first_reply_external_id = @first_reply_external_id')
    params.first_reply_external_id = patch.first_reply_external_id
  }
  if (patch.first_reply_error !== undefined) {
    sets.push('first_reply_error = @first_reply_error')
    params.first_reply_error = patch.first_reply_error
  }
  if (patch.first_reply_category !== undefined) {
    sets.push('first_reply_category = @first_reply_category')
    params.first_reply_category = patch.first_reply_category
  }
  if (patch.first_reply_text !== undefined) {
    sets.push('first_reply_text = @first_reply_text')
    params.first_reply_text = patch.first_reply_text
  }
  if (patch.first_reply_checked_at !== undefined) {
    sets.push('first_reply_checked_at = @first_reply_checked_at')
    params.first_reply_checked_at = patch.first_reply_checked_at
  }
  if (patch.first_reply_verdict !== undefined) {
    sets.push('first_reply_verdict = @first_reply_verdict')
    params.first_reply_verdict = patch.first_reply_verdict
  }
  if (patch.next_retry_at !== undefined) {
    sets.push('next_retry_at = @next_retry_at')
    params.next_retry_at = patch.next_retry_at
  }
  if (patch.retry_count !== undefined) {
    sets.push('retry_count = @retry_count')
    params.retry_count = patch.retry_count
  }
  if (patch.first_error !== undefined) {
    sets.push('first_error = @first_error')
    params.first_error = patch.first_error
  }
  if (sets.length === 0) return
  await dbExecute(`UPDATE social_posts SET ${sets.join(', ')} WHERE id = @id`, params)
}

/** 查詢最近 N 筆發文紀錄（跨平台或單平台）。 */
export function listSocialPosts(platform?: string, limit = 20): Promise<SocialPostRow[]> {
  if (platform) {
    return dbQueryAll<SocialPostRow>(
      'SELECT * FROM social_posts WHERE platform = @platform ORDER BY id DESC LIMIT ' + Math.max(1, limit),
      { platform },
    )
  }
  return dbQueryAll<SocialPostRow>(
    'SELECT * FROM social_posts ORDER BY id DESC LIMIT ' + Math.max(1, limit),
  )
}

/** 清除該平台該 edition 的發文紀錄（force 重發用）。 */
export async function deleteSocialPostByEdition(platform: string, editionKey: string): Promise<void> {
  await dbExecute(
    'DELETE FROM social_posts WHERE platform = @platform AND edition_key = @editionKey',
    { platform, editionKey },
  )
}

/**
 * Issue #62：列出已到期待重打的 deferred 列（status='deferred' 且
 * next_retry_at 到期；終態 next_retry_at=NULL 不撿，只剩人工 force）。
 * next_retry_at 一律 ISO UTC 字串，字串比較即時間比較（雙後端通用）。
 */
export async function listDueDeferredSocialPosts(nowIso: string): Promise<SocialPostRow[]> {
  try {
    return await dbQueryAll<SocialPostRow>(
      `SELECT * FROM social_posts WHERE status = 'deferred' AND next_retry_at IS NOT NULL AND next_retry_at <= @now ORDER BY next_retry_at ASC`,
      { now: nowIso },
    )
  } catch {
    // 舊庫未跑 030 migration（無 next_retry_at 欄）時回空陣列，不炸整條 job。
    return []
  }
}

// ─── 後台手動發布用的圖卡快照 (social_card_images) ────────────────
// 乾跑選定、要真的發布的那張圖會以 bytes 快照存下，並由公開 /api/social/card-image
// 提供給 IG/Threads 下載，確保發布的圖與預覽完全一致（og 動態重繪梗圖文案每次不同）。

/** 儲存（覆寫）指定 edition+style 的圖卡 bytes。 */
export async function saveSocialCardImage(editionKey: string, style: string, data: Buffer): Promise<void> {
  await dbExecute(
    'DELETE FROM social_card_images WHERE edition_key = @editionKey AND style = @style',
    { editionKey, style },
  )
  await dbExecute(
    'INSERT INTO social_card_images (edition_key, style, image_data) VALUES (@editionKey, @style, @imageData)',
    { editionKey, style, imageData: data },
  )
}

/** 讀取指定 edition+style 的圖卡 bytes（無則回傳 null）。 */
export async function getSocialCardImage(editionKey: string, style: string): Promise<Buffer | null> {
  const row = await dbQueryFirst<{ image_data: Buffer | null }>(
    'SELECT image_data FROM social_card_images WHERE edition_key = @editionKey AND style = @style',
    { editionKey, style },
  )
  return row?.image_data ?? null
}

// ─── 後台 Agent 設定 (agent_settings) ──────────────────────────────

export interface AgentSettingRow {
  key: string
  value: string | null
  category: string | null
  label: string | null
  updated_at: string | null
}

/** 讀取單一 Agent 設定值；無設定時回傳 null。 */
export async function getAgentSetting(key: string): Promise<string | null> {
  const row = await dbQueryFirst<{ value: string | null }>(
    'SELECT value FROM agent_settings WHERE setting_key = @key',
    { key },
  )
  return row?.value ?? null
}

/** 列出全部 Agent 設定（依 class 排序）。 */
export function listAgentSettings(category?: string): Promise<AgentSettingRow[]> {
  if (category) {
    return dbQueryAll<AgentSettingRow>(
      'SELECT setting_key AS [key], value, category, label, updated_at FROM agent_settings WHERE category = @category ORDER BY setting_key',
      { category },
    )
  }
  return dbQueryAll<AgentSettingRow>(
    'SELECT setting_key AS [key], value, category, label, updated_at FROM agent_settings ORDER BY category, setting_key',
  )
}

/** 寫入或更新 Agent 設定；回傳是否為新增。 */
export async function setAgentSetting(input: {
  key: string
  value: string
  category?: string
  label?: string
}): Promise<boolean> {
  const nowIso = () => new Date().toISOString().slice(0, 19).replace('T', ' ')
  const existing = await dbQueryFirst<{ key: string }>(
    'SELECT setting_key AS [key] FROM agent_settings WHERE setting_key = @key',
    { key: input.key },
  )
  if (existing) {
    await dbExecute(
      'UPDATE agent_settings SET value = @value, updated_at = @updatedAt WHERE setting_key = @key',
      { key: input.key, value: input.value, updatedAt: nowIso() },
    )
    return false
  }
  await dbExecute(
    `INSERT INTO agent_settings (setting_key, value, category, label, updated_at)
     VALUES (@key, @value, @category, @label, @updatedAt)`,
    {
      key: input.key,
      value: input.value,
      category: input.category ?? null,
      label: input.label ?? null,
      updatedAt: nowIso(),
    },
  )
  return true
}

// ─── 後台使用者用量報表 ──────────────────────────────────────────

export interface UserUsageReportRow {
  userId: number
  displayName: string | null
  email: string | null
  createdAt: string | null
  apiUsageCount: number
  recognitionCount: number
  arenaAgentCount: number
}

/** 彙總每位使用者的 API / 辨識 / 競技場用量報表。 */
export async function getUserUsageReport(): Promise<UserUsageReportRow[]> {
  const rows = await dbQueryAll<any>(
    `SELECT
       u.id AS userId,
       u.display_name AS displayName,
       u.email AS email,
       u.created_at AS createdAt,
       (SELECT COALESCE(SUM(a.count), 0) FROM api_usage a WHERE a.user_id = u.id) AS apiUsageCount,
       (SELECT COALESCE(SUM(r.count), 0) FROM recognition_usage r WHERE r.user_id = u.id) AS recognitionCount,
       (SELECT COUNT(*) FROM arena_agents aa WHERE aa.owner_user_id = u.id) AS arenaAgentCount
     FROM users u
     ORDER BY u.id DESC`,
  )
  return (rows ?? []).map((r) => ({
    userId: Number(r.userId),
    displayName: r.displayName ?? null,
    email: r.email ?? null,
    createdAt: r.createdAt ?? null,
    apiUsageCount: Number(r.apiUsageCount ?? 0),
    recognitionCount: Number(r.recognitionCount ?? 0),
    arenaAgentCount: Number(r.arenaAgentCount ?? 0),
  }))
}

// ─── 市場焦點電子報訂閱 (market_focus_subscribers) ────────────────

export type MarketFocusSubscriberStatus = 'active' | 'pending' | 'unsubscribed'

export interface MarketFocusSubscriberRow {
  id: number
  email: string
  status: MarketFocusSubscriberStatus
  token: string
  created_at: string
  updated_at: string
  unsubscribed_at: string | null
}

function nowIso(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

function newSubscriberToken(): string {
  return randomBytes(24).toString('base64url')
}

/**
 * 訂閱（double opt-in 第一段）：建立 pending 紀錄並換發新 token。
 * 確認信寄出後，使用者點擊 /api/market-focus/confirm 才會轉為 active。
 * 已存在的 email（含 active）一律回 pending 並換新 token，需重新確認。
 */
export async function subscribeMarketFocus(email: string): Promise<MarketFocusSubscriberRow> {
  const normalized = email.trim().toLowerCase().slice(0, 255)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new Error('invalid email')
  }
  const existing = await dbQueryFirst<MarketFocusSubscriberRow>(
    'SELECT * FROM market_focus_subscribers WHERE email = @email LIMIT 1',
    { email: normalized },
  )
  if (existing) {
    await dbExecute(
      `UPDATE market_focus_subscribers
         SET status = 'pending', token = @token, unsubscribed_at = NULL, updated_at = @updatedAt
       WHERE email = @email`,
      { email: normalized, token: newSubscriberToken(), updatedAt: nowIso() },
    )
  } else {
    try {
      await dbExecute(
        `INSERT INTO market_focus_subscribers (email, status, token, created_at, updated_at)
         VALUES (@email, 'pending', @token, @createdAt, @updatedAt)`,
        { email: normalized, token: newSubscriberToken(), createdAt: nowIso(), updatedAt: nowIso() },
      )
    } catch (e) {
      // UNIQUE race：並發訂閱同一 email 時回填既有紀錄與否即可
      if (String(e).includes('UNIQUE')) {
        const raced = await dbQueryFirst<MarketFocusSubscriberRow>(
          'SELECT * FROM market_focus_subscribers WHERE email = @email LIMIT 1',
          { email: normalized },
        )
        if (raced) return raced
      }
      throw e
    }
  }
  const row = await dbQueryFirst<MarketFocusSubscriberRow>(
    'SELECT * FROM market_focus_subscribers WHERE email = @email LIMIT 1',
    { email: normalized },
  )
  if (!row) throw new Error('subscribeMarketFocus: row not found')
  return row
}

/** 訂閱確認（double opt-in 第二段）：以 email + token 驗證，僅 pending 可轉 active；已 active 時冪等回傳 true。 */
export async function confirmMarketFocusSubscription(email: string, token: string): Promise<boolean> {
  const row = await dbQueryFirst<MarketFocusSubscriberRow>(
    'SELECT * FROM market_focus_subscribers WHERE email = @email LIMIT 1',
    { email: email.trim().toLowerCase() },
  )
  if (!row || row.token !== token) return false
  if (row.status === 'active') return true
  if (row.status !== 'pending') return false
  await dbExecute(
    `UPDATE market_focus_subscribers
       SET status = 'active', unsubscribed_at = NULL, updated_at = @updatedAt
     WHERE id = @id`,
    { id: row.id, updatedAt: nowIso() },
  )
  return true
}

/** 公開退訂：以 email + token 驗證；token 不符或已退訂時回傳 false。 */
export async function unsubscribeMarketFocusByToken(email: string, token: string): Promise<boolean> {
  const row = await dbQueryFirst<MarketFocusSubscriberRow>(
    'SELECT * FROM market_focus_subscribers WHERE email = @email LIMIT 1',
    { email: email.trim().toLowerCase() },
  )
  if (!row || row.status !== 'active' || row.token !== token) return false
  await dbExecute(
    `UPDATE market_focus_subscribers
       SET status = 'unsubscribed', unsubscribed_at = @unsubscribedAt, updated_at = @updatedAt
     WHERE id = @id`,
    { id: row.id, unsubscribedAt: nowIso(), updatedAt: nowIso() },
  )
  return true
}

/** 後台管理用的單筆狀態變更（取消訂閱 / 恢復訂閱）。 */
export async function setMarketFocusSubscriberStatus(id: number, status: MarketFocusSubscriberStatus): Promise<void> {
  await dbExecute(
    `UPDATE market_focus_subscribers
       SET status = @status,
           unsubscribed_at = CASE WHEN @status = 'active' THEN NULL ELSE unsubscribed_at END,
           updated_at = @updatedAt
     WHERE id = @id`,
    { id, status, updatedAt: nowIso() },
  )
  if (status === 'unsubscribed') {
    await dbExecute(
      `UPDATE market_focus_subscribers SET unsubscribed_at = @unsubscribedAt WHERE id = @id AND status = 'unsubscribed'`,
      { id, unsubscribedAt: nowIso() },
    )
  }
}

/** 後台管理用的刪除名單。 */
export async function deleteMarketFocusSubscriber(id: number): Promise<void> {
  await dbExecute('DELETE FROM market_focus_subscribers WHERE id = @id', { id })
}

/** 列出全部訂閱（新→舊）。 */
export function listMarketFocusSubscribers(limit = 500): Promise<MarketFocusSubscriberRow[]> {
  return dbQueryAll<MarketFocusSubscriberRow>(
    'SELECT * FROM market_focus_subscribers ORDER BY id DESC LIMIT ' + Math.max(1, limit),
  )
}

/** 列出所有 active 訂閱者（供電子報寄送）。 */
export function listActiveMarketFocusSubscribers(): Promise<MarketFocusSubscriberRow[]> {
  return dbQueryAll<MarketFocusSubscriberRow>(
    "SELECT * FROM market_focus_subscribers WHERE status = 'active' ORDER BY id",
  )
}

/** 訂閱統計：總數 / 有效 / 待確認 / 已退訂。 */
export async function countMarketFocusSubscribers(): Promise<{ total: number; active: number; pending: number; unsubscribed: number }> {
  const row = await dbQueryFirst<{ total: number; active: number; pending: number; unsubscribed: number }>(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status = 'unsubscribed' THEN 1 ELSE 0 END) AS unsubscribed
    FROM market_focus_subscribers
  `)
  return {
    total: Number(row?.total ?? 0),
    active: Number(row?.active ?? 0),
    pending: Number(row?.pending ?? 0),
    unsubscribed: Number(row?.unsubscribed ?? 0),
  }
}

// ─── Email 提醒訂閱 (alert_subscriptions / alert_events, Issue #230) ────

export type AlertType = 'deviation' | 'ex_dividend' | 'gift' | 'market_level'
export type AlertSubscriptionStatus = 'active' | 'paused' | 'unsubscribed'

export interface AlertSubscriptionRow {
  id: number
  user_id: number
  email: string
  alert_type: AlertType
  threshold_pct: number | null
  status: AlertSubscriptionStatus
  unsubscribe_token: string
  created_at: string
  updated_at: string
}

export interface AlertEventRow {
  id: number
  user_id: number
  alert_type: AlertType
  symbol: string | null
  event_key: string
  email_subject: string | null
  sent_at: string
}

const ALERT_TYPES: AlertType[] = ['deviation', 'ex_dividend', 'gift', 'market_level']

export function isAlertType(v: unknown): v is AlertType {
  return typeof v === 'string' && (ALERT_TYPES as string[]).includes(v)
}

/** 讀取某使用者的全部提醒訂閱（含未啟用者，供設定頁顯示）。 */
export async function getAlertSubscriptionsByUser(userId: number): Promise<AlertSubscriptionRow[]> {
  return dbQueryAll<AlertSubscriptionRow>(
    'SELECT * FROM alert_subscriptions WHERE user_id = @userId ORDER BY alert_type',
    { userId },
  )
}

/** 讀取某使用者單一提醒的訂閱（驗證 token 用）。 */
export async function getAlertSubscriptionByUserAndType(
  userId: number,
  alertType: AlertType,
): Promise<AlertSubscriptionRow | null> {
  const row = await dbQueryFirst<AlertSubscriptionRow>(
    'SELECT * FROM alert_subscriptions WHERE user_id = @userId AND alert_type = @alertType LIMIT 1',
    { userId, alertType },
  )
  return row ?? null
}

/**
 * 建立或更新提醒訂閱。enabled=false 時 status 設為 paused（保留 token 與門檻）。
 * 第一次建立時產生退訂 token；之後沿用同一 token（信件裡的退訂連結長期有效）。
 */
export async function upsertAlertSubscription(input: {
  userId: number
  email: string
  alertType: AlertType
  enabled: boolean
  thresholdPct?: number | null
}): Promise<AlertSubscriptionRow> {
  const email = input.email.trim().toLowerCase().slice(0, 255)
  const existing = await getAlertSubscriptionByUserAndType(input.userId, input.alertType)
  const status: AlertSubscriptionStatus = input.enabled ? 'active' : 'paused'
  const threshold = input.thresholdPct ?? existing?.threshold_pct ?? (input.alertType === 'deviation' ? -10 : null)
  if (existing) {
    await dbExecute(
      `UPDATE alert_subscriptions
          SET email = @email, status = @status, threshold_pct = @threshold, updated_at = @updatedAt
        WHERE id = @id`,
      { id: existing.id, email, status, threshold, updatedAt: nowIso() },
    )
  } else {
    await dbExecute(
      `INSERT INTO alert_subscriptions (user_id, email, alert_type, threshold_pct, status, unsubscribe_token, created_at, updated_at)
       VALUES (@userId, @email, @alertType, @threshold, @status, @token, @createdAt, @updatedAt)`,
      {
        userId: input.userId,
        email,
        alertType: input.alertType,
        threshold,
        status,
        token: newSubscriberToken(),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      },
    )
  }
  const row = await getAlertSubscriptionByUserAndType(input.userId, input.alertType)
  if (!row) throw new Error('upsertAlertSubscription: row not found')
  return row
}

/** 全部啟用中的訂閱（cron 評估用），可依類型篩選。 */
export async function listActiveAlertSubscriptions(alertType?: AlertType): Promise<AlertSubscriptionRow[]> {
  if (alertType) {
    return dbQueryAll<AlertSubscriptionRow>(
      "SELECT * FROM alert_subscriptions WHERE status = 'active' AND alert_type = @alertType ORDER BY user_id",
      { alertType },
    )
  }
  return dbQueryAll<AlertSubscriptionRow>(
    "SELECT * FROM alert_subscriptions WHERE status = 'active' ORDER BY user_id, alert_type",
    {},
  )
}

/** 公開退訂：email + token 驗證後，將該使用者全部提醒設為 unsubscribed。 */
export async function unsubscribeAlertsByToken(email: string, token: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase()
  const rows = await dbQueryAll<AlertSubscriptionRow>(
    'SELECT * FROM alert_subscriptions WHERE email = @email',
    { email: normalized },
  )
  const matched = rows.filter(r => r.unsubscribe_token === token && r.status !== 'unsubscribed')
  if (matched.length === 0) return false
  await dbExecute(
    `UPDATE alert_subscriptions SET status = 'unsubscribed', updated_at = @updatedAt
      WHERE email = @email`,
    { email: normalized, updatedAt: nowIso() },
  )
  return true
}

/** 冪等檢查：此事件是否已寄過。 */
export async function hasAlertEvent(eventKey: string): Promise<boolean> {
  const row = await dbQueryFirst<{ id: number }>(
    'SELECT id FROM alert_events WHERE event_key = @eventKey LIMIT 1',
    { eventKey },
  )
  return !!row
}

/** 寄送成功後記錄事件（event_key 唯一，重复寫入視為已存在）。 */
export async function recordAlertEvent(input: {
  userId: number
  alertType: AlertType
  symbol?: string | null
  eventKey: string
  emailSubject?: string | null
}): Promise<void> {
  try {
    await dbExecute(
      `INSERT INTO alert_events (user_id, alert_type, symbol, event_key, email_subject)
       VALUES (@userId, @alertType, @symbol, @eventKey, @subject)`,
      {
        userId: input.userId,
        alertType: input.alertType,
        symbol: input.symbol ?? null,
        eventKey: input.eventKey,
        subject: input.emailSubject ?? null,
      },
    )
  } catch (e) {
    if (String(e).includes('UNIQUE') || String(e).includes('duplicate')) return
    throw e
  }
}

/** 集保股權分散一列（一檔股票某一週的一個持股分級 1–15；Issue #292）。 */
export interface TdccWeeklyDistributionRow {
  id: number
  symbol: string
  data_date: string
  level: number
  people: number
  shares: number
  ratio_pct: number
  created_at: string
  updated_at: string
}

export interface TdccWeeklyDistributionInput {
  symbol: string
  dataDate: string
  level: number
  people: number
  shares: number
  ratioPct: number
}

/** 以 (symbol, data_date, level) 冪等 upsert 一批集保股權分散列（Issue #292）。 */
export async function upsertTdccWeeklyDistribution(
  rows: TdccWeeklyDistributionInput[],
): Promise<void> {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
  for (const row of rows) {
    const key = { symbol: row.symbol, dataDate: row.dataDate, level: row.level }
    const existing = await dbQueryFirst<{ id: number }>(
      'SELECT id FROM tdcc_weekly_distribution WHERE symbol = @symbol AND data_date = @dataDate AND level = @level',
      key,
    )
    if (existing) {
      await dbExecute(
        `UPDATE tdcc_weekly_distribution
         SET people = @people, shares = @shares, ratio_pct = @ratioPct, updated_at = @now
         WHERE id = @id`,
        { people: row.people, shares: row.shares, ratioPct: row.ratioPct, now, id: existing.id },
      )
    } else {
      await dbExecute(
        `INSERT INTO tdcc_weekly_distribution
           (symbol, data_date, level, people, shares, ratio_pct, created_at, updated_at)
         VALUES (@symbol, @dataDate, @level, @people, @shares, @ratioPct, @now, @now)`,
        { ...key, people: row.people, shares: row.shares, ratioPct: row.ratioPct, now },
      )
    }
  }
}

/**
 * 某檔最近 N 週的集保股權分散原始列（新週在前、同週分級升冪）。
 * 以「列數上限」近似週數上限（每週固定 15 個分級列），呼叫端再依 data_date 分組截斷。
 */
export async function getTdccWeeklyDistribution(
  symbol: string,
  maxWeeks: number,
): Promise<TdccWeeklyDistributionRow[]> {
  const limit = Math.max(15, Math.floor(maxWeeks) * 15)
  return dbQueryAll<TdccWeeklyDistributionRow>(
    `SELECT * FROM tdcc_weekly_distribution WHERE symbol = @symbol
     ORDER BY data_date DESC, level ASC LIMIT @limit`,
    { symbol, limit },
  )
}

/** ETF 換股事件一列（一檔個股在一次審核中的一次進／出；Issue #304／提案 #156）。 */
export interface EtfRebalanceEventRow {
  id: number
  etf_symbol: string
  index_name: string
  announce_date: string
  effective_date: string
  symbol: string
  action: string
  weight_before: number | null
  weight_after: number | null
  aum_at_announce: number | null
  est_flow_twd: number | null
  source_url: string
  source_note: string | null
  created_at: string
  updated_at: string
}

export interface EtfRebalanceEventInput {
  etfSymbol: string
  indexName: string
  announceDate: string
  effectiveDate: string
  symbol: string
  action: 'add' | 'remove'
  weightBefore?: number | null
  weightAfter?: number | null
  aumAtAnnounce?: number | null
  sourceUrl: string
  sourceNote?: string | null
}

/**
 * 估算被動資金流（元）：add = +aum × weight_after / 100；remove = −aum × weight_before / 100
 * （權重為百分比數值）。任一必要輸入缺漏回 null（UI 顯示 N/A，不得造假）。
 */
export function computeEtfRebalanceEstFlow(input: {
  action: 'add' | 'remove'
  weightBefore?: number | null
  weightAfter?: number | null
  aumAtAnnounce?: number | null
}): number | null {
  const aum = input.aumAtAnnounce
  if (aum == null || !Number.isFinite(aum) || aum <= 0) return null
  if (input.action === 'add') {
    const w = input.weightAfter
    if (w == null || !Number.isFinite(w)) return null
    return Math.round((aum * w) / 100)
  }
  const w = input.weightBefore
  if (w == null || !Number.isFinite(w)) return null
  return -Math.round((aum * w) / 100)
}

/** 以 (etf_symbol, effective_date, symbol, action) 冪等 upsert 一批換股事件（Issue #304）。 */
export async function upsertEtfRebalanceEvents(
  rows: EtfRebalanceEventInput[],
): Promise<void> {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
  for (const row of rows) {
    const estFlow = computeEtfRebalanceEstFlow(row)
    const key = {
      etfSymbol: row.etfSymbol,
      effectiveDate: row.effectiveDate,
      symbol: row.symbol,
      action: row.action,
    }
    const existing = await dbQueryFirst<{ id: number }>(
      `SELECT id FROM etf_rebalance_events
       WHERE etf_symbol = @etfSymbol AND effective_date = @effectiveDate
         AND symbol = @symbol AND action = @action`,
      key,
    )
    const fields = {
      indexName: row.indexName,
      announceDate: row.announceDate,
      weightBefore: row.weightBefore ?? null,
      weightAfter: row.weightAfter ?? null,
      aumAtAnnounce: row.aumAtAnnounce ?? null,
      estFlowTwd: estFlow,
      sourceUrl: row.sourceUrl,
      sourceNote: row.sourceNote ?? null,
      now,
    }
    if (existing) {
      await dbExecute(
        `UPDATE etf_rebalance_events
         SET index_name = @indexName, announce_date = @announceDate,
             weight_before = @weightBefore, weight_after = @weightAfter,
             aum_at_announce = @aumAtAnnounce, est_flow_twd = @estFlowTwd,
             source_url = @sourceUrl, source_note = @sourceNote, updated_at = @now
         WHERE id = @id`,
        { ...fields, id: existing.id },
      )
    } else {
      await dbExecute(
        `INSERT INTO etf_rebalance_events
           (etf_symbol, index_name, announce_date, effective_date, symbol, action,
            weight_before, weight_after, aum_at_announce, est_flow_twd,
            source_url, source_note, created_at, updated_at)
         VALUES (@etfSymbol, @indexName, @announceDate, @effectiveDate, @symbol, @action,
            @weightBefore, @weightAfter, @aumAtAnnounce, @estFlowTwd,
            @sourceUrl, @sourceNote, @now, @now)`,
        { ...key, ...fields },
      )
    }
  }
}

/** 全部換股事件（生效日新→舊；同輪依 ETF、方向、代號排序）。種子規模小（數百列），全量讀取。 */
export async function getEtfRebalanceEvents(): Promise<EtfRebalanceEventRow[]> {
  return dbQueryAll<EtfRebalanceEventRow>(
    `SELECT * FROM etf_rebalance_events
     ORDER BY effective_date DESC, etf_symbol ASC, action ASC, symbol ASC`,
  )
}

/** ETF 換股歷史統計快照列（Issue #342）：排程預算後寫入、API 只讀。 */
export interface EtfRebalanceStatsSnapshotRow {
  snapshot_key: string
  stats_json: string
  computed_at: string
  created_at?: string | null
  updated_at?: string | null
}

/** 統計快照鍵：目前僅一列快照，固定 'stats'。 */
export const ETF_REBALANCE_STATS_SNAPSHOT_KEY = 'stats'

/** 讀取統計快照；無快照回 null（請求路徑不觸發重算，由排程補寫）。 */
export async function getEtfRebalanceStatsSnapshot(): Promise<EtfRebalanceStatsSnapshotRow | null> {
  const row = await dbQueryFirst<EtfRebalanceStatsSnapshotRow>(
    `SELECT snapshot_key, stats_json, computed_at, created_at, updated_at
     FROM etf_rebalance_stats_snapshot WHERE snapshot_key = @snapshotKey`,
    { snapshotKey: ETF_REBALANCE_STATS_SNAPSHOT_KEY },
  )
  return row ?? null
}

/** 按 key 冪等 upsert 統計快照（排程寫入端）。 */
export async function saveEtfRebalanceStatsSnapshot(statsJson: string, computedAt: string): Promise<void> {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
  const existing = await dbQueryFirst<{ snapshot_key: string }>(
    'SELECT snapshot_key FROM etf_rebalance_stats_snapshot WHERE snapshot_key = @snapshotKey',
    { snapshotKey: ETF_REBALANCE_STATS_SNAPSHOT_KEY },
  )
  if (existing) {
    await dbExecute(
      `UPDATE etf_rebalance_stats_snapshot
       SET stats_json = @statsJson, computed_at = @computedAt, updated_at = @now
       WHERE snapshot_key = @snapshotKey`,
      { statsJson, computedAt, now, snapshotKey: ETF_REBALANCE_STATS_SNAPSHOT_KEY },
    )
  } else {
    await dbExecute(
      `INSERT INTO etf_rebalance_stats_snapshot
         (snapshot_key, stats_json, computed_at, created_at, updated_at)
       VALUES (@snapshotKey, @statsJson, @computedAt, @now, @now)`,
      { snapshotKey: ETF_REBALANCE_STATS_SNAPSHOT_KEY, statsJson, computedAt, now },
    )
  }
}

/** ETF 配息組成一列（一則 MOPS 公告；同一評價日可有多列形成版本鏈）。 */
export interface EtfDividendCompositionRow {
  id: number
  symbol: string
  eval_date: string
  ex_date: string | null
  pay_date: string | null
  amount_per_unit: number | null
  dividend_ratio: number | null
  interest_ratio: number | null
  equalization_ratio: number | null
  capital_gain_ratio: number | null
  other_ratio: number | null
  dividend_54c_ratio: number | null
  dividend_71_ratio: number | null
  components_json: string | null
  stage: string
  announced_at: string
  source_url: string | null
  announcement_key: string
  parse_status: string
  parse_source: string | null
}

export interface EtfDividendCompositionInput {
  symbol: string
  evalDate: string
  exDate?: string | null
  payDate?: string | null
  amountPerUnit?: number | null
  dividendRatio?: number | null
  interestRatio?: number | null
  equalizationRatio?: number | null
  capitalGainRatio?: number | null
  otherRatio?: number | null
  dividend54cRatio?: number | null
  dividend71Ratio?: number | null
  componentsJson?: string | null
  stage: 'estimated' | 'final'
  announcedAt: string
  sourceUrl?: string | null
  announcementKey: string
  parseStatus: 'parsed' | 'needs_review'
  parseSource?: string | null
}

/** 以 announcement_key 冪等 upsert 一則配息組成公告（Issue #263）。 */
export async function upsertEtfDividendComposition(
  input: EtfDividendCompositionInput,
): Promise<void> {
  const params = {
    symbol: input.symbol,
    evalDate: input.evalDate,
    exDate: input.exDate ?? null,
    payDate: input.payDate ?? null,
    amount: input.amountPerUnit ?? null,
    divR: input.dividendRatio ?? null,
    intR: input.interestRatio ?? null,
    eqR: input.equalizationRatio ?? null,
    cgR: input.capitalGainRatio ?? null,
    otR: input.otherRatio ?? null,
    r54c: input.dividend54cRatio ?? null,
    r71: input.dividend71Ratio ?? null,
    compJson: input.componentsJson ?? null,
    stage: input.stage,
    announcedAt: input.announcedAt,
    srcUrl: input.sourceUrl ?? null,
    akey: input.announcementKey,
    pstatus: input.parseStatus,
    psource: input.parseSource ?? null,
  }
  const existing = await dbQueryFirst<{ id: number }>(
    'SELECT id FROM etf_dividend_composition WHERE announcement_key = @akey',
    { akey: input.announcementKey },
  )
  if (existing) {
    await dbExecute(
      `UPDATE etf_dividend_composition SET
         symbol = @symbol, eval_date = @evalDate, ex_date = @exDate, pay_date = @payDate,
         amount_per_unit = @amount, dividend_ratio = @divR, interest_ratio = @intR,
         equalization_ratio = @eqR, capital_gain_ratio = @cgR, other_ratio = @otR,
         dividend_54c_ratio = @r54c, dividend_71_ratio = @r71, components_json = @compJson,
         stage = @stage, announced_at = @announcedAt, source_url = @srcUrl,
         parse_status = @pstatus, parse_source = @psource,
         updated_at = GETDATE()
       WHERE id = @id`,
      { ...params, id: existing.id },
    )
  } else {
    await dbExecute(
      `INSERT INTO etf_dividend_composition
         (symbol, eval_date, ex_date, pay_date, amount_per_unit, dividend_ratio, interest_ratio,
          equalization_ratio, capital_gain_ratio, other_ratio, dividend_54c_ratio, dividend_71_ratio,
          components_json, stage, announced_at, source_url, announcement_key, parse_status, parse_source)
       VALUES (@symbol, @evalDate, @exDate, @payDate, @amount, @divR, @intR, @eqR, @cgR, @otR,
          @r54c, @r71, @compJson, @stage, @announcedAt, @srcUrl, @akey, @pstatus, @psource)`,
      params,
    )
  }
}

/** 某 ETF 全部配息組成公告（版本鏈），新公告在前。 */
export async function getEtfDividendCompositions(
  symbol: string,
): Promise<EtfDividendCompositionRow[]> {
  return dbQueryAll<EtfDividendCompositionRow>(
    `SELECT * FROM etf_dividend_composition WHERE symbol = @symbol
     ORDER BY eval_date DESC, announced_at DESC, id DESC`,
    { symbol },
  )
}

/**
 * 某評價日目前應採信的一列：final 優先，其次 announced_at 最新。
 * 供展示層（Phase 1）取「預估→定案」鏈的頂端。
 */
export async function getCurrentEtfDividendComposition(
  symbol: string,
  evalDate: string,
): Promise<EtfDividendCompositionRow | null> {
  const row = await dbQueryFirst<EtfDividendCompositionRow>(
    `SELECT * FROM etf_dividend_composition
     WHERE symbol = @symbol AND eval_date = @evalDate AND parse_status = 'parsed'
     ORDER BY CASE WHEN stage = 'final' THEN 0 ELSE 1 END, announced_at DESC, id DESC
     LIMIT 1`,
    { symbol, evalDate },
  )
  return row ?? null
}

/** 最近一筆指定類型的寄送事件（水位跨燈號比對用）。 */
export async function getLatestAlertEvent(alertType: AlertType): Promise<AlertEventRow | null> {
  const row = await dbQueryFirst<AlertEventRow>(
    'SELECT * FROM alert_events WHERE alert_type = @alertType ORDER BY id DESC LIMIT 1',
    { alertType },
  )
  return row ?? null
}

/** 今日（依 sent_at 日期前綴）已寄送的摘要信數量，供 300 封/日警戒線檢查。 */
export async function countAlertEventsOnDate(datePrefix: string): Promise<number> {
  const row = await dbQueryFirst<{ c: number }>(
    'SELECT COUNT(DISTINCT user_id) AS c FROM alert_events WHERE sent_at LIKE @prefix',
    { prefix: `${datePrefix}%` },
  )
  return Number(row?.c ?? 0)
}


// ─── LLM Usage Logs (逐次呼叫明細) ───────────────────────────────

/** LLM 用量資料庫寫入輔助型別。 */
export interface LlmUsageLogInput {
  project?: string
  agent: string
  model: string
  usedFallback: boolean
  promptTokens: number
  completionTokens: number
  costTwd?: number
  executionMs?: number
}

/**
 * 將每筆成功 LLM 呼叫寫入 llm_usage_logs 表。
 * fire-and-forget 設計：DB 失敗一律 try/catch 吞掉，絕不影響呼叫方。
 */
export async function logLlmUsage(entry: LlmUsageLogInput): Promise<void> {
  try {
    const project = (entry.project || 'vestential').slice(0, 50)
    const usedFallback = entry.usedFallback ? 1 : 0
    const totalTokens = (entry.promptTokens || 0) + (entry.completionTokens || 0)
    const costTwd = Number(entry.costTwd || 0.0)
    const executionMs = Number(entry.executionMs || 0)
    await dbExecute(
      `INSERT INTO llm_usage_logs (project, agent, model, usedFallback, promptTokens, completionTokens, totalTokens, cost_twd, execution_ms)
       VALUES (@project, @agent, @model, @usedFallback, @promptTokens, @completionTokens, @totalTokens, @costTwd, @executionMs)`,
      {
        project,
        agent: (entry.agent || '').slice(0, 80),
        model: (entry.model || '').slice(0, 100),
        usedFallback,
        promptTokens: entry.promptTokens || 0,
        completionTokens: entry.completionTokens || 0,
        totalTokens,
        costTwd,
        executionMs,
      },
    )
  } catch (e) {
    console.error('[DB] logLlmUsage failed:', e)
  }
}

/** LLM Agent 用量報表（per-agent 聚合）。 */
export interface LlmUsageAgentReport {
  agent: string
  callCount: number
  /** 各模型服務的呼叫次數（model → count）。 */
  models: Record<string, number>
  /** 走備援（non-primary）的呼叫次數。 */
  fallbackCalls: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export interface LlmUsageReportResult {
  from: string
  to: string
  agents: LlmUsageAgentReport[]
  total: { callCount: number; fallbackCalls: number; promptTokens: number; completionTokens: number; totalTokens: number }
}

/**
 * 回傳指定時間範圍內的 LLM 用量聚合報表（DB 端 GROUP BY）。
 * 若 from/to 均未提供，預設今日（台灣時區 00:00:00 ~ 23:59:59）。
 * llm_usage_logs 表不存在或無資料時回傳空 agents + 全 0 的 total，不報錯。
 */
export async function getLlmUsageReport(opts?: { from?: string; to?: string }): Promise<LlmUsageReportResult> {
  // 預設今日台灣時區
  const now = new Date()
  const tzOffset = 8 * 60 * 60 * 1000
  const todayTaipei = new Date(now.getTime() + tzOffset)
  const yyyy = todayTaipei.getUTCFullYear()
  const mm = String(todayTaipei.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(todayTaipei.getUTCDate()).padStart(2, '0')
  const todayStr = `${yyyy}-${mm}-${dd}`

  const from = opts?.from ? opts.from.trim() : todayStr
  const to = opts?.to ? opts.to.trim() : todayStr
  const fromDT = `${from} 00:00:00`
  const toDT = `${to} 23:59:59`

  const rows = await dbQueryAll<{
    agent: string
    model: string
    calls: number
    fallbackCalls: number
    promptTokens: number
    completionTokens: number
    totalTokens: number
  }>(
    `SELECT agent, model, COUNT(*) AS calls,
            -- #46：usedFallback 理論只含 0/1，但生產曾出現髒值（平均數百級）導致
            -- SUM 直接爆表（備援 44171%）。只認 =1 為備援，其餘（含 NULL/髒值）計 0；
            -- 歷史舊數不 UPDATE（選邊：僅修聚合口徑，見 Issue #46）。
            SUM(CASE WHEN usedFallback = 1 THEN 1 ELSE 0 END) AS fallbackCalls,
            SUM(promptTokens) AS promptTokens,
            SUM(completionTokens) AS completionTokens,
            SUM(totalTokens) AS totalTokens
     FROM llm_usage_logs
     WHERE created_at >= @from AND created_at <= @to
     GROUP BY agent, model
     ORDER BY agent, calls DESC`,
    { from: fromDT, to: toDT },
  )

  // 依 agent 分組，組裝 models 物件
  const agentMap = new Map<string, LlmUsageAgentReport>()
  let totalCalls = 0
  let totalFallbackCalls = 0
  let totalPrompt = 0
  let totalCompletion = 0
  let totalTokens = 0

  for (const row of rows) {
    let agentReport = agentMap.get(row.agent)
    if (!agentReport) {
      agentReport = { agent: row.agent, callCount: 0, models: {}, fallbackCalls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }
      agentMap.set(row.agent, agentReport)
    }
    agentReport.callCount += Number(row.calls ?? 0)
    agentReport.models[row.model] = (agentReport.models[row.model] || 0) + Number(row.calls ?? 0)
    // #46：DB 驅動回傳可能是 NULL/字串，先 Number() 正規化（NaN 視為 0），避免字串串接或 NaN 污染。
    agentReport.fallbackCalls += Number(row.fallbackCalls ?? 0) || 0
    agentReport.promptTokens += Number(row.promptTokens ?? 0) || 0
    agentReport.completionTokens += Number(row.completionTokens ?? 0) || 0
    agentReport.totalTokens += Number(row.totalTokens ?? 0) || 0
  }

  // 從 DB GROUP BY 結果中彙整 total
  for (const agentReport of agentMap.values()) {
    totalCalls += agentReport.callCount
    totalFallbackCalls += agentReport.fallbackCalls
    totalPrompt += agentReport.promptTokens
    totalCompletion += agentReport.completionTokens
    totalTokens += agentReport.totalTokens
  }

  return {
    from,
    to,
    agents: Array.from(agentMap.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    total: { callCount: totalCalls, fallbackCalls: totalFallbackCalls, promptTokens: totalPrompt, completionTokens: totalCompletion, totalTokens },
  }
}

// ─── LLM Usage 日報表＋分鐘級 OTPM（#45；唯讀 llm_usage_logs） ────
// 與 #4 區隔：#4 是逐次寫入（logLlmUsage）＋上方的區間聚合（getLlmUsageReport）。
// 本節只讀表做「per-agent 每日 in/out」與「分鐘級 OTPM 估算」，不新增任何寫入路徑。

/** Groq qwen OTPM 硬上限（9/23 事件）：分鐘級 bucket「輸出 tokens」的對照基準（#47 起為 output 口徑）。 */
export const LLM_OTPM_LIMIT = 1000
/** 單分鐘輸出超過此值視為近上限：UI 標紅＋沿用 #24 reportServerError 告警（#47 起只看 outputTokens）。 */
export const LLM_OTPM_ALERT_THRESHOLD = 800
/** 日報表查詢區間上限（天，Asia/Taipei 日曆日）：超過直接 throw，由 API 轉 400。 */
export const LLM_USAGE_DAILY_MAX_DAYS = 31
/**
 * 日／分鐘聚合的原始列讀取上限（防全表掃描）。
 * 分鐘級固定單日、今日 LLM 呼叫量遠小於此值；日報 31 天區間同樣受此上限保護。
 */
export const LLM_USAGE_ROW_LIMIT = 20000

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000
const WALL_CLOCK_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/

/** 驗證 YYYY-MM-DD；不合法 throw（API 層轉 400）。 */
function assertTaipeiDateStr(v: string, name: string): void {
  if (!DATE_ONLY_RE.test(v)) throw new Error(`${name} 需為 YYYY-MM-DD 格式`)
  const d = new Date(`${v}T00:00:00+08:00`)
  if (Number.isNaN(d.getTime())) throw new Error(`${name} 不是合法日期`)
}

/** 台北今日（YYYY-MM-DD）。 */
export function taipeiTodayStr(nowMs: number = Date.now()): string {
  return new Date(nowMs + TAIPEI_OFFSET_MS).toISOString().slice(0, 10)
}

function taipeiPartsFromInstant(ms: number): { date: string; minute: string } {
  const iso = new Date(ms + TAIPEI_OFFSET_MS).toISOString()
  return { date: iso.slice(0, 10), minute: `${iso.slice(0, 10)} ${iso.slice(11, 16)}` }
}

/**
 * 將 llm_usage_logs.created_at 換算為台北牆鐘的 { date, minute }。
 * - SQLite TEXT 'YYYY-MM-DD HH:MM:SS'（datetime('now','localtime') 無時區）：
 *   依既有慣例（getLlmUsageReport 直接拿台北日期字串比對）視為台北牆鐘，直接取分量。
 * - Date 物件（Azure DATETIME2 經 mssql 回傳）或帶時區的 ISO 字串：視為瞬時，+08:00 換算。
 */
export function toTaipeiParts(ts: string | Date): { date: string; minute: string } {
  if (typeof ts !== 'string') {
    return taipeiPartsFromInstant(ts.getTime())
  }
  const s = ts.trim()
  const wall = s.match(WALL_CLOCK_RE)
  if (wall && !/[+-]\d{2}:?\d{2}$/.test(s) && !s.endsWith('Z')) {
    return { date: wall[1], minute: `${wall[1]} ${wall[2]}` }
  }
  const ms = new Date(s).getTime()
  if (Number.isNaN(ms)) throw new Error(`無法解析時間戳: ${s}`)
  return taipeiPartsFromInstant(ms)
}

/** 台北日（YYYY-MM-DD）。 */
export function taipeiDayOf(ts: string | Date): string {
  return toTaipeiParts(ts).date
}

/** 台北分鐘（'YYYY-MM-DD HH:MM'）。 */
export function taipeiMinuteOf(ts: string | Date): string {
  return toTaipeiParts(ts).minute
}

/** 日／分鐘聚合用的原始列（僅讀取，不含個資）。 */
export interface LlmUsageRawRow {
  agent: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
  created_at: string | Date
}

export interface LlmUsageDailyAgentRow {
  agent: string
  callCount: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export interface LlmUsageDailyDay {
  date: string
  agents: LlmUsageDailyAgentRow[]
  total: { callCount: number; promptTokens: number; completionTokens: number; totalTokens: number }
}

export interface LlmUsageDailyResult {
  from: string
  to: string
  /** 區間內的每一天（含無資料的日子，total 全 0，方便 7 日趨勢直接畫）。 */
  days: LlmUsageDailyDay[]
  grandTotal: { callCount: number; promptTokens: number; completionTokens: number; totalTokens: number }
}

function emptyDayTotal(): { callCount: number; promptTokens: number; completionTokens: number; totalTokens: number } {
  return { callCount: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }
}

/** 純函式：原始列 → per-agent 每日聚合（台北日界）。供單測與 getLlmUsageDailyReport 共用。 */
export function groupLlmUsageByDay(rows: LlmUsageRawRow[], from: string, to: string): LlmUsageDailyDay[] {
  const dayMap = new Map<string, Map<string, LlmUsageDailyAgentRow>>()
  for (const r of rows) {
    const date = taipeiDayOf(r.created_at)
    if (date < from || date > to) continue
    let agents = dayMap.get(date)
    if (!agents) {
      agents = new Map()
      dayMap.set(date, agents)
    }
    let row = agents.get(r.agent)
    if (!row) {
      row = { agent: r.agent, callCount: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }
      agents.set(r.agent, row)
    }
    row.callCount += 1
    row.promptTokens += r.promptTokens || 0
    row.completionTokens += r.completionTokens || 0
    row.totalTokens += r.totalTokens || 0
  }

  // 區間內逐日補齊（台北日曆日），無資料的日子 total 全 0。
  // 注意：起點為台北午夜瞬時，必須以 taipeiPartsFromInstant 還原日曆日；
  // 直接對該 Date 取 getUTC* 會得到前一天（午夜+08:00 = UTC 前一日 16:00）。
  const days: LlmUsageDailyDay[] = []
  const startMs = new Date(`${from}T00:00:00+08:00`).getTime()
  const endMs = new Date(`${to}T00:00:00+08:00`).getTime()
  for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
    const date = taipeiPartsFromInstant(ms).date
    const agents = Array.from((dayMap.get(date) ?? new Map()).values()).sort((a, b) => b.totalTokens - a.totalTokens)
    const total = emptyDayTotal()
    for (const a of agents) {
      total.callCount += a.callCount
      total.promptTokens += a.promptTokens
      total.completionTokens += a.completionTokens
      total.totalTokens += a.totalTokens
    }
    days.push({ date, agents, total })
  }
  return days
}

/**
 * per-agent 每日 tokens（in／out）日報表。
 * 只讀 llm_usage_logs（created_at＋token 欄）；區間上限 31 天、原始列上限 20000，
 * 超過直接 throw（API 轉 400），避免全表掃描。
 */
export async function getLlmUsageDailyReport(opts: { from: string; to: string }): Promise<LlmUsageDailyResult> {
  const from = opts.from.trim()
  const to = opts.to.trim()
  assertTaipeiDateStr(from, 'from')
  assertTaipeiDateStr(to, 'to')
  if (from > to) throw new Error('from 不可晚於 to')
  const spanDays = Math.round(
    (new Date(`${to}T00:00:00+08:00`).getTime() - new Date(`${from}T00:00:00+08:00`).getTime()) / 86_400_000,
  ) + 1
  if (spanDays > LLM_USAGE_DAILY_MAX_DAYS) {
    throw new Error(`日報區間上限 ${LLM_USAGE_DAILY_MAX_DAYS} 天（本次 ${spanDays} 天），請縮小範圍`)
  }

  const rows = await dbQueryAll<LlmUsageRawRow>(
    `SELECT agent, promptTokens, completionTokens, totalTokens, created_at
     FROM llm_usage_logs
     WHERE created_at >= @from AND created_at <= @to
     ORDER BY created_at ASC
     LIMIT ${LLM_USAGE_ROW_LIMIT}`,
    { from: `${from} 00:00:00`, to: `${to} 23:59:59` },
  )
  const days = groupLlmUsageByDay(rows, from, to)
  const grandTotal = emptyDayTotal()
  for (const d of days) {
    grandTotal.callCount += d.total.callCount
    grandTotal.promptTokens += d.total.promptTokens
    grandTotal.completionTokens += d.total.completionTokens
    grandTotal.totalTokens += d.total.totalTokens
  }
  return { from, to, days, grandTotal }
}

export interface LlmUsageMinuteBucket {
  /** 台北分鐘 'YYYY-MM-DD HH:MM'。 */
  minute: string
  /** 主口徑：輸出 tokens／分鐘（completionTokens 加總；Groq OTPM 對照用，#47 起告警只看此欄）。 */
  outputTokens: number
  /** 參考欄：輸入 tokens／分鐘（promptTokens 加總；僅對照顯示，不參與告警）。 */
  promptTokens: number
  /**
   * 對照欄：總量 tokens／分鐘（prompt+completion；#47 前舊口徑，僅供 8180 誤報對照，
   * 告警與 UI 主顯示不看此欄）。
   * @deprecated #47 起改用 outputTokens；保留供歷史對照。
   */
  totalTokens: number
  callCount: number
  /** 單分鐘輸出＞800（近上限）：UI 標紅＋#24 告警（#47 起看 outputTokens）。 */
  overThreshold: boolean
}

export interface LlmUsageMinuteResult {
  day: string
  otpmLimit: number
  alertThreshold: number
  /** 分鐘級為估算值（log 時間戳還原，非帳單精確值）：UI 必須加註。 */
  estimated: true
  /** 僅含「有呼叫」的分鐘（全 0 分鐘省略，避免 1440 列噪音）。 */
  buckets: LlmUsageMinuteBucket[]
  peak: LlmUsageMinuteBucket | null
  overMinutes: string[]
}

/** 純函式：原始列 → 每分鐘聚合（台北分鐘，僅保留有呼叫的分鐘；#47 起主口徑為輸出 tokens）。 */
export function groupLlmUsageByMinute(rows: LlmUsageRawRow[], day: string): LlmUsageMinuteBucket[] {
  const minuteMap = new Map<string, LlmUsageMinuteBucket>()
  for (const r of rows) {
    const parts = toTaipeiParts(r.created_at)
    if (parts.date !== day) continue
    let b = minuteMap.get(parts.minute)
    if (!b) {
      b = { minute: parts.minute, outputTokens: 0, promptTokens: 0, totalTokens: 0, callCount: 0, overThreshold: false }
      minuteMap.set(parts.minute, b)
    }
    const prompt = r.promptTokens || 0
    const completion = r.completionTokens || 0
    b.outputTokens += completion
    b.promptTokens += prompt
    // 對照欄：沿用 totalTokens（缺值時以 prompt+completion 回填，僅供舊口徑對照）。
    b.totalTokens += r.totalTokens || prompt + completion
    b.callCount += 1
  }
  const buckets = Array.from(minuteMap.values()).sort((a, b) => (a.minute < b.minute ? -1 : 1))
  for (const b of buckets) {
    b.overThreshold = b.outputTokens > LLM_OTPM_ALERT_THRESHOLD
  }
  return buckets
}

/**
 * 分鐘級 OTPM 估算：以 llm_usage_logs 時間戳還原每分鐘「輸出」用量，對照上限 1000。
 * 固定單日查詢＋原始列上限 20000；回傳 estimated: true，UI 需註明非帳單精確值。
 */
export async function getLlmUsageMinuteReport(opts: { day: string }): Promise<LlmUsageMinuteResult> {
  const day = opts.day.trim()
  assertTaipeiDateStr(day, 'day')
  const rows = await dbQueryAll<LlmUsageRawRow>(
    `SELECT agent, promptTokens, completionTokens, totalTokens, created_at
     FROM llm_usage_logs
     WHERE created_at >= @from AND created_at <= @to
     ORDER BY created_at ASC
     LIMIT ${LLM_USAGE_ROW_LIMIT}`,
    { from: `${day} 00:00:00`, to: `${day} 23:59:59` },
  )
  const buckets = groupLlmUsageByMinute(rows, day)
  let peak: LlmUsageMinuteBucket | null = null
  for (const b of buckets) {
    if (!peak || b.outputTokens > peak.outputTokens) peak = b
  }
  return {
    day,
    otpmLimit: LLM_OTPM_LIMIT,
    alertThreshold: LLM_OTPM_ALERT_THRESHOLD,
    estimated: true,
    buckets,
    peak,
    overMinutes: buckets.filter((b) => b.overThreshold).map((b) => b.minute),
  }
}


// ─── Issue #74 大盤水位儀表板（Market Levels）─────────────────────────
export type MarketLevelStatus = 'extreme_cold' | 'cold' | 'fair' | 'warm' | 'overheated'

export interface MarketLevelRow {
  trade_date: string
  taiex: number | null
  pe_ratio: number | null
  pb_ratio: number | null
  dividend_yield: number | null
  pe_percentile: number | null
  pb_percentile: number | null
  composite_percentile: number | null
  level_status: MarketLevelStatus | null
  updated_at?: string
}

export interface MarketLevelInput {
  tradeDate: string
  taiex?: number | null
  peRatio?: number | null
  pbRatio?: number | null
  dividendYield?: number | null
  pePercentile?: number | null
  pbPercentile?: number | null
  compositePercentile?: number | null
  levelStatus?: MarketLevelStatus | null
}

const MARKET_LEVEL_COLUMNS = 'trade_date, taiex, pe_ratio, pb_ratio, dividend_yield, pe_percentile, pb_percentile, composite_percentile, level_status, updated_at'

const marketLevelMemoryStore: MarketLevelRow[] = []

function normalizeMarketLevelInput(r: MarketLevelInput): MarketLevelRow | null {
  const tradeDate = (r.tradeDate ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) return null
  return {
    trade_date: tradeDate,
    taiex: r.taiex != null && Number.isFinite(Number(r.taiex)) ? Number(r.taiex) : null,
    pe_ratio: r.peRatio != null && Number.isFinite(Number(r.peRatio)) ? Number(r.peRatio) : null,
    pb_ratio: r.pbRatio != null && Number.isFinite(Number(r.pbRatio)) ? Number(r.pbRatio) : null,
    dividend_yield: r.dividendYield != null && Number.isFinite(Number(r.dividendYield)) ? Number(r.dividendYield) : null,
    pe_percentile: r.pePercentile != null && Number.isFinite(Number(r.pePercentile)) ? Number(r.pePercentile) : null,
    pb_percentile: r.pbPercentile != null && Number.isFinite(Number(r.pbPercentile)) ? Number(r.pbPercentile) : null,
    composite_percentile: r.compositePercentile != null && Number.isFinite(Number(r.compositePercentile)) ? Number(r.compositePercentile) : null,
    level_status: r.levelStatus ?? null,
  }
}

/** 寫入或更新單日大盤水位資料（trade_date 主鍵冪等）。 */
export async function upsertMarketLevel(input: MarketLevelInput): Promise<void> {
  const row = normalizeMarketLevelInput(input)
  if (!row) throw new Error('invalid market level row')
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      await pool.request()
        .input('tradeDate', row.trade_date)
        .input('taiex', row.taiex)
        .input('peRatio', row.pe_ratio)
        .input('pbRatio', row.pb_ratio)
        .input('dividendYield', row.dividend_yield)
        .input('pePercentile', row.pe_percentile)
        .input('pbPercentile', row.pb_percentile)
        .input('compositePercentile', row.composite_percentile)
        .input('levelStatus', row.level_status)
        .query(`
          MERGE market_levels AS target
          USING (SELECT @tradeDate AS trade_date) AS src
          ON target.trade_date = src.trade_date
          WHEN MATCHED THEN
            UPDATE SET
              taiex = @taiex,
              pe_ratio = @peRatio,
              pb_ratio = @pbRatio,
              dividend_yield = @dividendYield,
              pe_percentile = @pePercentile,
              pb_percentile = @pbPercentile,
              composite_percentile = @compositePercentile,
              level_status = @levelStatus,
              updated_at = GETDATE()
          WHEN NOT MATCHED THEN
            INSERT (trade_date, taiex, pe_ratio, pb_ratio, dividend_yield, pe_percentile, pb_percentile, composite_percentile, level_status)
            VALUES (@tradeDate, @taiex, @peRatio, @pbRatio, @dividendYield, @pePercentile, @pbPercentile, @compositePercentile, @levelStatus);
        `)
      return
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      db.prepare(`
        INSERT INTO market_levels (trade_date, taiex, pe_ratio, pb_ratio, dividend_yield, pe_percentile, pb_percentile, composite_percentile, level_status, updated_at)
        VALUES (@trade_date, @taiex, @pe_ratio, @pb_ratio, @dividend_yield, @pe_percentile, @pb_percentile, @composite_percentile, @level_status, datetime('now', 'localtime'))
        ON CONFLICT(trade_date) DO UPDATE SET
          taiex = excluded.taiex,
          pe_ratio = excluded.pe_ratio,
          pb_ratio = excluded.pb_ratio,
          dividend_yield = excluded.dividend_yield,
          pe_percentile = excluded.pe_percentile,
          pb_percentile = excluded.pb_percentile,
          composite_percentile = excluded.composite_percentile,
          level_status = excluded.level_status,
          updated_at = datetime('now', 'localtime')
      `).run(row)
      return
    }
  }
  // 記憶體 store 兜底
  const idx = marketLevelMemoryStore.findIndex((m) => m.trade_date === row.trade_date)
  if (idx >= 0) {
    marketLevelMemoryStore[idx] = { ...row, updated_at: new Date().toISOString() }
  } else {
    marketLevelMemoryStore.push({ ...row, updated_at: new Date().toISOString() })
  }
}

/** 批次寫入或更新大盤水位資料（回傳成功筆數）。 */
export async function upsertMarketLevels(inputs: MarketLevelInput[]): Promise<number> {
  let count = 0
  for (const input of inputs) {
    try {
      await upsertMarketLevel(input)
      count++
    } catch (e) {
      console.error('[upsertMarketLevels] row failed:', input.tradeDate, e)
    }
  }
  return count
}

/** 取得大盤水位歷史列表（依 trade_date 降序排列，最新在前）。 */
export async function getMarketLevels(limit = 1200): Promise<MarketLevelRow[]> {
  const maxRows = Math.max(1, Math.min(limit, 5000))
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      const res = await pool.request().query(`
        SELECT TOP (${maxRows}) ${MARKET_LEVEL_COLUMNS}
        FROM market_levels
        ORDER BY trade_date DESC
      `)
      return res.recordset as MarketLevelRow[]
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      return db.prepare(`
        SELECT ${MARKET_LEVEL_COLUMNS}
        FROM market_levels
        ORDER BY trade_date DESC
        LIMIT ?
      `).all(maxRows) as MarketLevelRow[]
    }
  }
  return [...marketLevelMemoryStore]
    .sort((a, b) => (b.trade_date > a.trade_date ? 1 : -1))
    .slice(0, maxRows)
}

/** 取得最新一筆大盤水位資料。 */
export async function getLatestMarketLevel(): Promise<MarketLevelRow | null> {
  const rows = await getMarketLevels(1)
  return rows[0] ?? null
}

/** 依交易日查詢大盤水位。 */
export async function getMarketLevelByDate(tradeDate: string): Promise<MarketLevelRow | null> {
  const date = tradeDate.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      const res = await pool.request()
        .input('tradeDate', date)
        .query(`SELECT ${MARKET_LEVEL_COLUMNS} FROM market_levels WHERE trade_date = @tradeDate`)
      return (res.recordset[0] as MarketLevelRow) ?? null
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      const row = db.prepare(`SELECT ${MARKET_LEVEL_COLUMNS} FROM market_levels WHERE trade_date = ?`).get(date)
      return (row as MarketLevelRow) ?? null
    }
  }
  return marketLevelMemoryStore.find((m) => m.trade_date === date) ?? null
}

// ─── Issue #78: daily_movers (收盤異動日報) ──────────────────────

export interface DailyMoverRow {
  trade_date: string
  summary_text: string | null
  breadth_json: string | null
  limit_up_json: string | null
  limit_down_json: string | null
  volume_surge_json: string | null
  punish_json: string | null
  notice_json: string | null
  inst_buy_json: string | null
  inst_sell_json: string | null
  volume_history_json: string | null
  degraded: number
  degraded_reason: string | null
  updated_at?: string
}

export interface DailyMoverInput {
  tradeDate: string
  summaryText: string | null
  breadthJson: string | null
  limitUpJson: string | null
  limitDownJson: string | null
  volumeSurgeJson: string | null
  punishJson: string | null
  noticeJson: string | null
  instBuyJson: string | null
  instSellJson: string | null
  volumeHistoryJson: string | null
  degraded?: boolean
  degradedReason?: string | null
}

const dailyMoverMemoryStore: DailyMoverRow[] = []

const DAILY_MOVER_COLUMNS =
  'trade_date, summary_text, breadth_json, limit_up_json, limit_down_json, volume_surge_json, punish_json, notice_json, inst_buy_json, inst_sell_json, volume_history_json, degraded, degraded_reason, updated_at'

export async function upsertDailyMover(input: DailyMoverInput): Promise<void> {
  const row: DailyMoverRow = {
    trade_date: input.tradeDate,
    summary_text: input.summaryText,
    breadth_json: input.breadthJson,
    limit_up_json: input.limitUpJson,
    limit_down_json: input.limitDownJson,
    volume_surge_json: input.volumeSurgeJson,
    punish_json: input.punishJson,
    notice_json: input.noticeJson,
    inst_buy_json: input.instBuyJson,
    inst_sell_json: input.instSellJson,
    volume_history_json: input.volumeHistoryJson,
    degraded: input.degraded ? 1 : 0,
    degraded_reason: input.degradedReason ?? null,
  }

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      await pool
        .request()
        .input('tradeDate', row.trade_date)
        .input('summaryText', row.summary_text)
        .input('breadthJson', row.breadth_json)
        .input('limitUpJson', row.limit_up_json)
        .input('limitDownJson', row.limit_down_json)
        .input('volumeSurgeJson', row.volume_surge_json)
        .input('punishJson', row.punish_json)
        .input('noticeJson', row.notice_json)
        .input('instBuyJson', row.inst_buy_json)
        .input('instSellJson', row.inst_sell_json)
        .input('volumeHistoryJson', row.volume_history_json)
        .input('degraded', row.degraded)
        .input('degradedReason', row.degraded_reason)
        .query(`
          MERGE daily_movers AS target
          USING (SELECT @tradeDate AS trade_date) AS src
          ON target.trade_date = src.trade_date
          WHEN MATCHED THEN
            UPDATE SET
              summary_text = @summaryText,
              breadth_json = @breadthJson,
              limit_up_json = @limitUpJson,
              limit_down_json = @limitDownJson,
              volume_surge_json = @volumeSurgeJson,
              punish_json = @punishJson,
              notice_json = @noticeJson,
              inst_buy_json = @instBuyJson,
              inst_sell_json = @instSellJson,
              volume_history_json = @volumeHistoryJson,
              degraded = @degraded,
              degraded_reason = @degradedReason,
              updated_at = GETDATE()
          WHEN NOT MATCHED THEN
            INSERT (trade_date, summary_text, breadth_json, limit_up_json, limit_down_json, volume_surge_json, punish_json, notice_json, inst_buy_json, inst_sell_json, volume_history_json, degraded, degraded_reason)
            VALUES (@tradeDate, @summaryText, @breadthJson, @limitUpJson, @limitDownJson, @volumeSurgeJson, @punishJson, @noticeJson, @instBuyJson, @instSellJson, @volumeHistoryJson, @degraded, @degradedReason);
        `)
      return
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      db.prepare(`
        INSERT INTO daily_movers (trade_date, summary_text, breadth_json, limit_up_json, limit_down_json, volume_surge_json, punish_json, notice_json, inst_buy_json, inst_sell_json, volume_history_json, degraded, degraded_reason, updated_at)
        VALUES (@trade_date, @summary_text, @breadth_json, @limit_up_json, @limit_down_json, @volume_surge_json, @punish_json, @notice_json, @inst_buy_json, @inst_sell_json, @volume_history_json, @degraded, @degraded_reason, datetime('now', 'localtime'))
        ON CONFLICT(trade_date) DO UPDATE SET
          summary_text = excluded.summary_text,
          breadth_json = excluded.breadth_json,
          limit_up_json = excluded.limit_up_json,
          limit_down_json = excluded.limit_down_json,
          volume_surge_json = excluded.volume_surge_json,
          punish_json = excluded.punish_json,
          notice_json = excluded.notice_json,
          inst_buy_json = excluded.inst_buy_json,
          inst_sell_json = excluded.inst_sell_json,
          volume_history_json = excluded.volume_history_json,
          degraded = excluded.degraded,
          degraded_reason = excluded.degraded_reason,
          updated_at = datetime('now', 'localtime')
      `).run(row)
      return
    }
  }

  const idx = dailyMoverMemoryStore.findIndex((m) => m.trade_date === row.trade_date)
  if (idx >= 0) {
    dailyMoverMemoryStore[idx] = { ...row, updated_at: new Date().toISOString() }
  } else {
    dailyMoverMemoryStore.push({ ...row, updated_at: new Date().toISOString() })
  }
}

export async function getDailyMoversHistory(limit = 30): Promise<DailyMoverRow[]> {
  const maxRows = Math.max(1, Math.min(limit, 365))
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      const res = await pool.request().query(`
        SELECT TOP (${maxRows}) ${DAILY_MOVER_COLUMNS}
        FROM daily_movers
        ORDER BY trade_date DESC
      `)
      return res.recordset as DailyMoverRow[]
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      return db.prepare(`
        SELECT ${DAILY_MOVER_COLUMNS}
        FROM daily_movers
        ORDER BY trade_date DESC
        LIMIT ?
      `).all(maxRows) as DailyMoverRow[]
    }
  }
  return [...dailyMoverMemoryStore]
    .sort((a, b) => (b.trade_date > a.trade_date ? 1 : -1))
    .slice(0, maxRows)
}

export async function getLatestDailyMover(): Promise<DailyMoverRow | null> {
  const rows = await getDailyMoversHistory(1)
  return rows[0] ?? null
}

export async function getDailyMoverByDate(tradeDate: string): Promise<DailyMoverRow | null> {
  const date = tradeDate.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      const res = await pool.request()
        .input('tradeDate', date)
        .query(`SELECT ${DAILY_MOVER_COLUMNS} FROM daily_movers WHERE trade_date = @tradeDate`)
      return (res.recordset[0] as DailyMoverRow) ?? null
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      const row = db.prepare(`SELECT ${DAILY_MOVER_COLUMNS} FROM daily_movers WHERE trade_date = ?`).get(date)
      return (row as DailyMoverRow) ?? null
    }
  }
  return dailyMoverMemoryStore.find((m) => m.trade_date === date) ?? null
}

export async function listDailyMoverDates(limit = 30): Promise<string[]> {
  const maxRows = Math.max(1, Math.min(limit, 365))
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      const res = await pool.request().query(`
        SELECT TOP (${maxRows}) trade_date
        FROM daily_movers
        ORDER BY trade_date DESC
      `)
      return (res.recordset as { trade_date: string }[]).map((r) => r.trade_date)
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      const rows = db.prepare(`
        SELECT trade_date FROM daily_movers ORDER BY trade_date DESC LIMIT ?
      `).all(maxRows) as { trade_date: string }[]
      return rows.map((r) => r.trade_date)
    }
  }
  return [...dailyMoverMemoryStore]
    .sort((a, b) => (b.trade_date > a.trade_date ? 1 : -1))
    .slice(0, maxRows)
    .map((r) => r.trade_date)
}

// ─── Issue #162：API 錯誤、慢回應與 AI 額度耗盡日誌 ─────────────────────────

export type ApiErrorCategory = 'ai_quota' | 'ai_error' | 'slow_api' | 'api_error' | 'rate_limit'
export type ApiErrorActorType = 'guest' | 'user'

export interface ApiErrorLogInput {
  category: ApiErrorCategory
  route: string
  method?: string
  statusCode?: number
  durationMs?: number
  actorType?: ApiErrorActorType
  userId?: number | null
  userEmail?: string | null
  clientIp?: string | null
  userAgent?: string | null
  recovered?: boolean
  errorMessage?: string | null
}

export interface ApiErrorLogRow {
  id: number
  category: ApiErrorCategory
  route: string
  method: string
  status_code: number
  duration_ms: number
  actor_type: ApiErrorActorType
  user_id: number | null
  user_email: string | null
  client_ip: string | null
  user_agent: string | null
  recovered: number
  error_message: string | null
  created_at: string
}

export interface ApiErrorSummary {
  total: number
  aiQuota: number
  aiError: number
  slowApi: number
  apiError: number
  rateLimit: number
}

const API_ERROR_MAX_ROWS = 10_000
const API_ERROR_RETENTION_DAYS = 30

function sanitizeErrorText(msg: string | null | undefined): string | null {
  if (!msg) return null
  return String(msg)
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{12,}|gh[po]_[A-Za-z0-9_-]{12,})\b/g, '***')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
    .slice(0, 500)
}

/** 寫入一筆 API 錯誤／慢請求／AI 額度紀錄（fire-and-forget，失敗不影響主流程）。 */
export async function logApiError(input: ApiErrorLogInput): Promise<void> {
  try {
    await dbExecute(
      `INSERT INTO api_error_logs
        (category, route, method, status_code, duration_ms, actor_type, user_id, user_email, client_ip, user_agent, recovered, error_message)
       VALUES
        (@category, @route, @method, @statusCode, @durationMs, @actorType, @userId, @userEmail, @clientIp, @userAgent, @recovered, @errorMessage)`,
      {
        category: String(input.category).slice(0, 30),
        route: String(input.route || '/').slice(0, 120),
        method: String(input.method || 'GET').toUpperCase().slice(0, 12),
        statusCode: Number.isFinite(input.statusCode) ? Number(input.statusCode) : 500,
        durationMs: Math.max(0, Math.round(Number(input.durationMs || 0))),
        actorType: input.actorType === 'user' ? 'user' : 'guest',
        userId: input.userId ?? null,
        userEmail: input.userEmail ? String(input.userEmail).slice(0, 160) : null,
        clientIp: input.clientIp ? String(input.clientIp).slice(0, 80) : null,
        userAgent: input.userAgent ? String(input.userAgent).slice(0, 80) : null,
        recovered: input.recovered ? 1 : 0,
        errorMessage: sanitizeErrorText(input.errorMessage),
      },
    )

    // 抽樣 5% 機率自動淘汰超過 30 天或超過 10,000 筆的舊資料
    if (Math.random() < 0.05) {
      await pruneOldApiErrorLogs()
    }
  } catch (e) {
    console.error('[DB] logApiError failed:', e)
  }
}

export async function pruneOldApiErrorLogs(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - API_ERROR_RETENTION_DAYS * 86_400_000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ')
    await dbExecute(`DELETE FROM api_error_logs WHERE created_at < @cutoff`, { cutoff })

    const pool = await getAzurePool()
    if (pool) {
      await pool.request().query(
        `DELETE FROM api_error_logs WHERE id NOT IN (SELECT TOP (${API_ERROR_MAX_ROWS}) id FROM api_error_logs ORDER BY id DESC)`,
      )
    } else {
      const db = getSqliteDb()
      if (db) {
        db.prepare(
          `DELETE FROM api_error_logs WHERE id NOT IN (SELECT id FROM api_error_logs ORDER BY id DESC LIMIT ?)`,
        ).run(API_ERROR_MAX_ROWS)
      }
    }
  } catch {
    // 清理失敗不阻斷主流程
  }
}

/** 統計指定遮罩 IP 在近期窗口內（windowMs 毫秒）上報的 CLIENT 錯誤筆數。 */
export async function countRecentClientErrors(maskedIp: string, windowMs: number): Promise<number> {
  const safeWindowMs = Math.max(1, Math.min(86_400_000, Math.round(windowMs)))
  const ip = String(maskedIp || '').slice(0, 80)
  if (!ip) return 0

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      const res = await pool
        .request()
        .input('ip', sql.NVarChar(80), ip)
        .input('windowMs', sql.Int, safeWindowMs)
        .query<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM api_error_logs
           WHERE method = 'CLIENT'
             AND client_ip = @ip
             AND created_at >= DATEADD(millisecond, -@windowMs, GETDATE())`,
        )
      return Number(res.recordset?.[0]?.cnt ?? 0)
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      const offsetSeconds = `-${(safeWindowMs / 1000).toFixed(3)} seconds`
      const row = db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM api_error_logs
           WHERE method = 'CLIENT'
             AND client_ip = ?
             AND created_at >= datetime('now', 'localtime', ?)`,
        )
        .get(ip, offsetSeconds) as { cnt?: number } | undefined
      return Number(row?.cnt ?? 0)
    }
  }
  return 0
}

export async function listApiErrorLogs(opts?: {
  category?: ApiErrorCategory | 'all'
  actorType?: ApiErrorActorType | 'all'
  limit?: number
}): Promise<{ logs: ApiErrorLogRow[]; summary: ApiErrorSummary }> {
  const limit = Math.max(1, Math.min(300, Number(opts?.limit ?? 100)))
  const category = opts?.category && opts.category !== 'all' ? opts.category : null
  const actorType = opts?.actorType && opts.actorType !== 'all' ? opts.actorType : null

  const since24h = new Date(Date.now() - 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
  const summaryRows = await dbQueryAll<{ category: string; cnt: number }>(
    `SELECT category, COUNT(*) AS cnt FROM api_error_logs WHERE created_at >= @since GROUP BY category`,
    { since: since24h },
  ).catch(() => [])

  const summary: ApiErrorSummary = { total: 0, aiQuota: 0, aiError: 0, slowApi: 0, apiError: 0, rateLimit: 0 }
  for (const r of summaryRows) {
    const cnt = Number(r.cnt || 0)
    summary.total += cnt
    if (r.category === 'ai_quota') summary.aiQuota += cnt
    else if (r.category === 'ai_error') summary.aiError += cnt
    else if (r.category === 'slow_api') summary.slowApi += cnt
    else if (r.category === 'api_error') summary.apiError += cnt
    else if (r.category === 'rate_limit') summary.rateLimit += cnt
  }

  const pool = await getAzurePool()
  let logs: ApiErrorLogRow[] = []
  if (pool) {
    const req = pool.request()
    req.input('category', category)
    req.input('actorType', actorType)
    const res = await req.query(`
      SELECT TOP (${limit}) *
      FROM api_error_logs
      WHERE (@category IS NULL OR category = @category)
        AND (@actorType IS NULL OR actor_type = @actorType)
      ORDER BY id DESC
    `)
    logs = (res.recordset as ApiErrorLogRow[]) ?? []
  } else {
    logs = await dbQueryAll<ApiErrorLogRow>(
      `SELECT * FROM api_error_logs
       WHERE (@category IS NULL OR category = @category)
         AND (@actorType IS NULL OR actor_type = @actorType)
       ORDER BY id DESC
       LIMIT @limit`,
      { category, actorType, limit },
    )
  }

  return { logs, summary }
}

// ─── Stock Names 主檔（Issue #190：全站多語系股票名稱） ────────────────────

export interface StockNameRow {
  symbol: string
  name_zh: string | null
  name_en: string | null
  name_ja: string | null
  market: string
  source: string | null
  updated_at: string
}

export interface StockNameUpsertInput {
  symbol: string
  nameZh?: string | null
  nameEn?: string | null
  nameJa?: string | null
  market?: 'TW' | 'US' | string
  source?: string | null
}

function normalizeNameSymbol(symbol: string): string {
  return (symbol ?? '').trim().toUpperCase().replace(/\.(TW|TWO)$/i, '')
}

function cleanStockNameField(val: string | null | undefined, code: string): string | null {
  const t = typeof val === 'string' ? val.trim().replace(/\*+$/, '').trim() : ''
  if (!t || t.toUpperCase() === code) return null
  return t
}

/** 批次寫入或補齊多語系股票名稱（保留既有非空欄位，不以 null 覆蓋） */
export async function upsertStockNames(items: StockNameUpsertInput[]): Promise<number> {
  if (!items.length) return 0
  const now = new Date().toISOString()
  const normalized = new Map<string, {
    symbol: string
    nameZh: string | null
    nameEn: string | null
    nameJa: string | null
    market: string
    source: string | null
  }>()

  for (const item of items) {
    const sym = normalizeNameSymbol(item.symbol)
    if (!sym) continue
    const prev = normalized.get(sym)
    const nameZh = cleanStockNameField(item.nameZh, sym) ?? prev?.nameZh ?? null
    const nameEn = cleanStockNameField(item.nameEn, sym) ?? prev?.nameEn ?? null
    const nameJa = cleanStockNameField(item.nameJa, sym) ?? prev?.nameJa ?? null
    if (!nameZh && !nameEn && !nameJa) continue
    const market = (item.market ?? prev?.market ?? (/^\d/.test(sym) ? 'TW' : 'US')).toUpperCase()
    normalized.set(sym, {
      symbol: sym,
      nameZh,
      nameEn,
      nameJa,
      market,
      source: item.source ?? prev?.source ?? null,
    })
  }

  const rows = [...normalized.values()]
  if (!rows.length) return 0

  const pool = await getAzurePool()
  if (pool) {
    let written = 0
    for (const r of rows) {
      const req = pool.request()
      req.input('symbol', r.symbol)
      req.input('nameZh', r.nameZh)
      req.input('nameEn', r.nameEn)
      req.input('nameJa', r.nameJa)
      req.input('market', r.market)
      req.input('source', r.source)
      req.input('updatedAt', now)
      await req.query(`
        MERGE stock_names AS t
        USING (SELECT @symbol AS symbol) AS s ON t.symbol = s.symbol
        WHEN MATCHED THEN
          UPDATE SET
            name_zh = COALESCE(@nameZh, t.name_zh),
            name_en = COALESCE(@nameEn, t.name_en),
            name_ja = COALESCE(@nameJa, t.name_ja),
            market  = COALESCE(NULLIF(@market, ''), t.market),
            source  = COALESCE(@source, t.source),
            updated_at = @updatedAt
        WHEN NOT MATCHED THEN
          INSERT (symbol, name_zh, name_en, name_ja, market, source, updated_at)
          VALUES (@symbol, @nameZh, @nameEn, @nameJa, @market, @source, @updatedAt);
      `)
      written++
    }
    return written
  }

  const db = getDb()
  if (!db) return 0
  const stmt = db.prepare(`
    INSERT INTO stock_names (symbol, name_zh, name_en, name_ja, market, source, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol) DO UPDATE SET
      name_zh = COALESCE(excluded.name_zh, stock_names.name_zh),
      name_en = COALESCE(excluded.name_en, stock_names.name_en),
      name_ja = COALESCE(excluded.name_ja, stock_names.name_ja),
      market  = COALESCE(NULLIF(excluded.market, ''), stock_names.market),
      source  = COALESCE(excluded.source, stock_names.source),
      updated_at = excluded.updated_at
  `)
  const tx = db.transaction((list: typeof rows) => {
    for (const r of list) {
      stmt.run(r.symbol, r.nameZh, r.nameEn, r.nameJa, r.market, r.source, now)
    }
  })
  tx(rows)
  return rows.length
}

/** 查詢單一標的之多語系名稱（自動 fallback 既有 odd_lot_trades / shareholder_gifts 補齊中文） */
export async function getStockMultilingualName(symbol: string): Promise<{
  symbol: string
  nameZh: string | null
  nameEn: string | null
  nameJa: string | null
  market: string
} | null> {
  const code = normalizeNameSymbol(symbol)
  if (!code) return null
  const row = await dbQueryFirst<StockNameRow>(
    `SELECT symbol, name_zh, name_en, name_ja, market, source, updated_at
     FROM stock_names WHERE symbol = @code`,
    { code },
  ).catch(() => null)

  let nameZh = cleanStockNameField(row?.name_zh, code)
  const nameEn = cleanStockNameField(row?.name_en, code)
  const nameJa = cleanStockNameField(row?.name_ja, code)
  const market = row?.market ?? (/^\d/.test(code) ? 'TW' : 'US')

  if (!nameZh && market === 'TW') {
    nameZh = await getStockNameById(code).catch(() => null)
  }

  if (!row && !nameZh) return null
  return { symbol: code, nameZh, nameEn, nameJa, market }
}

/** 批次查詢多檔標的之多語系名稱（供列表與 API 批次組裝用） */
export async function getStockMultilingualNames(symbols: string[]): Promise<
  Record<string, { symbol: string; nameZh: string | null; nameEn: string | null; nameJa: string | null; market: string }>
> {
  const codes = [...new Set(symbols.map(normalizeNameSymbol).filter(Boolean))]
  const out: Record<string, { symbol: string; nameZh: string | null; nameEn: string | null; nameJa: string | null; market: string }> = {}
  if (!codes.length) return out

  const rows = await Promise.all(codes.map((c) => getStockMultilingualName(c).catch(() => null)))
  for (const r of rows) {
    if (r) out[r.symbol] = r
  }
  return out
}

// ─── 截圖辨識品質埋點 (Issue #333) ───────────────────────────────────────────

export interface RecognitionEventInput {
  userId: number
  method: 'vision' | 'ocr' | 'unknown'
  usedFallback: boolean
  positionsCount: number
  durationMs: number
  outcome: 'success' | 'empty' | 'error'
  errorClass?: string | null
}

export interface RecognitionPathStats {
  method: string
  total: number
  success: number
  empty: number
  error: number
  successRate: number
  shareRate: number
  avgDurationMs: number
}

export interface RecognitionEventStats {
  total: number
  success: number
  empty: number
  error: number
  successRate: number
  emptyRate: number
  errorRate: number
  fallbackRate: number
  avgDurationMs: number
  byMethod: RecognitionPathStats[]
}

/** 寫入單筆截圖辨識結果埋點（best-effort：失敗只記錄警告，絕不阻斷辨識回應）；成功時回傳事件 ID。 */
export async function logRecognitionEvent(input: RecognitionEventInput): Promise<number | null> {
  const errCls = input.errorClass ? String(input.errorClass).slice(0, 80) : null
  const durationMs = Math.max(0, Math.round(input.durationMs))
  const positionsCount = Math.max(0, Math.round(input.positionsCount))
  const usedFallback = input.usedFallback ? 1 : 0

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return null
    try {
      const res = await pool.request()
        .input('uid', sql.Int, input.userId)
        .input('method', sql.NVarChar(16), input.method)
        .input('fb', sql.Bit, usedFallback)
        .input('cnt', sql.Int, positionsCount)
        .input('dur', sql.Int, durationMs)
        .input('outcome', sql.NVarChar(16), input.outcome)
        .input('err', sql.NVarChar(80), errCls)
        .query(`
          INSERT INTO recognition_events
            (user_id, method, used_fallback, positions_count, duration_ms, outcome, error_class)
          OUTPUT INSERTED.id AS id
          VALUES (@uid, @method, @fb, @cnt, @dur, @outcome, @err)
        `)
      const insertedId = res.recordset?.[0]?.id
      return typeof insertedId === 'number' ? insertedId : null
    } catch (e) {
      console.warn('[AzureSQL] logRecognitionEvent failed:', (e as Error)?.message || e)
      return null
    }
  }

  const db = getSqliteDb()
  if (!db) return null
  try {
    const info = db.prepare(`
      INSERT INTO recognition_events
        (user_id, method, used_fallback, positions_count, duration_ms, outcome, error_class)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(input.userId, input.method, usedFallback, positionsCount, durationMs, input.outcome, errCls)
    return typeof info.lastInsertRowid === 'bigint' || typeof info.lastInsertRowid === 'number'
      ? Number(info.lastInsertRowid)
      : null
  } catch (e) {
    console.warn('[SQLite] logRecognitionEvent failed:', (e as Error)?.message || e)
    return null
  }
}

/** 聚合查詢截圖辨識品質指標（總嘗試、成功/空/錯誤率、vision vs ocr 路徑占比與各自成功率）。 */
export async function getRecognitionEventStats(options?: {
  sinceDays?: number
}): Promise<RecognitionEventStats> {
  const days = options?.sinceDays && options.sinceDays > 0 ? Math.round(options.sinceDays) : null
  type AggRow = {
    method: string
    total: number
    success_cnt: number
    empty_cnt: number
    error_cnt: number
    fallback_cnt: number
    sum_dur: number
  }

  let rows: AggRow[] = []
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      const req = pool.request()
      const where = days ? 'WHERE created_at >= DATEADD(day, -@days, GETDATE())' : ''
      if (days) req.input('days', sql.Int, days)
      const res = await req.query(`
        SELECT
          method,
          COUNT(*) AS total,
          SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) AS success_cnt,
          SUM(CASE WHEN outcome = 'empty' THEN 1 ELSE 0 END) AS empty_cnt,
          SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END) AS error_cnt,
          SUM(CASE WHEN used_fallback = 1 THEN 1 ELSE 0 END) AS fallback_cnt,
          SUM(CAST(duration_ms AS BIGINT)) AS sum_dur
        FROM recognition_events
        ${where}
        GROUP BY method
      `)
      rows = (res.recordset || []) as AggRow[]
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      const where = days ? `WHERE created_at >= datetime('now', '-' || ? || ' days', 'localtime')` : ''
      const stmt = db.prepare(`
        SELECT
          method,
          COUNT(*) AS total,
          SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) AS success_cnt,
          SUM(CASE WHEN outcome = 'empty' THEN 1 ELSE 0 END) AS empty_cnt,
          SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END) AS error_cnt,
          SUM(CASE WHEN used_fallback = 1 THEN 1 ELSE 0 END) AS fallback_cnt,
          SUM(duration_ms) AS sum_dur
        FROM recognition_events
        ${where}
        GROUP BY method
      `)
      rows = (days ? stmt.all(days) : stmt.all()) as AggRow[]
    }
  }

  const total = rows.reduce((s, r) => s + Number(r.total || 0), 0)
  const success = rows.reduce((s, r) => s + Number(r.success_cnt || 0), 0)
  const empty = rows.reduce((s, r) => s + Number(r.empty_cnt || 0), 0)
  const error = rows.reduce((s, r) => s + Number(r.error_cnt || 0), 0)
  const fallback = rows.reduce((s, r) => s + Number(r.fallback_cnt || 0), 0)
  const sumDur = rows.reduce((s, r) => s + Number(r.sum_dur || 0), 0)

  const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 10000) / 10000 : 0)

  return {
    total,
    success,
    empty,
    error,
    successRate: rate(success, total),
    emptyRate: rate(empty, total),
    errorRate: rate(error, total),
    fallbackRate: rate(fallback, total),
    avgDurationMs: total > 0 ? Math.round(sumDur / total) : 0,
    byMethod: rows.map((r) => {
      const mTotal = Number(r.total || 0)
      const mSuccess = Number(r.success_cnt || 0)
      return {
        method: r.method,
        total: mTotal,
        success: mSuccess,
        empty: Number(r.empty_cnt || 0),
        error: Number(r.error_cnt || 0),
        successRate: rate(mSuccess, mTotal),
        shareRate: rate(mTotal, total),
        avgDurationMs: mTotal > 0 ? Math.round(Number(r.sum_dur || 0) / mTotal) : 0,
      }
    }),
  }
}

export interface RecognitionFieldEditInput {
  recognitionEventId?: number | null
  userId: number
  method: 'vision' | 'ocr' | 'unknown'
  editedMarket: boolean
  editedSymbol: boolean
  editedSymbolName: boolean
  editedShares: boolean
  editedCost: boolean
  editedCurrentPrice: boolean
  editedAny: boolean
}

export interface RecognitionFieldEditPathStats {
  method: string
  total: number
  anyEdited: number
  anyEditedRate: number
  marketRate: number
  symbolRate: number
  symbolNameRate: number
  sharesRate: number
  costRate: number
  currentPriceRate: number
}

export interface RecognitionFieldEditStats {
  total: number
  anyEdited: number
  anyEditedRate: number
  fieldRates: {
    market: number
    symbol: number
    symbolName: number
    shares: number
    cost: number
    currentPrice: number
  }
  byMethod: RecognitionFieldEditPathStats[]
}

/** 寫入單筆辨識確認存檔的欄位被改旗標（best-effort：失敗不阻斷存檔）。 */
export async function logRecognitionFieldEdit(input: RecognitionFieldEditInput): Promise<void> {
  const eventId = typeof input.recognitionEventId === 'number' && Number.isFinite(input.recognitionEventId)
    ? Math.round(input.recognitionEventId)
    : null
  const b = (v: boolean) => (v ? 1 : 0)

  if (isAzureSql) {
    const pool = await getAzurePool()
    if (!pool) return
    try {
      await pool.request()
        .input('eid', sql.Int, eventId)
        .input('uid', sql.Int, input.userId)
        .input('method', sql.NVarChar(16), input.method)
        .input('em', sql.Bit, b(input.editedMarket))
        .input('es', sql.Bit, b(input.editedSymbol))
        .input('en', sql.Bit, b(input.editedSymbolName))
        .input('esh', sql.Bit, b(input.editedShares))
        .input('ec', sql.Bit, b(input.editedCost))
        .input('ep', sql.Bit, b(input.editedCurrentPrice))
        .input('ea', sql.Bit, b(input.editedAny))
        .query(`
          INSERT INTO recognition_field_edits
            (recognition_event_id, user_id, method, edited_market, edited_symbol, edited_symbol_name, edited_shares, edited_cost, edited_current_price, edited_any)
          VALUES (@eid, @uid, @method, @em, @es, @en, @esh, @ec, @ep, @ea)
        `)
    } catch (e) {
      console.warn('[AzureSQL] logRecognitionFieldEdit failed:', (e as Error)?.message || e)
    }
    return
  }

  const db = getSqliteDb()
  if (!db) return
  try {
    db.prepare(`
      INSERT INTO recognition_field_edits
        (recognition_event_id, user_id, method, edited_market, edited_symbol, edited_symbol_name, edited_shares, edited_cost, edited_current_price, edited_any)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      eventId,
      input.userId,
      input.method,
      b(input.editedMarket),
      b(input.editedSymbol),
      b(input.editedSymbolName),
      b(input.editedShares),
      b(input.editedCost),
      b(input.editedCurrentPrice),
      b(input.editedAny),
    )
  } catch (e) {
    console.warn('[SQLite] logRecognitionFieldEdit failed:', (e as Error)?.message || e)
  }
}

/** 聚合查詢辨識存檔「欄位被改率」（Issue #333 選配項：欄位正確率線上代理指標）。 */
export async function getRecognitionFieldEditStats(options?: {
  sinceDays?: number
}): Promise<RecognitionFieldEditStats> {
  const days = options?.sinceDays && options.sinceDays > 0 ? Math.round(options.sinceDays) : null
  type Row = {
    method: string
    total: number
    any_cnt: number
    market_cnt: number
    symbol_cnt: number
    name_cnt: number
    shares_cnt: number
    cost_cnt: number
    price_cnt: number
  }

  let rows: Row[] = []
  if (isAzureSql) {
    const pool = await getAzurePool()
    if (pool) {
      const req = pool.request()
      const where = days ? 'WHERE created_at >= DATEADD(day, -@days, GETDATE())' : ''
      if (days) req.input('days', sql.Int, days)
      const res = await req.query(`
        SELECT
          method,
          COUNT(*) AS total,
          SUM(CASE WHEN edited_any = 1 THEN 1 ELSE 0 END) AS any_cnt,
          SUM(CASE WHEN edited_market = 1 THEN 1 ELSE 0 END) AS market_cnt,
          SUM(CASE WHEN edited_symbol = 1 THEN 1 ELSE 0 END) AS symbol_cnt,
          SUM(CASE WHEN edited_symbol_name = 1 THEN 1 ELSE 0 END) AS name_cnt,
          SUM(CASE WHEN edited_shares = 1 THEN 1 ELSE 0 END) AS shares_cnt,
          SUM(CASE WHEN edited_cost = 1 THEN 1 ELSE 0 END) AS cost_cnt,
          SUM(CASE WHEN edited_current_price = 1 THEN 1 ELSE 0 END) AS price_cnt
        FROM recognition_field_edits
        ${where}
        GROUP BY method
      `)
      rows = (res.recordset || []) as Row[]
    }
  } else {
    const db = getSqliteDb()
    if (db) {
      const where = days ? `WHERE created_at >= datetime('now', '-' || ? || ' days', 'localtime')` : ''
      const stmt = db.prepare(`
        SELECT
          method,
          COUNT(*) AS total,
          SUM(CASE WHEN edited_any = 1 THEN 1 ELSE 0 END) AS any_cnt,
          SUM(CASE WHEN edited_market = 1 THEN 1 ELSE 0 END) AS market_cnt,
          SUM(CASE WHEN edited_symbol = 1 THEN 1 ELSE 0 END) AS symbol_cnt,
          SUM(CASE WHEN edited_symbol_name = 1 THEN 1 ELSE 0 END) AS name_cnt,
          SUM(CASE WHEN edited_shares = 1 THEN 1 ELSE 0 END) AS shares_cnt,
          SUM(CASE WHEN edited_cost = 1 THEN 1 ELSE 0 END) AS cost_cnt,
          SUM(CASE WHEN edited_current_price = 1 THEN 1 ELSE 0 END) AS price_cnt
        FROM recognition_field_edits
        ${where}
        GROUP BY method
      `)
      rows = (days ? stmt.all(days) : stmt.all()) as Row[]
    }
  }

  const sum = (fn: (r: Row) => number) => rows.reduce((s, r) => s + Number(fn(r) || 0), 0)
  const total = sum((r) => r.total)
  const anyEdited = sum((r) => r.any_cnt)
  const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 10000) / 10000 : 0)

  return {
    total,
    anyEdited,
    anyEditedRate: rate(anyEdited, total),
    fieldRates: {
      market: rate(sum((r) => r.market_cnt), total),
      symbol: rate(sum((r) => r.symbol_cnt), total),
      symbolName: rate(sum((r) => r.name_cnt), total),
      shares: rate(sum((r) => r.shares_cnt), total),
      cost: rate(sum((r) => r.cost_cnt), total),
      currentPrice: rate(sum((r) => r.price_cnt), total),
    },
    byMethod: rows.map((r) => {
      const mTotal = Number(r.total || 0)
      const mAny = Number(r.any_cnt || 0)
      return {
        method: r.method,
        total: mTotal,
        anyEdited: mAny,
        anyEditedRate: rate(mAny, mTotal),
        marketRate: rate(Number(r.market_cnt || 0), mTotal),
        symbolRate: rate(Number(r.symbol_cnt || 0), mTotal),
        symbolNameRate: rate(Number(r.name_cnt || 0), mTotal),
        sharesRate: rate(Number(r.shares_cnt || 0), mTotal),
        costRate: rate(Number(r.cost_cnt || 0), mTotal),
        currentPriceRate: rate(Number(r.price_cnt || 0), mTotal),
      }
    }),
  }
}
