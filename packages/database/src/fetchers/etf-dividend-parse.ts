/**
 * Issue #263：MOPS ETF 分配收益公告的純解析函式（無 I/O，可單元測試）。
 *
 * 資料來源（舊版 MOPS，mopsov.twse.com.tw）：
 * - 列表：POST /mops/web/ajax_t108sb30（分配收益公告彙總）
 * - 明細：POST /mops/web/ajax_t108sb19（結構化 HTML，含（八）組成占比與（九）PDF 連結）
 * - PDF：/nas/T108/<COMP><DATE1>F01.pdf（所得類別明細表，含 54C/71 拆分與每單位金額）
 *
 * 原則：解析不到就回 null 讓上層標 needs_review，絕不臆測數字。
 */

/** 民國日期（115/09/14 或 115年9月14日）→ ISO（2026-09-14）。 */
export function rocDateToIso(input: string): string | null {
  const m = input.match(/(\d{2,3})\s*[/年]\s*(\d{1,2})\s*[/月]\s*(\d{1,2})/)
  if (!m) return null
  const year = Number(m[1]) + 1911
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${year}-${pad(month)}-${pad(day)}`
}

/** ISO（2026-09-14）→ MOPS 查詢欄位用民國日期（1150914，無斜線；實測格式）。 */
export function isoToRocDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${y - 1911}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`
}

export interface MopsAnnouncementRef {
  /** 公告日期 ISO */
  announcedAt: string
  /** 發行公司代號（如 A00016） */
  comp: string
  /** MOPS DATE1（YYYYMMDD，西元） */
  date1: string
  /** 公告序號 */
  seqNo: string
  symbol: string
  subject: string
  /** 主旨含「實際配發金額」→ final；「分配事項」→ estimated */
  stage: 'estimated' | 'final'
}

function htmlToLines(html: string): string[] {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&nbsp;/g, ' ')
    .split('\n')
    .map(s => s.trim())
    .filter(Boolean)
}

/** 解析 ajax_t108sb30 列表回應（分配收益公告區段）。 */
export function parseAnnouncementList(html: string): MopsAnnouncementRef[] {
  const out: MopsAnnouncementRef[] = []
  // 每列的詳細資料按鈕 onclick 帶 COMP/DATE1/SEQ_NO，是最可靠的識別來源
  const btnRe =
    /document\.fm1\.COMP\.value='([^']+)';document\.fm1\.DATE1\.value='(\d{8})';document\.fm1\.SEQ_NO\.value='(\d+)'/g
  const buttons: { comp: string; date1: string; seqNo: string; index: number }[] = []
  let bm: RegExpExecArray | null
  while ((bm = btnRe.exec(html)) !== null) {
    buttons.push({ comp: bm[1], date1: bm[2], seqNo: bm[3], index: bm.index })
  }
  if (buttons.length === 0) return out
  const lines = htmlToLines(html)
  for (const btn of buttons) {
    // 以 DATE1 反推公告日期（西元 YYYYMMDD → ISO）
    const announcedAt = `${btn.date1.slice(0, 4)}-${btn.date1.slice(4, 6)}-${btn.date1.slice(6, 8)}`
    // 在純文字行中找這則公告的主旨與代號：主旨行含「之收益」且含「配發」或「分配事項」
    // 以按鈕在原始 HTML 的相對位置不可靠，改以全域掃描主旨行並以序號/日期配對：
    out.push({
      announcedAt,
      comp: btn.comp,
      date1: btn.date1,
      seqNo: btn.seqNo,
      symbol: '',
      subject: '',
      stage: 'estimated',
    })
    void lines
  }
  // 第二段：逐列解析表格（日期|序號|代號|名稱|類型|主旨|公司代號|公司名稱）
  const rowRe =
    /(\d{2,3}\/\d{1,2}\/\d{1,2})\|(\d+)\|([0-9A-Z]{4,6})\|[^|]*\|[^|]*\|([^|]+)\|([A-Z]\d{5})\|/g
  const joined = htmlToLines(html).join('|')
  const rows = new Map<string, { symbol: string; subject: string }>()
  let rm: RegExpExecArray | null
  while ((rm = rowRe.exec(joined)) !== null) {
    const iso = rocDateToIso(rm[1])
    if (!iso) continue
    rows.set(`${rm[5]}:${iso.replace(/-/g, '')}:${rm[2]}`, { symbol: rm[3], subject: rm[4] })
  }
  for (const ref of out) {
    const row = rows.get(`${ref.comp}:${ref.date1}:${ref.seqNo}`)
    if (row) {
      ref.symbol = row.symbol
      ref.subject = row.subject.replace(/\s+/g, '')
      ref.stage = ref.subject.includes('實際配發') ? 'final' : 'estimated'
    }
  }
  return out
}

