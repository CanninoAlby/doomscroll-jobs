# Design

## Context

See `proposal.md` for motivation and scope. Current architecture runs on Cloudflare Workers Free Tier (`apps/worker` serving `/api/*` and static SPA assets from `apps/web/dist` via `ASSETS`), D1 SQLite storage (`DB`), optional R2 (`CVS`), Workers AI (`AI`), shared pure logic in `packages/shared` (`@doomscroll/shared`), and a standalone local Playwright collector (`apps/scraper`).

Key platform constraints:
- **Cloudflare Free Tier:** Stay within strict per-request CPU budgets, no paid WAF/Rate Limiting rulesets, and `*.workers.dev` hosting (no zone-level Bot Fight Mode).
- **Public repository:** Design artifacts, examples, and tests must remain free of live account identifiers, personal emails, or secrets.
- **Non-destructive storage & isolation:** Migrations are idempotent and additive; existing `job_posts`, `user_lead_state`, and `user_lead_scores` rows remain intact.

## Goals / Non-Goals

**Goals:**
- Put pure URL, SSRF-host, and draft-validation helpers in `@doomscroll/shared` so Worker, web UI, scraper CLI, and unit tests reuse one source of truth.
- Enforce persistent D1-backed throttling across Worker isolates on authentication and bearer-token endpoints without extra paid services.
- Keep static asset security headers declarative (`apps/web/public/_headers`) and API headers centralized in `apps/worker`.
- Fail closed on missing critical secrets (`BYOK_ENCRYPTION_KEY`, production Turnstile) instead of silently weakening guarantees.

**Non-Goals:**
- Adding zone-level Cloudflare WAF, Access, or custom domains.
- Implementing automatic background key-rotation jobs (versioned ciphertext prefixes allow graceful lazy rotation later).
- Changing `apps/scraper`'s local `data/scraper.sqlite` schema or incremental `MAX(posted_at)` checkpoint flow.

## Decisions

### 1. Shared URL Safety & BYOK SSRF Guards (`packages/shared`)
- Add `toSafeHttpUrl(raw: string): string | null` in `@doomscroll/shared`:
  - Uses `new URL(raw.trim())`, allows only `protocol === 'http:' || protocol === 'https:'`, returns `parsed.toString()` or `null`.
  - Reuse across: `canonicalizeThreadUrl`, `apps/worker/src/ingest.ts` (`url`, `links`, `mediaUrls`), and all frontend external link/`window.open` sinks (`LeadDrawer`, `LeadFeed`, `LeadTable`, `TrackerView`, `LinkedText`).
- Add `validatePublicHttpsEndpoint(raw: string)` in `@doomscroll/shared` for BYOK API URLs and `validateRemoteHttpsUrl(raw: string, opts?: { allowLocalhost?: boolean })` for scraper CLI URLs:
  - Requires `https:` (or `http:` only for `localhost`/`127.0.0.1`/`[::1]` when `allowLocalhost: true`).
  - Rejects embedded credentials (`username`/`password`), IP literals (IPv4 and bracketed IPv6, including decimal/octal/hex obfuscated forms), `localhost`, `.local`, `.internal`, `.localhost`, `*.workers.dev`, and cloud metadata hostnames (`metadata.google.internal`).
- In `apps/worker/src/ai.ts` (`callByokLlm`):
  - Re-validate stored `byok_api_url` right before `fetch` (defense-in-depth against DB drift).
  - Pass `redirect: 'error'`, `signal: AbortSignal.timeout(15_000)`, and read response body as a stream/text capped at 256 KB before `JSON.parse`.
- **Why over strict provider allowlist:** User chose open compatibility with any legitimate public HTTPS OpenAI-compatible provider while eliminating plaintext HTTP, internal/reserved hosts, redirect credential leaks, and hanging connections.

