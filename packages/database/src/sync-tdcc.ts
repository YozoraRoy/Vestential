/**
 * Issue #292：集保股權分散週快照同步（TDCC OpenData → tdcc_weekly_distribution）。
 *
 * 用法：
 *   npm run sync:tdcc --workspace=packages/database -- [--dry-run] [--file=<csv 路徑>] [--symbol=2330,00878]
 *
 * - TDCC OpenData「集保戶股權分散表」每期僅含最新一週、無歷史查詢，
 *   故以本排程逐週存檔累積（規格 #291 調整後設計）。
 * - 預設抓官方 CSV，萃取站上個股頁宇宙 230 檔、分級 1–15（16 差異數調整／
 *   17 合計於匯入時排除），以 (symbol, data_date, level) 冪等 upsert。
 * - --file 改讀本地 CSV（種子匯入：seed/tdcc-20261127.csv 為 2026-11-27 那週）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  getAzurePoolPublic,
  migrate,
  upsertTdccWeeklyDistribution,
  type TdccWeeklyDistributionInput,
} from './db.js'

export const TDCC_CSV_URL = 'https://opendata.tdcc.com.tw/getOD.ashx?id=1-5'

/**
 * 存檔宇宙＝個股頁 230 檔（#234）。清單正本在 apps/web/src/lib/seo-symbols.ts
 * 的 SEO_ALL_SYMBOLS；packages/database 無法反向 import web lib，故在此鏡像，
 * 複核個股頁清單時須同步更新本表。
 */
export const TDCC_TARGET_SYMBOLS: string[] = [
  '2330', '2454', '2317', '2308', '3711', '1303', '2881', '2882', '2383', '2891',
  '2412', '3017', '2408', '3037', '2303', '2382', '6669', '2345', '2885', '2887',
  '6505', '2327', '3653', '3443', '2059', '2886', '2884', '2880', '2357', '7769',
  '3008', '3231', '2603', '2368', '2344', '2395', '2890', '2883', '6446', '2892',
  '2360', '8046', '2301', '3045', '1216', '4958', '5880', '1301', '1326', '2379',
  '4904', '3665', '3661', '2207', '2801', '3189', '2002', '3481', '3034', '2615',
  '2618', '3044', '5876', '6770', '2313', '2449', '3036', '4938', '2912', '1590',
  '2409', '2376', '2609', '1101', '2404', '1519', '1802', '3533', '5871', '2834',
  '6239', '6213', '2356', '910322', '6139', '2633', '1504', '3702', '2610', '1402',
  '2337', '6415', '1605', '6515', '2347', '6805', '2324', '1102', '2027', '6526',
  '2377', '2492', '6789', '1560', '2474', '2451', '2049', '8464', '6285', '1476',
  '2812', '6919', '6531', '2105', '8996', '7750', '3406', '2838', '1503', '3706',
  '5269', '6442', '5434', '2353', '2542', '6196', '3532', '2855', '6691', '2385',
  '6257', '9904', '1229', '9945', '1513', '2466', '7799', '2354', '9105', '2637',
  '6409', '3023', '1717', '3026', '3005', '8210', '3006', '2645', '2006', '2597',
  '2845', '6005', '2923', '6781', '2455', '1477', '3167', '2441', '2606', '2646',
  '2915', '9933', '2371', '8454', '6944', '9910', '6278', '2889', '3030', '8150',
  '5522', '9917', '2850', '2206', '7610', '6214', '2258', '6414', '6949', '2634',
  '3035', '1210', '3042', '8112', '3450', '3715', '2540', '8021', '2539', '6271',
  '8039', '2467', '4919', '1907', '1773', '2352', '9941', '1319', '6191', '2504',
  '0050', '0056', '006208', '00878', '00919', '00929', '00713', '00940', '00939', '00881',
  '00692', '00922', '00923', '00850', '00918', '00927', '00935', '00947', '00981A', '00991A',
  '00982A', '009816', '0052', '00830', '00662', '00646', '00891', '00892', '00934', '00936',
]

const TARGET_SET = new Set(TDCC_TARGET_SYMBOLS)

/** TDCC 代號欄為定寬格式（如 `2330  `），trim＋大寫正規化。 */
export function normalizeTdccSymbol(raw: string): string {
  return raw.trim().toUpperCase()
}

