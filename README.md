# DoomScroll Jobs

**Doom-scroll your way into a job.**

DoomScroll Jobs turns the habit you already have — flicking through a vertical social feed — into a fast, low-friction job search loop. Instead of juggling dozens of tabs and boring job boards, pull hiring posts into a local swipeable **Feed**, kill low-fit noise in seconds, and jump straight into pre-drafted DM or email applications.

> **Current Source**: Meta Threads is the built-in job source today (`src/scraper/`), powered by Playwright and a persistent local browser profile. Everything runs locally on your machine with SQLite (`node:sqlite`).

> **Privacy Note**: Personal configs (`config/{accounts,profile,scoring,sources}.json`, `config/*.local.json`), SQLite databases (`data/`), browser sessions, logs, digests, and `.env` are all gitignored. Tracked templates live in `config/*.example.json`.

## Why Doom-Scroll?
Traditional job hunting adds friction at every step — sign-ins, slow tables, walls of irrelevant listings, and blank-page outreach messages. DoomScroll Jobs flips the loop:
1. **Pull fresh hiring posts** from your configured Threads searches, tags, and curated hiring accounts.
2. **Scroll & triage like a feed** — one card at a time, stripped of social chrome, with poster carousels, dual fit scores, and instant keyboard or touch swipe shortcuts.
3. **Batch-kill the noise** — clear low-score posts in one shot with **Batch Dismiss** (with undo).
4. **Apply without friction** — hit `Enter` to slide open the **Easy Apply** panel with pre-filled DM/email drafts, Gmail compose links, and assisted browser pre-fill (never auto-sends).

## Key Features
- **Feed Mode (Default Doom-Scroll View)** (`dashboard/src/components/LeadFeed.tsx`):
  - One-post-at-a-time vertical card deck with a slim queue progress bar, vertical action rail, poster carousel + uncropped zoomable **Lightbox**, and touch-swipe support (vertical swipe cycles posts, horizontal swipe cycles posters).
  - Strips noisy Threads card chrome into clean **thread length** and **engagement badges**.
  - Tracks **opened** posts persistently so you can spot what you have already checked.
  - **Keyboard shortcuts:** `J` / `↓` next post, `K` / `↑` previous post, `←` / `→` cycle posters, `P` pin, `D` dismiss, `O` open original thread, `Enter` open Easy Apply panel, `Z` undo last action.
  - **Easy Apply Panel:** in Feed mode, the drawer focuses on quick outreach — instant **ID / EN** DM & email drafts, optional LLM rewrite, and one-click Gmail compose.
  - **Table View** is still one toggle away for dense scanning and sorting.
- **Batch Dismiss with Undo** (`dashboard/src/components/AutoDismissModal.tsx`):
  - Preview and dismiss `new` posts below your chosen **Pin Match** or **CV Fit** score threshold in one click, with one-click restore/undo.
