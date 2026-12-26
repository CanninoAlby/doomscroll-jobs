# Thread Scrapper

Configurable Threads job-scraping, dual-scoring, and outreach review console built with Node.js (`node:sqlite`), Playwright, React, Vite, and Tailwind CSS.

> **Privacy Note**: Personal configs (`config/{accounts,profile,scoring,sources}.json`, `config/*.local.json`), SQLite databases (`data/`), browser sessions, logs, digests, and `.env` are all gitignored. Tracked templates live in `config/*.example.json`. See [USAGE.md](USAGE.md) for a step-by-step user guide.

## Features
- **In-App Scraping & Live Progress** (`src/scraper/job-manager.ts`, `ScrapeModal.tsx`)
  - **Run Scrape** button with source checklist, rolling `lookbackDays` override (default `30` days), headless toggle, graceful **Cancel**, and live SSE progress (`sources i/N`, `1/N` thread expansions, log viewer).
  - Single shared browser-profile mutex prevents `scrape`, **Fix Login**, and **Open & Pre-fill DM** from colliding on `data/browser-profile/`.
  - Pauses cleanly (`paused_auth` / `paused_challenge`) on expired login or verification/CAPTCHA gates (never bypasses them) and offers a **Fix Login** button.
  - Skips `Replying to @...` feed fragments and candidate cold-pitch replies.
  - Incremental scroll-stop engine (`src/scraper/scroll-guard.ts`) stops cleanly by `lookbackDays` consecutive old posts, consecutive already-in-DB posts (`hasLeadUrl`), dry-spell after last accepted post (Search / Tags), accepted cap, and empty-feed safety checks.
- **Curated Hiring Accounts & Account Discovery** (`config/accounts.json`, `src/scraper/account-parser.ts`, `src/scraper/account-runner.ts`)
  - Separate `dataset = 'accounts'` workspace toggled via top-bar **Search / Tags** | **Curated Accounts** tabs (isolated KPIs, runs, deduplication, facets, and `digests/digest-accounts-latest.*`).
  - **Find Hiring Accounts** navigates straight to Threads' `Profiles` tab (`&filter=profiles`), dynamically scopes to the center column (excluding your own sidebar profile link and right-sidebar `Follow suggestions`), scrolls candidate profiles up to `maxSamplePosts` (`8`), and evaluates 3 rules: `>= 5,000` followers, hiring keyword in profile, and `>= 60%` job posts. Includes `Open` + manual **Approve** / **Reject** controls.
  - **Fetch Job Posts** always expands full `1/N` self-reply chains + poster image URLs (`mediaUrls[]`) before scoring, re-checks `lookbackDays` post-expansion, and adds a verify-channel reminder in the drawer.
- **Dual Scoring & Batched LLM Enrichment** (`src/extractor.ts`, `src/scorer.ts`, `src/llm.ts`)
  - **NFKC normalization** matches stylized Unicode bold text (`𝗟𝗢𝗞𝗘𝗥`, `𝗦𝗼𝗳𝘁𝘄𝗮𝗿𝗲 𝗘𝗻𝗴𝗶𝗻𝗲𝗲𝗿`) cleanly.
  - **Classify LLM** button (`POST /api/classify` + live SSE progress bar via `/api/classify/stream`) runs batched text-only extraction (`12` posts/call via local free `opencode` CLI) to **fill missing `roles`, `company`, and `llm_summary`** without removing or hiding any rows (safe for poster-only posts).
  - **Pin Match (0–100)**: Hiring intent, software/engineering role scope, Indonesia/Remote eligibility, `1/N` structure, apply channel (keeps DM-only and agency posts), preferred tags.
  - **CV Fit (0–100)**: Separate bonus for `Remote` and `Malang / Surabaya / East Java`, exact core/secondary stack hits, experience gap badge, GPA floor check, and English-friendly global remote.
  - Extracts emails (stripping zero-width chars like `\u200b`), `Subject:` hints, salary, experience, education/GPA, and links.
- **Safe Re-Scrape Merge & Cross-Author Deduplication** (`src/db.ts`, `src/dedupe.ts`)
  - SQLite (`node:sqlite` on Node 24) tracks `first_seen_run_id`, `last_seen_run_id`, and `updated_in_run_id` (`NEW` / `UPDATED` badges + run summary banner + **View New Only**).
  - Re-scrapes **never** overwrite `status`, `notes`, or saved DM/email drafts — they only merge new replies/links/sources and re-score when content grows.
  - Deduplicates both same-author and cross-author reposts (high text similarity, shared non-generic corporate email domains, or identical multi-role lists) without merging distinct roles from the same agency. Excluded duplicates remain suppressed across future scrapes and `rescore`.
