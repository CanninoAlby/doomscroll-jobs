import type { AppPaths, LoadedConfigs } from '../config.js';
import type { LeadDatabase } from '../db.js';
import { runAccountDiscovery, runAccountsScrape } from './account-runner.js';
import { openPersistentBrowser } from './browser.js';
import { runScrape, type ScrapePhase, type ScrapeSummary } from './runner.js';

export type ProfileLockOwner = 'idle' | 'scraping' | 'login' | 'dm_prefill';
export type ScrapeJobMode = 'search' | 'accounts' | 'discover_accounts';

export interface ScrapeSnapshot {
  lockOwner: ProfileLockOwner;
  mode: ScrapeJobMode;
  phase: ScrapePhase;
  runId: number | null;
  sourceIndex: number;
  sourceTotal: number;
  sourceLabel: string | null;
  expandIndex: number;
  expandTotal: number;
  postsSeen: number;
  logs: string[];
  lastSummary: ScrapeSummary | null;
  cancelling: boolean;
}

type Subscriber = (snapshot: ScrapeSnapshot) => void;

const MAX_LOGS = 200;

export class ScrapeJobManager {
  private lockOwner: ProfileLockOwner = 'idle';
  private mode: ScrapeJobMode = 'search';
  private phase: ScrapePhase = 'idle';
  private runId: number | null = null;
  private sourceIndex = 0;
  private sourceTotal = 0;
  private sourceLabel: string | null = null;
  private expandIndex = 0;
  private expandTotal = 0;
  private postsSeen = 0;
  private logs: string[] = [];
  private lastSummary: ScrapeSummary | null = null;
  private abortController: AbortController | null = null;
  private cancelling = false;
  private subscribers = new Set<Subscriber>();

  getLockOwner(): ProfileLockOwner {
    return this.lockOwner;
  }

  isBusy(): boolean {
    return this.lockOwner === 'scraping' || this.lockOwner === 'login';
  }

  getSnapshot(): ScrapeSnapshot {
    return {
      lockOwner: this.lockOwner,
      mode: this.mode,
      phase: this.phase,
      runId: this.runId,
      sourceIndex: this.sourceIndex,
      sourceTotal: this.sourceTotal,
      sourceLabel: this.sourceLabel,
      expandIndex: this.expandIndex,
      expandTotal: this.expandTotal,
      postsSeen: this.postsSeen,
      logs: [...this.logs],
      lastSummary: this.lastSummary,
      cancelling: this.cancelling,
    };
  }

  subscribe(fn: Subscriber): () => void {
    this.subscribers.add(fn);
    fn(this.getSnapshot());
    return () => {
      this.subscribers.delete(fn);
    };
  }

  private broadcast(): void {
    const snap = this.getSnapshot();
    for (const fn of this.subscribers) {
      fn(snap);
    }
  }