### 2. Persistent Rate Limiting & Fail-Closed Turnstile (`apps/worker`)
- Add `apps/worker/migrations/0002_security_hardening.sql` with:
  - Better Auth's `rateLimit` table (`"id" text PRIMARY KEY`, `"key" text NOT NULL UNIQUE`, `"count" integer NOT NULL`, `"lastRequest" integer NOT NULL`).
  - A generic fixed-window table `api_rate_limits` (`key text PRIMARY KEY`, `window_start integer NOT NULL`, `count integer NOT NULL`) for throttling `POST /api/admin/users` and `POST /api/ingest` (keyed by `route:cf-connecting-ip`).
- In `apps/worker/src/auth.ts`:
  - Configure `rateLimit: { enabled: true, storage: 'database', window: 60, max: 60, customRules: { '/sign-in/email': { window: 60, max: 5 }, '/sign-up/email': { window: 300, max: 3 } } }`.
  - Configure `advanced.ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] }` so rate limits cannot be spoofed via `x-forwarded-for`.
  - Keep `verifyTurnstileToken` skipping external verification **only** when `!env.BETTER_AUTH_URL.startsWith('https://') && !isPublicSignupEnabled(env)` (local HTTP dev); otherwise fail closed with HTTP `503`/`403` when `TURNSTILE_SECRET_KEY` is unset.
- **Alternative considered:** Isolate-local in-memory `Map` — rejected because Workers edge isolates do not share memory, making brute-force throttling trivial to bypass.

### 3. Security Headers (`apps/web/public/_headers` + Worker helper)
- Centralize API headers in a `withSecurityHeaders(response)` helper in `apps/worker/src/index.ts` applied to **all** `/api/*` responses (including Better Auth responses and errors):
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- Add `apps/web/public/_headers` for static SPA assets served by Cloudflare Workers Assets:
  - `/*` with `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and a CSP covering `'self'`, `https://challenges.cloudflare.com` (script/frame/connect), `img-src 'self' https: data:`, `style-src 'self' 'unsafe-inline'`, `worker-src 'self' blob:` (for `pdfjs-dist`), `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`.
- Verify `pdfjs-dist` worker loading and Turnstile widget rendering with CSP active during testing before production rollout.

### 4. Versioned BYOK Encryption with User AAD (`apps/worker/src/crypto.ts`)
- Remove fallback to `env.BETTER_AUTH_SECRET` in both `index.ts` and `ai.ts`. Missing `BYOK_ENCRYPTION_KEY` returns HTTP `503` on BYOK save/use.
- Update `encryptSecret(plaintext, secretSeed, aad?)` to emit `v1.<iv_b64>.<ct_b64>` using `AES-GCM` with `additionalData = TextEncoder().encode(aad)` (`user.id`).
- Update `decryptSecret(payload, secretSeed, aad?)` to accept `v1.` (with AAD) and keep a read-only legacy 2-part fallback (without AAD) only if ever encountered; any malformed or wrong-user payload fails decryption cleanly.

### 5. SQL-Side `/api/stats`, Safe Bulk Dismiss & Field Limits
- Refactor `GET /api/stats` to run SQL aggregate queries (`COUNT(*)`, `SUM(CASE ...)`, `AVG(...)`) for totals/status/work-mode/location-tier/averages plus compact `json_each` facet queries (or bounded JSON-only column reads excluding `raw_text`, `thread_parts_json`, etc.).
- Wait: SQLite/D1 supports `json_extract` and `json_each`; verify compatibility in `worker-schema` / local test using Node's `node:sqlite` (since D1 is SQLite-based).
- In `POST /api/leads/bulk-dismiss`:
  - Filter `body.ids` to positive safe integers (`Number.isInteger(n) && n > 0`).
  - Only insert/update rows that actually exist in `job_posts` (using `INSERT INTO user_lead_state ... SELECT ?, id, 'dismissed', '', ? FROM job_posts WHERE id = ? AND dataset = ? ON CONFLICT(user_id, job_post_id) DO UPDATE SET status = 'dismissed', updated_at = excluded.updated_at WHERE user_lead_state.status = 'new'`).
- Enforce explicit max lengths:
  - `notes`: 4,000 chars; `dm_draft`: 4,000 chars; `email_subject_draft`: 300 chars; `email_body_draft`: 8,000 chars.
  - Ingest per-post: `rawText <= 16_000`, `threadParts.length <= 20` (each `<= 8_000`), `links.length <= 30`, `mediaUrls.length <= 20`.

