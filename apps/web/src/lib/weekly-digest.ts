/**
* 每週投資儀表板（Issue #231）：市場焦點電子報改版為週報。
*
* 寄送節奏：每週一早上（台北）一封。內容結構：
* ① 本週水位與定期定額動作結論（全員）
* ② 訂閱者持股週報（信箱有綁定帳號且有持股者才有：本週損益變化、下週除息/紀念品）
* ③ 本週市場焦點精選（market-focus AI 總覽節選，一次生產三處分發）
* ④ 一個工具小提示（依週次輪替）
*
* 護欄：agent_settings 記錄最後寄送週次（ISO 週），同一週不重寄；
* 沿用 sendMailCore 與 market_focus_subscribers 名單（雙重驗證與退訂不變）。
*/
import {
dbQueryFirst,
getAgentSetting,
getMarketFocus,
getMarketFocusMeta,
getPortfolioRecords,
getTwseDividendsByYear,
listActiveMarketFocusSubscribers,
setAgentSetting,
taipeiTodayStr,
type MarketFocusItem,
type MarketLevelStatus,
type PortfolioRecord,
} from '@stock/database'
import { yahooFinanceProvider} from '@stock/market-data'
import { sendMailCore} from '@/lib/email'
import { computeExLastBuyDate} from '@/lib/ex-dividend-engine'
import { normalizeTwSymbol} from '@/lib/ex-dividend-alerts'
import { getGiftCalendarData} from '@/lib/gift-map'
import { getMarketLevelDashboardData } from '@/lib/market-level'
import { isTwseTradingDay} from '@/lib/twse-calendar'

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL?? 'https://vestential.com').replace(/\/$/, '')

// ─── 純函式（可測試） ────────────────────────────────────────────

/** ISO 週次鍵（以台北日期計算），例：2026-W49。 */
export function taipeiWeekKey(dateStr: string): string {
const d = new Date(`${dateStr}T12:00:00+08:00`)
const day = (d.getUTCDay() + 6) % 7 // Mon=0
d.setUTCDate(d.getUTCDate() - day + 3) // 本週四
const year = d.getUTCFullYear()
const jan1 = new Date(Date.UTC(year, 0, 1, 12))
const week = Math.ceil(((d.getTime() - jan1.getTime()) / 86_400_000 + 1) / 7)
return `${year}-W${String(week).padStart(2, '0')}`
}

/** 依水位燈號給定期定額動作結論（指數層級的紀律建議，非個股買賣建議）。 */
export function dcaActionForLevel(status: MarketLevelStatus): string {
switch (status) {
case 'extreme_cold':
return '水位極冷：維持定期定額，若有閒置資金可依原計畫加碼一檔；不要一次 all-in。'
case 'cold':
return '水位偏冷：維持定期定額，可考慮小幅加碼；紀律比猜底重要。'
case 'fair':
return '水位合理：定期定額照原金額扣款即可，不需要調整。'
case 'warm':
return '水位偏熱：定期定額維持原額，不追高加碼；新增資金可先留現金等回檔。'
case 'overheated':
return '水位過熱：定期定額維持最低紀律金額，暫停額外加碼，並檢查持股集中度。'
default:
return '定期定額照原金額扣款即可，不需要調整。'
}
}

const TOOL_TIPS: { title: string; body: string; path: string}[] = [
{
title: '定期定額體檢（XIRR）',
body: '分期投入不能只看簡化年化。用真實資金時間加權 XIRR 檢視你的定期定額到底賺多少，並和單筆投入、定存比較。',
path: '/dca-check',
},
{
title: '券商截圖算真實損益',
body: '上傳券商 App 截圖，自動算含手續費與交易稅的真實損益，不再被帳面數字騙。',
path: '/portfolio',
},
{
title: '除息行事曆',
body: '未來 30 天誰除息、最後買進日是哪天，一頁看完；開啟 Email 提醒後，除息前 3 天自動通知你。',
path: '/ex-dividend',
},
{
title: '股東會紀念品地圖',
body: '零股也能領紀念品。查你持股的最後買進日與領取方式，別再錯過。',
path: '/gift-map',
},
{
title: '股利現金流配置',
body: '想月領多少股利現金流？輸入目標金額，試算需要的部位與 12 個月發放分布。',
path: '/cashflow-plan',
},
]

