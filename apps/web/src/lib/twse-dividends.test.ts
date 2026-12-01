import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  parseRocDateToIso,
  parseRocCompactToIso,
  cleanTwseCode,
  parseTwt48uCsv,
  parseTwt49uRows,
  parseT187ap45Rows,
  matchOfficialDividend,
  parseCoveredMonths,
  backfillMonthWindow,
  planTwt49uMonth,
  writeDividendsMonthPlan,
  ensureYieldHistoryBackfill,
  fetchTwt48uText,
  fetchTwt48uOpenApi,
  parseTwt48uOpenApiJson,
  compareTwt48uSources,
  ensureTodayDividends,
  formatFetchError,
  resetTwt48uFailCooldownForTests,
  TWT48U_FETCH_TIMEOUT_MS,
  TWT48U_FETCH_MAX_RETRIES,
  T187AP45_FETCH_TIMEOUT_MS,
  YIELD_BACKFILL_YEARS,
  type DividendsMonthPlan,
  type OfficialDividendRow,
} from './twse-dividends'

// #95 P2：本檔改為注入 mock 的 @stock/database（其餘測試為純解析，不受影響）。
const db = vi.hoisted(() => ({
  upsertTwseDividends: vi.fn(),
  deleteTwseDividendIfMatches: vi.fn(),
  getAgentSetting: vi.fn(),
  setAgentSetting: vi.fn(),
  getTwseDividendsByYear: vi.fn(),
}))

vi.mock('@stock/database', () => ({
  upsertTwseDividends: db.upsertTwseDividends,
  deleteTwseDividendIfMatches: db.deleteTwseDividendIfMatches,
  getAgentSetting: db.getAgentSetting,
  setAgentSetting: db.setAgentSetting,
  getTwseDividendsByYear: db.getTwseDividendsByYear,
}))

vi.mock('./twse-calendar', () => ({
  isTwseTradingDay: () => true,
}))

const alertMock = vi.hoisted(() => ({ reportServerError: vi.fn() }))
vi.mock('./server-alert', () => ({ reportServerError: alertMock.reportServerError }))

// Issue #90：歷史回填改走 TWT49U 月粒度（TWT48U 無歷史會空轉）。
// Issue #95：回填窗 5 年 → 6 年（5 年平均改「去年為止 5 個完整年度」）。
describe('backfillMonthWindow（回填月份窗，由新往舊）', () => {
  it('當月往前推滿 6 年之 1 月（(Y-5)-01）', () => {
    const months = backfillMonthWindow('2026-10-16')
    expect(months[0]).toBe('2026-10')
    expect(months[months.length - 1]).toBe('2021-01')
    expect(months.length).toBe(12 * 5 + 10)
  })

  it('YIELD_BACKFILL_YEARS === 6', () => {
    expect(YIELD_BACKFILL_YEARS).toBe(6)
  })

  it('UTC+8 邊界：月初／年末不誤差', () => {
    expect(backfillMonthWindow('2026-01-01')[0]).toBe('2026-01')
    expect(backfillMonthWindow('2026-01-01').at(-1)).toBe('2021-01')
    expect(backfillMonthWindow('2026-12-31').at(-1)).toBe('2021-01')
  })

  it('非法日期回空陣列', () => {
    expect(backfillMonthWindow('not-a-date')).toEqual([])
  })
})

