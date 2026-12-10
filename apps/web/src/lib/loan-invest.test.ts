import { describe, it, expect } from 'vitest'
import {
  LABOR_RELIEF_LOAN_2026,
  buildAmortizationSchedule,
  buildDividendProfile,
  buildCashflow,
  computeScenarios,
  computeHoldingBacktest,
  computeDcaComparison,
  checkNhiSupplementPremium,
  type LoanInvestInput,
} from './loan-invest'

const LABOR_INPUT: LoanInvestInput = {
  principal: 100000,
  annualRatePct: 2.335,
  termMonths: 36,
  graceMonths: 6,
  fee: 0,
  settleAtPeriod: null,
}

describe('勞保紓困貸款預設（[實查] 勞保局 115/12/7 公告）', () => {
  it('預設參數與官方公告一致', () => {
    expect(LABOR_RELIEF_LOAN_2026.annualRatePct).toBe(2.335)
    expect(LABOR_RELIEF_LOAN_2026.termMonths).toBe(36)
    expect(LABOR_RELIEF_LOAN_2026.graceMonths).toBe(6)
    expect(LABOR_RELIEF_LOAN_2026.fee).toBe(0)
    expect(LABOR_RELIEF_LOAN_2026.maxAmount).toBe(100000)
    expect(LABOR_RELIEF_LOAN_2026.earlyRepaymentFree).toBe(true)
  })
})

describe('buildAmortizationSchedule：月付表與官方試算一致', () => {
  it('10 萬／3 年／前 6 期只繳息：第 1～6 期月付 195，第 7 期起 3,435，總利息約 4,212', () => {
    const r = buildAmortizationSchedule(LABOR_INPUT)
    expect(r.rows).toHaveLength(36)
    expect(r.gracePayment).toBe(195)
    expect(r.monthlyPayment).toBe(3435)
    for (let i = 0; i < 6; i++) {
      expect(r.rows[i]!.payment).toBe(195)
      expect(r.rows[i]!.principal).toBe(0)
      expect(r.rows[i]!.balance).toBe(100000)
    }
    expect(r.rows[6]!.payment).toBe(3435)
    expect(r.rows[6]!.interest).toBeGreaterThan(0)
    expect(r.rows[6]!.principal).toBe(3435 - r.rows[6]!.interest)
    // 官方總利息約 4,212 元（四捨五入尾差容許 ±30）
    expect(r.totalInterest).toBeGreaterThanOrEqual(4212 - 30)
    expect(r.totalInterest).toBeLessThanOrEqual(4212 + 30)
    expect(r.totalPaid).toBe(100000 + r.totalInterest)
    expect(r.rows[35]!.balance).toBe(0)
    expect(r.settledAt).toBe(36)
  })

  it('寬限期邊界：grace=0 時首期即攤還本息', () => {
    const r = buildAmortizationSchedule({ ...LABOR_INPUT, graceMonths: 0 })
    expect(r.rows[0]!.principal).toBeGreaterThan(0)
    expect(r.rows).toHaveLength(36)
    expect(r.rows[35]!.balance).toBe(0)
  })

  it('寬限期邊界：grace=term 時全期只繳息、末期一次清償本金', () => {
    const r = buildAmortizationSchedule({ ...LABOR_INPUT, graceMonths: 36 })
    expect(r.rows).toHaveLength(36)
    for (let i = 0; i < 35; i++) {
      expect(r.rows[i]!.principal).toBe(0)
      expect(r.rows[i]!.balance).toBe(100000)
    }
    expect(r.rows[35]!.principal).toBe(100000)
    expect(r.rows[35]!.balance).toBe(0)
  })

  it('利率為 0 時月付均分本金', () => {
    const r = buildAmortizationSchedule({ ...LABOR_INPUT, annualRatePct: 0, graceMonths: 0 })
    expect(r.monthlyPayment).toBe(Math.round(100000 / 36))
    expect(r.totalInterest).toBe(0)
  })

  it('提前還款：第 12 期結清時只剩 12 期、末期 settled、總利息少於持有到期', () => {
    const full = buildAmortizationSchedule(LABOR_INPUT)
    const early = buildAmortizationSchedule({ ...LABOR_INPUT, settleAtPeriod: 12 })
    expect(early.rows).toHaveLength(12)
    expect(early.rows[11]!.settled).toBe(true)
    expect(early.rows[11]!.balance).toBe(0)
    expect(early.rows[11]!.payment).toBeGreaterThan(3435)
    expect(early.totalInterest).toBeLessThan(full.totalInterest)
    expect(early.settledAt).toBe(12)
  })

  it('提前還款落在寬限期內：第 3 期結清一次還本', () => {
    const early = buildAmortizationSchedule({ ...LABOR_INPUT, settleAtPeriod: 3 })
    expect(early.rows).toHaveLength(3)
    expect(early.rows[2]!.settled).toBe(true)
    expect(early.rows[2]!.principal).toBe(100000)
    expect(early.rows[2]!.payment).toBe(100000 + 195)
    expect(early.totalInterest).toBe(195 * 3)
  })

  it('非法輸入拋錯', () => {
    expect(() => buildAmortizationSchedule({ ...LABOR_INPUT, principal: 0 })).toThrow()
    expect(() => buildAmortizationSchedule({ ...LABOR_INPUT, graceMonths: 37 })).toThrow()
    expect(() => buildAmortizationSchedule({ ...LABOR_INPUT, settleAtPeriod: 37 })).toThrow()
    expect(() => buildAmortizationSchedule({ ...LABOR_INPUT, settleAtPeriod: 0 })).toThrow()
    expect(() => buildAmortizationSchedule({ ...LABOR_INPUT, annualRatePct: -1 })).toThrow()
  })
})

