# Tasks

## 1. Shared Runtime-Agnostic Core & Generalized Scoring

- [x] 1.1 Extract runtime-agnostic pure logic from `src/types.ts`, `src/extractor.ts`, `src/scorer.ts`, `src/dedupe.ts` (Web Crypto-compatible SHA-256 wrapper), `src/dm.ts` (template/warning checks only), and `src/settings.ts` (validators only) into `src/shared/`, keeping existing `src/*` modules re-exporting them so local CLI and server keep working; verify with `npm run build` and `npm test`
- [x] 1.2 Add `RoleFamily` taxonomy covering computer-based professions (`engineering`, `data`, `design`, `product`, `qa`, `marketing`, `content`, `finance`, `admin_ops`, `hr`, `sales_bd`, `support`) and refactor `src/shared/scorer.ts` to score and exclude per user profile while preserving backward-compatible defaults for local `config/*.json`; mirror new contract types in `dashboard/src/types.ts` and verify with `npm run build`
- [x] 1.3 Add `tests/role-families.test.ts` covering distinct scores for the same post across different professions (e.g., marketing vs engineering), neutral ingestion eligibility, and multi-role per-role fit isolation; register it in `package.json`'s explicit `"test"` script and verify `npm test` passes
- [x] 1.4 Update `config/sources.example.json`, `config/accounts.example.json`, `config/scoring.example.json`, `.env.example` (placeholder `CLOUD_INGEST_URL` / `CLOUD_INGEST_TOKEN` only), and matching `src/settings.ts` validators + `tests/settings.test.ts` for optional generalized computer-based fields; verify `npm test` passes and no gitignored `config/*.json` files are modified

## 2. Cloudflare Worker Scaffold & D1/R2 Schema

- [x] 2.1 Check current Cloudflare `cf` CLI and Better Auth + D1 adapter docs (via Context7 and Cloudflare docs), scaffold `worker/` using `cf` CLI with Workers Static Assets (`../dashboard/dist`), D1, R2 (private), and Workers AI bindings, and add `worker/.dev.vars.example` (placeholders only) plus `.gitignore` rules for `.dev.vars` and local Wrangler/cf state; verify local Worker responds on health route `GET /api/meta`
- [x] 2.2 Create idempotent D1 SQL migrations for Better Auth tables (`user`, `session`, `account`, `verification`), `user_profiles`, `user_cvs`, `user_settings`, `user_ai_usage`, `ingest_runs`, `job_posts` (`UNIQUE(dataset, canonical_url)`), `user_lead_scores`, and `user_lead_state` with indexes for `(dataset, posted_at)` and `(user_id, job_post_id)`; verify migrations apply cleanly on local D1

## 3. Multi-User Auth, Turnstile & Account Deletion

- [x] 3.1 Implement `worker/src/auth.ts` (Better Auth with D1 adapter for Email/Password and Google OAuth, HTTP-only `Secure` `SameSite=Lax` sessions) and server-side Cloudflare Turnstile verification middleware on public signup/login routes; verify unauthenticated requests to protected APIs return HTTP `401` and missing/invalid Turnstile tokens return HTTP `403`
- [x] 3.2 Implement `DELETE /api/account` removing the user's R2 CV objects and deleting all user-scoped D1 rows (`user_cvs`, `user_lead_state`, `user_lead_scores`, `user_settings`, `user_ai_usage`, `user_profiles`, auth rows) without touching `job_posts` or other users; add automated tests verifying cross-user isolation (`403`/`404`) and full purge on deletion, register new test file in `package.json`, and verify `npm test` passes

## 4. Shared Job Pool Ingest API & Local Scraper Push

- [x] 4.1 Implement `POST /api/ingest` in `worker/` with constant-time Bearer token verification (`INGEST_API_TOKEN`), schema validation, neutral storage in `job_posts` (no global `non-dev-only` exclusion), `search` vs `accounts` dataset isolation, per-dataset canonical URL + content-hash deduplication, and non-destructive safe merges that never touch `user_lead_state`; verify with tests covering unauthorized (`401`), invalid payload (`400`), cross-dataset isolation, and non-destructive re-ingestion
- [x] 4.2 Add `src/ingest-client.ts` and `npm run scrape:push` CLI command in `src/cli.ts` reading `CLOUD_INGEST_URL` / `CLOUD_INGEST_TOKEN` from `.env`, respecting the shared `data/browser-profile` lock (`ScrapeJobManager` + `isDmBrowserOpen()`), and posting scraped batches + run metadata in chunks; add unit test for batch serialization/retry handling, register in `package.json`, and verify `npm run build` and `npm test` pass

## 5. CV Storage, AI Onboarding & Drafting

