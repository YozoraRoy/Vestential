/**
 * ETF 換股事件種子資料（Issue #304／提案 #156）。
 *
 * 逐筆依指數公司（FTSE Russell／MSCI／臺灣指數公司 TIP）或發行投信公告摘錄，
 * 每列必填 sourceUrl（無出處不建檔）；weight_before／weight_after 與 aum_at_announce
 * v1 皆留 null（歷史事件資金流一律 N/A，D4）。006208 與 0050 同追蹤臺灣 50 指數，
 * 事件相同、各自建檔（D1）。
 *
 * 資料由查證紀錄整理（2026-12-04），涵蓋範圍與缺口見 Issue #304 留言。
 * 2026-12-05 補錄 2026-12 FTSE 輪次（0050／006208／0056，Issue #314）。
 * 2026-12-16 補錄 2026-12 TIP 輪次（00919，8 進 8 出，Issue #156）。
 * 2026-12-17 追蹤擴充加入 00713（補錄 2025-12／2026-06／2026-12 三輪，Issue #156）。
 */
import type { EtfRebalanceEventInput } from './db.js'

type Round = {
  etfSymbol: string
  indexName: string
  announceDate: string
  effectiveDate: string
  sourceUrl: string
  sourceNote: string
  adds: string[]
  removes: string[]
}

function expand(rounds: Round[]): EtfRebalanceEventInput[] {
  const out: EtfRebalanceEventInput[] = []
  for (const r of rounds) {
    for (const symbol of r.adds) {
      out.push({
        etfSymbol: r.etfSymbol,
        indexName: r.indexName,
        announceDate: r.announceDate,
        effectiveDate: r.effectiveDate,
        symbol,
        action: 'add',
        sourceUrl: r.sourceUrl,
        sourceNote: r.sourceNote,
      })
    }
    for (const symbol of r.removes) {
      out.push({
        etfSymbol: r.etfSymbol,
        indexName: r.indexName,
        announceDate: r.announceDate,
        effectiveDate: r.effectiveDate,
        symbol,
        action: 'remove',
        sourceUrl: r.sourceUrl,
        sourceNote: r.sourceNote,
      })
    }
  }
  return out
}

const TIP_00919_INDEX = '特選臺灣上市上櫃精選高息指數'
const TIP_00713_INDEX = '特選高股息低波動股價指數'
const FTSE_TW50_INDEX = 'FTSE TWSE 臺灣 50 指數'
const FTSE_DIVIDEND_INDEX = 'FTSE TWSE 臺灣高股息指數'
const MSCI_00878_INDEX = 'MSCI 臺灣 ESG 永續高股息精選 30 指數'

/**
 * 臺灣 50 指數審核輪次（TIP 代富時羅素公布之技術通知為主證據；
 * 2025-03／2025-06／2025-12／2026-12 四輪 TIP 原文未被索引，名單以媒體
 * 轉述官方公告為據、多家媒體一致，各輪出處見 sourceNote）。006208 與 0050 同指數，expand 時雙份建檔。
 * 生效日採 FTSE 口徑（星期五交易結束後生效之該日）。
 * 例外：2025-12 輪南亞科（2408）因處置股延後，依 TIP 後續通知自成一列輪次（生效 2025-12-31）。
 */
