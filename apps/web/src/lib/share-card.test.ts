import { describe, expect, it } from 'vitest'
import { buildShareCardSvg, escapeXml, maskStats, wrapText, type ShareCardStat } from './share-card'

const stats: ShareCardStat[] = [
  { label: '總資產', value: 'NT$1,234,567', amount: true },
  { label: '最大持股占比', value: '32.5%' },
]

describe('maskStats（隱私模式）', () => {
  it('遮蔽金額欄位、不動非金額欄位，且不洩漏原始金額', () => {
    const masked = maskStats(stats, true)
    expect(masked[0]!.value).toBe('••••••')
    expect(masked[1]!.value).toBe('32.5%')
    const svg = buildShareCardSvg({
      title: '持股健檢',
      stats: masked,
      url: 'https://vestential.com/portfolio',
      date: '2026-12-02',
      disclaimer: '僅供參考，不構成投資建議。',
      brandTagline: '上班族的每週 10 分鐘投資儀表板',
    })
    expect(svg).not.toContain('1,234,567')
    expect(svg).toContain('32.5%')
  })

  it('未開啟遮蔽時原樣回傳', () => {
    expect(maskStats(stats, false)).toBe(stats)
  })
})

describe('buildShareCardSvg', () => {
  it('產出 1080×1350 SVG，含品牌、標題、連結與免責', () => {
    const svg = buildShareCardSvg({
      title: '本週大盤水位',
      subtitle: '水位偏高，定期定額維持原步調',
      stats,
      url: 'https://vestential.com/market-level',
      date: '2026-12-02',
      disclaimer: '僅供參考，不構成投資建議。',
      brandTagline: '上班族的每週 10 分鐘投資儀表板',
    })
    expect(svg).toContain('width="1080"')
    expect(svg).toContain('height="1350"')
    expect(svg).toContain('Vestential')
    expect(svg).toContain('本週大盤水位')
    expect(svg).toContain('vestential.com/market-level')
    expect(svg).toContain('不構成投資建議')
  })

  it('escapeXml 處理特殊字元', () => {
    expect(escapeXml('a<b>&"\'')).toBe('a&lt;b&gt;&amp;&quot;&apos;')
  })
})

describe('wrapText', () => {
  it('中文長句折行且不超過上限行數', () => {
    const lines = wrapText('這是一個很長的標題需要折成兩行顯示才不會超出卡片寬度範圍', 15, 2)
    expect(lines.length).toBeLessThanOrEqual(2)
    expect(lines[0]!.length).toBeGreaterThan(0)
  })
  it('短句單行', () => {
    expect(wrapText('本週水位', 15, 2)).toEqual(['本週水位'])
  })
})