// #95：息列取 `權值+息值`（第 6 欄）；權／權息列不再以價差推導。
// #101：息列另帶第 4 欄前收為 prev_close（除息日昨收）；權／權息列不帶。
describe('parseTwt49uRows（息／權／權息三態）', () => {
  it('息列取「權值+息值」，不再用價差推導（2330 2026-03-17）', () => {
    const { rows, unresolved, skipped } = parseTwt49uRows([
      ['115年03月17日', '2330', '台積電', '1,845.00', '1,838.99', '6.000035', '息', '2,020.00', '1,660.00', '1,840.00', '1,838.99'],
    ])
    expect(rows).toEqual([
      { symbol: '2330', ex_date: '2026-03-17', cash_dividend: 6.000035, prev_close: 1845 },
    ])
    expect(unresolved).toEqual([])
    expect(skipped).toBe(0)
  })

  it('#101 息列帶前收（除息日昨收）；前收 0／空視為無值（null，不寫 0）', () => {
    const { rows } = parseTwt49uRows([
      ['115年08月18日', '00878', '國泰永續高股息', '33.75', '32.74', '1.010000', '息', '35.80', '29.50', '32.80', '32.74'],
      ['115年09月17日', '00929', '復華台灣科技優息', '0', '17.50', '0.380000', '息', '0', '0', '17.55', '17.50'],
      ['115年08月19日', '00929', '復華台灣科技優息', '', '17.90', '0.380000', '息', '0', '0', '17.95', '17.90'],
    ])
    expect(rows.map((r) => [r.symbol, r.ex_date, r.prev_close])).toEqual([
      ['00878', '2026-08-18', 33.75],
      ['00929', '2026-09-17', null],
      ['00929', '2026-08-19', null],
    ])
  })

  it('權息列不推導：1773 勝一 2025-06-13 不得產生 27.25 假股利', () => {
    const { rows, unresolved } = parseTwt49uRows([
      // 實測列：前收 151.00、減除股利參考價 123.75 → 舊版會寫入 27.25（含配股價值）
      ['114年06月13日', '1773', '勝一', '151.00', '123.75', '27.250000', '權息', '136.00', '111.50', '124.00', '123.75'],
    ])
    expect(rows).toEqual([])
    expect(unresolved).toEqual([{ symbol: '1773', ex_date: '2025-06-13', kind: '權息', derivedValue: 27.25 }])
  })

  it('純權列亦不推導（3416 融程電 2026-09-01；價差 8.63 為配股價值）', () => {
    const { rows, unresolved } = parseTwt49uRows([
      ['115年09月01日', '3416', '融程電', '182.00', '173.37', '8.627321', '權', '190.50', '156.50', '173.50', '173.37'],
    ])
    expect(rows).toEqual([])
    expect(unresolved).toEqual([{ symbol: '3416', ex_date: '2026-09-01', kind: '權', derivedValue: 8.63 }])
  })

  it('息列誤差修正：前收 − 減除參考價的 0.07 改為官方級 0.068', () => {
    const { rows } = parseTwt49uRows([
      ['115年07月01日', '00939', '統一台灣高息動能', '13.74', '13.67', '0.068000', '息', '15.03', '12.31', '13.67', '13.67'],
    ])
    expect(rows).toEqual([
      { symbol: '00939', ex_date: '2026-07-01', cash_dividend: 0.068, prev_close: 13.74 },
    ])
  })

  it('代號 Excel 前綴清洗；非法列計 skipped', () => {
    const { rows, skipped } = parseTwt49uRows([
      ['115年06月19日', '="2330"', '台積電', '1000', '990', '10', '息', '0', '0', '990', '990'],
      ['壞列'],
    ])
    expect(rows).toEqual([
      { symbol: '2330', ex_date: '2026-06-19', cash_dividend: 10, prev_close: 1000 },
    ])
    expect(skipped).toBe(1)
  })
})

// #95：官方股利分派表（t187ap45_L）解析——現金股利合計＝三個「元/股」欄相加。
describe('parseT187ap45Rows（官方股利分派表）', () => {
  // #95 P4：官方表 2.47 MB（gzip 471 KB）、跨區（Azure Canada Central）實測 >20s
  // 逾時被中止 → 調為 120s；此斷言防日後被調回短逾時。
  it('抓取逾時 ≥ 90s（跨區 2.47 MB 慢速串流；上限受 sync workflow --max-time 240 約束）', () => {
    expect(T187AP45_FETCH_TIMEOUT_MS).toBeGreaterThanOrEqual(90000)
    expect(T187AP45_FETCH_TIMEOUT_MS).toBeLessThanOrEqual(150000)
  })

  const raw = [
    {
      出表日期: '1151015',
      公司代號: '2330',
      公司名稱: '台積電',
      '決議（擬議）進度': '董事會決議',
      股利年度: '114',
      '股利所屬年(季)度': '第1季',
      股利所屬期間: '1141001~1141231',
      期別: '1',
      '董事會（擬議）股利分派日': '1150210',
      股東會日期: '',
      '股東配發-盈餘分配之現金股利(元/股)': '6.00003573',
      '股東配發-法定盈餘公積發放之現金(元/股)': '0.0',
      '股東配發-資本公積發放之現金(元/股)': '0.0',
      '股東配發-股東配發之現金(股利)總金額(元)': '155595147126',
    },
    {
      公司代號: '1101',
      '董事會（擬議）股利分派日': '1150311',
      股利年度: '114',
      '股東配發-盈餘分配之現金股利(元/股)': '0.0',
      '股東配發-法定盈餘公積發放之現金(元/股)': '0.0',
      '股東配發-資本公積發放之現金(元/股)': '0.80000000',
      '股東配發-股東配發之現金(股利)總金額(元)': '5994545394',
    },
    { 公司代號: '', '董事會（擬議）股利分派日': '1150311' },
  ]

  it('解析現金股利合計（含資本公積）與董事會日（民國→ISO）', () => {
    const rows = parseT187ap45Rows(raw)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ symbol: '2330', boardDate: '2026-02-10', cash: 6.00003573, dividendYear: '114' })
    expect(rows[1]).toEqual({ symbol: '1101', boardDate: '2026-03-11', cash: 0.8, dividendYear: '114' })
  })

  it('支援 { data: [...] } 包裝；非陣列回空', () => {
    expect(parseT187ap45Rows({ data: raw }).length).toBe(2)
    expect(parseT187ap45Rows(null)).toEqual([])
    expect(parseT187ap45Rows('nope')).toEqual([])
  })

  it('民國 compact 日期轉換', () => {
    expect(parseRocCompactToIso('1150210')).toBe('2026-02-10')
    expect(parseRocCompactToIso('1141223')).toBe('2025-12-23')
    expect(parseRocCompactToIso('0')).toBeNull()
    expect(parseRocCompactToIso('')).toBeNull()
  })
})