/** 依週次輪替工具小提示（同一週全員同一則）。 */
export function pickToolTip(weekKey: string): (typeof TOOL_TIPS)[number] {
const n = Number(weekKey.replace(/\D/g, '')) || 0
return TOOL_TIPS[n % TOOL_TIPS.length]
}

export interface HoldingsDigest {
totalValue: number
weeklyChange: number | null
weeklyChangePct: number | null
upcoming: { symbol: string; name: string; label: string; date: string}[]
}

export interface WeeklyDigestInput {
weekKey: string
weekLabel: string
level: {
statusLabel: string
taiex: number | null
taiexWeeklyChangePct: number | null
compositePercentile: number | null
action: string
}
focusSummary: string
focusItems: { title: string; summary: string | null}[]
tip: (typeof TOOL_TIPS)[number]
holdings: HoldingsDigest | null
recipientEmail: string
unsubscribeToken: string
}

function fmtMoney(n: number): string {
return `NT$${Math.round(n).toLocaleString()}`
}
function fmtPct(n: number | null): string {
if (n === null ||!Number.isFinite(n)) return '—'
return `${n >= 0? '+': ''}${n.toFixed(2)}%`
}
function fmtSignedMoney(n: number): string {
return `${n >= 0? '+': '-'}NT$${Math.abs(Math.round(n)).toLocaleString()}`
}

export function buildWeeklyDigestEmail(input: WeeklyDigestInput): { subject: string; text: string; html: string} {
const { level, holdings} = input
const subject = `每週投資儀表板｜水位${level.statusLabel}，本週這樣做`
const unsubUrl = `${SITE_URL}/api/market-focus/unsubscribe?email=${encodeURIComponent(input.recipientEmail)}&token=${encodeURIComponent(input.unsubscribeToken)}`

const levelText = [
'【本週水位】',
`${level.statusLabel}`,
`加權指數 ${level.taiex!= null? level.taiex.toLocaleString(): '—'} 點（本週 ${fmtPct(level.taiexWeeklyChangePct)}），綜合估值分位 ${level.compositePercentile!= null? level.compositePercentile.toFixed(0): '—'}%。`,
`定期定額結論：${level.action}`,
`→ ${SITE_URL}/market-level?utm_source=weekly_digest`,
].join('\n')

const holdingsText = holdings
? [
'【你的持股本週】',
`目前市值約 ${fmtMoney(holdings.totalValue)}，本週變化 ${holdings.weeklyChange!= null? `${fmtSignedMoney(holdings.weeklyChange)}（${fmtPct(holdings.weeklyChangePct)}）`: '—（資料不足）'}。`,
...(holdings.upcoming.length > 0
? ['下週重要日子：',...holdings.upcoming.map(u => `· ${u.name}（${u.symbol}）${u.label}：${u.date}`)]
: ['下週你的持股沒有除息或紀念品截止日。']),
`→ ${SITE_URL}/portfolio?utm_source=weekly_digest`,
].join('\n')
: null

const focusText = [
'【本週焦點精選】',
input.focusSummary,
...input.focusItems.map(i => `· ${i.title}`),
`→ ${SITE_URL}/market-focus?utm_source=weekly_digest`,
].join('\n')

const tipText = [`【工具小提示】${input.tip.title}`, input.tip.body, `→ ${SITE_URL}${input.tip.path}?utm_source=weekly_digest`].join('\n')

const sections = [levelText, holdingsText, focusText, tipText].filter(Boolean) as string[]
const text = `${input.weekLabel}\n\n${sections.join('\n\n')}\n\n—\n這是 Vestential「每週投資儀表板」，每週一寄送。內容為資訊整理，不是買賣建議。\n退訂：${unsubUrl}`

const sectionHtml = (title: string, bodyHtml: string) =>
`<div style="margin:0 0 22px"><h3 style="margin:0 0 6px;font-size:16px">${title}</h3>${bodyHtml}</div>`
const p = (s: string) => `<p style="margin:0 0 6px;line-height:1.7;color:#334155">${s}</p>`
const link = (path: string, label: string) =>
`<a href="${SITE_URL}${path}?utm_source=weekly_digest" style="color:#2563eb;font-weight:600">${label} →</a>`

const html = `<div style="font-family:-apple-system,'Segoe UI','Microsoft JhengHei',sans-serif;max-width:560px;margin:0 auto;padding:24px">
<p style="color:#64748b;font-size:13px;margin:0 0 16px">${input.weekLabel}</p>
${sectionHtml('本週水位', `${p(`<strong>${level.statusLabel}</strong>｜加權指數 ${level.taiex!= null? level.taiex.toLocaleString(): '—'} 點（本週 ${fmtPct(level.taiexWeeklyChangePct)}），綜合估值分位 ${level.compositePercentile!= null? level.compositePercentile.toFixed(0): '—'}%。`)}${p(`定期定額結論：${level.action}`)}${link('/market-level', '看水位詳情')}`)}
${holdings? sectionHtml('你的持股本週', `${p(`目前市值約 ${fmtMoney(holdings.totalValue)}，本週變化 ${holdings.weeklyChange!= null? `${fmtSignedMoney(holdings.weeklyChange)}（${fmtPct(holdings.weeklyChangePct)}）`: '—（資料不足）'}。`)}${holdings.upcoming.length > 0? p('下週重要日子：' + holdings.upcoming.map(u => `${u.name}（${u.symbol}）${u.label} ${u.date}`).join('；')): p('下週你的持股沒有除息或紀念品截止日。')}${link('/portfolio', '看我的持股')}`): ''}
${sectionHtml('本週焦點精選', `${p(input.focusSummary)}${input.focusItems.map(i => p(`· ${i.title}`)).join('')}${link('/market-focus', '看完整市場焦點')}`)}
${sectionHtml(`工具小提示：${input.tip.title}`, `${p(input.tip.body)}${link(input.tip.path, '馬上試試')}`)}
<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0">
<p style="font-size:12px;color:#94a3b8;line-height:1.8">這是 Vestential「每週投資儀表板」，每週一寄送。內容為資訊整理，不是買賣建議。<br><a href="${unsubUrl}" style="color:#64748b">一鍵退訂</a></p>
</div>`
return { subject, text, html}
}

