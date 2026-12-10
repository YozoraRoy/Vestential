import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetCurrentUserFromCookies = vi.fn()
const mockConsumeRecognitionQuota = vi.fn()
const mockRefundRecognitionQuota = vi.fn()
const mockGetRecognitionUsage = vi.fn()
const mockLogRecognitionEvent = vi.fn()
const mockRecognizePortfolioImage = vi.fn()
const mockEnrichRecognizedPositions = vi.fn()
const mockReportServerError = vi.fn()

vi.mock('../../../../lib/auth', () => ({
  DAILY_RECOGNITION_LIMIT: 10,
  getCurrentUserFromCookies: () => mockGetCurrentUserFromCookies(),
  getTaiwanDateStr: () => '2026-12-10',
}))

vi.mock('@stock/database', () => ({
  consumeRecognitionQuota: (...args: unknown[]) => mockConsumeRecognitionQuota(...args),
  refundRecognitionQuota: (...args: unknown[]) => mockRefundRecognitionQuota(...args),
  getRecognitionUsage: (...args: unknown[]) => mockGetRecognitionUsage(...args),
  logRecognitionEvent: (...args: unknown[]) => mockLogRecognitionEvent(...args),
}))

vi.mock('@stock/ai-engine', () => {
  class MockRecognizeImageError extends Error {
    readonly method: 'vision' | 'ocr'
    readonly usedFallback: boolean
    readonly errorClass: string
    constructor(message: string, meta: { method: 'vision' | 'ocr'; usedFallback: boolean; errorClass: string }) {
      super(message)
      this.name = 'RecognizeImageError'
      this.method = meta.method
      this.usedFallback = meta.usedFallback
      this.errorClass = meta.errorClass
    }
  }
  return {
    recognizePortfolioImage: (...args: unknown[]) => mockRecognizePortfolioImage(...args),
    RecognizeImageError: MockRecognizeImageError,
  }
})

vi.mock('../../../../lib/portfolio', () => ({
  enrichRecognizedPositions: (...args: unknown[]) => mockEnrichRecognizedPositions(...args),
}))

vi.mock('../../../../lib/server-alert', () => ({
  reportServerError: (...args: unknown[]) => mockReportServerError(...args),
}))

vi.mock('@/lib/api-audit', () => ({
  withApiAudit: (_req: Request, _route: string, fn: () => Promise<Response>) => fn(),
}))

import { RecognizeImageError } from '@stock/ai-engine'
import { POST } from './route'

function makeJsonReq(image: string) {
  return new Request('http://localhost:3000/api/portfolio/recognize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image }),
  })
}

describe('POST /api/portfolio/recognize（Issue #333 埋點與額度語意）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCurrentUserFromCookies.mockResolvedValue({ id: 7, email: 'u@test.dev' })
    mockConsumeRecognitionQuota.mockResolvedValue({ allowed: true, used: 1, max: 10 })
    mockGetRecognitionUsage.mockResolvedValue(1)
    mockLogRecognitionEvent.mockResolvedValue(99)
  })

  it('未登入回 401 且不寫入埋點', async () => {
    mockGetCurrentUserFromCookies.mockResolvedValue(null)
    const res = await POST(makeJsonReq('data:image/png;base64,AAAA'))
    expect(res.status).toBe(401)
    expect(mockLogRecognitionEvent).not.toHaveBeenCalled()
  })

  it('辨識成功：不退額度、寫入 success 埋點並附回 eventId', async () => {
    const pos = [{ market: 'tw', symbol: '2330', symbolName: '台積電', shares: 1000, cost: 985.5, currentPrice: 1095 }]
    mockRecognizePortfolioImage.mockResolvedValue({
      positions: pos,
      modelPlan: { primary: 'gemini', fallback: 'groq' },
      usedFallback: false,
      method: 'vision',
    })
    mockEnrichRecognizedPositions.mockResolvedValue({
      positions: pos,
      enriched: { names: 0, symbols: 0, prices: 0 },
    })

    const res = await POST(makeJsonReq('data:image/png;base64,AAAA'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.eventId).toBe(99)
    expect(body.positions).toHaveLength(1)
    expect(mockRefundRecognitionQuota).not.toHaveBeenCalled()
    expect(mockLogRecognitionEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 7,
        method: 'vision',
        usedFallback: false,
        positionsCount: 1,
        outcome: 'success',
      }),
    )
  })

  it('空結果：自動退額度並寫入 empty 埋點', async () => {
    mockRecognizePortfolioImage.mockResolvedValue({
      positions: [],
      modelPlan: { primary: 'gemini', fallback: 'groq' },
      usedFallback: true,
      method: 'ocr',
    })
    mockGetRecognitionUsage.mockResolvedValue(0)

    const res = await POST(makeJsonReq('data:image/png;base64,AAAA'))
    expect(res.status).toBe(200)
    expect(mockRefundRecognitionQuota).toHaveBeenCalledTimes(1)
    expect(mockLogRecognitionEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 7,
        method: 'ocr',
        usedFallback: true,
        positionsCount: 0,
        outcome: 'empty',
      }),
    )
  })

  it('辨識失敗：自動退額度、寫入 error 埋點並回 500', async () => {
    mockRecognizePortfolioImage.mockRejectedValue(
      new RecognizeImageError('AI 辨識結果欄位不完整', {
        method: 'ocr',
        usedFallback: true,
        errorClass: 'zod_or_json_invalid',
      }),
    )

    const res = await POST(makeJsonReq('data:image/png;base64,AAAA'))
    expect(res.status).toBe(500)
    expect(mockRefundRecognitionQuota).toHaveBeenCalledTimes(1)
    expect(mockLogRecognitionEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 7,
        method: 'ocr',
        usedFallback: true,
        positionsCount: 0,
        outcome: 'error',
        errorClass: 'zod_or_json_invalid',
      }),
    )
  })
})