### 6. Observability, CV Magic Bytes, Account Deletion & Draft Guardrails
- `apps/worker/cloudflare.config.ts`: Set `observability.redact_query_string: true` (and `head_sampling_rate: 0.25` for traces if desired, keeping error logs intact). Note disabling `previews_enabled` on the Worker subdomain via `cf` CLI / dashboard during rollout.
- `POST /api/cv`: Read first 5 bytes of the uploaded file buffer; require `%PDF-` (`0x25 0x50 0x44 0x46 0x2D`) for `.pdf` and ZIP signature `PK\x03\x04` (`0x50 0x4B 0x03 0x04`) for `.docx`.
- `DELETE /api/account`: Append expired `Set-Cookie` headers matching Better Auth's session cookie name(s) (`better-auth.session_token` and `__Secure-better-auth.session_token`) with `Max-Age=0; HttpOnly; SameSite=Lax; Path=/` (`; Secure` on HTTPS).
- `validateGeneratedDraft` in `packages/shared/src/dm.ts`:
  - Expand phone detection regex to catch general international formats (`+\d{1,3}[\s.-]?(?:\d[\s.-]?){7,13}`) in addition to Indonesian `08...`.
  - Extract URLs present in the generated draft and reject if any URL is not present in the allowed set (`requiredUrls`, `baseDraft`, `lead.url`, `lead.links`, and URLs appearing in `lead.rawText`/`threadParts`).
- `apps/scraper/src/cli.ts` (`cloud:create-user`): Reject non-localhost `http://` URLs, support hidden interactive prompt or `NEW_USER_PASSWORD` env var, and print a warning if `--password` is passed via argv. `apps/scraper/src/ingest-client.ts`: enforce HTTPS for non-localhost `CLOUD_INGEST_URL`.
- `scripts/register-task.ps1`: Pass `node.exe` directly with properly quoted argument string instead of routing through `cmd.exe /c` when possible, or validate/escape path characters carefully if keeping log redirection via PowerShell.

## Risks / Trade-offs

- **[Risk] Strict CSP breaks `pdfjs-dist` worker or Turnstile widget** → Keep `worker-src 'self' blob:` and `challenges.cloudflare.com` directives explicitly listed; smoke-test CV upload/parse and login Turnstile before deploying.
- **[Risk] Failing closed on Turnstile in prod blocks login until widget keys are set** → Deploy sequence MUST provision the free Turnstile widget and set `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` secrets *before* or simultaneously with deploying the fail-closed auth code.
- **[Risk] D1 `rateLimit` writes add small D1 write quota usage on auth/token attempts** → Gate only auth mutations (`/sign-in/email`, `/sign-up/email`) and unauthorized token failures/attempts on `/api/admin/users` and `/api/ingest`, keeping normal authenticated reads zero-overhead.
- **[Risk] `json_each` facet query performance on large D1 tables** → Verify SQLite query plans and keep a `LIMIT` / indexed `WHERE jp.dataset = ?`; D1 Free Tier easily handles thousands of rows with lightweight SQL aggregation vs. parsing full text rows in JS.

## Migration Plan

1. Apply D1 migration `0002_security_hardening.sql` (idempotent `CREATE TABLE IF NOT EXISTS` statements).
2. Provision a free Cloudflare Turnstile widget for the production `*.workers.dev` hostname and set `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` secrets on the Worker.
3. Verify `BYOK_ENCRYPTION_KEY` is present in Worker secrets (already verified distinct from `BETTER_AUTH_SECRET`).
4. Disable `previews_enabled` on the Worker subdomain if preview URLs are unused.
5. Build, run full unit test suite, deploy `@doomscroll/worker` + static assets, and verify live headers + Turnstile + `/api/meta` + `429` throttling behavior.
6. **Rollback:** Revert Worker deployment to previous version; `0002_security_hardening.sql` tables are additive and safe to leave in place.