/** `20261127` → `2026-11-27`。 */
export function tdccDateToIso(yyyymmdd: string): string {
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`
}

export interface ParsedTdccCsv {
  dataDate: string | null
  rows: TdccWeeklyDistributionInput[]
}

/** 解析 TDCC 股權分散 CSV（全市場），只保留目標宇宙與分級 1–15。 */
export function parseTdccCsv(text: string, symbols: Set<string> = TARGET_SET): ParsedTdccCsv {
  const clean = text.replace(/^\uFEFF/, '')
  const rows: TdccWeeklyDistributionInput[] = []
  let dataDate: string | null = null
  for (const line of clean.split(/\r?\n/)) {
    if (!line || line.startsWith('資料日期')) continue
    const parts = line.split(',')
    if (parts.length < 6) continue
    const symbol = normalizeTdccSymbol(parts[1] ?? '')
    if (!symbols.has(symbol)) continue
    const level = Number(parts[2])
    if (!Number.isInteger(level) || level < 1 || level > 15) continue
    const people = Number(parts[3])
    const shares = Number(parts[4])
    const ratioPct = Number(parts[5])
    if (![people, shares, ratioPct].every(Number.isFinite)) continue
    const iso = tdccDateToIso((parts[0] ?? '').trim())
    if (!dataDate) dataDate = iso
    rows.push({ symbol, dataDate: iso, level, people, shares, ratioPct })
  }
  return { dataDate, rows }
}

function parseArgs(argv: string[]) {
  let dryRun = false
  let file: string | null = null
  const symbols: string[] = []
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true
    if (arg.startsWith('--file=')) file = arg.slice('--file='.length)
    if (arg.startsWith('--symbol='))
      for (const s of arg.slice('--symbol='.length).split(',')) if (s.trim()) symbols.push(s.trim().toUpperCase())
  }
  return { dryRun, file, symbols }
}

/** --file 路徑以 cwd 為準找不到時，退回相對 packages/database 根目錄解析（npm workspace 執行時 cwd 即該目錄，自 repo 根目錄手跑也能通）。 */
function resolveInputFile(file: string): string {
  if (existsSync(file)) return file
  const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  for (const cand of [join(pkgRoot, file), join(pkgRoot, file.replace(/^packages\/database\//, ''))]) {
    if (existsSync(cand)) return cand
  }
  return file
}

async function loadCsvText(file: string | null): Promise<string> {
  if (file) return readFileSync(resolveInputFile(file), 'utf-8')
  const res = await fetch(TDCC_CSV_URL, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`TDCC CSV 下載失敗: HTTP ${res.status}`)
  return res.text()
}

async function main() {
  const { dryRun, file, symbols } = parseArgs(process.argv.slice(2))
  const symbolSet = symbols.length ? new Set(symbols) : TARGET_SET
  console.log(`[tdcc] source=${file ?? TDCC_CSV_URL} symbols=${symbolSet.size} dryRun=${dryRun}`)

  const text = await loadCsvText(file)
  const { dataDate, rows } = parseTdccCsv(text, symbolSet)
  if (!dataDate || rows.length === 0) {
    console.error('[tdcc] FATAL: CSV 解析後無任何目標列（代號或格式可能已變更）；中止。')
    process.exit(1)
  }
  const symbolCount = new Set(rows.map(r => r.symbol)).size
  console.log(`[tdcc] dataDate=${dataDate} rows=${rows.length} symbols=${symbolCount}`)

  if (dryRun) {
    const sample = rows.find(r => r.symbol === '2330' && r.level === 15)
    if (sample) console.log(`[tdcc][dry] 2330 分級15（千張大戶）: people=${sample.people} ratio=${sample.ratioPct}%`)
    console.log('[tdcc][dry] 不寫入 DB。')
    return
  }

  // 防靜默假成功（同 #273 教訓）：有 DATABASE_URL 卻連不上 Azure 就紅燈中止。
  if (process.env.DATABASE_URL) {
    const pool = await getAzurePoolPublic()
    if (!pool) {
      console.error('[tdcc] FATAL: DATABASE_URL 已設定但 Azure SQL 連線失敗（疑 runner IP 不在防火牆名單）；中止，避免寫入記憶體 DB 假成功。')
      process.exit(1)
    }
  }
  await migrate()
  await upsertTdccWeeklyDistribution(rows)
  console.log(`[tdcc] done. upserted=${rows.length} dataDate=${dataDate}`)
}

main().catch(e => {
  console.error('[tdcc] fatal:', e)
  process.exit(1)
})
