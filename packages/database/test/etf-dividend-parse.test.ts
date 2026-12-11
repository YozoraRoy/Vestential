import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  isoToRocDate,
  parseAnnouncementDetail,
  parseEvalDateFromSubject,
  parseAnnouncementList,
  parsePdfBodyRatios,
  parsePdfCompositionText,
  rocDateToIso,
  splitDividendRatios,
} from '../src/fetchers/etf-dividend-parse.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFileSync(join(here, 'fixtures', name), 'utf-8')

test('rocDateToIso / isoToRocDate', () => {
  assert.equal(rocDateToIso('115/09/14'), '2026-09-14')
  assert.equal(rocDateToIso('115年9月14日'), '2026-09-14')
  assert.equal(rocDateToIso('114/12/12'), '2025-12-12')
  assert.equal(rocDateToIso('garbage'), null)
  assert.equal(isoToRocDate('2026-09-14'), '1150914')
})

test('parseEvalDateFromSubject: 主旨評價日（含折行空白）', () => {
  assert.equal(
    parseEvalDateFromSubject('公告本公司經理之基金 115年8月31日之收益實際配發金額。'),
    '2026-08-31',
  )
  assert.equal(parseEvalDateFromSubject('115年8月31\n日之收益分配事項'), '2026-08-31')
  assert.equal(parseEvalDateFromSubject('無日期的主旨'), null)
  // 國泰式：只有年月 → 月底
  assert.equal(
    parseEvalDateFromSubject('公告「國泰台灣ESG永續高股息ETF基金」115年1月收益分配評價結果。'),
    '2026-01-31',
  )
  assert.equal(
    parseEvalDateFromSubject('公告「國泰基金」115年2月評價每受益權單位實際配發金額。'),
    '2026-02-28',
  )
})

test('parseAnnouncementList: 00919 近一年 8 筆，含期前/期後配對', () => {
  const refs = parseAnnouncementList(fixture('mops-list-00919.html'))
  assert.equal(refs.length, 8)
  const finalSep = refs.find(r => r.date1 === '20260914')
  assert.ok(finalSep)
  assert.equal(finalSep.comp, 'A00016')
  assert.equal(finalSep.seqNo, '1')
  assert.equal(finalSep.symbol, '00919')
  assert.equal(finalSep.stage, 'final')
  assert.equal(finalSep.announcedAt, '2026-09-14')
  const estAug = refs.find(r => r.date1 === '20260831')
  assert.ok(estAug)
  assert.equal(estAug.stage, 'estimated')
})

test('parseAnnouncementDetail: 00919 2026-08-31 評價期（期後）', () => {
  const d = parseAnnouncementDetail(fixture('mops-detail-00919-final.html'))
  assert.equal(d.evalDate, '2026-08-31')
  assert.equal(d.exDate, '2026-09-16')
  assert.equal(d.payDate, '2026-10-15')
  assert.equal(d.amountPerUnit, 1.1)
  assert.ok(d.ratios)
  assert.equal(d.ratios.dividend, 0)
  assert.equal(d.ratios.capitalGain, 1)
  assert.equal(d.ratios.equalization, 0)
  assert.match(d.pdfUrl ?? '', /A0001620260914F01\.pdf$/)
})

test('parseAnnouncementDetail: 00918 2026-11-30 評價期（期前，大華式金額）', () => {
  const d = parseAnnouncementDetail(fixture('mops-detail-00918-estimated.html'))
  assert.equal(d.evalDate, '2026-11-30')
  assert.equal(d.exDate, '2026-12-18')
  assert.equal(d.payDate, '2027-01-13')
  // 大華寫法詞序顛倒：「預計配發金額每受益權單位為新臺幣1.55元」（#361）
  assert.equal(d.amountPerUnit, 1.55)
  // 期前預估公告沒有（八）組成占比一節
  assert.equal(d.ratios, null)
})

test('parsePdfCompositionText: 00919 明細表（資本利得 100%、76）', () => {
  const parsed = parsePdfCompositionText(fixture('mops-pdf-00919-final.txt'))
  assert.ok(parsed)
  assert.equal(parsed.ratios.capitalGain, 1)
  assert.equal(parsed.ratios.dividend, 0)
  assert.equal(parsed.components.length, 1)
  const cg = parsed.components[0]
  assert.equal(cg.key, 'capital_gain')
  assert.equal(cg.taxCode, '76')
  assert.equal(cg.amountPerUnit, 1.1)
  assert.equal(cg.ratio, 1)
  const split = splitDividendRatios(parsed.components)
  assert.equal(split.ratio54c, null)
  assert.equal(split.ratio71, null)
})

test('parsePdfBodyRatios: PDF 内文占比摘要', () => {
  const ratios = parsePdfBodyRatios(fixture('mops-pdf-00919-final.txt'))
  assert.ok(ratios)
  assert.equal(ratios.capitalGain, 1)
  assert.equal(ratios.dividend, 0)
})

test('parsePdfCompositionText: 無明細表 → null（不臆測）', () => {
  assert.equal(parsePdfCompositionText('完全無關的文字內容'), null)
})

