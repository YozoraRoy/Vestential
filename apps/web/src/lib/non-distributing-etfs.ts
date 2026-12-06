/**
 * 不配息（累積型）ETF 判定（Issue #328）。
 *
 * 判定依據：公開說明書／投信公告明定收益不分配（全部併入基金資產再投入）。
 * 此類 ETF 在設計上永遠不會有除息／填息事件，填息指標不適用，
 * 不得以「資料不足」（insufficient）呈現。
 *
 * 兩條判定路徑：
 * 1. 槓桿／反向 ETF（代號尾碼 L／R）：台股槓反 ETF 信託契約一律為
 *    「收益全部併入本基金之資產，不予分配」，屬結構性規則（例：00631L／00632R
 *    元大簡式公開說明書基本資料表「收益分配：無」）。
 * 2. 累積型 ETF 逐檔列冊（下方清單，附出處）：未列冊者不臆測，維持 insufficient；
 *    新增標的須附公開說明書或投信公告出處後才可加入。
 */
export const NON_DISTRIBUTING_ETFS: Record<string, { name: string; source: string }> = {
  '009816': {
    name: '凱基台灣TOP50',
    source: '凱基投信：台股首檔不配息再投入被動 ETF，收益不分配（2026-02-03 掛牌）',
  },
  '00407A': {
    name: '凱基台灣主動式',
    source: '凱基投信：主動台股 ETF 不配息再投入（2026 年募集掛牌）',
  },
}

const LEVERAGED_OR_INVERSE_RE = /^\d{4,6}[LR]$/

export function isNonDistributingEtf(symbol: string): boolean {
  const s = symbol.trim().toUpperCase()
  return s in NON_DISTRIBUTING_ETFS || LEVERAGED_OR_INVERSE_RE.test(s)
}
