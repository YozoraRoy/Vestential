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

describe('正式站資料形狀回歸（#232 上線後實測）', () => {
  it('record.summary 為 PM 欄位原文時，萃取 Investment Thesis 內容而非整段標頭', () => {
    const s = buildAnalysisSummary(
      makeRecord({
        summary:
          '**Rating**: Overweight\n**Executive Summary**: \n**Investment Thesis**: 0050 成分股涵蓋台股龍頭，長期跟隨大盤成長。\n**Time Horizon**: Medium-term',
      }),
      null,
    )
    expect(s).not.toBeNull()
    expect(s!.thesis).toBe('0050 成分股涵蓋台股龍頭，長期跟隨大盤成長。')
    expect(s!.thesis).not.toContain('Rating')
  })

  it('Investment Thesis 為空時退回 Executive Summary 區段內容（可跨行）', () => {
    const s = buildAnalysisSummary(
      makeRecord({
        summary:
          '**Rating**: Hold\n**Executive Summary**: 法人買盤縮手，短線震盪整理。\n量能未放大前以區間看待。\n**Investment Thesis**: \n**Time Horizon**: Short-term',
      }),
      null,
    )
    expect(s!.thesis).toContain('法人買盤縮手')
    expect(s!.thesis).toContain('量能未放大前以區間看待')
  })

  it('agent 結論跳過報告標題行，取內文第一句', () => {
    const s = buildAnalysisSummary(
      makeRecord({
        full_report_json: JSON.stringify({
          status: 'completed',
          jobId: 42,
          signal: 'Buy',
          decision: '**Rating**: Buy\n**Executive Summary**: 受惠 AI 需求，建議增持。',
          reports: {
            market: 'Technical Analysis Report: 0050.TW\n均線多頭排列，量能回溫，短線偏多看待。',
            sentiment: 'Sentiment Analysis for 0050.TW (as of 2026-08-18)\n法人連續買超，市場情緒偏多。',
            news: '新聞面：法說會釋出樂觀展望。',
            fundamentals: '基本面：毛利率維持高檔，現金流穩健。',
          },
          enabledAgents: ['Market Analyst', 'Sentiment Analyst', 'News Analyst', 'Fundamentals Analyst', 'Portfolio Manager'],
        }),
      }),
      null,
    )
    const byKey = Object.fromEntries(s!.agents.map((a) => [a.key, a.conclusion]))
    expect(byKey['Market Analyst']).toBe('均線多頭排列，量能回溫，短線偏多看待。')
    expect(byKey['Sentiment Analyst']).toBe('法人連續買超，市場情緒偏多。')
    expect(byKey['Portfolio Manager']).toBe('受惠 AI 需求，建議增持。')
    expect(byKey['Portfolio Manager']).not.toContain('Executive Summary')
  })
})

describe('正式站第二輪形狀回歸（PR #255 上線後實測）', () => {
  it('欄位內容全空時 thesis 為空字串，不得拿 Time Horizon 的值充數', () => {
    const s = buildAnalysisSummary(
      makeRecord({
        summary:
          '**Rating**: Overweight\n**Executive Summary**: \n**Investment Thesis**: \n**Time Horizon**: Medium-term',
        full_report_json: JSON.stringify({
          status: 'completed',
          jobId: 42,
          signal: 'Overweight',
          decision:
            '**Rating**: Overweight\n**Executive Summary**: \n**Investment Thesis**: \n**Time Horizon**: Medium-term',
          reports: {
            market: 'Technical Analysis Report: 0050.TW\nDate: 2026-08-18\n均線多頭排列，量能回溫，短線偏多看待。',
            sentiment:
              'Sentiment Analysis for 0050.TW (as of 2026-08-18)\nOverall Sentiment Direction:\n法人連續買超，市場情緒偏多。',
            news: 'TW Analysis (as of 2026-08-18)\nAs of 2026-08-18\n法說會釋出樂觀展望，訂單能見度高。',
            fundamentals: 'Fundamental Analysis: 0050.TW\nInstrument Profile:\n成分股涵蓋台股龍頭，基本面穩健。',
          },
          enabledAgents: ['Market Analyst', 'Sentiment Analyst', 'News Analyst', 'Fundamentals Analyst', 'Portfolio Manager'],
        }),
      }),
      null,
    )
    expect(s).not.toBeNull()
    expect(s!.thesis).toBe('')
    const byKey = Object.fromEntries(s!.agents.map((a) => [a.key, a.conclusion]))
    expect(byKey['Market Analyst']).toBe('均線多頭排列，量能回溫，短線偏多看待。')
    expect(byKey['Sentiment Analyst']).toBe('法人連續買超，市場情緒偏多。')
    expect(byKey['News Analyst']).toBe('法說會釋出樂觀展望，訂單能見度高。')
    expect(byKey['Fundamentals Analyst']).toBe('成分股涵蓋台股龍頭，基本面穩健。')
    // PM 決策全為欄位標頭 → 不產生假結論
    expect(byKey['Portfolio Manager']).toBeUndefined()
    for (const c of Object.values(byKey)) {
      expect(c).not.toContain('Medium-term')
      expect(c).not.toContain('Date:')
    }
  })
})

