import { describe, expect, it } from 'vitest'
import { calcShareholderGiftNetBenefit } from './shareholder-gift'

describe('calcShareholderGiftNetBenefit (Issue #202)', () => {
  it('股數為 0 回傳 NO_SHARES 且不計入股票成交成本', () => {
    const res = calcShareholderGiftNetBenefit({
      shares: 0,
      price: 50,
      giftValue: 100,
      proxyFee: 30,
      lastBuyDate: '2026-04-10',
      meetingDate: '2026-06-12',
      today: '2026-04-01',
    })
    expect(res.status).toBe('NO_SHARES')
    expect(res.stockCost).toBe(0)
    expect(res.netBenefit).toBe(70)
    expect(res.daysLeft).toBe(9)
  })

  it('最後過戶日為今日且淨效益為正時回傳 TODAY；已過期回傳 EXPIRED', () => {
    const todayRes = calcShareholderGiftNetBenefit({
      shares: 1,
      price: 20,
      giftValue: 150,
      proxyFee: 30,
      lastBuyDate: '2026-04-10',
      meetingDate: '2026-06-12',
      today: '2026-04-10',
    })
    expect(todayRes.daysLeft).toBe(0)
    expect(todayRes.status).toBe('TODAY')
    expect(todayRes.netBenefit).toBe(150 - 1 - 30 - 20)

    const expiredRes = calcShareholderGiftNetBenefit({
      shares: 1,
      price: 20,
      giftValue: 150,
      proxyFee: 30,
      lastBuyDate: '2026-04-09',
      meetingDate: '2026-06-12',
      today: '2026-04-10',
    })
    expect(expiredRes.isExpired).toBe(true)
    expect(expiredRes.status).toBe('EXPIRED')
  })

  it('代領費大於紀念品估值時淨效益為負且狀態為 NOT_WORTH_IT', () => {
    const res = calcShareholderGiftNetBenefit({
      shares: 1,
      price: 20,
      giftValue: 50,
      proxyFee: 80,
      lastBuyDate: '2026-04-20',
      meetingDate: '2026-06-20',
      today: '2026-04-01',
    })
    expect(res.netBenefit).toBeLessThan(0)
    expect(res.status).toBe('NOT_WORTH_IT')
  })
})
