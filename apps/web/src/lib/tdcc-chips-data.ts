/**
 * 集保籌碼雷達（Issue #292）資料組裝：
 * 歷史週讀快照庫（tdcc_weekly_distribution，sync-tdcc 排程逐週存檔），
 * 最新週若快照庫尚無，則讀 TDCC 官方即時 CSV 補上（程序內快取 1 小時，
 * 沿 chip-radar 的讀時快取模式）。全部 best-effort：任一來源失敗只讓
 * 該來源缺席，兩邊皆空才回空結果，不拋錯。
 */
import { getTdccWeeklyDistribution } from '@stock/database'
import {
  analyzeTdccChips,
  parseTdccCsvForSymbol,
  type TdccAnalysisResult,
  type TdccRawRecord,
} from '@/lib/tdcc-chips'

const TDCC_CSV_URL = 'https://opendata.tdcc.com.tw/getOD.ashx?id=1-5'
const LIVE_FETCH_TIMEOUT_MS = 20_000
/** 即時 CSV 程序內快取 TTL（TDCC 每週才更新一次，1 小時綽綽有餘）。 */
const LIVE_CACHE_TTL_MS = 60 * 60 * 1000

let liveCache: { fetchedAt: number; text: string } | null = null

async function fetchLiveCsvText(): Promise<string | null> {
  if (liveCache && Date.now() - liveCache.fetchedAt < LIVE_CACHE_TTL_MS) return liveCache.text
  try {
    const res = await fetch(TDCC_CSV_URL, { signal: AbortSignal.timeout(LIVE_FETCH_TIMEOUT_MS) })
    if (!res.ok) return liveCache?.text ?? null
    const text = await res.text()
    liveCache = { fetchedAt: Date.now(), text }
    return text
  } catch {
    return liveCache?.text ?? null
  }
}

export async function getTdccChips(symbol: string, weeks: number): Promise<TdccAnalysisResult> {
  const byDate = new Map<string, TdccRawRecord[]>()

  const dbRows = await getTdccWeeklyDistribution(symbol, weeks).catch(() => [])
  for (const r of dbRows) {
    const rec: TdccRawRecord = {
      dataDate: r.data_date,
      level: r.level,
      people: r.people,
      shares: r.shares,
      ratioPct: r.ratio_pct,
    }
    const arr = byDate.get(rec.dataDate)
    if (arr) arr.push(rec)
    else byDate.set(rec.dataDate, [rec])
  }

  // 最新週補位：即時 CSV 的資料週若不在快照庫中，整週併入（不覆蓋快照庫既有週）。
  const liveText = await fetchLiveCsvText().catch(() => null)
  if (liveText) {
    const liveRecords = parseTdccCsvForSymbol(liveText, symbol)
    if (liveRecords.length > 0) {
      const liveDate = liveRecords[0]!.dataDate
      if (!byDate.has(liveDate)) byDate.set(liveDate, liveRecords)
    }
  }

  const records = [...byDate.values()].flat()
  return analyzeTdccChips(symbol, records, weeks)
}
