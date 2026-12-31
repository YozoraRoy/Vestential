'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import type { HoldingSignal } from '@/lib/portfolio-signals'
import { SIGNAL_LABEL_ZH, compareHoldingSignals, type SignalSortKey } from '@/lib/portfolio-signals'
import { useTableTypography } from '@/lib/use-table-typography'
import { tableClass, headTrClass } from '@/lib/table-typography'
import { isSameTaiwanDay, taiwanDateStrOf } from '@/lib/portfolio-signal-daily-cache'

type Locale = 'zh-TW' | 'en' | 'ja'

const COPY = {
  'zh-TW': {
    title: 'AI 持股訊號', loading: '載入持股訊號…', empty: '尚無持股，先於持股總覽新增台股或美股持股。',
    symbol: '標的', price: '現價', pnl: '損益%', weight: '權重', score: '偏多偏空', label: '狀態',
    range: '估值參考區間（歷史低檔）', pe: '本益比', ai: '解讀', aiFull: 'AI 解讀此檔', aiRunning: '分析中…', retry: '重新分析',
    stale: '結果非今日產生，可重新分析', cached: '今日已保存結果（同日不重送 AI、不扣額度，明日可再分析）', aiToday: '今日已解讀', batchToday: '今日已全分析',
    disclaimer: '統計方法：估值 40%（PE/PEG/PB 與歷史百分位）＋趨勢 35%（均線/報酬/52週位置）＋體質 25%（不含估值維度）。估值參考區間（歷史低檔）非買進價位、非分析師目標價、非投資建議；本頁為客觀狀態檢視。覆蓋：僅上市台股有 TWSE BWIBBU 近 18 個月歷史區間，上櫃與美股只給估值三態、不產價格區間。',
    terms: '服務條款', cost: '成本', concentration: '集中警示', coverage: '覆蓋',
    bullish: '偏多理由', bearish: '偏空理由', risks: '風險', watch: '觀察點',
    loginHint: 'AI 解讀需登入（一般每日 1 次／管理者無限）',
    tabAll: '全部', tabTw: '台股', tabUs: '美股', tabEmpty: '此市場尚無持股。',
    batch: '一鍵全分析', batchRunning: '全分析中…',
    batchHint: '一次合併解讀目前頁籤全部持股，固定扣 1 次額度（不按檔數計）；同日重按只看保存結果，不重送 AI、不扣額度。',
    batchIncluded: (a: number, b: number) => `納入 ${a} / ${b} 檔${a < b ? '（依權重取前 20 檔）' : ''}`,
    rulesTitle: '規則與數據判斷方式（點開看）',
    rules: [
      '分數怎麼來：總分 -100～+100，由程式依公開法則計算、AI 不參與計分。估值 40%＋趨勢 35%＋體質 25%，缺值的維度不當 0 分，依實際有資料的維度權重重新平均。',
      '估值（40%）：以 Forward PE（無則 Trailing PE）對數尺度計分（PE 10 約 +50、20 約 0、40 約 -60），輔以 PEG（1 約 +50）；金融股改以 PB 為主。上市台股另計歷史 PE/PB 百分位（TWSE BWIBBU 近 18 個月，百分位越低越便宜、分數越高）；上櫃與美股無歷史 band，改靜態估值對照並明示。PE 為負（虧損）不計估值分。',
      '趨勢（35%）：現價相對 MA20／60／240 的乖離（年線權重最高）、近 6 月報酬、52 週價格位置（越接近高點分數越高）。',
      '體質（25%）：沿用持股健檢的獲利能力、財務安全、股東回報三維（刻意排除估值維度，避免與估值 40% 重複計分）。',
      '狀態標籤：≥50 偏多（強）、20～49 偏多、-19～19 中性、-49～-20 偏空、≤-50 偏空（強）。這是客觀狀態描述，不是買賣指令。單檔權重 ≥30% 另標集中警示，與分數分開、不扣分。',
      '資料不足：有效權重覆蓋 <60% 不給總分、標「資料不足」，不硬湊。ETF 不套本益比、不給總分，改趨勢／配息殖利率／52 週回撤三卡。',
      '估值三態與低檔區間：有可靠歷史 band 時以百分位判讀（<=20 偏便宜、20–80 普通、>80 偏貴），無 band 改用綜合估值分數（>=20 偏便宜、<=-20 偏貴、其間普通），依據明示於結論卡；兩者方向相反時另加估值分歧提醒。估值參考區間（歷史低檔）＝每股盈餘（或淨值）× 歷史 PE（或 PB）的 P20–P50，僅上市台股（一般股 PE、金融股 PB）且樣本 ≥60、最新樣本 <=14 日曆日才產出；ETF 改年線中位帶位階（槓桿型不產區間）；資料不足、Trailing PE <=0 或 >100、PB <=0 或 >20、Forward/Trailing 落差逾 2 倍、區間上下緣異常時不產出，上櫃與美股只給三態。它非買進價位、非分析師目標價、非投資建議。',
      '數據來源：持股與成本來自你的持股紀錄；基本面與歷史價來自 Yahoo Finance；歷史 PE/PB 來自證交所 BWIBBU。展開任一列可看該檔覆蓋率、各維度分數與判斷註記、公式與樣本數。',
      'AI 的角色：AI 只解讀程式算好的數據包，不得引入包外數字（系統會做數字白名單檢查，超出容差就重試，仍失敗改給確定性摘要）。',
      '額度怎麼扣：確定性訊號與圖表免費、免登入可看。AI 解讀需登入，一般帳號全站共用每日 1 次、管理者無限（用量照常記錄）。單檔解讀扣 1 次；一鍵全分析是一次合併呼叫解讀目前頁籤全部持股（上限 20 檔、依權重取前段），固定扣 1 次、不按檔數計——所以一般帳號每天也能用一次全分析看完整組合，逐檔深入再用單檔解讀。同一檔（或同一全分析範圍）同一天只送一次 AI：同日重按只回保存結果、不重送、不扣額度，價格或持股變動也不例外，新加入的持股可改用單檔解讀。隔日結果標過期，按重新分析才再扣。AI 失敗降級的確定性摘要不鎖定、額度自動返還，可同日重試。',
    ],
  },
  en: {
    title: 'AI Holding Signals', loading: 'Loading signals…', empty: 'No holdings yet. Add Taiwan or US holdings first.',
    symbol: 'Symbol', price: 'Price', pnl: 'P&L %', weight: 'Weight', score: 'Bull/Bear', label: 'State',
    range: 'Valuation range (historical low)', pe: 'P/E', ai: 'AI', aiFull: 'AI read for this holding', aiRunning: 'Working…', retry: 'Re-analyze',
    stale: 'Result is not from today; you can re-analyze', cached: 'Saved today (same-day re-press does not resend AI or use quota; re-analyze tomorrow)', aiToday: 'Read today', batchToday: 'Analyzed today',
    disclaimer: 'Method: valuation 40% + trend 35% + quality 25% (excl. valuation). The valuation range (historical low) is not a buying price, not an analyst target price, and not investment advice. Only TW-listed stocks have the TWSE BWIBBU 18-month range; OTC/US show the valuation state only, with no price range.',
    terms: 'Terms', cost: 'Cost', concentration: 'Concentration', coverage: 'Coverage',
    bullish: 'Bullish points', bearish: 'Bearish points', risks: 'Risks', watch: 'Watch points',
    loginHint: 'AI read requires sign-in (regular 1/day, admins unlimited)',
    tabAll: 'All', tabTw: 'Taiwan', tabUs: 'US', tabEmpty: 'No holdings in this market yet.',
    batch: 'Analyze all', batchRunning: 'Analyzing all…',
    batchHint: 'One combined read of every holding in this tab; costs 1 quota unit total, not per holding. Same-day re-press only shows the saved result, without resending AI or using quota.',
    batchIncluded: (a: number, b: number) => `Covered ${a} / ${b} holdings${a < b ? ' (top 20 by weight)' : ''}`,
    rulesTitle: 'How scores and data are judged (tap to expand)',
    rules: [
      'Score: -100 to +100, computed by fixed rules; AI never scores. Valuation 40% + trend 35% + quality 25%. Missing dimensions are excluded and weights re-normalized, never treated as 0.',
      'Valuation (40%): Forward P/E (else trailing) on a log scale (P/E 10 ≈ +50, 20 ≈ 0, 40 ≈ -60), plus PEG; financials use P/B. TW listed stocks also use their 18-month TWSE BWIBBU P/E/P/B percentile; OTC and US stocks use static valuation, labelled as such. Negative P/E scores nothing.',
      'Trend (35%): price vs MA20/60/240 (longest weighted most), 6-month return, and position within the 52-week range.',
      'Quality (25%): profitability, financial safety and shareholder return from the holding health check, excluding its valuation dimension to avoid double counting.',
      'Labels: ≥50 strongly bullish, 20–49 bullish, -19–19 neutral, -49–-20 bearish, ≤-50 strongly bearish. Objective states, not trade instructions. Weight ≥30% adds a separate concentration warning without changing the score.',
      'Insufficient data: coverage below 60% of total weight means no score. ETFs get trend/yield/drawdown cards instead of a P/E score.',
      'Valuation state and low range: with a reliable historical band, percentile decides (<=20 cheap, 20-80 fair, >80 expensive); otherwise the composite valuation score decides (>=20 cheap, <=-20 expensive, otherwise fair), with the basis stated on the conclusion card and a divergence note when the two disagree in direction. The valuation range (historical low) is EPS (or book value) × historical P/E (or P/B) P20-P50, only for TW-listed stocks (P/E generally, P/B for financials) with >=60 samples and the latest sample within 14 calendar days; ETFs use a moving-average band position (leveraged: no range); suppressed for insufficient data, trailing P/E <=0 or >100, P/B <=0 or >20, forward/trailing gap >2x, or abnormal range edges. OTC/US show the state only. It is not a buying price, not an analyst target price, and not investment advice.',
      'Sources: your holding records; Yahoo Finance fundamentals and price history; TWSE BWIBBU for historical multiples. Expand any row for coverage, dimension scores, formula and sample size.',
      'AI role: interprets the computed packet only; numbers are whitelist-checked, with retry then a deterministic fallback summary.',
      'Quota: signals and charts are free. AI reads need sign-in: regular accounts share 1/day site-wide, admins are unlimited (usage still recorded). A single-holding read costs 1. Analyze-all is one combined call for the whole tab (max 20 holdings by weight) and also costs exactly 1, not per holding. Each holding (or analyze-all scope) is sent to AI at most once per day: same-day re-press returns the saved result without resending or using quota, even if prices or holdings changed; newly added holdings can use a single-holding read. Next-day results are marked stale and only cost again when re-run. Deterministic fallback summaries are not locked, are refunded, and can be retried the same day.',
    ],
  },
  ja: {
    title: 'AI 保有銘柄シグナル', loading: '読み込み中…', empty: '保有銘柄がありません。',
    symbol: '銘柄', price: '現在値', pnl: '損益%', weight: '比率', score: '強弱', label: '状態',
    range: 'バリュエーション参考レンジ（過去低位）', pe: 'PER', ai: 'AI', aiFull: 'この銘柄をAI解釈', aiRunning: '分析中…', retry: '再分析',
    stale: '本日の結果ではありません。再分析できます', cached: '本日保存済み（同日の再押下ではAI再送・枠消費なし、再分析は明日）', aiToday: '本日解釈済み', batchToday: '本日一括分析済み',
    disclaimer: '算出方法：バリュエーション40%＋トレンド35%＋体質25%。参考レンジ（過去低位）は買い付け価格ではなく、アナリスト目標株価でも投資助言でもありません。台湾上場株のみTWSE BWIBBU過去18か月のレンジを表示し、店頭・米国株は評価三態のみで価格レンジは出しません。',
    terms: '利用規約', cost: '取得単価', concentration: '集中警告', coverage: 'カバー率',
    bullish: '強気材料', bearish: '弱気材料', risks: 'リスク', watch: '注目点',
    loginHint: 'AI解釈はログイン必須（一般1日1回／管理者は無制限）',
    tabAll: 'すべて', tabTw: '台湾株', tabUs: '米国株', tabEmpty: 'この市場の保有銘柄はありません。',
    batch: '一括AI分析', batchRunning: '一括分析中…',
    batchHint: '現在のタブの全保有銘柄を1回の呼び出しで解釈し、枠は銘柄数によらず1回分のみ。同日の再押下は保存済み結果の表示のみで、AI再送・枠消費なし。',
    batchIncluded: (a: number, b: number) => `対象 ${a} / ${b} 銘柄${a < b ? '（比率上位20銘柄）' : ''}`,
    rulesTitle: '算出ルールとデータ判定（タップで展開）',
    rules: [
      'スコア：-100〜+100 を固定ルールで計算し、AIは採点しません。バリュエーション40%＋トレンド35%＋体質25%。欠けた次元は0扱いせず、残りの重みで再平均します。',
      'バリュエーション（40%）：予想PER（なければ実績PER）を対数尺度で採点（PER10≈+50、20≈0、40≈-60）、PEGを補助、金融株はPBR中心。台湾上場株はTWSE BWIBBU過去18か月のPER/PBRパーセンタイルも使用。店頭・米国株は静的評価で明示。PERマイナスは採点なし。',
      'トレンド（35%）：MA20/60/240との乖離、6か月リターン、52週レンジ内の位置。',
      '体質（25%）：収益力・財務安全性・株主還元（バリュエーション次元は二重計上回避のため除外）。',
      'ラベル：50以上 強気（強）、20〜49 強気、-19〜19 中立、-49〜-20 弱気、-50以下 弱気（強）。売買指示ではありません。比率30%以上は集中警告を別途表示。',
      'データ不足：カバー率60%未満はスコアなし。ETFはPERで採点せずトレンド/利回り/下落率の3カード。',
      '評価三態と低位レンジ：信頼できる過去bandがある場合はパーセンタイル（<=20 割安、20–80 普通、>80 割高）、なければ総合バリュエーションスコア（>=20 割安、<=-20 割高、その間は普通）で判定し、根拠を結論カードに明示、方向が逆の場合は乖離注意を表示。参考レンジ（過去低位）はEPS（またはBPS）×過去PER（PBR）のP20–P50で、台湾上場株（一般株PER、金融株PBR）かつサンプル60以上・最新サンプル14暦日以内のみ。ETFは移動平均バンド位置（レバレッジ型はレンジなし）；データ不足、実績PER<=0・100超、PBR<=0・20超、予想/実績PER差2倍超、レンジ端異常では非表示。店頭・米国株は三態のみ。買い付け価格ではなく、アナリスト目標株価でも投資助言でもありません。',
      'データ源：保有記録、Yahoo Finance、TWSE BWIBBU。各行を展開するとカバー率・次元別スコア・式・サンプル数を確認できます。',
      'AIの役割：計算済みデータの解釈のみ。数値はホワイトリスト照合し、失敗時は再試行のうえ確定性サマリーに降格します。',
      '枠：シグナルとチャートは無料。AI解釈はログイン必須で一般は全サイト共通1日1回、管理者は無制限（利用記録あり）。個別解釈は1回分。一括AI分析はタブ全体を1回で解釈（上限20銘柄）し、銘柄数によらず1回分のみ。同一銘柄（または同一一括範囲）のAI送信は1日1回まで：同日の再押下は保存済み結果のみ表示し、価格・保有変動があっても再送・消費しません。新規追加銘柄は個別解釈を利用できます。翌日の結果は古いものとして表示され、再分析時のみ消費します。AI失敗時の確定性サマリーは固定されず、返還のうえ同日再試行できます。',
    ],
  },
} as const

