export type ChangelogCategory = 'feature' | 'improvement' | 'fix'

export interface ChangelogEntry {
  /** 唯一識別碼，同時作為 /changelog#<id> 分享錨點與未讀紅點比對基準 */
  id: string
  /** 上線日期（YYYY-MM-DD），陣列須由新到舊排序 */
  date: string
  category: ChangelogCategory
  title: string
  summary: string
  /** 可選：對應功能站內路徑（例如 /loan-invest） */
  href?: string
  /** 可選：CTA 按鈕文案（未填時預設「立即使用」） */
  ctaLabel?: string
  /** 可選：三語標題／摘要／CTA（未填的語言沿用 title/summary/ctaLabel） */
  localized?: Partial<
    Record<'zh-TW' | 'en' | 'ja', { title: string; summary: string; ctaLabel?: string }>
  >
}

export const CHANGELOG_STORAGE_KEY = 'vestential:changelog:lastReadId'
export const CHANGELOG_READ_EVENT = 'vestential:changelog:read'

/**
 * Vestential 公開更新日誌（靜態版控資料源，依日期由新到舊排序）。
 * 每次有面向投資人的新功能或重大體驗優化上線時，於陣列最頂端新增一筆，
 * Header 的未讀紅點會自動比對第一筆 id 並提醒訪客。
 * 節慶類（聖誕／新年／農曆新年／中秋等主題、燈飾、橫幅）不算功能，
 * 一律不進更新日誌（2026-12-24 Roy 指示）。
 */