describe('正式站第三輪形狀回歸（PR #258 上線後實測）', () => {
  it('數據標籤行與英文標題式章節名不得當作結論；情緒方向值要保留', () => {
    const s = buildAnalysisSummary(
      makeRecord({
        summary: 'Investment Thesis: 技術面與籌碼面同步轉強，趨勢偏多延續。',
        full_report_json: JSON.stringify({
          status: 'completed',
          jobId: 43,
          signal: 'Overweight',
          decision: 'Investment Thesis: 技術面與籌碼面同步轉強，趨勢偏多延續。',
          reports: {
            market:
              'Technical Analysis Report: 0050.TW\nDate: 2026-08-18\nCurrent Price: $104.90\n均線多頭排列，量能回溫，短線偏多看待。',
            sentiment: 'Sentiment Analysis for 0050.TW\nOverall Sentiment Direction:\nMixed (with a short-term bearish tilt)',
            news: '0050.TW is the largest and most liquid ETF tracking the TAIEX Index, with strong institutional inflows.',
            fundamentals:
              'Fundamental Analysis: 0050.TW\nRevenue Growth & Profitability Trends\n成分股營收年增雙位數，獲利能力持續改善。',
          },
          enabledAgents: ['Market Analyst', 'Sentiment Analyst', 'News Analyst', 'Fundamentals Analyst'],
        }),
      }),
      null,
    )
    expect(s).not.toBeNull()
    const byKey = Object.fromEntries(s!.agents.map((a) => [a.key, a.conclusion]))
    expect(byKey['Market Analyst']).toBe('均線多頭排列，量能回溫，短線偏多看待。')
    expect(byKey['Sentiment Analyst']).toBe('Mixed (with a short-term bearish tilt)')
    expect(byKey['News Analyst']).toContain('largest and most liquid ETF')
    expect(byKey['Fundamentals Analyst']).toBe('成分股營收年增雙位數，獲利能力持續改善。')
  })
})

describe('正式站第四輪形狀回歸（PR #259 上線後實測）', () => {
  it('含小寫連接詞的標題（Trend Direction and Strength）也要過濾', () => {
    const s = buildAnalysisSummary(
      makeRecord({
        summary: 'Investment Thesis: 技術面與籌碼面同步轉強，趨勢偏多延續。',
        full_report_json: JSON.stringify({
          status: 'completed',
          jobId: 44,
          signal: 'Overweight',
          decision: 'Investment Thesis: 技術面與籌碼面同步轉強，趨勢偏多延續。',
          reports: {
            market:
              'Technical Analysis Report: 0050.TW\nTrend Direction and Strength\n多頭趨勢明確，強度持續升溫，短線偏多看待。',
            sentiment: 'Overall Sentiment Direction:\nMixed (with a short-term bearish tilt)',
          },
          enabledAgents: ['Market Analyst', 'Sentiment Analyst'],
        }),
      }),
      null,
    )
    expect(s).not.toBeNull()
    const byKey = Object.fromEntries(s!.agents.map((a) => [a.key, a.conclusion]))
    expect(byKey['Market Analyst']).toBe('多頭趨勢明確，強度持續升溫，短線偏多看待。')
    expect(byKey['Sentiment Analyst']).toBe('Mixed (with a short-term bearish tilt)')
  })
})

describe('正式站第五輪形狀回歸（00919 中文報告實測）', () => {
  it('中文數據標籤（當前價格）與後設行（日期）不得當作結論', () => {
    const s = buildAnalysisSummary(
      makeRecord({
        summary: 'Investment Thesis: 高股息殖利率具吸引力，趨勢偏多延續。',
        full_report_json: JSON.stringify({
          status: 'completed',
          jobId: 45,
          signal: 'Overweight',
          decision: 'Investment Thesis: 高股息殖利率具吸引力，趨勢偏多延續。',
          reports: {
            market: '當前價格： NT$32.52\n過去15日股價上升 6.9%，量能顯著放大，趨勢偏多。',
            news: '日期： 2026-09-03\n除息旺季將至，高股息 ETF 買盤持續進駐。',
          },
          enabledAgents: ['Market Analyst', 'News Analyst'],
        }),
      }),
      null,
    )
    expect(s).not.toBeNull()
    const byKey = Object.fromEntries(s!.agents.map((a) => [a.key, a.conclusion]))
    expect(byKey['Market Analyst']).toBe('過去15日股價上升 6.9%，量能顯著放大，趨勢偏多。')
    expect(byKey['News Analyst']).toBe('除息旺季將至，高股息 ETF 買盤持續進駐。')
  })
})

describe('Issue #262：dataLimited 旗標', () => {
  it('payload.profileQuality=limited → dataLimited=true；無此欄位（舊紀錄）→ false', () => {
    const base = {
      status: 'completed',
      jobId: 42,
      signal: 'Buy',
      decision: 'Investment Thesis: 長期成長趨勢不變，評價仍屬合理。',
      reports: { market: '技術面：均線多頭排列，MACD 翻揚。' },
      enabledAgents: ['Market Analyst'],
    }
    const limited = buildAnalysisSummary(
      makeRecord({ full_report_json: JSON.stringify({ ...base, profileQuality: 'limited' }) }),
      null,
    )
    expect(limited?.dataLimited).toBe(true)
    const legacy = buildAnalysisSummary(makeRecord({ full_report_json: JSON.stringify(base) }), null)
    expect(legacy?.dataLimited).toBe(false)
  })
})
