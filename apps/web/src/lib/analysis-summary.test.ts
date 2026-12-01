import { describe, expect, it } from 'vitest'
import type { AnalysisRecord } from '@stock/database'
import { buildAnalysisSummary, firstConclusion, ratingMeta } from './analysis-summary'

describe('ratingMeta', () => {
  it('五級評級對照', () => {
    expect(ratingMeta('Buy')).toEqual({ level: 5, label: '買入' })
    expect(ratingMeta('Overweight').level).toBe(4)
    expect(ratingMeta('Hold').level).toBe(3)
    expect(ratingMeta('Underweight').level).toBe(2)
    expect(ratingMeta('Sell').level).toBe(1)
    expect(ratingMeta('???').level).toBe(3)
  })
})

describe('firstConclusion', () => {
  it('去掉 markdown 與欄位行，取第一句實質內容', () => {
    const text = '# 技術面報告\n**Rating**: Buy\n台積電站穩季線，量能溫和放大，短線偏多看待。\n第二行不應出現。'
    expect(firstConclusion(text)).toBe('台積電站穩季線，量能溫和放大，短線偏多看待。')
  })
  it('過長截斷加省略號', () => {
    const long = '這是一個非常長的結論'.repeat(30)
    const out = firstConclusion(long, 50)
    expect(out.length).toBe(51)
    expect(out.endsWith('…')).toBe(true)
  })
  it('空值回空字串', () => {
    expect(firstConclusion(null)).toBe('')
    expect(firstConclusion('')).toBe('')
    expect(firstConclusion('短')).toBe('')
  })
})

function makeRecord(overrides: Partial<AnalysisRecord> = {}): AnalysisRecord {
  return {
    id: 7,
    ticker: '2330',
    recommendation: 'Buy',
    summary: '受惠 AI 需求，營收動能強勁，估值仍在合理區間。',
    full_report_json: JSON.stringify({
      status: 'completed',
      jobId: 42,
      signal: 'Buy',
      decision: '**Rating**: Buy\n**Investment Thesis**: 長期成長趨勢不變。',
      reports: {
        market: '技術面：均線多頭排列，MACD 翻揚。',
        sentiment: '情緒面：法人連續買超，市場情緒偏多。',
        news: '新聞面：法說會釋出樂觀展望。',
        fundamentals: '基本面：毛利率維持高檔，現金流穩健。',
      },
      enabledAgents: ['Market Analyst', 'Sentiment Analyst', 'News Analyst', 'Fundamentals Analyst', 'Portfolio Manager'],
    }),
    created_at: '2026-11-30 10:00:00',
    ...overrides,
  }
}

describe('buildAnalysisSummary', () => {
  it('由紀錄組裝摘要（reports 兜底結論）', () => {
    const s = buildAnalysisSummary(makeRecord(), null)
    expect(s).not.toBeNull()
    expect(s!.rating).toBe('Buy')
    expect(s!.ratingLevel).toBe(5)
    expect(s!.thesis).toContain('AI 需求')
    expect(s!.agents.map((a) => a.key)).toEqual([
      'Market Analyst',
      'Sentiment Analyst',
      'News Analyst',
      'Fundamentals Analyst',
      'Portfolio Manager',
    ])
    expect(s!.agents[0].conclusion).toContain('均線多頭排列')
  })

  it('agent_states 優先於 reports 兜底', () => {
    const s = buildAnalysisSummary(makeRecord(), {
      'Market Analyst': { state: 'completed', content: '來自 job 的技術結論：突破前高壓力。' },
    })
    expect(s!.agents[0].conclusion).toContain('來自 job 的技術結論')
  })

  it('partial 紀錄回 null', () => {
    const rec = makeRecord({
      full_report_json: JSON.stringify({ status: 'partial', reports: {} }),
    })
    expect(buildAnalysisSummary(rec, null)).toBeNull()
  })

  it('壞 JSON 回 null', () => {
    expect(buildAnalysisSummary(makeRecord({ full_report_json: '{broken' }), null)).toBeNull()
  })
})
