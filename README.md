# Thread Scrapper

Configurable Threads job-scraping, dual-scoring, and outreach review console built with Node.js (`node:sqlite`), Playwright, React, Vite, and Tailwind CSS.

> **Privacy Note**: Personal configs (`config/{accounts,profile,scoring,sources}.json`, `config/*.local.json`), SQLite databases (`data/`), browser sessions, logs, digests, and `.env` are all gitignored. Tracked templates live in `config/*.example.json`.

## Features
- **Two Isolated Workflows** (`dataset = 'search' | 'accounts'`):
  - **Search / Tags:** scrapes keyword queries and tag feeds, skips `Replying to @...` fragments and cold-pitch replies.
  - **Curated Accounts:** separate tab with isolated KPIs, run history, deduplication, and `digests/digest-accounts-latest.*`. Includes **Find Hiring Accounts** (uses Threads' `Profiles` tab `&filter=profiles`, scoped to the center column to skip your own sidebar profile and right-sidebar `Follow suggestions`, checking follower floor, hiring keywords, and job-post ratio) and **Fetch Job Posts** (always expands full `1/N → 2/N` self-reply chains and captures attached poster image URLs).
  - **Pinned & Applied Tracker:** 3rd top-bar tab (`GET /api/tracker`) combining both datasets into two side-by-side columns (**Pinned** | **Applied**), always keeping tracked leads even if later marked `excluded` by Rescore, with live count badge, search (including notes), dataset filter, sort, draft/notes indicators, and inline quick actions.
- **Incremental Scraping** (`src/scraper/scroll-guard.ts`):
  - **Since newest saved post** uses each source/account's `MAX(posted_at)` in SQLite minus a `12h` safety overlap (falls back to `lookbackDays`, default `30`, or uncheck for a full sweep).
  - Stops cleanly on consecutive old posts, consecutive already-in-DB posts, dry-spell after last accepted post (Search / Tags), accepted cap, and empty-feed safety checks.
- **Dual Scoring & Per-Role Fit** (`src/extractor.ts`, `src/scorer.ts`):
  - **Pin Match (0–100):** hiring intent, engineering role scope, Indonesia/Remote eligibility, `1/N` structure, apply channel, preferred tags.
  - **CV Fit (0–100):** bonuses for Remote / home region, core/secondary stack hits, experience gap, GPA floor, and English-friendly remote.
  - **Multi-role breakdown:** rows with `2+` roles show an `N roles` label and an isolated **Per-Role CV Fit Estimate** card inside the drawer so skills from unrelated roles don't bleed together.
  - **Offline role extraction:** NFKC Unicode bold normalization + dictionary match + structural fallback extractor (headers, bullet/numbered lists, arrows, Indonesian/English hiring phrases).
  - **Rescore:** re-evaluates all saved leads against `config/*.json` and marks clearly unrelated `non-dev-only` posts as `excluded = 1` (**never deletes** rows from SQLite — toggle **Show excluded leads** to inspect).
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
- **High-Density Review Dashboard** (`dashboard/`):
  - React + Vite + Tailwind v4 (`slate-900` dark theme) + Lucide icons.
  - Collapsible filter sidebar (Status with dynamic counts, Run, Work Mode, Location Tier, Apply Channel, Tag, Feed, min scores, **Show excluded leads**, search). Filters persist in `localStorage`.
  - Per-post **Maximize** toggle opens *that post* in a centered 2-column modal (resets on switch/close).
  - Uncropped **Poster Lightbox Viewer** with `Zoom`/`Fit`, `ArrowLeft`/`ArrowRight`, and `Esc` support.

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
Edit your local gitignored files inside `config/`:
- **`profile.json`** — home city, preferred/domestic cities, experience years, education/GPA, languages, and core/secondary/gap skills.
- **`dm-profile.local.json`** — name, email, LinkedIn, GitHub, CV link, `headline`, `educationLine`, `experienceSummary`, `primaryStack`, `cvFactSheet` (keeps LLM drafts factual), and optional `angleHighlights`.
- **`sources.json`** — search queries, tags, scroll/stop limits, and pacing delays.
- **`accounts.json`** — curated hiring account handles (`enabled: true/false`) and discovery rules (`minFollowers`, `minJobPostRatio`, `queries`, `hiringBioKeywords`).
- **`scoring.json`** — role regex patterns, `Pin Match` / `CV Fit` weights, and hard exclusion rules.

## How to Use the Dashboard
1. **Search / Tags tab:** click **Run Scrape**, pick sources and **Lookback Days** (keep **Since newest saved post** checked for incremental runs, or uncheck for a full sweep), then click **Start Scrape**.
2. **Curated Accounts tab:** click **Fetch Job Posts** to add handles manually (`@handle` + **Add**), toggle/remove saved accounts, or click **Find Hiring Accounts** to discover candidates (`Open`, `Approve`, `Reject` — rejected rows can still be opened and manually approved). Then click **Fetch Job Posts** inside the modal.
3. **Review & apply:** click any row to inspect details, maximize into the centered modal, zoom attached posters in the lightbox, check per-role CV fit on multi-role posts, generate DM/Email drafts, and triage (`Pin`, `Applied`, `Dismiss`, `Notes`).
4. **Enrich & clean up:** run **Classify LLM** to fill blank roles/company/summary (never deletes/hides rows), then run **Rescore** to update scores and filter out clearly unrelated `non-dev-only` posts.

## CLI Commands
- `npm run login` — open headed Chromium to save your Threads session into `data/browser-profile/`.
- `npm run probe` — inspect live feed DOM markup (`logs/probe-*.json`).
- `npm run probe-dm -- @handle` — inspect live Threads/IG DM controls (never sends).
- `npm run scrape` — CLI scrape with progress logs (`-- --headless` / `-- --debug-dump`).
- `npm run rescore` — re-evaluate all DB leads after editing `config/*.json`.
- `npm run dedupe` — retroactively mark same- & cross-author duplicate leads as excluded (`duplicate`).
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

## Privacy & Git Hygiene
Gitignored automatically via `.gitignore`: `config/*.local.json`, `config/{accounts,profile,scoring,sources}.json`, `GEMINI.md`, `.env`, `data/`, `logs/`, `digests/`, `*.sqlite*`, `node_modules/`, `dist/`, `dashboard/dist/`. Tracked templates live at `config/*.example.json`.
