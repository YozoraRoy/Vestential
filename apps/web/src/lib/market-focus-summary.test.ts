import { describe, expect, it } from 'vitest'
import { parseDailySummaryRaw, sanitizeSummaryText, splitSummaryParagraphs } from './market-focus'

describe('sanitizeSummaryText', () => {
  it('剝除粗體與標題符號，保留文字內容', () => {
    expect(sanitizeSummaryText('## 今日盤勢\n**費半重挫**，台股承壓')).toBe('今日盤勢\n費半重挫，台股承壓')
  })

  it('剝除行首條列符號', () => {
    expect(sanitizeSummaryText('- 第一點\n* 第二點')).toBe('第一點\n第二點')
  })

  it('剝除反引號', () => {
    expect(sanitizeSummaryText('關注 `2330` 走勢')).toBe('關注 2330 走勢')
  })

  it('三行以上換行正規化為段落空行，合法雙換行保留', () => {
    expect(sanitizeSummaryText('主標\n\n\n\n第二段')).toBe('主標\n\n第二段')
    expect(sanitizeSummaryText('主標\n\n第二段')).toBe('主標\n\n第二段')
  })

  it('四段總覽若被模型壓成單換行，自動補為雙換行', () => {
    expect(sanitizeSummaryText('一句話主標\n盤勢主軸內容\n國際政經內容\n本日留意內容')).toBe(
      '一句話主標\n\n盤勢主軸內容\n\n國際政經內容\n\n本日留意內容',
    )
  })

  it('修剪頭尾空白，正常純文字不變', () => {
    expect(sanitizeSummaryText('  費半重挫，週一台股先看 4 萬關卡  ')).toBe('費半重挫，週一台股先看 4 萬關卡')
  })
})

describe('splitSummaryParagraphs', () => {
  it('雙換行四段正常切分', () => {
    expect(splitSummaryParagraphs('主標\n\n二\n\n三\n\n四')).toEqual(['主標', '二', '三', '四'])
  })

  it('相容單換行四段切分（供已入庫資料立刻生效）', () => {
    expect(splitSummaryParagraphs('主標\n二\n三\n四')).toEqual(['主標', '二', '三', '四'])
  })

  it('舊格式單段無換行回傳單一元素', () => {
    expect(splitSummaryParagraphs('這是一整段舊版市場總覽文字。')).toEqual(['這是一整段舊版市場總覽文字。'])
    expect(splitSummaryParagraphs('   ')).toEqual([])
  })
})

describe('parseDailySummaryRaw (#454 JSON 截斷)', () => {
  const longSummary =
    '台股今日收高，權值股領漲。\n\n半導體族群量能放大，金融股同步走強，市場風險偏好回升，成交金額明顯放大。\n\n國際方面，美債殖利率回落，美元指數走弱，資金回流亞洲市場，台幣匯率同步走升。\n\n接下來留意美國就業數據與聯準會官員談話。'

  it('正常 JSON 行為不變（含 trump_wind）', () => {
    const raw = JSON.stringify({ summary: longSummary, trump_wind: { direction: 'neutral', note: '觀望' } })
    const out = parseDailySummaryRaw(raw)
    expect(out?.summary).toBe(longSummary)
    expect(out?.salvaged).toBe(false)
    expect(out?.trump_wind).toEqual({ direction: 'neutral', note: '觀望' })
  })

  it('summary 中途截斷（Unterminated string）搶救完整句、丟半句', () => {
    const full = JSON.stringify({ summary: longSummary, trump_wind: { direction: 'none', note: '' } })
    const truncated = full.slice(0, full.indexOf('接下來留意') + 4)
    expect(() => JSON.parse(truncated)).toThrow()
    const out = parseDailySummaryRaw(truncated)
    expect(out?.salvaged).toBe(true)
    expect(out?.summary.endsWith('台幣匯率同步走升。')).toBe(true)
    expect(out?.summary).not.toContain('接下來')
  })

  it('截斷太早（完整句不足 80 字）回 null 觸發重試', () => {
    const out = parseDailySummaryRaw('{"summary":"台股收高。半導體領漲，金融')
    expect(out).toBeNull()
  })

  it('summary 完整但 trump_wind 截斷仍可用', () => {
    const raw = `{"summary":${JSON.stringify(longSummary)},"trump_wind":{"direction":"bull`
    const out = parseDailySummaryRaw(raw)
    expect(out?.summary).toBe(longSummary)
  })

  it('無 summary 欄位回 null', () => {
    expect(parseDailySummaryRaw('{"foo":"bar"}')).toBeNull()
    expect(parseDailySummaryRaw('不是 JSON')).toBeNull()
  })
})
