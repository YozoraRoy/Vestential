/**
 * Issue #202：股東會紀念品淨效益與最後過戶日倒數（client-safe 純函式）。
 */

export interface ShareholderGiftBenefitInput {
  /** 欲參與股數（例：1 股、1000 股）；0 代表尚未買進或僅試算持有成本 */
  shares: number
  /** 股票現價（元） */
  price: number | null
  /** 紀念品市場參考估值（元） */
  giftValue: number | null
  /** 代領費／車資成本（元，預設 0） */
  proxyFee: number
  /** 最後買進／過戶日（YYYY-MM-DD） */
  lastBuyDate: string | null
  /** 股東會日期（YYYY-MM-DD） */
  meetingDate: string | null
  /** 今日基準日（YYYY-MM-DD） */
  today: string
  /** 零股手續費（台股一般低消 1 元，或依券商 1~20 元） */
  minBrokerFee?: number
}

export type GiftBenefitStatus = 'EXPIRED' | 'TODAY' | 'WORTH_IT' | 'NOT_WORTH_IT' | 'NO_SHARES' | 'UNKNOWN'

export interface ShareholderGiftBenefitResult {
  stockCost: number | null
  brokerFee: number | null
  totalCashOutlay: number | null
  netBenefit: number | null
  daysLeft: number | null
  isExpired: boolean
  status: GiftBenefitStatus
}

function diffCalendarDays(fromIso: string, toIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) return null
  const a = Date.parse(`${fromIso}T00:00:00Z`)
  const b = Date.parse(`${toIso}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return Math.round((b - a) / 86_400_000)
}

export function calcShareholderGiftNetBenefit(
  input: ShareholderGiftBenefitInput,
): ShareholderGiftBenefitResult {
  const shares = Math.max(0, Math.round(Number(input.shares) || 0))
  const proxyFee = Math.max(0, Number(input.proxyFee) || 0)
  const minBrokerFee = Math.max(0, Number(input.minBrokerFee ?? 1))

  const daysLeft = input.lastBuyDate ? diffCalendarDays(input.today, input.lastBuyDate) : null
  const isExpired = daysLeft != null && daysLeft < 0

  const hasPrice = typeof input.price === 'number' && Number.isFinite(input.price) && input.price > 0
  const hasGiftVal =
    typeof input.giftValue === 'number' && Number.isFinite(input.giftValue) && input.giftValue >= 0

  if (shares <= 0) {
    return {
      stockCost: 0,
      brokerFee: 0,
      totalCashOutlay: proxyFee,
      netBenefit: hasGiftVal ? Math.round(input.giftValue! - proxyFee) : null,
      daysLeft,
      isExpired,
      status: isExpired ? 'EXPIRED' : 'NO_SHARES',
    }
  }

  const stockCost = hasPrice ? Math.round(shares * input.price!) : null
  const brokerFee =
    stockCost != null ? Math.max(minBrokerFee, Math.floor(stockCost * 0.001425)) : null
  const totalCashOutlay =
    stockCost != null && brokerFee != null ? stockCost + brokerFee + proxyFee : null

  const netBenefit =
    hasGiftVal && brokerFee != null
      ? Math.round(input.giftValue! - brokerFee - proxyFee - (stockCost ?? 0))
      : null

  let status: GiftBenefitStatus = 'UNKNOWN'
  if (isExpired) {
    status = 'EXPIRED'
  } else if (daysLeft === 0) {
    status = netBenefit != null && netBenefit <= 0 ? 'NOT_WORTH_IT' : 'TODAY'
  } else if (netBenefit != null) {
    status = netBenefit > 0 ? 'WORTH_IT' : 'NOT_WORTH_IT'
  }

  return {
    stockCost,
    brokerFee,
    totalCashOutlay,
    netBenefit,
    daysLeft,
    isExpired,
    status,
  }
}