// #441 結論卡三語文案（依 conclusion state/code 組句，數字全來自確定性引擎）
const CONCLUSION_COPY = {
  'zh-TW': {
    valuation: '估值三態', conclusion: '結論', watchTitle: '觀察／失效條件',
    cheap: '偏便宜', fair: '普通', expensive: '偏貴', insufficient: '資料不足', etf: 'ETF 價格位階',
    strong: '趨勢偏強', neutral: '趨勢中性', weak: '趨勢偏弱', trendInsufficient: '趨勢資料不足',
    summary: (v: string, t: string) => `估值${v}，${t}。`,
    summaryInsufficient: (t: string) => `估值資料不足，${t}。`,
    summaryEtf: (pos: string, t: string) => `ETF 不套本益比估值，${pos}，${t}。`,
    etfPos: (pos: number | null, dd: number | null) => pos == null ? '52 週價格位置資料不足'
      : `價格位於 52 週區間 ${pos}% 位置${dd != null ? `、距 52 週高點 ${dd}%` : ''}`,
    basisPercentile: (basis: string, pct: number, n: number, date: string) =>
      `依據：歷史${basis}百分位 ${pct}（樣本 ${n}，資料日 ${date}）；<=20 偏便宜、20–80 普通、>80 偏貴`,
    basisScore: (score: number) => `依據：無可靠歷史 band，改用綜合估值分數 ${score}；>=20 偏便宜、-20–20 普通、<=-20 偏貴`,
    basisInsufficient: '依據：無可靠歷史 band 且綜合估值分數資料不足，不硬貼三態',
    basisEtf: '依據：ETF 年線中位帶位階（rawClose MA240，120–239 天 MA120 暫代，<120 天樣本不足；指數+15%/高息+10%/債券+8%；槓桿型以 52 週回撤判位階不產區間），不套估值三態',
    etfLow: '低位階', etfMid: '中位階', etfHigh: '高位階', etfInsufficient: '歷史樣本不足', pricePosition: '價格位階', yieldLabel: '殖利率',
    divergence: (v: string, score: number | null, sv: string) =>
      `估值分歧提醒：歷史百分位判${v}，但綜合估值分數 ${score} 判${sv}，兩者方向相反`,
    rangeDisclaimer: '非買進價位、非分析師目標價、非投資建議',
    distance: '距現價', dataDate: '資料日',
    rangeLine: (low: string, high: string, gapLow: number, gapHigh: number) =>
      `${low} – ${high}（距現價 ${gapLow}% ～ ${gapHigh}%）`,
    notes: {
      etf: 'ETF 不套 PE/PB 估值區間，沿用趨勢／殖利率／回撤三卡',
      insufficient_data: '估值資料不足，不產價格區間',
      extreme_pe: 'Trailing PE <=0 或 >100，不產價格區間',
      extreme_pb: 'PB <=0 或 >20，不產價格區間',
      forward_trailing_gap: 'Forward/Trailing PE 落差逾 2 倍，不產價格區間',
      otc_no_band: '上櫃股無 TWSE BWIBBU 歷史 band，只給估值三態、不產價格區間',
      us_no_band: '美股無 TWSE BWIBBU 歷史 band，只給估值三態、不產價格區間',
      no_band: '無上市 TWSE BWIBBU 歷史 band（上櫃或資料缺），只給估值三態、不產價格區間',
      sample_insufficient: '歷史樣本不足（<60），不產價格區間',
      stale_band: '歷史 band 最新樣本已逾 14 日曆日，不產價格區間',
      missing_band_date: '歷史 band 缺最新樣本日期，不產價格區間',
      basis_mismatch: '歷史 band 基準與類別不符（一般股 PE／金融股 PB），不產價格區間',
      abnormal_edges: '區間上下緣異常（P20 須為正且低於 P50），不產價格區間',
      price_insufficient: '現價資料不足，不產價格區間',
    },
    conditions: {
      ma60_above: (v: number | null) => `現價在 MA60（${v}）上方；收盤跌破 MA60 時趨勢判讀條件改變`,
      ma60_below: (v: number | null) => `現價在 MA60（${v}）下方；收盤站上 MA60 時趨勢判讀條件改變`,
      ma240_above: (v: number | null) => `現價在 MA240（${v}）上方；收盤跌破 MA240 時長線趨勢判讀條件改變`,
      ma240_below: (v: number | null) => `現價在 MA240（${v}）下方；收盤站上 MA240 時長線趨勢判讀條件改變`,
      percentile_le_20: () => '歷史百分位升破 20 時，估值三態由偏便宜改為普通',
      percentile_gt_80: () => '歷史百分位降至 80 以下時，估值三態由偏貴改為普通',
      percentile_20_80: () => '歷史百分位降至 20 以下改判偏便宜、升破 80 改判偏貴',
      score_ge_20: () => '綜合估值分數降至低於 20 時，估值三態由偏便宜改為普通',
      score_le_minus_20: () => '綜合估值分數升至高於 -20 時，估值三態由偏貴改為普通',
      score_between: () => '綜合估值分數升至 20 以上改判偏便宜、降至 -20 以下改判偏貴',
      etf_drawdown: () => 'ETF 以趨勢／殖利率／52 週回撤三卡判讀，不套 PE 三態；區間為歷史價格位階',
      insufficient_data: () => '估值資料補齊（歷史 band 或 PE/PB 等倍數）後才判讀三態',
    },
  },
  en: {
    valuation: 'Valuation', conclusion: 'Conclusion', watchTitle: 'Watch / invalidation conditions',
    cheap: 'cheap', fair: 'fair', expensive: 'expensive', insufficient: 'insufficient data', etf: 'ETF price position',
    strong: 'trend strong', neutral: 'trend neutral', weak: 'trend weak', trendInsufficient: 'trend data insufficient',
    summary: (v: string, t: string) => `Valuation ${v}, ${t}.`,
    summaryInsufficient: (t: string) => `Valuation data insufficient, ${t}.`,
    summaryEtf: (pos: string, t: string) => `ETF (no P/E valuation): ${pos}, ${t}.`,
    etfPos: (pos: number | null, dd: number | null) => pos == null ? '52-week position unavailable'
      : `price at ${pos}% of its 52-week range${dd != null ? `, ${dd}% from the 52-week high` : ''}`,
    basisPercentile: (basis: string, pct: number, n: number, date: string) =>
      `Basis: historical ${basis} percentile ${pct} (n=${n}, data ${date}); <=20 cheap, 20-80 fair, >80 expensive`,
    basisScore: (score: number) => `Basis: no reliable historical band; composite valuation score ${score}; >=20 cheap, -20 to 20 fair, <=-20 expensive`,
    basisInsufficient: 'Basis: no reliable historical band and no composite valuation score; no state assigned',
    basisEtf: 'Basis: ETF moving-average band position (rawClose MA240, MA120 for 120-239 days, insufficient below 120; index +15%/income +10%/bond +8%; leveraged by 52-week drawdown, no range); no valuation state',
    etfLow: 'low position', etfMid: 'mid position', etfHigh: 'high position', etfInsufficient: 'insufficient history', pricePosition: 'price position', yieldLabel: 'yield',
    divergence: (v: string, score: number | null, sv: string) =>
      `Valuation divergence: the historical percentile reads ${v}, but the composite valuation score ${score} reads ${sv}; the two point in opposite directions`,
    rangeDisclaimer: 'Not a buying price, not an analyst target price, not investment advice',
    distance: 'vs current price', dataDate: 'data date',
    rangeLine: (low: string, high: string, gapLow: number, gapHigh: number) =>
      `${low} – ${high} (${gapLow}% to ${gapHigh}% vs current price)`,
    notes: {
      etf: 'ETFs get trend/yield/drawdown cards instead of a P/E or P/B range',
      insufficient_data: 'Insufficient valuation data; no price range',
      extreme_pe: 'Trailing P/E <=0 or >100; no price range',
      extreme_pb: 'P/B <=0 or >20; no price range',
      forward_trailing_gap: 'Forward/trailing P/E differ by >2x; no price range',
      otc_no_band: 'OTC stock with no TWSE BWIBBU band; valuation state only, no price range',
      us_no_band: 'US stock with no TWSE BWIBBU band; valuation state only, no price range',
      no_band: 'No TW-listed BWIBBU band (OTC or missing data); valuation state only, no price range',
      sample_insufficient: 'Historical sample below 60; no price range',
      stale_band: 'Latest band sample is over 14 calendar days old; no price range',
      missing_band_date: 'Band has no latest-sample date; no price range',
      basis_mismatch: 'Band basis does not match the category (P/E generally, P/B for financials); no price range',
      abnormal_edges: 'Abnormal range edges (P20 must be positive and below P50); no price range',
      price_insufficient: 'Current price unavailable; no price range',
    },
    conditions: {
      ma60_above: (v: number | null) => `Price is above MA60 (${v}); a close below MA60 changes the trend reading`,
      ma60_below: (v: number | null) => `Price is below MA60 (${v}); a close above MA60 changes the trend reading`,
      ma240_above: (v: number | null) => `Price is above MA240 (${v}); a close below MA240 changes the long-term trend reading`,
      ma240_below: (v: number | null) => `Price is below MA240 (${v}); a close above MA240 changes the long-term trend reading`,
      percentile_le_20: () => 'If the historical percentile rises above 20, the state changes from cheap to fair',
      percentile_gt_80: () => 'If the historical percentile falls to 80 or below, the state changes from expensive to fair',
      percentile_20_80: () => 'Percentile at 20 or below reads cheap; above 80 reads expensive',
      score_ge_20: () => 'If the composite valuation score falls below 20, the state changes from cheap to fair',
      score_le_minus_20: () => 'If the composite valuation score rises above -20, the state changes from expensive to fair',
      score_between: () => 'Score at 20 or above reads cheap; at -20 or below reads expensive',
      etf_drawdown: () => 'ETFs are read via trend/yield/52-week drawdown cards, without a P/E state; range is historical price position',
      insufficient_data: () => 'The state is assigned only once valuation data (band or multiples) is available',
    },
  },
  ja: {
    valuation: '評価三態', conclusion: '結論', watchTitle: '注目／失効条件',
    cheap: '割安', fair: '普通', expensive: '割高', insufficient: 'データ不足', etf: 'ETF価格位置',
    strong: 'トレンド強め', neutral: 'トレンド中立', weak: 'トレンド弱め', trendInsufficient: 'トレンドデータ不足',
    summary: (v: string, t: string) => `評価は${v}、${t}。`,
    summaryInsufficient: (t: string) => `評価データ不足、${t}。`,
    summaryEtf: (pos: string, t: string) => `ETFはPER評価対象外、${pos}、${t}。`,
    etfPos: (pos: number | null, dd: number | null) => pos == null ? '52週価格位置データ不足'
      : `価格は52週レンジの${pos}%位置${dd != null ? `、52週高値から${dd}%` : ''}`,
    basisPercentile: (basis: string, pct: number, n: number, date: string) =>
      `根拠：過去${basis}パーセンタイル ${pct}（サンプル ${n}、データ日 ${date}）；<=20 割安、20–80 普通、>80 割高`,
    basisScore: (score: number) => `根拠：信頼できる過去bandなし、総合バリュエーションスコア ${score} を使用；>=20 割安、-20–20 普通、<=-20 割高`,
    basisInsufficient: '根拠：信頼できる過去bandも総合スコアもなく、三態は付けません',
    basisEtf: '根拠：ETF移動平均バンド位置（rawClose MA240、120–239日はMA120、120日未満はサンプル不足；指数+15%/高配当+10%/債券+8%；レバレッジ型は52週下落率で判定しレンジなし）；評価三態なし',
    etfLow: '低位置', etfMid: '中位置', etfHigh: '高位置', etfInsufficient: '履歴サンプル不足', pricePosition: '価格位置', yieldLabel: '利回り',
    divergence: (v: string, score: number | null, sv: string) =>
      `評価乖離の注意：過去パーセンタイルは${v}ですが、総合スコア ${score} は${sv}で、方向が逆です`,
    rangeDisclaimer: '買い付け価格ではなく、アナリスト目標株価でも投資助言でもありません',
    distance: '現在値との差', dataDate: 'データ日',
    rangeLine: (low: string, high: string, gapLow: number, gapHigh: number) =>
      `${low} – ${high}（現在値比 ${gapLow}% ～ ${gapHigh}%）`,
    notes: {
      etf: 'ETFはPER/PBRレンジ対象外で、トレンド／利回り／下落率の3カード',
      insufficient_data: '評価データ不足のため価格レンジなし',
      extreme_pe: '実績PER <=0 または >100 のため価格レンジなし',
      extreme_pb: 'PBR <=0 または >20 のため価格レンジなし',
      forward_trailing_gap: '予想/実績PER差が2倍超のため価格レンジなし',
      otc_no_band: '店頭株はTWSE BWIBBU bandがなく、評価三態のみで価格レンジなし',
      us_no_band: '米国株はTWSE BWIBBU bandがなく、評価三態のみで価格レンジなし',
      no_band: '台湾上場BWIBBU bandなし（店頭またはデータ欠落）、評価三態のみで価格レンジなし',
      sample_insufficient: '過去サンプル60未満のため価格レンジなし',
      stale_band: 'band最新サンプルが14暦日超のため価格レンジなし',
      missing_band_date: 'bandに最新サンプル日がないため価格レンジなし',
      basis_mismatch: 'band基準が区分と不一致（一般株PER／金融株PBR）のため価格レンジなし',
      abnormal_edges: 'レンジ端異常（P20は正でP50未満が条件）のため価格レンジなし',
      price_insufficient: '現在値データ不足のため価格レンジなし',
    },
    conditions: {
      ma60_above: (v: number | null) => `現在値はMA60（${v}）の上；終値がMA60を下回るとトレンド判定条件が変わります`,
      ma60_below: (v: number | null) => `現在値はMA60（${v}）の下；終値がMA60を上回るとトレンド判定条件が変わります`,
      ma240_above: (v: number | null) => `現在値はMA240（${v}）の上；終値がMA240を下回ると長期トレンド判定条件が変わります`,
      ma240_below: (v: number | null) => `現在値はMA240（${v}）の下；終値がMA240を上回ると長期トレンド判定条件が変わります`,
      percentile_le_20: () => '過去パーセンタイルが20を超えると、評価は割安から普通に変わります',
      percentile_gt_80: () => '過去パーセンタイルが80以下になると、評価は割高から普通に変わります',
      percentile_20_80: () => 'パーセンタイル20以下で割安、80超で割高と判定します',
      score_ge_20: () => '総合スコアが20未満になると、評価は割安から普通に変わります',
      score_le_minus_20: () => '総合スコアが-20を超えると、評価は割高から普通に変わります',
      score_between: () => '総合スコア20以上で割安、-20以下で割高と判定します',
      etf_drawdown: () => 'ETFはトレンド／利回り／52週下落率の3カードで判定し、PER三態と価格レンジは出しません',
      insufficient_data: () => '評価データ（bandまたは倍率）が揃ってから三態を判定します',
    },
  },
} as const