describe('matchOfficialDividend（官方值對應；2330／1773／3416 回歸）', () => {
  const official: OfficialDividendRow[] = [
    { symbol: '2330', boardDate: '2026-08-11', cash: 7, dividendYear: '115' },
    { symbol: '2330', boardDate: '2026-05-12', cash: 7.00000137, dividendYear: '115' },
    { symbol: '2330', boardDate: '2026-02-10', cash: 6.00003573, dividendYear: '114' },
    { symbol: '1773', boardDate: '2026-03-04', cash: 4, dividendYear: '114' },
    { symbol: '3416', boardDate: '2026-02-24', cash: 5.1, dividendYear: '114' },
    { symbol: '0056', boardDate: null, cash: 0.866, dividendYear: '114' },
  ]

  it('息列以值最接近者校正精度（03-17／06-11 → 114Q4；09-16 → 115Q1）', () => {
    expect(matchOfficialDividend(official, '2330', '2026-03-17', 6.000035, '息')).toBe(6.00003573)
    expect(matchOfficialDividend(official, '2330', '2026-06-11', 6.000035, '息')).toBe(6.00003573)
    expect(matchOfficialDividend(official, '2330', '2026-09-16', 7.000001, '息')).toBe(7.00000137)
  })

  it('息列的換算差（3416 5.095945 vs 官方 5.1）仍對齊官方值', () => {
    expect(matchOfficialDividend(official, '3416', '2026-06-30', 5.095945, '息')).toBe(5.1)
  })

  it('權息列：董事會日 ≤ ex_date 且最接近者；查不到（跨年）回 null', () => {
    // 1773 2025-06-13：官方表僅 2026-03-04（在 ex_date 之後）→ 不得覆寫
    expect(matchOfficialDividend(official, '1773', '2025-06-13', null, '權息')).toBeNull()
    expect(matchOfficialDividend(official, '3416', '2026-06-20', null, '權息')).toBe(5.1)
  })

  it('純權列一律不套官方值（除權無現金；官方值屬另一個除息事件）', () => {
    expect(matchOfficialDividend(official, '3416', '2026-09-01', null, '權')).toBeNull()
  })

  it('官方表無此代號／無董事會日／值差過大 → null（0056 ETF 不在表內）', () => {
    expect(matchOfficialDividend(official, '0056', '2026-01-22', 0.866, '息')).toBeNull()
    expect(matchOfficialDividend(official, '9999', '2026-01-22', 1, '息')).toBeNull()
    expect(matchOfficialDividend(official, '2330', '2026-01-10', 6.000035, '息')).toBeNull()
    expect(matchOfficialDividend(null, '2330', '2026-03-17', 6.000035, '息')).toBeNull()
  })
})

describe('parseCoveredMonths（#95 覆蓋集）', () => {
  it('只留合法 YYYY-MM；壞資料回空', () => {
    expect(parseCoveredMonths('["2026-09","2026-8","x","2021-01"]')).toEqual(['2026-09', '2021-01'])
    expect(parseCoveredMonths('not-json')).toEqual([])
    expect(parseCoveredMonths(null)).toEqual([])
  })
})