- **Personalized Easy Apply DM & Email Drafts** (`src/dm.ts`, `src/llm.ts`)
  - Instant deterministic templates (`ID` / `EN` auto-detect + toggle, multi-role selector, post URL included, warning badges for `Form`/`Email`/expected salary/portfolio/experience stretch).
  - **LLM** button (plus persisted **Auto-LLM** toggle) uses local **`opencode` CLI** (`opencode/deepseek-v4.1-flash-free`, `--archived`, stdin piping, `taskkill` timeout cleanup on Windows) to draft natural, non-apologetic, tailored messages grounded in verified CV facts without inventing credentials.
  - Automated post-generation validator ensures required URLs (`post`, `CV`, `GitHub`, `LinkedIn`) and email remain intact and blocks phone-number leaks — otherwise falls back cleanly to the deterministic template.
  - Assisted DM pre-fill opens Threads/Instagram in headed Chromium and **never** clicks Send automatically.
  - Dedicated **Email Application Draft** card with placeholder substitution (`[Position]`, `[Full Name]`) and one-click **Gmail** compose (`target="_blank"`).
- **High-Density Review Dashboard** (`dashboard/`)
  - React + Vite + Tailwind v4 (`slate-900` dark theme) + Lucide icons.
  - Collapsible filter sidebar: queue status (with dynamic filter-aware counts), **Scrape Run**, **Work Mode**, **Location Tier** (including combined **Indonesia (All)**), **Apply Channel**, **Source Tag**, **Scraper Feed**, min Pin/CV sliders, search, `Show excluded leads`.
  - High-density review with **Expand / Dock** toggle (`Maximize2`/`Minimize2`, persisted in `localStorage`) opening lead details as a centered 2-column modal, plus an uncropped **Poster Lightbox Viewer** (zoom/fit, prev/next arrows, `Esc` support).
  - Persists filters, collapsed sidebar, and open drawer in `localStorage`.
  - Instant queue removal on triage actions, floating non-shifting toast, `Escape`/backdrop modal dismissal, run-volume sparklines, and manual **Weight Suggestions** report (never auto-edits `config/scoring.json`).

## Quick Start

```powershell
# 1. Install dependencies & Chromium
npm install
npm --prefix dashboard install
npx playwright install chromium

# 2. Copy local config files from templates & optional env config
Copy-Item config\dm-profile.example.json config\dm-profile.local.json
Copy-Item config\profile.example.json config\profile.json
Copy-Item config\scoring.example.json config\scoring.json
Copy-Item config\sources.example.json config\sources.json
Copy-Item config\accounts.example.json config\accounts.json
Copy-Item .env.example .env

# 3. Build & run unit tests
npm run build
npm test

# 4. Log in once manually using the dedicated scraper profile
npm run login

# 5. Probe live Threads DOM selectors
npm run probe

# 6. Start the dashboard & in-app scraper console (http://127.0.0.1:4173)
npm run serve
```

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
- `node dist/src/cli.js seed-fixture` — seed the 6 pinned evaluation posts into SQLite for preview.

## Optional Routine Scheduling (Windows Task Scheduler)
```powershell
.\scripts\register-task.ps1 -IntervalHours 12 -At "08:00"
# Add -Headless for background runs, or -Unregister to remove
```

## Customizing For Your Own Profile
Update your local gitignored config files:
- `config/profile.json` — location, experience years, education/GPA, languages, skills.
- `config/dm-profile.local.json` — contact details, `headline`, `educationLine`, `experienceSummary`, `primaryStack`, `cvFactSheet`, and optional `angleHighlights`.
- `config/sources.json`, `config/accounts.json`, & `config/scoring.json` — search queries, curated hiring accounts, discovery thresholds, weights, and exclusions.

## Privacy & Git Hygiene
Gitignored automatically via `.gitignore`: `config/*.local.json`, `config/{accounts,profile,scoring,sources}.json`, `.env`, `data/`, `logs/`, `digests/`, `*.sqlite*`, `node_modules/`, `dist/`, `dashboard/dist/`. Tracked templates live at `config/*.example.json`.