- **Two Isolated Workflows** (`dataset = 'search' | 'accounts'`):
  - **Search / Tags:** scrapes keyword queries and tag feeds, skips `Replying to @...` fragments and cold-pitch replies.
  - **Curated Accounts:** separate tab with isolated KPIs, run history, deduplication, and `digests/digest-accounts-latest.*`. Includes **Find Hiring Accounts** (uses Threads' `Profiles` tab `&filter=profiles`, scoped to the center column to skip your own sidebar profile and right-sidebar `Follow suggestions`, checking follower floor, hiring keywords, and job-post ratio) and **Fetch Job Posts** (always expands full `1/N → 2/N` self-reply chains and captures attached poster image URLs).
  - **Pinned & Applied Tracker:** 3rd top-bar tab (`GET /api/tracker`) combining both datasets into two side-by-side columns (**Pinned** | **Applied**), always keeping tracked posts even if later marked `excluded` by Rescore, with live count badge, search (including notes), dataset filter, sort, draft/notes indicators, opened badges, and inline quick actions.
- **Incremental Scraping** (`src/scraper/scroll-guard.ts`):
  - **Since newest saved post** uses each source/account's `MAX(posted_at)` in SQLite minus a `12h` safety overlap (falls back to `lookbackDays`, default `30`, or uncheck for a full sweep).
  - Stops cleanly on consecutive old posts, consecutive already-in-DB posts, dry-spell after last accepted post (Search / Tags), accepted cap, and empty-feed safety checks.
- **Dual Scoring & Per-Role Fit** (`src/extractor.ts`, `src/scorer.ts`):
  - **Pin Match (0–100):** hiring intent, engineering role scope, Indonesia/Remote eligibility, `1/N` structure, apply channel, preferred tags.
  - **CV Fit (0–100):** bonuses for Remote / home region, core/secondary stack hits, experience gap, GPA floor, and English-friendly remote.
  - **Multi-role breakdown:** posts with `2+` roles show an `N roles` label and an isolated **Per-Role CV Fit Estimate** card inside the drawer so skills from unrelated roles don't bleed together.
  - **Offline role extraction:** NFKC Unicode bold normalization + dictionary match + structural fallback extractor (headers, bullet/numbered lists, arrows, Indonesian/English hiring phrases).
  - **Rescore:** re-evaluates all saved posts against `config/*.json` and marks clearly unrelated `non-dev-only` posts as `excluded = 1` (**never deletes** rows from SQLite — toggle **Show excluded leads** to inspect).
- **Batched LLM Enrichment** (`src/llm.ts`, `POST /api/classify`):
  - **Classify LLM** runs batched text-only calls (`12` posts/call via local free `opencode` CLI) with a live SSE progress bar (`/api/classify/stream`) to **fill missing `roles`, `company`, and `summary`** without hiding or removing any rows (safe for poster-only posts).
- **Safe Re-Scrape Merge & Cross-Author Deduplication** (`src/db.ts`, `src/dedupe.ts`):
  - Tracks `first_seen_run_id`, `last_seen_run_id`, and `updated_in_run_id` (`NEW` / `UPDATED` badges + run summary banner + **View New Only**).
  - Never overwrites `status`, `notes`, or saved DM/email drafts on re-scrape.
  - Suppresses same-author and cross-author reposts across future scrapes and `rescore`.
- **Easy Apply DM & Email Drafts** (`src/dm.ts`, `src/scraper/dm-browser.ts`):
  - Instant **ID / EN** templates + **LLM** button (plus persisted **Auto-LLM** toggle) validated to preserve required URLs/email and block phone-number leaks.
  - Assisted **Open & Pre-fill** opens Threads/Instagram in Chromium and **never clicks Send** automatically.
  - Dedicated **Email Application Draft** card with placeholder substitution (`[Position]`, `[Full Name]`) and one-click **Gmail** compose (`target="_blank"`).
- **Settings & Visual Config Editor** (`dashboard/src/components/SettingsView.tsx`):
  - Edit your profile, scoring weights, sources, and DM details directly from the UI with plain-language labels and hints.
- **Tech Stack**: Node.js (`node:sqlite`), Playwright, React 19, Vite, Tailwind CSS v4 (`slate-900` dark theme), and Lucide icons.

## Prerequisites
- **Node.js 24+** (uses built-in `node:sqlite`, no native C++ build tools needed)
- **Playwright Chromium** (installed in Setup below)
- *(Optional)* **OpenCode CLI** for free LLM-assisted DM/email drafts and `Classify LLM` enrichment

## Setup & First Run

```powershell
# 1. Install dependencies & Chromium
npm install
npm --prefix dashboard install
npx playwright install chromium

# 2. Create local (gitignored) config files from templates
Copy-Item config\dm-profile.example.json config\dm-profile.local.json
Copy-Item config\profile.example.json config\profile.json
Copy-Item config\scoring.example.json config\scoring.json
Copy-Item config\sources.example.json config\sources.json
Copy-Item config\accounts.example.json config\accounts.json
Copy-Item .env.example .env

# 3. Build & verify tests pass
npm run build
npm test

# 4. Log in once manually using the dedicated scraper profile
npm run login

# 5. Start the API + dashboard at http://127.0.0.1:4173
npm run serve
```

When `npm run login` opens Chromium, log in to Threads manually (including 2FA or Instagram/Facebook SSO). Return to the terminal and press **Enter** once your feed loads.

## Configuring Your Profile
Edit your local gitignored files inside `config/` (or use the built-in **Settings** view):
- **`profile.json`** — home city, preferred/domestic cities, experience years, education/GPA, languages, and core/secondary/gap skills.
- **`dm-profile.local.json`** — name, email, LinkedIn, GitHub, CV link, `headline`, `educationLine`, `experienceSummary`, `primaryStack`, `cvFactSheet` (keeps LLM drafts factual), and optional `angleHighlights`.
- **`sources.json`** — search queries, tags, scroll/stop limits, and pacing delays.
- **`accounts.json`** — curated hiring account handles (`enabled: true/false`) and discovery rules (`minFollowers`, `minJobPostRatio`, `queries`, `hiringBioKeywords`).
- **`scoring.json`** — role regex patterns, `Pin Match` / `CV Fit` weights, and hard exclusion rules.

## Daily Doom-Scroll Workflow
1. **Pull fresh jobs:**
   - On **Search / Tags**, click **Run Scrape**, pick sources and **Lookback Days** (keep **Since newest saved post** checked for incremental runs, or uncheck for a full sweep), then click **Start Scrape**.
   - On **Curated Accounts**, click **Fetch Job Posts** to add handles manually (`@handle` + **Add**), toggle/remove saved accounts, or click **Find Hiring Accounts** to discover candidates (`Open`, `Approve`, `Reject`).
2. **Clear the junk fast:** click **Batch Dismiss** to preview and drop `new` posts below your Pin/CV thresholds (undoable).
3. **Doom-scroll & triage:** stay in **Feed** mode — step through posts with `J`/`K` (or swipe), inspect multi-poster carousels and zoom in the lightbox, press `P` to pin or `D` to dismiss, `Z` to undo, and `O` to open the original thread.
4. **Easy Apply:** press `Enter` on any post worth applying to, generate/review your DM or Email draft, and click **Gmail** or **Open & Pre-fill** (never auto-sends).
5. **Enrich & rescore (optional):** run **Classify LLM** to fill blank roles/company/summary (never deletes/hides rows), then run **Rescore** to update scores and filter out clearly unrelated `non-dev-only` posts.

## CLI Commands
- `npm run login` — open headed Chromium to save your Threads session into `data/browser-profile/`.
- `npm run probe` — inspect live feed DOM markup (`logs/probe-*.json`).
- `npm run probe-dm -- @handle` — inspect live Threads/IG DM controls (never sends).
- `npm run scrape` — CLI scrape with progress logs (`-- --headless` / `-- --debug-dump`).
- `npm run scrape:push` — push scraped posts (or existing local SQLite via `-- --from-db --dataset search|accounts`) to `CLOUD_INGEST_URL` using `CLOUD_INGEST_TOKEN`.
- `npm run rescore` — re-evaluate all DB posts after editing `config/*.json`.
- `npm run dedupe` — retroactively mark same- & cross-author duplicate posts as excluded (`duplicate`).
- `npm run list` — terminal table (`-- --status pinned --limit 20`).
- `node dist/src/cli.js set-status <id> <new|pinned|applied|dismissed>` — quick CLI triage.
- `npm run digest` — regenerate `digests/digest-latest.{md,json,csv}`.
- `npm run feedback` — export manual weight suggestions to `digests/feedback-suggestions.json`.
- `npm run serve` — run REST/SSE API + built dashboard on `http://127.0.0.1:4173`.
- `node dist/src/cli.js seed-fixture` — seed the synthetic evaluation fixture into SQLite for preview.

## Safety & Concurrency
- **Run Scrape**, **Fetch Job Posts**, **Find Hiring Accounts**, **Fix Login**, and **Open & Pre-fill DM** share one browser profile (`data/browser-profile/`), guarded by a lock so only one runs at a time.
- On expired login or verification/CAPTCHA gates, runs pause cleanly (`paused_auth` / `paused_challenge`) — click **Fix Login** to complete it manually in Chromium.

## Quick Troubleshooting
- **Changes don't show up after updating code/config:** restart `npm run serve` and hard-refresh the browser (`Ctrl+Shift+R`).
- **Missing older posts on an account/source:** uncheck **Since newest saved post** before starting the scrape.
- **Posts still show `Unclassified`:** either the text has no role title (inspect attached posters in the lightbox) or run **Classify LLM** to fill unstructured prose posts.
- **Accidental exclusion:** nothing is deleted from `data/leads.sqlite` — toggle **Show excluded leads** in the sidebar to inspect.

## Optional Routine Scheduling (Windows Task Scheduler)
```powershell
.\scripts\register-task.ps1 -IntervalHours 12 -At "08:00"
# Add -Headless for background runs, or -Unregister to remove
```

## Multi-User Cloud Mode (Cloudflare Free Tier)
The `worker/` package hosts DoomScroll Jobs as a multi-user web app on **Cloudflare Workers + Static Assets + D1 + R2 + Workers AI** (free tier friendly) while keeping the local Playwright scraper decoupled on your PC (or Oracle Cloud Always Free later):
- Auth: Better Auth on D1 (Email/Password + Google OAuth) + optional Cloudflare Turnstile verification.
- Onboarding: client-side PDF/DOCX extraction (`pdfjs-dist` / `mammoth`, lazy-loaded), private R2 CV storage (owner-only download & delete), Workers AI profile pre-fill with manual fallback, and 6 guided preference questions across 12 computer-based role families.
- Shared pool: local runner pushes batches via `npm run scrape:push` (`CLOUD_INGEST_URL` / `CLOUD_INGEST_TOKEN` in `.env`); scoring, exclusions, notes, and drafts are 100% per-user.
- Local secrets template: `worker/.dev.vars.example` (copy to gitignored `worker/.dev.vars` for local dev; use Workers secrets in production).

```powershell
# 1. Build root + dashboard (copies dashboard/dist into Worker static assets)
npm run build

# 2. Install & build the Cloudflare Worker via cf CLI
npm --prefix worker install
npm --prefix worker run typecheck
npm --prefix worker run build

# 3. Apply D1 schema locally (or remote with cf d1 migrations)
# Schema file: worker/migrations/0001_init.sql
```

## Privacy & Git Hygiene
Gitignored automatically via `.gitignore`: `config/*.local.json`, `config/{accounts,profile,scoring,sources}.json`, `GEMINI.md`, `.env`, `.dev.vars`, `.cf/`, `.wrangler/`, `.cloudflare/`, `data/`, `logs/`, `digests/`, `*.sqlite*`, `node_modules/`, `dist/`, `dashboard/dist/`. Tracked templates live at `config/*.example.json` and `worker/.dev.vars.example`.
