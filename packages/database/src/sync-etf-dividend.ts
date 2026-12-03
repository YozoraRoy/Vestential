/**
 * Issue #263：ETF 配息組成同步（MOPS 分配收益公告 → etf_dividend_composition）。
 *
 * 用法：
 *   npm run sync:etf-dividend --workspace=packages/database -- [--dry-run] [--symbol=00919] [--months=25] [--delay=700]
 *
 * - 預設回補近 25 個月、15 檔熱門配息 ETF；--dry-run 只解析列印、不寫 DB。
 * - 解析不完整（缺評價日/金額/組成）一律標 needs_review 並列入結尾清單，不臆測數字。
 * - 冪等：以 announcement_key（COMP:DATE1:SEQ_NO）upsert，重跑安全。
 */
import {
  getAzurePoolPublic,
  getEtfDividendCompositions,
  migrate,
  upsertEtfDividendComposition,
  type EtfDividendCompositionInput,
} from './db.js'
import {
  parseEvalDateFromSubject,
  parsePdfBodyRatios,
  parsePdfCompositionText,
  splitDividendRatios,
  type CompositionRatios,
} from './fetchers/etf-dividend-parse.js'
import {
  candidatePdfUrls,
  fetchAnnouncementDetail,
  fetchDividendAnnouncements,
  fetchPdfText,
} from './fetchers/mops-etf-dividend.js'

/** 熱門配息 ETF（#132 既有組成表 ∪ #263 規格清單 15 檔；#283 加 0050、006208，共 17 檔）。 */
export const TARGET_SYMBOLS = [
  '0050',
  '0056',
  '006208',
  '00713',
  '00757',
  '00878',
  '00881',
  '00891',
  '00915',
  '00918',
  '00919',
  '00929',
  '00934',
  '00936',
  '00939',
  '00940',
  '00992A',
]

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

function parseArgs(argv: string[]) {
  let dryRun = false
  let months = 25
  let delay = 700
  const symbols: string[] = []
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true
    if (arg.startsWith('--months=')) months = parseInt(arg.split('=')[1], 10) || 25
    if (arg.startsWith('--delay=')) delay = parseInt(arg.split('=')[1], 10) || 700
    if (arg.startsWith('--symbol='))
      for (const s of arg.split('=')[1].split(',')) if (s.trim()) symbols.push(s.trim().toUpperCase())
  }
  return { dryRun, months, delay, symbols: symbols.length ? symbols : TARGET_SYMBOLS }
}

function isoMonthsAgo(months: number): string {
  const d = new Date()
  d.setMonth(d.getMonth() - months)
  return d.toISOString().slice(0, 10)
}

function mergeRatios(
  primary: CompositionRatios | null,
  fallback: CompositionRatios | null,
): CompositionRatios | null {
  if (!primary) return fallback
  if (!fallback) return primary
  return {
    dividend: primary.dividend ?? fallback.dividend,
    interest: primary.interest ?? fallback.interest,
    equalization: primary.equalization ?? fallback.equalization,
    capitalGain: primary.capitalGain ?? fallback.capitalGain,
    other: primary.other ?? fallback.other,
  }
}

interface ReviewItem {
  symbol: string
  announcedAt: string
  reason: string
}