describe('TWT48U 解析（回歸：缺口回填依賴它）', () => {
  it('民國年轉 ISO', () => {
    expect(parseRocDateToIso('115年10月08日')).toBe('2026-10-08')
    expect(parseRocDateToIso('114年1月2日')).toBe('2025-01-02')
    expect(parseRocDateToIso('亂碼')).toBeNull()
  })

  it('代號清洗 Excel 前綴', () => {
    expect(cleanTwseCode('="00400A"')).toBe('00400A')
    expect(cleanTwseCode(' 2330 ')).toBe('2330')
  })

  it('待公告列保留進 rows（cash_dividend=0）供除息日曆預告', () => {
    const csv = [
      '"除權除息日期","股票代號","名稱","除權息","現金股利"',
      '"115年10月08日","2330","台積電","息","5"',
      '"115年10月08日","00940","元大台灣價值高息","息","待公告實際收益分配金額"',
      '"非法日期","9999","假股票","息","1"',
    ].join('\n')
    const { rows, skipped } = parseTwt48uCsv(csv)
    expect(rows).toEqual([
      { symbol: '2330', ex_date: '2026-10-08', cash_dividend: 5 },
      { symbol: '00940', ex_date: '2026-10-08', cash_dividend: 0 },
    ])
    expect(skipped).toBe(1)
  })
})

// ─── #95 P2 回歸：dry-run 預設陷阱（漏傳 opts → 靜默 no-op 卻標記覆蓋）──────
function monthPlan(month = '2026-09'): DividendsMonthPlan {
  return {
    month,
    upserts: [
      { symbol: '2330', ex_date: '2026-09-16', cash_dividend: 7.00000137 },
      { symbol: '0056', ex_date: '2026-09-18', cash_dividend: 0.866 },
    ],
    officialOverrides: 1,
    unresolved: [],
    deleteCandidates: [{ symbol: '1773', ex_date: '2025-06-13', derivedValue: 27.25 }],
    skipped: 0,
    officialAvailable: true,
  }
}

describe('writeDividendsMonthPlan（#95 P2：opts 必填、移除 dry-run 預設值）', () => {
  beforeEach(() => {
    db.upsertTwseDividends.mockReset().mockResolvedValue(2)
    db.deleteTwseDividendIfMatches.mockReset().mockResolvedValue(1)
    db.getAgentSetting.mockReset().mockResolvedValue(null)
    db.setAgentSetting.mockReset().mockResolvedValue(undefined)
    db.getTwseDividendsByYear.mockReset().mockResolvedValue([])
  })

  it('型別層：opts 必填（少傳即編譯失敗，防下一個呼叫端再踩）', () => {
    // @ts-expect-error #95 P2：opts 必填；若有人加回預設值，此行會變成「未使用的 ts-expect-error」→ typecheck 失敗
    const missing = () => writeDividendsMonthPlan(monthPlan())
    expect(typeof missing).toBe('function')
  })

  it('未經型別檢查漏傳 opts（JS 呼叫端）→ 立即拋錯且完全不碰 DB', async () => {
    const loose = writeDividendsMonthPlan as unknown as (plan: DividendsMonthPlan) => Promise<unknown>
    await expect(loose(monthPlan())).rejects.toThrow()
    expect(db.upsertTwseDividends).not.toHaveBeenCalled()
    expect(db.deleteTwseDividendIfMatches).not.toHaveBeenCalled()
  })

  it('dryRun:true → 只回 ok:false，不寫不刪（不得碰 DB）', async () => {
    const res = await writeDividendsMonthPlan(monthPlan(), { dryRun: true })
    expect(res).toEqual({ written: 0, deleted: 0, ok: false, reason: 'dry-run' })
    expect(db.upsertTwseDividends).not.toHaveBeenCalled()
    expect(db.deleteTwseDividendIfMatches).not.toHaveBeenCalled()
  })

  it('dryRun:false → 真的呼叫 upsert 與 deleteIfMatches（回 ok:true）', async () => {
    const plan = monthPlan()
    const res = await writeDividendsMonthPlan(plan, { dryRun: false })
    expect(res).toEqual({ written: 2, deleted: 1, ok: true, reason: null })
    expect(db.upsertTwseDividends).toHaveBeenCalledTimes(1)
    expect(db.upsertTwseDividends).toHaveBeenCalledWith(plan.upserts)
    expect(db.deleteTwseDividendIfMatches).toHaveBeenCalledTimes(1)
    expect(db.deleteTwseDividendIfMatches).toHaveBeenCalledWith('1773', '2025-06-13', 27.25)
  })

  it('upsert 拋錯 → ok:false、不執行刪除（不得被當成寫入成功）', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.upsertTwseDividends.mockRejectedValueOnce(new Error('db down'))
    const res = await writeDividendsMonthPlan(monthPlan(), { dryRun: false })
    expect(res.ok).toBe(false)
    expect(res.written).toBe(0)
    expect(res.reason).toContain('db down')
    expect(db.deleteTwseDividendIfMatches).not.toHaveBeenCalled()
    err.mockRestore()
  })
})

