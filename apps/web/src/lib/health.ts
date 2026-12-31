import fs from 'node:fs'
import path from 'node:path'
import { dbQueryFirst, getMarketFocusMeta, getLatestCycleEntryMeta, cleanupMarketFocusLogs, hasDb } from '@stock/database'
import { getLastMarketTradingDay, isTaiwanMarketTradingDay, formatDateIso } from '@/utils/taiwan-calendar'
import { FALLBACK_SUMMARY_PREFIX } from '@/lib/email'
import type { BuildInfo } from '@/lib/deploy-build-check'

export interface HealthIssue {
  code: string
  severity: 'error' | 'warn'
  message: string
}

export interface HealthReport {
  ok: boolean
  /** app 本身是否活著（#299）：無 app 層 error 才為 true；資料新鮮度問題不影響。deploy 把關用。 */
  appOk: boolean
  generatedAt: string
  build: BuildInfo
  total: number
  issues: HealthIssue[]
  checks: Record<string, any>
}

/**
 * 資料新鮮度／內容類 issue codes（#299）：根因在上游資料管線（同步排程、外部來源、內容產生），
 * 不是 app 程序本身故障。此清單內的 error 不影響 `appOk`；其餘 error（db_error／import_error／
 * env_*／各 *_query_error／*_error）一律視為 app 層故障（預設 app 層，保守把關）。
 * 未來新增 health check 時務必同步分類：資料類加進此清單、app 類不加。
 */
export const DATA_FRESHNESS_ISSUE_CODES: ReadonlySet<string> = new Set([
  'mf_empty',
  'mf_null_content',
  'mf_meta_missing',
  'mf_stale',
  'mf_fallback',
  'mf_logs_growing',
  'cycle_entry_missing',
  'cycle_entry_stale',
  'oddlot_empty',
  'oddlot_stale',
  'oddlot_future',
])

/** appOk 純函式（#299，可單測）：不存在 app 層 error 才回傳 true；warn 一律不影響。 */
export function computeAppOk(issues: HealthIssue[]): boolean {
  return !issues.some((i) => i.severity === 'error' && !DATA_FRESHNESS_ISSUE_CODES.has(i.code))
}

/**
 * 解析目前運行中的 build 身分（#148 / #157）：
 * 1. 優先讀取 `BUILD_VERSION` / `GITHUB_SHA` 環境變數；
 * 2. Fallback 讀取 standalone 根目錄 `.build-version`（容忍容器重啟或 env 漂移）；
 * 3. 本機未注入時明確回傳 `'unknown'`，且不影響 `ok` 計算。
 */
export function resolveBuildInfo(cwd: string = process.cwd()): BuildInfo {
  const envVersion = process.env.BUILD_VERSION?.trim() || process.env.GITHUB_SHA?.trim()
  const envBuiltAt = process.env.BUILD_TIME?.trim()
  let fileVersion: string | undefined
  let fileBuiltAt: string | undefined

  if (!envVersion || !envBuiltAt) {
    const candidates = [
      path.resolve(cwd, '.build-version'),
      path.resolve(cwd, 'apps/web/.build-version'),
    ]
    for (const p of candidates) {
      try {
        if (!fs.existsSync(p)) continue
        const raw = fs.readFileSync(p, 'utf8').trim()
        if (!raw) continue
        try {
          const parsed = JSON.parse(raw) as { version?: unknown; builtAt?: unknown }
          if (typeof parsed.version === 'string' && parsed.version.trim()) fileVersion = parsed.version.trim()
          if (typeof parsed.builtAt === 'string' && parsed.builtAt.trim()) fileBuiltAt = parsed.builtAt.trim()
        } catch {
          fileVersion = raw.split(/\r?\n/)[0]?.trim() || undefined
        }
        if (fileVersion) break
      } catch {
        // 讀取失敗忽略，繼續 fallback
      }
    }
  }

  return {
    version: envVersion || fileVersion || 'unknown',
    builtAt: envBuiltAt || fileBuiltAt || new Date().toISOString(),
  }
}

export const MARKET_FOCUS_STALE_MS = 5 * 60 * 60 * 1000
export const CYCLE_ENTRY_STALE_MS = 48 * 60 * 60 * 1000