export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    id: '2026-12-31-etf-position-band',
    date: '2026-12-31',
    category: 'improvement',
    title: 'ETF 位階改年線中位帶，不再出現遙不可及的歷史低檔',
    summary: 'AI 持股訊號的 ETF 價格位階改以年線（MA240）中位帶判低／中／高位階，依債券／高息／指數分類微調上緣，槓桿型改看 52 週回撤；台股 ETF 與美股債券／槓桿型本益比改顯示 —，避免誤植數字。',
    href: '/portfolio',
    ctaLabel: '查看持股訊號',
    localized: {
      en: { title: 'ETF position now uses a moving-average band', summary: 'ETF price position in holding signals now reads low/mid/high against the MA240 band (adjusted by bond/income/index class; leveraged ETFs use 52-week drawdown). P/E is hidden for TW ETFs and US bond/leveraged ETFs.', ctaLabel: 'View holding signals' },
      ja: { title: 'ETF位置を移動平均バンド判定に変更', summary: '保有シグナルのETF価格位置はMA240バンドで低／中／高を判定し（債券／高配当／指数で上端調整、レバレッジ型は52週下落率）、台湾ETFと米国債券／レバレッジ型のPERは—表示にしました。', ctaLabel: 'シグナルを見る' },
    },
  },
  {
    id: '2026-12-29-portfolio-valuation-range-coverage',
    date: '2026-12-29',
    category: 'fix',
    title: 'AI 持股訊號估值區間修復，多數上市股恢復顯示',
    summary: '先前因官方本益比資料比最新收盤晚一天，多數上市股的歷史估值區間被誤判資料不足。現已改用最新一筆官方樣本判讀；本益比極端失真的個股改以股價淨值比產區間，ETF 則顯示歷史價格位階區間。',
    href: '/portfolio',
    ctaLabel: '查看持股訊號',
    localized: {
      en: { title: 'Holding valuation ranges restored for most TW-listed stocks', summary: 'Official P/E data lags the latest close by a day, which wrongly suppressed most historical valuation ranges. The latest official sample is now used; stocks with distorted P/E use P/B ranges, and ETFs show a historical price-position range.', ctaLabel: 'View holding signals' },
      ja: { title: '保有シグナルの評価レンジを修復、多くの上場株で再表示', summary: '公式PERデータが最新終値より1日遅れるため、多くの上場株で過去評価レンジが誤って非表示になっていました。最新公式サンプルで判定し、PERが極端な銘柄はPBRレンジ、ETFは過去価格位置レンジを表示します。', ctaLabel: 'シグナルを見る' },
    },
  },
  {
    id: '2026-12-29-portfolio-ai-plain-summary-db-cache',
    date: '2026-12-29',
    category: 'improvement',
    title: 'AI 持股解讀改白話結論，同日結果保存更可靠',
    summary: 'AI 解讀先讀確定性結論卡（貴／普通／便宜與趨勢）翻成白話，不新增數據包外數字，也不用買賣建議詞彙；同日已解讀的結果改存資料庫，站台重啟後同日仍直接看保存結果、不重複扣額度。AI 失敗時的確定性摘要不鎖定，可同日重試。',
    href: '/portfolio',
    ctaLabel: '查看持股訊號',
    localized: {
      en: {
        title: 'Plain-language AI holding summaries with reliable same-day cache',
        summary: 'AI summaries now translate the deterministic conclusion card (cheap/fair/expensive and trend) into plain language, without new numbers or buy/sell wording. Same-day results are stored in the database, so they survive restarts without using quota again. Fallback summaries stay retryable the same day.',
        ctaLabel: 'View holding signals',
      },
      ja: {
        title: 'AI保有解読を平易な結論に、同日キャッシュも安定化',
        summary: 'AI解読は確定性結論カード（割安／普通／割高とトレンド）を平易な言葉に置き換え、データ外の数字や売買推奨の言葉は使いません。同日の結果はデータベースに保存され、再起動後も同日は保存結果を表示し、枠を再度消費しません。失敗時の確定性要約は同日に再試行できます。',
        ctaLabel: 'シグナルを見る',
      },
    },
  },
  {
    id: '2026-12-29-gift-company-pages-retained',
    date: '2026-12-29',
    category: 'fix',
    title: '紀念品公司頁不再消失，未公告先保留頁面',
    summary: '部分公司的紀念品頁先前會直接顯示找不到頁面。現在上市普通股即使紀念品尚未公告，也會保留公司頁並誠實標示待公告與時程推算，公告後自動更新，不再讓已收藏或搜尋到的連結失效。',
    href: '/gift-map',
    ctaLabel: '看紀念品地圖',
    localized: {
      en: {
        title: 'Shareholder gift company pages no longer disappear',
        summary: 'Some gift pages previously returned not found. Listed stocks now keep a company page even before the gift is announced, clearly marked as pending with the schedule estimate, and update once announced.',
        ctaLabel: 'Open gift map',
      },
      ja: {
        title: '株主記念品の会社ページが消えなくなりました',
        summary: '一部の記念品ページが見つからない状態になっていました。上場普通株は記念品が未発表でも会社ページを残し、未発表と日程の目安を明示して、発表後に更新します。',
        ctaLabel: '記念品マップを見る',
      },
    },
  },
  {
    id: '2026-12-29-portfolio-conclusion-sort',
    date: '2026-12-29',
    category: 'improvement',
    title: 'AI 持股訊號加白話結論，持股表格全面可排序',
    summary: '每檔持股展開先看一句結論與貴／普通／便宜標籤（附判定依據）；上市台股另顯示估值參考區間（歷史低檔）與距現價，上櫃與美股只給三態不硬湊價格。持股總覽、健檢、訊號、交易、股利排行等表格欄位都可點按排序，空值固定排最後。',
    href: '/portfolio',
    ctaLabel: '查看持股訊號',
    localized: {
      en: {
        title: 'Plain-language holding conclusions and sortable portfolio tables',
        summary: 'Each holding now opens with a one-line conclusion and a cheap/fair/expensive label with its basis. TW listed stocks also show a historical low-valuation reference range; OTC and US stocks show the label only. Portfolio tables are now sortable by column, with blanks always last.',
        ctaLabel: 'View holding signals',
      },
      ja: {
        title: '保有銘柄の平易な結論と表の並び替え',
        summary: '各銘柄を開くと一文の結論と割安／普通／割高ラベル（根拠付き）を表示。台湾上場株は過去低位の参考レンジも表示し、店頭・米国株はラベルのみ。保有関連の表は列で並び替えでき、空欄は常に最後です。',
        ctaLabel: 'シグナルを見る',
      },
    },
  },
  {
    id: '2026-12-29-portfolio-ai-signals-daily-cache',
    date: '2026-12-29',
    category: 'improvement',
    title: 'AI 持股解讀改當日快取，同日不重複分析',
    summary: '同一檔持股（或同一範圍一鍵全分析）同一天只送一次 AI：同日重按只看保存結果，不重送、不扣額度，按鈕改標「今日已解讀／今日已全分析」；隔日結果標過期可重新分析。AI 失敗降級的摘要不鎖定，可同日重試。',
    href: '/portfolio',
    ctaLabel: '查看持股訊號',
  },
  {
    id: '2026-12-28-portfolio-ai-signals-batch',
    date: '2026-12-28',
    category: 'improvement',
    title: 'AI 持股訊號加台股／美股頁籤與一鍵全分析',
    summary: '持股訊號可依全部／台股／美股切換；新增「一鍵全分析」一次合併解讀目前頁籤全部持股（上限 20 檔），固定扣 1 次額度、不按檔數計，一般帳號每日 1 次也能看完整組合，重看已保存結果不扣額度。頁面新增「規則與數據判斷方式」說明分數、估值區間、資料來源與額度算法。',
    href: '/portfolio',
    ctaLabel: '查看持股訊號',
  },
  {
    id: '2026-12-28-portfolio-ai-signals',
    date: '2026-12-28',
    category: 'feature',
    title: '持股總覽新增「AI 持股訊號」頁籤',
    summary: '台美股持股一頁看偏多偏空分數、歷史估值參考區間（非分析師目標價）、本益比與 1/3/5 年價格圖對照成本線；單檔可送 AI 解讀（一般每日 1 次／管理者無限）。ETF 改以趨勢、配息與回撤三卡檢視，不硬套本益比。',
    href: '/portfolio',
    ctaLabel: '查看持股訊號',
  },
  {
    id: '2026-12-28-weekly-431',
    date: '2026-12-28',
    category: 'improvement',
    title: '除息月曆待公告標示、紀念品頁與高股息年度成績單',
    summary: '除息月曆未公告金額改標「待公告」且不計入平均，新增預定入帳日與填息回顧連結；紀念品個股頁誠實標示不發放／待公告並補 2027 時程與零股注意事項；填息頁新增高股息 ETF 年度配息合計對照與 ETF 基本事實，工具頁加上「下一步」串連。',
    href: '/dividend-refill',
    ctaLabel: '查看填息回顧',
  },
  {
    id: '2026-12-22-etf-swap-any-two',
    date: '2026-12-22',
    category: 'improvement',
    title: 'ETF 換股試算升級：任意選 2 檔比較',
    summary: '不再寫死 009816 換 0056：來源與目標可任選常用 ETF 或自訂代號，假設值可編輯；新增持有時間選項（1/3/5/10 年）、完整範例走一遍與稅費口徑說明，三語同步。',
    href: '/etf-swap',
    ctaLabel: '開啟換股試算',
  },
  {
    id: '2026-12-21-etf-swap-calculator',
    date: '2026-12-21',
    category: 'feature',
    title: '009816 換 0056 試算器上線',
    summary: '輸入持有市值與換股比例，試算證交稅、手續費、配息稅負與二代健保補充保費後的年現金流與損益兩平年數，附指數位階情境表。',
    href: '/etf-swap',
    ctaLabel: '開啟換股試算',
  },
  {
    id: '2026-12-17-etf-rebalance-00713',
    date: '2026-12-17',
    category: 'improvement',
    title: 'ETF 換股追蹤加入 00713',
    summary:
      '換股事件預警新增元大台灣高息低波（00713）：本輪 15 進 15 出名單與前兩輪定審紀錄一併補齊，公告日、生效日與歷史統計同步呈現。',
    href: '/etf-rebalance',
    ctaLabel: '查看 ETF 換股',
  },
  {
    id: '2026-12-15-fill-dividend-raw-price',
    date: '2026-12-15',
    category: 'fix',
    title: '填息統計改以未還原股價判定（口徑修正）',
    summary:
      '填息雷達、回測地圖與填息回顧改以未還原股價回到除息前一日收盤價判定填息（先前還原價已內含配息價值，會高估填息率與速度）；進行中事件不再計入勝率分母，年限標示修正為近 6 年。修正後數字較先前保守，屬口徑校正。',
    href: '/dividend-refill',
    ctaLabel: '查看填息雷達',
  },
  {
    id: '2026-12-13-changelog',
    date: '2026-12-13',
    category: 'feature',
    title: '推出「更新日誌」專頁與導覽列新功能提醒',
    summary:
      '集中整理 Vestential 近期上線的分析工具與體驗改進，搭配右上角低調紅點提示，回訪時一眼就能發現新工具並直接點進去試用。',
  },
  {
    id: '2026-12-10-loan-invest',
    date: '2026-12-10',
    category: 'feature',
    title: '借貸投資划算試算上線',
    summary:
      '輸入貸款利率、期數與標的，自動產出月付表、實際配息月份現金流、漲跌三情境損益，並與定期定額做對照，幫你先看清風險再決定。',
    href: '/loan-invest',
    ctaLabel: '前往試算',
  },
  {
    id: '2026-12-10-tdcc-radar',
    date: '2026-12-10',
    category: 'improvement',
    title: '集保籌碼雷達升級：警示燈號與 24 週趨勢',
    summary:
      '新增大戶與散戶持股變動警示燈號、連續增減週數常顯與 24 週籌碼走勢，資料不足時也會明確標示，不再誤判訊號。',
    href: '/chip-radar',
    ctaLabel: '查看籌碼雷達',
  },
  {
    id: '2026-12-10-dividend-refill',
    date: '2026-12-10',
    category: 'feature',
    title: '填息雷達與回測地圖視覺化',
    summary:
      '透過互動視覺化地圖檢視個股歷年填息表現，並補齊 P25／P75 填息天數分位數、貼息最大回撤與條件機率，存股領息更有依據。',
    href: '/dividend-refill',
    ctaLabel: '開啟填息雷達',
  },
  {
    id: '2026-12-10-etf-rebalance-perf',
    date: '2026-12-10',
    category: 'improvement',
    title: 'ETF 換股事件預警全面加速',
    summary:
      '將成分股調整統計改為排程預算快照搭配背景暖機快取，大幅縮短頁面載入等待時間，盤中查閱更順暢。',
    href: '/etf-rebalance',
    ctaLabel: '查看 ETF 換股',
  },
  {
    id: '2026-12-10-portfolio-ocr',
    date: '2026-12-10',
    category: 'improvement',
    title: '投資組合截圖匯入支援深色模式強化',
    summary:
      '針對券商 App 深色介面截圖加入反相與解析度前處理，顯著提升持股代號與股數的 OCR 辨識準確度。',
    href: '/portfolio',
    ctaLabel: '前往投資組合',
  },
  {
    id: '2026-12-08-market-level-freshness',
    date: '2026-12-08',
    category: 'fix',
    title: '大盤水位資料新鮮度透明標示',
    summary:
      '改以上游實際交易日期寫入並直接顯示於頁面，當交易所資料尚未更新或有延遲時主動提示，避免誤拿舊數據判斷水位。',
    href: '/market-level',
    ctaLabel: '查看大盤水位',
  },
]

export const LATEST_CHANGELOG_ID = CHANGELOG_ENTRIES[0]?.id ?? ''