export interface CompositionRatios {
  dividend: number | null
  interest: number | null
  equalization: number | null
  capitalGain: number | null
  other: number | null
}

export interface AnnouncementDetail {
  evalDate: string | null
  exDate: string | null
  payDate: string | null
  amountPerUnit: number | null
  /** （八）組成占比（0~1）；期前公告 HTML 無此節 → null */
  ratios: CompositionRatios | null
  pdfUrl: string | null
}

/** 從明細 HTML 的分節文字取日期：找「（五）除息交易日」之後第一個民國日期。 */
function dateAfterSection(text: string, sectionMarker: string): string | null {
  const i = text.indexOf(sectionMarker)
  if (i === -1) return null
  const slice = text.slice(i, i + 120)
  const m = slice.match(/(\d{2,3})年(\d{1,2})月(\d{1,2})日/)
  return m ? rocDateToIso(`${m[1]}年${m[2]}月${m[3]}日`) : null
}

/** 從主旨解析評價日：「…115年8月31日之收益分配事項/實際配發金額」。 */
export function parseEvalDateFromSubject(subject: string): string | null {
  const flat = subject.replace(/\s+/g, '')
  // 發行人主旨措辭不一：群益「…日之收益…」、元大「…日評價日…」或「…日收益分配決定做成日…」、
  // 統一「…日評價每受益權單位…」、凱基「…日每受益權單位實際配發…」或「…日收益分配評價結果」
  const m = flat.match(/(\d{2,3})年(\d{1,2})月(\d{1,2})日(?:之收益|評價日|評價|收益分配決定做成日|每受益權單位|收益分配評價結果)/)
  if (m) return rocDateToIso(`${m[1]}年${m[2]}月${m[3]}日`)
  // 只有年月的主旨：國泰「115年1月評價…」/「115年1月收益分配…」、復華「115年08月份…」→ 評價日為該月月底
  const mm = flat.match(/(\d{2,3})年(\d{1,2})月(?:份|評價|收益分配)/)
  if (mm) {
    const year = Number(mm[1]) + 1911
    const month = Number(mm[2])
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  }
  return null
}

