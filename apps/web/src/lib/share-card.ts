/**
 * 工具結果分享卡（Issue #233）：純函式組裝 1080×1350 SVG 圖卡。
 * 元件端將 SVG 柵格化為 PNG 下載；本模組只負責版面字串與隱私遮蔽，
 * 可單測（遮蔽模式不得洩漏絕對金額）。
 */

export interface ShareCardStat {
  label: string
  value: string
  /** 金額類欄位：隱私模式下遮蔽為 ••• */
  amount?: boolean
}

export interface ShareCardInput {
  title: string
  subtitle?: string
  stats: ShareCardStat[]
  /** 卡片頁尾連結（公開頁面網址） */
  url: string
  /** YYYY-MM-DD */
  date: string
  disclaimer: string
  brandTagline: string
}

export const SHARE_CARD_WIDTH = 1080
export const SHARE_CARD_HEIGHT = 1350
export const MASKED_VALUE = '••••••'

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** 隱私模式：amount 欄位值換成遮蔽字串，其餘不動（回傳新陣列）。 */
export function maskStats(stats: ShareCardStat[], hidden: boolean): ShareCardStat[] {
  if (!hidden) return stats
  return stats.map((s) => (s.amount ? { ...s, value: MASKED_VALUE } : s))
}

/** 以字寬單位（CJK=1、其他≈0.55）做簡易折行。 */
export function wrapText(text: string, maxUnits: number, maxLines: number): string[] {
  const lines: string[] = []
  let cur = ''
  let curUnits = 0
  for (const ch of text) {
    const u = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uff60]/.test(ch) ? 1 : 0.55
    if (curUnits + u > maxUnits && cur) {
      lines.push(cur)
      cur = ''
      curUnits = 0
      if (lines.length >= maxLines) break
    }
    cur += ch
    curUnits += u
  }
  if (cur && lines.length < maxLines) lines.push(cur)
  if (lines.length === maxLines && cur && !lines[maxLines - 1]!.endsWith(cur.slice(-1))) {
    // 尚有未排完的字 → 末行加省略號提示
    lines[maxLines - 1] = `${lines[maxLines - 1]!.slice(0, -1)}…`
  }
  return lines
}

export function buildShareCardSvg(input: ShareCardInput): string {
  const stats = input.stats.slice(0, 5)
  const titleLines = wrapText(input.title, 15, 2)
  const subtitleLines = input.subtitle ? wrapText(input.subtitle, 30, 2) : []
  const disclaimerLines = wrapText(input.disclaimer, 44, 2)

  const parts: string[] = []
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}" viewBox="0 0 ${SHARE_CARD_WIDTH} ${SHARE_CARD_HEIGHT}">`,
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0" stop-color="#0f1118"/><stop offset="0.6" stop-color="#1a1d2e"/><stop offset="1" stop-color="#222639"/>` +
      `</linearGradient>` +
      `<linearGradient id="acc" x1="0" y1="0" x2="1" y2="0">` +
      `<stop offset="0" stop-color="#4f8cff"/><stop offset="1" stop-color="#34d399"/>` +
      `</linearGradient></defs>`,
    `<rect width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}" fill="url(#bg)"/>`,
    `<text x="72" y="104" font-family="'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="46" font-weight="800" fill="#4f8cff" letter-spacing="1">Vestential</text>`,
    `<text x="${SHARE_CARD_WIDTH - 72}" y="104" text-anchor="end" font-family="sans-serif" font-size="28" fill="#9aa3b2">${escapeXml(input.date)}</text>`,
    `<rect x="72" y="136" width="120" height="8" rx="4" fill="url(#acc)"/>`,
  )

  let y = 248
  for (const line of titleLines) {
    parts.push(
      `<text x="72" y="${y}" font-family="'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="66" font-weight="700" fill="#e8eaf0">${escapeXml(line)}</text>`,
    )
    y += 84
  }
  for (const line of subtitleLines) {
    parts.push(
      `<text x="72" y="${y + 6}" font-family="'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="31" fill="#c6ccd8">${escapeXml(line)}</text>`,
    )
    y += 48
  }

  y += 36
  for (const s of stats) {
    parts.push(
      `<line x1="72" y1="${y - 34}" x2="${SHARE_CARD_WIDTH - 72}" y2="${y - 34}" stroke="#2c3049" stroke-width="1"/>`,
      `<text x="72" y="${y}" font-family="'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="28" fill="#9aa3b2">${escapeXml(s.label)}</text>`,
      `<text x="72" y="${y + 62}" font-family="'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="56" font-weight="700" fill="#ffffff">${escapeXml(s.value)}</text>`,
    )
    y += 158
  }

  parts.push(
    `<text x="72" y="1212" font-family="sans-serif" font-size="31" font-weight="600" fill="#4f8cff">${escapeXml(input.url.replace(/^https?:\/\//, ''))}</text>`,
    `<text x="72" y="1252" font-family="'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="23" fill="#7a8494">${escapeXml(input.brandTagline)}</text>`,
  )
  let dy = 1290
  for (const line of disclaimerLines) {
    parts.push(
      `<text x="72" y="${dy}" font-family="'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif" font-size="21" fill="#5d6577">${escapeXml(line)}</text>`,
    )
    dy += 28
  }
  parts.push('</svg>')
  return parts.join('')
}
