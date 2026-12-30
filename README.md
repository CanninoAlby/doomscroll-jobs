# DoomScroll Jobs

**Doom-scroll your way into a job.**

DoomScroll Jobs is a multi-user web app hosted on **Cloudflare Workers + Static Assets + D1 + Workers AI** paired with a standalone **Playwright** collector CLI (`apps/scraper`). Job seekers sign in, upload a CV, complete a short preference quiz across 12 computer-based role families, and triage hiring posts in a swipeable **Feed** with per-user scoring and human-in-the-loop Easy Apply drafts.

> **Privacy Note**: Personal configs (`config/{accounts,profile,scoring,sources}.json`, `config/*.local.json`), SQLite databases (`data/`), browser sessions, logs, digests, `.env`, and `apps/worker/.dev.vars*` are all gitignored. Tracked templates live in `config/*.example.json`, `.env.example`, and `apps/worker/.dev.vars.example`.

## Monorepo Layout

```text
doomscroll-jobs/
├── packages/
│   └── shared/       # @doomscroll/shared — pure domain types, role families, extractor, scorer, dedupe, DM templates, validators
├── apps/
│   ├── web/          # @doomscroll/web — React 19 + Vite + Tailwind v4 user-facing frontend
│   ├── worker/       # @doomscroll/worker — Cloudflare Worker, Better Auth, D1, optional R2, Workers AI, static assets
│   └── scraper/      # @doomscroll/scraper — standalone Playwright collector & admin CLI
├── scripts/
│   └── register-task.ps1
├── fixtures/
│   └── pinned-eval.json
├── openspec/
├── config/           # stays at repo root (gitignored *.json + tracked *.example.json)
├── data/             # stays at repo root (browser-profile/, scraper.sqlite, backup leads.sqlite)
└── logs/             # stays at repo root
```

## Key Features
- **Multi-user Auth & Onboarding** (`apps/worker`, `apps/web`): Better Auth on D1 (Email/Password + Google OAuth, Turnstile bot verification, optional owner-only provisioning), client-side PDF/DOCX CV extraction (`pdfjs-dist` / `mammoth`, lazy-loaded), optional private R2 CV storage, AI-assisted profile pre-fill with manual fallback, and self-serve account deletion.
- **Feed & Table Views**: Vertical swipeable card deck (with poster carousel, lightbox zoom, and keyboard shortcuts `↑/↓`, `←/→`, `P`, `D`, `O`, `Enter`, `Z`) plus a dense sortable table view and **Batch Dismiss** with undo.
- **Dataset Isolation & Tracker**: `search` and `accounts` stay isolated across ingestion, deduplication, run history, and KPIs. Only **Pinned & Applied** merges both datasets and always retains tracked posts even if later marked `excluded`.
- **Per-User Scoring & Multi-Role Fit**: Shared posts are stored neutrally in D1 `job_posts` and scored lazily/incrementally per user via `POST /api/rescore-batch` within Cloudflare Free Tier CPU limits. Multi-role posts isolate per-role CV fit so skills do not bleed across roles.
- **Web-Native Easy Apply (Never Auto-Sends)**: Instant **ID / EN** DM & email drafts, Workers AI / BYOK rewrite with daily quotas and deterministic fallback, 1-click copy, Threads profile link, and Gmail compose (`target="_blank"`).
- **Standalone Collector with Retry-Safe Buffer** (`apps/scraper`): Collects neutral hiring posts into `data/scraper.sqlite` (`collected_posts`, `scrape_runs`, `cutoff_seeds`), derives `MAX(posted_at)` incremental cutoffs per dataset with a 12-hour overlap, pauses cleanly on login/CAPTCHA gates, and pushes pending batches to `POST /api/ingest`. On first run, seeds cutoffs read-only from legacy `data/leads.sqlite` without modifying it.

## Prerequisites
- **Node.js 24+** (uses built-in `node:sqlite`)
- **Playwright Chromium** (for running `apps/scraper`)
- **Cloudflare account & `cf` CLI** (for deploying `@doomscroll/worker`)

## Setup & Commands

```powershell
# 1. Install all workspace dependencies (single root lockfile)
npm install

# 2. Install Chromium (only needed on the machine running apps/scraper)
npx playwright install chromium

# 3. Copy local config templates (gitignored)
Copy-Item config\sources.example.json config\sources.json
Copy-Item config\accounts.example.json config\accounts.json
Copy-Item .env.example .env
Copy-Item apps\worker\.dev.vars.example apps\worker\.dev.vars

# 4. Build all workspaces & run tests
npm run build
npm test
```

### Root Scripts
| Command | Purpose |
| --- | --- |
| `npm run build` | Builds `@doomscroll/shared`, `@doomscroll/scraper`, `@doomscroll/web`, and `@doomscroll/worker` |
| `npm run build:shared` / `build:web` / `build:scraper` / `build:worker` | Build an individual workspace |
| `npm test` | Builds `@doomscroll/shared` + tests and runs `node --test` |
| `npm run typecheck:worker` | Typechecks `@doomscroll/worker` |
| `npm run dev:worker` | Runs the Cloudflare Worker locally via `cf dev` |
| `npm run deploy:worker` | Builds shared + web and deploys `@doomscroll/worker` via `cf deploy` |
| `npm run login` | Opens headed Chromium to log into Threads manually into `data/browser-profile/` |
| `npm run probe` | Verifies live DOM selectors on the first enabled source (`logs/probe-*.json`) |
| `npm run scrape -- --dataset both` | Collects neutral hiring posts into `data/scraper.sqlite` |
| `npm run scrape:push -- --dataset both` | Collects and pushes pending batches to `CLOUD_INGEST_URL` (add `--from-db` to push only pending buffered rows, `--all` to re-push all buffered rows) |
| `npm run cloud:create-user -- --email ... --name "..." --password "..."` | Provisions a cloud user account via `CLOUD_ADMIN_URL` + `CLOUD_ADMIN_TOKEN` |

### Optional Routine Scheduling (Windows Task Scheduler)
```powershell
.\scripts\register-task.ps1 -IntervalHours 24 -At "08:00" -Dataset both -Push -Headless
# Remove task:
.\scripts\register-task.ps1 -Unregister
```
The scheduled task invokes `apps\scraper\dist\cli.js` with working directory set to the repo root so `data/`, `config/`, `logs/`, and `.env` resolve cleanly.

## Cloudflare Deployment Notes
- Worker static assets bundle `apps/web/dist` automatically via `apps/worker/vite.config.ts`.
- D1 migration lives at `apps/worker/migrations/0001_init.sql`.
- Set production secrets (`BETTER_AUTH_SECRET`, `INGEST_API_TOKEN`, `BYOK_ENCRYPTION_KEY`, optional `ADMIN_API_TOKEN`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `TURNSTILE_SECRET_KEY`) as Cloudflare Workers secrets — never commit them.
- R2 CV storage binding (`CVS`) is commented out by default in `apps/worker/cloudflare.config.ts` for zero-card deploys; enable R2 and uncomment it when ready.

## Privacy & Git Hygiene
Gitignored automatically via `.gitignore`: `data/`, `logs/`, `digests/`, `.env`, `GEMINI.md`, `config/*.local.json`, `config/{accounts,profile,scoring,sources}.json`, `*.sqlite*`, `.dev.vars*` (except `.dev.vars.example`), `node_modules/`, `dist/`, and workspace build/Cloudflare state directories.
