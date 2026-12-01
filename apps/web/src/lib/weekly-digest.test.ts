import { describe, expect, it } from 'vitest'
import { buildWeeklyDigestEmail, dcaActionForLevel, pickToolTip, taipeiWeekKey, type WeeklyDigestInput } from './weekly-digest'

describe('taipeiWeekKey', () => {
  it('週一與週日落在不同週次鍵', () => {
    // 2026-12-01 是週二；2026-11-30 週一同週，2026-12-07 週一為次週
    expect(taipeiWeekKey('2026-12-01')).toBe(taipeiWeekKey('2026-11-30'))
    expect(taipeiWeekKey('2026-12-07')).not.toBe(taipeiWeekKey('2026-12-01'))
  })
  it('格式為 YYYY-Www', () => {
    expect(taipeiWeekKey('2026-12-01')).toMatch(/^\d{4}-W\d{2}$/)
  })
})

describe('dcaActionForLevel', () => {
  it('五種燈號都有結論且互不相同', () => {
    const all = (['extreme_cold', 'cold', 'fair', 'warm', 'overheated'] as const).map(dcaActionForLevel)
    expect(new Set(all).size).toBe(5)
    expect(all.every(s => s.includes('定期定額'))).toBe(true)
  })
})

describe('pickToolTip', () => {
  it('不同週次會輪替', () => {
    const tips = new Set(['2026-W45', '2026-W46', '2026-W47', '2026-W48', '2026-W49'].map(w => pickToolTip(w).title))
    expect(tips.size).toBeGreaterThan(1)
  })
})

const baseInput: WeeklyDigestInput = {
  weekKey: '2026-W49',
  weekLabel: '每週投資儀表板（2026-12-07）',
  level: { statusLabel: '偏熱（估值偏高）', taiex: 39308, taiexWeeklyChangePct: 1.25, compositePercentile: 73, action: '水位偏熱：定期定額維持原額。' },
  focusSummary: '本週 AI 總覽摘要文字。',
  focusItems: [{ title: '焦點新聞一', summary: null }],
  tip: pickToolTip('2026-W49'),
  holdings: null,
  recipientEmail: 'a@b.com',
  unsubscribeToken: 'tok123',
}

describe('buildWeeklyDigestEmail', () => {
  it('通用版不含持股段落，含水位、焦點與退訂連結', () => {
    const { subject, text } = buildWeeklyDigestEmail(baseInput)
    expect(subject).toContain('偏熱')
    expect(text).toContain('本週水位')
    expect(text).not.toContain('你的持股本週')
    expect(text).toContain('/api/market-focus/unsubscribe?email=a%40b.com&token=tok123')
  })
  it('個人版含持股週變化與下週除息', () => {
    const { text } = buildWeeklyDigestEmail({
      ...baseInput,
      holdings: {
        totalValue: 500000,
        weeklyChange: 3200,
        weeklyChangePct: 0.64,
        upcoming: [{ symbol: '2646', name: '星宇航空', label: '除息（最後買進 2026-12-04）', date: '2026-12-07' }],
      },
    })
    expect(text).toContain('你的持股本週')
    expect(text).toContain('星宇航空')
    expect(text).toContain('2026-12-07')
  })
})
