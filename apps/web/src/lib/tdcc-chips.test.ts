import { describe, expect, it } from 'vitest'
import {
  analyzeTdccChips,
  getTdccAlertLight,
  normalizeTdccSymbol,
  parseTdccCsvForSymbol,
  summarizeTdccWeek,
  tdccDateToIso,
  TDCC_MIN_WEEKS_FOR_TREND,
  type TdccRawRecord,
} from './tdcc-chips'

/**
 * 以「分級 → 比例%」對照快速造一週原始列；未列出的分級視為 0（不產生列，
 * 與 TDCC 實際檔案恆有 15 列的差異不影響加總邏輯）。
 */
function week(dataDate: string, ratios: Partial<Record<number, number>>): TdccRawRecord[] {
  return Object.entries(ratios).map(([lvl, ratioPct]) => ({
    dataDate,
    level: Number(lvl),
    people: 100,
    shares: 100_000,
    ratioPct: ratioPct!,
  }))
}

describe('summarizeTdccWeek 級距加總', () => {
  it('2330 形狀：千張大戶=分級15、中實戶=12–15、散戶≤50張=1–8、小散戶<10張=1–3', () => {
    // 取自 2026-11-27 TDCC 實檔 2330 的部分分級（其餘分級略）
    const m = summarizeTdccWeek('2026-11-27', [
      { dataDate: '2026-11-27', level: 1, people: 1, shares: 1, ratioPct: 1.28 },
      { dataDate: '2026-11-27', level: 2, people: 1, shares: 1, ratioPct: 3.58 },
      { dataDate: '2026-11-27', level: 3, people: 1, shares: 1, ratioPct: 1.53 },
      { dataDate: '2026-11-27', level: 8, people: 1, shares: 1, ratioPct: 0.36 },
      { dataDate: '2026-11-27', level: 12, people: 1, shares: 1, ratioPct: 1.09 },
      { dataDate: '2026-11-27', level: 13, people: 1, shares: 1, ratioPct: 0.91 },
      { dataDate: '2026-11-27', level: 14, people: 1, shares: 1, ratioPct: 0.76 },
      { dataDate: '2026-11-27', level: 15, people: 1464, shares: 1, ratioPct: 84.09 },
    ])
    expect(m.bigHolderRatio).toBe(84.09)
    expect(m.midHolderRatio).toBe(86.85)
    expect(m.retailRatio).toBe(6.75)
    expect(m.smallRetailRatio).toBe(6.39)
  })

  it('分級 16/17 不計入（引擎層防禦，匯入端亦已排除）', () => {
    const recs = week('2026-11-27', { 15: 50 })
    recs.push({ dataDate: '2026-11-27', level: 17, people: 1, shares: 1, ratioPct: 100 })
    const r = analyzeTdccChips('2330', recs)
    expect(r.latest?.bigHolderRatio).toBe(50)
    expect(r.latest?.midHolderRatio).toBe(50)
  })
})

