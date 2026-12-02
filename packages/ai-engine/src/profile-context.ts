/**
 * Issue #262：分析用 Company/Fund Profile context 的組裝（純函式，可單測）。
 *
 * 背景：profile 資料來源自 #105 起為 Yahoo `v1/finance/search`，其結構性限制——
 * description 永遠缺失、ETF 永遠沒有 sector/industry。舊組裝把缺值一律印成
 * `N/A`，使分析師對著整片 N/A 自由發揮：有人整篇 disclaim 資料缺失、
 * 有人宣稱「無法識別此標的」，PM 卻照給高信心評級（00919 實例）。
 *
 * 本模組的原則：
 * 1. 只列有值欄位，缺值不印（不再出現 N/A 欄位行）。
 * 2. ETF 的 sector/industry 是「不適用」而非「缺失」，明示之。
 * 3. 資料受限時回傳 quality='limited' 並附明確指令：只能依所附市場資料
 *    分析、不得臆測標的身分、不得宣稱無法識別標的。engine 將 quality
 *    寫入分析紀錄，供摘要層標記低資料品質。
 */
import { AssetType } from '@stock/core'
import type { CompanyProfile } from '@stock/market-data'

export type ProfileQuality = 'full' | 'limited'

export interface ProfileContextResult {
  text: string
  quality: ProfileQuality
}

const LIMITED_NOTE =
  'NOTE: Profile data is limited for this instrument. Base your analysis strictly on the quote, price history and other data provided in this context. Do not speculate about the identity, business or industry of this instrument, and do not state that the instrument cannot be identified.'

function present(v: string | undefined): string | undefined {
  const s = (v ?? '').trim()
  return s ? s : undefined
}

/**
 * 組裝 profile context。
 * - `ticker`：解析後的完整代號（如 00919.TW）；name 與之同值（或與 symbol
 *   同值）代表 profile 查詢未命中、name 是退回代號的 fallback。
 * - quality 判定：
 *   - profile 為 null（查詢拋錯）→ limited
 *   - name 是 fallback（未命中）→ limited
 *   - 個股：sector、industry、description 三者皆缺 → limited
 *   - ETF：sector/industry 結構性不適用，不計入品質判定
 */
export function buildProfileContext(
  profile: CompanyProfile | null | undefined,
  ticker: string,
  assetType: AssetType,
): ProfileContextResult {
  if (!profile) {
    return { text: `Company/Fund Profile:\n${LIMITED_NOTE}`, quality: 'limited' }
  }

  const name = present(profile.name)
  const nameIsFallback =
    !name || name.toUpperCase() === ticker.toUpperCase() || name.toUpperCase() === (profile.symbol ?? '').toUpperCase()
  const sector = present(profile.sector)
  const industry = present(profile.industry)
  const exchange = present(profile.exchange)
  const description = present(profile.description)
  const isEtf = assetType === AssetType.ETF

  const lines: string[] = ['Company/Fund Profile:']
  lines.push(`- Name: ${name ?? ticker}`)
  if (sector) lines.push(`- Sector: ${sector}`)
  if (industry) lines.push(`- Industry: ${industry}`)
  if (isEtf && !sector && !industry) {
    lines.push('- Sector/Industry: not applicable (ETF — a basket of underlying securities)')
  }
  if (exchange) lines.push(`- Exchange: ${exchange}`)
  if (description) lines.push(`- Description: ${description}`)

  const stockProfileEmpty = !isEtf && !sector && !industry && !description
  const quality: ProfileQuality = nameIsFallback || stockProfileEmpty ? 'limited' : 'full'
  if (quality === 'limited') lines.push(LIMITED_NOTE)

  return { text: lines.join('\n'), quality }
}
