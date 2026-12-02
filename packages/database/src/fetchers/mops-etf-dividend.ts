/**
 * Issue #263：MOPS ETF 分配收益公告抓取（舊版 MOPS 表單流程）。
 * 純解析邏輯在 etf-dividend-parse.ts；本檔只負責 HTTP 會話與 PDF 下載/抽字。
 */
import { extractText, getDocumentProxy } from 'unpdf'
import {
  isoToRocDate,
  parseAnnouncementDetail,
  parseAnnouncementList,
  type AnnouncementDetail,
  type MopsAnnouncementRef,
} from './etf-dividend-parse.js'

const BASE = 'https://mopsov.twse.com.tw'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * MOPS 連線偶發瞬斷（TypeError: fetch failed，實測連續抓取時發生）與偶發 307：
 * 重試 3 次、指數退避（1.5s/3s）；僅 4xx（除 429）不重試（重試也沒用）。
 */
export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastErr: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn()
    } catch (e) {
      lastErr = e
      const http = e instanceof Error ? /HTTP (\d{3})/.exec(e.message) : null
      if (http) {
        const status = Number(http[1])
        if (status >= 400 && status < 500 && status !== 429) throw e
      }
      if (attempt < 2) await sleep(1500 * 2 ** attempt)
    }
  }
  throw lastErr
}

async function newSession(): Promise<string> {
  const res = await fetch(`${BASE}/mops/web/t108sb30`, {
    headers: { 'user-agent': UA },
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`MOPS t108sb30 HTTP ${res.status}`)
  await res.text()
  const cookies = (res.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ')
  return cookies
}

async function postForm(path: string, fields: Record<string, string>, cookie: string): Promise<string> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'user-agent': UA,
      'content-type': 'application/x-www-form-urlencoded',
      referer: `${BASE}/mops/web/t108sb30`,
      cookie,
    },
    body: new URLSearchParams({ encodeURIComponent: '1', ...fields }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) throw new Error(`MOPS ${path} HTTP ${res.status}`)
  return res.text()
}

/** 查某代號在 [fromIso, toIso] 區間的分配收益公告列表。 */
export async function fetchDividendAnnouncements(
  symbol: string,
  fromIso: string,
  toIso: string,
): Promise<MopsAnnouncementRef[]> {
  return withRetry(async () => {
    const cookie = await newSession()
    const html = await postForm(
      '/mops/web/ajax_t108sb30',
      {
        step: '1',
        firstin: '1',
        announcementType: '1',
        queryRange: '1',
        tra_co_id: symbol,
        co_id: '',
        TYPEK: '',
        commodityType: '',
        noticeDate: '2',
        dateType: '',
        yymmdd1: isoToRocDate(fromIso),
        yymmdd2: isoToRocDate(toIso),
      },
      cookie,
    )
    return parseAnnouncementList(html).filter(r => r.symbol === symbol)
  })
}

/** 取一則公告的明細（結構化欄位 + PDF 連結）。 */
export async function fetchAnnouncementDetail(
  ref: MopsAnnouncementRef,
): Promise<AnnouncementDetail> {
  return withRetry(async () => {
    const cookie = await newSession()
    const html = await postForm(
      '/mops/web/ajax_t108sb19',
      {
        step: '2',
        firstin: '1',
        colorchg: '1',
        COMP: ref.comp,
        DATE1: ref.date1,
        SEQ_NO: ref.seqNo,
        TYPEK: 'pub',
        SKIND: 'F',
      },
      cookie,
    )
    return parseAnnouncementDetail(html)
  })
}

/**
 * 公告 PDF 的候選網址（檔名 = 公司代號 + 公告日期 + F<序>）。
 * 期前公告的明細 HTML 沒有（九）下載連結，但 PDF 仍在慣例路徑上；
 * 一則公告可有多個附件（F01、F02…），明細表不一定在第一個。
 */
export function candidatePdfUrls(ref: MopsAnnouncementRef, detailUrl?: string | null): string[] {
  const urls: string[] = []
  if (detailUrl) urls.push(detailUrl)
  for (const n of ['F01', 'F02', 'F03']) {
    const u = `${BASE}/nas/T108/${ref.comp}${ref.date1}${n}.pdf`
    if (!urls.includes(u)) urls.push(u)
  }
  return urls
}

/** 下載公告 PDF 並抽出純文字（NAS 主機慢且常 hang 住，30 秒視為無回應、換下一個候選；網路瞬斷重試，HTTP 404 不重試）。 */
export async function fetchPdfText(pdfUrl: string): Promise<string> {
  return withRetry(async () => {
    const res = await fetch(pdfUrl, {
      headers: { 'user-agent': UA },
      signal: AbortSignal.timeout(30_000),
    })
    if (!res.ok) throw new Error(`MOPS PDF HTTP ${res.status}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    const pdf = await getDocumentProxy(buf)
    const { text } = await extractText(pdf, { mergePages: true })
    return text
  })
}
