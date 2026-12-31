import { describe, it, expect } from 'vitest'
import { beforeOddLotSyncDeadline, classifyOddLotFreshness, computeAppOk, DATA_FRESHNESS_ISSUE_CODES, ODD_LOT_EXPECTED_SYNC_DEADLINE_TW, ODD_LOT_REPAIR_MAX_DATES, planOddLotRepairDates, resolveBuildInfo, shouldRepairOddLot, type HealthReport } from './health'

/** 以「台灣時間牆鐘」建構 UTC ms（TW = UTC+8，台灣無日光節約，偏移恆為 8h）。 */
function twMs(year: number, month: number, day: number, hour: number, minute: number): number {
  return Date.UTC(year, month - 1, day, hour - 8, minute)
}

describe('ODD_LOT_EXPECTED_SYNC_DEADLINE_TW', () => {
  it('定義為 TW 20:10（當日分鐘數 1210）', () => {
    expect(ODD_LOT_EXPECTED_SYNC_DEADLINE_TW).toBe(20 * 60 + 10)
  })
})

describe('beforeOddLotSyncDeadline｜窗口一：交易日收盤前（00:00~15:30 TW）維持 warn', () => {
  it('15:30 前 → 屬預期（pending=true）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 10, 0), '20260915')).toBe(true)
  })
  it('15:30 整點 → 仍在窗口內（pending=true）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 15, 30), '20260915')).toBe(true)
  })
})

describe('beforeOddLotSyncDeadline｜窗口二：交易日 15:30~20:10 TW 降 warn', () => {
  it('16:00 → 屬預期（pending=true）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 16, 0), '20260915')).toBe(true)
  })
  it('19:59 → 屬預期（pending=true）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 19, 59), '20260915')).toBe(true)
  })
  it('20:09 → 屬預期（pending=true）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 20, 9), '20260915')).toBe(true)
  })
})

describe('beforeOddLotSyncDeadline｜窗口三：交易日 20:10 TW 之後仍缺維持 error', () => {
  it('20:10 整點 → 窗口關閉（pending=false → error）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 20, 10), '20260915')).toBe(false)
  })
  it('20:30 → 非預期（pending=false → error）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 20, 30), '20260915')).toBe(false)
  })
  it('23:59 → 非預期（pending=false → error）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 23, 59), '20260915')).toBe(false)
  })
})

describe('beforeOddLotSyncDeadline｜跨日／非交易日不誤放', () => {
  it('週一早上、預期為上週五 → false（error）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 14, 9, 0), '20260911')).toBe(false)
  })
  it('週日、預期為上週五 → false（error）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 13, 12, 0), '20260911')).toBe(false)
  })
  it('週五 20:10 前、預期為當日 → true（warn）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 11, 16, 0), '20260911')).toBe(true)
  })
  it('週五 21:00 仍缺 → false（error）', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 11, 21, 0), '20260911')).toBe(false)
  })
  it('凌晨跨日邊界：TW 00:30（UTC 前一日 16:30）仍屬當日窗口 → true', () => {
    expect(beforeOddLotSyncDeadline(twMs(2026, 9, 15, 0, 30), '20260915')).toBe(true)
  })
})

describe('classifyOddLotFreshness｜Issue #65 最新日期不得超前預期交易日', () => {
  it('一致 → ok', () => {
    expect(classifyOddLotFreshness('20261008', '20261008')).toBe('ok')
  })
  it('落後 → stale', () => {
    expect(classifyOddLotFreshness('20261007', '20261008')).toBe('stale')
  })
  it('超前（休市日錯標籤如 20261009）→ future', () => {
    expect(classifyOddLotFreshness('20261009', '20261008')).toBe('future')
  })
  it('無資料 → empty', () => {
    expect(classifyOddLotFreshness(null, '20261008')).toBe('empty')
    expect(classifyOddLotFreshness(undefined, '20261008')).toBe('empty')
  })
})