describe('analyzeTdccChips', () => {
  it('連續 3 週增持：streak=3、四象限=ACCUMULATION（大戶↑散戶↓）', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-06', { 15: 40, 1: 20 }),
      ...week('2026-11-13', { 15: 42, 1: 19 }),
      ...week('2026-11-20', { 15: 44, 1: 18 }),
      ...week('2026-11-27', { 15: 46, 1: 17 }),
    ])
    expect(r.weekCount).toBe(4)
    expect(r.bigHolderStreak).toBe(3)
    expect(r.quadrant).toBe('ACCUMULATION')
    expect(r.latest?.bigHolderDeltaPp).toBe(2)
    expect(r.latest?.retailDeltaPp).toBe(-1)
  })

  it('大戶出貨、散戶接刀：quadrant=DISTRIBUTION、streak 為負', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-20', { 15: 50, 1: 20 }),
      ...week('2026-11-27', { 15: 47.5, 1: 23 }),
    ])
    expect(r.quadrant).toBe('DISTRIBUTION')
    expect(r.bigHolderStreak).toBe(-1)
    expect(r.latest?.bigHolderDeltaPp).toBe(-2.5)
    expect(r.latest?.retailDeltaPp).toBe(3)
  })

  it('單週資料（新掛牌）：latest 有值、Δ 為 null、streak=0、quadrant=null', () => {
    const r = analyzeTdccChips('9999', week('2026-11-27', { 15: 30, 1: 40 }))
    expect(r.weekCount).toBe(1)
    expect(r.latest?.bigHolderRatio).toBe(30)
    expect(r.latest?.bigHolderDeltaPp).toBeNull()
    expect(r.bigHolderStreak).toBe(0)
    expect(r.quadrant).toBeNull()
  })

  it('無資料：latest=null、history 空', () => {
    const r = analyzeTdccChips('9999', [])
    expect(r.weekCount).toBe(0)
    expect(r.latest).toBeNull()
    expect(r.history).toEqual([])
    expect(r.quadrant).toBeNull()
  })

  it('缺週：Δ 對前一可用週計算，不補值不報錯', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-06', { 15: 40, 1: 20 }),
      // 2026-11-13 缺週
      ...week('2026-11-20', { 15: 43, 1: 19 }),
    ])
    expect(r.weekCount).toBe(2)
    expect(r.latest?.dataDate).toBe('2026-11-20')
    expect(r.latest?.bigHolderDeltaPp).toBe(3)
  })

  it('同向變動（大戶與散戶齊升，中實戶釋出）→ TURNOVER', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-20', { 15: 40, 12: 10, 1: 20 }),
      ...week('2026-11-27', { 15: 42, 12: 6, 1: 22 }),
    ])
    expect(r.quadrant).toBe('TURNOVER')
  })

  it('幾乎不動（Δ 在 0.01pp 內）→ NEUTRAL、streak=0', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-20', { 15: 40, 1: 20 }),
      ...week('2026-11-27', { 15: 40.01, 1: 19.99 }),
    ])
    expect(r.quadrant).toBe('NEUTRAL')
    expect(r.bigHolderStreak).toBe(0)
  })

  it('增持中斷：streak 只計最新連續段', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-10-30', { 15: 40, 1: 20 }),
      ...week('2026-11-06', { 15: 42, 1: 20 }),
      ...week('2026-11-13', { 15: 41, 1: 20 }),
      ...week('2026-11-20', { 15: 43, 1: 20 }),
      ...week('2026-11-27', { 15: 45, 1: 20 }),
    ])
    expect(r.bigHolderStreak).toBe(2)
  })

  it('maxWeeks 截斷：只保留最近 N 週', () => {
    const dates: string[] = []
    const recs: TdccRawRecord[] = []
    for (let i = 0; i < 30; i++) {
      const d = new Date(Date.UTC(2026, 0, 2 + i * 7)).toISOString().slice(0, 10)
      dates.push(d)
      recs.push(...week(d, { 15: 40 + i * 0.1, 1: 20 }))
    }
    const r = analyzeTdccChips('2330', recs, 24)
    expect(r.weekCount).toBe(24)
    expect(r.history[0]?.dataDate).toBe(dates[6])
    expect(r.latest?.dataDate).toBe(dates[29])
  })
})

describe('parseTdccCsvForSymbol', () => {
  const csv = [
    '資料日期,證券代號,持股分級,人數,股數,占集保庫存數比例%',
    '20261127,2330  ,1,2788390,332366639,1.28',
    '20261127,2330  ,15,1464,21808829716,84.09',
    '20261127,2330  ,16,3,25500,0.00',
    '20261127,2330  ,17,3381152,25932370067,100.00',
    '20261127,2317  ,15,999,123456789,50.00',
  ].join('\n')

  it('正規化定寬代號、排除分級 16/17 與其他代號、日期轉 ISO', () => {
    const recs = parseTdccCsvForSymbol(csv, '2330')
    expect(recs).toHaveLength(2)
    expect(recs[1]).toMatchObject({ dataDate: '2026-11-27', level: 15, people: 1464, ratioPct: 84.09 })
  })

  it('BOM 開頭可解析', () => {
    const recs = parseTdccCsvForSymbol('﻿' + csv, '2317')
    expect(recs).toHaveLength(1)
    expect(recs[0]?.ratioPct).toBe(50)
  })

  it('欄位不足、非整數分級、非數值欄位皆跳過不報錯', () => {
    const bad = [
      '資料日期,證券代號,持股分級,人數,股數,占集保庫存數比例%',
      '20261127,2330  ,15,1464,21808829716,84.09',
      '20261127,2330  ,15,1464', // 欄位不足
      '20261127,2330  ,X,1464,100,1.00', // 非整數分級
      '20261127,2330  ,14,abc,100,1.00', // 人數非數值
      '20261127,2330  ,13,10,xyz,1.00', // 股數非數值
      '20261127,2330  ,12,10,100,abc', // 比例非數值
      '', // 空行
    ].join('\n')
    const recs = parseTdccCsvForSymbol(bad, '2330')
    expect(recs).toHaveLength(1)
    expect(recs[0]?.level).toBe(15)
  })

  it('空字串回空陣列', () => {
    expect(parseTdccCsvForSymbol('', '2330')).toEqual([])
  })
})