type ConclusionCopy = (typeof CONCLUSION_COPY)[Locale]

function valuationStateLabel(c: ConclusionCopy, s: HoldingSignal): string {
  if (s.etfAssessment) {
    return { low: c.etfLow, mid: c.etfMid, high: c.etfHigh, insufficient: c.etfInsufficient }[s.etfAssessment.positionState]
  }
  return c[s.conclusion.valuationState]
}
function trendStateLabel(c: ConclusionCopy, s: HoldingSignal): string {
  return s.conclusion.trendState === 'insufficient' ? c.trendInsufficient : c[s.conclusion.trendState]
}
function conclusionSummary(c: ConclusionCopy, s: HoldingSignal): string {
  const t = trendStateLabel(c, s)
  if (s.conclusion.valuationState === 'etf') {
    return c.summaryEtf(c.etfPos(s.metrics.positionIn52wPct, s.metrics.drawdownFrom52wHighPct), t)
  }
  if (s.conclusion.valuationState === 'insufficient') return c.summaryInsufficient(t)
  return c.summary(valuationStateLabel(c, s), t)
}
function conclusionBasis(c: ConclusionCopy, s: HoldingSignal): string {
  const k = s.conclusion
  if (k.valuationBasis === 'historical_percentile' && k.percentilePct != null) {
    return c.basisPercentile(k.bandBasis ?? 'PE', k.percentilePct, k.bandSampleCount ?? 0, k.bandDataDate ?? '—')
  }
  if (k.valuationBasis === 'valuation_score' && k.valuationScore != null) return c.basisScore(k.valuationScore)
  if (k.valuationBasis === 'etf_price_position') return c.basisEtf
  return c.basisInsufficient
}