function toCompact(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

/**
 * odd-lot 盤後零股預期同步完成時間（台灣時間 20:10，以當日分鐘數表示）。
 * 交叉引用 .github/workflows/sync-oddlot.yml:6：cron 宣告 `10 7 * * 1-5`
 * （UTC 07:10 = TW 15:10）；但 GitHub Actions `schedule` 事件常有 4~5 小時
 * 佇列延遲（cf. apps/web/src/lib/arena-scheduler.ts:5），故 de-facto
 * 同步約在 TW 20:10 完成。未來若調整 sync-oddlot.yml 排程，須同步此常數。
 */
export const ODD_LOT_EXPECTED_SYNC_DEADLINE_TW = 20 * 60 + 10

/**
 * 台灣時間現在是否仍處「今日（＝預期交易日）」的 odd-lot 同步預期窗口。
 * TW 20:10（de-facto 同步完成）之前，當日盤後零股尚未同步屬預期現象，
 * 用於將 oddlot 缺失降為 warn；20:10 之後仍缺則維持 error（真警報不吞）。
 * 以 UTC getter 計算（now + 8h 後讀 UTC 欄位），避免本機時區造成雙重偏移。
 * 非當日一律回傳 false（跨日/非交易日不誤放）。
 */
export function beforeOddLotSyncDeadline(nowMs: number, expectedCompact: string): boolean {
  const tw = new Date(nowMs + 8 * 60 * 60 * 1000)
  const y = tw.getUTCFullYear()
  const m = String(tw.getUTCMonth() + 1).padStart(2, '0')
  const d = String(tw.getUTCDate()).padStart(2, '0')
  const compact = `${y}${m}${d}`
  if (compact < expectedCompact) return false
  if (compact > expectedCompact) return false
  return tw.getUTCHours() * 60 + tw.getUTCMinutes() < ODD_LOT_EXPECTED_SYNC_DEADLINE_TW
}

/**
 * Issue #65：odd-lot 最新日期與預期交易日的純比對（可單測）。
 * - 'empty'：尚無資料；'stale'：落後；'future'：超前（錯標籤如休市日，不應發生）；'ok'：一致。
 */
export function classifyOddLotFreshness(
  latest: string | null | undefined,
  expected: string,
): 'empty' | 'stale' | 'future' | 'ok' {
  if (!latest) return 'empty'
  if (latest < expected) return 'stale'
  if (latest > expected) return 'future'
  return 'ok'
}

export async function runHealthChecks(): Promise<HealthReport> {
  const issues: HealthIssue[] = []
  const now = Date.now()
  const checks: Record<string, any> = {}

  // Issue #461：各檢查查詢互不相依，先平行預取，避免 DB 變慢時串行線性放大 health 耗時。
  // allSettled 保留逐項錯誤，各區塊仍依原順序判定與記錄 issue。
  const [mfCountR, mfLatestR, mfNullR, mfMetaR, cycleMetaR, oddLotR, dbR, mfLogsTotalR, aiEngineR] =
    await Promise.allSettled([
      dbQueryFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM market_focus'),
      dbQueryFirst<{ d: string | null }>('SELECT MAX(published_at) AS d FROM market_focus'),
      dbQueryFirst<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM market_focus WHERE content IS NULL OR content = ''",
      ),
      getMarketFocusMeta(),
      getLatestCycleEntryMeta(),
      dbQueryFirst<{ d: string | null }>('SELECT MAX(date) AS d FROM odd_lot_trades'),
      dbQueryFirst<{ ok: number }>('SELECT 1 AS ok'),
      dbQueryFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM market_focus_logs'),
      import('@stock/ai-engine'),
    ])
  const unwrap = <T,>(r: PromiseSettledResult<T>): T => {
    if (r.status === 'rejected') throw r.reason
    return r.value
  }

  // ── market_focus 資料 ──────────────────────────────────────────
  try {
    const count = unwrap(mfCountR)
    const latest = unwrap(mfLatestR)
    const nullContent = unwrap(mfNullR)
    checks.marketFocus = {
      count: count?.cnt ?? 0,
      latestPublishedAt: latest?.d ?? null,
      nullContentCount: nullContent?.cnt ?? 0,
    }

    if (!(count?.cnt)) {
      issues.push({ code: 'mf_empty', severity: 'error', message: 'market_focus 完全沒有資料' })
    } else if ((nullContent?.cnt ?? 0) > Math.ceil((count?.cnt ?? 0) / 2)) {
      issues.push({
        code: 'mf_null_content',
        severity: 'error',
        message: `market_focus 有 ${nullContent?.cnt ?? 0}/${count?.cnt ?? 0} 則內容為空(抓取失敗)`,
      })
    }
  } catch (e: any) {
    issues.push({ code: 'mf_query_error', severity: 'error', message: `market_focus 查詢失敗: ${e.message}` })
  }

  // ── market_focus_meta 鮮度 ─────────────────────────────────────
  try {
    const meta = unwrap(mfMetaR)
    checks.marketFocusMeta = {
      exists: !!meta?.summary,
      generatedAt: meta?.generated_at ?? null,
      isFallback: !!meta?.summary && meta.summary.startsWith(FALLBACK_SUMMARY_PREFIX),
    }
    const ts = meta?.generated_at ? new Date(meta.generated_at).getTime() : NaN
    if (!meta?.summary) {
      issues.push({ code: 'mf_meta_missing', severity: 'error', message: 'market_focus_meta 沒有內容(從未成功產生?每日總覽會寄信失敗)' })
    } else if (Number.isNaN(ts) || now - ts > MARKET_FOCUS_STALE_MS) {
      issues.push({
        code: 'mf_stale',
        severity: 'warn',
        message: `market_focus 資料更新於 ${meta.generated_at}（已超過 5 小時未刷新；夜間或非交易時段屬正常現象，可手動刷新或等待定期排程）`,
      })
    } else if (meta.summary.startsWith(FALLBACK_SUMMARY_PREFIX)) {
      issues.push({ code: 'mf_fallback', severity: 'warn', message: '每日總覽正在使用標題拼接 fallback(LLM 主/備援皆失敗)' })
    }
  } catch (e: any) {
    issues.push({ code: 'mf_meta_error', severity: 'error', message: `market_focus_meta 查詢失敗: ${e.message}` })
  }

  // ── cycle_entry 資料鮮度 ────────────────────────────────────────
  try {
    const meta = unwrap(cycleMetaR)
    checks.cycleEntry = {
      exists: !!meta?.editionDate,
      editionDate: meta?.editionDate ?? null,
      generatedAt: meta?.generatedAt ?? null,
      signalCount: meta?.signalCount ?? 0,
    }
    const ts = meta?.generatedAt ? new Date(meta.generatedAt).getTime() : NaN
    if (!meta?.editionDate) {
      issues.push({ code: 'cycle_entry_missing', severity: 'error', message: 'cycle_entry 從未產出版次(掃描未執行過?)' })
    } else if (Number.isNaN(ts) || now - ts > CYCLE_ENTRY_STALE_MS) {
      issues.push({
        code: 'cycle_entry_stale',
        severity: 'warn',
        message: `cycle_entry 最新版次 ${meta.editionDate} 更新於 ${meta.generatedAt}（已超過 48 小時未刷新；週末或非交易時段屬正常現象）`,
      })
    }
  } catch (e: any) {
    issues.push({ code: 'cycle_entry_error', severity: 'error', message: `cycle_entry 查詢失敗: ${e.message}` })
  }

  // ── odd_lot 最新交易日 ─────────────────────────────────────────
  try {
    const lastTradingDay = getLastMarketTradingDay()
    const expected = toCompact(lastTradingDay)
    const row = unwrap(oddLotR)
    checks.oddLot = { latestDate: row?.d ?? null, expectedDate: expected, expectedIso: formatDateIso(lastTradingDay) }
    if (!row?.d) {
      const pending = beforeOddLotSyncDeadline(now, expected)
      issues.push({
        code: 'oddlot_empty',
        severity: pending ? 'warn' : 'error',
        message: pending
          ? `odd_lot_trades 尚無資料（TW 15:30~20:10 屬預期，盤後零股同步中）`
          : 'odd_lot_trades 完全沒有資料',
      })
    } else if (classifyOddLotFreshness(row.d, expected) === 'stale') {
      const pending = beforeOddLotSyncDeadline(now, expected)
      issues.push({
        code: 'oddlot_stale',
        severity: pending ? 'warn' : 'error',
        message: pending
          ? `odd_lot 最新交易日 ${row.d}，今日 ${expected} 收盤資料尚未公布（TW 15:30~20:10 屬預期，盤後零股同步中）`
          : `odd_lot 最新交易日 ${row.d} 早於最近交易日 ${expected}`,
      })
    } else if (classifyOddLotFreshness(row.d, expected) === 'future') {
      // Issue #65：latestDate 超前預期交易日即錯標籤（如休市日 20261009），屬 error 且不受同步窗口降級。
      issues.push({
        code: 'oddlot_future',
        severity: 'error',
        message: `odd_lot 最新交易日 ${row.d} 晚於最近交易日 ${expected}（疑似日期錯標籤或休市日誤寫入）`,
      })
    }
  } catch (e: any) {
    issues.push({ code: 'oddlot_error', severity: 'error', message: `odd_lot 查詢失敗: ${e.message}` })
  }

  // ── 資料庫連線 ─────────────────────────────────────────────────
  try {
    const dbRow = unwrap(dbR)
    if (dbRow?.ok !== 1 || !hasDb()) {
      throw new Error('資料庫查詢未回傳預期結果（可能已退回記憶體兜底）')
    }
    checks.db = { ok: true }
  } catch (e: any) {
    checks.db = { ok: false, error: e.message }
    issues.push({ code: 'db_error', severity: 'error', message: `資料庫連線失敗: ${e.message}` })
  }

  // ── market_focus_logs 維護（保留最新 7 天）──────────────────────
  // 由現有 health 排程（每 4 小時＋每日完整覆盤）代跑，超過 7 天的日誌定期刪除。
  try {
    const total = unwrap(mfLogsTotalR)?.cnt ?? 0
    const pruned = await cleanupMarketFocusLogs(7)
    const remaining = Math.max(0, total - pruned)
    checks.marketFocusLogs = { total, pruned, remaining, retentionDays: 7 }
    if (remaining > 5000) {
      issues.push({ code: 'mf_logs_growing', severity: 'warn', message: `market_focus_logs 仍有 ${remaining} 筆（保留上限設定 7 天，可能清理未生效）` })
    }
  } catch (e: any) {
    issues.push({ code: 'mf_logs_error', severity: 'error', message: `market_focus_logs 維護失敗: ${e.message}` })
  }

  // ── 核心套件 import ────────────────────────────────────────────
  try {
    unwrap(aiEngineR)
    checks.imports = { aiEngine: true }
  } catch (e: any) {
    checks.imports = { aiEngine: false, error: e.message }
    issues.push({ code: 'import_error', severity: 'error', message: `ai-engine 載入失敗: ${e.message}` })
  }

  // ── 關鍵環境變數 ───────────────────────────────────────────────
  const envChecks: Record<string, boolean> = {}
  envChecks.OPENAI_API_KEY = !!process.env.OPENAI_API_KEY
  envChecks.GOOGLE_GENERATIVE_AI_API_KEY = !!process.env.GOOGLE_GENERATIVE_AI_API_KEY
  envChecks.FALLBACK2_QUICK_LLM_API_KEY = !!(process.env.FALLBACK2_QUICK_LLM_API_KEY || process.env.FALLBACK_QUICK_LLM_API_KEY)
  envChecks.AUTH_SECRET = !!process.env.AUTH_SECRET
  envChecks.SYNC_TOKEN = !!process.env.SYNC_TOKEN
  envChecks.DATABASE_URL_OR_PATH =
    process.env.NODE_ENV === 'production'
      ? !!(process.env.DATABASE_URL || process.env.DATABASE_PATH)
      : true
  checks.env = envChecks
  for (const [name, ok] of Object.entries(envChecks)) {
    if (!ok) issues.push({ code: `env_${name.toLowerCase()}`, severity: 'error', message: `環境變數 ${name} 未設定` })
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    appOk: computeAppOk(issues),
    generatedAt: new Date().toISOString(),
    build: resolveBuildInfo(),
    total: issues.length,
    issues,
    checks,
  }
}

