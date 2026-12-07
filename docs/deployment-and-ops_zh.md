[English](./deployment-and-ops.md) ｜ **繁體中文**

# Azure 部署與維運手冊

本文件提供 Vestential 在 Azure App Service 的部署架構、GitHub Actions 自動化流程、環境變數對應表與常見維運排錯指南。

---

## 1. 部署策略與架構

平台一律採用 **GitHub Actions 自動化 CI/CD** 流程部署至 Azure App Service。

- **繞過雲端 Oryx 建置**：由於 Azure App Service B1 方案記憶體有限（1.75 GB），在雲端直接執行 `npm build` 容易發生記憶體耗盡（OOM 崩潰）。因此採用「**在 GitHub Runner 完成建置並打包相依套件，整包 zipdeploy 上傳**」的策略，徹底解決容器啟動失敗問題。
- **觸發條件**：任何推送到 `main` 分支的提交（`git push origin main`）將自動啟動部署。

---

## 2. Azure Key Vault 集中託管與 GitHub Secrets 對應表

> **必要規則（AI / LLM 與開發人員必讀）**：本專案所有 Token、API Key 與機密之標準託管來源為 **Azure Key Vault `kv-aicontrol-roy`**（資源群組：`rg-yuzora_roy_ai`，URI：`https://kv-aicontrol-roy.vault.azure.net/`），Secret 命名採全大寫與連字號 `-`（如 `VESTENTIAL-SYNC-TOKEN`、`VESTENTIAL-BRIGHTDATA-ZONE`）。
>
> - **新增或修改排程／腳本**：一律透過 `azure/login@v2`（`${{ secrets.AZURE_CREDENTIALS }}`）登入後，使用 `az keyvault secret show --vault-name kv-aicontrol-roy --name <SECRET-NAME> --query value -o tsv` 讀取（並搭配 `echo "::add-mask::$VAR"`），例如 `.github/workflows/threads-topic-bot.yml`。
> - **既有舊排程**：下表列出的舊有 GitHub Secrets 係歷史遺留配置，後續將逐步遷移至 `kv-aicontrol-roy`；**嚴禁**再新增未定義的 GitHub Secrets 或在無日誌證據下臆測 Secret 名稱。

在 GitHub 倉庫的 **Settings → Secrets and variables → Actions** 設定下列既有金鑰：

| GitHub Secret 名稱 | 說明與來源 | 對應 Azure App Setting |
| :--- | :--- | :--- |
| `AZURE_CREDENTIALS` | Azure 服務主體 JSON（由 `az ad sp create-for-rbac` 產生） | —（供部署工作流程登入） |
| `OPENAI_API_KEY` | 主要 LLM 服務的金鑰 | `OPENAI_API_KEY` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini API Key（Google AI Studio 申請，tier1 備援） | `GOOGLE_GENERATIVE_AI_API_KEY` |
| `FALLBACK_DEEP_LLM_BACKEND_URL` | tier1 推理後端（Groq，`https://api.groq.com/openai/v1`） | `FALLBACK_DEEP_LLM_BACKEND_URL` |
| `FALLBACK_DEEP_LLM_API_KEY` | tier1 推理 API Key（**新 key**，2026-09-23 起用，與 tier2 不同池） | `FALLBACK_DEEP_LLM_API_KEY` |
| `FALLBACK_QUICK_LLM_BACKEND_URL`| tier1 快速模型後端（Groq） | `FALLBACK_QUICK_LLM_BACKEND_URL` |
| `FALLBACK_QUICK_LLM_API_KEY` | tier1 快速模型 API Key（**新 key**，同上） | `FALLBACK_QUICK_LLM_API_KEY` |
| `FALLBACK2_DEEP_LLM_BACKEND_URL` | 第二層備援（tier2）推理模型之 Base URL（保留 qwen 後端） | `FALLBACK2_DEEP_LLM_BACKEND_URL` |
| `FALLBACK2_DEEP_LLM_API_KEY` | 第二層備援推理模型之 API Key | `FALLBACK2_DEEP_LLM_API_KEY` |
| `FALLBACK2_QUICK_LLM_BACKEND_URL` | 第二層備援快速摘要模型之 Base URL | `FALLBACK2_QUICK_LLM_BACKEND_URL` |
| `FALLBACK2_QUICK_LLM_API_KEY` | 第二層備援快速摘要模型之 API Key | `FALLBACK2_QUICK_LLM_API_KEY` |
| `DATABASE_URL` | Azure SQL Server 連線字串（若留空則使用 SQLite） | `DATABASE_URL` |
| `SYNC_TOKEN` | 內部安全更新端點的 Bearer 驗證金鑰（需 ≥16 字元） | `SYNC_TOKEN` |
| `AUTH_SECRET` | 登入 Session JWT 簽章密鑰（由 `openssl rand -base64 32` 產生） | `AUTH_SECRET` |
| `GOOGLE_CLIENT_ID` | Google Cloud Console 申請之用戶端 ID | `GOOGLE_CLIENT_ID` |
| `GOOGLE_CLIENT_SECRET` | Google Cloud Console 申請之用戶端密鑰 | `GOOGLE_CLIENT_SECRET` |
| `LINE_CLIENT_ID` | LINE Developers 申請之 Channel ID | `LINE_CLIENT_ID` |
| `LINE_CLIENT_SECRET` | LINE Developers 申請之 Channel Secret | `LINE_CLIENT_SECRET` |
| `SMTP_USER` | 官方發信用帳號 | `SMTP_USER` |
| `SMTP_PASS` | 官方發信用應用程式密碼 | `SMTP_PASS` |
| `NOTIFY_TO` | 市場焦點總覽與異常告警接收信箱 | `NOTIFY_TO` |
| `IG_ACCESS_TOKEN` | Instagram 長效型 token（IGAA，60 天） | `IG_ACCESS_TOKEN` |
| `IG_USER_ID` | Instagram business 帳號 ID | `IG_USER_ID` |
| `THREADS_ACCESS_TOKEN` | Threads 長效型 token（THAA，60 天） | `THREADS_ACCESS_TOKEN` |
| `THREADS_USER_ID` | Threads user ID | `THREADS_USER_ID` |
| `THREADS_APP_ID` | Threads Meta App ID（長效 token 換發用） | `THREADS_APP_ID` |
| `THREADS_APP_SECRET` | Threads Meta App Secret（長效 token 換發用） | `THREADS_APP_SECRET` |
| `FB_ACCESS_TOKEN` | Facebook system user token（EAAL…，長期有效） | `FB_ACCESS_TOKEN` |
| `FB_PAGE_ID` | 粉專 ID（發文時自動由 system user 換出 page token） | `FB_PAGE_ID` |