const ROUNDS_TW50: Array<Omit<Round, 'etfSymbol'>> = [
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2024-12-06',
    effectiveDate: '2024-12-20',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/961/tw',
    sourceNote: 'TIP 技術通知 2024-12-06（代富時羅素公布）',
    adds: ['2609'],
    removes: ['1590'],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2025-03-07',
    effectiveDate: '2025-03-21',
    sourceUrl: 'https://news.cts.com.tw/cna/money/202503/202503072445863.html',
    sourceNote: '中央社轉述 TIP 公告 2025-03-07（TIP 原文未被索引；自由財經同日稿一致）',
    adds: ['2615'],
    removes: ['1326'],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2025-06-06',
    effectiveDate: '2025-06-20',
    sourceUrl: 'https://news.cnyes.com/news/id/6010992',
    sourceNote: '鉅亨網轉述 TIP 公告 2025-06-06（TIP 原文未被索引；工商時報同日稿一致）',
    adds: ['2383'],
    removes: ['3037'],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2025-09-05',
    effectiveDate: '2025-09-19',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1105/tw',
    sourceNote: 'TIP 技術通知 2025-09-05（代富時羅素公布）',
    adds: ['6919', '2059'],
    removes: ['6446', '1101'],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2025-12-05',
    effectiveDate: '2025-12-19',
    sourceUrl: 'https://news.cnyes.com/news/id/6263194',
    sourceNote: '鉅亨網轉述 TIP 公告 2025-12-05（公告／生效日經 FTSE Russell 官方 notice 確認；南亞科延後納入另列）',
    adds: ['2360', '3653', '3665'],
    removes: ['5871', '2609', '4938', '5876'],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2025-12-05',
    effectiveDate: '2025-12-31',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1173/tw',
    sourceNote: 'TIP 後續技術通知 2025-12-23：南亞科因處置股解除，延後自 2025-12-31 起納入',
    adds: ['2408'],
    removes: [],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2026-03-06',
    effectiveDate: '2026-03-20',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1199/tw',
    sourceNote: 'TIP 技術通知 2026-03-06（代富時羅素公布）',
    adds: ['2368', '7769', '2449', '3037', '2344'],
    removes: ['3665', '3034', '2912', '2379', '2615'],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2026-06-05',
    effectiveDate: '2026-06-18',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1262/tw',
    sourceNote: 'TIP 技術通知 2026-06-05（代富時羅素公布；06-19 休市，06-18 收盤後生效）',
    adds: ['3665', '3443', '8046', '4958'],
    removes: ['6919', '2002', '1301', '2207'],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2026-09-04',
    effectiveDate: '2026-09-18',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1312/tw',
    sourceNote: 'TIP 技術通知 2026-09-04（代富時羅素公布）',
    adds: ['6446'],
    removes: ['3661'],
  },
  {
    indexName: FTSE_TW50_INDEX,
    announceDate: '2026-12-04',
    effectiveDate: '2026-12-18',
    sourceUrl: 'https://newtalk.tw/news/view/2026-12-04/1075488',
    sourceNote: 'Newtalk 轉述 TIP 公告 2026-12-04（TIP 技術通知原文未取得；TVBS、今周刊同日稿名單一致；基準日 2026-11-23）',
    adds: ['1301'],
    removes: ['2449'],
  },
]

/** 0056（FTSE 臺灣高股息，半年審核；2024-12 與 2026-06 兩輪經 TIP 技術通知原文確認，其餘為媒體轉述官方公告、至少兩家一致）。 */
const ROUNDS_0056: Round[] = [
  {
    etfSymbol: '0056',
    indexName: FTSE_DIVIDEND_INDEX,
    announceDate: '2024-12-06',
    effectiveDate: '2024-12-20',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/961/tw',
    sourceNote: 'TIP 技術通知 2024-12-06（代富時羅素公布；生效後 5 個交易日過渡調整）',
    adds: ['2618', '2603', '2542', '2880', '4763', '5876', '1504', '2609'],
    removes: ['1402', '5522', '3532', '2809', '2915', '9917', '1605'],
  },
  {
    etfSymbol: '0056',
    indexName: FTSE_DIVIDEND_INDEX,
    announceDate: '2025-06-06',
    effectiveDate: '2025-06-20',
    sourceUrl: 'https://www.moneydj.com/kmdj/news/newsviewer.aspx?a=4e17b9c1-576e-45f2-bdd4-32bc236e413b',
    sourceNote: 'MoneyDJ 全文轉載 TIP 代富時羅素公告 2025-06-06（工商時報、經濟日報一致）',
    adds: ['2883', '9904', '3023', '2887', '1216'],
    removes: ['2383', '2542', '4763', '1303', '2609'],
  },
  {
    etfSymbol: '0056',
    indexName: FTSE_DIVIDEND_INDEX,
    announceDate: '2025-12-05',
    effectiveDate: '2025-12-19',
    sourceUrl: 'https://money.udn.com/money/story/5618/9184801',
    sourceNote: '經濟日報轉述 TIP 公告 2025-12-05（中央社同日稿名單一致）',
    adds: ['2884', '2645', '3045'],
    removes: ['1504', '5871', '4958'],
  },
  {
    etfSymbol: '0056',
    indexName: FTSE_DIVIDEND_INDEX,
    announceDate: '2026-06-05',
    effectiveDate: '2026-06-18',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1262/tw',
    sourceNote: 'TIP 技術通知 2026-06-05（代富時羅素公布；06-18 收盤後生效）',
    adds: ['1513', '4904', '1303', '2408', '2344'],
    removes: ['1477', '6176', '1319', '2006'],
  },
  {
    etfSymbol: '0056',
    indexName: FTSE_DIVIDEND_INDEX,
    announceDate: '2026-12-04',
    effectiveDate: '2026-12-18',
    sourceUrl: 'https://newtalk.tw/news/view/2026-12-04/1075488',
    sourceNote: 'Newtalk 轉述 TIP 公告 2026-12-04（TIP 技術通知原文未取得；TVBS、今周刊同日稿名單一致；生效後 5 個交易日過渡調整：12/21、22、23、24、28）',
    adds: ['6669', '6213', '3706', '6505', '5269'],
    removes: ['2454', '2105', '3711', '2880', '2886'],
  },
]

