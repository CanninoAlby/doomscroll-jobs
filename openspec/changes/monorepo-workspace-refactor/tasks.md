# Tasks

## 1. Workspace Root & `@doomscroll/shared`

- [ ] 1.1 Add `tsconfig.base.json` and convert root `package.json` to npm workspaces (`["packages/*", "apps/*"]`), then move `src/shared/*` into `packages/shared/src/*` with `packages/shared/package.json` (`@doomscroll/shared`), `tsconfig.json`, and `src/index.ts` exporting runtime-agnostic ESM + `.d.ts`; verify `npm install` and `npm -w @doomscroll/shared run build` succeed cleanly.
- [ ] 1.2 Migrate shared pure unit tests (`dedupe`, `dm`, `role-families`, `scorer`, `settings-validators`) to import from `@doomscroll/shared` (updating `fixtures/pinned-eval.json` path resolution if needed) and verify `npm test` runs and passes them.

## 2. Standalone Collector (`apps/scraper`) & Minimal Buffer DB

- [ ] 2.1 Create `apps/scraper/` workspace package (`@doomscroll/scraper`) moving `src/cli.ts`, `src/config.ts`, `src/ingest-client.ts`, and `src/scraper/{account-parser,account-runner,browser,parser,runner,scroll-guard}.ts`; update `config.ts` to resolve `data/`, `logs/`, `config/`, and `.env` from the workspace root (with `DOOMSCROLL_ROOT` override for tests) and verify `apps/scraper` resolves root paths accurately.
- [ ] 2.2 Implement `apps/scraper/src/buffer-db.ts` (`data/scraper.sqlite` with `collected_posts`, `scrape_runs`, and `cutoff_seeds`), including idempotent schema setup, dataset isolation (`search` vs `accounts`), `pushed_at` retry tracking, `MAX(posted_at)` lookup across `collected_posts` + `cutoff_seeds`, and one-time read-only cutoff seeding from legacy `data/leads.sqlite` if present; add `tests/buffer-db.test.ts` verifying non-destructive seeding (legacy file unchanged), dataset isolation, and pending/pushed retry transitions, register it in root `package.json`'s `"test"` script, and verify it passes.
- [ ] 2.3 Refactor `apps/scraper/src/scraper/runner.ts`, `account-runner.ts`, and `apps/scraper/src/cli.ts` to collect posts neutrally into `buffer-db.ts` (dropping `evaluatePost`, `writeDigests`, `enrichWithLlm`, and `isDmBrowserOpen()` lock), push only pending batches in `scrape:push` (marking `pushed_at` only after HTTP `2xx`), and retain only `login`, `probe`, `scrape`, `scrape:push`, and `cloud:create-user` CLI commands; verify `tests/ingest-client.test.ts`, `tests/accounts.test.ts` (updated for neutral collector), and `npm -w @doomscroll/scraper run build` pass.
- [ ] 2.4 Update `scripts/register-task.ps1` to invoke `apps\scraper\dist\cli.js` with `-WorkingDirectory $RepoRoot` and verify syntax cleanly with PowerShell parser check (`[System.Management.Automation.Language.Parser]::ParseFile`).

## 3. Cloud Backend (`apps/worker`)

- [ ] 3.1 Move `worker/` to `apps/worker/` (`@doomscroll/worker`), replace `../../src/shared/*` imports with `@doomscroll/shared`, update `apps/worker/vite.config.ts` (`publicDir: '../web/dist'`), preserve `.gitignore` rules for `apps/worker/.dev.vars*` and `.cloudflare/`, and keep `migrations/0001_init.sql` unchanged; verify `npm -w @doomscroll/worker run typecheck` and `tests/worker-schema.test.ts` (updated migration path + `@doomscroll/shared` imports) pass.

## 4. Cloud-Only Frontend (`apps/web`)

- [ ] 4.1 Move `dashboard/` to `apps/web/` (`@doomscroll/web`), replace manually mirrored `src/types.ts` with imports/re-exports from `@doomscroll/shared` (keeping only UI-local helper types in `apps/web`), and verify `tsc --noEmit` resolves shared types cleanly.
- [ ] 4.2 Remove retired local-mode UI and API branches (`SettingsView.tsx`, `ScrapeModal.tsx`, `components/settings/*`, local fallback in `api.ts`, and `localScrapeControl` / `dmBrowserPrefill` / `mode === 'local'` branches in `App.tsx`, `LeadDrawer.tsx`, `Sidebar.tsx`, and `TrackerView.tsx`) while preserving per-post `LeadDrawer` expanded state (no `localStorage`), code-split CV extraction (`pdfjs-dist`/`mammoth`), and web-native Easy Apply actions; verify `npm -w @doomscroll/web run build` succeeds without local-mode references.

## 5. Legacy Cleanup, Lockfile Consolidation & Documentation

- [ ] 5.1 Remove retired root legacy files (`src/server.ts`, `src/db.ts`, `src/digest.ts`, `src/feedback.ts`, `src/llm.ts`, `src/settings.ts`, `src/scraper/dm-browser.ts`, `src/scraper/job-manager.ts`, root `src/` re-export shims, and obsolete `dashboard/` & `worker/` directories/lockfiles after confirming all imports are migrated) and run `npm install` at root so a single consolidated `package-lock.json` covers all workspaces; verify no stray nested `package-lock.json` files remain.
- [ ] 5.2 Update root `package.json` scripts (`build`, `build:shared`, `build:web`, `build:scraper`, `build:worker`, `test`, `login`, `probe`, `scrape`, `scrape:push`, `cloud:create-user`, `dev:worker`, `deploy:worker`), update `.gitignore` paths for `apps/web/dist`, `apps/scraper/dist`, `apps/worker/.dev.vars*`, and `packages/shared/dist`, and update `README.md` to document the monorepo layout, cloud-only user app, and standalone `apps/scraper` workflow (leaving `config/*.example.json` intact).

## 6. Integration Verification

- [ ] 6.1 Run full `npm run build` (shared, web, scraper, worker) and `npm test`, confirm zero broken imports or failing tests, verify `apps/worker` bundles `apps/web/dist` cleanly via `npm -w @doomscroll/worker run build`, and confirm `node apps/scraper/dist/cli.js help` prints only the retained collector/admin commands and resolves root `data/`/`config/`.
- [ ] 6.2 Verify `git status` confirms no gitignored, personal, or secret files (`data/`, `logs/`, `digests/`, `.env`, `GEMINI.md`, `config/*.json`, `config/*.local.json`, `apps/worker/.dev.vars*`) are staged and legacy `data/leads.sqlite` and `data/browser-profile` remain untouched on disk.

## Workflow follow-up

- After implementation and verification pass, archive `monorepo-workspace-refactor` (`openspec-archive-change`) to merge the delta specs into `openspec/specs/shared-job-pool/spec.md` and `openspec/specs/cloud-ai-drafting-outreach/spec.md`.
- Commit and push to `origin main` after confirming clean `git status`.
