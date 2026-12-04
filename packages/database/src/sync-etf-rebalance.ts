/**
 * Issue #304（提案 #156）：ETF 換股事件種子同步（人工建檔 → etf_rebalance_events）。
 *
 * 用法：
 *   npm run sync:etf-rebalance --workspace=packages/database -- [--dry-run]
 *
 * - 種子資料正本為 etf-rebalance-seed-data.ts（逐筆附指數公司／投信公告出處），
 *   本腳本以 (etf_symbol, effective_date, symbol, action) 冪等 upsert，可重跑。
 * - 後續每輪審核：更新種子檔 → 重跑本腳本（GitHub workflow 手動 dispatch）即完成建檔。
 * - 無排程 cron（規格定稿：自動抓取另案）。
 */
import {
  getAzurePoolPublic,
  migrate,
  upsertEtfRebalanceEvents,
} from './db.js'
import { ETF_REBALANCE_SEED } from './etf-rebalance-seed-data.js'

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const rows = ETF_REBALANCE_SEED
  const rounds = new Set(rows.map((r) => `${r.etfSymbol}|${r.effectiveDate}`))
  console.log(`[etf-rebalance] seed rows=${rows.length} rounds=${rounds.size} dryRun=${dryRun}`)

  if (rows.length === 0) {
    console.error('[etf-rebalance] FATAL: 種子資料為空；中止。')
    process.exit(1)
  }
  for (const r of rows) {
    if (!r.sourceUrl) {
      console.error(`[etf-rebalance] FATAL: 缺 source_url（${r.etfSymbol} ${r.effectiveDate} ${r.symbol} ${r.action}）；無出處不建檔。`)
      process.exit(1)
    }
  }

  if (dryRun) {
    for (const key of [...rounds].sort()) console.log(`[etf-rebalance][dry] round ${key}`)
    console.log('[etf-rebalance][dry] 不寫入 DB。')
    return
  }

  // 防靜默假成功（同 #273 教訓）：有 DATABASE_URL 卻連不上 Azure 就紅燈中止。
  if (process.env.DATABASE_URL) {
    const pool = await getAzurePoolPublic()
    if (!pool) {
      console.error('[etf-rebalance] FATAL: DATABASE_URL 已設定但 Azure SQL 連線失敗（疑 runner IP 不在防火牆名單）；中止，避免寫入記憶體 DB 假成功。')
      process.exit(1)
    }
  }
  await migrate()
  await upsertEtfRebalanceEvents(rows)
  console.log(`[etf-rebalance] done. upserted=${rows.length}`)
}

main().catch((e) => {
  console.error('[etf-rebalance] fatal:', e)
  process.exit(1)
})