/**
 * 00878（MSCI 半年度審核；客製指數完整名單以國泰投信對外說明為準，
 * 國泰官網原公告頁未被索引，名單以中央社／經濟日報轉述國泰投信說法建檔、
 * 多家媒體一致；公告日為 MSCI 審核公布日，生效日為起適用日）。
 */
const ROUNDS_00878: Round[] = [
  {
    etfSymbol: '00878',
    indexName: MSCI_00878_INDEX,
    announceDate: '2025-05-13',
    effectiveDate: '2025-06-02',
    sourceUrl: 'https://wealth.businessweekly.com.tw/m/GArticle.aspx?id=ARTL010424678',
    sourceNote: '中央社轉述國泰投信公告（MSCI 2025-05-13 公布、2025-05-30 收盤生效、06-02 起適用）',
    adds: ['5871', '2474', '2615'],
    removes: ['1101', '2890', '2892'],
  },
  {
    etfSymbol: '00878',
    indexName: MSCI_00878_INDEX,
    announceDate: '2025-11-05',
    effectiveDate: '2025-12-01',
    sourceUrl: 'https://udn.com/news/story/123006/9174411',
    sourceNote: '經濟日報轉述 MSCI／國泰投信資訊（生效日依 MSCI 半年度審核月底收盤慣例與國泰投信 2025-12-01 說明推定，原文未明示確切日期）',
    adds: ['2449', '3293', '4958'],
    removes: ['2377', '2615', '3702'],
  },
  {
    etfSymbol: '00878',
    indexName: MSCI_00878_INDEX,
    announceDate: '2026-05-12',
    effectiveDate: '2026-06-01',
    sourceUrl: 'https://www.cna.com.tw/news/afe/202606020285.aspx',
    sourceNote: '中央社轉述國泰投信公告（MSCI 2026-05-12 公布、2026-05-29 收盤生效、06-01 起適用）',
    adds: ['2603', '2618', '2880', '2887', '2912'],
    removes: ['1402', '2324', '2474', '2449'],
  },
  {
    etfSymbol: '00878',
    indexName: MSCI_00878_INDEX,
    announceDate: '2026-11-11',
    effectiveDate: '2026-12-01',
    sourceUrl: 'https://www.cna.com.tw/news/afe/202612020046.aspx',
    sourceNote: '中央社轉述國泰投信公告（MSCI 2026-11-11 公布、2026-11-30 收盤生效、12-01 起適用）',
    adds: ['2892', '2890', '8299'],
    removes: ['5871', '2603'],
  },
]

/** 00919（TIP 定審，官方公告原文查證）。生效日採 TIP 口徑「起生效日」。 */
const ROUNDS_00919: Round[] = [
  {
    etfSymbol: '00919',
    indexName: TIP_00919_INDEX,
    announceDate: '2024-12-17',
    effectiveDate: '2024-12-18',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/969/tw',
    sourceNote: 'TIP 定審公告 2024-12-17（當時成分股 30 檔）',
    adds: ['1442', '2348', '2393', '2606', '2637', '3592', '5522', '8299'],
    removes: ['2211', '2548', '3014', '3264', '5483', '5536', '8016', '8070'],
  },
  {
    etfSymbol: '00919',
    indexName: TIP_00919_INDEX,
    announceDate: '2025-06-03',
    effectiveDate: '2025-06-04',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1050/tw',
    sourceNote: 'TIP 定審公告 2025-06-03（成分股 30→40 檔，新版編製規則首次定審）',
    adds: ['1477', '2371', '2385', '2439', '2458', '2474', '2520', '2609', '2881', '2882', '3211', '4763', '6412', '6670', '6757', '8070'],
    removes: ['2348', '2454', '2809', '2889', '5904', '6691'],
  },
  {
    etfSymbol: '00919',
    indexName: TIP_00919_INDEX,
    announceDate: '2025-12-16',
    effectiveDate: '2025-12-17',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1160/tw',
    sourceNote: 'TIP 定審公告 2025-12-16',
    adds: ['1215', '2027', '2211', '2357', '2887', '3036', '3702', '8422'],
    removes: ['1442', '2371', '2393', '2439', '2520', '3592', '5508', '8299'],
  },
  {
    etfSymbol: '00919',
    indexName: TIP_00919_INDEX,
    announceDate: '2026-06-02',
    effectiveDate: '2026-06-03',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1260/tw',
    sourceNote: 'TIP 定審公告 2026-06-02（18 進 18 出）',
    adds: ['1210', '1319', '1402', '2105', '2347', '2379', '2382', '2542', '2597', '2855', '2883', '3293', '4938', '5871', '6890', '8454', '9910', '9941'],
    removes: ['1215', '2027', '2303', '2404', '2451', '2609', '3036', '3211', '3702', '5347', '6005', '6176', '6239', '6278', '6412', '6757', '8070', '8422'],
  },
  {
    etfSymbol: '00919',
    indexName: TIP_00919_INDEX,
    announceDate: '2026-12-16',
    effectiveDate: '2026-12-17',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1369/tw',
    sourceNote: 'TIP 定審公告 2026-12-16（8 進 8 出，8 個交易日調整過渡期）',
    adds: ['2376', '2451', '2548', '2851', '3036', '3260', '3702', '8926'],
    removes: ['2211', '2379', '2618', '2891', '3293', '4763', '4915', '6890'],
  },
]

