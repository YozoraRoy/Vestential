[English](./README.md) ｜ **繁體中文**

# Vestential — 上班族每週 10 分鐘投資儀表板

> **定位**：為上班族與小資投資人打造的台股投資儀表板，以**定期定額**為主軸——不用天天盯盤，每週花 10 分鐘看水位、持股與提醒，就能維持紀律。
>
> **名稱由來**：**Vestential = Vest + Essential**。Vest 代表「投資」、Essential 代表「不可或缺」。

* **線上網站**：[https://vestential.com](https://vestential.com)
* **客服信箱**：`service@vestential.com`
* **更新日誌**：站上 [`/changelog`](https://vestential.com/changelog)（條目日期為實際可用日）

---

## 🌟 功能總覽

| 模組 | 路由 | 重點 | 登入 |
| :--- | :--- | :--- | :---: |
| 🏠 首頁儀表板 | `/` | 大盤水位、市場焦點精選、小資行事曆與核心工具入口 | 免 |
| 🌡️ 大盤水位 | `/market-level` | 加權指數與全市場估值（本益比／淨值比／殖利率）的歷史分位與五段燈號 | 免 |
| 📰 AI 市場焦點 | `/market-focus` | 鉅亨、經濟日報、Yahoo 股市等多來源新聞，AI 白話摘要與影響結構化 | 免 |
| 🤖 AI 個股分析 | `/analyze` | 12 個分工代理人深度研判台股（技術、情緒、總經、基本面、多空辯論、風險三方、組合經理定案），無效代號快速熔斷 | 需 |
| 📈 個股頁 | `/stock/[symbol]` | 單一標的資料、配息組成與健檢、集保籌碼、填息力等卡片 | 免 |
| 💰 持股損益 | `/portfolio`、`/portfolio/us` | 台美股持倉、**券商截圖 AI 批次辨識匯入**、含稅費淨損益、殖利率、組合風險與壓力測試、訪客模式 | 部分 |
| 📧 Email 提醒 | `/portfolio` 設定卡 | 主動開啟者才寄：除息／紀念品最後買進日前 1–3 天、季線乖離穿越、水位燈號變化；每日摘要＋冪等去重 | 需 |
| ✉️ 每週投資儀表板（週報） | `/market-focus#subscribe` | 每週一早上寄送：本週水位與定期定額結論、個人化持股週報、市場焦點精選、工具小提示 | 免 |
| 🔁 定期定額工具 | `/dca`、`/dca-lab`、`/dca-check`、`/drip`、`/cashflow-plan` | 定期定額試算與檢查、股息再投入、現金流規劃 | 免／部分 |
| 📉 策略回測 | `/backtest`、`/cycle-entry` | 季線（MA60）乖離回測、週期進場掃描、點子一鍵回測與 AI 解讀（數字由引擎注入） | 免 |
| 🎁 零股與紀念品情報 | `/odd-lot`、`/shareholder-gift`、`/gift-map`、`/ex-dividend` | 證交所盤後零股、股東會紀念品分類與歷年紀錄、**紀念品地圖**（最後買進倒數與代領攻略）、除息行事曆 | 免 |
| 🛰️ TDCC 集保雷達 | `/chip-radar`、個股頁籌碼卡 | 集保股權分散週資料：千張大戶／中實戶／散戶級距與籌碼四象限診斷 | 免 |
| 🔄 ETF 換股預警 | `/etf-rebalance` | 指數公司公告人工摘錄的換股事件、跨 ETF 合併統計與衝擊預警 | 免 |
| 🩺 配息健檢 | 個股頁配息卡、`/dividend-refill` | 收益平準金穿透、實領金額、二代健保安全張數；填息力（不配息 ETF 明確標示不適用） | 免 |
| 📒 交易日誌 | `/journal` | 交易紀錄、月統計與 AI 紀律覆盤 | 需 |
| ⚔️ AI 投資競技場 | `/agent-arena` | 4 隻固定角色 AI agent 的模擬競賽。**目前凍結**：不擴大、不列入流量引擎，排程僅保留每週一場次 | 免 |
| 🔐 後台／登入 | `/admin`、`/login` | 管理後台；Google 與 LINE 第三方登入與 AI 配額管理 | 需 |

👉 各功能演算法與口徑細節見 [核心功能與模組手冊](./docs/features-guide_zh.md)。

---

## 🏗️ 系統架構

```mermaid
flowchart TB
    User["🌐 使用者<br/>(zh-TW / en / ja)"]

    subgraph Azure["Azure App Service（vestential.com）"]
        Web["Next.js 16 Web App<br/>App Router + API Routes"]
        Engine["12-Agent AI 引擎<br/>三層 LLM 備援"]
        DB[("Azure SQL Server<br/>（本機開發用 SQLite）")]
    end

    subgraph Sched["排程"]
        GHA["GitHub Actions<br/>資料同步 / 健康檢查 / 部署"]
        VM["VM systemd timers<br/>持股同步 / Email 提醒 / 週報"]
        LogicApp["Azure Logic App<br/>市場焦點排程"]
    end

    subgraph Sources["外部資料與服務"]
        TWSE["TWSE OpenAPI<br/>零股 / 除息 / 大盤估值"]
        TDCC["TDCC OpenData<br/>集保股權分散（週）"]
        MOPS["MOPS 公開資訊觀測站<br/>配息組成 / 公告"]
        Yahoo["Yahoo Finance<br/>歷史價量"]
        News["財經新聞來源<br/>鉅亨 / 經濟日報 / Yahoo"]
        LLM["LLM 供應商<br/>Gemini → Groq（兩層備援）"]
        SMTP["SMTP 寄信<br/>提醒 / 週報 / 告警"]
        OAuth["Google / LINE OAuth"]
    end

    User --> Web
    Web --> Engine --> LLM
    Web --> DB
    Web --> OAuth
    Web --> SMTP
    GHA -->|"Bearer 驗證的同步端點"| Web
    VM -->|"Bearer 驗證的 cron 端點"| Web
    LogicApp --> Web
    Web --> TWSE
    Web --> TDCC
    Web --> MOPS
    Web --> Yahoo
    Web --> News
```

- **全端框架**：Next.js 16（React 19、App Router）+ Tailwind CSS 4 + TypeScript，npm workspaces monorepo。
- **AI 引擎**：12 代理人協作，三層熱備援（主 Gemini → Groq 備援一 → Groq 備援二，不同 key 池）＋錯峰／退避。
- **資料庫**：生產 Azure SQL Server、本機 SQLite；`packages/database/migrations` 增量遷移（目前至 `047`），啟動時只做增量升級、不清空既有資料。
- **部署**：push 至 `main` 觸發 GitHub Actions，在 runner 建置打包後 zipdeploy 至 Azure App Service，並以 `/api/health` 驗證。
- **國際化**：繁體中文、英文、日文三語系。

👉 細節見 [系統架構與技術手冊](./docs/architecture-and-tech_zh.md) 與 [Azure 部署與維運手冊](./docs/deployment-and-ops_zh.md)。

### 資料流與排程（台灣時間）

| 排程 | 執行者 | 時間 | 用途 |
| :--- | :--- | :--- | :--- |
| `sync-oddlot` | GitHub Actions | 工作日 15:10、19:10 | TWSE 盤後零股同步 |
| `sync-market-level` | GitHub Actions | 工作日 13:30、15:30 | 大盤水位與估值同步 |
| `sync-cycle-entry` | GitHub Actions | 工作日 16:00 | 週期進場掃描 |
| `sync-etf-rebalance-stats` | GitHub Actions | 工作日 16:00 | ETF 換股統計快照預算 |
| `sync-etf-dividend` | GitHub Actions | 工作日 17:40 | ETF 配息組成同步（MOPS） |
| `ex-dividend-daily` | GitHub Actions | 工作日 08:30 | 除息資料預熱與提醒 |
| `sync-tdcc` | GitHub Actions | 週一、週三 10:00 | TDCC 集保週資料快照 |
| `sync-data` | GitHub Actions | 每日 02:30（週一加跑） | 紀念品與 MOPS 批次資料 |
| `health-report` | GitHub Actions | 每 4 小時＋每日 08:00 | 健康檢查與自動修復 |
| 市場焦點同步 | Azure Logic App | 定期觸發 | 新聞聚合與 AI 總覽 |
| 持股現價同步 | VM timer | 工作日 16:20 | 持倉現價與除息快取 |
| Email 提醒 | VM timer | 工作日 16:30 | 除息／紀念品／乖離／水位提醒 |
| 每週投資儀表板 | VM timer | 週一 08:30 | 週報寄送 |
| `arena-tick` | GitHub Actions | 週一五階段 | 競技場（凍結中，僅保留週一） |
| `deploy` | GitHub Actions | push 至 `main` | 建置、部署與健康驗證 |

---

## 🚀 本機開發

```bash
npm ci
cp .env.example .env.local   # 填入自己的金鑰，勿提交
npm run seed                 # 初始零股與紀念品種子資料
npm run local-build          # 建置內部套件
npm run dev                  # http://localhost:3000
```

常用指令：`npm run typecheck`、`npm test`、`npm run lint`、`npm run db:migrate`。

### 環境變數（僅列名稱，值請勿寫入 repo）

| 分組 | 名稱 |
| :--- | :--- |
| LLM | `LLM_PROVIDER`、`OPENAI_API_KEY`、`GOOGLE_GENERATIVE_AI_API_KEY`、`LLM_BACKEND_URL`、`DEEP_THINK_MODEL`、`QUICK_THINK_MODEL`、`FALLBACK_LLM_PROVIDER`、`FALLBACK_DEEP_LLM_API_KEY`、`FALLBACK_QUICK_LLM_API_KEY`、`FALLBACK2_LLM_PROVIDER`、`FALLBACK2_DEEP_LLM_API_KEY`、`FALLBACK2_QUICK_LLM_API_KEY`、`LLM_TEMPERATURE` |
| 登入 | `AUTH_SECRET`、`AUTH_BASE_URL`、`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`LINE_CLIENT_ID`、`LINE_CLIENT_SECRET`、`ADMIN_EMAILS`、`ADMIN_LINE_USER_IDS` |
| 資料庫／同步 | `DATABASE_URL`、`DATABASE_PATH`、`SYNC_TOKEN` |
| 寄信 | `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASS`、`NOTIFY_FROM`、`NOTIFY_TO` |
| 社群／其他 | `THREADS_ACCESS_TOKEN`、`THREADS_USER_ID`、`THREADS_APP_ID`、`THREADS_APP_SECRET`、`ARENA_CRON_ENABLED` |

生產環境的機密由 Azure Key Vault 與 GitHub Secrets／App Settings 注入，詳見部署手冊。

---

## 📁 目錄結構

```text
apps/web/            Next.js 16 Web App（頁面、API routes、lib）
packages/ai-engine/  12-Agent 分析引擎與 LLM 備援
packages/backtest/   季線乖離回測引擎
packages/cycle-entry/ 週期進場引擎
packages/database/   雙資料庫抽象層、migrations、同步腳本
packages/market-data/ 行情與歷史價量擷取
packages/core/       共用型別與常數
docs/                功能、架構、部署、認證等手冊（英文主檔＋*_zh.md）
infra/               Azure Logic App 等基礎設施定義
.github/workflows/   部署與排程 workflows
```

## 📚 文件索引

- [核心功能與模組手冊](./docs/features-guide_zh.md)
- [系統架構與技術手冊](./docs/architecture-and-tech_zh.md)
- [Azure 部署與維運手冊](./docs/deployment-and-ops_zh.md)
- [身分驗證與配額規範](./docs/auth-and-quota_zh.md)
- [品牌專屬客服信箱建置](./docs/custom-domain-email-setup_zh.md)
- [設計資產](./docs/design/)

> `docs/` 以英文為主檔，繁體中文版以 `*_zh.md` 並列。

---

## 📄 授權

本專案採用 **Sustainable Use License 1.0 (SUL)**（fair-code / source-available，同 n8n 模式）：個人學習、研究與非商業用途免費；未經許可不得部署為商用收費服務或轉售。商業授權請開 GitHub Issue 或寄信至 `service@vestential.com`。完整條款見 [`LICENSE`](./LICENSE)。