> 2026-11 起社群只啟用 **Threads**（`lib/social-platforms.ts` 的 `ACTIVE_SOCIAL_PLATFORMS`）：Instagram／Facebook 已停止發布與 token 偵測，`deploy.yml` 也不再注入 `IG_*`／`FB_*` secrets（Azure 上的舊 App Settings 留著無害，程式不會讀）。IG／FB 的發布程式保留，日後要恢復只改該常數並把 secrets 加回 deploy.yml。

> 註：以下為**選填 env（deploy.yml 未硬編，不設即用 code 預設）**，有 Meta 限流疑慮時才需到 Azure App Settings 加設：
>
> | Azure App Setting | 預設值 | 說明 |
> | :--- | :--- | :--- |
> | `META_PACE_MS` | `5000` | Meta Graph API 呼叫間錯峰毫秒數（`social-publish.ts` 的 `graphFetch`，`getMetaPaceMs` 讀取） |
> | `META_RETRY_MAX_ATTEMPTS` | `3` | 暫態錯誤（5xx／Graph code -1／Fatal／`is_transient`）退避重試上限次數 |

> 註：此外尚有幾個「硬編進 deploy.yml App Settings、不需當 GitHub Secret」的值：

| Azure App Setting | 值說明 |
| :--- | :--- |
| `ADMIN_LINE_USER_IDS` | 後台管理員 LINE user id（逗號分隔） |
| `ADMIN_EMAILS` | 後台管理員 email（逗號分隔） |
| `ARENA_CRON_ENABLED` | `true`＝啟用 in-process 台灣時間競技場排程（主要時鐘） |
| `LLM_DISABLE_THINKING` / `LLM_TIMEOUT_MS` / `LLM_MAX_TOKENS` | LLM 推理參數調校（`true` / `180000` / `8192`） |
| `ANALYZE_MAX_TOKENS` | 分析輸出 token 上限（`2048`） |

> **LLM 互相備援鏈（deploy.yml 硬編，2026-09-23 起）**：主 `google`（`gemini-2.5-flash`，`GOOGLE_GENERATIVE_AI_API_KEY`，支援逗號多 key 輪替）→ tier1 `openai` 相容（`qwen/qwen3.8-27b` 走 Groq，`FALLBACK_*` 新 key）→ tier2 同模型走 Groq（`FALLBACK2_*` 舊 key）。建鏈自動檢查同池（`checkFallbackPoolDiversity`；2026-09-23 前 tier1/tier2 誤用同一 secret 導致備援零保護，見 §5 Q4）。熔斷冷卻：一般 60 秒／確定性壞 10 分鐘，冷卻結束自動重探切回（`packages/ai-engine/src/llm/fallback-client.ts` 的 `FallbackClient`）。

> 註：`AUTH_BASE_URL` 在部署工作流程中已固定為 `https://vestential.com`，無需重複設定。
>
> **生產資料庫（Azure SQL）**：Server `sql-stock-platform.database.windows.net`（canadacentral，Resource Group `rg-yuzora_roy_ai`）、Database `stockdb`。
> 目前階層為 **Basic（5 DTU）／上限 2 GB**（於 2026-09-11 由「Free tier（僅 32 MB）」升級，原因與排除步驟見 §5 Q3）。

---

## 3. 定時自動化排程

系統以 GitHub Actions **11 個 workflow**（9 個定時排程＋部署＋靜態閘門；時間皆以台灣時間表示）維持行情、健康狀態與社群發布：

1. **零股行情同步 (`sync-oddlot.yml`)**：
   - 時間：台灣時間每個工作日 **15:10**（TWSE 盤後零股公布後）。
   - 行為：自動呼叫 `POST /api/odd-lot/refresh?date=YYYYMMDD`，透過 `SYNC_TOKEN` 驗證更新最新零股行情。
2. **市場焦點新聞同步 (`sync-market-focus.yml`)**：
   - 時間：**每 6 小時**（`0 23,5,11,17 * * *`，UTC 23/05/11/17 → 台灣 07/13/19/01；Issue #91 起每日首版改早上 7 點寄）。
   - 行為：抓取鉅亨、經濟日報、Yahoo 股市最新資訊，產生 AI 重點摘要並寄送總覽電子郵件（每日首版才寄）。
3. **健康檢查與自動修復 (`health-report.yml`)**：
   - 時間：每 4 小時輕量檢查，每日台灣時間 08:00 進行完整盤查。
   - 行為：主動診斷各端點狀態，若有異常自動呼叫修復端點，修復無效才向維護人員發送告警信。
4. **台股資料同步 (`sync-data.yml`)**：
   - 時間：每日台灣時間 **02:30**；每週一再加跑一次。
   - 行為：同步股東會紀念品與 MOPS 公告等批次資料（`SYNC_TOKEN` 驗證）。
