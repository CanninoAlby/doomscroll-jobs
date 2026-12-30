# Proposal

## Why

DoomScroll Jobs is publicly hosted on Cloudflare Workers (`*.workers.dev`) with a public GitHub repository. While baseline SQL parameterization, tenant isolation, and dependency health are solid, hardening is needed across edge/auth controls, outbound BYOK fetches, input/URL validation, security headers, observability redaction, and scraper CLI transport so the deployment is resilient today (invite-only) and safe if public signup is enabled later on the Cloudflare Free Tier.

## What Changes

All three remediation batches are included in one phased change:

- **Batch 1 — Edge, Auth & Headers**
  - Add persistent D1-backed rate limiting to Better Auth using `cf-connecting-ip`, with tight per-path rules on email sign-in and sign-up, plus lightweight throttling on token-protected admin/ingest routes.
  - Require Turnstile verification to fail closed in production/public-signup deployments (and document provisioning a free Turnstile widget on the `*.workers.dev` host).
  - Restrict Worker subdomain preview URL exposure (`previews_enabled`) where not needed.
  - Enforce **BYOK SSRF protections**: **BREAKING** for any existing non-HTTPS BYOK URL — require `https://` only, reject loopback/private/local/reserved IP and hostname targets, disallow HTTP redirects, enforce request timeouts, and cap response body bytes.
  - Add HTTP security headers across both static SPA assets (`_headers`) and `/api/*` Worker responses (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
- **Batch 2 — Input Safety, Crypto & Observability**
  - Introduce a shared `toSafeHttpUrl` helper in `@doomscroll/shared`, enforce it on ingestion (`url`, `links`, `mediaUrls`), and apply it to all frontend `href` and `window.open` sinks with consistent `rel="noopener noreferrer"`.
  - Redact query strings in Worker observability config (`redact_query_string: true`) and tune sampling/trace persistence to avoid storing search terms or OAuth callback parameters verbatim.
  - Move `/api/stats` aggregation toward SQL-side/bounded evaluation to stay comfortably within Cloudflare Free Tier CPU limits as the shared pool grows.
  - Guard `POST /api/leads/bulk-dismiss` so it validates integer IDs and never overwrites `pinned` or `applied` rows; enforce max byte/length caps on `notes`, drafts, and per-post ingest payloads.
  - Remove the silent fallback from `BYOK_ENCRYPTION_KEY` to `BETTER_AUTH_SECRET` (fail closed with `503` if unset), add versioned ciphertext prefixes, and bind `user_id` as AES-GCM Additional Authenticated Data (AAD).
- **Batch 3 — Scraper CLI & Hygiene**
  - Require `https://` for non-localhost `CLOUD_INGEST_URL` and `CLOUD_ADMIN_URL` in the scraper CLI; avoid encouraging plaintext `--password` flags on argv (prefer masked prompt / env fallback and warn if passed directly).
  - Tighten `scripts/register-task.ps1` invocation escaping when registering Windows scheduled tasks.
  - Enhance LLM draft validation to flag unexpected newly injected URLs and broader international phone patterns.
  - Clear the browser session cookie on `DELETE /api/account`, validate PDF/DOCX magic bytes on `POST /api/cv`, and clean up the legacy auto-LLM `localStorage` key name.

### In Scope
- `apps/worker` (auth, rate limiting, crypto, headers, observability config, SSRF/validation guards, stats aggregation, CV magic bytes, account cookie clearing, idempotent D1 migration)
- `apps/web` (`_headers` static asset policy, safe URL helper usage on links/`window.open`, `rel="noopener noreferrer"`, legacy key cleanup)
- `packages/shared` (shared URL safety & BYOK endpoint validation helpers, draft URL/phone checks)
- `apps/scraper` and `scripts/register-task.ps1` (HTTPS transport enforcement, password handling, safer task registration)
- Automated unit tests covering the new pure validators and schema/security invariants

### Out of Scope
- Attaching a custom domain or configuring paid Cloudflare WAF/Bot rules (staying on `*.workers.dev` and Cloudflare Free Tier)
- Enabling `ALLOW_PUBLIC_SIGNUP=true` or provisioning R2 storage (deployment remains invite-only and D1 text-only for CVs)
- Changing core scoring formulas, dataset isolation semantics, or non-destructive merge guarantees
- Committing private audit notes or live account metadata into the public repository

## Capabilities

### New Capabilities
- `web-security-headers`: Enforces browser security headers across static SPA assets and API responses, validates external navigation URLs rendered by the UI, and protects request telemetry by redacting query strings in observability logs.

### Modified Capabilities
- `multi-user-auth`: Adds persistent D1-backed rate limiting keyed by `cf-connecting-ip`, fail-closed Turnstile verification in production/public-signup modes, and session-cookie clearing on self-serve account deletion.
- `cloud-ai-drafting-outreach`: Tightens BYOK endpoint validation to public `https://` URLs with redirect/timeout/size limits, removes encryption-key fallback to the auth secret with versioned user-bound AAD encryption, and expands draft output validation against unexpected URLs and broader phone formats.
- `shared-job-pool`: Adds `http:`/`https:` scheme validation and per-post size bounds during ingestion, requires HTTPS for non-localhost ingest/admin CLI endpoints, and hardens CLI credential handling and scheduled task registration.
- `per-user-scoring-feed`: Bounds `/api/stats` aggregation for Free Tier CPU safety, guards bulk-dismiss against overwriting `pinned`/`applied` leads or accepting invalid IDs, and caps mutable note/draft field lengths.
- `cv-onboarding`: Adds PDF/DOCX magic-byte verification on CV uploads alongside extension/MIME checks.

## Impact

- **D1 schema & migrations:** Adds a new idempotent migration (`apps/worker/migrations/0002_security_hardening.sql`) introducing Better Auth's `rateLimit` table and any supporting throttle index. Non-destructive; existing user/lead tables are untouched.
- **SQLite buffer schema:** Unchanged.
- **Gitignored config schemas (`config/*.json`):** Unchanged (no `config/*.example.json` updates required).
- **Environment variables / secrets:** No new mandatory secret names; `BYOK_ENCRYPTION_KEY` becomes strictly required for BYOK operations (no fallback to `BETTER_AUTH_SECRET`), and Turnstile keys (`TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`) become required when Turnstile is enforced in production/public-signup deployments.
- **Packages & tests:** Pure helpers live in `@doomscroll/shared`; new test files must be registered in the root `package.json` `"test"` script.
- **Cloudflare config:** Updates `apps/worker/cloudflare.config.ts` observability redaction and documents disabling `previews_enabled` on the Worker subdomain.
