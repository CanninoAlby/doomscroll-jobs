# Design

## Context

See [proposal.md](./proposal.md) for motivation and scope. Current codebase audit findings that shape this design:

- **Pure, runtime-agnostic modules already exist:** `src/extractor.ts`, `src/scorer.ts`, and `src/types.ts` have **zero Node.js built-in imports** and can run directly inside Cloudflare Workers.
- **Node-coupled boundaries are narrow:**
  - `src/dedupe.ts` imports `node:crypto` only (needs a Web Crypto / `nodejs_compat` friendly wrapper or pure SHA-256 helper).
  - `src/dm.ts` imports `node:fs`/`node:path` only in `loadDmProfile()`, while draft templates and warning checks are pure.
  - `src/llm.ts` imports `node:child_process` only for local `opencode` CLI; `runHttpLlmPrompt()` uses standard `fetch`.
  - `src/settings.ts` imports `node:fs`/`node:path` only for `loadExampleJson()` and `.env` helpers; validators are pure.
- **Current scoring bias:** `src/scorer.ts` (`TECH_ROLE_TITLE_RE`, `category === 'dev' || 'eng'`) and `config/scoring.example.json` assume software-engineering-only roles and apply global `non-dev-only` exclusions.
- **Cloudflare Free Tier constraints:** Workers (`100K req/day`, **`10 ms` CPU/invocation**, `128 MB` memory), D1 (`5 GB` total, `500 MB`/db, `5M reads/day`, `100K writes/day`), R2 (`10 GB` Standard, zero egress), Workers AI (`10K Neurons/day`), Browser Run (`10 min/day`, unsuitable for persistent Threads sessions).
- **Public repository constraint:** All secrets (`BETTER_AUTH_SECRET`, `INGEST_API_TOKEN`, Google OAuth keys, BYOK encryption key, Turnstile secret) live exclusively in Workers secrets or gitignored `.env`.
- **Cloudflare tooling:** The repo has no Wrangler config; use the official **`cf` CLI** workflow for the new `worker/` package.

## Goals / Non-Goals

**Goals:**
- Run the entire hosted multi-user MVP (UI, API, auth, DB, private CV storage, light AI) on **Cloudflare Free Tier (Rp0)** for 10–50 open-beta users.
- Keep local Playwright scraping (`src/scraper/*`), `data/leads.sqlite`, `dm-browser.ts`, and `npm run serve` intact and fully usable.
- Share extraction, scoring, deduplication, and draft-template logic cleanly between Node (local) and Workers (cloud) without duplicating business rules.
- Generalize scoring and ingestion to cover all **computer-based professions** while evaluating exclusions per user.
- Enforce strict tenant isolation (`user_id` scoping), non-destructive merges, dataset isolation (`search` vs `accounts`), and human-in-the-loop outreach/auth.

**Non-Goals:**
- Running Playwright or storing Threads cookies inside Cloudflare Workers or Browser Run.
- Achieving real-time push updates via WebSockets/Durable Objects (polling or chunked REST calls suffice for 10–50 users on Free Tier).
- Auto-sending outreach messages or automating login/CAPTCHA challenges.
- Full enterprise RBAC, billing, or transactional email pipelines in v1.

## Decisions

### 1. Monorepo layout & shared pure core (`src/shared/`)
- **Decision:** Keep existing `src/` and `dashboard/` in place, extract runtime-agnostic pure logic (`types`, `extractor`, `scorer`, `dedupe` hash/fingerprint, `dm` templates/validators, `settings` validators) into `src/shared/` (re-exported by existing `src/*` paths so local imports and tests keep working), and add a `worker/` directory for Cloudflare Workers + Static Assets (`dashboard/dist`), D1 migrations, R2 helpers, Better Auth, and Workers AI.
- **Alternative considered:** Separate SaaS repo. Rejected because bug fixes to `extractor.ts`, `scorer.ts`, and `dashboard/` would drift quickly.

### 2. Neutral shared `job_posts` pool + decoupled `POST /api/ingest`
- **Decision:** The Worker exposes `POST /api/ingest` protected by a Bearer secret (`INGEST_API_TOKEN`, verified with constant-time comparison). The existing local PC Playwright scraper (portable to Oracle Cloud Always Free `2 OCPU / 12 GB RAM` later) pushes batches of normalized raw posts + run metadata.
- **Key behavior:** Ingestion stores all computer-based hiring posts neutrally in `job_posts` with `dataset IN ('search', 'accounts')`, performs canonical URL + content-hash deduplication **within the same dataset only**, and never runs user-specific exclusions or touches `user_lead_state`.
- **Browser-profile locking:** The local `scrape:push` CLI command reuses the exact same `data/browser-profile` lock discipline as `ScrapeJobManager` and `dm-browser.ts` (`isDmBrowserOpen()`): it refuses to launch Playwright when a DM browser window or another scrape job holds the profile lock.
- **Alternative considered:** Cloudflare Browser Run or GitHub Actions cron. Rejected because Browser Run Free caps at `10 min/day`, and datacenter IPs (GitHub/Oracle) trigger Threads checkpoints more often — and this repo is public, so storing Threads cookies in GitHub Actions is unsafe.