- [x] 5.1 Implement private R2 CV endpoints (`POST /api/cv`, `GET /api/cv`, `DELETE /api/cv`) enforcing strict session ownership, PDF/DOCX MIME & size validation (`<=5 MB`), `Content-Disposition: attachment`, and `X-Content-Type-Options: nosniff`; verify unauthorized access returns `401`/`403`/`404` and delete removes the R2 object while preserving structured profile fields
- [x] 5.2 Implement Workers AI + BYOK routing adapter in `worker/src/ai.ts` with AES-GCM encryption/decryption for `byok_api_key_enc` (using `BYOK_ENCRYPTION_KEY`), atomic UTC daily quota checks in `user_ai_usage` (`cv_parse`: 2/day, `draft_llm`: 10/day), deterministic fallback drafts, and `src/shared/dm.ts` leak/warning checks; verify tests cover quota enforcement, fallback behavior, and BYOK key redaction
- [x] 5.3 Implement `POST /api/onboarding/parse-cv`, `PUT /api/onboarding/complete`, and `GET /api/profile` / `PUT /api/settings/*` (including BYOK endpoint validation rejecting non-HTTP/HTTPS URLs); verify extracted profile fields remain user-editable and confirmed facts persist without being overwritten by stale AI output

## 6. Per-User Chunked Scoring, Feed, Tracker & Easy Apply API

- [x] 6.1 Implement `POST /api/rescore-batch` (`<=25` unscored or stale `profile_version` posts per request reading pre-parsed `extracted_json`), returning `{ scored, remaining }` without deleting rows or modifying `user_lead_state`; verify chunked scoring completes accurately across multiple calls within lean CPU timing
- [x] 6.2 Implement user-scoped `GET /api/leads`, `GET /api/leads/:id` (with `perRoleCvFit`), `PATCH /api/leads/:id`, `POST /api/leads/:id/opened`, `POST /api/leads/bulk-dismiss`, `POST /api/leads/bulk-restore`, `GET /api/tracker`, `GET /api/stats`, `GET /api/runs`, and `POST /api/leads/:id/dm-draft` / `email-draft` preserving `search` vs `accounts` isolation and Tracker retention of `pinned`/`applied` leads even when `excluded`; verify with integration tests covering two distinct users on the same `job_posts` rows

## 7. Dashboard Multi-User UI & Web-Native Easy Apply

- [x] 7.1 Update `dashboard/src/api.ts` and `dashboard/src/App.tsx` to read `GET /api/meta`, detect `mode: 'local' | 'cloud'`, gate unauthenticated cloud users to a new Login/Signup view (Google OAuth + Email/Password + Turnstile widget), and route new users with `onboardingCompleted: false` to the onboarding wizard; verify with `npm run build:dashboard`
- [x] 7.2 Build `dashboard/src/components/OnboardingWizard.tsx` with dynamically imported client-side PDF/DOCX extraction (`pdfjs-dist` / `mammoth` loaded only on onboarding route), private R2 CV upload, AI pre-fill review with manual fallback, 4–6 guided preference questions (target role families, location/work modes, seniority, default draft language, portfolio/CV links), and factual confirmation; verify returning users bypass onboarding and parser bundles are code-split out of initial Feed load
- [x] 7.3 Adapt `LeadDrawer`, `LeadFeed`, `TrackerView`, and `SettingsView` for cloud mode: show slim incremental rescore progress indicator, display web-native Easy Apply actions (`Copy DM`, `Open Threads/IG Profile`, `Copy Email`, `Open Gmail Compose`) while hiding local-only `Open & Pre-fill DM` / `Run Scrape` / `Find Hiring Accounts`, keep `LeadDrawer` expanded state per-post only (no `localStorage`), and add Settings controls for role families, CV download/delete, BYOK AI key, quota display, and confirmed Delete Account; verify with `npm run build:dashboard`

## 8. Integration Verification & Free-Tier Deployment Readiness

- [x] 8.1 Run full `npm run build` and `npm test`, then exercise local Worker + D1 + R2 end-to-end with two separate test accounts verifying: auth gate & Turnstile denial, CV upload/parse/delete, non-developer post ingestion & distinct per-user scores, dataset isolation (`search` vs `accounts`), Tracker retention when excluded, AI quota fallback, zero auto-send outreach, and account deletion purge
- [ ] 8.2 Deploy MVP to Cloudflare Free Tier via `cf` CLI (with production Workers secrets configured out-of-band), run `npm run scrape:push` with a small test batch, verify data freshness and live Worker CPU/request metrics stay within Free Tier limits, and confirm `git status` stages zero personal, config, or secret files

## Workflow follow-up

- Review the completed planning artifacts, then apply them when ready (`openspec-apply-change`).
- Update `README.md` with cloud deployment and `scrape:push` documentation during or right after apply.
- Archive the change (`openspec-archive-change`) once all tasks and verification checks pass, and sync changes to GitHub after verifying `git status` contains no gitignored/personal/secret files.