5. **週期進場掃描 (`sync-cycle-entry.yml`)**：
   - 時間：每個交易日台灣時間 **16:00**。
   - 行為：跑週期進場訊號掃描，產生 `/cycle-entry` 的當日進場標的。
6. **AI 競技場 (`arena-tick.yml`)**：
   - 時間：每個交易日 09:00（premarket）、09:35 / 10:35 / 11:35 / 13:05（四個 slot）、15:30（close）。
   - 行為：驅動 `/agent-arena` 五階段（briefing → 4 agent 決策 → discussion → 裁決 → 排行榜）。為 GH 排程備援，主要時鐘為 in-process 的 `arena-scheduler.ts`（`ARENA_CRON_ENABLED=true`）。
7. **社群 token 健康檢查 (`check-social-tokens.yml`)**：
   - 時間：每日台灣時間 **03:30**。
   - 行為：呼叫 `/api/social/token-health`，只檢查目前啟用平台（目前僅 Threads）的憑證；異常即寄發告警信（換發步驟見 §6）。
8. **部署 (`deploy.yml`)**：
   - 觸發：任何 push 至 `main` 分支。
   - 行為：GitHub Runner 建置→zipdeploy 至 Azure App Service，並同步 App Settings（含所有社群 token）。
9. **節慶社群發布 (`social-festival.yml`)**：
    - 時間：每日 UTC 00:00（＝台灣 08:00）。
    - 行為：節日當天觸發 `/api/cron/festival` 全自動發賀圖＋貼文（去重 `festival:{id}:{date}`）；非節日回 skipped。另見 `docs/features-guide.md` §8.2。
10. **持倉現價＋除息快取同步（VM `stock-portfolio-sync.timer`；`sync-portfolio-prices.yml` 僅留手動備援）**：
    - 時間：每個交易日台灣時間 **16:20**（由 VM `vm-opencode-travel` 的 systemd timer 觸發；假日由 API 內 `isTwseTradingDay` 再擋一次）。（Issue #335 起因 GitHub Actions 排程長期延遲而自 `cron` 移轉至 VM。）
    - 行為：呼叫 `POST /api/portfolio/sync`（`SYNC_TOKEN` 驗證）全掃持倉現價；**順帶更新當年除息快取**（TWSE `TWT48U` 每日 CSV → `twse_dividends` 表，缺檔才抓、同日不重抓）＋**殖利率歷史回填**（`ensureYieldHistoryBackfill`，#95 起 6 年窗 `(Y-5)-01` 起、每輪上限 6 個月、以 `agent_settings.twse_dividends.covered_months` 記錄已回填月、斷點續抓；失敗不擋主流程＋告警沿用既有機制）。資料源與當年（YTD）／5 年平均（去年為止 5 個完整年度）規則見 `docs/features-guide.md` §1.8。

**一次性資料修復端點（`SYNC_TOKEN` 維運用；Issue #95）**：`POST /api/admin/dividends/repair`

- 以新的 TWT49U 解析（息列取 `權值+息值`）＋官方 `t187ap45_L` 重抓歷史月，覆寫錯誤列並刪除「價差推導」產生的權息列；`dryRun` 預設 `true`（只回預估筆數）。
- 一次處理 `limit` 個月（1..12）。**注意 `next_month` 只是「本段之後的下一個月」，不是進度游標**：每段都從 `[from,to]` 區間的最新月往舊取 `limit` 個月（重跑必得同結果＝冪等），所以整窗 70 個月要用 **`to` 逐段往回走**（`to` 帶上一段的 `next_month`），實測 5 段 × `limit:12` 可跑完全窗（單月 TWT49U 約 1.5 秒；官方表 `t187ap45_L` 2.47 MB，本機 gzip 傳輸約 6 秒、**跨區（Azure Canada Central）可達 40～60 秒**，故 `T187AP45_FETCH_TIMEOUT_MS＝120 秒`，#95 P4 前為 20 秒會必逾時）。
- #95 P2 修正：`writeDividendsMonthPlan` 已移除 dry-run 預設值（一律顯式帶 `dryRun`），`dryRun:false` 才會真的 upsert／刪除；`covered_months` 只計「實際標記成功」的月。

```powershell
# 1) 盤點（唯讀）：分年筆數＋已回填月／未回填月
curl.exe -s --max-time 60 -X POST "https://vestential.com/api/admin/dividends/repair" `
  -H "Authorization: Bearer $env:SYNC_TOKEN" -H "Content-Type: application/json" `
  -d '{"action":"assess"}'

# 2) 預覽（唯讀）：窗內最新 6 個月的寫入／刪除計畫
curl.exe -s --max-time 120 -X POST "https://vestential.com/api/admin/dividends/repair" `
  -H "Authorization: Bearer $env:SYNC_TOKEN" -H "Content-Type: application/json" `
  -d '{"action":"repair","limit":6}'

# 3) 執行：帶 dryRun:false 才寫入（冪等，可重跑）
curl.exe -s --max-time 300 -X POST "https://vestential.com/api/admin/dividends/repair" `
  -H "Authorization: Bearer $env:SYNC_TOKEN" -H "Content-Type: application/json" `
  -d '{"action":"repair","dryRun":false,"limit":12}'

# 全窗（70 個月）逐段往回：把上一段的 next_month 填進 to，重複到 next_month 為 null
curl.exe -s --max-time 300 -X POST "https://vestential.com/api/admin/dividends/repair" `
  -H "Authorization: Bearer $env:SYNC_TOKEN" -H "Content-Type: application/json" `
  -d '{"action":"repair","dryRun":false,"limit":12,"to":"2025-10"}'

# 也可指定區間（例：2026-01～2026-09）
curl.exe -s --max-time 300 -X POST "https://vestential.com/api/admin/dividends/repair" `
  -H "Authorization: Bearer $env:SYNC_TOKEN" -H "Content-Type: application/json" `
  -d '{"action":"repair","dryRun":false,"from":"2026-01","to":"2026-09","limit":12}'
```

