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
 */
export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    id: '2026-12-24-christmas-night-scene',
    date: '2026-12-24',
    category: 'improvement',
    title: '聖誕橫幅換上深夜雪原，關閉按鈕更明顯',
    summary:
      '節慶橫幅改為深藍夜空、月亮與松樹剪影的雪原場景，配頂部彩色燈串；關閉改為白底藥丸按鈕，一眼看得到。12 月 24 日至 30 日自動啟用。',
    href: '/',
    ctaLabel: '看看首頁',
    localized: {
      en: {
        title: 'Christmas banner becomes a snowy night scene, with a clearer close button',
        summary:
          'The festive banner now shows a deep-blue night sky with a moon, pine silhouettes and snow, topped with coloured lights. The close control is a white pill button that is easy to spot. Active December 24 to 30.',
        ctaLabel: 'View homepage',
      },
      ja: {
        title: 'クリスマスバナーが雪の夜景に、閉じるボタンも見やすく',
        summary:
          'お祝いバナーは深い青の夜空に月と松のシルエット、雪原の景色になりました。上部にはカラフルなイルミネーション。閉じるボタンは白いピル型で見つけやすくなっています。12月24日から30日まで表示されます。',
        ctaLabel: 'トップページを見る',
      },
    },
  },
  {
    id: '2026-12-24-christmas-garland-redesign',
    date: '2026-12-24',
    category: 'improvement',
    title: '聖誕燈飾重設計：垂弧燈串收進節慶橫幅',
    summary:
      '燈飾不再疊在導覽列上：改為節慶橫幅頂部的垂弧燈串，配松枝、吊飾與雪頂，全部收在橫幅內不溢出、不遮擋文字；雪花調低密度與層級。12 月 24 日至 30 日自動啟用，關閉橫幅即可一併收起燈飾。',
    href: '/',
    ctaLabel: '看看首頁',
    localized: {
      en: {
        title: 'Christmas lights redesigned: garland tucked into the festive banner',
        summary:
          'The lights no longer sit over the navigation bar. They now hang as a draped garland inside the top of the festive banner, with pine, ornaments and a dusting of snow, contained so nothing overflows or covers the text. Snowfall is lighter, and dismissing the banner puts the lights away too. Active December 24 to 30.',
        ctaLabel: 'View homepage',
      },
      ja: {
        title: 'クリスマスイルミネーション再設計：バナー内に収まるガーランド',
        summary:
          'イルミネーションがナビゲーションバーに重ならなくなりました。お祝いバナーの上部に、松の枝・オーナメント・雪を添えた垂れ下がるガーランドとして収まり、はみ出しや文字の遮蔽がありません。雪も控えめになり、バナーを閉じるとイルミネーションも一緒に消えます。12月24日から30日まで表示されます。',
        ctaLabel: 'トップページを見る',
      },
    },
  },
  {
    id: '2026-12-24-christmas-theme',
    date: '2026-12-24',
    category: 'feature',
    title: '聖誕主題上線：12/24–12/30 燈飾、雪花與節慶橫幅',
    summary:
      '每年 12 月 24 日至 30 日（台北時間）全站自動換上聖誕裝飾：頂部彩色燈飾、低密度雪花與可關閉的三語節慶橫幅；12 月 31 日起自動恢復平日版面，不影響任何工具與資料。',
    href: '/',
    ctaLabel: '看看首頁',
    localized: {
      en: {
        title: 'Christmas theme is live: lights, snow and a festive banner, Dec 24–30',
        summary:
          'From December 24 to 30 each year (Taipei time), the site gets a Christmas look: coloured lights along the top, gentle snowfall and a dismissible banner in three languages. It switches off automatically on December 31 and does not affect any tools or data.',
        ctaLabel: 'View homepage',
      },
      ja: {
        title: 'クリスマステーマ公開：12月24日〜30日、イルミネーション・雪・バナー',
        summary:
          '毎年12月24日から30日（台北時間）まで、サイト全体がクリスマス仕様になります。上部のカラフルなイルミネーション、控えめな雪、閉じられる三言語バナーを表示し、12月31日に自動で通常表示に戻ります。ツールやデータへの影響はありません。',
        ctaLabel: 'トップページを見る',
      },
    },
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