type MarketTab = 'all' | 'tw' | 'us'

interface BatchAiState {
  result: {
    summary: string; bullishPoints: string[]; bearishPoints: string[]
    risks: string[]; watchPoints: string[]
    perHolding: Array<{ market: string; symbol: string; score: number | null; label: string; note: string }>
    source: string; generatedAt: string; includedCount: number; totalCount: number
  }
  cached: boolean
  stale: boolean
}

interface AiState {
  result: {
    summary: string; bullishPoints: string[]; bearishPoints: string[]
    risks: string[]; watchPoints: string[]; source: string; generatedAt: string
  }
  cached: boolean
  stale: boolean
}

function fmt(v: number | null | undefined, digits = 1): string {
  return v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

function scoreColor(score: number | null): string {
  if (score == null) return 'text-[var(--text-secondary)]'
  if (score >= 20) return 'text-emerald-400'
  if (score <= -20) return 'text-red-400'
  return 'text-[var(--text-primary)]'
}


function PriceChart({ signal, costLabel }: { signal: HoldingSignal; costLabel: string }) {
  const [years, setYears] = useState<1 | 3 | 5>(3)
  const points = useMemo(() => {
    const cutoff = Date.now() - years * 365 * 86_400_000
    return signal.history.filter((p) => new Date(p.date).getTime() >= cutoff)
  }, [signal.history, years])
  if (points.length < 2) return <p className="text-xs text-[var(--text-secondary)]">—</p>
  const values = points.map((p) => p.close)
  const extras = [signal.cost, signal.valuationRange?.low, signal.valuationRange?.high]
    .filter((v): v is number => v != null && v > 0)
  const min = Math.min(...values, ...extras)
  const max = Math.max(...values, ...extras)
  const pad = (max - min) * 0.05 || 1
  const W = 640, H = 180
  const x = (i: number) => (i / (points.length - 1)) * W
  const y = (v: number) => H - ((v - (min - pad)) / ((max + pad) - (min - pad))) * H
  const line = points.map((p, i) => `${x(i)},${y(p.close)}`).join(' ')
  return (
    <div>
      <div className="mb-2 flex gap-1">
        {([1, 3, 5] as const).map((yr) => (
          <button key={yr} type="button" onClick={() => setYears(yr)}
            className={`rounded px-2 py-0.5 text-xs ${years === yr ? 'bg-[var(--accent)] text-white' : 'bg-white/5 text-[var(--text-secondary)]'}`}>
            {yr}Y
          </button>
        ))}
        <span className="ml-2 text-xs text-[var(--text-secondary)]">
          {points[0]?.date} ~ {points[points.length - 1]?.date} · {costLabel} {fmt(signal.cost, 2)}
          {signal.valuationRange ? ` · ${signal.valuationRange.basis} ${fmt(signal.valuationRange.low, 0)}–${fmt(signal.valuationRange.high, 0)}` : ''}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${signal.symbol} price history`}>
        {signal.valuationRange && (
          <rect x={0} width={W} y={y(signal.valuationRange.high)}
            height={Math.max(1, y(signal.valuationRange.low) - y(signal.valuationRange.high))}
            fill="rgba(52,211,153,0.12)" />
        )}
        {signal.cost > 0 && (
          <line x1={0} x2={W} y1={y(signal.cost)} y2={y(signal.cost)} stroke="#f59e0b" strokeDasharray="5 4" />
        )}
        <polyline points={line} fill="none" stroke="#38bdf8" strokeWidth="1.8" />
      </svg>
    </div>
  )
}

export function PortfolioSignalsPanel({ locale }: { locale: Locale }) {
  const t = COPY[locale] ?? COPY['zh-TW']
  const cc = CONCLUSION_COPY[locale] ?? CONCLUSION_COPY['zh-TW']
  const typo = useTableTypography()
  const [signals, setSignals] = useState<HoldingSignal[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [sort, setSort] = useState<{ key: SignalSortKey; dir: 'asc' | 'desc' }>({ key: 'score', dir: 'desc' })
  const [aiByKey, setAiByKey] = useState<Record<string, AiState>>({})
  const [aiLoading, setAiLoading] = useState<string | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [tab, setTab] = useState<MarketTab>('all')
  const [batchByTab, setBatchByTab] = useState<Partial<Record<MarketTab, BatchAiState>>>({})
  const [batchLoading, setBatchLoading] = useState(false)
  const [batchError, setBatchError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/portfolio/signals', { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => null)
        if (!res.ok) throw new Error(data?.error ?? 'load failed')
        if (!cancelled) setSignals(data.signals ?? [])
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'load failed') })
    return () => { cancelled = true }
  }, [])

  const counts = useMemo(() => ({
    all: signals?.length ?? 0,
    tw: signals?.filter((x) => x.market === 'tw').length ?? 0,
    us: signals?.filter((x) => x.market === 'us').length ?? 0,
  }), [signals])

  // 排序只改顯示順序；展開與 AI 以 market:symbol 對應列，不受排序影響
  const sorted = useMemo(() => {
    const arr = (signals ?? []).filter((x) => tab === 'all' || x.market === tab)
    arr.sort((a, b) => compareHoldingSignals(a, b, sort.key, sort.dir))
    return arr
  }, [signals, sort, tab])
  const toggleSort = useCallback((key: SignalSortKey) => {
    setSort((prev) => prev.key === key
      ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: key === 'symbol' ? 'asc' : 'desc' })
  }, [])

  const runAi = useCallback(async (s: HoldingSignal, force = false) => {
    const key = `${s.market}:${s.symbol}`
    // 今日已有 AI 結果：同日不重送，展開看保存結果即可（後端亦有當日快取把關）
    const existing = aiByKey[key]
    if (!force && existing?.result.source === 'ai' && isSameTaiwanDay(existing.result.generatedAt)) {
      setExpanded(key)
      return
    }
    setAiLoading(key); setAiError(null)
    try {
      const res = await fetch('/api/portfolio/signals/analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: s.market, symbol: s.symbol, force }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? 'AI failed')
      setAiByKey((prev) => ({ ...prev, [key]: { result: data.result, cached: !!data.cached, stale: !!data.stale } }))
      window.dispatchEvent(new Event('quota-updated'))
    } catch (e) {
      setAiError(e instanceof Error ? e.message : 'AI failed')
    } finally {
      setAiLoading(null)
    }
  }, [aiByKey])

  const runBatch = useCallback(async (force = false) => {
    // 今日已全分析：同日不重送（後端亦有當日快取把關）
    const existing = batchByTab[tab]
    if (!force && existing?.result.source === 'ai' && isSameTaiwanDay(existing.result.generatedAt)) return
    setBatchLoading(true); setBatchError(null)
    try {
      const res = await fetch('/api/portfolio/signals/analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'all', scope: tab, force }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? 'AI failed')
      setBatchByTab((prev) => ({ ...prev, [tab]: { result: data.result, cached: !!data.cached, stale: !!data.stale } }))
      window.dispatchEvent(new Event('quota-updated'))
    } catch (e) {
      setBatchError(e instanceof Error ? e.message : 'AI failed')
    } finally {
      setBatchLoading(false)
    }
  }, [tab, batchByTab])

  if (error) return <p className="text-sm text-red-400">{error}</p>
  if (signals == null) return <p aria-busy="true" aria-live="polite" className="text-sm text-[var(--text-secondary)]">{t.loading}</p>
  if (signals.length === 0) return <p className="text-sm text-[var(--text-secondary)]">{t.empty}</p>

  const batch = batchByTab[tab]
  const batchToday = batch?.result.source === 'ai' && isSameTaiwanDay(batch.result.generatedAt)
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={t.title} className="flex gap-1">
          {([['all', t.tabAll], ['tw', t.tabTw], ['us', t.tabUs]] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${tab === key ? 'bg-[var(--accent)] text-white' : 'bg-white/5 text-[var(--text-secondary)]'}`}>
              {label}（{counts[key]}）
            </button>
          ))}
        </div>
        <button type="button" disabled={batchLoading || counts[tab] === 0 || batchToday}
          onClick={() => void runBatch()}
          className="whitespace-nowrap rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {batchLoading ? t.batchRunning : batchToday ? t.batchToday : t.batch}
        </button>
        <span className="text-xs text-[var(--text-secondary)]">{t.batchHint}</span>
      </div>
      {batchError && <p className="mb-3 text-sm text-red-400">{batchError}</p>}
      {batch && (
        <div className="mb-4 rounded-xl border border-white/10 p-3 text-[13px]">
          <p>{batch.result.summary}</p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {t.batchIncluded(batch.result.includedCount, batch.result.totalCount)}
            {batch.cached && !batch.stale ? ` · ${t.cached}` : ''} · {taiwanDateStrOf(new Date(batch.result.generatedAt)) ?? ''}
          </p>
          {batch.stale && (
            <button type="button" onClick={() => void runBatch(true)} disabled={batchLoading}
              className="mt-2 whitespace-nowrap rounded bg-white/10 px-2 py-1 text-xs disabled:opacity-50">{t.stale} · {t.retry}</button>
          )}
          {([['bullish', batch.result.bullishPoints], ['bearish', batch.result.bearishPoints],
             ['risks', batch.result.risks], ['watch', batch.result.watchPoints]] as const).map(([k, items]) =>
            items.length > 0 && (
              <div key={k} className="mt-2">
                <p className="font-medium">{t[k]}</p>
                <ul className="list-disc pl-5">{items.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            ))}
          <ul className="mt-3 space-y-1 border-t border-white/10 pt-2">
            {batch.result.perHolding.map((h) => (
              <li key={`${h.market}:${h.symbol}`}>
                <span className="font-medium">{h.symbol}</span>
                <span className="ml-1 text-xs text-[var(--text-secondary)]">{h.market.toUpperCase()}</span>
                <span className={`ml-2 font-semibold ${scoreColor(h.score)}`}>{h.score ?? '—'}</span>
                <span className="ml-2">{h.note}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {sorted.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">{t.tabEmpty}</p>
      ) : (
      <div className="overflow-x-auto">
        <table className={tableClass(typo, 'w-full min-w-[920px]')}>
          <thead>
            <tr className={headTrClass(typo, 'border-b border-white/10 text-left')}>
              {([
                ['symbol', t.symbol, ''], ['price', t.price, 'text-right'], ['pnl', t.pnl, 'text-right'],
                ['weight', t.weight, 'text-right'], ['score', t.score, 'text-right'], ['label', t.label, ''],
                ['valuation', cc.valuation, ''], ['range', t.range, 'text-right'], ['pe', t.pe, 'text-right'],
              ] as Array<[SignalSortKey, string, string]>).map(([key, label, align]) => (
                <th key={key} className={`px-3 py-2 ${align}`}
                  aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => toggleSort(key)} className="whitespace-nowrap hover:underline">
                    {label}{sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {sorted.map((s) => {
              const key = `${s.market}:${s.symbol}`
              const ai = aiByKey[key]
              const aiToday = ai?.result.source === 'ai' && isSameTaiwanDay(ai.result.generatedAt)
              return (
                <Fragment key={key}>
                  <tr className="border-b border-white/5 tabular-nums">
                    <td className="px-3 py-2">
                      <button type="button" className="font-medium hover:underline"
                        onClick={() => setExpanded(expanded === key ? null : key)}>
                        {s.symbol}{s.symbolName ? ` ${s.symbolName}` : ''}
                      </button>
                      <span className="ml-1 text-xs text-[var(--text-secondary)]">{s.market.toUpperCase()}</span>
                      {s.concentrationWarning && <span className="ml-1 text-xs text-amber-400">{t.concentration}</span>}
                    </td>
                    <td className="px-3 py-2 text-right">{fmt(s.currentPrice, 2)}</td>
                    <td className={`px-3 py-2 text-right ${s.unrealizedPnlPct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{fmt(s.unrealizedPnlPct)}%</td>
                    <td className="px-3 py-2 text-right">{s.weightPct == null ? '—' : `${fmt(s.weightPct)}%`}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${scoreColor(s.score)}`}>{s.score ?? '—'}</td>
                    <td className="px-3 py-2">{locale === 'zh-TW' ? SIGNAL_LABEL_ZH[s.label] : s.label}</td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {valuationStateLabel(cc, s)}
                      {s.conclusion.percentilePct != null
                        ? <span className="ml-1 text-xs text-[var(--text-secondary)]">P{s.conclusion.percentilePct}</span>
                        : s.conclusion.valuationBasis === 'valuation_score' && s.conclusion.valuationScore != null
                          ? <span className="ml-1 text-xs text-[var(--text-secondary)]">{s.conclusion.valuationScore}</span>
                          : null}
                      {s.conclusion.divergence && <span className="ml-1 text-xs text-amber-400">!</span>}
                      {s.etfAssessment && (
                        <span className="block text-xs text-[var(--text-secondary)]">
                          {s.etfAssessment.subtitle === 'yield' && s.metrics.dividendYieldPct != null
                            ? `${cc.yieldLabel} ${fmt(s.metrics.dividendYieldPct)}%` : cc.pricePosition}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      {s.valuationRange
                        ? <>{fmt(s.valuationRange.low, 0)} – {fmt(s.valuationRange.high, 0)}
                            <span className="block text-xs text-[var(--text-secondary)]">
                              {cc.distance} {fmt(s.valuationRange.gapLowPct)}% ～ {fmt(s.valuationRange.gapHighPct)}%
                            </span></>
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">{fmt(s.metrics.pe)}{s.metrics.forwardPe != null ? ` / F${fmt(s.metrics.forwardPe)}` : ''}</td>
                    <td className="px-3 py-2 text-right">
                      <button type="button" disabled={aiLoading === key} title={t.aiFull} aria-label={`${t.aiFull} ${s.symbol}`}
                        onClick={() => { setExpanded(key); void runAi(s) }}
                        className="whitespace-nowrap rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs text-white disabled:opacity-50">
                        {aiLoading === key ? t.aiRunning : aiToday ? t.aiToday : t.ai}
                      </button>
                    </td>
                  </tr>
                  {expanded === key && (
                    <tr key={`${key}-detail`} className="border-b border-white/10 bg-white/[0.02]">
                      <td colSpan={10} className="px-3 py-3">
                        {/* #441 結論卡：展開列最上方，原始分數明細保留在下方 */}
                        <div className="mb-4 rounded-xl border border-white/15 bg-white/[0.04] p-3 text-[13px]">
                          <p className="text-xs font-medium text-[var(--text-secondary)]">{cc.conclusion}</p>
                          <p className="mt-1 text-base font-semibold">{conclusionSummary(cc, s)}</p>
                          <p className="mt-1">
                            <span className="mr-2 rounded bg-white/10 px-2 py-0.5">{cc.valuation}：{valuationStateLabel(cc, s)}</span>
                            <span className="rounded bg-white/10 px-2 py-0.5">{trendStateLabel(cc, s)}</span>
                          </p>
                          <p className="mt-2 text-[var(--text-secondary)]">{conclusionBasis(cc, s)}</p>
                          {s.conclusion.divergence && (
                            <p className="mt-1 text-amber-400">
                              {cc.divergence(
                                valuationStateLabel(cc, s), s.conclusion.valuationScore,
                                cc[(s.conclusion.valuationScore ?? 0) >= 20 ? 'cheap' : 'expensive'])}
                            </p>
                          )}
                          {s.valuationRange ? (
                            <p className="mt-2">
                              <span className="font-medium">{t.range}</span>{' '}
                              {cc.rangeLine(fmt(s.valuationRange.low, 2), fmt(s.valuationRange.high, 2),
                                s.valuationRange.gapLowPct, s.valuationRange.gapHighPct)}
                              <span className="block text-xs text-[var(--text-secondary)]">
                                {s.valuationRange.formula}（{s.valuationRange.sampleNote}，n={s.valuationRange.sampleCount}，{cc.dataDate} {s.valuationRange.dataDate}）· {cc.rangeDisclaimer}
                              </span>
                            </p>
                          ) : (
                            <p className="mt-2 text-[var(--text-secondary)]">
                              {s.conclusion.rangeNoteCode ? cc.notes[s.conclusion.rangeNoteCode] : s.valuationRangeNote}
                            </p>
                          )}
                          <p className="mt-2 font-medium">{cc.watchTitle}</p>
                          <ul className="list-disc pl-5 text-[var(--text-secondary)]">
                            {s.conclusion.conditions.map((cond) => (
                              <li key={cond.code}>{cc.conditions[cond.code](cond.threshold)}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="grid gap-4 lg:grid-cols-2">
                          <PriceChart signal={s} costLabel={t.cost} />
                          <div className="space-y-2 text-[13px]">
                            <p className="text-[var(--text-secondary)]">
                              {t.coverage} {s.coveragePct}% · MA20 {fmt(s.metrics.ma20, 0)} · MA60 {fmt(s.metrics.ma60, 0)} · MA240 {fmt(s.metrics.ma240, 0)}
                              {' '}· 3M {fmt(s.metrics.return3mPct)}% · 6M {fmt(s.metrics.return6mPct)}% · 12M {fmt(s.metrics.return12mPct)}%
                              {' '}· PEG {fmt(s.metrics.peg, 2)} · PB {fmt(s.metrics.pb, 2)} · Yield {fmt(s.metrics.dividendYieldPct, 2)}%
                            </p>
                            {s.dimensions.map((d) => (
                              <p key={d.key}><span className="font-medium">{d.key}</span> {d.score ?? '—'}（{d.weight}%）{d.notes.length ? `：${d.notes.join('；')}` : ''}</p>
                            ))}
                            {s.etfCards && (
                              <p>ETF: trend {s.etfCards.trendScore ?? '—'} · yield {fmt(s.etfCards.dividendYieldPct, 2)}% · drawdown {fmt(s.etfCards.drawdownFrom52wHighPct)}%</p>
                            )}
                            {s.valuationRange
                              ? <p>{t.range}：{s.valuationRange.formula}（{s.valuationRange.sampleNote}，n={s.valuationRange.sampleCount}，{cc.dataDate} {s.valuationRange.dataDate}）· {cc.rangeDisclaimer}</p>
                              : s.conclusion.rangeNoteCode
                                ? <p className="text-[var(--text-secondary)]">{cc.notes[s.conclusion.rangeNoteCode]}</p>
                                : s.valuationRangeNote ? <p className="text-[var(--text-secondary)]">{s.valuationRangeNote}</p> : null}
                            {s.dataNotes.map((n) => <p key={n} className="text-[var(--text-secondary)]">{n}</p>)}
                            <p className="text-xs text-[var(--text-secondary)]">{t.loginHint}</p>
                            {aiError && <p className="text-red-400">{aiError}</p>}
                            {ai && (
                              <div className="rounded-xl border border-white/10 p-3">
                                <p>{ai.result.summary}</p>
                                {ai.cached && !ai.stale && <p className="mt-1 text-xs text-[var(--text-secondary)]">{t.cached} · {taiwanDateStrOf(new Date(ai.result.generatedAt)) ?? ''}</p>}
                                {ai.stale && (
                                  <button type="button" onClick={() => void runAi(s, true)}
                                    className="mt-2 rounded bg-white/10 px-2 py-1 text-xs">{t.stale} · {t.retry}</button>
                                )}
                                {([['bullish', ai.result.bullishPoints], ['bearish', ai.result.bearishPoints],
                                   ['risks', ai.result.risks], ['watch', ai.result.watchPoints]] as const).map(([k, items]) =>
                                  items.length > 0 && (
                                    <div key={k} className="mt-2">
                                      <p className="font-medium">{t[k]}</p>
                                      <ul className="list-disc pl-5">{items.map((x) => <li key={x}>{x}</li>)}</ul>
                                    </div>
                                  ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      )}
      <details className="mt-4 rounded-xl border border-white/10 p-3">
        <summary className="cursor-pointer text-sm font-medium">{t.rulesTitle}</summary>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {t.rules.map((r) => <li key={r.slice(0, 24)}>{r}</li>)}
        </ul>
      </details>
      <p className="mt-4 text-xs leading-relaxed text-[var(--text-secondary)]">
        {t.disclaimer}{' '}
        <Link href={locale === 'zh-TW' ? '/terms' : `/${locale}/terms`} className="underline">{t.terms}</Link>
      </p>
    </div>
  )
}