- 預期輸出（實測窗內資料）：`would_write`／`written` 為該段 upsert 筆數、`would_delete`／`deleted` 為刪除的推導列數（2021～2026 全窗 70 個月：`written` 合計 **6,283**、`official_overrides` **146**、`failed_months` 0；刪除僅在 DB 內已有舊推導列時才非 0，空表實測為 0，全窗上限約 446 筆）、`covered_months` 為「已覆蓋月 ∪ 本段實際標記成功月」的月數（全窗 70）、`marked_months` 為本段實際標記成功月數（舊版用 `covered.size + 已處理月數` 會謊報）。
11. **靜態閘門 (`typecheck.yml`，Issue #68 防漏網)**：
    - 觸發：push 至 `main`**僅限程式碼變更**（Issue #109 起只改 `.md` 的 push 以 `paths-ignore: '**/*.md'` 跳過，與 `deploy.yml` 同策略；`.md`＋程式碼的混合變更仍會執行）＋所有 pull_request。
    - 行為：先建依賴 workspaces（core→market-data→database→ai-engine，避免 stale dist）再跑 `npm run typecheck` 全量檢查；`NODE_OPTIONS=--max-old-space-size=6144`（web tsc 需約 6GB，見 §5 Q5）。

---

## 4. 開發鏈路（Issue 驅動）與自動部署

平台的所有「改動 → 自動驗收 → 自動上線」皆由 GitHub Issue 驅動：**Issue 是規格、驗收與狀態的唯一資料源（single source of truth），`/dev-loop` 是唯一入口，`git push origin main` 只是鏈路末段的一步**。本專案的 agent 定義在 `.opencode/agent/`（`pm`／`developer`／`qa-verifier`）、流程在 `.opencode/command/dev-loop.md`、守則在根目錄 `AGENTS.md`「## 開發鏈路（Issue 驅動）」；本章是給維運／接手者的操作視角。

### 4.1 目標與理念

一句話：**任何功能改動或 bug 修復，都先開成一份可執行、可驗收的 Issue 規格，由 `/dev-loop` 一站走完「開規格 → 實作 → 驗收 → 自動部署 → 生產驗證 → 關閉」，全程以 Issue body + comments 留痕，本地不另存規格／驗收報告**。維運者「grep 一個 issue number」就能重現整段交付軌跡。

### 4.2 Issue 為單一資料源：樣板與 Label 狀態機

每個開發 Issue 的 body 固定含五段（由 `pm` agent 依樣板產出）：

| 章節 | 用途 |
| :--- | :--- |
| `## 目標` | 一句話＋解決什麼問題 |
| `## 範圍` | In-scope / Out-of-scope 條列 |
| `## 副作用鏈` | UI → API route → lib/DB 函式 → 寫表／寄信／觸發 cron，附 `file_path:line` |
| `## ACCEPTANCE` | `- [ ]` 可驗收清單，是「完成」的唯一定義（developer 實作、qa-verifier 打勾共用同一份） |
| `## 風險 / 待確認` | 風險與需使用者決定的點；資料不足處標「待確認」 |

**Label 狀態機**（目前僅 5 個 `status/*` label；一次只應有一個 `status/*` 掛在 issue 上）：

| Label | 意義 | 誰設 | 何時設 |
| :--- | :--- | :--- | :--- |
| `status/spec` | 規格已建立，等待實作 | pm（主 agent 委派） | P0 開規格 Issue 時 |
| `status/in-dev` | 開發進行中 | developer | P1 開始實作時（同時移除 `status/spec`／`status/needs-fix`） |
| `status/needs-fix` | 驗收未過，待修改 | qa-verifier | P2 驗收出現 FAIL 時（→ 回到 P1；改完重設 `status/in-dev`） |
| `status/qa-pass` | 驗收全 PASS，准予上線 | qa-verifier（P2）／主 agent（P3 確認） | P2 全 PASS 時 |
| `status/released` | 已上線 | dev-loop 主 agent | P4 生產驗證通過、`gh issue close` 前設定 |

狀態流：`status/spec` → `status/in-dev` → `status/needs-fix` ⇄ `status/in-dev` → `status/qa-pass` → `status/released`（close）。

### 4.3 `/dev-loop` 一站鏈路（P0 → P4）

`/dev-loop`（agent: build）接受 `$ARGUMENTS`，**兩種輸入**：

- **純數字＝既有 issue number**：`gh issue view <N> --comments` 讀現況，接續未完成階段（修復迴圈、補驗收都走這條）。
- **其他文字＝功能描述**：先委派 `pm` 開一張含 `status/spec` 的規格 Issue，拿回 `#<N>` 再繼續。

四階段分工與產出：

| 階段 | 誰做 | 產出 | 如何進下一步 |
| :--- | :--- | :--- | :--- |
| **P0 規格** | pm（唯讀，`edit: deny`） | Issue body 含完整 `## ACCEPTANCE`，掛 `status/spec` | 回傳 issue#，交 P1 |
| **P1 實作** | developer（`edit: allow`） | 依 ACCEPTANCE 實作；必跑 `npm run typecheck`＋`npm run lint`＋build；comment 貼逐條勾選結果 | 三項 self-check 全過 → 報「P1 完成」，交 P2 |
| **P2 驗收** | qa-verifier（唯讀，`REALM=local`） | 依 ACCEPTANCE 逐項驗證，產 PASS/FAIL matrix 貼 issue comment | **全 PASS** → 交 P3；**有 FAIL** → 設 `status/needs-fix` 回 P1 修，修完重設 `status/in-dev` 再重 P2，直到全 PASS |
| **P3 自動上線** | dev-loop 主 agent | 設 `status/qa-pass`（移除 `status/needs-fix`）→ 只 stage 本次相關檔案 → commit（message 含 `Closes #<N>`）→ `git push origin main` → 用 `gh run list`／`gh run watch` 觀測 deploy | push 觸發 deploy.yml（見 4.4）；部署成功 → 交 P4 |
| **P4 生產驗證** | qa-verifier（`REALM=production`） | curl 生產 URL 驗證 ACCEPTANCE（含 DB／信件／cron 副作用，能驗才驗，否則標 UNVERIFIED） | 通過 → `status/released`＋`gh issue close --reason completed`；未過 → 回 P1 修，重跑 P3/P4 |

**FAIL 迴圈（重點）**：P2 只要有任一 FAIL，Issue label 就會回到 `status/needs-fix`，流程回縮到 P1 重修，**不會有任何「雖然有 FAIL 但先上線」的例外路徑**。P4 未過同理整段重跑。因此「P2/P4 全 PASS」是唯一能走到 push 的門票。

### 4.4 自動部署與上線原則

- **觸發**：`/dev-loop` P3 的 `git push origin main` 會觸發 `.github/workflows/deploy.yml`（任何 push 到 `main` 都會觸發，不限 dev-loop；但**常態出貨路徑只有 dev-loop**）。deploy.yml 在 GitHub Runner 完成 `local-build` 產出 standalone，zipdeploy 至 Azure App Service 並同步全部 App Settings（詳見 §1、§2、§3.8）。
- **「驗收後才 close」原則**：Issue 只在 **P4 生產驗證通過後**才由主 agent 標 `status/released` 並 close。換言之，一個 open 的 `status/*` Issue 若已 merge 上線，代表它卡在 P4 或等待處理中——關閉狀態＝生產已驗證，不是「PR 合併了就算完」。
- **Issue 標題不需手動列版本**：版本／上線與否由 **label（`status/released`）＋ close 時機** 表達；`git log` 內 `Closes #<N>` 建立 commit ↔ issue 的雙向可溯性。標題保持功能語意即可，不要塞日期或版本號。

### 4.5 gh CLI 操作速查（Windows PowerShell）

Windows 下多行 body 一律**先寫到 `$env:TEMP\opencode\*.md` 再餵 `--body-file`**，避免引號／多行跳脫問題：

```powershell
# 1) 開規格 Issue（P0，pm）
gh issue create --repo YozoraRoy/vestential `
  --title "<功能標題>" --body-file "$env:TEMP\opencode\spec.md" --label status/spec

# 2) 讀 Issue 規格＋留言（P0/P1 起手式）
gh issue view <N> --repo YozoraRoy/vestential --comments

# 3) 設 label：開始實作（P1，developer）
gh issue edit <N> --repo YozoraRoy/vestential `
  --add-label status/in-dev --remove-label status/spec,status/needs-fix

# 4) 貼 self-check／QA matrix comment（P1/P2/P4，先寫 temp 檔）
Set-Content -LiteralPath "$env:TEMP\opencode\qa.md" -Value "<matrix 內容>" -Encoding UTF8
gh issue comment <N> --repo YozoraRoy/vestential --body-file "$env:TEMP\opencode\qa.md"

# 5) 驗收全過後升 qa-pass（P2 收尾 / P3 起手）
gh issue edit <N> --repo YozoraRoy/vestential `
  --add-label status/qa-pass --remove-label status/needs-fix

# 6) 觀測部署 run（P3；不要輪詢網頁，用 gh）
gh run list --repo YozoraRoy/vestential --workflow deploy.yml --limit 5
gh run watch <run-id> --repo YozoraRoy/vestential

# 7) 生產驗證通過後標 released 並關閉（P4 收尾）
gh issue edit <N> --repo YozoraRoy/vestential --add-label status/released
gh issue close <N> --repo YozoraRoy/vestential --reason completed
```

> PowerShell 細節：`Set-Content ... -Encoding UTF8` 會存成 UTF-8（含 BOM）——gh 讀取無礙，可放心使用；here-string `@" ... "@` 適合組多行的 body。

### 4.6 維運／協作紀律提醒

- **developer 不 commit、不 push**：程式碼一律由 dev-loop 主 agent 在 P3 統一 commit＋push；任何人看到 developer 直接 push 即為違規（會跳過 `Closes #N` 與 label 門禁）。
- **QA 全 PASS 才能 merge 上線**：typecheck／lint／build 是靜態門檻，P2 的 ACCEPTANCE 逐項驗證才是實質門檻；任一 FAIL 就得回 P1，沒有例外。
- **「待確認」擋路要停**：P0–P4 任一環節遇到規格模糊、ACCEPTANCE 無法達成、或 production 驗證無法進行，一律在 issue comment 標「待確認」並**停下來問使用者**，不擅自改範圍、不自行假設。
- **QA 驗證的環境規則**：local smoke 需要 dev server 時依 AGENTS.md §4 用完全 detach 方式起（`Start-Process -RedirectStandardOutput/-RedirectStandardError -WindowStyle Hidden -PassThru`），Ready／port／停機由 observer（主 agent）負責；`curl`／PowerShell 呼叫一律短 timeout。
- **Start-Process 起 server 卡住時**：改走 AGENTS.md §3b WMI 備案（`Invoke-CimMethod Win32_Process Create` 起 `npm run dev`，非 tool shell 子程序、不會被連坐殺掉），勿重試同一招。

---

## 5. 常見維運問題與排除方法

### Q1：推送後網站出現 502 Bad Gateway 或 503 Service Unavailable？
- **原因**：Node 服務正在重啟中，或相依套件啟動階段異常。
- **排除步驟**：
  1. 等待 30~60 秒，容器通常在部署完成後需片刻熱機。
  2. 使用 Azure CLI 查看即時日誌：
     ```bash
     az webapp log tail --name stock-platform-roy --resource-group rg-yuzora_roy_ai
     ```
  3. 檢視是否有缺漏的環境變數（特別是 `AUTH_SECRET` 或 `OPENAI_API_KEY`）。

### Q2：本地開發 Port 3000 被佔用卡住？
- **原因**：前次除錯未正常終止 Node 程序。
- **排除步驟**（遵循 `AGENTS.md` 規則）：
  ```powershell
  Get-NetTCPConnection -LocalPort 3000,3001 -State Listen -ErrorAction SilentlyContinue |
    Select-Object LocalPort, OwningProcess
  Stop-Process -Id <pid> -Force
  npm run dev
  ```

### Q3：收到「資料庫 size quota」異常通知或 refresh 失敗？
- **症狀**：電子郵件告警出現 `The database 'stockdb' has reached its size quota. Partition or delete data...`，特定排程 refresh（如 `sync-data.yml` / `sync-market-focus.yml`）寫入失敗。
- **原因**：生產 Azure SQL `stockdb` 曾為 **Free tier（上限僅 32 MB）**，資料一多 INSERT 即撞硬上限。
- **立即排除**（保留所有資料，升級階層即可解除容量限制）：
  ```powershell
  az sql db list-usages --resource-group rg-yuzora_roy_ai --server sql-stock-platform --name stockdb
  az sql db update --resource-group rg-yuzora_roy_ai --server sql-stock-platform --name stockdb `
    --edition Basic --capacity 5 --max-size 2GB
  ```
- **監控用量**：可執行 `node scripts/diag-size.mjs`（`packages/database` 下，唯讀列出 DB 大小、各表佔用與行數；需 `DATABASE_URL` 與白名單 IP 才能連線）。
- **防火牆注意**：Azure SQL 預設拒絕所有 IP。診斷連線前需在 portal / CLI 新增來源 IP 的防火牆規則，用完即刪；**切勿**開放整個網際網路範圍（`0.0.0.0/0`）。
- **長期對策**：Basic 2 GB 對本平台目前資料量十分充裕；若未來再成長，可考慮 serverless（閒置自動暫停）或對大表（圖檔／分析紀錄）加保留期清理。

### Q4：收到「LLM 每日總覽回退」告警（Groq OTPM 429）？
- **症狀**：告警信 `Rate limit reached ... OTPM: Limit 1000, Used ~800, Requested 1000`，每日總覽以降級標題拼接呈現。
- **原因**：Groq qwen tier OTPM 硬上限 1000 且按「已用＋本次請求」擋；`market_focus.summary_max_tokens` 生產 DB 值若為 1000（code 預設 450，後台可調——先檢查後台設定值），加上 pipeline 前段呼叫已燒 ~800，1000 一進就爆。另查主備是否同 key 同池（2026-09-23 前即如此，已分池）。
- **排除**：到 GitHub 該次 `sync-market-focus` run 看錯誤明細；查 `llm_usage_logs`（`getLlmUsageReport`）還原每分鐘用量尖峰；確認 deploy 的 tier1/tier2 用不同 secret。
- **長期**：錯峰＋退避已內建（不動靜態參數）；用量儀表板（Issue-B 規劃）上線後可直接看分鐘級水位；仍頻繁爆再考慮調參或升級 Groq Dev Tier。

### Q5：本地 `npm run typecheck` 報 TS2305（`@stock/database` 缺成員）或 OOM exit 134？
- **症狀**：`apps/web` 出現 `Module "@stock/database" has no exported member deleteOddLotByDate / listOddLotDateCounts`（Issue #68，commit 5a41d65 之後）；或 `tsc --noEmit` 被 OOM killer 終止（exit 134）。
- **原因**：stale dist——源碼函式本體存在（`packages/database/src/fetchers/twse-odd-lot.ts`），但 `apps/web` 經 `@stock/database` 解析到的是 gitignored 的 tsup 產物（`packages/database/dist/`），本地 dist 過舊即斷鏈；另 `apps/web` tsc 需約 6GB 堆，預設堆不夠。
- **排除**：
  1. 重建即解：`npm run build --workspace=packages/database` 後 `grep deleteOddLotByDate packages/database/dist/index.js` 應有命中，web tsc 即零 TS2305。
  2. 常態免手動：根目錄 `npm run typecheck` 會先跑 `pretypecheck` 自動重建依賴 workspaces（core→market-data→database→ai-engine）；單跑 web 也會經 `apps/web` 的 `pretypecheck` 先建 database。
  3. OOM：`apps/web` 的 `typecheck` 已固定 `node --max-old-space-size=6144`，直接跑即可；CI（`typecheck.yml`）另設同值 `NODE_OPTIONS`。
- **長期**：`typecheck.yml`（push main＋PR）先 build 依賴再全量 typecheck，同類斷鏈合併前即攔下；生產部署走 `deploy.yml` 的 `local-build`（先建 database 再建 web），不受影響。

### Q6：排程觸發遇到 curl exit 28（60 秒完全無回應）？
- **症狀**：如 `sync-market-focus.yml` trigger 步 `Process completed with exit code 28`（HTTP 000，連 route 第一行都沒跑到）。
- **原因**：觸發時機撞上 Azure 部署重啟窗口（2026-10-15 實例：deploy 約 10:39–10:40 重啟 App，trigger 10:40:37 正中窗口）。route 本身是秒回 jobId 的設計，不可能跑 60 秒——exit 28 即代表「App 當時沒在聽」。
- **排除**：等部署完成（`gh run watch <deploy-id>` success＋約 2 分鐘傳播）後手動 `workflow_dispatch` 重跑一次即可；同類排程下一班也會自己跑，不需修程式。另 GH schedule 延遲 4~5 小時是已知現象，排程時間≠實際觸發時間，判定撞期要看兩個 run 的時間軸。

### Q7：market-focus 失敗 `[stage=crawl] timeout after 180s ... pendingDomains=[...]`？
- **症狀**：job 在 crawl 段逾時，附帶未 settle 的 domain 清單（如長期擋爬蟲的 `tw.news.yahoo.com`）。
- **原因**：該 domain 文章頁對 Azure 爬蟲 hanging（連 10s×2 重試都耗盡）。`pendingDomains` 即定罪證據（Issue #63 觀測格式）。
- **排除**：Issue #83 起 crawl 逾時已降級成功（pending 文章 `content=null` 繼續、版次照出），此類失敗應不再出現；若出現，先看是否為**非 crawl 段**（照舊失敗屬正常）或新 domain，再決定換來源／降權重（另案）。

---

## 6. 社群憑證（目前僅 Threads）維運

> 2026-11 起只留 Threads：`/api/social/token-health` 只驗 Threads，IG／FB 不再偵測、也不再寄告警。以下 IG／FB 段落保留給日後恢復參考（恢復時把 `ACTIVE_SOCIAL_PLATFORMS` 加回 `'instagram'`／`'facebook'`，並把 secrets 加回 `deploy.yml`）。

`check-social-tokens.yml` 每日台灣時間 03:30 呼叫 `/api/social/token-health` 檢查目前啟用平台的憑證（目前僅 Threads），失效即在健康檢查回信通知中夾帶告警。**Token 一旦過期，社群自動發文（`social-publish.ts`）與乾跑預覽的圖卡上傳都會失敗。**

> 節慶發文與首回覆提問沿用同一套憑證與去重表（`social_posts`），維運方式相同，功能細節見 `docs/features-guide.md` §8.2。

### 6.1 三種 token 壽命一覽

| 平台 | 型態 | 效期 | 取得管道 |
| :--- | :--- | :--- | :--- |
| Instagram | 長效 IGAA | 60 天 | Meta App（`ib_exchange_token` 換發） |
| Threads | 長效 THAA | 60 天 | Meta App（`exchange_token` 換發） |
| Facebook 粉專 | system user token（`EAAL…`） | 長期 | Meta Business Suite → System Users |

> FB 發文流程：系統內用 system user token 呼叫 `/me/accounts` 自動換出粉專專用 page token（`resolveFbPageToken`，自動配對 `FB_PAGE_ID`）。換發時須確保新 system user **有指派該粉專權限**，否則會回「FB 找不到粉專」。

### 6.2 換發 SOP

1. **收到告警** → 到 Meta Graph API Explorer / Business Suite 確認是哪筆 token 失效：
   - IG：`GET https://graph.facebook.com/{ig-user-id}?fields=id,username&access_token={IG_ACCESS_TOKEN}` 回 `error` 即失效。
   - Threads：同上以 THAA 對應的 user id 驗證。
   - FB：`GET https://graph.facebook.com/me/accounts?access_token={FB_ACCESS_TOKEN}` 回 190/`invalid token` 即失效。
2. **重新換發**（各平台長效 token 換發，需 `THREADS_APP_ID`／`THREADS_APP_SECRET`／Meta App 權限）：
   - IG：取得新的短效 access token 後，用 `grant_type=fb_exchange_token` 換出 60 天 IGAA。
   - Threads：同 IG 方式換出 60 天 THAA。
   - FB：在 Business Suite → System Users 內 generate 新的 system user token（並確認已指派粉專）。
3. **更新 GitHub Secrets**：`IG_ACCESS_TOKEN`／`THREADS_ACCESS_TOKEN`／`FB_ACCESS_TOKEN`（如 `IG_USER_ID`／`FB_PAGE_ID` 有變也一併更新）。
4. **重新部署**：push 任一變更或手動 rerun `deploy.yml`，讓 GH Secrets 同步進 Azure App Settings。
5. **驗證**：起本地 `npm run dev`，呼叫 `/api/social/token-health`（帶 `Authorization: Bearer $SYNC_TOKEN`）應回 `200`；或等隔日 03:30 workflow 自動確認。

---

## 7. 本機 `.env*` 憑證盤點與同步

本機診斷與腳本會讀取 `.env.local`、`apps/web/.env.local` 與 `apps/web/.env.azure`（均已列於 `.gitignore`）。當生產環境在 Azure App Service 輪替密鑰或換發社群 token 後，即使線上正常，本機 `.env*` 仍可能過期不同步。

### 7.1 從 Azure App Service 同步（唯讀取值）

前提：已完成 `az login` 且具備 `rg-yuzora_roy_ai` 讀取權限。**嚴禁**將取得的憑證值貼進檔案、Issue、commit 或 log。

```powershell
# 檢查特定設定是否存在與長度（例如 IG_ACCESS_TOKEN、IG_USER_ID、THREADS_ACCESS_TOKEN、DATABASE_URL）
az webapp config appsettings list --name stock-platform-roy `
  --resource-group rg-yuzora_roy_ai -o json |
  ConvertFrom-Json | Where-Object name -in @('IG_ACCESS_TOKEN','IG_USER_ID','THREADS_ACCESS_TOKEN') |
  Select-Object name, @{N='len';E={$_.value.Length}}
```

取得新值後，直接覆寫 `apps/web/.env.local`（或 `apps/web/.env.azure` 的 `DATABASE_URL`）對應的 `KEY=value` 單行，不要把明文印到終端輸出。

### 7.2 各第三方憑證唯讀驗證方式

以下所有檢查皆為唯讀，且務必加上短 timeout（例如 `10s`）：

| 憑證群組 | 唯讀驗證方式 | 通過標準 |
| :--- | :--- | :--- |
| **Instagram (`IG_ACCESS_TOKEN`, `IG_USER_ID`)** | `GET https://graph.facebook.com/v21.0/{IG_USER_ID}?fields=username&access_token={IG_ACCESS_TOKEN}` 與 `GET .../{IG_USER_ID}/media?fields=id,media_type,timestamp&limit=3` | HTTP `200` 且回傳 `username` / `data[]` |
| **Facebook 粉專 (`FB_ACCESS_TOKEN`, `FB_PAGE_ID`)** | `GET https://graph.facebook.com/v21.0/{FB_PAGE_ID}?fields=id,name` 與 `GET .../me/accounts?fields=id,name` | HTTP `200` 且含目標 `FB_PAGE_ID` |
| **Threads (`THREADS_ACCESS_TOKEN`, `THREADS_USER_ID`)** | `GET https://graph.threads.net/v1.0/me?fields=username&access_token={THREADS_ACCESS_TOKEN}` | HTTP `200` 且回傳 `username` |
| **LLM (`FALLBACK*_LLM_API_KEY`, `OPENAI_API_KEY`)** | `GET {BACKEND_URL}/models`（帶 `Authorization: Bearer {API_KEY}`） | HTTP `200` 回傳模型清單（註：`opencode.ai` 主 key 為歷史遺留，生產已改走 Gemini + Groq 備援） |
| **Cloudflare Workers AI (`CF_AI_TOKEN`, `CF_ACCOUNT_ID`)** | `GET https://api.cloudflare.com/client/v4/user/tokens/verify` 與 `GET .../accounts/{CF_ACCOUNT_ID}/ai/models/search?per_page=1`（帶 `Bearer {CF_AI_TOKEN}`） | HTTP `200`、`success: true`、`status: "active"` |
| **SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`)** | 連線 `SMTP_HOST:SMTP_PORT`（`587`），依序執行 `EHLO` → `STARTTLS` → `AUTH LOGIN` → `QUIT`（不寄信） | 回傳 `235 Authentication successful` |
| **Google / LINE OAuth (`GOOGLE_CLIENT_*`, `LINE_CLIENT_*`, `THREADS_APP_*`)** | 需瀏覽器互動取得授權碼（authorization code），無法以無狀態唯讀 API 單獨驗證 | 核對與 Azure App Settings 是否一致 |
| **Azure SQL (`apps/web/.env.azure` 之 `DATABASE_URL`)** | 執行 `node packages/database/scripts/diag-size.mjs`（需先暫時放行單一來源 IP 防火牆，用完即刪） | 正常輸出 `DATABASE SIZE`、`TOP TABLES`、`ROW COUNTS` |

---

## 8. Azure SQL 防火牆與 GitHub Actions 同步規範（2026-12-02 事故檢討）

### 8.1 事件經過與根因
- **現象**：2026-12-02 執行 ETF 配息組成回補（Issue #273）時，`0056`、`00713`、`00918` 等多檔在 GitHub Actions 顯示執行成功，但正式站查詢卻無資料；`00939`、`00940` 卻正常寫入。
- **根因（雙重問題疊加）**：
  1. **浮動 IP 未被防火牆放行**：GitHub-hosted runner（`ubuntu-latest`）使用浮動公網 IP（例如實測出現 `64.236.153.102`），部分 IP 不在 `sql-stock-platform` 既有的 `AppServiceRange1/2` 範圍內。
  2. **DB 層靜默退回記憶體資料庫**：連不上 Azure SQL 時，舊版資料庫初始化靜默退回記憶體／本地模式，導致同步腳本照常跑完、workflow 亮綠燈，但所有寫入在 runner 銷毀後全數蒸發。

### 8.2 雙層防護架構（PR #278 + PR #280）
1. **第二道防線 — 連線守門（PR #278）**：寫入型同步腳本啟動時驗證必須連上真實 Azure SQL，連線失敗直接 fail-fast 亮紅燈，絕不靜默退回記憶體資料庫。
2. **第一道防線 — 動態暫時防火牆規則（PR #280）**：在 `.github/workflows/sync-etf-dividend.yml` 與 `.github/workflows/sync-data.yml` 加入：
   - **開頭清理殘留**：列出 `gha-*` 規則，僅刪除建立時間超過 **4 小時（14,400 秒）** 者，避免多支 workflow 併發執行時誤刪隔壁正在跑的規則。
   - **動態建立**：抓取 `https://api.ipify.org` 取得當下 runner `/32` IP，建立 `gha-<epoch>-<run_id>` 規則（使用 `AZURE_CREDENTIALS` 服務主體）。
   - **結束清理**：`if: always() && env.SQL_FW_RULE != ''` 刪除本次建立的規則。
3. **固定節點白名單**：已為 VM `vm-opencode-travel` 建立獨立防火牆規則 `VmOpencodeTravel`（`20.151.218.16`）。

### 8.3 開發規範
- 凡新增任何**直連 `VESTENTIAL-DATABASE-URL` 的 GitHub Actions workflow**，一律須複製上述動態開關防火牆步驟並保留 DB 連線守門。
- 嚴禁為圖方便在 Azure SQL 開啟 `0.0.0.0/0` 全網段白名單。