  private pushLog(line: string): void {
    const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false });
    this.logs.push(`[${stamp}] ${line}`);
    if (this.logs.length > MAX_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_LOGS);
    }
  }

  startScrape(
    paths: AppPaths,
    configs: LoadedConfigs,
    db: LeadDatabase,
    options: {
      sourceIds?: string[];
      lookbackDays?: number;
      sinceLastScrape?: boolean;
      headless?: boolean;
    } = {}
  ): { ok: boolean; error?: string; snapshot: ScrapeSnapshot } {
    if (this.lockOwner !== 'idle') {
      return {
        ok: false,
        error: `Browser profile is currently busy (${this.lockOwner}). Close the active browser window or wait for the run to finish.`,
        snapshot: this.getSnapshot(),
      };
    }

    const total =
      options.sourceIds && options.sourceIds.length > 0
        ? options.sourceIds.length
        : configs.sources.sources.filter((s) => s.enabled).length;

    return this.launchJob('search', total, 'Starting search/tag scrape run...', (signal, onEvent) =>
      runScrape(paths, configs, db, {
        headless: options.headless,
        sourceIds: options.sourceIds,
        lookbackDays: options.lookbackDays,
        sinceLastScrape: options.sinceLastScrape,
        signal,
        onEvent,
      })
    );
  }

  startAccountsScrape(
    paths: AppPaths,
    configs: LoadedConfigs,
    db: LeadDatabase,
    options: {
      handles?: string[];
      lookbackDays?: number;
      sinceLastScrape?: boolean;
      headless?: boolean;
    } = {}
  ): { ok: boolean; error?: string; snapshot: ScrapeSnapshot } {
    if (this.lockOwner !== 'idle') {
      return {
        ok: false,
        error: `Browser profile is currently busy (${this.lockOwner}). Close the active browser window or wait for the run to finish.`,
        snapshot: this.getSnapshot(),
      };
    }

    const total =
      options.handles && options.handles.length > 0
        ? options.handles.length
        : configs.accounts.accounts.filter((a) => a.enabled).length;

    return this.launchJob('accounts', total, 'Starting curated accounts scrape...', (signal, onEvent) =>
      runAccountsScrape(paths, configs, db, {
        headless: options.headless,
        handles: options.handles,
        lookbackDays: options.lookbackDays,
        sinceLastScrape: options.sinceLastScrape,
        signal,
        onEvent,
      })
    );
  }

  startAccountDiscovery(
    paths: AppPaths,
    configs: LoadedConfigs,
    db: LeadDatabase,
    options: { headless?: boolean } = {}
  ): { ok: boolean; error?: string; snapshot: ScrapeSnapshot } {
    if (this.lockOwner !== 'idle') {
      return {
        ok: false,
        error: `Browser profile is currently busy (${this.lockOwner}). Close the active browser window or wait for the run to finish.`,
        snapshot: this.getSnapshot(),
      };
    }

    return this.launchJob(
      'discover_accounts',
      configs.accounts.discovery.queries.length,
      'Starting hiring account discovery...',
      (signal, onEvent) =>
        runAccountDiscovery(paths, configs, db, {
          headless: options.headless,
          signal,
          onEvent,
        })
    );
  }

  private launchJob(
    mode: ScrapeJobMode,
    sourceTotal: number,
    startLog: string,
    runner: (
      signal: AbortSignal,
      onEvent: (ev: {
        phase: ScrapePhase;
        runId: number;
        sourceIndex: number;
        sourceTotal: number;
        sourceLabel?: string;
        expandIndex: number;
        expandTotal: number;
        postsSeen: number;
        log?: string;
      }) => void
    ) => Promise<ScrapeSummary>
  ): { ok: boolean; snapshot: ScrapeSnapshot } {
    this.lockOwner = 'scraping';
    this.mode = mode;
    this.phase = 'scanning';
    this.runId = null;
    this.sourceIndex = 0;
    this.sourceTotal = sourceTotal;
    this.sourceLabel = 'Starting browser...';
    this.expandIndex = 0;
    this.expandTotal = 0;
    this.postsSeen = 0;
    this.logs = [];
    this.cancelling = false;
    this.abortController = new AbortController();
    this.pushLog(startLog);
    this.broadcast();

    void runner(this.abortController.signal, (ev) => {
      this.phase = ev.phase;
      this.runId = ev.runId;
      this.sourceIndex = ev.sourceIndex;
      this.sourceTotal = ev.sourceTotal;
      this.sourceLabel = ev.sourceLabel ?? this.sourceLabel;
      this.expandIndex = ev.expandIndex;
      this.expandTotal = ev.expandTotal;
      this.postsSeen = ev.postsSeen;
      if (ev.log) this.pushLog(ev.log);
      this.broadcast();
    })
      .then((summary) => {
        this.lastSummary = summary;
      })
      .catch((err) => {
        this.pushLog(`[ERROR] ${(err as Error).message}`);
      })
      .finally(() => {
        this.lockOwner = 'idle';
        this.phase = 'idle';
        this.cancelling = false;
        this.abortController = null;
        this.broadcast();
      });

    return { ok: true, snapshot: this.getSnapshot() };
  }

  cancelScrape(): { ok: boolean; snapshot: ScrapeSnapshot } {
    if (this.lockOwner !== 'scraping' || !this.abortController) {
      return { ok: false, snapshot: this.getSnapshot() };
    }
    this.cancelling = true;
    this.pushLog('Cancel requested — finishing current step safely...');
    this.abortController.abort();
    this.broadcast();
    return { ok: true, snapshot: this.getSnapshot() };
  }

  /**
   * Opens headed Chromium for manual Threads login / verification.
   * Releases lock automatically once the user closes the window.
   */
  async openFixLogin(paths: AppPaths): Promise<{ ok: boolean; message: string }> {
    if (this.lockOwner !== 'idle') {
      return {
        ok: false,
        message: `Browser profile is currently busy (${this.lockOwner}).`,
      };
    }

    this.lockOwner = 'login';
    this.pushLog('Opened Chromium for manual login/verification. Close that window when done.');
    this.broadcast();

    try {
      const ctx = await openPersistentBrowser(paths.profileDir, { headless: false });
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      await page.goto('https://www.threads.com/login', { waitUntil: 'domcontentloaded' }).catch(() => {});
      ctx.on('close', () => {
        if (this.lockOwner === 'login') {
          this.lockOwner = 'idle';
          this.pushLog('Login browser closed — profile lock released.');
          this.broadcast();
        }
      });
      return {
        ok: true,
        message: 'Chromium opened at threads.com/login. Complete login/verification, close that browser window, then re-run Scrape.',
      };
    } catch (err) {
      this.lockOwner = 'idle';
      this.broadcast();
      return {
        ok: false,
        message: `Could not open login browser: ${(err as Error).message}`,
      };
    }
  }
}
