/**
 * 截圖辨識確認存檔時的「欄位被改旗標」比對工具（Issue #333 選配項）。
 * 比對使用者存檔值與辨識原值，只輸出布林旗標，不記錄個股或圖片內容。
 */

export interface RecognitionPositionSnapshot {
  market?: string
  symbol?: string
  symbolName?: string | null
  shares?: number
  cost?: number
  currentPrice?: number | null
}

export interface RecognitionFieldEdits {
  editedMarket: boolean
  editedSymbol: boolean
  editedSymbolName: boolean
  editedShares: boolean
  editedCost: boolean
  editedCurrentPrice: boolean
  editedAny: boolean
}

function normStr(v: unknown, upper = false): string {
  if (typeof v !== 'string') return ''
  const s = v.trim()
  return upper ? s.toUpperCase() : s
}

function numChanged(orig: unknown, next: unknown, eps = 1e-4): boolean {
  const a = typeof orig === 'number' && Number.isFinite(orig) ? orig : 0
  const b = typeof next === 'number' && Number.isFinite(next) ? next : 0
  return Math.abs(a - b) > eps
}

/** 比對辨識原值與使用者確認值，回傳逐欄是否被改旗標。 */
export function computeRecognitionFieldEdits(
  original: RecognitionPositionSnapshot,
  confirmed: RecognitionPositionSnapshot,
): RecognitionFieldEdits {
  const editedMarket = normStr(original.market).toLowerCase() !== normStr(confirmed.market).toLowerCase()
  const editedSymbol = normStr(original.symbol, true) !== normStr(confirmed.symbol, true)
  const editedSymbolName = normStr(original.symbolName) !== normStr(confirmed.symbolName)
  const editedShares = numChanged(original.shares, confirmed.shares, 1e-6)
  const editedCost = numChanged(original.cost, confirmed.cost, 1e-4)
  const editedCurrentPrice = numChanged(original.currentPrice, confirmed.currentPrice, 1e-4)
  const editedAny =
    editedMarket ||
    editedSymbol ||
    editedSymbolName ||
    editedShares ||
    editedCost ||
    editedCurrentPrice

  return {
    editedMarket,
    editedSymbol,
    editedSymbolName,
    editedShares,
    editedCost,
    editedCurrentPrice,
    editedAny,
  }
}

export interface RecognitionAuditPayload {
  eventId?: number | null
  method?: 'vision' | 'ocr' | 'unknown'
  original: RecognitionPositionSnapshot
}

/** 安全解析 POST /api/portfolio 附帶的可選 recognitionAudit；不合法時靜默忽略。 */
export function parseRecognitionAudit(raw: unknown): RecognitionAuditPayload | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (!obj.original || typeof obj.original !== 'object') return null
  const orig = obj.original as Record<string, unknown>
  const method = obj.method === 'vision' || obj.method === 'ocr' ? obj.method : 'unknown'
  const eventId =
    typeof obj.eventId === 'number' && Number.isFinite(obj.eventId) && obj.eventId > 0
      ? Math.round(obj.eventId)
      : null

  return {
    eventId,
    method,
    original: {
      market: typeof orig.market === 'string' ? orig.market : undefined,
      symbol: typeof orig.symbol === 'string' ? orig.symbol : undefined,
      symbolName: typeof orig.symbolName === 'string' ? orig.symbolName : undefined,
      shares: typeof orig.shares === 'number' ? orig.shares : undefined,
      cost: typeof orig.cost === 'number' ? orig.cost : undefined,
      currentPrice: typeof orig.currentPrice === 'number' ? orig.currentPrice : undefined,
    },
  }
}
