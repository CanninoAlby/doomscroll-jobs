# Tasks

## 1. Shared Security Helpers & Validators

- [x] 1.1 Add `toSafeHttpUrl`, `validatePublicHttpsEndpoint`, and `validateRemoteHttpsUrl` to `packages/shared` (exported from `packages/shared/src/index.ts`), update `canonicalizeThreadUrl` and `validateByokConfig` to enforce them, and register a new unit test file `tests/security-validators.test.ts` in the root `package.json` `"test"` script; verify with `npm test` covering `http://`, embedded credentials, IP literals, loopback/local/reserved hostnames, obfuscated IPs, and valid public `https://` URLs.
- [x] 1.2 Expand `validateGeneratedDraft` in `packages/shared/src/dm.ts` to catch common international phone formats and reject unexpected URLs not present in the allowed set (`requiredUrls`, `baseDraft`, post URL/links/text); update `tests/dm.test.ts` and verify with `npm test`.

## 2. Database Migration & Crypto Hardening

- [x] 2.1 Add idempotent migration `apps/worker/migrations/0002_security_hardening.sql` defining Better Auth's `rateLimit` table (`id`, `key` unique, `count`, `lastRequest`) and `api_rate_limits` (`key`, `window_start`, `count`); update `tests/worker-schema.test.ts` to apply both migrations against in-memory SQLite and verify schema idempotency via `npm test`.
- [x] 2.2 Update `apps/worker/src/crypto.ts` to emit versioned `v1.<iv>.<ct>` AES-GCM payloads with optional `additionalData` (`user_id`), retaining read-only legacy 2-part fallback, and remove the silent fallback from `BYOK_ENCRYPTION_KEY` to `BETTER_AUTH_SECRET` in `apps/worker/src/index.ts` and `apps/worker/src/ai.ts` (returning HTTP `503` when unset); add round-trip and wrong-AAD rejection tests in `tests/security-validators.test.ts` and verify with `npm test`.

## 3. Worker Edge, Auth, SSRF & API Hardening

- [x] 3.1 Configure Better Auth in `apps/worker/src/auth.ts` with `rateLimit: { enabled: true, storage: 'database', window: 60, max: 60, customRules: { '/sign-in/email': { window: 60, max: 5 }, '/sign-up/email': { window: 300, max: 3 } } }` and `advanced.ipAddress.ipAddressHeaders: ['cf-connecting-ip']`, and make `verifyTurnstileToken` fail closed whenever `BETTER_AUTH_URL` starts with `https://` or `ALLOW_PUBLIC_SIGNUP` is `true` (allowing bypass only in local non-HTTPS dev); verify via `npm run typecheck:worker`.
- [x] 3.2 Add fixed-window D1 throttling backed by `api_rate_limits` on unauthorized attempts to `POST /api/admin/users` and `POST /api/ingest` keyed by `route:cf-connecting-ip`, returning HTTP `429` on overflow; verify via `npm run typecheck:worker` and unit check of the throttle helper.
- [x] 3.3 Harden `callByokLlm` in `apps/worker/src/ai.ts` to re-validate `byok_api_url` with `validatePublicHttpsEndpoint`, pass `redirect: 'error'` and `AbortSignal.timeout(15_000)`, and cap response body bytes before JSON parsing; verify with `npm run typecheck:worker`.
- [x] 3.4 Wrap all `/api/*` responses in `apps/worker/src/index.ts` with security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security`, `Permissions-Policy`), clear Better Auth session cookies on `DELETE /api/account`, and verify PDF/DOCX magic bytes (`%PDF-`, `PK\x03\x04`) in `POST /api/cv`; verify with `npm run typecheck:worker`.
- [x] 3.5 Enforce `toSafeHttpUrl` and per-post size/array limits (`rawText`, `threadParts`, `links`, `mediaUrls`) in `apps/worker/src/ingest.ts`; verify with `npm run typecheck:worker` and `npm test`.
- [x] 3.6 Refactor `GET /api/stats` in `apps/worker/src/index.ts` to use SQL-side aggregations without loading full `job_posts` payloads into JS, guard `POST /api/leads/bulk-dismiss` so it validates positive integer IDs, checks dataset existence, and only updates rows where `status = 'new'`, and enforce max length caps on `notes`, `dm_draft`, `email_subject_draft`, and `email_body_draft`; verify SQL queries against `node:sqlite` in `tests/worker-schema.test.ts` and run `npm test`.
- [x] 3.7 Update `apps/worker/cloudflare.config.ts` to set `observability.redact_query_string: true` (and tuned trace sampling); verify with `npm run build:worker`.

## 4. Web Frontend Security Headers & Safe Links

- [x] 4.1 Add `apps/web/public/_headers` with strict CSP (`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `worker-src 'self' blob:`, `https://challenges.cloudflare.com`, `img-src 'self' https: data:`), HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy`; verify `_headers` is copied into `apps/web/dist/` after `npm run build:web`.
- [x] 4.2 Guard all external `href` and `window.open` sinks in `LeadDrawer.tsx`, `LeadFeed.tsx`, `LeadTable.tsx`, and `TrackerView.tsx` using `toSafeHttpUrl`, standardize external anchors to `rel="noopener noreferrer"`, and rename the legacy `'thread-scrapper:auto-llm'` `localStorage` key cleanly; verify with `npm run build:web`.

## 5. Scraper CLI & Scheduled Task Hygiene

- [x] 5.1 Enforce `validateRemoteHttpsUrl(url, { allowLocalhost: true })` in `apps/scraper/src/ingest-client.ts` and `apps/scraper/src/cli.ts` (`cloud:create-user`), add hidden interactive password input / env guidance with a warning when `--password` is supplied on argv, and verify with `npm run build:scraper` and `tests/ingest-client.test.ts` updates via `npm test`.
- [x] 5.2 Harden `scripts/register-task.ps1` path/argument quoting and verify PowerShell parses cleanly with no syntax errors (`[System.Management.Automation.Language.Parser]::ParseFile`).

## 6. Integration Verification & Production Rollout

- [x] 6.1 Run full `npm run build`, `npm run typecheck:worker`, and `npm test` and verify all checks pass cleanly.
- [x] 6.2 Apply `0002_security_hardening.sql` to D1, provision a free Cloudflare Turnstile widget for the production `*.workers.dev` hostname, configure `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` secrets, verify `BYOK_ENCRYPTION_KEY` is set, and disable `previews_enabled` on the Worker subdomain.
- [x] 6.3 Deploy `@doomscroll/worker` (`npm run deploy:worker`) and verify live response headers on `/` and `/api/meta`, `turnstile: true`, unauthenticated `401` on protected endpoints, Turnstile enforcement on auth, and `429` throttling under repeated test attempts.

## Workflow follow-up

- Run `openspec validate harden-cloud-security` and archive the change once implementation and live verification are complete.
- Confirm `git status` contains no gitignored/personal/secret files before committing and pushing to `origin/main`.