describe('ensureYieldHistoryBackfill（#95 P2：只有確實寫入才 markMonthsCovered）', () => {
  function deps() {
    return {
      yearRows: vi.fn(async () => 10),
      coveredMonths: vi.fn(async () => new Set<string>(['2026-10'])),
      planMonth: vi.fn(async (month: string) => monthPlan(month)),
      markCovered: vi.fn(async (months: string[]) => months),
    }
  }

  beforeEach(() => {
    db.upsertTwseDividends.mockReset().mockResolvedValue(2)
    db.deleteTwseDividendIfMatches.mockReset().mockResolvedValue(1)
    db.getAgentSetting.mockReset().mockResolvedValue(null)
    db.setAgentSetting.mockReset().mockResolvedValue(undefined)
    db.getTwseDividendsByYear.mockReset().mockResolvedValue([])
  })

  it('apply 無實際寫入（ok:false）→ 不 markCovered、status=failed', async () => {
    const d = deps()
    const writeMonth = vi.fn(async () => ({ written: 0, deleted: 0, ok: false, reason: 'dry-run' }))
    const res = await ensureYieldHistoryBackfill('2026-10-16', {
      maxMonths: 2,
      official: [],
      deps: { ...d, writeMonth },
    })
    expect(res.status).toBe('failed')
    expect(res.written).toBe(0)
    expect(res.reason).toContain('not-written')
    expect(d.markCovered).not.toHaveBeenCalled()
  })

  it('預設 writer 為非 dry-run：真的寫入 DB 後才 markCovered（逐月）', async () => {
    const d = deps()
    const res = await ensureYieldHistoryBackfill('2026-10-16', { maxMonths: 2, official: [], deps: d })
    expect(res.written).toBe(4) // 2 個月 × 2 upserts
    expect(res.deleted).toBe(2)
    expect(db.upsertTwseDividends).toHaveBeenCalledTimes(2)
    expect(d.markCovered.mock.calls.map((c) => c[0])).toEqual([['2026-09'], ['2026-08']])
  })

  it('upsert 失敗的該月不 markCovered（其餘月照做，下輪重試）', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps()
    db.upsertTwseDividends.mockRejectedValueOnce(new Error('db down'))
    const res = await ensureYieldHistoryBackfill('2026-10-16', { maxMonths: 2, official: [], deps: d })
    expect(res.written).toBe(2) // 只有 2026-08 成功
    expect(d.markCovered.mock.calls.map((c) => c[0])).toEqual([['2026-08']])
    expect(res.reason).toContain('not-written')
    err.mockRestore()
  })

  it('全部月份皆已覆蓋 → done 且不抓不寫', async () => {
    const d = deps()
    d.coveredMonths = vi.fn(async () => new Set(backfillMonthWindow('2026-10-16')))
    const res = await ensureYieldHistoryBackfill('2026-10-16', { maxMonths: 2, official: [], deps: d })
    expect(res.status).toBe('done')
    expect(db.upsertTwseDividends).not.toHaveBeenCalled()
    expect(d.markCovered).not.toHaveBeenCalled()
  })

  // ─── #96 回歸：官方表瞬斷且含權息列時不標記覆蓋 ──────
  it('#96：官方表瞬斷（official === null）且該月含 unresolved 權息列 → 息列照寫入但不 markCovered', async () => {
    const d = deps()
    d.planMonth = vi.fn(async (month: string) => ({
      month,
      upserts: [{ symbol: '2330', ex_date: `${month}-16`, cash_dividend: 5 }],
      officialOverrides: 0,
      unresolved: [{ symbol: '1773', ex_date: `${month}-20`, kind: '權息', derivedValue: 27.25 }],
      deleteCandidates: [],
      skipped: 0,
      officialAvailable: false,
    }))
    const res = await ensureYieldHistoryBackfill('2026-10-16', { maxMonths: 1, official: null, deps: d })
    expect(res.written).toBe(2)
    expect(res.deleted).toBe(0)
    expect(db.upsertTwseDividends).toHaveBeenCalledTimes(1)
    // 官方表不可用且有權息列，不得 markCovered
    expect(d.markCovered).not.toHaveBeenCalled()
    expect(res.reason).toContain('degraded-official-unresolved')
  })

  it('#96：官方表瞬斷（official === null）但該月為純息列（無 unresolved） → 正常 markCovered', async () => {
    const d = deps()
    d.planMonth = vi.fn(async (month: string) => ({
      month,
      upserts: [{ symbol: '2330', ex_date: `${month}-16`, cash_dividend: 5 }],
      officialOverrides: 0,
      unresolved: [],
      deleteCandidates: [],
      skipped: 0,
      officialAvailable: false,
    }))
    const res = await ensureYieldHistoryBackfill('2026-10-16', { maxMonths: 1, official: null, deps: d })
    expect(res.written).toBe(2)
    expect(d.markCovered).toHaveBeenCalledWith(['2026-09'])
  })
})

