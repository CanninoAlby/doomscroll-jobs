# Design

## Overview

Reorganize DoomScroll Jobs into a single npm-workspaces monorepo that cleanly separates the user-facing cloud app, shared domain core, and standalone Playwright scraper while retiring the legacy single-user local web app.

```text
doomscroll-jobs/
├── package.json              # npm workspaces root + orchestration scripts
├── package-lock.json         # single consolidated lockfile
├── tsconfig.base.json        # shared strict TS defaults
├── config/                   # gitignored personal configs + tracked *.example.json (stays at root)
├── data/                     # gitignored browser-profile, scraper.sqlite, backup leads.sqlite (stays at root)
├── logs/                     # gitignored scrape logs (stays at root)
├── scripts/
│   └── register-task.ps1     # invokes apps/scraper/dist/cli.js with repo-root cwd
├── fixtures/
│   └── pinned-eval.json      # sanitized test fixture (shared scorer regression tests)
├── openspec/
├── packages/
│   └── shared/               # @doomscroll/shared (pure, runtime-agnostic TS)
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── types.ts
│           ├── role-families.ts
│           ├── extractor.ts
│           ├── scorer.ts
│           ├── dedupe.ts
│           ├── dm.ts
│           └── settings-validators.ts
├── apps/
│   ├── web/                  # @doomscroll/web (React + Vite + Tailwind, cloud-only)
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vite.config.ts
│   │   └── src/
│   ├── worker/               # @doomscroll/worker (Cloudflare Worker + Static Assets + D1 + AI)
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vite.config.ts    # publicDir: '../web/dist'
│   │   ├── cloudflare.config.ts
│   │   ├── migrations/0001_init.sql
│   │   └── src/
│   └── scraper/              # @doomscroll/scraper (Playwright collector + admin CLI)
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── cli.ts
│           ├── config.ts     # resolves config/, data/, logs/, .env from repo root
│           ├── buffer-db.ts  # minimal data/scraper.sqlite (collected_posts + scrape_runs)
│           ├── ingest-client.ts
│           └── scraper/
│               ├── account-parser.ts
│               ├── account-runner.ts
│               ├── browser.ts
│               ├── parser.ts
│               ├── runner.ts
│               └── scroll-guard.ts
└── tests/                    # workspace unit & schema tests (run via root npm test)
```

## Key Decisions

### 1. Single source of truth via `@doomscroll/shared`
- Move `src/shared/*` into `packages/shared/src/*` with explicit package `exports` pointing to TypeScript source (or built `.js`/`.d.ts` — prefer shipping built `dist/` with `types` or Vite/Node resolution cleanly tested across all 3 consumers: Node ESM in `apps/scraper` & `tests/`, Vite bundler in `apps/web`, and `@cloudflare/vite-plugin` in `apps/worker`).
  - **Recommended export strategy**: compile `packages/shared` to `dist/` with declaration files (`tsc -p packages/shared/tsconfig.json`) so Node 24 (`apps/scraper` and `node --test`) imports real ESM `.js` without runtime TS loaders, while Vite (`apps/web`, `apps/worker`) can resolve `@doomscroll/shared` via package `exports` (`"types"`, `"import"`). Keep `packages/shared/src/dedupe.ts` using Web Crypto (`crypto.subtle`) so it remains runtime-agnostic across Cloudflare Workers and Node.
- Replace `dashboard/src/types.ts` with direct imports/re-exports from `@doomscroll/shared`, eliminating manual contract mirroring. Any web-UI-only filter/view types remain small and local inside `apps/web/src/ui-types.ts` (or `types.ts` extending `@doomscroll/shared`).

### 2. Retiring the local single-user web app cleanly
Remove:
- Server & local-only modules: `src/server.ts`, `src/db.ts`, `src/digest.ts`, `src/feedback.ts`, `src/llm.ts`, `src/settings.ts`, `src/scraper/dm-browser.ts`, `src/scraper/job-manager.ts`, and thin root re-export shims (`src/dedupe.ts`, `src/dm.ts`, `src/extractor.ts`, `src/scorer.ts`, `src/types.ts`).
- CLI subcommands: `serve`, `probe-dm`, `rescore`, `dedupe`, `list`, `digest`, `feedback`. Retain only: `login`, `probe`, `scrape`, `scrape:push`, `cloud:create-user`.
- Frontend local-only files & branches: `SettingsView.tsx`, `ScrapeModal.tsx`, `components/settings/*`, local-mode fallback in `api.ts`, and `mode === 'local'` / `localScrapeControl` / `dmBrowserPrefill` conditional rendering in `App.tsx`, `LeadDrawer.tsx`, `Sidebar.tsx`, and `TrackerView.tsx`.
  - Keep `LeadDrawer` expanded modal state strictly per-post (no `localStorage`, reset on lead switch/close).
  - Keep `AuthGate.tsx`, `OnboardingWizard.tsx`, `CloudSettingsView.tsx`, `utils/cvExtract.ts` (dynamically imported `pdfjs-dist`/`mammoth` so Feed bundle stays lean on Cloudflare Free Tier).

### 3. Minimal scraper buffer (`data/scraper.sqlite`)
Replace the legacy single-user `leads` schema for the scraper with two minimal tables in `data/scraper.sqlite`:

```sql
CREATE TABLE IF NOT EXISTS collected_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset TEXT NOT NULL CHECK (dataset IN ('search', 'accounts')),
  canonical_url TEXT NOT NULL,
  url TEXT NOT NULL,
  author TEXT NOT NULL,
  raw_text TEXT NOT NULL,
  thread_parts_json TEXT NOT NULL DEFAULT '[]',
  links_json TEXT NOT NULL DEFAULT '[]',
  media_urls_json TEXT NOT NULL DEFAULT '[]',
  tag TEXT,
  posted_at TEXT,
  source_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  pushed_at TEXT,
  UNIQUE(dataset, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_collected_dataset_posted
  ON collected_posts(dataset, posted_at DESC);

CREATE INDEX IF NOT EXISTS idx_collected_dataset_pending
  ON collected_posts(dataset, pushed_at);

CREATE TABLE IF NOT EXISTS scrape_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset TEXT NOT NULL CHECK (dataset IN ('search', 'accounts')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  sources_scanned INTEGER NOT NULL DEFAULT 0,
  posts_seen INTEGER NOT NULL DEFAULT 0,
  posts_new INTEGER NOT NULL DEFAULT 0,
  posts_updated INTEGER NOT NULL DEFAULT 0,
  posts_pushed INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS cutoff_seeds (
  dataset TEXT NOT NULL CHECK (dataset IN ('search', 'accounts')),
  source_key TEXT NOT NULL,
  max_posted_at TEXT NOT NULL,
  PRIMARY KEY (dataset, source_key)
);
```

- **Neutral collection**: `runner.ts` and `account-runner.ts` stop calling single-user `evaluatePost`, `writeDigests`, and `enrichWithLlm`. They parse cards, deduplicate by `(dataset, canonical_url)` / `content_hash`, store neutral posts in `collected_posts` (`pushed_at = NULL`), and preserve human-in-the-loop pause on login/CAPTCHA.
- **Retry-safe push**: `scrape:push` reads rows with `pushed_at IS NULL` (plus optional `--from-db` / `--all` / `--limit` flags for re-pushing), sends chunks via `ingest-client.ts`, and marks `pushed_at = NOW()` **only** for batches that return HTTP `2xx`. Transient errors leave `pushed_at` NULL so the next run retries automatically.
- **Incremental cutoffs**: `getLatestPostedAt(dataset, sourceKey)` returns `MAX(posted_at)` across `collected_posts` and `cutoff_seeds` (minus 12h safety overlap in the runner).
- **Non-destructive legacy seed**: On first open of a brand-new `data/scraper.sqlite` (when `collected_posts` and `cutoff_seeds` are empty) and if `data/leads.sqlite` exists, open `data/leads.sqlite` **read-only**, read `MAX(posted_at)` per `(dataset, source_id)` (using `json_each(source_ids_json)` or fallback per-dataset max), insert into `cutoff_seeds`, and close `data/leads.sqlite` untouched.

### 4. Repo-root runtime state resolution
`apps/scraper/src/config.ts` resolves the workspace root by walking up to the directory containing `package.json` with `"workspaces"` (or `DOOMSCROLL_ROOT` override for tests), keeping:
- `data/browser-profile`
- `data/scraper.sqlite` (and untouched backup `data/leads.sqlite`)
- `config/*.json` + `config/*.example.json`
- `logs/`
- `.env`

`scripts/register-task.ps1` updates `$CliScript` to `apps\scraper\dist\cli.js` while keeping `-WorkingDirectory $RepoRoot`.

### 5. Build, dev & deploy parity
Root `package.json` scripts:
- `build:shared`: `npm -w @doomscroll/shared run build`
- `build:web`: `npm -w @doomscroll/web run build`
- `build:scraper`: `npm -w @doomscroll/scraper run build`
- `build:worker`: `npm -w @doomscroll/worker run build`
- `build`: runs `build:shared`, then `build:scraper` + `build:web`, then `build:worker`
- `test`: compiles `@doomscroll/shared`, `@doomscroll/scraper`, and tests, then runs `node --test` against the explicit test file list
- `login`, `probe`, `scrape`, `scrape:push`, `cloud:create-user`: invoke `node apps/scraper/dist/cli.js <cmd>`
- `dev:worker`, `deploy:worker`: forward to `npm -w @doomscroll/worker run dev|deploy`

`apps/worker/vite.config.ts` sets `publicDir: '../web/dist'` so Cloudflare Static Assets bundle the freshly built `apps/web` output seamlessly without changing Cloudflare Worker bindings or Free Tier limits.

### 6. Risks & Mitigations
- **Workspace hoisting vs `@cloudflare/vite-plugin` / `better-auth` / `vite` versions**: Root currently uses Vite 7 in `dashboard/` and Vite 8 in `worker/`. Keeping explicit version ranges inside `apps/web/package.json` and `apps/worker/package.json` lets npm nest conflicting major versions safely inside `apps/*/node_modules` where needed. Verify both `npm -w @doomscroll/web run build` and `npm -w @doomscroll/worker run build` cleanly.
- **Losing `data/browser-profile` login session**: Never move `data/`; verify `apps/scraper` resolves `data/browser-profile` at repo root before running any Playwright command.
- **Accidental mutation of `data/leads.sqlite`**: Open legacy DB with `{ readOnly: true }` (or guard with `fs.existsSync` + read-only query) and add a unit test verifying the file checksum/contents never change during seeding.
- **Public repo leak check**: Verify `git status` after refactor stages zero gitignored files (`data/`, `logs/`, `digests/`, `.env`, `GEMINI.md`, `config/*.json`, `config/*.local.json`, `apps/worker/.dev.vars*`).