describe('resolveBuildInfo (#157)', () => {
  it('未注入 env 且無 .build-version 檔時，version 回傳 unknown 且不拋錯', () => {
    const prevBuild = process.env.BUILD_VERSION
    const prevSha = process.env.GITHUB_SHA
    const prevTime = process.env.BUILD_TIME
    delete process.env.BUILD_VERSION
    delete process.env.GITHUB_SHA
    delete process.env.BUILD_TIME
    try {
      const info = resolveBuildInfo('C:/non-existent-dir-for-test')
      expect(info.version).toBe('unknown')
      expect(typeof info.builtAt).toBe('string')
      expect(info.builtAt.length).toBeGreaterThan(0)
    } finally {
      if (prevBuild !== undefined) process.env.BUILD_VERSION = prevBuild
      if (prevSha !== undefined) process.env.GITHUB_SHA = prevSha
      if (prevTime !== undefined) process.env.BUILD_TIME = prevTime
    }
  })

  it('注入 BUILD_VERSION 與 BUILD_TIME 時回傳對應值', () => {
    const prevBuild = process.env.BUILD_VERSION
    const prevTime = process.env.BUILD_TIME
    process.env.BUILD_VERSION = 'sha-test-123'
    process.env.BUILD_TIME = '2026-11-24T06:00:00Z'
    try {
      const info = resolveBuildInfo('C:/non-existent-dir-for-test')
      expect(info).toEqual({ version: 'sha-test-123', builtAt: '2026-11-24T06:00:00Z' })
    } finally {
      if (prevBuild !== undefined) process.env.BUILD_VERSION = prevBuild
      else delete process.env.BUILD_VERSION
      if (prevTime !== undefined) process.env.BUILD_TIME = prevTime
      else delete process.env.BUILD_TIME
    }
  })
})
describe('computeAppOk（#299 資料新鮮度不綁架 deploy 把關）', () => {
  it('無 issue 或只有 warn 時回傳 true', () => {
    expect(computeAppOk([])).toBe(true)
    expect(computeAppOk([{ code: 'mf_stale', severity: 'warn', message: '' }])).toBe(true)
    expect(computeAppOk([{ code: 'oddlot_stale', severity: 'warn', message: '' }])).toBe(true)
  })

  it('只有資料類 error 時仍回傳 true', () => {
    expect(computeAppOk([{ code: 'oddlot_stale', severity: 'error', message: '' }])).toBe(true)
    expect(computeAppOk([{ code: 'mf_empty', severity: 'error', message: '' }])).toBe(true)
    expect(computeAppOk([{ code: 'cycle_entry_missing', severity: 'error', message: '' }])).toBe(true)
    expect(
      computeAppOk([
        { code: 'oddlot_stale', severity: 'error', message: '' },
        { code: 'mf_meta_missing', severity: 'error', message: '' },
      ]),
    ).toBe(true)
  })

  it('任一 app 層 error 時回傳 false', () => {
    expect(computeAppOk([{ code: 'db_error', severity: 'error', message: '' }])).toBe(false)
    expect(computeAppOk([{ code: 'import_error', severity: 'error', message: '' }])).toBe(false)
    expect(computeAppOk([{ code: 'env_sync_token', severity: 'error', message: '' }])).toBe(false)
    expect(computeAppOk([{ code: 'mf_query_error', severity: 'error', message: '' }])).toBe(false)
    expect(
      computeAppOk([
        { code: 'oddlot_stale', severity: 'error', message: '' },
        { code: 'db_error', severity: 'error', message: '' },
      ]),
    ).toBe(false)
  })

  it('資料類清單涵蓋 health.ts 現行全部資料類 codes', () => {
    for (const code of ['mf_empty', 'mf_null_content', 'mf_meta_missing', 'mf_stale', 'mf_fallback', 'mf_logs_growing', 'cycle_entry_missing', 'cycle_entry_stale', 'oddlot_empty', 'oddlot_stale', 'oddlot_future']) {
      expect(DATA_FRESHNESS_ISSUE_CODES.has(code)).toBe(true)
    }
  })
})

/** 只帶 oddLot check 的最小 HealthReport（planOddLotRepairDates 只讀 checks.oddLot）。 */
function reportWithOddLot(latestDate: string | null, expectedDate: string): HealthReport {
  return {
    ok: false,
    appOk: true,
    generatedAt: '2026-12-04T00:00:00.000Z',
    build: { version: 'test', builtAt: '2026-12-04T00:00:00.000Z' },
    total: 0,
    issues: [],
    checks: { oddLot: { latestDate, expectedDate } },
  }
}

