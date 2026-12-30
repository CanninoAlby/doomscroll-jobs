# Proposal

## Why

DoomScroll Jobs currently operates as a single-user local app tied to one developer's `config/*.json` files, local `node:sqlite` database, headed Chromium profile, and local `opencode` CLI. To let a small open beta (10–50 users) of job seekers across any computer-based profession log in, upload their CV, answer a few guided questions, and immediately swipe personalized job leads on free infrastructure, the app needs a multi-user web architecture hosted on Cloudflare Free Tier while keeping local Playwright scraping cleanly decoupled.

## What Changes

### In Scope
- **Monorepo Cloudflare runtime (`worker/`)**: Add a Cloudflare Workers + Workers Static Assets backend reusing `dashboard/` and shared pure TypeScript modules (`extractor`, `scorer`, `dedupe`, `dm` templates), leaving the existing local server and Playwright CLI (`src/scraper/*`) intact.
- **Multi-user authentication**: Add Better Auth backed by Cloudflare D1 supporting Google OAuth and Email/Password login, protected by Cloudflare Turnstile, plus self-serve account deletion that removes both D1 user rows and R2 CV objects.
- **CV upload & guided Q&A onboarding**: Extract PDF/DOCX text client-side in the browser (avoiding the Workers Free `10 ms` CPU limit), store the original CV privately in R2 (owner-only auth-gated access + delete), pre-fill a structured user profile via Workers AI, and walk new users through 4–6 guided questions and a confirmation screen before opening the Feed.
- **Generalized computer-based job pool & ingest API**: Introduce a shared `job_posts` pool in D1 storing computer-based/desk hiring posts neutrally (no global `non-dev-only` exclusion at ingest), while isolating `search` and `accounts` datasets. Add an authenticated `POST /api/ingest` endpoint and a local CLI push command so the existing PC-based Playwright scraper can populate D1 (portable to Oracle Cloud Always Free later without changing the Worker).
- **Per-user scoring, state, and tracker**: Refactor scoring to evaluate each post against the signed-in user's profile and target role family (engineering, design, marketing, finance/accounting, admin/ops, HR, data, content, product, QA, remote support, sales/BD). Compute scores lazily/in chunks into `user_lead_scores` within Workers Free CPU limits. Keep `user_lead_state` (`status`, `notes`, drafts, `opened_at`) strictly per-user and non-destructive across re-scrapes and rescores.
- **Cloud AI drafting & web-native outreach**: Replace local `opencode` CLI calls on the cloud path with Cloudflare Workers AI plus per-user daily rate limits, deterministic template fallback, and optional BYOK OpenAI-compatible API key in user settings. Replace headed Chromium DM pre-fill on the cloud path with web-native 1-click Copy, Threads/IG profile links, and Gmail compose (`target="_blank"`), strictly human-in-the-loop.
- **Config template updates**: Add optional non-secret template keys/example files for generalized computer-based scrape sources and the local-to-cloud ingest endpoint configuration (`config/sources.example.json`, `config/accounts.example.json`, `.env.example`, and `worker/` config template).

### Out of Scope
- Running Playwright scraping or persistent per-user Threads logins inside Cloudflare Workers or Browser Run (free limit is `10 min/day` and unsuitable for persistent SSO/2FA sessions).
- Auto-sending DMs/emails or building a browser extension for remote DM pre-fill in v1.
- Mandatory transactional email infrastructure (email magic link/OTP/password-reset emails) for v1 launch.
- Supporting non-computer field/manual-labor professions (e.g., F&B crew, couriers, on-site technicians) in the default shared scrape pool.
- Paid Cloudflare tier dependencies (Queues, Durable Objects, Containers, or Workers Paid CPU limits) — v1 must run within Cloudflare Free Tier limits.
- Migrating or deleting existing local single-user workflows (`npm run serve`, `data/leads.sqlite`, `dm-browser.ts`).

### Schema & Config Impact
- **Cloudflare D1 schema (new)**: Introduces relational tables for auth (`user`, `session`, `account`, `verification`), `user_profiles`, `user_cvs`, `user_ai_usage`, shared `job_posts`, `ingest_runs`, `user_lead_scores`, and `user_lead_state` (plus optional `user_settings` for BYOK encrypted/scoped settings).
- **Local SQLite (`data/leads.sqlite`)**: No destructive changes; local schema remains intact and backward compatible. Only optional scraper push metadata (env/CLI flag) is added for `POST /api/ingest`.
- **Config schemas**: Extends `.env.example` (`CLOUD_INGEST_URL`, `CLOUD_INGEST_TOKEN` placeholders only) and generalizes `config/sources.example.json` / `config/accounts.example.json` templates to reflect computer-based roles without modifying any gitignored personal `config/*.json` files.

## Capabilities

### New Capabilities
- `multi-user-auth`: Login, signup, session management (Google OAuth + Email/Password via Better Auth on D1), Turnstile bot verification, auth-gated API/UI routing, and self-serve account deletion across D1 and R2.
- `cv-onboarding`: Client-side PDF/DOCX text extraction, private owner-only R2 CV storage and deletion, AI-assisted profile pre-fill, 4–6 guided preference questions across computer-based professions, and user confirmation before entering the Feed.
- `shared-job-pool`: Neutral shared `job_posts` ingestion via authenticated `POST /api/ingest`, decoupled local-to-cloud scraper push, `search` vs `accounts` dataset isolation, and non-destructive safe merges that preserve user state and drafts.
- `per-user-scoring-feed`: Generalized computer-based role scoring per user (role family, skills, location/mode, experience, education, language), chunked/lazy evaluation into `user_lead_scores` within Workers Free CPU limits, isolated Feed/Table views, and cross-dataset Tracker retaining `pinned`/`applied` posts even when excluded.
- `cloud-ai-drafting-outreach`: Workers AI drafting/parsing with per-user daily quotas, deterministic fallback, optional BYOK provider settings, and web-native Easy Apply (copy draft, profile links, Gmail compose) with strict no-auto-send guarantees.

### Modified Capabilities
- *(None — `openspec/specs/` has no archived baseline specs yet.)*

## Impact

- **New code**: `worker/` (Cloudflare Workers entrypoint, D1 migrations, R2 CV endpoints, Better Auth config, Workers AI adapter, ingest endpoint), `src/shared/` (pure TS helpers extracted cleanly from `src/extractor.ts`, `src/scorer.ts`, `src/dedupe.ts`, `src/dm.ts`), and local scraper push CLI command (`src/cli.ts` + `src/ingest-client.ts`).
- **Modified code**: `dashboard/` (login gate, onboarding CV upload + Q&A wizard, generalized profile/role-family settings, web-native Easy Apply actions hiding local-only `Open & Pre-fill DM` in cloud mode, account/CV deletion controls, API client auth/mode awareness), `src/scorer.ts` & `src/types.ts` (generalized computer-based role families and per-user scoring contract), `package.json` (workspace/build/test scripts and explicit test list).
- **External services (Free Tier)**: Cloudflare Workers + Static Assets, Cloudflare D1, Cloudflare R2, Cloudflare Workers AI, Cloudflare Turnstile, and Google OAuth credentials (stored as Workers secrets only).
- **Dependencies**: Better Auth, client-side PDF/DOCX text extraction libraries (`pdfjs-dist` / `mammoth`), and Cloudflare `cf` CLI dev/type dependencies scoped to `worker/`.
- **Security & Public Repo Safety**: All OAuth/auth/ingest secrets remain strictly in Workers secrets or gitignored local `.env`. Zero user CVs, scraped posts, or local configs enter git.
