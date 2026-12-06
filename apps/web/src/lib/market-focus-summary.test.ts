import { describe, expect, it } from 'vitest'
import { sanitizeSummaryText } from './market-focus'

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

  it('修剪頭尾空白，正常純文字不變', () => {
    expect(sanitizeSummaryText('  費半重挫，週一台股先看 4 萬關卡  ')).toBe('費半重挫，週一台股先看 4 萬關卡')
  })
})