// 2026-12 月曆：12/01 二、12/02 三、12/03 四、12/04 五、12/05 六、12/06 日、12/07 一、12/08 二
describe('planOddLotRepairDates（#302 repair 逐日回補缺失交易日）', () => {
  it('① 落後一日、同步窗口已關閉 → 以 expectedDate 為目標', () => {
    const report = reportWithOddLot('20261203', '20261204')
    const now = twMs(2026, 12, 4, 21, 0) // 週五 21:00 TW（20:10 之後）
    expect(planOddLotRepairDates(report, now)).toEqual(['20261204'])
    expect(shouldRepairOddLot(report, now)).toBe(true)
  })

  it('② 已新鮮 → 計畫為空、no-op', () => {
    const report = reportWithOddLot('20261204', '20261204')
    const now = twMs(2026, 12, 4, 21, 0)
    expect(planOddLotRepairDates(report, now)).toEqual([])
    expect(shouldRepairOddLot(report, now)).toBe(false)
  })

  it('③ 交易日清晨、唯一缺失日為今日且仍在預期同步窗口 → 不抓今日未公布資料', () => {
    const report = reportWithOddLot('20261203', '20261204')
    const now = twMs(2026, 12, 4, 9, 0) // 週五 09:00 TW（20:10 之前）
    expect(planOddLotRepairDates(report, now)).toEqual([])
    expect(shouldRepairOddLot(report, now)).toBe(false)
  })

  it('③b 次交易日清晨、缺失前一交易日（#298 事故形狀）→ 只補前一交易日，不抓今日', () => {
    const report = reportWithOddLot('20261202', '20261204')
    const now = twMs(2026, 12, 4, 6, 0) // 週五 06:00 TW，expectedDate=今日
    expect(planOddLotRepairDates(report, now)).toEqual(['20261203'])
    expect(shouldRepairOddLot(report, now)).toBe(true)
  })

  it('④ 落後多日 → 逐日補齊至 expectedDate（升序）', () => {
    const report = reportWithOddLot('20261201', '20261204')
    const now = twMs(2026, 12, 4, 21, 0)
    expect(planOddLotRepairDates(report, now)).toEqual(['20261202', '20261203', '20261204'])
  })

  it('④b 落後多日跨週末 → 只列交易日（跳過六日）', () => {
    const report = reportWithOddLot('20261204', '20261208')
    const now = twMs(2026, 12, 8, 21, 0) // 週二 21:00 TW
    expect(planOddLotRepairDates(report, now)).toEqual(['20261207', '20261208'])
  })

  it('④c 落後超過單次上限 → 只回傳最早的 ODD_LOT_REPAIR_MAX_DATES 日', () => {
    const report = reportWithOddLot('20261120', '20261204')
    const now = twMs(2026, 12, 4, 21, 0)
    const plan = planOddLotRepairDates(report, now)
    expect(plan).toHaveLength(ODD_LOT_REPAIR_MAX_DATES)
    expect(plan).toEqual(['20261123', '20261124', '20261125', '20261126', '20261127'])
  })

  it('全空（latestDate=null）→ 只補 expectedDate；窗口內則不抓', () => {
    const report = reportWithOddLot(null, '20261204')
    expect(planOddLotRepairDates(report, twMs(2026, 12, 4, 21, 0))).toEqual(['20261204'])
    expect(planOddLotRepairDates(report, twMs(2026, 12, 4, 9, 0))).toEqual([])
  })

  it('latestDate 超前 expectedDate（future）→ 不處理（屬日期錯標籤，refresh 無效）', () => {
    const report = reportWithOddLot('20261207', '20261204')
    expect(planOddLotRepairDates(report, twMs(2026, 12, 4, 21, 0))).toEqual([])
    expect(shouldRepairOddLot(report, twMs(2026, 12, 4, 21, 0))).toBe(false)
  })

  it('週末、expectedDate 為上週五且缺失 → 可回補（不再要求今日為交易日）', () => {
    const report = reportWithOddLot('20261203', '20261204')
    const now = twMs(2026, 12, 6, 12, 0) // 週日中午 TW，expectedDate=上週五
    expect(planOddLotRepairDates(report, now)).toEqual(['20261204'])
    expect(shouldRepairOddLot(report, now)).toBe(true)
  })

  it('checks 缺 oddLot → 計畫為空（防禦）', () => {
    const report = reportWithOddLot('20261203', '20261204')
    report.checks = {}
    expect(planOddLotRepairDates(report, twMs(2026, 12, 4, 21, 0))).toEqual([])
  })
})

describe('Issue #461｜health 查詢平行化守衛', () => {
  it('runHealthChecks 以 Promise.allSettled 平行預取，不串行逐查', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.join(process.cwd(), 'src/lib/health.ts'), 'utf8')
    expect(src).toContain('Promise.allSettled')
  })
})