describe('buildDividendProfile：實際配息月份入帳', () => {
  it('半年配（0050 型：1／7 月）只有該兩月有平均配息', () => {
    const events = [
      { exDate: '2023-01-17', cashDividend: 0.3 },
      { exDate: '2023-07-18', cashDividend: 1.9 },
      { exDate: '2024-01-16', cashDividend: 0.3 },
      { exDate: '2024-07-16', cashDividend: 2.0 },
    ]
    const p = buildDividendProfile(events)
    expect(p.months[0]!.avgCashPerShare).toBeCloseTo(0.3, 4)
    expect(p.months[6]!.avgCashPerShare).toBeCloseTo(1.95, 4)
    expect(p.months[1]!.avgCashPerShare).toBe(0)
    expect(p.annualAvgPerShare).toBeCloseTo(2.25, 4)
    expect(p.threeYearEstimatePerShare).toBeCloseTo(6.75, 4)
    expect(p.maxSingleCashPerShare).toBe(2.0)
    expect(p.eventCount).toBe(4)
    expect(p.yearsCovered).toBe(2)
  })

  it('月配（00929 型）12 個月皆有配息', () => {
    const events = Array.from({ length: 12 }, (_, i) => ({
      exDate: `2024-${String(i + 1).padStart(2, '0')}-15`,
      cashDividend: 0.11,
    }))
    const p = buildDividendProfile(events)
    expect(p.months.every((m) => m.avgCashPerShare === 0.11)).toBe(true)
    expect(p.annualAvgPerShare).toBeCloseTo(1.32, 4)
  })

  it('改頻（0056 型：1 月僅 3 年有配息）按總年數平均，不灌水（#352 Bug 6）', () => {
    // 5 年事件：1 月僅 2022–2024 有配息（季配改月配前 1 月無事件），7 月 5 年皆有
    const events = [
      { exDate: '2022-01-15', cashDividend: 0.9 },
      { exDate: '2023-01-15', cashDividend: 0.9 },
      { exDate: '2024-01-15', cashDividend: 0.9 },
      { exDate: '2020-07-15', cashDividend: 1.0 },
      { exDate: '2021-07-15', cashDividend: 1.0 },
      { exDate: '2022-07-15', cashDividend: 1.0 },
      { exDate: '2023-07-15', cashDividend: 1.0 },
      { exDate: '2024-07-15', cashDividend: 1.0 },
    ]
    const p = buildDividendProfile(events)
    // 舊寫法分母為「該月有配息的年數」：1 月平均 0.9、年均 1.9，高估 23%
    expect(p.months[0]!.avgCashPerShare).toBeCloseTo(0.54, 4)
    expect(p.months[6]!.avgCashPerShare).toBeCloseTo(1.0, 4)
    expect(p.annualAvgPerShare).toBeCloseTo(1.54, 4)
    expect(p.yearsCovered).toBe(5)
  })

  it('不配息（009816 型：無事件）全月為 0', () => {
    const p = buildDividendProfile([])
    expect(p.months.every((m) => m.avgCashPerShare === 0)).toBe(true)
    expect(p.annualAvgPerShare).toBe(0)
    expect(p.threeYearEstimatePerShare).toBe(0)
    expect(p.maxSingleCashPerShare).toBe(0)
    expect(p.eventCount).toBe(0)
  })

  it('非法事件列略過', () => {
    const p = buildDividendProfile([
      { exDate: 'bad-date', cashDividend: 1 },
      { exDate: '2024-03-15', cashDividend: -1 },
      { exDate: '2024-03-15', cashDividend: 0.5 },
    ])
    expect(p.eventCount).toBe(1)
    expect(p.months[2]!.avgCashPerShare).toBe(0.5)
  })
})