describe('planTwt49uMonth（#96 資料韌性：官方表瞬斷防護）', () => {
  const fakeFetchTwt49u = async (_month: string) => ({
    month: '2026-09',
    rows: [{ symbol: '2330', ex_date: '2026-09-16', cash_dividend: 5, prev_close: 1000 }],
    unresolved: [{ symbol: '1773', ex_date: '2026-09-20', kind: '權息', derivedValue: 27.25 }],
    skipped: 0,
  })

  it('官方表瞬斷（official === null）→ 不刪除任何推導列（deleteCandidates 為空），officialAvailable=false', async () => {
    const plan = await planTwt49uMonth('2026-09', null, fakeFetchTwt49u)
    expect(plan.officialAvailable).toBe(false)
    expect(plan.upserts).toHaveLength(1)
    expect(plan.upserts[0]?.symbol).toBe('2330')
    expect(plan.deleteCandidates).toEqual([])
    expect(plan.unresolved).toHaveLength(1)
  })

  it('官方表成功（official !== null）但查無精確值 → 列入 deleteCandidates，officialAvailable=true', async () => {
    const plan = await planTwt49uMonth('2026-09', [], fakeFetchTwt49u)
    expect(plan.officialAvailable).toBe(true)
    expect(plan.deleteCandidates).toEqual([{ symbol: '1773', ex_date: '2026-09-20', derivedValue: 27.25 }])
  })

  it('官方表成功（official !== null）且匹配精確值 → 覆寫並放入 upserts，不列入 deleteCandidates', async () => {
    const official: OfficialDividendRow[] = [
      { symbol: '1773', boardDate: '2026-08-01', cash: 3.5, dividendYear: '115' },
    ]
    const plan = await planTwt49uMonth('2026-09', official, fakeFetchTwt49u)
    expect(plan.officialAvailable).toBe(true)
    expect(plan.deleteCandidates).toEqual([])
    expect(plan.upserts).toHaveLength(2)
    const row1773 = plan.upserts.find((r) => r.symbol === '1773')
    expect(row1773?.cash_dividend).toBe(3.5)
  })
})