### 3. Cloudflare D1 schema (multi-tenant, non-destructive)
Key tables (all IDs indexed; every user query filters by `user_id` from verified session):
- **Auth (managed by Better Auth):** `user`, `session`, `account`, `verification`
- **`user_profiles`:** `user_id PK`, `onboarding_completed INT`, `role_families_json`, `target_roles_json`, `location_json`, `preferred_work_modes_json`, `experience_json`, `education_json`, `languages_json`, `skills_json`, `dm_profile_json`, `scoring_overrides_json`, `updated_at`
- **`user_cvs`:** `id PK`, `user_id`, `r2_key`, `filename`, `mime_type`, `size_bytes`, `extracted_text`, `uploaded_at` (max 1 active CV per user in v1; replacing overwrites object & metadata cleanly or deletes previous R2 key)
- **`user_settings`:** `user_id PK`, `byok_enabled INT`, `byok_api_url`, `byok_model`, `byok_api_key_enc` (encrypted with AES-GCM using Workers secret `BYOK_ENCRYPTION_KEY`; never returned in plaintext), `auto_llm_draft INT`, `updated_at`
- **`user_ai_usage`:** `(user_id, usage_date_utc, operation)` composite PK, `count INT` (`operation IN ('cv_parse', 'draft_llm')`)
- **`ingest_runs`:** `id PK`, `dataset`, `started_at`, `finished_at`, `status`, `sources_scanned`, `posts_seen`, `posts_new`, `posts_updated`, `posts_deduped`, `error_message`
- **`job_posts` (shared, neutral):** `id PK`, `dataset`, `url`, `canonical_url`, `author`, `tag`, `posted_at`, `raw_text`, `thread_parts_json`, `links_json`, `media_urls_json`, `source_ids_json`, `content_hash`, `extracted_json` (neutral parsed fields: roles, location, work mode, salary, experience, education, apply methods/emails, company), `first_seen_run_id`, `last_seen_run_id`, `updated_in_run_id`, `first_seen_at`, `last_seen_at`; `UNIQUE(dataset, canonical_url)`
- **`user_lead_scores`:** `(user_id, job_post_id)` composite PK, `profile_version INT`, `pin_score INT`, `cv_score INT`, `pin_breakdown_json`, `cv_breakdown_json`, `excluded INT`, `exclude_reason`, `passed INT`, `high_priority INT`, `scored_at`
- **`user_lead_state`:** `(user_id, job_post_id)` composite PK, `status` (`new|pinned|applied|dismissed`), `notes`, `dm_draft`, `dm_language`, `dm_selected_role`, `dm_prepared_at`, `email_subject_draft`, `email_body_draft`, `opened_at`, `updated_at`

Note on `job_posts` enrichment: optional enrichment fills only blank `roles`, `company_text`, and `llm_summary` inside `extracted_json` and never modifies `user_lead_scores` exclusion logic or deletes rows.

### 4. Generalized computer-based role taxonomy & per-user scoring
- **Decision:** Replace the hardcoded tech-only assumption (`category === 'dev' || 'eng'`) in the shared scorer with a **role-family taxonomy** covering computer-based professions: `engineering`, `data`, `design`, `product`, `qa`, `marketing`, `content`, `finance`, `admin_ops`, `hr`, `sales_bd`, `support`.
- Each user's `user_profiles.role_families_json` + `target_roles_json` + `skills_json` + `preferred_work_modes_json` drives `Pin Match (0–100)`, `CV Fit (0–100)`, and per-user `excluded` / `exclude_reason` (e.g., `role_family_mismatch`, `location_mismatch`, `onsite_only_excluded`).
- Local single-user mode maps its existing `config/profile.json` + `config/scoring.json` cleanly into the same scorer interface (defaulting to `['engineering']` / existing rule weights when `roleFamilies` is absent) so local CLI/tests remain backward compatible.

