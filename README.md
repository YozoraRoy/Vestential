**English** ｜ [繁體中文](./README_zh.md)

# Vestential — A 10-Minute-a-Week Investing Dashboard for Working Adults

> **Positioning**: a Taiwan-stock dashboard for office workers and small investors, built around **regular (dollar-cost) investing** — no daily screen-watching; ten minutes a week on market level, holdings and reminders keeps the discipline.
>
> **About the name**: **Vestential = Vest + Essential** — "invest" plus "indispensable".

* **Live site**: [https://vestential.com](https://vestential.com)
* **Support email**: `service@vestential.com`
* **Changelog**: [`/changelog`](https://vestential.com/changelog) on the site (entries dated by actual availability)

---

## 🌟 Feature Overview

| Module | Route | Highlights | Sign-in |
| :--- | :--- | :--- | :---: |
| 🏠 Home dashboard | `/` | Market level, curated market-focus highlights, small-investor calendar, core tools | No |
| 🌡️ Market level | `/market-level` | Historical percentiles and a five-band signal for the TAIEX and market-wide valuation (P/E, P/B, yield) | No |
| 📰 AI Market Focus | `/market-focus` | Multi-source news (cnyes, Economic Daily News, Yahoo Finance) with plain-language AI summaries | No |
| 🤖 AI stock analysis | `/analyze` | 12 specialised agents for Taiwan stocks (technical, sentiment, macro, fundamentals, bull/bear debate, three-way risk debate, portfolio-manager ruling); invalid symbols rejected fast | Yes |
| 📈 Symbol page | `/stock/[symbol]` | Per-symbol data, dividend composition and health check, TDCC chip data, fill-dividend recovery | No |
| 💰 Portfolio P&L | `/portfolio`, `/portfolio/us` | TW/US holdings, **broker-screenshot AI bulk import**, after-tax net P&L, yield, portfolio risk and stress tests, guest mode | Partial |
| 📧 Email alerts | settings card on `/portfolio` | Opt-in only: ex-dividend / shareholder-gift last-buy-day windows (1–3 days ahead), MA60 deviation crossings, market-level band changes; daily digest with idempotent de-duplication | Yes |
| ✉️ Weekly investing dashboard | `/market-focus#subscribe` | Monday-morning email: market level and regular-investing conclusion, personalised holdings recap, market-focus picks, a rotating tool tip | No |
| 🔁 Regular-investing tools | `/dca`, `/dca-lab`, `/dca-check`, `/drip`, `/cashflow-plan` | DCA simulation and checks, dividend reinvestment, cash-flow planning | No / partial |
| 📉 Strategy backtesting | `/backtest`, `/cycle-entry` | MA60-deviation backtests, cycle-entry scan, one-click idea backtests with AI interpretation (numbers injected by the engine) | No |
| 🎁 Odd-lot & gift intelligence | `/odd-lot`, `/shareholder-gift`, `/gift-map`, `/ex-dividend` | TWSE post-close odd-lot data, shareholder-meeting gift categories and history, **gift map** (last-buy-day countdown and claim guide), ex-dividend calendar | No |
| 🛰️ TDCC chip radar | `/chip-radar`, symbol-page chip card | Weekly TDCC shareholding distribution: large holders / mid holders / retail tiers and a chip-quadrant diagnosis | No |
| 🔄 ETF rebalance alerts | `/etf-rebalance` | Index-provider rebalance events transcribed from official announcements, cross-ETF merged statistics and impact alerts | No |
| 🩺 Dividend health check | symbol-page dividend card, `/dividend-refill` | Equalisation-reserve look-through, actual cash received, NHI supplementary-premium safe lot count; fill-dividend recovery (non-distributing ETFs explicitly marked not applicable) | No |
| 📒 Trading journal | `/journal` | Trade records, monthly stats and AI discipline review | Yes |
| ⚔️ AI Agent Arena | `/agent-arena` | Simulated contest between 4 fixed-persona AI agents. **Currently frozen**: not expanded, not a traffic engine; schedule reduced to Mondays only | No |
| 🔐 Admin / sign-in | `/admin`, `/login` | Admin console; Google and LINE sign-in with AI quota management | Yes |

👉 Algorithms and definitions: [Feature & Module Guide](./docs/features-guide.md).

---

## 🏗️ Architecture

```mermaid
flowchart TB
    User["🌐 Users<br/>(zh-TW / en / ja)"]

    subgraph Azure["Azure App Service (vestential.com)"]
        Web["Next.js 16 Web App<br/>App Router + API Routes"]
        Engine["12-Agent AI engine<br/>three-tier LLM fallback"]
        DB[("Azure SQL Server<br/>(SQLite for local dev)")]
    end

    subgraph Sched["Schedulers"]
        GHA["GitHub Actions<br/>data sync / health / deploy"]
        VM["VM systemd timers<br/>portfolio sync / email alerts / weekly digest"]
        LogicApp["Azure Logic App<br/>market-focus schedule"]
    end

    subgraph Sources["External data & services"]
        TWSE["TWSE OpenAPI<br/>odd-lot / ex-dividend / valuation"]
        TDCC["TDCC OpenData<br/>weekly shareholding distribution"]
        MOPS["MOPS<br/>dividend composition / filings"]
        Yahoo["Yahoo Finance<br/>price history"]
        News["News sources<br/>cnyes / Economic Daily / Yahoo"]
        LLM["LLM providers<br/>Gemini, then Groq x2 fallback"]
        SMTP["SMTP mail<br/>alerts / digest / ops notices"]
        OAuth["Google / LINE OAuth"]
    end

    User --> Web
    Web --> Engine --> LLM
    Web --> DB
    Web --> OAuth
    Web --> SMTP
    GHA -->|"Bearer-authenticated sync endpoints"| Web
    VM -->|"Bearer-authenticated cron endpoints"| Web
    LogicApp --> Web
    Web --> TWSE
    Web --> TDCC
    Web --> MOPS
    Web --> Yahoo
    Web --> News
```

- **Stack**: Next.js 16 (React 19, App Router) + Tailwind CSS 4 + TypeScript, npm-workspaces monorepo.
- **AI engine**: 12 collaborating agents with three-tier hot fallback (Gemini primary, then two Groq tiers on separate key pools) plus staggering/backoff.
- **Database**: Azure SQL Server in production, SQLite locally; incremental migrations in `packages/database/migrations` (currently up to `047`), applied without wiping existing data.
- **Deployment**: pushes to `main` trigger GitHub Actions, which builds on the runner, zip-deploys to Azure App Service and verifies `/api/health`.
- **i18n**: Traditional Chinese, English and Japanese.

👉 Details: [Architecture & Tech Guide](./docs/architecture-and-tech.md) and [Azure Deployment & Ops Guide](./docs/deployment-and-ops.md).

### Data flow and schedules (Asia/Taipei)

| Job | Runner | Schedule | Purpose |
| :--- | :--- | :--- | :--- |
| `sync-oddlot` | GitHub Actions | Weekdays 15:10, 19:10 | TWSE post-close odd-lot sync |
| `sync-market-level` | GitHub Actions | Weekdays 13:30, 15:30 | Market level and valuation sync |
| `sync-cycle-entry` | GitHub Actions | Weekdays 16:00 | Cycle-entry scan |
| `sync-etf-rebalance-stats` | GitHub Actions | Weekdays 16:00 | ETF rebalance statistics snapshot |
| `sync-etf-dividend` | GitHub Actions | Weekdays 17:40 | ETF dividend composition (MOPS) |
| `ex-dividend-daily` | GitHub Actions | Weekdays 08:30 | Ex-dividend prewarm and alerts |
| `sync-tdcc` | GitHub Actions | Mon & Wed 10:00 | TDCC weekly distribution snapshot |
| `sync-data` | GitHub Actions | Daily 02:30 (extra Mon run) | Gift and MOPS batch data |
| `health-report` | GitHub Actions | Every 4 hours + daily 08:00 | Health checks and auto-repair |
| Market-focus sync | Azure Logic App | Periodic | News aggregation and AI digest |
| Portfolio price sync | VM timer | Weekdays 16:20 | Holdings prices and ex-dividend cache |
| Email alerts | VM timer | Weekdays 16:30 | Ex-dividend / gift / deviation / level alerts |
| Weekly dashboard | VM timer | Mondays 08:30 | Weekly digest email |
| `arena-tick` | GitHub Actions | Mondays, five stages | Arena (frozen; Mondays only) |
| `deploy` | GitHub Actions | Push to `main` | Build, deploy, health verification |

---

## 🚀 Local Development

```bash
npm ci
cp .env.example .env.local   # fill in your own keys; never commit them
npm run seed                 # initial odd-lot and gift seed data
npm run local-build          # build internal packages
npm run dev                  # http://localhost:3000
```

Common commands: `npm run typecheck`, `npm test`, `npm run lint`, `npm run db:migrate`.

### Environment variables (names only — never commit values)

| Group | Names |
| :--- | :--- |
| LLM | `LLM_PROVIDER`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `LLM_BACKEND_URL`, `DEEP_THINK_MODEL`, `QUICK_THINK_MODEL`, `FALLBACK_LLM_PROVIDER`, `FALLBACK_DEEP_LLM_API_KEY`, `FALLBACK_QUICK_LLM_API_KEY`, `FALLBACK2_LLM_PROVIDER`, `FALLBACK2_DEEP_LLM_API_KEY`, `FALLBACK2_QUICK_LLM_API_KEY`, `LLM_TEMPERATURE` |
| Auth | `AUTH_SECRET`, `AUTH_BASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `LINE_CLIENT_ID`, `LINE_CLIENT_SECRET`, `ADMIN_EMAILS`, `ADMIN_LINE_USER_IDS` |
| Database / sync | `DATABASE_URL`, `DATABASE_PATH`, `SYNC_TOKEN` |
| Mail | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `NOTIFY_FROM`, `NOTIFY_TO` |
| Social / misc | `THREADS_ACCESS_TOKEN`, `THREADS_USER_ID`, `THREADS_APP_ID`, `THREADS_APP_SECRET`, `ARENA_CRON_ENABLED` |

Production secrets are injected from Azure Key Vault and GitHub Secrets / App Settings; see the deployment guide.

---

## 📁 Repository Layout

```text
apps/web/             Next.js 16 web app (pages, API routes, lib)
packages/ai-engine/   12-agent analysis engine and LLM fallback
packages/backtest/    MA60-deviation backtest engine
packages/cycle-entry/ Cycle-entry engine
packages/database/    Dual-database layer, migrations, sync scripts
packages/market-data/ Market data and price-history fetching
packages/core/        Shared types and constants
docs/                 Feature, architecture, deployment and auth guides (English + *_zh.md)
infra/                Azure Logic App and related infrastructure definitions
.github/workflows/    Deployment and scheduled workflows
```

## 📚 Documentation Index

- [Feature & Module Guide](./docs/features-guide.md)
- [Architecture & Tech Guide](./docs/architecture-and-tech.md)
- [Azure Deployment & Ops Guide](./docs/deployment-and-ops.md)
- [Auth & Quota Guide](./docs/auth-and-quota.md)
- [Custom Domain Email Setup](./docs/custom-domain-email-setup.md)
- [Design Assets](./docs/design/)

> Docs use English as the main version, with Traditional Chinese alongside as `*_zh.md`.

---

## 📄 License

Released under the **Sustainable Use License 1.0 (SUL)** (fair-code / source-available, the same model as n8n): free for personal, research and non-commercial use; deploying it as a paid commercial service or reselling it requires permission. For commercial licensing, open a GitHub Issue or email `service@vestential.com`. See [`LICENSE`](./LICENSE) for the full terms.