describe('TWT48U 抓取重試、cause 格式化與失敗冷卻（#220）', () => {
  beforeEach(() => {
    resetTwt48uFailCooldownForTests()
    db.getAgentSetting.mockReset().mockResolvedValue(null)
    db.setAgentSetting.mockReset().mockResolvedValue(undefined)
    db.upsertTwseDividends.mockReset().mockResolvedValue(1)
  })

  it('TWT48U 單次逾時為 10 秒且最多重試 2 次', () => {
    expect(TWT48U_FETCH_TIMEOUT_MS).toBe(10000)
    expect(TWT48U_FETCH_MAX_RETRIES).toBe(2)
  })

  it('formatFetchError 帶出底層 cause code 與 message', () => {
    const cause = Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' })
    const err = new Error('fetch failed', { cause })
    expect(formatFetchError(err)).toBe('fetch failed (UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error)')
  })

  it('fetchTwt48uText 首次網路失敗後重試成功', async () => {
    const csv = '"除權除息日期","股票代號","名稱","除權息","現金股利"\n"115年12月01日","2330","台積電","息","5"\n'
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('fetch failed', { cause: new Error('ECONNRESET') }))
      .mockResolvedValueOnce(new Response(csv, { status: 200 }))

    const text = await fetchTwt48uText('20261130', { retryDelayMs: 0 })
    expect(text).toContain('2330')
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('fetchTwt48uText 連敗 3 次後拋出含 cause 的錯誤', async () => {
    const cause = Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' })
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('fetch failed', { cause }))

    await expect(fetchTwt48uText('20261130', { retryDelayMs: 0 })).rejects.toThrow(
      'fetch failed (UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error)',
    )
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('ensureTodayDividends 失敗後進入 5 分鐘冷卻期，同日再呼叫不重打 fetch', async () => {
    const cause = Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' })
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('fetch failed', { cause }))

    const first = await ensureTodayDividends('2026-11-30', { retryDelayMs: 0 })
    expect(first.status).toBe('failed')
    expect(first.reason).toContain('UND_ERR_CONNECT_TIMEOUT')
    // 主來源 3 次嘗試＋OpenAPI fallback 1 次
    expect(fetchSpy).toHaveBeenCalledTimes(4)

    const second = await ensureTodayDividends('2026-11-30', { retryDelayMs: 0 })
    expect(second.status).toBe('failed')
    expect(second.reason).toMatch(/^cooldown: /)
    expect(fetchSpy).toHaveBeenCalledTimes(4)
  })
})

// ─── #221：OpenAPI TWT48U_ALL 降級備援 ─────────────────────────────
// fixture 取自 2026-12-01 實際回應（節錄 3 筆）；CSV fixture 為同日動態端點同 3 筆。
const OPENAPI_FIXTURE = [
  { Date: '1151208', Code: '00400A', Name: '主動國泰動能高息', Exdividend: '息', StockDividendRatio: '', SubscriptionRatio: '', SubscriptionPricePerShare: '', CashDividend: '', SharesOffered: '', SharesEmpOwner: '', SharesholderOwner: '', StockHoldingRatio: '' },
  { Date: '1151214', Code: '00401A', Name: '主動摩根台灣鑫收', Exdividend: '息', StockDividendRatio: '', SubscriptionRatio: '', SubscriptionPricePerShare: '', CashDividend: '', SharesOffered: '', SharesEmpOwner: '', SharesholderOwner: '', StockHoldingRatio: '' },
  { Date: '1151202', Code: '00406A', Name: '主動中信台灣收益', Exdividend: '息', StockDividendRatio: '', SubscriptionRatio: '', SubscriptionPricePerShare: '', CashDividend: '0.138000', SharesOffered: '', SharesEmpOwner: '', SharesholderOwner: '', StockHoldingRatio: '' },
]
const CSV_FIXTURE = [
  '"除權除息預告表"',
  '"除權除息日期","股票代號","名稱","除權息","無償配股率","現金增資配股率","現金增資認購價","現金股利","詳細資料"',
  '"115年12月08日",="00400A","主動國泰動能高息","息","0.00000000","0.00000000","0.00000000","待公告實際收益分配金額","除權息資料"',
  '"115年12月14日",="00401A","主動摩根台灣鑫收","息","0.00000000","0.00000000","0.00000000","待公告實際收益分配金額","除權息資料"',
  '"115年12月02日",="00406A","主動中信台灣收益","息","0.00000000","0.00000000","0.00000000","0.13800000","除權息資料"',
].join('\n')

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status: 200, headers })
}

describe('TWT48U OpenAPI normalizer／schema 驗證（#221）', () => {
  it('同日 OpenAPI 與 CSV fixture 解析後無差異（筆數與現金股利一致）', () => {
    const api = parseTwt48uOpenApiJson(OPENAPI_FIXTURE)
    const csv = parseTwt48uCsv(CSV_FIXTURE)
    expect(api.rows).toHaveLength(3)
    const diff = compareTwt48uSources(csv.rows, api.rows)
    expect(diff.csvCount).toBe(3)
    expect(diff.apiCount).toBe(3)
    expect(diff.missingInApi).toEqual([])
    expect(diff.missingInCsv).toEqual([])
    expect(diff.cashMismatch).toEqual([])
    expect(api.rows.find((r) => r.symbol === '00406A')).toEqual({ symbol: '00406A', ex_date: '2026-12-02', cash_dividend: 0.138 })
  })

  it('compareTwt48uSources 能抓出缺漏與現金股利差異', () => {
    const diff = compareTwt48uSources(
      [{ symbol: '2330', ex_date: '2026-12-10', cash_dividend: 7 }, { symbol: '0050', ex_date: '2026-12-10', cash_dividend: 1 }],
      [{ symbol: '2330', ex_date: '2026-12-10', cash_dividend: 6 }, { symbol: '2412', ex_date: '2026-12-11', cash_dividend: 2 }],
    )
    expect(diff.missingInApi).toEqual(['0050|2026-12-10'])
    expect(diff.missingInCsv).toEqual(['2412|2026-12-11'])
    expect(diff.cashMismatch).toEqual([{ key: '2330|2026-12-10', csv: 7, api: 6 }])
  })

  it('schema 異常一律丟錯：非陣列／空陣列／缺關鍵欄位／全為非法列', () => {
    expect(() => parseTwt48uOpenApiJson({ data: [] })).toThrow(/not an array/)
    expect(() => parseTwt48uOpenApiJson([])).toThrow(/empty payload/)
    expect(() => parseTwt48uOpenApiJson([{ foo: 1 }])).toThrow(/missing Date\/Code\/CashDividend/)
    expect(() => parseTwt48uOpenApiJson([{ Date: '亂碼', Code: '', CashDividend: '' }])).toThrow(/no valid rows/)
  })

  it('fetchTwt48uOpenApi：Last-Modified 超過 72 小時丟錯；無該標頭不誤殺', async () => {
    const old = new Date(Date.now() - 96 * 3600 * 1000).toUTCString()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(OPENAPI_FIXTURE, { 'Last-Modified': old }))
    await expect(fetchTwt48uOpenApi('2026-12-01')).rejects.toThrow(/too old/)
    vi.restoreAllMocks()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(OPENAPI_FIXTURE))
    const ok = await fetchTwt48uOpenApi('2026-12-01')
    expect(ok.rows).toHaveLength(3)
  })

  it('fetchTwt48uOpenApi：預告窗口未涵蓋今日（最晚除息日 < today）丟錯', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(OPENAPI_FIXTURE))
    await expect(fetchTwt48uOpenApi('2027-01-05')).rejects.toThrow(/does not cover today/)
  })
})