### 5. Bounded chunked scoring for Workers Free `10 ms` CPU limit
- **Decision:** Never rescore the entire `job_posts` table inside a single Worker request.
  - Introduce `profile_version` (monotonic integer incremented whenever a user edits profile preferences).
  - Endpoints expose `POST /api/rescore-batch` (scores up to `N = 25` unscored or stale `profile_version` posts per call using pre-parsed `extracted_json` so regex work is minimal, returning `{ scored, remaining }`).
  - The dashboard drives the loop (showing a slim progress bar) after onboarding completion, profile saves, or clicking **Rescore**, and also triggers a small background catch-up batch on Feed load if `remaining > 0`.
  - Feed/Table queries join `job_posts` + `user_lead_scores` + `LEFT JOIN user_lead_state`; Tracker queries explicitly ignore `user_lead_scores.excluded = 1` when `user_lead_state.status IN ('pinned', 'applied')`.
- **Alternative considered:** Cloudflare Queues or Workflows. Rejected for v1 to avoid paid/quota dependencies and extra operational complexity for 10–50 users.

### 6. Authentication, Turnstile, and R2 CV privacy
- **Decision:** Use **Better Auth** with D1 adapter supporting **Email/Password** and **Google OAuth**, with cookie-based HTTP-only `Secure`, `SameSite=Lax` sessions. Exact Better Auth API/adapter configuration will be verified via Context7 during implementation.
- **Turnstile:** Public signup/login endpoints validate `cf-turnstile-response` server-side against Cloudflare Turnstile siteverify before passing requests through to auth handlers.
- **R2 CV storage:** Bucket is **private** (no public dev URL, no public access policy). Object keys use `cvs/<user_id>/<cv_id>.<ext>`. Downloads go solely through `GET /api/cv` (auth-gated, checks session `user_id` ownership, sets `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`).
- **Account deletion (`DELETE /api/account`):** Requires explicit confirmation phrase/flag in body; deletes R2 objects listed for `user_id`, then deletes D1 rows across `user_cvs`, `user_lead_state`, `user_lead_scores`, `user_settings`, `user_ai_usage`, `user_profiles`, and auth tables (`session`, `account`, `verification`, `user`) in batched D1 statements.

### 7. Client-side CV parsing + Workers AI + BYOK routing
- **Decision:** Extract PDF/DOCX text **in the browser** (e.g., `pdfjs-dist` worker for PDF, `mammoth` for DOCX) capped at a sane file size (e.g., `5 MB`) and text truncation cap (e.g., `16,000` chars) before sending to `POST /api/onboarding/parse-cv`.
- **AI routing:**
  1. If user has `byok_enabled` with valid encrypted key → decrypt key in memory and call user's OpenAI-compatible endpoint via `fetch`.
  2. Else check `user_ai_usage` for UTC date (`cv_parse`: max `2/day`, `draft_llm`: max `10/day`). If under limit, atomically increment and call **Cloudflare Workers AI** binding (`env.AI.run(...)` with a lightweight JSON-friendly instruct model).
  3. If quota exhausted or provider fails → return deterministic template draft (or empty editable onboarding fields) plus structured `fallbackReason` so the user is never blocked.
- **Draft safety:** Reuse pure warning/leak checks from `src/shared/dm.ts` (preserving required emails/URLs and blocking unverified phone-number leaks).

### 8. Contract mirroring (`src/types.ts` ↔ `dashboard/src/types.ts`) & runtime mode
- **Decision:** Mirror all new/updated API contracts identically between `src/shared/types.ts` (re-exported by `src/types.ts`) and `dashboard/src/types.ts` (or reference shared types via Vite path alias while keeping `dashboard/` standalone-buildable):
  - `AppRuntimeInfo` (`GET /api/meta`): `{ mode: 'local' | 'cloud', features: { auth, onboarding, dmBrowserPrefill, localScrapeControl, byokAi } }`.
  - Auth/user/onboarding shapes: `UserSession`, `OnboardingProfilePayload`, `CvMetadata`, `ParsedCvDraft`, `RoleFamily`, `RescoreBatchResponse`, `AiUsageSummary`, `ByokSettingsView` (never exposing plaintext API keys).
  - Reuse existing `LeadRecord`, `DatasetKind`, `LeadStatus`, `RunRecord`, `PerRoleCvFitItem` shapes wherever possible so `LeadFeed`, `LeadDrawer`, `LeadTable`, and `TrackerView` work in both modes with minimal branching.
- In `mode: 'cloud'`, the UI hides local-only controls (`Run Scrape`, `Find Hiring Accounts`, `Open & Pre-fill DM`) and renders web-native Easy Apply actions (`Copy DM`, `Open Threads/IG Profile`, `Copy Email`, `Open Gmail Compose`).
- `LeadDrawer` expanded modal state remains per-post React state only (never persisted in `localStorage`, reset on lead switch or close).