describe('normalizeTdccSymbol / tdccDateToIso', () => {
  it('trim＋大寫正規化', () => {
    expect(normalizeTdccSymbol(' 2330  ')).toBe('2330')
    expect(normalizeTdccSymbol('ky')).toBe('KY')
  })

  it('YYYYMMDD 轉 ISO', () => {
    expect(tdccDateToIso('20261127')).toBe('2026-11-27')
  })
})

describe('getTdccAlertLight 燈號對映', () => {
  it('資料不足或無法判定 → gray', () => {
    expect(getTdccAlertLight('ACCUMULATION', false)).toBe('gray')
    expect(getTdccAlertLight(null, true)).toBe('gray')
    expect(getTdccAlertLight(null, false)).toBe('gray')
  })

  it('資料充足：ACCUMULATION 綠燈、DISTRIBUTION 紅燈、TURNOVER／NEUTRAL 黃燈', () => {
    expect(getTdccAlertLight('ACCUMULATION', true)).toBe('green')
    expect(getTdccAlertLight('DISTRIBUTION', true)).toBe('red')
    expect(getTdccAlertLight('TURNOVER', true)).toBe('yellow')
    expect(getTdccAlertLight('NEUTRAL', true)).toBe('yellow')
  })
})

describe('dataStatus / isSufficientData / alertLight（Ticket #347）', () => {
  it('未滿 4 週：insufficient_data、isSufficientData=false、燈號 gray（縱使象限已可判定）', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-20', { 15: 40, 1: 20 }),
      ...week('2026-11-27', { 15: 42, 1: 19 }),
    ])
    expect(r.weekCount).toBe(2)
    expect(r.isSufficientData).toBe(false)
    expect(r.dataStatus).toBe('insufficient_data')
    expect(r.alertLight).toBe('gray')
    expect(r.quadrant).toBe('ACCUMULATION')
  })

  it('無資料：insufficient_data、燈號 gray', () => {
    const r = analyzeTdccChips('9999', [])
    expect(r.isSufficientData).toBe(false)
    expect(r.dataStatus).toBe('insufficient_data')
    expect(r.alertLight).toBe('gray')
  })

  it('滿 4 週：ok；ACCUMULATION 綠燈、DISTRIBUTION 紅燈、TURNOVER 黃燈、NEUTRAL 黃燈', () => {
    const base = (weeks: Array<Partial<Record<number, number>>>) =>
      weeks.map((ratios, i) =>
        week(`2026-11-${String(6 + i * 7).padStart(2, '0')}`, ratios),
      ).flat()
    const acc = analyzeTdccChips('2330', base([{ 15: 40, 1: 20 }, { 15: 41, 1: 19 }, { 15: 42, 1: 18 }, { 15: 43, 1: 17 }]))
    expect(acc.dataStatus).toBe('ok')
    expect(acc.isSufficientData).toBe(true)
    expect(acc.alertLight).toBe('green')
    const dist = analyzeTdccChips('2330', base([{ 15: 43, 1: 17 }, { 15: 42, 1: 18 }, { 15: 41, 1: 19 }, { 15: 40, 1: 20 }]))
    expect(dist.alertLight).toBe('red')
    const turn = analyzeTdccChips('2330', base([{ 15: 40, 1: 20 }, { 15: 41, 1: 21 }, { 15: 42, 1: 22 }, { 15: 43, 1: 23 }]))
    expect(turn.quadrant).toBe('TURNOVER')
    expect(turn.alertLight).toBe('yellow')
    const neut = analyzeTdccChips('2330', base([{ 15: 40, 1: 20 }, { 15: 40.01, 1: 19.99 }, { 15: 40, 1: 20 }, { 15: 40.01, 1: 19.99 }]))
    expect(neut.quadrant).toBe('NEUTRAL')
    expect(neut.alertLight).toBe('yellow')
  })

  it('TDCC_MIN_WEEKS_FOR_TREND 為 4', () => {
    expect(TDCC_MIN_WEEKS_FOR_TREND).toBe(4)
  })
})