test('splitDividendRatios: 股利拆 54C/71 兩列', () => {
  const split = splitDividendRatios([
    { key: 'dividend', taxCode: '54C', amountPerUnit: 0.0107, ratio: 0.0107 },
    { key: 'dividend', taxCode: '71', amountPerUnit: 0.0002, ratio: 0.0002 },
    { key: 'capital_gain', taxCode: '76', amountPerUnit: 0.5, ratio: 0.5 },
  ])
  assert.equal(split.ratio54c, 0.0107)
  assert.equal(split.ratio71, 0.0002)
})

test('parseAnnouncementList: 00878 國泰式主旨（無「之收益」字樣）', () => {
  const refs = parseAnnouncementList(fixture('mops-list-00878.html'))
  assert.ok(refs.length >= 8, `expected >=8 refs, got ${refs.length}`)
  assert.ok(refs.every(r => r.symbol === '00878'))
  assert.ok(refs.every(r => r.comp === 'A00037'))
  const fin = refs.find(r => r.date1 === '20251113')
  assert.ok(fin)
  assert.equal(fin.stage, 'final')
  const est = refs.find(r => r.date1 === '20260202')
  assert.ok(est)
  assert.equal(est.stage, 'estimated')
})

test('parseAnnouncementDetail: 00878 國泰式金額（將配發新台幣）', () => {
  const d = parseAnnouncementDetail(fixture('mops-detail-00878-final.html'))
  assert.equal(d.evalDate, '2025-10-31')
  assert.equal(d.amountPerUnit, 0.4)
  assert.ok(d.ratios)
  assert.ok(d.pdfUrl)
})

test('parseEvalDateFromSubject: 元大式主旨（評價日／收益分配決定做成日）', () => {
  assert.equal(
    parseEvalDateFromSubject(
      '公告元大台灣高股息證券投資信託基金(本基金之配息來源可能為收益平準金且並無保證收益及配息)(以下簡稱本基金)114年12月31日收益分配決定做成日每受益權單位實際配發金額。',
    ),
    '2025-12-31',
  )
  assert.equal(
    parseEvalDateFromSubject('公告元大台灣卓越50證券投資信託基金114年12月31日評價日每受益權單位實際配發金額。'),
    '2025-12-31',
  )
})

test('parsePdfCompositionText: 元大版式（中文詞被抽字斷開）類別不誤置', () => {
  // 實測 0056 2026-01-20 定案 PDF：已實現資本利得在抽字時斷成「已實現資本利 得」，
  // 修復前 74.02% 會被誤置到收益平準金段。
  const text =
    '所得類別組成： 收益分配組成項目 所得類別 所得稅代號 預估每單位受益權發放金額(B) 預估占比(B/A) ' +
    '(1)股利所得 87 年以後股利 或盈餘所得 (54C) 54C 0.225 25.98% V V(他益信託) ' +
    '(2)利息所得 無 無 無 無 ' +
    '(3)收益平準金 無 無 無 無 ' +
    '(4)已實現資本利 得 國內財產交易所 得(76) 76(個 人)/76W(營 利事業) 0.641 74.02% ' +
    '(5)其他所得 無 無 無 無'
  const parsed = parsePdfCompositionText(text)
  assert.ok(parsed)
  assert.equal(parsed.ratios.dividend, 0.2598)
  assert.equal(parsed.ratios.interest, 0)
  assert.equal(parsed.ratios.equalization, 0)
  assert.equal(parsed.ratios.capitalGain, 0.7402)
  assert.equal(parsed.ratios.other, 0)
  const split = splitDividendRatios(parsed.components)
  assert.equal(split.ratio54c, 0.2598)
})

test('parseEvalDateFromSubject: 統一式主旨（…日評價每受益權單位…）', () => {
  assert.equal(
    parseEvalDateFromSubject('公告「統一台灣高息動能ETF基金」（本基金並無保證收益及配息）115年11月15日評價每受益權單位實際配發金額。'),
    '2026-11-15',
  )
})

test('splitDividendRatios: 代號「54」視為 54C（統一版式）', () => {
  const split = splitDividendRatios([
    { key: 'dividend', taxCode: '54', amountPerUnit: 0.035, ratio: 0.2333 },
    { key: 'capital_gain', taxCode: '76', amountPerUnit: 0.115, ratio: 0.7667 },
  ])
  assert.equal(split.ratio54c, 0.2333)
  assert.equal(split.ratio71, null)
})

test('parseEvalDateFromSubject: 復華式主旨（只有年月+月份，取月底）', () => {
  assert.equal(
    parseEvalDateFromSubject('公告115年10月份復華台灣科技優息ETF證券投資信託基金（以下稱本基金）實際配發金額。'),
    '2026-10-31',
  )
  assert.equal(
    parseEvalDateFromSubject('公告復華台灣科技優息ETF證券投資信託基金（以下稱本基金）民國115年08月份收益分配評價結果。'),
    '2026-08-31',
  )
})

test('parseEvalDateFromSubject: 凱基式主旨（…日每受益權單位…／…日收益分配評價結果）', () => {
  assert.equal(
    parseEvalDateFromSubject('公告凱基台灣優選高股息30ETF基金（以下簡稱「本基金」）114年8月31日每受益權單位實際配發金額。'),
    '2025-08-31',
  )
  assert.equal(
    parseEvalDateFromSubject('公告凱基台灣優選高股息30ETF基金（以下簡稱「本基金」）114年2月28日收益分配評價結果。'),
    '2025-02-28',
  )
})