describe('buildCashflow：月付 − 當月預期配息', () => {
  it('無配息月份自付全額月付；配息月份扣抵；跨年月份遞進正確', () => {
    const schedule = buildAmortizationSchedule(LABOR_INPUT)
    const profile = buildDividendProfile([
      { exDate: '2023-01-17', cashDividend: 0.3 },
      { exDate: '2023-07-18', cashDividend: 1.9 },
      { exDate: '2024-01-16', cashDividend: 0.3 },
      { exDate: '2024-07-16', cashDividend: 2.0 },
    ])
    // 10 萬買 0050（假設現價 50 元＝2000 股），自 2026-12 起算 36 期
    const shares = 2000
    const cf = buildCashflow(schedule, profile, shares, '2026-12')
    expect(cf.rows).toHaveLength(36)
    expect(cf.rows[0]!.yearMonth).toBe('2026-12')
    expect(cf.rows[1]!.yearMonth).toBe('2027-01')
    expect(cf.rows[12]!.yearMonth).toBe('2027-12')
    // 2026-12 無配息：自付 195
    expect(cf.rows[0]!.dividend).toBe(0)
    expect(cf.rows[0]!.outOfPocket).toBe(195)
    // 2027-01 配息月：2000 股 × 0.3＝600，月付 195 → 自付 -405（結餘）
    expect(cf.rows[1]!.dividend).toBe(600)
    expect(cf.rows[1]!.outOfPocket).toBe(195 - 600)
    // 2027-07 配息月：2000 × 1.95＝3900，月付 3435 → 自付 -465
    expect(cf.rows[7]!.dividend).toBe(3900)
    expect(cf.rows[7]!.outOfPocket).toBe(3435 - 3900)
    // 無配息月份單月自付額＝寬限期後月付 3435
    expect(cf.worstNoDividendMonthOutOfPocket).toBe(3435)
    expect(cf.noDividendMonths).toBeGreaterThan(0)
    // 總帳勾稽
    expect(cf.totalOutOfPocket).toBe(cf.totalPayments - cf.totalDividends)
    expect(cf.totalPayments).toBe(schedule.totalPaid)
  })

  it('不配息標的：全部自付，無配息月份＝36', () => {
    const schedule = buildAmortizationSchedule(LABOR_INPUT)
    const cf = buildCashflow(schedule, buildDividendProfile([]), 2000, '2026-12')
    expect(cf.totalDividends).toBe(0)
    expect(cf.noDividendMonths).toBe(36)
    expect(cf.totalOutOfPocket).toBe(cf.totalPayments)
    expect(cf.worstNoDividendMonthOutOfPocket).toBe(3435)
  })

  it('提前結清月不污染無配息月份自付額（#352 Bug 5）', () => {
    const schedule = buildAmortizationSchedule({ ...LABOR_INPUT, settleAtPeriod: 12 })
    const profile = buildDividendProfile([
      { exDate: '2023-01-17', cashDividend: 0.3 },
      { exDate: '2023-07-18', cashDividend: 1.9 },
      { exDate: '2024-01-16', cashDividend: 0.3 },
      { exDate: '2024-07-16', cashDividend: 2.0 },
    ])
    // 自 2026-12 起算 12 期：第 12 期為 2027-11（無配息月）且一次清償剩餘本金；
    // 舊寫法會把約 8.4 萬元本金當成單月自付額
    const cf = buildCashflow(schedule, profile, 2000, '2026-12')
    expect(cf.rows).toHaveLength(12)
    expect(cf.rows[11]!.payment).toBeGreaterThan(80000)
    expect(cf.worstNoDividendMonthOutOfPocket).toBe(3435)
  })
})