describe('股本異動邊界（減資／增資）：比例不失真', () => {
  it('減資（股數減半、人數變動）但各級距比例不變 → 指標與 Δ 完全相同', () => {
    const w1: TdccRawRecord[] = [
      { dataDate: '2026-11-20', level: 15, people: 1464, shares: 21_808_829_716, ratioPct: 84.09 },
      { dataDate: '2026-11-20', level: 1, people: 2_788_390, shares: 332_366_639, ratioPct: 1.28 },
    ]
    const w2Normal: TdccRawRecord[] = [
      { dataDate: '2026-11-27', level: 15, people: 1500, shares: 22_000_000_000, ratioPct: 84.5 },
      { dataDate: '2026-11-27', level: 1, people: 2_700_000, shares: 330_000_000, ratioPct: 1.2 },
    ]
    // 減資版：股數減半、人數不同，比例與正常版完全一致
    const w2Reduced: TdccRawRecord[] = w2Normal.map((r) => ({
      ...r,
      people: r.people * 2,
      shares: Math.floor(r.shares / 2),
    }))
    const normal = analyzeTdccChips('2330', [...w1, ...w2Normal])
    const reduced = analyzeTdccChips('2330', [...w1, ...w2Reduced])
    expect(reduced.latest).toEqual(normal.latest)
    expect(reduced.bigHolderStreak).toBe(normal.bigHolderStreak)
    expect(reduced.quadrant).toBe(normal.quadrant)
    expect(reduced.latest?.bigHolderDeltaPp).toBe(0.41)
  })

  it('增資（股數加倍）但比例不變 → Δ 為 0、象限 NEUTRAL、streak 0', () => {
    const w1: TdccRawRecord[] = [
      { dataDate: '2026-11-20', level: 15, people: 100, shares: 100_000, ratioPct: 50 },
      { dataDate: '2026-11-20', level: 1, people: 100, shares: 100_000, ratioPct: 20 },
    ]
    const w2: TdccRawRecord[] = [
      { dataDate: '2026-11-27', level: 15, people: 100, shares: 200_000, ratioPct: 50 },
      { dataDate: '2026-11-27', level: 1, people: 100, shares: 200_000, ratioPct: 20 },
    ]
    const r = analyzeTdccChips('2330', [...w1, ...w2])
    expect(r.latest?.bigHolderDeltaPp).toBe(0)
    expect(r.latest?.retailDeltaPp).toBe(0)
    expect(r.quadrant).toBe('NEUTRAL')
    expect(r.bigHolderStreak).toBe(0)
  })
})

describe('analyzeTdccChips 額外邊界', () => {
  it('比例非有限值整週被排除 → weekCount 0', () => {
    const r = analyzeTdccChips('2330', [
      { dataDate: '2026-11-27', level: 15, people: 1, shares: 1, ratioPct: Number.NaN },
    ])
    expect(r.weekCount).toBe(0)
    expect(r.latest).toBeNull()
  })

  it('非整數／越界分級列被排除', () => {
    const recs = week('2026-11-27', { 15: 50 })
    recs.push(
      { dataDate: '2026-11-27', level: 0, people: 1, shares: 1, ratioPct: 99 },
      { dataDate: '2026-11-27', level: 15.5, people: 1, shares: 1, ratioPct: 99 },
    )
    const r = analyzeTdccChips('2330', recs)
    expect(r.latest?.bigHolderRatio).toBe(50)
  })

  it('maxWeeks ≤ 0 時至少保留最近 1 週', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-20', { 15: 40, 1: 20 }),
      ...week('2026-11-27', { 15: 42, 1: 19 }),
    ], 0)
    expect(r.weekCount).toBe(1)
    expect(r.latest?.dataDate).toBe('2026-11-27')
  })

  it('連續 2 週減持：streak=-2、quadrant=DISTRIBUTION', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-13', { 15: 46, 1: 17 }),
      ...week('2026-11-20', { 15: 44, 1: 18 }),
      ...week('2026-11-27', { 15: 42, 1: 19 }),
    ])
    expect(r.bigHolderStreak).toBe(-2)
    expect(r.quadrant).toBe('DISTRIBUTION')
  })

  it('大戶持平、散戶單向變動 → 非 NEUTRAL（僅一側在門檻內仍走象限判定）→ TURNOVER', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-20', { 15: 40, 1: 20 }),
      ...week('2026-11-27', { 15: 40, 1: 22 }),
    ])
    expect(r.quadrant).toBe('TURNOVER')
    expect(r.bigHolderStreak).toBe(0)
  })

  it('亂序輸入仍依日期排序', () => {
    const r = analyzeTdccChips('2330', [
      ...week('2026-11-27', { 15: 42, 1: 19 }),
      ...week('2026-11-20', { 15: 40, 1: 20 }),
    ])
    expect(r.history[0]?.dataDate).toBe('2026-11-20')
    expect(r.latest?.bigHolderDeltaPp).toBe(2)
  })
})
