import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { getLocale } from '@/i18n/server'
import { localizePath } from '@/i18n/paths'
import type { Locale } from '@/i18n/config'

/**
 * 使用範例專頁（Issue #375，Part of #373）：5 Persona 情境動線。
 * 所有數字為示意，實際以站上即時試算為準，非投資建議。
 */

interface Persona {
  id: string
  chip: string
  title: string
  scenario: string
  steps: string[]
  conclusion: string
  ctaLabel: string
  ctaHref: string
  links: { label: string; href: string }[]
}

interface ExamplesCopy {
  title: string
  intro: string
  disclaimer: string
  stepsTitle: string
  conclusionTitle: string
  personas: Persona[]
}

const COPY: Record<Locale, ExamplesCopy> = {
  'zh-TW': {
    title: '使用範例：5 種情境，照著走一遍',
    intro:
      '不必每天盯盤，也能把定期定額做對。以下 5 個情境示範如何用大盤水位、免登入試算與持股追蹤，組出每週 10 分鐘的投資節奏。',
    disclaimer: '範例數字僅供示意，實際以站上即時試算為準，非投資建議。',
    stepsTitle: '操作動線',
    conclusionTitle: '範例結論（示意）',
    personas: [
      {
        id: 'office-worker',
        chip: '上班族定期定額',
        title: '上班族定期定額——「每月扣 1 萬，到底賺多少？」',
        scenario:
          '阿哲，32 歲上班族，每月定期定額 0050 共 NT$10,000 已三年，券商 App 只顯示未實現損益，不知道扣掉手續費、含息再投入後的真實年化，也不知道現在水位該不該加碼。',
        steps: [
          '首頁看「今日市場節奏」大盤水位與綜合分位 PR：PR 越高估值越貴，燈號依 PR 五段判定，先決定本週維持、分批或停看。',
          '進定期定額健檢，輸入 0050、每月 10,000、手續費折讓與配息再投入，看真實年化 XIRR，並對比一次單筆投入與放定存，稅費折損單獨列出。',
          '登入投資組合上傳券商庫存截圖，看稅後實拿淨損益與集中度，並開啟 Email 提醒（水位跨燈號、季線乖離穿越）。',
        ],
        conclusion:
          '維持紀律扣款、不追高；水位跨區時由 Email 提醒通知，不用每天看盤。XIRR 與稅費折損以站上試算為準。',
        ctaLabel: '一鍵帶入這組設定試算 →',
        ctaHref: '/dca-check?symbol=0050&monthly=10000',
        links: [
          { label: '大盤水位', href: '/market-level' },
          { label: '定期定額健檢', href: '/dca-check?symbol=0050&monthly=10000' },
          { label: '投資組合追蹤', href: '/portfolio' },
        ],
      },
      {
        id: 'odd-lot',
        chip: '小資零股',
        title: '小資族零股——「每月 3,000，買零股還是 ETF？」',
        scenario:
          '小芬月薪 38k，每月只能存 NT$3,000，想買台積電零股又怕買貴，也聽說 1 股能領股東會紀念品。',
        steps: [
          '先看零股情報：熱門零股排行、1 股成交價與零股溢價警示（溢價 ≥2% 明確標示），先學會零股不要買貴。',
          '查紀念品地圖：哪些檔 1 股可領、最後買進日倒數，並看代領成本提醒——低面額紀念品扣完代領費可能負報酬。',
          '用股利現金流試算設定月領目標 NT$3,000 起步版，看所需本金與 12 個月入帳分佈。',
        ],
        conclusion: '每月 3,000 先以 ETF 零股累積為主；紀念品只挑 1 股可領且代領成本划算的檔，不為紀念品買一堆股票。',
        ctaLabel: '一鍵帶入這組設定試算 →',
        ctaHref: '/cashflow-plan?target=3000',
        links: [
          { label: '零股情報', href: '/odd-lot' },
          { label: '紀念品地圖', href: '/gift-map' },
          { label: '股利現金流試算', href: '/cashflow-plan?target=3000' },
        ],
      },
      {
        id: 'student',
        chip: '學生第一次',
        title: '學生小額——「打工存了 1 萬，第一次買股票」',
        scenario: '大三學生阿凱第一次投資，怕賠錢、看不懂 K 線，預算 NT$10,000。',
        steps: [
          '先看大盤水位建立觀念：不猜漲跌、先看估值分位與燈號。',
          '進回測實驗室自己驗證一次：選一檔 ETF 跑定期定額 vs 單筆，看歷史勝率與最大回撤，理解跌的時候會多痛。',
          '用 12 AI 分析（免登入看摘要、登入每日免費 1 次完整分析）看基本面／籌碼／新聞辯論，學會分辨事實與推論。',
        ],
        conclusion: '先用小額定期定額建立紀律；AI 分析當學習教材而非買賣訊號，回撤數字幫忙決定投入比例。',
        ctaLabel: '前往回測實驗室驗證 →',
        ctaHref: '/backtest',
        links: [
          { label: '大盤水位', href: '/market-level' },
          { label: '回測實驗室', href: '/backtest' },
          { label: '12 AI 分析', href: '/analyze' },
        ],
      },
      {
        id: 'dividend',
        chip: '存股領息',
        title: '存股族配息——「月領 3 萬，稅後實拿多少？」',
        scenario:
          '退休族陳大哥持有 0056／00878／00919 組合，目標月領 NT$30,000，最怕二代健保補充保費與平準金灌水。',
        steps: [
          '股利現金流試算設月領 30,000、調整各檔張數，看 54C 精算後的稅後實拿與 12 個月入帳是否真的月月有錢。',
          '看個股／ETF 頁配息組成卡：平準金穿透、實領金額與健保安全張數，確認配息來源品質。',
          '查填息回顧：歷史填息成功率與天數分佈（未還原價口徑、勝率只計已結案）。',
          '在投資組合開啟 Email 提醒，除息最後買進日前 1–3 天通知。',
        ],
        conclusion: '帳面月領不等於實拿；扣 54C 二代健保後再看入帳分佈，平準金佔比偏高者調整權重讓現金流更平。',
        ctaLabel: '一鍵帶入這組設定試算 →',
        ctaHref: '/cashflow-plan?target=30000',
        links: [
          { label: '股利現金流試算', href: '/cashflow-plan?target=30000' },
          { label: '0056 配息組成', href: '/stock/0056' },
          { label: '填息回顧', href: '/dividend-refill' },
          { label: '投資組合與 Email 提醒', href: '/portfolio' },
        ],
      },
      {
        id: 'etf-rebalance',
        chip: 'ETF 換股',
        title: 'ETF 投資人——「換股名單公布，我的 ETF 變了什麼？」',
        scenario:
          '美玲持有 00919 與 00713，新聞說定審換股，不知道納入刪除誰、何時生效、要不要跟著買被納入的股票。',
        steps: [
          '看 ETF 換股預警本輪名單：納入／刪除、公告日與生效日、過渡期與來源標示，一頁看懂。',
          '看跨 ETF 合併統計與估算被動資金流；權重未補錄時顯示 N/A，不硬算。',
          '到個股頁看集保籌碼健檢的散戶持股比例變化，判斷被動買盤是否已被散戶接走。',
        ],
        conclusion: '換股是被動資金流事件，不等於買進訊號；定期定額者維持扣款即可，不追被納入股的短線漲幅。',
        ctaLabel: '查看本輪 ETF 換股名單 →',
        ctaHref: '/etf-rebalance',
        links: [
          { label: 'ETF 換股預警', href: '/etf-rebalance' },
          { label: '00919 個股與集保健檢', href: '/stock/00919' },
        ],
      },
    ],
  },
  en: {
    title: 'Use Cases: Five Scenarios, Walked Through',
    intro:
      'Invest on evidence without watching the tape all day. These five scenarios show how the market gauge, no-login calculators and portfolio tracking build a 10-minute weekly rhythm.',
    disclaimer: 'Figures are illustrative only; use the live on-site calculators. Not investment advice.',
    stepsTitle: 'Walkthrough',
    conclusionTitle: 'Illustrative takeaway',
    personas: [
      {
        id: 'office-worker',
        chip: 'Office-worker DCA',
        title: 'Office-worker DCA — “NT$10,000 a month: what have I really earned?”',
        scenario:
          'A 32-year-old investing NT$10,000/month into 0050 for three years. The broker app shows unrealized P&L only — not the true annualized return after fees and dividend reinvestment, nor whether to add at today’s valuation.',
        steps: [
          'Check today’s market level and composite PR on the home page: higher PR means more expensive; the gauge follows five PR bands.',
          'Run the DCA check with 0050 and NT$10,000/month to see XIRR after discounted fees and tax, versus lump-sum and savings deposits, with fee drag shown separately.',
          'Log in, upload a broker screenshot for after-tax P&L and concentration, and enable email alerts for level changes.',
        ],
        conclusion: 'Keep the disciplined contribution; let email alerts flag level changes instead of watching daily. XIRR per the on-site calc.',
        ctaLabel: 'Try this setup now →',
        ctaHref: '/dca-check?symbol=0050&monthly=10000',
        links: [
          { label: 'Market level', href: '/market-level' },
          { label: 'DCA check', href: '/dca-check?symbol=0050&monthly=10000' },
          { label: 'Portfolio tracking', href: '/portfolio' },
        ],
      },
      {
        id: 'odd-lot',
        chip: 'Small-budget odd lots',
        title: 'Small budget — “NT$3,000 a month: odd lots or an ETF?”',
        scenario: 'Saving NT$3,000/month, tempted by TSMC odd lots and 1-share shareholder gifts, but afraid of overpaying.',
        steps: [
          'Check odd-lot rankings, 1-share prices and premium warnings (premiums ≥2% are flagged).',
          'Use the gift map for 1-share eligibility and last-buy countdowns, including pickup-cost notes that can erase small gifts.',
          'Set a NT$3,000/month cashflow target to see required capital and the 12-month payout calendar.',
        ],
        conclusion: 'Accumulate via ETF odd lots first; pick gifts only when 1 share qualifies and pickup costs still leave you ahead.',
        ctaLabel: 'Try this setup now →',
        ctaHref: '/cashflow-plan?target=3000',
        links: [
          { label: 'Odd-lot radar', href: '/odd-lot' },
          { label: 'Gift map', href: '/gift-map' },
          { label: 'Cashflow planner', href: '/cashflow-plan?target=3000' },
        ],
      },
      {
        id: 'student',
        chip: 'Student first buy',
        title: 'Student — “Saved NT$10,000 from part-time work, first stock buy”',
        scenario: 'A junior in college investing for the first time with NT$10,000, afraid of losses and unable to read charts.',
        steps: [
          'Start with the market level: no predictions, just valuation percentile and gauge.',
          'Verify it yourself in the backtest lab: DCA vs lump-sum, historical win rate and max drawdown.',
          'Read a 12-agent AI analysis (free summary without login, 1 full analysis/day when logged in) and learn fact vs inference.',
        ],
        conclusion: 'Build discipline with small DCA amounts; treat AI analysis as study material, and size positions by drawdown.',
        ctaLabel: 'Verify in Backtest Lab →',
        ctaHref: '/backtest',
        links: [
          { label: 'Market level', href: '/market-level' },
          { label: 'Backtest lab', href: '/backtest' },
          { label: '12-agent AI analysis', href: '/analyze' },
        ],
      },
      {
        id: 'dividend',
        chip: 'Dividend income',
        title: 'Dividend income — “NT$30,000 a month: how much after tax?”',
        scenario:
          'A retiree holding 0056/00878/00919 targeting NT$30,000/month, worried about the 54C NHI surcharge and equalization-fund padding.',
        steps: [
          'Set a NT$30,000 target in the cashflow planner and tune lots to see after-tax take-home and whether payouts truly land every month.',
          'Check dividend-composition cards: equalization-fund look-through, actual take-home and NHI-safe lot counts.',
          'Review fill-dividend history (unadjusted-price basis; win rate counts settled events only).',
          'Enable email alerts 1–3 days before ex-dividend last-buy dates.',
        ],
        conclusion: 'Headline monthly yield is not take-home; judge by 54C after-tax cashflow and payout distribution.',
        ctaLabel: 'Try this setup now →',
        ctaHref: '/cashflow-plan?target=30000',
        links: [
          { label: 'Cashflow planner', href: '/cashflow-plan?target=30000' },
          { label: '0056 dividend composition', href: '/stock/0056' },
          { label: 'Fill-dividend review', href: '/dividend-refill' },
          { label: 'Portfolio & email alerts', href: '/portfolio' },
        ],
      },
      {
        id: 'etf-rebalance',
        chip: 'ETF rebalancing',
        title: 'ETF holder — “The rebalance list is out; what changed in my ETF?”',
        scenario: 'Holding 00919 and 00713 while headlines report index-review changes, unsure what was added or removed and when it takes effect.',
        steps: [
          'Open the ETF rebalance radar for this round: adds/removals, announcement and effective dates, transition window and sources.',
          'Check cross-ETF combined stats and estimated passive flows; missing weights show N/A instead of invented numbers.',
          'Check TDCC chip health on stock pages to see whether retail holders already absorbed the passive buying.',
        ],
        conclusion: 'Rebalancing is a passive-flow event, not a buy signal; DCA investors can simply keep contributing.',
        ctaLabel: "See this round's ETF rebalance list →",
        ctaHref: '/etf-rebalance',
        links: [
          { label: 'ETF rebalance radar', href: '/etf-rebalance' },
          { label: '00919 stock & chip health', href: '/stock/00919' },
        ],
      },
    ],
  },
  ja: {
    title: '利用例：5つのシナリオを順に体験',
    intro:
      '毎日板に張り付かず、根拠ある投資判断を。市場水準・ログイン不要の試算・保有追跡で「週10分」の投資リズムを作る5つのシナリオです。',
    disclaimer: '数値は例示です。実際の試算はサイトの最新計算をご利用ください。投資助言ではありません。',
    stepsTitle: '操作の流れ',
    conclusionTitle: '例示の結論',
    personas: [
      {
        id: 'office-worker',
        chip: '会社員の積立',
        title: '会社員の積立——「月1万元、実際いくら増えた？」',
        scenario:
          '32歳の会社員が0050へ月NT$10,000を3年積立。証券アプリは含み損益のみで、手数料・配当再投資込みの実質年率も、今の水準で増額すべきかも分かりません。',
        steps: [
          'トップで市場水準と総合PRを確認：PRが高いほど割高で、ゲージは5段階で判定します。',
          '積立診断で0050・月10,000を入力し、手数料割引・税金込みXIRRを一括投資・定期預金と比較（税費の目減りは別途明示）。',
          'ログインして証券スクショをアップし、税引後損益と集中度を確認、水準変化のメール通知を有効化します。',
        ],
        conclusion: '規律どおり積立を継続し、水準変化はメール通知に任せます。XIRRはサイト試算基準です。',
        ctaLabel: 'この設定で試算する →',
        ctaHref: '/dca-check?symbol=0050&monthly=10000',
        links: [
          { label: '市場水準', href: '/market-level' },
          { label: '積立診断', href: '/dca-check?symbol=0050&monthly=10000' },
          { label: 'ポートフォリオ追跡', href: '/portfolio' },
        ],
      },
      {
        id: 'odd-lot',
        chip: '少額の単元未満株',
        title: '少額投資——「月3,000元、単元未満株かETFか？」',
        scenario: '月NT$3,000しか貯められず、TSMCの単元未満株や1株株主優待に惹かれるが割高買いが心配です。',
        steps: [
          '単元未満株ランキング・1株価格・プレミアム警告（≥2%を明示）を確認します。',
          '優待マップで1株条件と最終買付日、受取代行コスト（小額優待では赤字になる場合）を確認します。',
          '配当キャッシュフロー試算で月3,000元目標を設定し、必要元本と12ヶ月の受取分布を見ます。',
        ],
        conclusion: 'まずETF単元未満株で積み上げ、優待は1株条件と代行コストが見合うものだけ選びます。',
        ctaLabel: 'この設定で試算する →',
        ctaHref: '/cashflow-plan?target=3000',
        links: [
          { label: '単元未満株情報', href: '/odd-lot' },
          { label: '株主優待マップ', href: '/gift-map' },
          { label: '配当キャッシュフロー試算', href: '/cashflow-plan?target=3000' },
        ],
      },
      {
        id: 'student',
        chip: '学生の初購入',
        title: '学生——「バイトで1万元、初めての株式購入」',
        scenario: '大学3年生が予算NT$10,000で初投資。損失が怖く、チャートも読めません。',
        steps: [
          '市場水準で考え方を掴みます：予測せず、バリュエーション分位とゲージを見ます。',
          'バックテスト実験室で積立 vs 一括、過去の勝率と最大ドローダウンを自分で検証します。',
          '12 AI分析（ログイン不要で要約、ログインで1日1回無料の完全分析）で事実と推論の区別を学びます。',
        ],
        conclusion: '少額積立で規律を作り、AI分析は教材として、投入比率はドローダウンで決めます。',
        ctaLabel: 'バックテスト実験室で検証 →',
        ctaHref: '/backtest',
        links: [
          { label: '市場水準', href: '/market-level' },
          { label: 'バックテスト実験室', href: '/backtest' },
          { label: '12 AI分析', href: '/analyze' },
        ],
      },
      {
        id: 'dividend',
        chip: '配当生活',
        title: '配当生活——「月3万元、税引後の手取りは？」',
        scenario: '0056／00878／00919保有の退職者が月NT$30,000目標。54C二代健保と平準金（分配原資）の水増しが心配です。',
        steps: [
          '配当キャッシュフロー試算で月30,000を設定し、枚数を調整して54C精密試算後の手取りと毎月の受取分布を確認します。',
          '銘柄ページの配当構成カードで平準金透視・実受取額・健保安全枚数を確認します。',
          '配当埋め履歴（未調整価格基準、勝率は決着済みのみ）を確認します。',
          '配当落ち最終買付日の1〜3日前にメール通知を有効化します。',
        ],
        conclusion: '表面の月額配当＝手取りではありません。54C税引後と受取分布で判断します。',
        ctaLabel: 'この設定で試算する →',
        ctaHref: '/cashflow-plan?target=30000',
        links: [
          { label: '配当キャッシュフロー試算', href: '/cashflow-plan?target=30000' },
          { label: '0056 配当構成', href: '/stock/0056' },
          { label: '配当埋めレビュー', href: '/dividend-refill' },
          { label: 'ポートフォリオとメール通知', href: '/portfolio' },
        ],
      },
      {
        id: 'etf-rebalance',
        chip: 'ETF銘柄入替',
        title: 'ETF保有者——「入替リスト発表、私のETFは何が変わった？」',
        scenario: '00919と00713を保有中、定期見直しのニュースは見るが追加・除外と発効日が分かりません。',
        steps: [
          'ETF銘柄入替予報で今回の追加・除外、発表日・発効日、移行期間と出典を一頁で確認します。',
          'ETF横断の合算統計と推定パッシブフローを確認。ウェイト未登録時はN/A表示で無理に計算しません。',
          '銘柄ページの集保チップ健診で個人保有比率の変化を見ます。',
        ],
        conclusion: '入替はパッシブフローイベントであり買いシグナルではありません。積立は継続で構いません。',
        ctaLabel: '今回のETF銘柄入替リストを見る →',
        ctaHref: '/etf-rebalance',
        links: [
          { label: 'ETF銘柄入替予報', href: '/etf-rebalance' },
          { label: '00919 銘柄・集保健診', href: '/stock/00919' },
        ],
      },
    ],
  },
}