async function main() {
  const { dryRun, months, delay, symbols } = parseArgs(process.argv.slice(2))
  const fromIso = isoMonthsAgo(months)
  const toIso = new Date().toISOString().slice(0, 10)
  console.log(
    `[etf-dividend] window ${fromIso}..${toIso} symbols=${symbols.join(',')} dryRun=${dryRun}`,
  )
  if (!dryRun) {
    // 防靜默假成功：正式環境（有 DATABASE_URL）必須真的連上 Azure SQL。
    // GitHub runner IP 不在防火牆名單時 db 層會退回記憶體 SQLite，寫入全數蒸發
    // 但 exit code 仍為 0——2026-12-02 #273 回補實證。連不上就讓 workflow 紅燈。
    if (process.env.DATABASE_URL) {
      const pool = await getAzurePoolPublic()
      if (!pool) {
        console.error(
          '[etf-dividend] FATAL: DATABASE_URL 已設定但 Azure SQL 連線失敗（疑 runner IP 不在防火牆名單）；中止，避免寫入記憶體 DB 假成功。',
        )
        process.exit(1)
      }
    }
    await migrate()
  }

  let parsed = 0
  let skipped = 0
  let alreadyDone = 0
  const review: ReviewItem[] = []

  for (const symbol of symbols) {
    let refs
    try {
      refs = await fetchDividendAnnouncements(symbol, fromIso, toIso)
    } catch (e) {
      review.push({ symbol, announcedAt: '-', reason: `列表抓取失敗: ${String(e).slice(0, 120)}` })
      continue
    }
    // 續跑支援：DB 已 parsed 的公告直接略過（不重抓明細/PDF），
    // 讓超時中斷後的重跑只需處理剩餘公告；needs_review 的定案公告會重試。
    // 預估（estimated）公告也略過：金額/日期首抓已入庫，組成表本來就不存在
    // （定案是另一則公告），重抓只會在慢速 NAS 上浪費整段時限。
    const doneKeys = new Set<string>()
    if (!dryRun) {
      try {
        for (const row of await getEtfDividendCompositions(symbol)) {
          if (row.parse_status === 'parsed' || row.stage === 'estimated') doneKeys.add(row.announcement_key)
        }
      } catch (e) {
        console.warn(`[etf-dividend] ${symbol} 既有紀錄查詢失敗（不略過）: ${String(e).slice(0, 100)}`)
      }
    }
    console.log(`[etf-dividend] ${symbol}: ${refs.length} announcements, ${doneKeys.size} already done`)
    for (const ref of refs) {
      if (doneKeys.has(`${ref.comp}:${ref.date1}:${ref.seqNo}`)) {
        alreadyDone++
        continue
      }
      await sleep(delay)
      try {
        const detail = await fetchAnnouncementDetail(ref)
        // 期前公告明細 HTML 無（九）下載連結 → 依慣例路徑逐個附件嘗試（404 視為無此附件）
        // 明細表可能在 F02/F03；找到明細表即停，否則保留任一有内文占比的結果
        let pdfUrl: string | null = detail.pdfUrl
        let components = null as ReturnType<typeof parsePdfCompositionText>
        let pdfRatios: CompositionRatios | null = null
        let bodyRatios: CompositionRatios | null = null
        for (const candidate of candidatePdfUrls(ref, detail.pdfUrl)) {
          await sleep(delay)
          try {
            const pdfText = await fetchPdfText(candidate)
            // 安全閘：NAS 慣例路徑可能撞到同發行人同日其他基金的檔案，
            // PDF 内文未提及本代號一律不採信（避免把別檔的組成存進來）
            if (!pdfText.replace(/\s+/g, '').includes(symbol)) continue
            const parsedTable = parsePdfCompositionText(pdfText)
            const parsedBody = parsePdfBodyRatios(pdfText)
            if (parsedTable) {
              components = parsedTable
              pdfRatios = parsedTable.ratios
              bodyRatios = parsedBody
              pdfUrl = candidate
              break
            }
            if (parsedBody && !bodyRatios) {
              bodyRatios = parsedBody
              pdfUrl = candidate
            }
          } catch (e) {
            if (!String(e).includes('404')) {
              console.warn(`[etf-dividend] ${symbol} ${ref.date1} PDF 失敗: ${String(e).slice(0, 100)}`)
            }
          }
        }
        // 交叉核對：PDF 明細表與內文占比摘要若在任一類別衝突 >2pp，
        // 明細表可能因版式/斷字誤置類別（實例：元大表 74.02% 資本利得曾被誤置平準金）→
        // 不採信明細表占比，改用明細 HTML/內文摘要；衝突涉及股利類別時 54C 拆分一併不採信。
        if (pdfRatios && bodyRatios) {
          const tableRatios = pdfRatios
          const body = bodyRatios
          const keys = ['dividend', 'interest', 'equalization', 'capitalGain', 'other'] as const
          const conflicts = keys.filter(
            k => tableRatios[k] != null && body[k] != null && Math.abs(tableRatios[k]! - body[k]!) > 0.02,
          )
          if (conflicts.length) {
            console.warn(
              `[etf-dividend] ${symbol} ${ref.date1} PDF 明細表與內文占比衝突（${conflicts.join(',')}），改採內文/HTML 占比`,
            )
            if (conflicts.includes('dividend')) components = null
            pdfRatios = null
          }
        }
        const ratios = mergeRatios(pdfRatios, mergeRatios(detail.ratios, bodyRatios))
        const split = components ? splitDividendRatios(components.components) : { ratio54c: null, ratio71: null }
        const reasons: string[] = []
        if (!detail.evalDate && !parseEvalDateFromSubject(ref.subject)) reasons.push('缺評價日')
        if (detail.amountPerUnit === null) reasons.push('缺每單位金額')
        if (!ratios || Object.values(ratios).every(v => v === null)) reasons.push('缺組成占比')
        const input: EtfDividendCompositionInput = {
          symbol,
          evalDate: detail.evalDate ?? parseEvalDateFromSubject(ref.subject) ?? ref.announcedAt,
          exDate: detail.exDate,
          payDate: detail.payDate,
          amountPerUnit: detail.amountPerUnit,
          dividendRatio: ratios?.dividend ?? null,
          interestRatio: ratios?.interest ?? null,
          equalizationRatio: ratios?.equalization ?? null,
          capitalGainRatio: ratios?.capitalGain ?? null,
          otherRatio: ratios?.other ?? null,
          dividend54cRatio: split.ratio54c,
          dividend71Ratio: split.ratio71,
          componentsJson: components ? JSON.stringify(components.components) : null,
          stage: ref.stage,
          announcedAt: ref.announcedAt,
          sourceUrl: pdfUrl,
          announcementKey: `${ref.comp}:${ref.date1}:${ref.seqNo}`,
          parseStatus: reasons.length ? 'needs_review' : 'parsed',
          parseSource: components ? 'html+pdf' : detail.ratios ? 'html' : bodyRatios ? 'pdf' : null,
        }
        if (reasons.length) {
          review.push({ symbol, announcedAt: ref.announcedAt, reason: reasons.join('、') })
        } else {
          parsed++
        }
        if (dryRun) {
          console.log(
            `[dry] ${symbol} eval=${input.evalDate} stage=${input.stage} amt=${input.amountPerUnit} ` +
              `div=${input.dividendRatio} int=${input.interestRatio} eq=${input.equalizationRatio} cg=${input.capitalGainRatio} ` +
              `54c=${input.dividend54cRatio} status=${input.parseStatus} src=${input.parseSource}`,
          )
        } else {
          await upsertEtfDividendComposition(input)
        }
      } catch (e) {
        skipped++
        review.push({
          symbol,
          announcedAt: ref.announcedAt,
          reason: `明細抓取失敗: ${String(e).slice(0, 120)}`,
        })
      }
    }
  }

  console.log(
    `[etf-dividend] done. parsed=${parsed} alreadyDone=${alreadyDone} needsReview=${review.length} errors=${skipped}`,
  )
  if (review.length) {
    console.log('[etf-dividend] === needs_review 清單 ===')
    for (const r of review) console.log(`  ${r.symbol} ${r.announcedAt} — ${r.reason}`)
  }
}

main().catch(e => {
  console.error('[etf-dividend] fatal:', e)
  process.exit(1)
})
