# Proposal

## Why

DoomScroll Jobs has transitioned from a single-user local app into a multi-user Cloudflare web app powered by a decoupled scraper runner. Keeping the retired local web server, DM browser automation, dual-mode dashboard UI, three separate lockfiles, and duplicated type definitions in a flat layout creates unnecessary maintenance overhead and coupling. Reorganizing into npm workspaces (`packages/shared`, `apps/web`, `apps/worker`, `apps/scraper`) while retiring the local single-user web app gives each runtime a clear boundary while keeping shared domain logic strictly in sync inside one repo.

## What Changes

### In Scope
- **npm workspaces monorepo layout**: Convert the root `package.json` into an npm workspace managing:
  - `packages/shared` (`@doomscroll/shared`): runtime-agnostic types, role families, extractor, scorer, dedupe, DM template/warning helpers, and settings validators (single source of truth; eliminates manual `dashboard/src/types.ts` mirroring).
  - `apps/web`: React + Vite + Tailwind user-facing frontend (moved from `dashboard/`), cloud-only (local mode removed).
  - `apps/worker`: Cloudflare Worker + Static Assets + D1 + Workers AI backend (moved from `worker/`), importing `@doomscroll/shared` instead of `../../src/shared/*`.
  - `apps/scraper`: Standalone Playwright collector & admin CLI (moved from `src/scraper/*`, `src/cli.ts`, `src/config.ts`, `src/ingest-client.ts`), keeping only collector/admin commands (`login`, `probe`, `scrape`, `scrape:push`, `cloud:create-user`).
- **Retire local single-user web app & CLI commands (BREAKING for local single-user users)**:
  - Remove `src/server.ts`, `src/db.ts` (full triage/scoring local DB), `src/digest.ts`, `src/feedback.ts`, `src/llm.ts`, `src/settings.ts`, `src/scraper/dm-browser.ts`, `src/scraper/job-manager.ts`, and local CLI subcommands (`serve`, `probe-dm`, `rescore`, `dedupe`, `list`, `digest`, `feedback`).
  - Remove local-mode UI and API branches from `apps/web` (`SettingsView.tsx`, `ScrapeModal.tsx`, `components/settings/*`, local fallback in `api.ts`).
- **Minimal local scraper buffer (`data/scraper.sqlite`)**:
  - Replace the scraper's dependency on the full single-user `leads` schema with a minimal `collected_posts` + `scrape_runs` SQLite buffer for retry-safe pushing and `MAX(posted_at)` incremental cutoffs (with a 12h safety overlap), isolated by `dataset` (`search` vs `accounts`).
  - One-time non-destructive seed: if legacy `data/leads.sqlite` exists when `data/scraper.sqlite` is initialized empty, copy per-dataset `MAX(posted_at)` cutoff metadata / seed cursor references without modifying or deleting `data/leads.sqlite`.
- **Root-relative runtime state & Task Scheduler update**:
  - Keep `data/`, `logs/`, `config/`, and `.env` at the repo root so existing logged-in browser profiles, local configs, and `.env` continue working without moving sensitive/gitignored files.
  - Update `scripts/register-task.ps1` to invoke the relocated `apps/scraper` CLI entrypoint with repo-root working directory.
- **Documentation & tests**:
  - Re-home and update tests to match the workspace packages (drop obsolete local-app-only tests where removed, keep shared/ingest/role-families/dedupe/dm/worker-schema/buffer tests), register all active tests in root `package.json`.
  - Update `README.md` to reflect the monorepo layout, cloud-only user app, and standalone `apps/scraper` workflow.

### Out of Scope
- Splitting into multiple Git repositories (single monorepo retained).
- Adding new user-facing features, changing Cloudflare D1 schema (`worker/migrations/0001_init.sql`), or modifying scoring weights/formulas.
- Moving gitignored runtime directories (`data/`, `logs/`, `config/`, `.env`) out of the repo root.
- Deleting or rewriting the user's existing `data/leads.sqlite` or `data/browser-profile`.
- Changing auth providers, Turnstile, Workers AI quotas, or BYOK behavior.

### Schema & Config Impact
- **Cloudflare D1 (`apps/worker/migrations/0001_init.sql`)**: **No schema changes.** Existing production D1 tables remain untouched.
- **Local SQLite**: Introduces a new minimal scraper buffer DB at `data/scraper.sqlite` (`collected_posts`, `scrape_runs`). Legacy `data/leads.sqlite` is left untouched on disk as a backup.
- **Config schemas**: No new required secrets or fields. Existing `config/*.example.json` templates stay at repo root; unused local-web-app-only notes/docs may be trimmed in `README.md` without modifying any gitignored `config/*.json` files.

## Capabilities

### New Capabilities
*(None — this refactor consolidates existing capabilities into workspaces and removes the retired local single-user mode.)*

### Modified Capabilities
- `shared-job-pool`: Updates the `Decoupled local scraper push` requirement so the scraper persists raw/neutral posts into a minimal retry-safe local buffer (`data/scraper.sqlite`) with `MAX(posted_at)` incremental cutoffs rather than depending on the retired single-user local leads DB and DM browser lock.
- `cloud-ai-drafting-outreach`: Updates the `Web-native human-in-the-loop outreach` requirement to reflect that web-native outreach is the only supported application mode (removing local-mode conditional wording for headed-browser DM pre-fill).

## Impact

- **Moved/refactored code**: `src/shared/*` → `packages/shared/src/*`, `dashboard/*` → `apps/web/*`, `worker/*` → `apps/worker/*`, `src/scraper/*` + `src/cli.ts` + `src/config.ts` + `src/ingest-client.ts` → `apps/scraper/src/*`.
- **Removed code**: Local single-user server (`src/server.ts`), local DM browser automation (`src/scraper/dm-browser.ts`), scrape job manager (`src/scraper/job-manager.ts`), local digest/feedback/LLM/settings modules, and `dashboard/` local-mode components (`SettingsView.tsx`, `ScrapeModal.tsx`, `components/settings/*`).
- **Build & lockfiles**: Consolidates 3 `package-lock.json` files into a single root npm workspaces lockfile; root scripts (`build`, `test`, `login`, `probe`, `scrape`, `scrape:push`, `cloud:create-user`, `deploy`) orchestrate workspace packages.
- **Compatibility**: Preserves public repo safety (zero personal/config/secret files moved or committed) and keeps `scripts/register-task.ps1` targeting repo root.
