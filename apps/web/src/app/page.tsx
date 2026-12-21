import {
  ArrowRight,
  ArrowRightLeft,
  ArrowUpRight,
  Bot,
  Camera,
  CheckCircle2,
  Clock,
  Coins,
  Database,
  Flame,
  FlaskConical,
  Gauge,
  Gift,
  Newspaper,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react'
import Link from 'next/link'
import { getDict, getLocale } from '@/i18n/server'
import { getCurrentUserFromCookies } from '@/lib/auth'
import { localizePath } from '@/i18n/paths'
import { buildAlternates } from '@/i18n/metadata'
import type { Locale } from '@/i18n/config'
import {
  getCycleEntrySignalsByEdition,
  getLatestCycleEntryMeta,
  getLatestMarketLevel,
  getMarketFocus,
  getTwseDividendsByYear,
  type MarketFocusItem,
} from '@stock/database'
import { getGiftCalendarData } from '@/lib/gift-map'
import { taipeiTodayStr } from '@/lib/twse-calendar'
import { resolveStockName } from '@stock/cycle-entry'
import { normalizeStockCode, resolveStockDisplayName } from '@stock/core'
import { resolveServerStockNames } from '@/lib/stock-names-server'
import { pickTopReads } from '@/lib/market-focus-top-reads'
import { HomeHeroSearch } from '@/components/home-hero-search'
import { TrackedLink } from '@/components/tracked-link'
import { getEtfRebalancePayload } from '@/lib/etf-rebalance-data'
import {
  HomeRebalanceBanner,
  type HomeRebalanceBannerItem,
} from '@/components/home-rebalance-banner'
import { HomeMarketLevelAlertCta } from '@/components/home-market-level-alert-cta'

const BASE_URL = 'https://vestential.com'

export async function generateMetadata() {
  const dict = await getDict()
  const locale = await getLocale()
  const alts = buildAlternates(locale, '/')
  return {
    title: dict.home.metaTitle,
    description: dict.home.metaDesc,
    alternates: alts,
    openGraph: {
      title: dict.home.metaTitle,
      description: dict.home.metaDesc,
      url: alts.canonical,
      siteName: 'Vestential',
      type: 'website',
      locale: locale === 'zh-TW' ? 'zh_TW' : locale,
    },
    twitter: {
      card: 'summary_large_image',
    },
  }
}

function formatShortTime(raw?: string | null): string {
  if (!raw) return ''
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return raw.slice(0, 16)
  const mm = String(dt.getMonth() + 1).padStart(2, '0')
  const dd = String(dt.getDate()).padStart(2, '0')
  const hh = String(dt.getHours()).padStart(2, '0')
  const mi = String(dt.getMinutes()).padStart(2, '0')
  return `${mm}/${dd} ${hh}:${mi}`
}

const HOME_COPY: Record<
  Locale,
  {
    heroBadge: string
    heroTitle: string
    heroSubtitle: string
    heroCtaLevel: string
    heroCtaDca: string
    rhythmCardTitle: string
    rhythmCardLive: string
    taiexLabel: string
    percentileLabel: string
    percentileNote: string
    statusMap: Record<string, { label: string; hint: string; color: string }>
    candidatesTitle: string
    backtestCta: string
    viewAllRhythm: string
    bentoSectionTitle: string
    bentoSectionSub: string
    bentoATag: string
    bentoATitle: string
    bentoADesc: string
    bentoAPreviewStep1: string
    bentoAPreviewStep2: string
    bentoAPreviewNetPnl: string
    bentoAPreviewTaxNote: string
    bentoAPreviewRadarNote: string
    bentoACta: string
    bentoAHonest: string
    bentoBTag: string
    bentoBTitle: string
    bentoBDesc: string
    bentoBCta: string
    bentoBHonest: string
    bentoCTag: string
    bentoCTitle: string
    bentoCDesc: string
    bentoCPortfolioCta: string
    toolAnalyze: string
    toolAnalyzeSub: string
    toolOddLot: string
    toolOddLotSub: string
    toolCashflow: string
    toolCashflowSub: string
    toolExDiv: string
    toolExDivSub: string
    toolGift: string
    toolGiftSub: string
    toolSwap: string
    toolSwapSub: string
    personaIntro: string
    personaChips: string[]
    stepsTitle: string
    step1Title: string
    step1Desc: string
    step2Title: string
    step2Desc: string
    step3Title: string
    step3Desc: string
    calTitle: string
    calExTitle: string
    calGiftTitle: string
    calEmpty: string
    calDaysLeft: string
    calToday: string
    focusTitle: string
    focusSub: string
    focusViewAll: string
    focusDirPos: string
    focusDirNeg: string
    focusDirNeu: string
    focusSourcePrefix: string
    focusDisclaimer: string
    focusExpand: string
    methodTitle: string
    methodDesc: string
    methodCta: string
    trust1Title: string
    trust1Desc: string
    trust2Title: string
    trust2Desc: string
    trust3Title: string
    trust3Desc: string
    trust4Title: string
    trust4Desc: string
  }
> = {
  'zh-TW': {
    heroBadge: '看市場 ➔ 找股票 ➔ 管持股 · 一站式量化工作流',
    heroTitle: '不必每天盯盤，也能把定期定額做對。',
    heroSubtitle:
      '每週看一次大盤水位、算清楚扣完手續費與稅的真實損益，該加碼或該停看時，我們用 Email 通知你。你只需要每週 10 分鐘。',
    heroCtaLevel: '先看本週水位 →',
    heroCtaDca: '免登入先試算定期定額真實年化',
    rhythmCardTitle: '今日市場節奏 Market Rhythm',
    rhythmCardLive: 'TWSE 實盤同步',
    taiexLabel: '台股加權指數 / 估值分位',
    percentileLabel: '綜合估值歷史分位',
    percentileNote: '口徑：PR 為 PE／PB 綜合分位，數字越高代表估值越貴；燈號依 PR 五段判定（<20 極冷、20–40 偏冷、40–60 合理、60–80 偏熱、≥80 過熱）。',
    statusMap: {
      overheated: { label: '水位過熱', hint: '宜嚴控部位、分批停利', color: 'text-rose-400 bg-rose-500/15 border-rose-500/30' },
      high: { label: '水位偏高', hint: '宜分批佈局、不追高', color: 'text-amber-300 bg-amber-500/15 border-amber-500/30' },
      fair: { label: '水位合理', hint: '可依週期訊號穩健配置', color: 'text-sky-300 bg-sky-500/15 border-sky-500/30' },
      low: { label: '水位偏低', hint: '長線價值浮現、分批累積', color: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30' },
      undervalued: { label: '極度低估', hint: '歷史罕見低檔區間', color: 'text-emerald-300 bg-emerald-500/20 border-emerald-500/40' },
    },
    candidatesTitle: '今日 Cycle Entry 篩選候選股',
    backtestCta: '一鍵丟入回測實驗室 →',
    viewAllRhythm: '查看完整大盤水位',
    bentoSectionTitle: '三大核心投資情境',
    bentoSectionSub: '不堆疊冗長功能表，從你的真實投資痛點一鍵切入',
    bentoATag: '【免登入試算】定期定額主軸',
    bentoATitle: '定期定額真實年化健檢（XIRR）',
    bentoADesc:
      '每月扣款到底賺多少？輸入代號與每月金額，扣除折讓手續費、證交稅與配息再投入，算出真實年化 XIRR，並對比一次單筆投入與放定存兩條基準線。',
    bentoAPreviewStep1: '輸入代號＋每月扣款金額',
    bentoAPreviewStep2: '⚡ XIRR 對比單筆與定存',
    bentoAPreviewNetPnl: '真實年化 XIRR（以站上試算為準）',
    bentoAPreviewTaxNote: '稅費折損單獨列出，不灌水',
    bentoAPreviewRadarNote: '免登入，馬上能玩',
    bentoACta: '免登入健檢我的定期定額 →',
    bentoAHonest: '誠實口徑：扣除折讓手續費、證交稅與配息再投入後計算，對比單筆與定存。',
    bentoBTag: '【免登入試算】存股現金流',
    bentoBTitle: '股利現金流試算',
    bentoBDesc: '月領 3,000 起：設定每月稅後實拿目標，看所需本金與 12 個月入帳分佈，把存股變成看得見的月曆。',
    bentoBCta: '試算月領現金流 →',
    bentoBHonest: '誠實口徑：54C 二代健保精算＋平準金穿透，帳面配息不等於實拿。',
    bentoCTag: '【下一步】登入追蹤＋工具箱',
    bentoCTitle: '投資組合追蹤與小資工具箱',
    bentoCDesc: '試算建立信任後，下一步登入追蹤真報酬；工具箱情報照實揭露成本與口徑：',
    bentoCPortfolioCta: '上傳截圖，算我的真實損益 →',
    toolAnalyze: '12 AI 智能體個股分析',
    toolAnalyzeSub: '免登入看摘要 · 登入每日免費 1 次完整分析',
    toolOddLot: '零股盤中即時情報',
    toolOddLotSub: '熱門零股排行；溢價 ≥2% 明確警示，不買貴',
    toolCashflow: '股利現金流試算',
    toolCashflowSub: '從月領 3,000 起的配置與 54C 健保',
    toolExDiv: '🔥 除權息填息追蹤',
    toolExDivSub: '未還原價口徑判定填息，不高估填息率',
    toolGift: '🎁 股東會紀念品地圖',
    toolGiftSub: '1 股可領門檻、最後買進日，含代領成本提醒',
    toolSwap: 'ETF 持股換股試算',
    toolSwapSub: '009816 換 0056：稅費、稅後現金流與損益兩平',
    personaIntro: '我是：',
    personaChips: ['上班族定期定額', '小資零股', '學生第一次', '存股領息', 'ETF 換股'],
    stepsTitle: '每週 10 分鐘，三步驟就好',
    step1Title: '1. 看水位',
    step1Desc: '大盤現在貴還是便宜？先看燈號，再決定本週要不要加碼。',
    step2Title: '2. 健檢定期定額',
    step2Desc: '免登入試算真實年化 XIRR，扣完手續費與稅後再決定要不要調整扣款。',
    step3Title: '3. 追蹤真報酬',
    step3Desc: '上傳券商截圖，扣完手續費、稅與健保費的真實損益一目了然。',
    calTitle: '本週小資行事曆',
    calExTitle: '即將除息',
    calGiftTitle: '紀念品最後買進倒數',
    calEmpty: '本週暫無資料',
    calDaysLeft: '剩 {d} 天',
    calToday: '就是今天',
    focusTitle: '精選 AI 市場焦點',
    focusSub: '嚴選 3 則具明確產業連動之高純度情報，嚴格區分新聞事實與 AI 推論',
    focusViewAll: '查看全部焦點',
    focusDirPos: '偏多解讀',
    focusDirNeg: '偏空解讀',
    focusDirNeu: '中性觀察',
    focusSourcePrefix: '資料來源：',
    focusDisclaimer: 'AI 影響推論僅供研究參考',
    focusExpand: '展開完整分析 →',
    methodTitle: '我們的方法：季線乖離＋水位分位',
    methodDesc: '不猜漲跌。我們用加權指數的本益比歷史分位判斷水位高低，用季線乖離率判斷個股相對位置，所有訊號都附過去 5–15 年的回測勝率、報酬與最大回撤。回測是歷史統計，不保證未來績效；它的用途是讓你在進場前先知道這套紀律過去值多少信任。',
    methodCta: '自己驗證一次 →',
    trust1Title: '權威公開數據源',
    trust1Desc: '串接 TWSE 證交所公開資訊、FinMind 與主流財經媒體',
    trust2Title: '事實與推論透明分離',
    trust2Desc: '嚴格區分「原始財報／新聞事實」與「AI 智能體推論觀點」',
    trust3Title: '策略可重複驗證',
    trust3Desc: '回測實驗室清楚揭露歷史區間、交易稅費成本與回測限制',
    trust4Title: '明確更新時間戳記',
    trust4Desc: '所有大盤水位、進場候選與報價卡片皆標註最後同步時間',
  },
  en: {
    heroBadge: 'Market Rhythm ➔ Stock Research ➔ Portfolio P&L',
    heroTitle: 'Evidence-Based Investing Without Watching the Tape All Day.',
    heroSubtitle:
      'From market valuation gauges, 12-agent AI stock research, and strategy backtesting to broker screenshot P&L tracking—built for busy professionals.',
    heroCtaLevel: 'Check This Week\'s Level →',
    heroCtaDca: 'No login: check my DCA real return',
    rhythmCardTitle: "Today's Market Rhythm",
    rhythmCardLive: 'TWSE Synced',
    taiexLabel: 'TAIEX Index / Valuation Percentile',
    percentileLabel: 'Composite Valuation Percentile',
    percentileNote: 'How to read: PR is the PE/PB composite percentile — higher means more expensive. The gauge follows five PR bands (<20 deep value, 20–40 attractive, 40–60 fair, 60–80 elevated, ≥80 overheated).',
    statusMap: {
      overheated: { label: 'Overheated', hint: 'Trim risk & take partial profits', color: 'text-rose-400 bg-rose-500/15 border-rose-500/30' },
      high: { label: 'Elevated', hint: 'Scale in gradually, avoid chasing', color: 'text-amber-300 bg-amber-500/15 border-amber-500/30' },
      fair: { label: 'Fair Value', hint: 'Deploy steadily on cycle signals', color: 'text-sky-300 bg-sky-500/15 border-sky-500/30' },
      low: { label: 'Attractive', hint: 'Long-term value emerging', color: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30' },
      undervalued: { label: 'Deep Value', hint: 'Rare historical bargain zone', color: 'text-emerald-300 bg-emerald-500/20 border-emerald-500/40' },
    },
    candidatesTitle: "Today's Cycle Entry Candidates",
    backtestCta: 'Send to Backtest Lab →',
    viewAllRhythm: 'Full Valuation Dashboard',
    bentoSectionTitle: 'Three Core Investing Workflows',
    bentoSectionSub: 'High-density tools organized around your real investing decisions',
    bentoATag: '[No Login] DCA First',
    bentoATitle: 'DCA Real Return Check (XIRR)',
    bentoADesc:
      'What has your monthly investing really earned? Enter a ticker and monthly amount to get XIRR after discounted fees, transaction tax and dividend reinvestment, benchmarked against lump-sum and savings deposits.',
    bentoAPreviewStep1: 'Enter ticker + monthly amount',
    bentoAPreviewStep2: '⚡ XIRR vs lump-sum & savings',
    bentoAPreviewNetPnl: 'Real annualized XIRR (per on-site calc)',
    bentoAPreviewTaxNote: 'Fee/tax drag shown separately, never hidden',
    bentoAPreviewRadarNote: 'No login, try it now',
    bentoACta: 'Check my DCA now, no login →',
    bentoAHonest: 'Honest basis: after discounted fees, transaction tax and dividend reinvestment, vs lump-sum and savings.',
    bentoBTag: '[No Login] Dividend Cashflow',
    bentoBTitle: 'Monthly Cashflow Planner',
    bentoBDesc: 'From NT$3,000/mo: set a monthly after-tax target and see required capital plus the 12-month payout calendar.',
    bentoBCta: 'Plan my monthly cashflow →',
    bentoBHonest: 'Honest basis: 54C NHI precision calc + equalization-fund look-through — headline yield is not take-home.',
    bentoCTag: '[Next Step] Track + Toolbox',
    bentoCTitle: 'Portfolio Tracking & Small-Investor Toolbox',
    bentoCDesc: 'After the calculators earn your trust, log in to track real returns; toolbox costs and bases are disclosed as-is:',
    bentoCPortfolioCta: 'Upload a screenshot, see my real P&L →',
    toolAnalyze: '12-Agent AI Stock Analysis',
    toolAnalyzeSub: 'Free summary without login · 1 full analysis/day when logged in',
    toolOddLot: 'Odd-Lot Intraday Radar',
    toolOddLotSub: 'Odd-lot rankings; premiums ≥2% flagged, never overpay',
    toolCashflow: 'Monthly Cashflow Planner',
    toolCashflowSub: 'From NT$3,000/mo, 54C NHI precision calc',
    toolExDiv: '🔥 Ex-Dividend Fill Tracker',
    toolExDivSub: 'Fill judged on unadjusted prices, never overstated',
    toolGift: '🎁 Shareholder Gift Map',
    toolGiftSub: '1-share eligibility, last-buy dates, pickup-cost notes',
    toolSwap: 'ETF Swap Calculator',
    toolSwapSub: '009816 to 0056: taxes, after-tax cashflow & breakeven',
    personaIntro: 'I am:',
    personaChips: ['Office-worker DCA', 'Small-budget odd lots', 'Student first buy', 'Dividend income', 'ETF rebalancing'],
    stepsTitle: '10 Minutes a Week, Three Steps',
    step1Title: '1. Check the Level',
    step1Desc: 'Is the market expensive or cheap right now? See the gauge before you add.',
    step2Title: '2. Check Your DCA',
    step2Desc: 'No-login XIRR check after fees and tax, then decide whether to adjust your monthly amount.',
    step3Title: '3. Track Real Returns',
    step3Desc: 'Upload a broker screenshot and see P&L net of fees, taxes and NHI surcharges.',
    calTitle: "This Week's Small-Investor Calendar",
    calExTitle: 'Going Ex-Dividend Soon',
    calGiftTitle: 'Gift Last-Buy Countdown',
    calEmpty: 'No data this week',
    calDaysLeft: '{d} days left',
    calToday: 'Today',
    focusTitle: 'Curated AI Market Focus',
    focusSub: 'Top 3 sector-relevant briefings with clear separation between source facts and AI inference',
    focusViewAll: 'View All Focus',
    focusDirPos: 'Bullish',
    focusDirNeg: 'Bearish',
    focusDirNeu: 'Neutral',
    focusSourcePrefix: 'Source: ',
    focusDisclaimer: 'AI impact inference for research reference only',
    focusExpand: 'Read Full Analysis →',
    methodTitle: 'Our Method: MA60 Deviation + Valuation Percentiles',
    methodDesc: 'No predictions. We gauge market level with TAIEX PE percentiles and individual positions with quarterly-line deviation, and every signal ships with 5–15 years of backtested win rate, return and max drawdown. Backtests are historical statistics, not a promise of future results.',
    methodCta: 'Verify it yourself →',
    trust1Title: 'Authoritative Data',
    trust1Desc: 'Powered by official TWSE disclosures, FinMind, and major financial news outlets',
    trust2Title: 'Fact vs. AI Separation',
    trust2Desc: 'Strict boundary between raw financial facts and AI agent inferences',
    trust3Title: 'Verifiable Strategies',
    trust3Desc: 'Backtest Lab discloses historical windows, fee/tax assumptions, and limits',
    trust4Title: 'Explicit Timestamps',
    trust4Desc: 'Every market gauge, screener pick, and quote card displays its sync timestamp',
  },
  ja: {
    heroBadge: '市場を見る ➔ 銘柄を探す ➔ 保有資産を管理する',
    heroTitle: '毎日板に張り付かず、根拠ある投資判断を。',
    heroSubtitle:
      '市場水準の判定、12 AI エージェントによる銘柄分析、戦略バックテストから証券スクショ損益管理まで、再現性のある投資リズムを構築。',
    heroCtaLevel: '今週の水準を見る →',
    heroCtaDca: 'ログイン不要：積立の実質利回りを試算',
    rhythmCardTitle: '本日の市場リズム Market Rhythm',
    rhythmCardLive: 'TWSE データ同期',
    taiexLabel: '台湾加権指数 / バリュエーション分位',
    percentileLabel: '総合バリュエーション分位',
    percentileNote: '読み方：PRはPER／PBR総合分位で、高いほど割高です。ゲージはPRの5段階（<20 極度の割安、20–40 割安、40–60 適正、60–80 やや割高、≥80 過熱）で判定します。',
    statusMap: {
      overheated: { label: '過熱圏', hint: 'ポジション管理・分割利確を推奨', color: 'text-rose-400 bg-rose-500/15 border-rose-500/30' },
      high: { label: 'やや割高', hint: '高値掴み注意・分散エントリー', color: 'text-amber-300 bg-amber-500/15 border-amber-500/30' },
      fair: { label: '適正水準', hint: 'シグナルに沿った着実な配分', color: 'text-sky-300 bg-sky-500/15 border-sky-500/30' },
      low: { label: '割安圏', hint: '長期投資の好機・段階的積立', color: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30' },
      undervalued: { label: '極度の割安', hint: '歴史的な低水準ゾーン', color: 'text-emerald-300 bg-emerald-500/20 border-emerald-500/40' },
    },
    candidatesTitle: '本日の Cycle Entry 候補銘柄',
    backtestCta: 'バックテスト実験室で検証 →',
    viewAllRhythm: '市場水準の詳細を見る',
    bentoSectionTitle: '3つのコア投資シナリオ',
    bentoSectionSub: '投資家の実際のアクションに直結する高密度ツール群',
    bentoATag: '【ログイン不要】積立診断',
    bentoATitle: '積立投資リアル利回り診断（XIRR）',
    bentoADesc:
      '毎月の積立は本当にいくら増えた？銘柄と月額を入力し、手数料割引・取引税・配当再投資込みの実質年率XIRRを、一括投資と定期預金と比較できます。',
    bentoAPreviewStep1: '銘柄＋毎月の積立額を入力',
    bentoAPreviewStep2: '⚡ XIRRを一括・預金と比較',
    bentoAPreviewNetPnl: '実質年率XIRR（サイト試算基準）',
    bentoAPreviewTaxNote: '税費の目減りは別途明示し、水増ししません',
    bentoAPreviewRadarNote: 'ログイン不要ですぐ試算',
    bentoACta: 'ログイン不要で積立を診断 →',
    bentoAHonest: '正直な基準：手数料割引・取引税・配当再投資込みで計算し、一括投資と定期預金と比較します。',
    bentoBTag: '【ログイン不要】配当キャッシュフロー',
    bentoBTitle: '月次配当プラン試算',
    bentoBDesc: '月3,000元から：月間手取り目標を設定し、必要元本と12ヶ月の受取分布を確認できます。',
    bentoBCta: '月次キャッシュフローを試算 →',
    bentoBHonest: '正直な基準：54C二代健保精密試算＋平準金（分配原資）透視。表面利回り＝手取りではありません。',
    bentoCTag: '【次のステップ】追跡＋ツール箱',
    bentoCTitle: 'ポートフォリオ追跡＆少額投資ツール箱',
    bentoCDesc: '試算で納得したら、ログインして実質リターンを追跡。ツール箱のコストと基準はそのまま開示します：',
    bentoCPortfolioCta: 'スクショをアップして実質損益を見る →',
    toolAnalyze: '12 AI エージェント銘柄分析',
    toolAnalyzeSub: 'ログイン不要で要約閲覧 · ログインで1日1回無料の完全分析',
    toolOddLot: '単元未満株（零股）情報',
    toolOddLotSub: '人気ランキング；プレミアム≥2%を明示し割高買いを防止',
    toolCashflow: '月次配当プラン試算',
    toolCashflowSub: '月3,000元から、54C健保精密試算',
    toolExDiv: '🔥 権利落ち・配当埋め追跡',
    toolExDivSub: '未調整価格基準で配当埋めを判定し過大表示しません',
    toolGift: '🎁 株主優待マップ',
    toolGiftSub: '1株優待条件・最終買付日・受取代行コスト注記',
    toolSwap: 'ETF乗換試算',
    toolSwapSub: '009816から0056へ：税金・税引後配当・損益分岐',
    personaIntro: '私は：',
    personaChips: ['会社員の積立', '少額の単元未満株', '学生の初購入', '配当生活', 'ETF銘柄入替'],
    stepsTitle: '週10分、3ステップだけ',
    step1Title: '1. 水準を見る',
    step1Desc: '市場は割高か割安か。シグナルを見てから今週の積立を決めます。',
    step2Title: '2. 積立を診断',
    step2Desc: 'ログイン不要で手数料・税金込みの実質年率XIRRを試算し、月額調整を判断します。',
    step3Title: '3. 実質リターンを追う',
    step3Desc: '証券口座のスクショをアップし、手数料・税金控除後の損益を確認します。',
    calTitle: '今週の少額投資カレンダー',
    calExTitle: 'まもなく配当落ち',
    calGiftTitle: '記念品・最終購入カウントダウン',
    calEmpty: '今週のデータはありません',
    calDaysLeft: 'あと{d}日',
    calToday: '本日',
    focusTitle: '厳選 AI 市場フォーカス',
    focusSub: 'セクター連動性の高い3件を厳選し、事実とAI推論を明確に区分',
    focusViewAll: 'すべて見る',
    focusDirPos: '強気材料',
    focusDirNeg: '弱気材料',
    focusDirNeu: '中立',
    focusSourcePrefix: '出典：',
    focusDisclaimer: 'AI推論は研究参考用であり投資助言ではありません',
    focusExpand: '詳細分析を展開 →',
    methodTitle: '私たちの手法：季線乖離＋水準分位',
    methodDesc: '予測はしません。加権指数のPER歴史分位で水準を判断し、季線乖離率で銘柄の位置を測ります。すべてのシグナルに過去5–15年のバックテスト（勝率・リターン・最大ドローダウン）を添えます。バックテストは過去の統計であり、将来の成果を保証するものではありません。',
    methodCta: '自分で検証する →',
    trust1Title: '信頼性の高い公開データ',
    trust1Desc: 'TWSE台湾証取の公式開示データ・FinMind・主要経済メディアと連携',
    trust2Title: '事実とAI推論の明確な分離',
    trust2Desc: '「決算・ニュースの事実」と「AIエージェントの推論」を厳格に区別',
    trust3Title: '検証可能なバックテスト',
    trust3Desc: '検証期間・手数料および税コスト前提・制限事項を透明に開示',
    trust4Title: '更新タイムスタンプの明示',
    trust4Desc: 'すべての市場指標・候補銘柄・株価カードに最終同期時刻を表示',
  },
}

export default async function Home() {
  const dict = await getDict()
  const locale = await getLocale()
  const currentUser = await getCurrentUserFromCookies().catch(() => null)
  const isLoggedIn = Boolean(currentUser)
  const t = HOME_COPY[locale] ?? HOME_COPY['zh-TW']

  // 並行讀取首頁第 2、3、4 層所需的真實動態數據（含安全 fallback）
  const [rawFocus, latestMarketLevel, cycleMeta, giftCal, divRows, etfRebalance] =
    await Promise.all([
      getMarketFocus(20, 2).catch(() => [] as MarketFocusItem[]),
      getLatestMarketLevel().catch(() => null),
      getLatestCycleEntryMeta().catch(() => null),
      getGiftCalendarData({ view: 'active', limit: 200 }).catch(() => null),
      getTwseDividendsByYear(taipeiTodayStr().slice(0, 4)).catch(() => []),
      // Issue #376：只讀既有快取 payload（stats 快照），不觸發重算；失敗降級為不顯示橫幅。
      getEtfRebalancePayload().catch(() => null),
    ])

  // ETF 換股季橫幅窗口（Issue #376）：生效日前 14 天至後 5 天。
  const rebalanceBannerItems: HomeRebalanceBannerItem[] = etfRebalance
    ? [
        ...[...etfRebalance.upcoming, ...etfRebalance.recent]
          .filter((r) => r.daysUntilEffective >= -5 && r.daysUntilEffective <= 14)
          .map((r) => ({
            etfSymbols: [r.etfSymbol],
            effectiveDate: r.effectiveDate,
            adds: r.adds.length,
            removes: r.removes.length,
          })),
        ...etfRebalance.upcomingReviews
          .filter((r) => r.daysUntilEffective >= 0 && r.daysUntilEffective <= 14)
          .map((r) => ({
            etfSymbols: r.etfSymbols,
            effectiveDate: r.effectiveDate,
            adds: null,
            removes: null,
          })),
      ]
        .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
        .slice(0, 6)
    : []

  const todayStr = taipeiTodayStr()
  const calExCandidates = (divRows ?? [])
    .filter((r) => r.ex_date >= todayStr)
    .sort((a, b) => a.ex_date.localeCompare(b.ex_date))
    .slice(0, 3)
  // 名稱改接 DB 股票名稱主檔（全台股・多語系）；查無再退回核心標的池，
  // 最終保底留空，避免池外股票出現「代號 代號」重複渲染（#296）
  const calExNameMap = await resolveServerStockNames(
    calExCandidates.map((r) => r.symbol),
    { source: 'home_calendar' },
  ).catch(() => null)
  const calExList = calExCandidates.map((r) => {
    const code = normalizeStockCode(r.symbol)
    const dbName = calExNameMap
      ? resolveStockDisplayName(r.symbol, calExNameMap[code], locale)
      : ''
    const poolName = resolveStockName(r.symbol, r.symbol)
    const name =
      dbName && dbName.toUpperCase() !== code
        ? dbName
        : poolName && poolName.toUpperCase() !== code
          ? poolName
          : ''
    return {
      symbol: r.symbol,
      name,
      exDate: r.ex_date,
      cash: r.cash_dividend,
    }
  })
  const calGiftList = (giftCal?.items ?? [])
    .filter((g) => g.daysLeft !== null && g.daysLeft >= 0)
    .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
    .slice(0, 3)

  // Issue #331：與 /market-focus「今日必讀」共用同一選材（pickTopReads）與同一新聞池，全站單一排名
  const focusList = pickTopReads(rawFocus, 3).top

  const cycleSignals = cycleMeta?.editionDate
    ? await getCycleEntrySignalsByEdition(cycleMeta.editionDate).catch(() => [])
    : []

  const topCyclePicks = cycleSignals.slice(0, 3).map((s) => ({
    symbol: s.symbol,
    name: resolveStockName(s.symbol, s.name),
    score: s.score,
    price: s.price,
  }))

  // DB level_status 為 extreme_cold/cold/fair/warm/overheated（determineLevelStatus 五段），
  // HOME_COPY statusMap 沿用 high/low/undervalued 命名，須先對照，否則 warm/cold 會誤落「水位偏高」。
  const rawLevelStatus = latestMarketLevel?.level_status ?? 'warm'
  const levelStatusKey =
    rawLevelStatus === 'warm'
      ? 'high'
      : rawLevelStatus === 'cold'
        ? 'low'
        : rawLevelStatus === 'extreme_cold'
          ? 'undervalued'
          : rawLevelStatus
  const statusInfo = t.statusMap[levelStatusKey] ?? t.statusMap.high!
  const percentile =
    typeof latestMarketLevel?.composite_percentile === 'number'
      ? Math.round(latestMarketLevel.composite_percentile)
      : 68

  const graph: object[] = [
    {
      '@type': 'WebSite',
      name: 'Vestential',
      url: BASE_URL,
      description: dict.home.metaDesc,
      inLanguage: ['zh-TW', 'en', 'ja'],
    },
    {
      '@type': 'Organization',
      name: 'Vestential',
      url: BASE_URL,
      description: dict.home.metaDesc,
      slogan: 'Vestential = Vest + Essential',
    },
    {
      '@type': 'WebPage',
      name: dict.home.metaTitle,
      description: dict.home.metaDesc,
      url: `${BASE_URL}/`,
      inLanguage: locale,
      isPartOf: { '@type': 'WebSite', name: 'Vestential', url: BASE_URL },
      dateModified: focusList[0]?.published_at
        ? new Date(focusList[0].published_at).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10),
    },
  ]
  if (focusList.length > 0) {
    graph.push({
      '@type': 'ItemList',
      name: dict.home.marketFocusTitle,
      itemListElement: focusList.map((item, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: item.title,
        url: item.url,
        ...(item.published_at ? { datePublished: new Date(item.published_at).toISOString() } : {}),
      })),
    })
  }
  const schema = { '@context': 'https://schema.org', '@graph': graph }

  return (
    <div className="max-w-6xl mx-auto w-full px-4 py-7 md:py-10 space-y-12">
      {rebalanceBannerItems.length > 0 && (
        <HomeRebalanceBanner locale={locale} items={rebalanceBannerItems} />
      )}
      {/* ═══════════════════════════════════════════════════════════════
          第 2 層：首屏戰情室（Hero Section）— 60% 價值主張+萬用搜尋框 / 40% 今日市場節奏即時卡
         ═══════════════════════════════════════════════════════════════ */}
      <section aria-label={t.heroTitle} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* 左側 60% (7 cols) */}
        <div className="lg:col-span-7 flex flex-col justify-center space-y-5">
          <div className="inline-flex items-center gap-2 self-start rounded-full border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-3 py-1 text-xs font-medium text-[var(--accent)]">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t.heroBadge}</span>
          </div>

          <h1 className="text-3xl sm:text-4xl lg:text-[40px] font-extrabold tracking-tight text-[var(--text-primary)] leading-[1.18]">
            {t.heroTitle}
          </h1>

          <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed max-w-2xl">
            {t.heroSubtitle}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <TrackedLink
              href={localizePath(locale, '/market-level')}
              event="home_cta_click"
              params={{ section: 'hero', target: '/market-level' }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white shadow hover:opacity-90 transition"
            >
              <Gauge className="w-4 h-4" />
              <span>{t.heroCtaLevel}</span>
            </TrackedLink>
            <TrackedLink
              href={localizePath(locale, '/dca-check')}
              event="home_cta_click"
              params={{ section: 'hero', target: '/dca-check' }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/50 bg-[var(--accent)]/10 px-4 py-2.5 text-sm font-bold text-[var(--accent)] hover:bg-[var(--accent)]/20 transition"
            >
              <span>{t.heroCtaDca}</span>
            </TrackedLink>
          </div>

          <div className="pt-1">
            <HomeHeroSearch locale={locale} isLoggedIn={isLoggedIn} />
          </div>
        </div>

        {/* 右側 40% (5 cols)：今日市場節奏（Market Rhythm）真實即時數據卡片 */}
        <div className="lg:col-span-5">
          <div className="h-full rounded-2xl border border-white/10 bg-gradient-to-b from-[var(--bg-card)] to-[var(--bg-secondary)]/80 p-5 flex flex-col justify-between shadow-xl">
            {/* 上半部：台股大盤水位與估值分位指針 */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Gauge className="w-4 h-4 text-[var(--accent)]" />
                  <h2 className="text-sm font-bold text-[var(--text-primary)]">{t.rhythmCardTitle}</h2>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  {latestMarketLevel?.trade_date ?? t.rhythmCardLive}
                </span>
              </div>

              <div className="rounded-xl border border-white/5 bg-black/20 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{t.taiexLabel}</div>
                    <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] mt-0.5">
                      {latestMarketLevel?.taiex
                        ? latestMarketLevel.taiex.toLocaleString('en-US', { maximumFractionDigits: 0 })
                        : '22,850'}
                      {typeof latestMarketLevel?.pe_ratio === 'number' && (
                        <span className="ml-2 text-xs font-normal text-[var(--text-secondary)]">
                          PE {latestMarketLevel.pe_ratio.toFixed(1)}x
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-bold border ${statusInfo.color}`}>
                      {statusInfo.label}
                    </span>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-1">{statusInfo.hint}</div>
                  </div>
                </div>

                {/* 分位指針進度條 */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                    <span>{t.percentileLabel}</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">PR {percentile}</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-gradient-to-r from-emerald-500/40 via-sky-500/40 to-rose-500/50 relative overflow-hidden">
                    <div
                      className="absolute top-0 bottom-0 w-2.5 rounded-full bg-white shadow"
                      style={{ left: `calc(${Math.min(96, Math.max(4, percentile))}% - 5px)` }}
                    />
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">{t.percentileNote}</p>
                </div>
              </div>
            </div>

            {/* 下半部：今日 Cycle Entry 篩選出爐的 3 檔候選股 + 一鍵回測 */}
            <div className="mt-4 pt-3.5 border-t border-white/10">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  {t.candidatesTitle}
                  {cycleMeta?.editionDate ? ` (${cycleMeta.editionDate.slice(5)})` : ''}
                </span>
                <Link
                  href={localizePath(locale, '/market-level')}
                  className="text-xs text-[var(--accent)] hover:underline inline-flex items-center gap-0.5"
                >
                  {t.viewAllRhythm}
                  <ArrowRight className="w-3 h-3" />
                </Link>
              </div>

              {topCyclePicks.length > 0 ? (
                <div className="space-y-1.5">
                  {topCyclePicks.map((pick) => (
                    <div
                      key={pick.symbol}
                      className="flex items-center justify-between rounded-lg bg-white/[0.03] hover:bg-white/[0.06] border border-white/5 px-3 py-1.5 text-xs transition"
                    >
                      <Link
                        href={localizePath(locale, `/cycle-entry?symbol=${encodeURIComponent(pick.symbol)}`)}
                        className="flex items-center gap-2 min-w-0"
                      >
                        <span className="font-mono font-bold text-[var(--accent)]">{pick.symbol}</span>
                        <span className="text-[var(--text-primary)] truncate font-medium">{pick.name}</span>
                      </Link>
                      <Link
                        href={localizePath(locale, `/backtest?symbol=${encodeURIComponent(pick.symbol)}`)}
                        className="shrink-0 text-[11px] font-medium text-emerald-300 hover:text-emerald-200 inline-flex items-center gap-0.5"
                      >
                        <FlaskConical className="w-3 h-3" />
                        <span>{t.backtestCta}</span>
                      </Link>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-lg bg-white/[0.03] border border-white/5 px-3 py-2 text-xs">
                  <span className="text-[var(--text-secondary)]">2330 · 0050 · 2454</span>
                  <Link
                    href={localizePath(locale, '/backtest')}
                    className="font-medium text-emerald-300 hover:underline"
                  >
                    {t.backtestCta}
                  </Link>
                </div>
              )}
              <HomeMarketLevelAlertCta locale={locale} isLoggedIn={isLoggedIn} />
            </div>
          </div>
        </div>
      </section>

      {/* Persona 入口列（Issue #375）：Hero 下方精簡 Chip，連至 /examples 對應錨點 */}
      <nav
        aria-label={t.personaIntro}
        className="-mt-6 flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent)]/[0.07] px-4 py-3.5 shadow-sm"
      >
        <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-extrabold text-[var(--text-primary)]">
          <Users className="h-4 w-4 text-[var(--accent)]" />
          {t.personaIntro}
        </span>
        {['office-worker', 'odd-lot', 'student', 'dividend', 'etf-rebalance'].map((anchor, i) => (
          <TrackedLink
            key={anchor}
            href={`${localizePath(locale, '/examples')}#${anchor}`}
            event="persona_chip_click"
            params={{ persona: anchor }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--accent)]/45 bg-[var(--bg-card)] px-4 py-2.5 text-sm font-bold text-[var(--text-primary)] shadow-sm transition hover:border-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
          >
            {t.personaChips[i]}
            <ArrowRight className="h-3.5 w-3.5" />
          </TrackedLink>
        ))}
      </nav>

      {/* ═══════════════════════════════════════════════════════════════
          第 2.5 層：三步驟（看水位 → 健檢定期定額 → 追蹤真報酬）
         ═══════════════════════════════════════════════════════════════ */}
      <section aria-labelledby="three-steps" className="space-y-4">
        <h2 id="three-steps" className="text-xl md:text-2xl font-bold text-[var(--text-primary)]">
          {t.stepsTitle}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            { title: t.step1Title, desc: t.step1Desc, href: '/market-level' },
            { title: t.step2Title, desc: t.step2Desc, href: '/dca-check' },
            { title: t.step3Title, desc: t.step3Desc, href: '/portfolio' },
          ].map((step) => (
            <TrackedLink
              key={step.href}
              href={localizePath(locale, step.href)}
              event="home_cta_click"
              params={{ section: 'steps', target: step.href }}
              className="group rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5 hover:border-[var(--accent)]/50 transition"
            >
              <div className="text-base font-bold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition">
                {step.title}
              </div>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed mt-1.5">{step.desc}</p>
            </TrackedLink>
          ))}
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════════
          第 3 層：三大情境 Bento Grid（dca-check → cashflow-plan → portfolio＋工具箱）
         ═══════════════════════════════════════════════════════════════ */}
      <section aria-labelledby="bento-workflows" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 id="bento-workflows" className="text-xl md:text-2xl font-bold text-[var(--text-primary)]">
              {t.bentoSectionTitle}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">{t.bentoSectionSub}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* 卡片 A（左側主視覺大卡 7 cols）：【免登入試算】定期定額真實年化健檢 */}
          <div className="lg:col-span-7 rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/35 via-[var(--bg-card)] to-[var(--bg-card)] p-6 flex flex-col justify-between shadow-lg">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-xs font-semibold text-emerald-300">
                <Wallet className="w-3.5 h-3.5" />
                <span>{t.bentoATag}</span>
              </div>

              <h3 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                {t.bentoATitle}
              </h3>

              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                {t.bentoADesc}
              </p>

              {/* 微縮 UI 預覽：輸入代號與月扣金額 ➔ XIRR 對比單筆與定存 */}
              <div className="mt-4 rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 text-[var(--text-primary)] font-medium">
                    <Coins className="w-3.5 h-3.5 text-emerald-400" />
                    {t.bentoAPreviewStep1}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[var(--text-secondary)] hidden sm:inline" />
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {t.bentoAPreviewStep2}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs">
                  <div className="rounded-lg bg-white/[0.04] border border-white/5 p-2.5 sm:col-span-2">
                    <div className="font-bold text-emerald-300 text-sm">{t.bentoAPreviewNetPnl}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t.bentoAPreviewTaxNote}</div>
                  </div>
                  <div className="rounded-lg bg-white/[0.04] border border-white/5 p-2.5 flex flex-col justify-center">
                    <div className="text-[11px] text-[var(--text-secondary)]">0050 · 006208 · 0056</div>
                    <div className="text-xs font-semibold text-[var(--text-primary)] mt-0.5">
                      {t.bentoAPreviewRadarNote}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-[var(--text-secondary)]">{t.bentoAHonest}</p>
            <div className="mt-5 pt-3 flex flex-wrap items-center justify-between gap-3">
              <TrackedLink
                href={localizePath(locale, '/dca-check')}
                event="home_cta_click"
                params={{ section: 'bento_dca', target: '/dca-check' }}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm px-5 py-2.5 transition shadow-md"
              >
                <span>{t.bentoACta}</span>
              </TrackedLink>
            </div>
          </div>

          {/* 右側 5 cols：上下疊放卡片 B 與卡片 C */}
          <div className="lg:col-span-5 flex flex-col gap-5">
            {/* 卡片 B（右上中卡）：【免登入試算】股利現金流試算 */}
            <div className="flex-1 rounded-2xl border border-violet-500/30 bg-gradient-to-br from-violet-950/30 via-[var(--bg-card)] to-[var(--bg-card)] p-5 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/15 border border-violet-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-violet-300">
                  <Coins className="w-3.5 h-3.5" />
                  <span>{t.bentoBTag}</span>
                </div>

                <h3 className="text-lg font-bold text-[var(--text-primary)]">{t.bentoBTitle}</h3>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{t.bentoBDesc}</p>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{t.bentoBHonest}</p>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <TrackedLink
                  href={localizePath(locale, '/cashflow-plan')}
                  event="home_cta_click"
                  params={{ section: 'bento_cashflow', target: '/cashflow-plan' }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)]/20 hover:bg-[var(--accent)]/30 border border-[var(--accent)]/40 text-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold transition"
                >
                  <span>{t.bentoBCta}</span>
                </TrackedLink>
              </div>
            </div>

            {/* 卡片 C（右下橫卡）：【下一步】portfolio＋工具箱（odd-lot／analyze／ex-dividend／gift-map） */}
            <div className="rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5 space-y-3">
              <div>
                <div className="text-[11px] font-semibold text-amber-300">{t.bentoCTag}</div>
                <h3 className="text-base font-bold text-[var(--text-primary)] mt-0.5">{t.bentoCTitle}</h3>
                <p className="text-xs text-[var(--text-secondary)]">{t.bentoCDesc}</p>
              </div>

              <TrackedLink
                href={localizePath(locale, '/portfolio')}
                event="home_cta_click"
                params={{ section: 'bento_portfolio', target: '/portfolio' }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 px-3.5 py-1.5 text-xs font-semibold transition"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{t.bentoCPortfolioCta}</span>
              </TrackedLink>
              <div className="grid grid-cols-2 gap-2.5">
                <TrackedLink
                  href={localizePath(locale, '/odd-lot')}
                  event="home_cta_click"
                  params={{ section: 'bento_toolbox', target: '/odd-lot' }}
                  className="group rounded-xl border border-white/5 bg-white/[0.03] hover:bg-white/[0.07] hover:border-[var(--accent)]/40 p-2.5 transition"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                    <Gauge className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">{t.toolOddLot}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t.toolOddLotSub}</div>
                </TrackedLink>

                <TrackedLink
                  href={localizePath(locale, '/analyze')}
                  event="home_cta_click"
                  params={{ section: 'bento_toolbox', target: '/analyze' }}
                  className="group rounded-xl border border-white/5 bg-white/[0.03] hover:bg-white/[0.07] hover:border-emerald-400/40 p-2.5 transition"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] group-hover:text-emerald-300">
                    <Bot className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                    <span className="truncate">{t.toolAnalyze}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t.toolAnalyzeSub}</div>
                </TrackedLink>

                <TrackedLink
                  href={localizePath(locale, '/ex-dividend')}
                  event="home_cta_click"
                  params={{ section: 'bento_toolbox', target: '/ex-dividend' }}
                  className="group rounded-xl border border-white/5 bg-white/[0.03] hover:bg-white/[0.07] hover:border-emerald-400/40 p-2.5 transition"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] group-hover:text-emerald-300">
                    <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{t.toolExDiv}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t.toolExDivSub}</div>
                </TrackedLink>

                <TrackedLink
                  href={localizePath(locale, '/gift-map')}
                  event="home_cta_click"
                  params={{ section: 'bento_toolbox', target: '/gift-map' }}
                  className="group rounded-xl border border-white/5 bg-white/[0.03] hover:bg-white/[0.07] hover:border-amber-400/40 p-2.5 transition"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] group-hover:text-amber-300">
                    <Gift className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{t.toolGift}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t.toolGiftSub}</div>
                </TrackedLink>

                <TrackedLink
                  href={localizePath(locale, '/etf-swap')}
                  event="home_cta_click"
                  params={{ section: 'bento_toolbox', target: '/etf-swap' }}
                  className="group col-span-2 rounded-xl border border-white/5 bg-white/[0.03] hover:bg-white/[0.07] hover:border-[var(--accent)]/40 p-2.5 transition"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">{t.toolSwap}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t.toolSwapSub}</div>
                </TrackedLink>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════════
          第 3.5 層：本週小資行事曆（即將除息＋紀念品最後買進倒數）
         ═══════════════════════════════════════════════════════════════ */}
      <section aria-labelledby="weekly-calendar" className="space-y-4">
        <h2 id="weekly-calendar" className="text-xl md:text-2xl font-bold text-[var(--text-primary)]">
          {t.calTitle}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-bold text-[var(--text-primary)]">{t.calExTitle}</span>
              <TrackedLink href={localizePath(locale, '/ex-dividend')} event="home_cta_click" params={{ section: 'calendar', target: '/ex-dividend' }} className="text-xs text-[var(--accent)] hover:underline">
                {t.focusViewAll} →
              </TrackedLink>
            </div>
            {calExList.length > 0 ? (
              <div className="space-y-2">
                {calExList.map((item) => (
                  <div key={item.symbol + item.exDate} className="flex items-center justify-between text-xs sm:text-sm">
                    <span className="min-w-0 truncate">
                      <span className="font-mono font-bold text-[var(--accent)]">{item.symbol}</span>{' '}
                      <span className="text-[var(--text-primary)]">{item.name}</span>
                    </span>
                    <span className="shrink-0 text-[var(--text-secondary)]">
                      {item.exDate.slice(5)} · NT${item.cash}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)]">{t.calEmpty}</p>
            )}
          </div>
          <div className="rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-bold text-[var(--text-primary)]">{t.calGiftTitle}</span>
              <TrackedLink href={localizePath(locale, '/gift-map')} event="home_cta_click" params={{ section: 'calendar', target: '/gift-map' }} className="text-xs text-[var(--accent)] hover:underline">
                {t.focusViewAll} →
              </TrackedLink>
            </div>
            {calGiftList.length > 0 ? (
              <div className="space-y-2">
                {calGiftList.map((g) => (
                  <div key={g.id} className="flex items-center justify-between text-xs sm:text-sm">
                    <span className="min-w-0 truncate">
                      <span className="font-mono font-bold text-[var(--accent)]">{g.stockId}</span>{' '}
                      <span className="text-[var(--text-primary)]">{g.stockName}</span>
                      <span className="text-[var(--text-secondary)]"> · {g.giftName}</span>
                    </span>
                    <span className="shrink-0 font-semibold text-amber-300">
                      {g.daysLeft === 0 ? t.calToday : t.calDaysLeft.replace('{d}', String(g.daysLeft))}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)]">{t.calEmpty}</p>
            )}
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════════
          第 4 層：精選 AI 市場焦點（Market Focus）— 3 則高純度情報（桌機 3 欄、手機橫向滑動）
         ═══════════════════════════════════════════════════════════════ */}
      <section aria-labelledby="curated-market-focus" className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Newspaper className="w-5 h-5 text-[var(--accent)]" />
              <h2 id="curated-market-focus" className="text-xl md:text-2xl font-bold text-[var(--text-primary)]">
                {t.focusTitle}
              </h2>
              <span className="rounded-full bg-[var(--accent)]/15 border border-[var(--accent)]/30 px-2 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                TOP 3
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">{t.focusSub}</p>
          </div>
          <Link
            href={localizePath(locale, '/market-focus')}
            className="shrink-0 inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-[var(--accent)] hover:underline"
          >
            <span>{t.focusViewAll}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {focusList.length > 0 ? (
          <div className="flex md:grid md:grid-cols-3 gap-4 overflow-x-auto md:overflow-visible snap-x snap-mandatory pb-2 md:pb-0">
            {focusList.map((item) => {
              const dir =
                item.impact_direction === 'positive'
                  ? { label: t.focusDirPos, cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' }
                  : item.impact_direction === 'negative'
                    ? { label: t.focusDirNeg, cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' }
                    : { label: t.focusDirNeu, cls: 'bg-white/10 text-[var(--text-secondary)] border-white/15' }

              const sectors = (item.affected_sectors ?? '')
                .split(/[,、/｜|]/)
                .map((s) => s.trim())
                .filter((s) => s && s !== '無' && s.toLowerCase() !== 'none')
                .slice(0, 3)

              const oneLineReason = (item.reason || item.summary || '').trim()
              const extUrl = item.source_url || item.url

              return (
                <article
                  key={item.id}
                  className="min-w-[85vw] sm:min-w-[340px] md:min-w-0 snap-start rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5 flex flex-col justify-between hover:border-white/20 transition"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${dir.cls}`}>
                        {dir.label}
                      </span>
                      {sectors.length > 0 && (
                        <div className="flex flex-wrap gap-1 justify-end">
                          {sectors.map((sec) => (
                            <span
                              key={sec}
                              className="px-2 py-0.5 rounded-md bg-[var(--accent)]/10 text-[var(--accent)] text-[11px] font-medium"
                            >
                              #{sec}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <a
                      href={extUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block text-base font-bold text-[var(--text-primary)] hover:text-[var(--accent)] leading-snug transition"
                    >
                      <span>{item.title}</span>
                      <ArrowUpRight className="inline w-4 h-4 ml-1 text-[var(--text-secondary)] group-hover:text-[var(--accent)]" />
                    </a>

                    {oneLineReason && (
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                        {oneLineReason}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 pt-3 border-t border-white/5 space-y-2 text-[11px] text-[var(--text-secondary)]">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span>
                        {t.focusSourcePrefix}
                        <strong className="text-[var(--text-primary)] font-medium">{item.source || '財經媒體'}</strong>
                        {item.published_at ? ` ｜ ${formatShortTime(item.published_at)}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-[var(--text-secondary)]/80">{t.focusDisclaimer}</span>
                      <Link
                        href={localizePath(locale, '/market-focus')}
                        className="shrink-0 font-semibold text-[var(--accent)] hover:underline"
                      >
                        {t.focusExpand}
                      </Link>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <p className="text-sm text-[var(--text-secondary)]">{dict.home.marketFocusEmpty}</p>
        )}
      </section>

      {/* ═══════════════════════════════════════════════════════════════
          第 4.5 層：方法論（Methodology）
         ═══════════════════════════════════════════════════════════════ */}
      <section aria-labelledby="methodology" className="rounded-2xl border border-white/10 bg-[var(--bg-card)] p-6 space-y-2.5">
        <h2 id="methodology" className="text-lg md:text-xl font-bold text-[var(--text-primary)]">
          {t.methodTitle}
        </h2>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{t.methodDesc}</p>
        <TrackedLink
          href={localizePath(locale, '/backtest')}
          event="home_cta_click"
          params={{ section: 'method', target: '/backtest' }}
          className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent)] hover:underline"
        >
          {t.methodCta}
        </TrackedLink>
      </section>

      {/* ═══════════════════════════════════════════════════════════════
          第 5 層：數據透明度與平台承諾（Trust Bar）
         ═══════════════════════════════════════════════════════════════ */}
      <section
        aria-label="Data Transparency and Trust Commitment"
        className="rounded-2xl border border-white/10 bg-[var(--bg-secondary)]/50 p-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center shrink-0">
              <Database className="w-4 h-4" />
            </span>
            <div>
              <div className="text-xs font-bold text-[var(--text-primary)]">{t.trust1Title}</div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed mt-0.5">{t.trust1Desc}</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <div>
              <div className="text-xs font-bold text-[var(--text-primary)]">{t.trust2Title}</div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed mt-0.5">{t.trust2Desc}</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-300 flex items-center justify-center shrink-0">
              <FlaskConical className="w-4 h-4" />
            </span>
            <div>
              <div className="text-xs font-bold text-[var(--text-primary)]">{t.trust3Title}</div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed mt-0.5">{t.trust3Desc}</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-300 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </span>
            <div>
              <div className="text-xs font-bold text-[var(--text-primary)]">{t.trust4Title}</div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed mt-0.5">{t.trust4Desc}</p>
            </div>
          </div>
        </div>
      </section>

      <p className="text-center text-xs text-[var(--text-secondary)]">
        {dict.home.disclaimerShort}
      </p>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />
    </div>
  )
}