describe('computeScenarios：三情境公式', () => {
  it('−20%／0%／+20% 淨損益＝期末市值＋3 年配息 − 本金 − 總利息 − 開辦費', () => {
    const scenarios = computeScenarios({
      symbol: '0050',
      principal: 100000,
      totalDividends: 12000,
      totalInterest: 4212,
      fee: 0,
      includeTradingCost: false,
    })
    expect(scenarios).toHaveLength(3)
    expect(scenarios[0]!.changePct).toBe(-20)
    expect(scenarios[0]!.endMarketValue).toBe(80000)
    expect(scenarios[0]!.netPnl).toBe(80000 + 12000 - 100000 - 4212 - 0)
    expect(scenarios[1]!.netPnl).toBe(100000 + 12000 - 100000 - 4212 - 0)
    expect(scenarios[2]!.netPnl).toBe(120000 + 12000 - 100000 - 4212 - 0)
    expect(scenarios[0]!.tradingCost).toBe(0)
  })

  it('含交易成本時淨損益減少（買進手續費＋賣出手續費＋證交稅）', () => {
    const without = computeScenarios({
      symbol: '00878',
      principal: 100000,
      totalDividends: 30000,
      totalInterest: 4212,
      fee: 5000,
      includeTradingCost: false,
    })
    const withCost = computeScenarios({
      symbol: '00878',
      principal: 100000,
      totalDividends: 30000,
      totalInterest: 4212,
      fee: 5000,
      includeTradingCost: true,
    })
    for (let i = 0; i < 3; i++) {
      expect(withCost[i]!.tradingCost).toBeGreaterThan(0)
      expect(withCost[i]!.netPnl).toBe(without[i]!.netPnl - withCost[i]!.tradingCost)
    }
  })
})

describe('computeHoldingBacktest：3 年含息報酬與最差滾動區間', () => {
  function dailyBars(startYear: number, years: number, startPrice: number, endPrice: number) {
    // 每月一筆（以月為單位的合成日線，日期取每月 15 日），線性漲跌
    const bars: { date: string; close: number }[] = []
    const n = years * 12
    for (let i = 0; i <= n; i++) {
      const y = startYear + Math.floor(i / 12)
      const m = (i % 12) + 1
      bars.push({
        date: `${y}-${String(m).padStart(2, '0')}-15`,
        close: startPrice + ((endPrice - startPrice) * i) / n,
      })
    }
    return bars
  }

  it('線性上漲 5 年：3 年報酬為正、最差 3 年區間仍為正', () => {
    const bars = dailyBars(2021, 5, 100, 200)
    const r = computeHoldingBacktest(bars)
    expect(r.barsUsed).toBe(61)
    expect(r.threeYearReturnPct).not.toBeNull()
    expect(r.threeYearReturnPct!).toBeGreaterThan(0)
    expect(r.worstWindow).not.toBeNull()
    expect(r.worstWindow!.returnPct).toBeGreaterThan(0)
    expect(r.maxDrawdownPct).toBe(0)
  })

  it('先跌後漲：最差 3 年區間為負、3 年報酬捕捉近期走勢', () => {
    // 前 2 年跌至 50，後 3 年漲回 100：最差 3 年窗口（起點高點→低點）為負
    const bars: { date: string; close: number }[] = []
    for (let i = 0; i <= 60; i++) {
      const y = 2021 + Math.floor(i / 12)
      const m = (i % 12) + 1
      const price = i <= 24 ? 100 - (50 * i) / 24 : 50 + (50 * (i - 24)) / 36
      bars.push({ date: `${y}-${String(m).padStart(2, '0')}-15`, close: price })
    }
    const r = computeHoldingBacktest(bars)
    expect(r.worstWindow).not.toBeNull()
    expect(r.worstWindow!.returnPct).toBeLessThan(0)
    // 3 年窗口自波谷起算，窗內最大回撤為 0；最差滾動區間才捕捉到先跌段
    expect(r.maxDrawdownPct).toBe(0)
  })

  it('資料不足時回 null（不拋錯）', () => {
    const r = computeHoldingBacktest([{ date: '2026-12-01', close: 100 }])
    expect(r.threeYearReturnPct).toBeNull()
    expect(r.worstWindow).toBeNull()
    expect(r.maxDrawdownPct).toBeNull()
  })

  it('6 年日線：最差 3 年窗口起點不早於 5 年前（#352 Bug 4）', () => {
    // 前 2 年跌至 50，後 4 年漲回 100：未裁切時最差窗口起於 2020-01（-37.5%）
    const bars: { date: string; close: number }[] = []
    for (let i = 0; i <= 72; i++) {
      const y = 2020 + Math.floor(i / 12)
      const m = (i % 12) + 1
      const price = i <= 24 ? 100 - (50 * i) / 24 : 50 + (50 * (i - 24)) / 48
      bars.push({ date: `${y}-${String(m).padStart(2, '0')}-15`, close: price })
    }
    const r = computeHoldingBacktest(bars)
    expect(r.endDate).toBe('2026-01-15')
    expect(r.barsUsed).toBeLessThanOrEqual(61)
    expect(r.worstWindow).not.toBeNull()
    expect(r.worstWindow!.start >= '2021-01-15').toBe(true)
  })
})