export default async function ExamplesPage() {
  const locale = await getLocale()
  const t = COPY[locale] ?? COPY['zh-TW']

  return (
    <main className="max-w-5xl mx-auto w-full px-4 py-8 md:py-10 space-y-8">
      <header className="space-y-3">
        <h1 className="text-2xl md:text-3xl font-bold text-[var(--text-primary)]">{t.title}</h1>
        <p className="text-sm md:text-base text-[var(--text-secondary)] leading-relaxed max-w-3xl">{t.intro}</p>
        <p className="text-xs text-amber-300">{t.disclaimer}</p>
        <nav aria-label={t.title} className="flex gap-2 overflow-x-auto pb-1">
          {t.personas.map((persona) => (
            <a
              key={persona.id}
              href={`#${persona.id}`}
              className="shrink-0 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]/50 hover:text-[var(--accent)] transition"
            >
              {persona.chip}
            </a>
          ))}
        </nav>
      </header>

      {t.personas.map((persona) => (
        <section
          key={persona.id}
          id={persona.id}
          className="scroll-mt-24 rounded-2xl border border-white/10 bg-[var(--bg-card)] p-5 md:p-6 space-y-4"
        >
          <h2 className="text-lg md:text-xl font-bold text-[var(--text-primary)]">{persona.title}</h2>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{persona.scenario}</p>
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2">{t.stepsTitle}</h3>
            <ol className="list-decimal list-inside space-y-1.5 text-sm text-[var(--text-secondary)] leading-relaxed">
              {persona.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          <div className="rounded-xl border border-white/5 bg-black/20 p-4">
            <h3 className="text-sm font-bold text-[var(--text-primary)] mb-1">{t.conclusionTitle}</h3>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{persona.conclusion}</p>
            <p className="mt-2 text-xs text-amber-300">{t.disclaimer}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={localizePath(locale, persona.ctaHref)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90 transition"
            >
              <span>{persona.ctaLabel}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            {persona.links.map((link) => (
              <Link
                key={link.href + link.label}
                href={localizePath(locale, link.href)}
                className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]/50 hover:text-[var(--accent)] transition"
              >
                {link.label}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </main>
  )
}