/**
 * 單次 repair 最多回補的交易日數（Issue #302）：避免逐日呼叫 refresh
 * 超過 health-report 呼叫端（curl --max-time 300）的時間上限；
 * 未補完者由下一次 repair 依新的 latestDate 續補（計畫每次依當下報告重算）。
 */
export const ODD_LOT_REPAIR_MAX_DATES = 5

function parseCompactDate(compact: string): Date | null {
  if (!/^\d{8}$/.test(compact)) return null
  const d = new Date(Number(compact.slice(0, 4)), Number(compact.slice(4, 6)) - 1, Number(compact.slice(6, 8)))
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * Issue #302：odd-lot 自癒計畫（純函式，可單測）——回傳 repair 應逐日回補的
 * 交易日（YYYYMMDD，升序），空陣列表示不需（或尚不可）修復。
 *
 * 日期判定全部重用既有邏輯，不另立第二套：
 * - 基準直接讀 runHealthChecks 已算好的 checks.oddLot（latestDate／expectedDate）；
 * - 落後判定用 classifyOddLotFreshness（'ok'／'future' 不處理：future 是日期
 *   錯標籤問題，屬 admin repair 範圍，refresh 回補無效）；
 * - 區間 (latestDate, expectedDate] 內的交易日以 isTaiwanMarketTradingDay 列舉；
 * - expectedDate 仍在「預期同步窗口」（beforeOddLotSyncDeadline）時，今日資料
 *   尚未到期 → 剔除 expectedDate 本人、只補更早的缺失日（交回 sync-oddlot
 *   排程）；絕不抓 expectedDate 之後的日期。
 * - latestDate 為 null（全空）→ 只補 expectedDate 一天；
 * - 單次上限 ODD_LOT_REPAIR_MAX_DATES 日（升序取最早者先補）。
 *
 * 背景：舊版 repair 呼叫 refresh 不帶 date，refresh 以「今日」推導目標日，
 * 跨日後缺失的前一交易日永遠不會被回補（#298 旁支發現）。
 */
export function planOddLotRepairDates(current: HealthReport, nowMs: number = Date.now()): string[] {
  const odd = current.checks?.oddLot as { latestDate?: string | null; expectedDate?: string } | undefined
  const expected = odd?.expectedDate
  if (!expected || !parseCompactDate(expected)) return []
  const latest = odd?.latestDate ?? null
  const freshness = classifyOddLotFreshness(latest, expected)
  if (freshness === 'ok' || freshness === 'future') return []

  let candidates: string[]
  if (!latest) {
    candidates = [expected]
  } else {
    const start = parseCompactDate(latest)
    const end = parseCompactDate(expected)
    if (!start || !end) return []
    candidates = []
    const cursor = new Date(start)
    // 安全上限：最多掃 31 個日曆日，避免異常輸入造成過長迴圈。
    for (let i = 0; i < 31 && cursor < end; i++) {
      cursor.setDate(cursor.getDate() + 1)
      if (isTaiwanMarketTradingDay(cursor)) candidates.push(toCompact(cursor))
    }
  }

  // 今日（= expectedDate）資料尚未到期：不嘗試抓取，交回排程。
  if (beforeOddLotSyncDeadline(nowMs, expected)) {
    candidates = candidates.filter((d) => d !== expected)
  }
  return candidates.slice(0, ODD_LOT_REPAIR_MAX_DATES)
}

/**
 * odd-lot 是否需要（且已可）自癒（Issue #302）：以 planOddLotRepairDates 非空為準。
 * 舊版另要求「今日為交易日」，使跨日／週末時缺失的前一交易日永遠無法回補；
 * 新版由計畫函式統一判定（未到期資料會被剔除，計畫為空即不修）。
 */
export function shouldRepairOddLot(current: HealthReport, nowMs: number = Date.now()): boolean {
  return planOddLotRepairDates(current, nowMs).length > 0
}