describe('computeDcaComparison：同現金流基準對照組', () => {
  function monthlyBars(months: number, price: number, startYear = 2023, startMonth = 1) {
    const bars: { date: string; close: number }[] = []
    for (let i = 0; i < months; i++) {
      const y = startYear + Math.floor((startMonth - 1 + i) / 12)
      const m = ((startMonth - 1 + i) % 12) + 1
      bars.push({ date: `${y}-${String(m).padStart(2, '0')}-03`, close: price })
    }
    return bars
  }

  it('變動月金額：投入總額＝月付金之和；固定價時期末市值＝投入本金', () => {
    const amounts = [...Array(6).fill(195), ...Array(30).fill(3435)]
    const result = computeDcaComparison({
      symbol: '0050',
      monthlyAmounts: amounts,
      bars: monthlyBars(36, 50),
      dividends: [],
    })
    expect(result.invested).toBe(6 * 195 + 30 * 3435)
    expect(result.buys).toHaveLength(36)
    // 固定價時期末市值＝投入本金（浮點累加容許微小尾差）
    expect(result.marketValue).toBeCloseTo(result.invested, 6)
    expect(result.totalReturnPct).toBeCloseTo(0, 6)
  })

  it('領現模式：配息累積為現金，不轉股數', () => {
    const amounts = Array(12).fill(1000)
    const result = computeDcaComparison({
      symbol: '00878',
      monthlyAmounts: amounts,
      bars: monthlyBars(12, 20, 2024, 1),
      dividends: [
        { exDate: '2024-02-15', cashPerShare: 0.4 },
        { exDate: '2024-05-15', cashPerShare: 0.4 },
      ],
    })
    expect(result.dividendMode).toBe('cash')
    expect(result.cashDividends).toBeGreaterThan(0)
    expect(result.totalValue).toBe(result.marketValue + result.cashDividends)
  })

  it('歷史不足時拋錯', () => {
    expect(() =>
      computeDcaComparison({ symbol: '0050', monthlyAmounts: [1000], bars: [], dividends: [] }),
    ).toThrow()
  })
})

describe('checkNhiSupplementPremium：54C 門檻提醒', () => {
  it('單筆預估配息 20,000 元起提醒，未達不提醒', () => {
    expect(checkNhiSupplementPremium(19999).hit).toBe(false)
    expect(checkNhiSupplementPremium(20000).hit).toBe(true)
    expect(checkNhiSupplementPremium(20000).ratePct).toBe(2.11)
  })
})