### 9. CLI vs HTTP API parity for shared operations
| Shared Operation | Local Mode (CLI + HTTP) | Cloud Mode (Worker HTTP + Local Push CLI) |
|---|---|---|
| `rescore` | `npm run rescore` & `POST /api/rescore` (full local DB) | `POST /api/rescore-batch` (per-user chunked loop driven by UI) |
| `dedupe` | `npm run dedupe` (local SQLite) | Automatic per-dataset dedupe inside `POST /api/ingest` |
| `digest` | `npm run digest` & `POST /api/digest` (writes `digests/`) | Out of scope on Workers filesystem; Tracker + CSV/JSON view in UI |
| `list` | `npm run list` & `GET /api/leads` | `GET /api/leads` (user-scoped, dataset-isolated) |
| `scrape` | `npm run scrape` & `POST /api/scrape/start` | Local `npm run scrape:push` → `POST /api/ingest` |

## Risks / Trade-offs

- **[Workers Free `10 ms` CPU limit during scoring/auth/JSON parsing]** → Mitigate via client-side PDF/DOCX extraction, pre-parsed `extracted_json` on `job_posts`, chunked `POST /api/rescore-batch` (`<=25` posts/call), and lean D1 indexes (`(dataset, posted_at)`, `(user_id, job_post_id)`). Verify real CPU timing with `cf` local profiling before launch.
- **[Workers AI `10K Neurons/day` exhausted across 10–50 users]** → Mitigate with strict per-user daily quotas (`2` CV parses, `10` drafts/day), deterministic fallback drafts, and BYOK API key option.
- **[Better Auth + D1 + Turnstile API drift]** → Mitigate by consulting Context7 documentation for the pinned Better Auth version during implementation and keeping auth integration isolated in `worker/src/auth.ts`.
- **[Single local PC scraper offline]** → Acceptable for Rp0 open beta; `ingest_runs` exposes `last_finished_at` so the UI can display data freshness ("Last updated X ago"). Clean `POST /api/ingest` contract allows moving the runner to Oracle Cloud Always Free later with zero Worker changes.
- **[Threads checkpoints / broad computer-based scrape noise]** → Keep human-in-the-loop manual login/CAPTCHA recovery on local runner; start `config/sources.example.json` / `config/accounts.example.json` with high-signal Indonesian & remote computer-based hiring keywords and expand gradually.
- **[BYOK API key exposure]** → Encrypt at rest with AES-GCM via Workers secret `BYOK_ENCRYPTION_KEY`, never echo keys back in API responses, return only `{ hasApiKey: boolean }`.
- **[Public repo secret leakage]** → Maintain strict `.gitignore` and Workers secrets; never commit `.dev.vars`, `.env`, local `config/*.json`, or D1 local state.
- **[Client-side bundle bloat from `pdfjs-dist`/`mammoth`]** → Dynamically import PDF/DOCX parsers only inside the onboarding route so returning users loading the Feed never download parser bundles.

## Migration Plan

1. **Extract pure shared logic** (`src/shared/`) with zero behavior change; verify existing `npm run build` and `npm test` remain green.
2. **Generalize role-family taxonomy & scoring** with backward-compatible defaults for local `config/*.json`; add unit tests for non-tech computer-based roles (marketing, finance, design, admin/ops).
3. **Scaffold `worker/`** using `cf` CLI, create D1 database + R2 bucket + Workers AI binding, apply idempotent SQL migrations, verify secrets setup via `.dev.vars.example`.
4. **Implement Worker routes** (Better Auth + Turnstile, private R2 CV endpoints, `POST /api/ingest`, onboarding AI parse + profile confirm, chunked scoring, isolated Feed/Table/Tracker, Easy Apply drafting + BYOK, `DELETE /api/account`).
5. **Update `dashboard/`** with runtime mode detection, Login gate, lazy-loaded CV upload + Q&A onboarding wizard, Settings additions (role families, CV management, BYOK, Delete Account), and cloud-mode Easy Apply UI.
6. **Add local `scrape:push` CLI** command preserving `data/browser-profile` locking and pushing batches to `POST /api/ingest`.
7. **Deploy & smoke test** on Cloudflare Free Tier with 2 separate test accounts verifying cross-user isolation, CV upload/delete, ingest safety, Tracker retention, and quota fallback.
8. **Rollback:** Because local mode (`src/server.ts`, `data/leads.sqlite`, `npm run serve`) stays intact, any cloud issue rolls back independently by reverting Worker deployment version (`cf`/Workers versions) without touching local data.

## Open Questions

- Exact Workers AI instruct model ID (selected from the current Cloudflare Workers AI catalog during implementation) that gives the best Indonesian + English JSON extraction quality per Neuron cost.
- Exact Better Auth version & D1/Kysely adapter syntax (checked via Context7 during implementation).