// ─── 資料組裝 ────────────────────────────────────────────────────

function daysBetween(fromDate: string, toDate: string): number {
const a = new Date(`${fromDate}T12:00:00+08:00`).getTime()
const b = new Date(`${toDate}T12:00:00+08:00`).getTime()
return Math.round((b - a) / 86_400_000)
}
function addDays(dateStr: string, days: number): string {
const d = new Date(`${dateStr}T12:00:00+08:00`)
d.setUTCDate(d.getUTCDate() + days)
return d.toISOString().slice(0, 10)
}

interface DigestBase {
weekKey: string
weekLabel: string
level: WeeklyDigestInput['level']
focusSummary: string
focusItems: { title: string; summary: string | null}[]
tip: (typeof TOOL_TIPS)[number]
}

async function collectBase(today: string): Promise<DigestBase> {
const weekKey = taipeiWeekKey(today)
const { current, history} = await getMarketLevelDashboardData()
const prevRow = history.find(h => h.trade_date < current.tradeDate && daysBetween(h.trade_date, current.tradeDate) >= 4)
const prevTaiex = (prevRow as any)?.taiex?? null
const taiexWeeklyChangePct =
current.taiex!= null && prevTaiex? (current.taiex / prevTaiex - 1) * 100: null
const [meta, items] = await Promise.all([getMarketFocusMeta(), getMarketFocus(3, 7)])
return {
weekKey,
weekLabel: `每週投資儀表板（${today}）`,
level: {
statusLabel: current.statusLabel,
taiex: current.taiex,
taiexWeeklyChangePct,
compositePercentile: current.compositePercentile,
action: dcaActionForLevel(current.levelStatus),
},
focusSummary: meta?.summary?? '本週市場焦點整理中，請至站上查看最新總覽。',
focusItems: (items as MarketFocusItem[]).map(i => ({ title: i.title, summary: i.summary?? null})),
tip: pickToolTip(weekKey),
}
}