/** 解析 ajax_t108sb19 明細回應。 */
export function parseAnnouncementDetail(html: string): AnnouncementDetail {
  const text = htmlToLines(html).join('\n')
  // 明細主旨會被版面折行（日期中間可能斷行），比對時先去空白
  const flat = text.replace(/\s+/g, '')
  // 評價日：主旨「115年8月31日之收益…」或（一）內文「收益評價日…115年8月31日」
  let evalDate: string | null = parseEvalDateFromSubject(flat)
  if (!evalDate) {
    const ev = flat.match(/收益評價日[^。]{0,30}?(\d{2,3})年(\d{1,2})月(\d{1,2})日/)
    if (ev) evalDate = rocDateToIso(`${ev[1]}年${ev[2]}月${ev[3]}日`)
  }
  if (!evalDate) {
    const ev2 = flat.match(/評價日[^。]{0,12}?(\d{2,3})年(\d{1,2})月(\d{1,2})日/)
    if (ev2) evalDate = rocDateToIso(`${ev2[1]}年${ev2[2]}月${ev2[3]}日`)
  }
  const exDate = dateAfterSection(text, '（五）除息交易日')
  const payDate = dateAfterSection(text, '（六）收益分配發放日')
  // 每單位金額：final 看（一）「實際配發金額為新臺幣X元」；estimated 看「預估配發金額為新臺幣X元」；
  // 另有大華式詞序顛倒「預計配發金額每受益權單位為新臺幣X元」（00918 預估公告，#361）
  let amountPerUnit: number | null = null
  const amt =
    text.match(/每受益權單位實際配發金額為新臺幣\s*([\d,]+\.?\d*)\s*元/) ??
    text.match(/每受益權單位預估配發金額為新臺幣\s*([\d,]+\.?\d*)\s*元/) ??
    text.match(/預計配發金額每受益權單位為新臺幣\s*([\d,]+\.?\d*)\s*元/) ??
    text.match(/每受益權單位實際配發金額[^。]{0,10}?([\d,]+\.?\d*)\s*元/)
  if (amt) amountPerUnit = Number(amt[1].replace(/,/g, ''))
  if (amountPerUnit === null) {
    // 國泰式：「每受益單位將配發新台幣0.40 元」
    const cathay = text.match(/每受益單位將配發新台幣\s*([\d,]+\.?\d*)\s*元/)
    if (cathay) amountPerUnit = Number(cathay[1].replace(/,/g, ''))
  }
  if (amountPerUnit === null) {
    // 通用備援：（二）權利分派內容「每壹仟個受益權單位分配現金收益新台幣 X 元整」→ 每單位 X/1000
    const per1000 = text.match(/每壹仟個受益權單位分配現金收益新台幣\s*([\d,]+\.?\d*)\s*元整/)
    if (per1000) amountPerUnit = Number(per1000[1].replace(/,/g, '')) / 1000
  }
  // （八）組成占比
  let ratios: CompositionRatios | null = null
  const ratioOf = (label: string): number | null => {
    const m = text.match(new RegExp(`\\(\\d\\)${label}占比\\s*([\\d.]+)\\s*%`))
    return m ? Number(m[1]) / 100 : null
  }
  if (text.includes('預估收益分配組成占比')) {
    ratios = {
      dividend: ratioOf('股利所得'),
      interest: ratioOf('利息所得'),
      equalization: ratioOf('收益平準金'),
      capitalGain: ratioOf('已實現資本利得'),
      other: ratioOf('其他所得'),
    }
    if (Object.values(ratios).every(v => v === null)) ratios = null
  }
  const pdf = html.match(/nas\/T108\/[\w.]+\.pdf/)
  return {
    evalDate,
    exDate,
    payDate,
    amountPerUnit,
    ratios,
    pdfUrl: pdf ? `https://mopsov.twse.com.tw/${pdf[0]}` : null,
  }
}

/**
 * PDF 抽字常把中文詞從中間斷開（如「已實現資本利 得」「國內財產交易所 得」），
 * 移除「中文字元之間」的空白把詞接回；數字/代號周邊的空白保留（金額與占比靠空白分隔）。
 */
export function healCjkSpaces(text: string): string {
  let out = text
  let prev: string
  do {
    prev = out
    out = out.replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '$1')
  } while (out !== prev)
  return out
}

export interface DividendComponent {
  key: 'dividend' | 'interest' | 'equalization' | 'capital_gain' | 'other'
  /** 所得稅代號（如 54C、71、76、76W），無則 null */
  taxCode: string | null
  amountPerUnit: number | null
  /** 占總配發比例 0~1 */
  ratio: number | null
}

const CATEGORY_KEYS: { marker: string; key: DividendComponent['key'] }[] = [
  { marker: '股利所得', key: 'dividend' },
  { marker: '利息所得', key: 'interest' },
  { marker: '收益平準金', key: 'equalization' },
  { marker: '已實現資本利得', key: 'capital_gain' },
  { marker: '其他所得', key: 'other' },
]

/**
 * 解析 PDF 抽出文字中的「所得類別明細表」。
 * 表格列以 (1)~(5) 編號分隔五大類；每類可有多列（例如股利拆 54C/71 兩列）。
 * 找不到明細表 → 回 null（上層標 needs_review）。
 */