/** 00713（TIP 特選高股息低波動，半年審核；2025-12／2026-06 為 TIP 技術通知原文，2026-12 為 MoneyDJ 全文轉載 TIP 公告、多家媒體一致）。生效日採 TIP 口徑「起生效日」。 */
const ROUNDS_00713: Round[] = [
  {
    etfSymbol: '00713',
    indexName: TIP_00713_INDEX,
    announceDate: '2025-12-16',
    effectiveDate: '2025-12-17',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1162/tw',
    sourceNote: 'TIP 定審公告 2025-12-16（15 進 15 出，8 個交易日調整過渡期）',
    adds: ['1102', '1216', '2207', '2379', '2458', '2606', '2880', '2903', '3406', '4938', '5522', '6005', '6414', '9907', '9941'],
    removes: ['1477', '2324', '2393', '2504', '2607', '2892', '3030', '3044', '3592', '6176', '6196', '6239', '6257', '6605', '6670'],
  },
  {
    etfSymbol: '00713',
    indexName: TIP_00713_INDEX,
    announceDate: '2026-06-16',
    effectiveDate: '2026-06-17',
    sourceUrl: 'https://backend.taiwanindex.com.tw/api/downloadFile/TechnicalNotices/1267/tw',
    sourceNote: 'TIP 定審公告 2026-06-16（15 進 15 出，8 個交易日調整過渡期）',
    adds: ['1402', '1476', '1477', '2376', '2377', '2382', '2504', '2633', '2845', '2892', '3596', '5876', '6670', '8464', '8926'],
    removes: ['1102', '2441', '2474', '2881', '2883', '3010', '3406', '4938', '5522', '6005', '6278', '6414', '9904', '9907', '9941'],
  },
  {
    etfSymbol: '00713',
    indexName: TIP_00713_INDEX,
    announceDate: '2026-12-16',
    effectiveDate: '2026-12-17',
    sourceUrl: 'https://www.moneydj.com/kmdj/news/newsviewer.aspx?a=371ce587-0bd4-4913-addd-94fe9798fb46',
    sourceNote: 'MoneyDJ 全文轉載 TIP 定審公告 2026-12-16（15 進 15 出，8 個交易日調整過渡期；今周刊、ETtoday、三立名單一致）',
    adds: ['1229', '1232', '2027', '2211', '2393', '2501', '2542', '2597', '2603', '2607', '2609', '3005', '3010', '3231', '6669'],
    removes: ['1402', '2015', '2303', '2376', '2379', '2458', '2845', '2850', '2882', '2885', '2887', '2903', '4915', '5434', '8926'],
  },
]

/** 臺灣 50 輪次展開為 0050 與 006208 雙份（同指數、事件相同，D1）。 */
const ROUNDS_TW50_BOTH: Round[] = ROUNDS_TW50.flatMap((r) => [
  { ...r, etfSymbol: '0050' },
  { ...r, etfSymbol: '006208' },
])

export const ETF_REBALANCE_SEED: EtfRebalanceEventInput[] = expand([
  ...ROUNDS_TW50_BOTH,
  ...ROUNDS_0056,
  ...ROUNDS_00878,
  ...ROUNDS_00919,
  ...ROUNDS_00713,
])