async function collectHoldingsDigest(userId: number, today: string): Promise<HoldingsDigest | null> {
const records = await getPortfolioRecords(userId, 200)
const tw = records.filter(r => r.market === 'tw')
if (tw.length === 0) return null
const totalValue = tw.reduce((a, r) => a + (r.market_value || 0), 0)

// 本週損益變化：以 Yahoo 日線最近收盤 vs 5 個交易日前收盤 × 股數估算
let weeklyChange: number | null = null
let changedCount = 0
const start = addDays(today, -20)
const bySymbol = new Map<string, PortfolioRecord[]>()
for (const r of tw) {
const sym = normalizeTwSymbol(r.symbol)
const arr = bySymbol.get(sym)?? []
arr.push(r)
bySymbol.set(sym, arr)
}
let sum = 0
for (const [sym, rows] of bySymbol) {
const history = await yahooFinanceProvider.getHistory(sym, 'TW', start, today).catch(() => [])
const closes = history.map(h => h.close).filter(c => Number.isFinite(c) && c > 0)
if (closes.length < 2) continue
const last = closes[closes.length - 1]
const prev = closes[Math.max(0, closes.length - 6)]
const shares = rows.reduce((a, r) => a + (r.shares || 0), 0)
sum += shares * (last - prev)
changedCount++
}
if (changedCount > 0) weeklyChange = sum
const weeklyChangePct =
weeklyChange!= null && totalValue - weeklyChange > 0? (weeklyChange / (totalValue - weeklyChange)) * 100: null

// 下週（7 天內）除息與紀念品最後買進日
const upcoming: HoldingsDigest['upcoming'] = []
const until = addDays(today, 7)
const year = today.slice(0, 4)
const dividends = await getTwseDividendsByYear(year).catch(() => [])
const divBySymbol = new Map<string, string>()
for (const d of dividends) {
if (d.ex_date > today && d.ex_date <= until) divBySymbol.set(d.symbol, d.ex_date)
}
const { items: gifts} = await getGiftCalendarData({ view: 'active', limit: 1000}).catch(() => ({ items: []}))
const giftBySymbol = new Map<string, string>()
for (const g of gifts) {
if (g.lastBuyDateFull && g.lastBuyDateFull > today && g.lastBuyDateFull <= until) {
giftBySymbol.set(g.stockId, g.lastBuyDateFull)
}
}
for (const [sym, rows] of bySymbol) {
const name = rows[0].symbol_name || sym
const ex = divBySymbol.get(sym)
if (ex) {
const lastBuy = computeExLastBuyDate(ex, isTwseTradingDay)
upcoming.push({ symbol: sym, name, label: `除息（最後買進 ${lastBuy}）`, date: ex})
}
const gift = giftBySymbol.get(sym)
if (gift) upcoming.push({ symbol: sym, name, label: '紀念品最後買進日', date: gift})
}
upcoming.sort((a, b) => a.date.localeCompare(b.date))
return { totalValue, weeklyChange, weeklyChangePct, upcoming}
}

// ─── 寄送主流程 ──────────────────────────────────────────────────

export interface WeeklyDigestRunResult {
today: string
weekKey: string
dryRun: boolean
skipped?: string
subscribers: number
personalized: number
sent: number
sampleGeneric?: { subject: string; text: string}
samplePersonalized?: { subject: string; text: string}
}

export async function sendWeeklyDigest(options: { dryRun?: boolean; force?: boolean} = {}): Promise<WeeklyDigestRunResult> {
const dryRun = options.dryRun === true
const today = taipeiTodayStr()
const base = await collectBase(today)
const result: WeeklyDigestRunResult = {
today,
weekKey: base.weekKey,
dryRun,
subscribers: 0,
personalized: 0,
sent: 0,
}

if (!options.force &&!dryRun) {
const lastWeek = await getAgentSetting('email.last_weekly_digest_week').catch(() => null)
if (lastWeek === base.weekKey) return {...result, skipped: 'already-sent-this-week'}
}

const subscribers = await listActiveMarketFocusSubscribers().catch(() => [])
result.subscribers = subscribers.length

for (const sub of subscribers) {
const user = await dbQueryFirst<{ id: number}>('SELECT id FROM users WHERE email = @email LIMIT 1', {
email: sub.email,
}).catch(() => undefined)
let holdings: HoldingsDigest | null = null
if (user?.id) {
holdings = await collectHoldingsDigest(user.id, today).catch(() => null)
}
if (holdings) result.personalized++
const mail = buildWeeklyDigestEmail({
...base,
holdings,
recipientEmail: sub.email,
unsubscribeToken: sub.token,
})
if (dryRun) {
if (!result.sampleGeneric &&!holdings) result.sampleGeneric = { subject: mail.subject, text: mail.text}
if (!result.samplePersonalized && holdings) result.samplePersonalized = { subject: mail.subject, text: mail.text}
continue
}
const ok = await sendMailCore(mail.subject, mail.text, mail.html, sub.email)
if (ok) result.sent++
}

if (!dryRun && result.sent > 0) {
await setAgentSetting({
key: 'email.last_weekly_digest_week',
value: base.weekKey,
category: 'email',
label: '每週投資儀表板最後寄送週次',
}).catch(() => {})
}
return result
}