describe('ensureTodayDividends：OpenAPI fallback／circuit breaker（#221）', () => {
  beforeEach(() => {
    resetTwt48uFailCooldownForTests()
    db.getAgentSetting.mockReset().mockResolvedValue(null)
    db.setAgentSetting.mockReset().mockResolvedValue(undefined)
    db.upsertTwseDividends.mockReset().mockResolvedValue(3)
    alertMock.reportServerError.mockReset()
  })

  it('主來源全敗 → 走 fallback：source 標記、寫快取與 marker、不寄告警；breaker 開啟後不再打主來源', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('openapi.twse.com.tw')) return jsonResponse(OPENAPI_FIXTURE)
      throw new Error('fetch failed', { cause: new Error('ECONNRESET') })
    })
    const primaryCalls = () => fetchSpy.mock.calls.filter((c) => !String(c[0]).includes('openapi.twse.com.tw')).length

    const first = await ensureTodayDividends('2026-11-30', { retryDelayMs: 0 })
    expect(first.status).toBe('updated')
    expect(first.source).toBe('openapi-fallback')
    expect(first.fetched).toBe(3)
    expect(db.upsertTwseDividends).toHaveBeenCalledTimes(1)
    expect(db.setAgentSetting).toHaveBeenCalledTimes(1)
    expect(alertMock.reportServerError).not.toHaveBeenCalled()
    expect(primaryCalls()).toBe(3)

    // marker mock 仍為 null → 會再次嘗試；breaker 開啟 → 主來源呼叫數不增加。
    const second = await ensureTodayDividends('2026-11-30', { retryDelayMs: 0 })
    expect(second.source).toBe('openapi-fallback')
    expect(primaryCalls()).toBe(3)
  })

  it('主來源成功 → source=twse-csv，不碰 OpenAPI', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(CSV_FIXTURE, { status: 200 }))
    const res = await ensureTodayDividends('2026-11-30', { retryDelayMs: 0 })
    expect(res.status).toBe('updated')
    expect(res.source).toBe('twse-csv')
    expect(fetchSpy.mock.calls.some((c) => String(c[0]).includes('openapi.twse.com.tw'))).toBe(false)
  })

  it('兩邊皆失敗 → failed、告警含兩邊錯誤、不覆寫既有快取', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('openapi.twse.com.tw')) return new Response('bad', { status: 502 })
      throw new Error('fetch failed', { cause: new Error('ECONNRESET') })
    })
    const res = await ensureTodayDividends('2026-11-30', { retryDelayMs: 0 })
    expect(res.status).toBe('failed')
    expect(res.reason).toContain('primary:')
    expect(res.reason).toContain('fallback:')
    expect(db.upsertTwseDividends).not.toHaveBeenCalled()
    expect(db.setAgentSetting).not.toHaveBeenCalled()
    expect(alertMock.reportServerError).toHaveBeenCalledTimes(1)
    expect(alertMock.reportServerError.mock.calls[0][0].error).toContain('fallback:')
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