export function parsePdfCompositionText(
  rawText: string,
): { components: DividendComponent[]; ratios: CompositionRatios } | null {
  const text = healCjkSpaces(rawText.replace(/\s+/g, ' '))
  const start = text.indexOf('所得類別組成')
  if (start === -1) return null
  const region = text.slice(start, start + 3000)
  // 以 (1)…(5) 列首切段
  const segRe = /\((\d)\)\s*(股利所得|利息所得|收益平準金|已實現資本利得|其他所得)/g
  const segs: { key: DividendComponent['key']; body: string }[] = []
  let m: RegExpExecArray | null
  const hits: { key: DividendComponent['key']; at: number; len: number }[] = []
  while ((m = segRe.exec(region)) !== null) {
    const cat = CATEGORY_KEYS.find(c => c.marker === m![2])
    if (cat) hits.push({ key: cat.key, at: m.index, len: m[0].length })
  }
  if (hits.length < 3) return null
  for (let i = 0; i < hits.length; i++) {
    const from = hits[i].at + hits[i].len
    const to = i + 1 < hits.length ? hits[i + 1].at : region.length
    segs.push({ key: hits[i].key, body: region.slice(from, to) })
  }
  const components: DividendComponent[] = []
  const ratios: CompositionRatios = {
    dividend: null,
    interest: null,
    equalization: null,
    capitalGain: null,
    other: null,
  }
  const ratioKey: Record<DividendComponent['key'], keyof CompositionRatios> = {
    dividend: 'dividend',
    interest: 'interest',
    equalization: 'equalization',
    capital_gain: 'capitalGain',
    other: 'other',
  }
  for (const seg of segs) {
    // 先去掉括號註記（如「76(76W若為營利事業)」），避免把括號內的變體代號誤當主代號
    seg.body = seg.body.replace(/\([^)]*\)/g, ' ')
    // 段內所有「金額 占比%」配對（子列）；「無」段則無配對
    const pairRe = /([\d,]+\.?\d*)\s+([\d.]+)\s*%/g
    const pairs: { amount: number; ratio: number; at: number }[] = []
    let pm: RegExpExecArray | null
    while ((pm = pairRe.exec(seg.body)) !== null) {
      pairs.push({
        amount: Number(pm[1].replace(/,/g, '')),
        ratio: Number(pm[2]) / 100,
        at: pm.index,
      })
    }
    if (pairs.length === 0) {
      ratios[ratioKey[seg.key]] = 0
      continue
    }
    // 稅代號：段內出現的代號 token（54C/71/76/76W/5D 等），依出現順序對應子列
    const codeRe = /(54C|76W|76|71|5D[0-9A-Z]?|54[A-Z]?)/g
    const codes: { code: string; at: number }[] = []
    let cm: RegExpExecArray | null
    while ((cm = codeRe.exec(seg.body)) !== null) {
      codes.push({ code: cm[1], at: cm.index })
    }
    let total = 0
    for (const pair of pairs) {
      total += pair.ratio
      // 取該配對之前最近的代號
      let taxCode: string | null = null
      for (const c of codes) if (c.at < pair.at) taxCode = c.code
      components.push({
        key: seg.key,
        taxCode,
        amountPerUnit: pair.amount,
        ratio: pair.ratio,
      })
    }
    ratios[ratioKey[seg.key]] = Math.round(total * 10000) / 10000
  }
  return { components, ratios }
}

/** 從 PDF 内文的「X占比 Y%」摘要列取五大類占比（與明細表互為備援/交叉核對）。 */
export function parsePdfBodyRatios(rawText: string): CompositionRatios | null {
  const text = healCjkSpaces(rawText.replace(/\s+/g, ' '))
  const grab = (label: string): number | null => {
    const m = text.match(new RegExp(`${label}占比\\s*([\\d.]+)\\s*%`))
    return m ? Number(m[1]) / 100 : null
  }
  const ratios: CompositionRatios = {
    dividend: grab('股利所得'),
    interest: grab('利息所得'),
    equalization: grab('收益平準金'),
    capitalGain: grab('已實現資本利得'),
    other: grab('其他所得'),
  }
  return Object.values(ratios).some(v => v !== null) ? ratios : null
}

/** 由明細列彙總 54C / 71 占總配發的比例（無明細 → null）。 */
export function splitDividendRatios(components: DividendComponent[]): {
  ratio54c: number | null
  ratio71: number | null
} {
  let r54: number | null = null
  let r71: number | null = null
  for (const c of components) {
    if (c.key !== 'dividend' || c.ratio === null) continue
    // 統一等發行人代號只寫「54」（境內股利），與 54C 同義
    if (c.taxCode === '54C' || c.taxCode === '54') r54 = (r54 ?? 0) + c.ratio
    if (c.taxCode === '71') r71 = (r71 ?? 0) + c.ratio
  }
  const round4 = (v: number | null) => (v === null ? null : Math.round(v * 10000) / 10000)
  return { ratio54c: round4(r54), ratio71: round4(r71) }
}
