# User Guide

A simple walkthrough for running **Thread Scrapper** with your own profile and Threads account.

## 1. Prerequisites
- **Node.js 24+** (uses built-in `node:sqlite`, no native C++ build tools needed)
- **Playwright Chromium** (installed during setup below)
- *(Optional)* **OpenCode CLI** if you want free LLM-assisted DM/email drafts and `Classify LLM` enrichment

## 2. First-Time Setup

```powershell
# 1. Install dependencies & Chromium
npm install
npm --prefix dashboard install
npx playwright install chromium

# 2. Create your local (gitignored) config files from the templates
Copy-Item config\dm-profile.example.json config\dm-profile.local.json
Copy-Item config\profile.example.json config\profile.json
Copy-Item config\scoring.example.json config\scoring.json
Copy-Item config\sources.example.json config\sources.json
Copy-Item config\accounts.example.json config\accounts.json
Copy-Item .env.example .env

# 3. Build & verify tests pass
npm run build
npm test
```

### What to edit in `config/`
- **`config/profile.json`** — your home city, preferred/domestic cities, years of experience, education/GPA, languages, and core/secondary/gap skills.
- **`config/dm-profile.local.json`** — your name, email, LinkedIn, GitHub, CV link, headline, education/experience lines, primary stack, `cvFactSheet` (used by LLM drafts to avoid hallucinating), and optional `angleHighlights`.
- **`config/sources.json`** — search queries, tags, scroll/stop limits, and pacing delays.
- **`config/accounts.json`** — curated hiring account handles (`enabled: true/false`) and discovery rules (`minFollowers`, `minJobPostRatio`, `queries`, `hiringBioKeywords`).
- **`config/scoring.json`** — role regex patterns, `Pin Match` / `CV Fit` weights, and hard exclusion rules.

> All files above (except `*.example.json`) are gitignored automatically so your personal details stay on your machine.

## 3. Log In Once & Launch

```powershell
# Opens Chromium using a dedicated profile at data/browser-profile/
npm run login

# Start the API + dashboard at http://127.0.0.1:4173
npm run serve
```

Log in to Threads manually in the Chromium window that opens (including 2FA or SSO if your account uses Instagram/Facebook login). Return to the terminal and press **Enter** once your feed loads.

## 4. Two Separate Workflows

Switch tabs in the top bar — each tab has its own table rows, KPIs, run history, deduplication, and digest export (`digests/digest-latest.*` vs `digests/digest-accounts-latest.*`).

### A. Search / Tags Tab
1. Click **Run Scrape**.
2. Choose which queries/tags to scan, adjust **Lookback Days** (default `30`), and keep **Since newest saved post** checked to only fetch posts newer than each source's newest saved `posted_at` (minus a 12h safety overlap). Uncheck it for a full `lookbackDays` sweep.
3. Click **Start Scrape** and watch live progress & logs.

### B. Curated Accounts Tab
1. Click **Fetch Job Posts**.
2. Manage your account list directly in the modal:
   - Add a handle manually (`@handle` + **Add**), toggle checkboxes, or remove accounts.
   - Or click **Find Hiring Accounts** — searches Threads' **Profiles** tab directly, checks each account against your rules (`>= 5,000` followers, hiring keyword, `>= 60%` job posts), and lists candidates with **Open**, **Approve**, and **Reject** buttons. *(Rejected rows can still be opened and manually approved.)*
3. Click **Fetch Job Posts** inside the modal. Every thread expands its full `1/N → 2/N` self-reply chain and saves attached poster images.

## 5. Reviewing, Cleaning & Applying

- **Triaging:** Click any row to open details. Pin, mark Applied, Dismiss, or add Notes. Use the sidebar filters (Status, Run, Work Mode, Location, Apply Channel, Tag, Feed, min scores, **Show excluded leads**, search). All filters persist in `localStorage`.
- **Expanding & Posters:**
  - Click the **Maximize** icon in the drawer header to open *that post* in a larger centered 2-column view (resets automatically when switching posts or closing).
  - Click any attached poster to open the full-screen **Lightbox** (`Zoom`/`Fit`, `ArrowLeft`/`ArrowRight`, `Esc` to close).
- **Multi-role posts:** Rows with `2+` roles show an `N roles` label under `CV Fit` and an isolated **Per-Role CV Fit Estimate** card inside the drawer so skills from unrelated roles don't bleed together.
- **Role extraction & cleanup buttons:**
  - **Classify LLM** — batched text-only pass that **only fills missing `roles`, `company`, and `summary`** (never removes or hides rows, protecting poster-only posts). Shows a live SSE progress bar.
  - **Rescore** — re-evaluates all saved posts against your current `config/*.json` rules (uses offline dictionary + structural fallback roles) and hides clearly unrelated `non-dev-only` posts (`excluded = 1`, never deleted — toggle **Show excluded leads** to inspect).
- **Easy Apply DM & Email Drafts:**
  - Pick language (**ID** / **EN**) and role, click **Generate** (template) or **LLM** (OpenCode). Drafts are validated to keep required links/email and block phone-number leaks.
  - **Open & Pre-fill** opens Threads/Instagram in Chromium and pre-fills the draft — it **never clicks Send** automatically.
  - For posts listing an email, **Email Application Draft** offers a one-click **Gmail** compose button (`target="_blank"`).

## 6. Safety & Concurrency
- **Run Scrape**, **Fetch Job Posts**, **Find Hiring Accounts**, **Fix Login**, and **Open & Pre-fill DM** all share one browser profile (`data/browser-profile/`), guarded by a lock so only one runs at a time.
- If Threads expires your session or shows a verification/CAPTCHA gate, runs pause cleanly (`paused_auth` / `paused_challenge`) — click **Fix Login** to complete it yourself in Chromium.

## 7. Quick Troubleshooting
- **Changes don't show up after updating code/config:** restart `npm run serve` and hard-refresh the browser (`Ctrl+Shift+R`).
- **Missing older posts on an account/source:** uncheck **Since newest saved post** before starting the scrape.
- **Posts still show `Unclassified`:** either the text has no role title (check attached posters in the Lightbox) or click **Classify LLM** to fill unstructured prose posts.
- **Accidental exclusion:** nothing is deleted from `data/leads.sqlite` — check **Show excluded leads** in the sidebar to inspect.
