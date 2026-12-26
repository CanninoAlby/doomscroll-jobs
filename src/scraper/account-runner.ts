import type { AppPaths, LoadedConfigs } from '../config.js';
import type { LeadDatabase } from '../db.js';
import { writeDigests } from '../digest.js';
import { evaluatePost } from '../scorer.js';
import type { RawThreadPost, RunRecord } from '../types.js';
import {
  evaluateAccountCandidate,
  extractAccountProfile,
  extractFullThreadWithMedia,
} from './account-parser.js';
import { detectGateState, openPersistentBrowser, randomBetween, sleep } from './browser.js';
import type { ScrapePhase, ScrapeSummary } from './runner.js';
import { resolveEffectiveCutoff, ScrollGuard, type ScrollStopReason } from './scroll-guard.js';

export interface AccountScrapeEvent {
  phase: ScrapePhase;
  runId: number;
  sourceIndex: number;
  sourceTotal: number;
  sourceLabel?: string;
  expandIndex: number;
  expandTotal: number;
  postsSeen: number;
  log?: string;
}

function isWithinCutoff(postedAt: string | null, cutoffMs: number): boolean {
  if (!postedAt) return true;
  const ts = Date.parse(postedAt);
  if (!Number.isFinite(ts)) return true;
  return ts >= cutoffMs;
}

export async function runAccountsScrape(
  paths: AppPaths,
  configs: LoadedConfigs,
  db: LeadDatabase,
  options: {
    headless?: boolean;
    handles?: string[];
    lookbackDays?: number;
    sinceLastScrape?: boolean;
    signal?: AbortSignal;
    onEvent?: (event: AccountScrapeEvent) => void;
  } = {}
): Promise<ScrapeSummary> {
  const useCheckpoint = options.sinceLastScrape !== false;
  const runId = db.startRun('accounts');
  const headless = options.headless ?? process.env.THREADS_HEADLESS?.toLowerCase() === 'true';
  const lookbackDays =
    typeof options.lookbackDays === 'number' && options.lookbackDays >= 1
      ? Math.round(options.lookbackDays)
      : configs.accounts.lookbackDays;

  const requested =
    options.handles && options.handles.length > 0
      ? new Set(options.handles.map((h) => h.toLowerCase().replace(/^@+/, '')))
      : null;

  const targetAccounts = configs.accounts.accounts.filter((a) =>
    requested ? requested.has(a.handle.toLowerCase()) : a.enabled
  );

  let sourcesScanned = 0;
  let postsSeen = 0;
  let postsNew = 0;
  let postsNewPassed = 0;
  let postsUpdated = 0;
  let postsDeduped = 0;
  let postsPassed = 0;
  let postsExcluded = 0;
  let threadExpansions = 0;

  const emit = (
    phase: ScrapePhase,
    patch: Partial<Omit<AccountScrapeEvent, 'phase' | 'runId'>> = {}
  ) => {
    if (patch.log) console.log(patch.log);
    options.onEvent?.({
      phase,
      runId,
      sourceIndex: patch.sourceIndex ?? sourcesScanned,
      sourceTotal: targetAccounts.length,
      sourceLabel: patch.sourceLabel,
      expandIndex: patch.expandIndex ?? threadExpansions,
      expandTotal: patch.expandTotal ?? 0,
      postsSeen: patch.postsSeen ?? postsSeen,
      log: patch.log,
    });
  };

  if (targetAccounts.length === 0) {
    db.finishRun(runId, {
      status: 'failed',
      sourcesScanned: 0,
      postsSeen: 0,
      postsNew: 0,
      postsUpdated: 0,
      postsDeduped: 0,
      postsPassed: 0,
      postsExcluded: 0,
      errorMessage: 'No enabled curated accounts configured.',
    });
    return {
      runId,
      status: 'failed',
      sourcesScanned: 0,
      postsSeen: 0,
      postsNew: 0,
      postsNewPassed: 0,
      postsUpdated: 0,
      postsDeduped: 0,
      postsPassed: 0,
      postsExcluded: 0,
      threadExpansions: 0,
      errorMessage: 'No enabled curated accounts configured.',
    };
  }

  const context = await openPersistentBrowser(paths.profileDir, { headless });
  const collected = new Map<string, RawThreadPost>();
  const postCutoffMs = new Map<string, number>();

  const finishCancelled = (): ScrapeSummary => {
    db.finishRun(runId, {
      status: 'cancelled',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsUpdated,
      postsDeduped,
      postsPassed,
      postsExcluded,
      errorMessage: 'Cancelled by user.',
    });
    emit('done', { log: `[ACCOUNTS] Run #${runId} cancelled by user.` });
    return {
      runId,
      status: 'cancelled',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsNewPassed,
      postsUpdated,
      postsDeduped,
      postsPassed,
      postsExcluded,
      threadExpansions,
      errorMessage: 'Cancelled by user.',
    };
  };

  try {
    const page = context.pages()[0] ?? (await context.newPage());

    for (const acc of targetAccounts) {
      if (options.signal?.aborted) return finishCancelled();
      const handle = acc.handle.toLowerCase().replace(/^@+/, '');
      const profileUrl = `https://www.threads.com/@${handle}`;
      const lastScrapedAt = db.getNewestPostedAt('accounts', handle);
      const cutoff = resolveEffectiveCutoff({
        lookbackDays,
        lastScrapedAt,
        useCheckpoint,
      });

      emit('scanning', {
        sourceIndex: sourcesScanned + 1,
        sourceLabel: `@${handle}`,
        postsSeen: collected.size,
        log: `[ACCOUNTS] (${sourcesScanned + 1}/${targetAccounts.length}) @${handle} -> cutoff ${cutoff.afterDate} (${cutoff.source})`,
      });

      await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await sleep(randomBetween(2200, 3800));

      const gate = await detectGateState(page);
      if (gate.state !== 'ok') {
        const status: RunRecord['status'] =
          gate.state === 'auth_required' ? 'paused_auth' : 'paused_challenge';
        db.finishRun(runId, {
          status,
          sourcesScanned,
          postsSeen,
          postsNew,
          postsUpdated,
          postsDeduped,
          postsPassed,
          postsExcluded,
          errorMessage: gate.reason,
        });
        emit('done', { log: `[ACCOUNTS] Paused (${status}): ${gate.reason}` });
        return {
          runId,
          status,
          sourcesScanned,
          postsSeen,
          postsNew,
          postsNewPassed,
          postsUpdated,
          postsDeduped,
          postsPassed,
          postsExcluded,
          threadExpansions,
          errorMessage: gate.reason ?? undefined,
        };
      }

      const accPosts = new Set<string>();
      const maxConsecutiveOld = configs.accounts.maxConsecutiveOldPosts ?? 5;
      const maxConsecutiveExisting = configs.accounts.maxConsecutiveExistingPosts ?? 10;
      const domExtractLimit = Math.max(configs.accounts.maxRootPostsPerAccount ?? 0, 150);
      const guard = new ScrollGuard({
        maxAccepted: 0, // applied AFTER full 1/N expansion so 1/2 intro posts aren't prematurely skipped
        maxConsecutiveOld,
        maxConsecutiveExisting,
        maxSinceLastAccepted: 0,
        maxStaleScrolls: 3,
      });

      let skippedOld = 0;
      let skippedExisting = 0;
      let collectedForAcc = 0;
      let stopReason: ScrollStopReason = null;

      for (let scroll = 0; scroll < configs.accounts.maxScrollsPerAccount; scroll++) {
        if (options.signal?.aborted) return finishCancelled();
        const snap = await extractAccountProfile(page, handle, domExtractLimit);
        let seenThisScroll = 0;

        for (const p of snap.rootPosts) {
          if (accPosts.has(p.url)) continue;
          accPosts.add(p.url);
          seenThisScroll++;

          const isOld = !isWithinCutoff(p.postedAt, cutoff.cutoffMs);
          const existsInDb = db.hasLeadUrl(p.url, 'accounts');

          stopReason = guard.recordPost({ isOld, existsInDb });

          if (isOld) {
            skippedOld++;
          } else if (existsInDb) {
            skippedExisting++;
          } else if (!collected.has(p.url)) {
            collected.set(p.url, {
              url: p.url,
              author: p.author,
              text: p.text,
              threadParts: [],
              links: p.links,
              mediaUrls: p.mediaUrls,
              tag: `@${handle}`,
              postedAt: p.postedAt,
              sourceId: `account-${handle}`,
              dataset: 'accounts',
            });
            postCutoffMs.set(p.url, cutoff.cutoffMs);
            collectedForAcc++;
          }

          if (stopReason) break;
        }

        if (stopReason) break;
        stopReason = guard.recordScroll(seenThisScroll);
        if (stopReason) break;

        await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.85));
        await sleep(2200);
      }

      sourcesScanned++;
      emit('scanning', {
        sourceIndex: sourcesScanned,
        sourceLabel: `@${handle}`,
        postsSeen: collected.size,
        log: `           Collected ${collectedForAcc} new in-date posts from @${handle} (skipped ${skippedOld} old, ${skippedExisting} existing) — ${guard.describeStop(stopReason, lookbackDays)}.`,
      });
      if (sourcesScanned < targetAccounts.length) {
        await sleep(3000);
      }
    }

    // ALWAYS expand full 1/N thread + poster media URLs on curated account posts before scoring
    const candidates = Array.from(collected.values());
    postsSeen = candidates.length;
    emit('expanding', {
      expandIndex: 0,
      expandTotal: candidates.length,
      postsSeen,
      log: `[ACCOUNTS] Expanding full threads & posters for ${candidates.length} root posts...`,
    });

    for (const post of candidates) {
      if (options.signal?.aborted) return finishCancelled();
      try {
        emit('expanding', {
          expandIndex: threadExpansions + 1,
          expandTotal: candidates.length,
          sourceLabel: `@${post.author}`,
          postsSeen,
          log: `[EXPAND-ACC] (${threadExpansions + 1}/${candidates.length}) @${post.author} -> ${post.url}`,
        });
        await page.goto(post.url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
        await sleep(randomBetween(1800, 3200));

        const gate = await detectGateState(page);
        if (gate.state !== 'ok') {
          emit('expanding', {
            expandIndex: threadExpansions,
            expandTotal: candidates.length,
            postsSeen,
            log: `[ACCOUNTS] Stopping expansion early (${gate.state}): ${gate.reason}`,
          });
          break;
        }

        const chain = await extractFullThreadWithMedia(page, post.author);
        if (chain.parts.length > 0) {
          post.threadParts = chain.parts.slice(1);
          post.links = Array.from(new Set([...post.links, ...chain.links]));
          post.mediaUrls = Array.from(new Set([...(post.mediaUrls ?? []), ...chain.mediaUrls]));
          if (!post.postedAt && chain.postedAt) post.postedAt = chain.postedAt;
        }
        threadExpansions++;
      } catch (err) {
        emit('expanding', {
          expandIndex: threadExpansions,
          expandTotal: candidates.length,
          postsSeen,
          log: `[ACCOUNTS] Expansion skipped for ${post.url}: ${(err as Error).message}`,
        });
      }
    }

    // Re-check effective cutoff after thread expansion in case postedAt was missing on the profile card
    const fallbackCutoffMs = Date.now() - (lookbackDays + 1) * 86_400_000;
    const freshCandidates = candidates.filter((post) =>
      isWithinCutoff(post.postedAt, postCutoffMs.get(post.url) ?? fallbackCutoffMs)
    );
    const droppedOldAfterExpand = candidates.length - freshCandidates.length;
    if (droppedOldAfterExpand > 0) {
      emit('saving', {
        expandIndex: candidates.length,
        expandTotal: candidates.length,
        postsSeen,
        log: `[ACCOUNTS] Dropped ${droppedOldAfterExpand} post(s) older than ${lookbackDays}d after checking thread timestamps.`,
      });
    }

    emit('saving', {
      expandIndex: candidates.length,
      expandTotal: candidates.length,
      postsSeen,
      log: `[ACCOUNTS] Scoring & saving ${freshCandidates.length} curated account posts...`,
    });

    const maxAcceptedPerAcc = configs.accounts.maxAcceptedPerAccount ?? 0;
    const acceptedByAuthor = new Map<string, number>();

    for (const post of freshCandidates) {
      const evaluation = evaluatePost(post, configs.profile, configs.scoring);
      const isAccepted = evaluation.passed && !evaluation.excluded;
      const authorKey = post.author.toLowerCase();
      if (isAccepted && maxAcceptedPerAcc > 0) {
        const used = acceptedByAuthor.get(authorKey) ?? 0;
        if (used >= maxAcceptedPerAcc) continue;
        acceptedByAuthor.set(authorKey, used + 1);
      }
      const res = db.upsertLead(post, evaluation, {
        dedupeWindowDays: Math.max(configs.sources.dedupeWindowDays, 30),
        runId,
        reEvaluate: (merged) => evaluatePost(merged, configs.profile, configs.scoring),
      });
      if (res.excluded) postsExcluded++;
      if (res.passed && !res.excluded) postsPassed++;
      if (res.action === 'inserted') {
        postsNew++;
        if (res.passed && !res.excluded) postsNewPassed++;
      } else if (res.action === 'updated') {
        postsUpdated++;
      } else {
        postsDeduped++;
      }
    }

    db.finishRun(runId, {
      status: 'completed',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsUpdated,
      postsDeduped,
      postsPassed,
      postsExcluded,
    });

    const passedAccounts = db.listLeads({
      dataset: 'accounts',
      sortBy: 'pinScore',
      sortDir: 'desc',
      limit: 500,
    });
    const digestPaths = writeDigests(passedAccounts, paths.digestsDir, 'accounts-latest');
    emit('done', {
      expandIndex: candidates.length,
      expandTotal: candidates.length,
      postsSeen,
      log: `[ACCOUNTS] Run #${runId} done: seen=${postsSeen}, new=${postsNew} (${postsNewPassed} passed), updated=${postsUpdated}, deduped=${postsDeduped}, excluded=${postsExcluded}`,
    });
    emit('done', { log: `[DIGEST] ${digestPaths.markdown}` });

    return {
      runId,
      status: 'completed',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsNewPassed,
      postsUpdated,
      postsDeduped,
      postsPassed,
      postsExcluded,
      threadExpansions,
    };
  } catch (err) {
    const message = (err as Error).message;
    db.finishRun(runId, {
      status: 'failed',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsUpdated,
      postsDeduped,
      postsPassed,
      postsExcluded,
      errorMessage: message,
    });
    emit('done', { log: `[ACCOUNTS] Run #${runId} failed: ${message}` });
    return {
      runId,
      status: 'failed',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsNewPassed,
      postsUpdated,
      postsDeduped,
      postsPassed,
      postsExcluded,
      threadExpansions,
      errorMessage: message,
    };
  } finally {
    await context.close();
  }
}

/**
 * Discovers legitimate hiring/job-board accounts matching all 3 criteria:
 * 1) followers >= discovery.minFollowers (default 5,000)
 * 2) handle/displayName/bio contains a hiring-related keyword
 * 3) sampled recent root posts are mainly job opportunities (>= minJobPostRatio, default 60%)
 */
export async function runAccountDiscovery(
  paths: AppPaths,
  configs: LoadedConfigs,
  db: LeadDatabase,
  options: {
    headless?: boolean;
    signal?: AbortSignal;
    onEvent?: (event: AccountScrapeEvent) => void;
  } = {}
): Promise<ScrapeSummary> {
  const runId = db.startRun('discover_accounts');
  const headless = options.headless ?? process.env.THREADS_HEADLESS?.toLowerCase() === 'true';
  const cfg = configs.accounts.discovery;
  const knownApproved = new Set(configs.accounts.accounts.map((a) => a.handle.toLowerCase()));

  let queriesDone = 0;
  let inspected = 0;
  let passedCount = 0;
  let excludedCount = 0;

  const emit = (
    phase: ScrapePhase,
    patch: Partial<Omit<AccountScrapeEvent, 'phase' | 'runId'>> = {}
  ) => {
    if (patch.log) console.log(patch.log);
    options.onEvent?.({
      phase,
      runId,
      sourceIndex: patch.sourceIndex ?? queriesDone,
      sourceTotal: cfg.queries.length,
      sourceLabel: patch.sourceLabel,
      expandIndex: patch.expandIndex ?? inspected,
      expandTotal: patch.expandTotal ?? cfg.maxCandidatesPerRun,
      postsSeen: patch.postsSeen ?? inspected,
      log: patch.log,
    });
  };

  const profileCandidates = new Map<string, string>();
  const dbCandidates = new Map<string, string>();
  const feedCandidates = new Map<string, string>();

  const isValidHandle = (rawHandle: string): string | null => {
    const h = rawHandle.toLowerCase().replace(/^@+/, '').trim();
    if (!h || knownApproved.has(h)) return null;
    if (/^(?:threads|instagram|meta|search|activity|settings|login)$/.test(h)) return null;
    return h;
  };

  const addCandidate = (bucket: Map<string, string>, rawHandle: string, origin: string) => {
    const h = isValidHandle(rawHandle);
    if (!h) return;
    if (profileCandidates.has(h) || dbCandidates.has(h) || feedCandidates.has(h)) return;
    bucket.set(h, origin);
  };

  // Seed with authors already in the local search database that match handle hints
  for (const author of db.listUniqueAuthors('search')) {
    const lower = author.toLowerCase();
    if (/(?:loker|hiring|hire|career|karir|job|jobs|vacancy|recruit|talent|hrd)/.test(lower)) {
      addCandidate(dbCandidates, author, 'existing-db');
    }
  }

  const context = await openPersistentBrowser(paths.profileDir, { headless });
  try {
    const page = context.pages()[0] ?? (await context.newPage());

    for (const query of cfg.queries) {
      if (options.signal?.aborted) break;
      const params = new URLSearchParams({
        exact_match: 'false',
        q: query,
        serp_type: 'default',
        filter: 'profiles',
      });
      const url = `https://www.threads.com/search?${params.toString()}`;
      emit('scanning', {
        sourceIndex: queriesDone + 1,
        sourceLabel: `Profiles: ${query}`,
        log: `[DISCOVER] (${queriesDone + 1}/${cfg.queries.length}) Opening Profiles tab for "${query}"`,
      });

      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await sleep(randomBetween(2500, 3800));

      const gate = await detectGateState(page);
      if (gate.state !== 'ok') {
        const status: RunRecord['status'] =
          gate.state === 'auth_required' ? 'paused_auth' : 'paused_challenge';
        db.finishRun(runId, {
          status,
          sourcesScanned: queriesDone,
          postsSeen: inspected,
          postsNew: passedCount,
          postsUpdated: 0,
          postsDeduped: 0,
          postsPassed: passedCount,
          postsExcluded: excludedCount,
          errorMessage: gate.reason,
        });
        emit('done', { log: `[DISCOVER] Paused (${status}): ${gate.reason}` });
        return {
          runId,
          status,
          sourcesScanned: queriesDone,
          postsSeen: inspected,
          postsNew: passedCount,
          postsNewPassed: passedCount,
          postsUpdated: 0,
          postsDeduped: 0,
          postsPassed: passedCount,
          postsExcluded: excludedCount,
          threadExpansions: inspected,
          errorMessage: gate.reason ?? undefined,
        };
      }

      // Detect and exclude the logged-in user's own sidebar "Profile" link (x < 120 or text === "Profile")
      let addedFromProfiles = 0;
      for (let scroll = 0; scroll < 3; scroll++) {
        const profileHandles = await page
          .evaluate(() => {
            const ownLinks = new Set<string>();
            for (const a of Array.from(document.querySelectorAll('a[href^="/@"]'))) {
              const href = a.getAttribute('href') ?? '';
              const txt = (a.textContent ?? '').trim();
              const rect = a.getBoundingClientRect();
              if (
                /^\/@[A-Za-z0-9_.]+$/.test(href) &&
                (rect.x < 120 || /^profile(?:profile)?$|^profil(?:profil)?$/i.test(txt))
              ) {
                ownLinks.add(href.toLowerCase());
              }
            }
            const scope = document.querySelector('main') ?? document.body;
            // Compute exact center-column bounds from the Top/Recent/Profiles tab links
            // so left nav (own Profile) and right sidebar ("Follow suggestions") are always excluded
            const tabLinks = Array.from(document.querySelectorAll('a[href*="/search?"]')).filter((a) => {
              const h = a.getAttribute('href') ?? '';
              return h.includes('filter=profiles') || h.includes('filter=recent');
            });
            let minX = 120;
            let maxX = window.innerWidth;
            if (tabLinks.length > 0) {
              const row = tabLinks[0]?.parentElement?.parentElement?.parentElement ?? tabLinks[0]?.parentElement?.parentElement;
              const r = row?.getBoundingClientRect();
              if (r && r.width >= 300) {
                minX = r.left - 30;
                maxX = r.right + 30;
              }
            }
            return Array.from(scope.querySelectorAll('a[href^="/@"]'))
              .map((a) => {
                const rect = a.getBoundingClientRect();
                return {
                  href: a.getAttribute('href') ?? '',
                  rectX: rect.x,
                  rectRight: rect.right,
                  text: (a.textContent ?? '').trim(),
                };
              })
              .filter(
                (item) =>
                  /^\/@[A-Za-z0-9_.]+$/.test(item.href) &&
                  item.rectX >= minX &&
                  item.rectRight <= maxX &&
                  !ownLinks.has(item.href.toLowerCase()) &&
                  !/^profile(?:profile)?$|^profil(?:profil)?$/i.test(item.text)
              )
              .map((item) => item.href.slice(2));
          })
          .catch(() => []);
        const before = profileCandidates.size;
        for (const h of profileHandles) addCandidate(profileCandidates, h, `profiles:${query}`);
        addedFromProfiles += profileCandidates.size - before;
        if (scroll < 2) {
          await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.9));
          await sleep(1800);
        }
      }

      if (addedFromProfiles > 0) {
        emit('scanning', {
          sourceIndex: queriesDone + 1,
          sourceLabel: `Profiles: ${query}`,
          log: `           [PROFILES] +${addedFromProfiles} new handles (total priority: ${profileCandidates.size})`,
        });
      } else {
        // Fallback: grab post authors from Top feed only if Profiles returned nothing
        const fallbackUrl = `https://www.threads.com/search?${new URLSearchParams({ q: query, serp_type: 'default' }).toString()}`;
        await page.goto(fallbackUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await sleep(randomBetween(2000, 3000));
        const feedAuthors = await page
          .evaluate(() => {
            const POST_HREF_RE = /\/@([^/?#]+)\/post\//;
            return Array.from(document.querySelectorAll('a[href*="/post/"]'))
              .map((a) => (a.getAttribute('href') ?? '').match(POST_HREF_RE)?.[1] ?? '')
              .filter(Boolean);
          })
          .catch(() => []);
        const before = feedCandidates.size;
        for (const h of feedAuthors) addCandidate(feedCandidates, h, `search:${query}`);
        emit('scanning', {
          sourceIndex: queriesDone + 1,
          sourceLabel: `Top fallback: ${query}`,
          log: `           [FALLBACK] Profiles tab returned 0 new handles -> grabbed +${feedCandidates.size - before} Top feed authors`,
        });
      }

      queriesDone++;
      await sleep(2500);
    }

    // Priority order: Profiles tab accounts FIRST -> existing DB loker/hiring authors -> Top feed fallback
    const orderedCandidates: Array<[string, string]> = [
      ...Array.from(profileCandidates.entries()),
      ...Array.from(dbCandidates.entries()),
      ...Array.from(feedCandidates.entries()),
    ];
    const toInspect = orderedCandidates.slice(0, cfg.maxCandidatesPerRun);
    emit('expanding', {
      expandIndex: 0,
      expandTotal: toInspect.length,
      log: `[DISCOVER] Found ${orderedCandidates.length} candidates (${profileCandidates.size} Profiles tab, ${dbCandidates.size} local DB, ${feedCandidates.size} Top fallback). Checking top ${toInspect.length}...`,
    });

    for (const [handle, origin] of toInspect) {
      if (options.signal?.aborted) break;
      try {
        emit('expanding', {
          expandIndex: inspected + 1,
          expandTotal: toInspect.length,
          sourceLabel: `@${handle}`,
          log: `[CHECK] (${inspected + 1}/${toInspect.length}) @${handle}`,
        });
        await page.goto(`https://www.threads.com/@${handle}`, {
          waitUntil: 'domcontentloaded',
          timeout: 35_000,
        });
        await sleep(randomBetween(2000, 3200));

        const gate = await detectGateState(page);
        if (gate.state !== 'ok') {
          emit('expanding', {
            expandIndex: inspected,
            expandTotal: toInspect.length,
            log: `[DISCOVER] Stopping early (${gate.state}): ${gate.reason}`,
          });
          break;
        }

        // Scroll the profile feed up to 3x so lazy-loaded posts fill maxSamplePosts (fixes false too-few-posts)
        let profile = await extractAccountProfile(page, handle, cfg.maxSamplePosts);
        const mergedPosts = new Map(profile.rootPosts.map((p) => [p.url, p]));
        for (let scroll = 0; scroll < 3 && mergedPosts.size < cfg.maxSamplePosts; scroll++) {
          const before = mergedPosts.size;
          await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.95));
          await sleep(1600);
          const more = await extractAccountProfile(page, handle, cfg.maxSamplePosts);
          for (const p of more.rootPosts) {
            if (!mergedPosts.has(p.url)) mergedPosts.set(p.url, p);
          }
          if (!profile.displayName && more.displayName) profile.displayName = more.displayName;
          if (!profile.bio && more.bio) profile.bio = more.bio;
          if (profile.followers === null && more.followers !== null) profile.followers = more.followers;
          if (mergedPosts.size === before && scroll >= 1) break;
        }
        profile = {
          ...profile,
          rootPosts: Array.from(mergedPosts.values()).slice(0, cfg.maxSamplePosts),
        };
        const check = evaluateAccountCandidate(
          {
            handle: profile.handle,
            displayName: profile.displayName,
            bio: profile.bio,
            followers: profile.followers,
            sampledPosts: profile.rootPosts,
          },
          cfg
        );

        db.upsertDiscoveredAccount({
          handle: profile.handle,
          displayName: profile.displayName,
          bio: profile.bio,
          followers: profile.followers,
          jobPostRatio: check.jobPostRatio,
          sampledPosts: check.sampledCount,
          jobPosts: check.jobPosts,
          matchedKeyword: check.matchedKeyword,
          passedCriteria: check.passedCriteria,
          rejectReason: check.rejectReason,
          discoveredFrom: origin,
        });

        inspected++;
        if (check.passedCriteria) {
          passedCount++;
          emit('expanding', {
            expandIndex: inspected,
            expandTotal: toInspect.length,
            log: `        [PASS] @${handle} (${profile.followers} followers, kw="${check.matchedKeyword}", ${Math.round(check.jobPostRatio * 100)}% job posts)`,
          });
        } else {
          excludedCount++;
          emit('expanding', {
            expandIndex: inspected,
            expandTotal: toInspect.length,
            log: `        [SKIP] @${handle} — ${check.rejectReason}`,
          });
        }
      } catch (err) {
        inspected++;
        excludedCount++;
        emit('expanding', {
          expandIndex: inspected,
          expandTotal: toInspect.length,
          log: `        [ERR] @${handle} — ${(err as Error).message}`,
        });
      }
    }

    const finalStatus: RunRecord['status'] = options.signal?.aborted ? 'cancelled' : 'completed';
    db.finishRun(runId, {
      status: finalStatus,
      sourcesScanned: queriesDone,
      postsSeen: inspected,
      postsNew: passedCount,
      postsUpdated: 0,
      postsDeduped: 0,
      postsPassed: passedCount,
      postsExcluded: excludedCount,
      errorMessage: finalStatus === 'cancelled' ? 'Cancelled by user.' : null,
    });
    emit('done', {
      expandIndex: toInspect.length,
      expandTotal: toInspect.length,
      postsSeen: inspected,
      log: `[DISCOVER] Done: checked=${inspected}, passed=${passedCount}, skipped=${excludedCount}. Open Curated Accounts modal to approve candidates.`,
    });

    return {
      runId,
      status: finalStatus,
      sourcesScanned: queriesDone,
      postsSeen: inspected,
      postsNew: passedCount,
      postsNewPassed: passedCount,
      postsUpdated: 0,
      postsDeduped: 0,
      postsPassed: passedCount,
      postsExcluded: excludedCount,
      threadExpansions: inspected,
    };
  } catch (err) {
    const message = (err as Error).message;
    db.finishRun(runId, {
      status: 'failed',
      sourcesScanned: queriesDone,
      postsSeen: inspected,
      postsNew: passedCount,
      postsUpdated: 0,
      postsDeduped: 0,
      postsPassed: passedCount,
      postsExcluded: excludedCount,
      errorMessage: message,
    });
    emit('done', { log: `[DISCOVER] Failed: ${message}` });
    return {
      runId,
      status: 'failed',
      sourcesScanned: queriesDone,
      postsSeen: inspected,
      postsNew: passedCount,
      postsNewPassed: passedCount,
      postsUpdated: 0,
      postsDeduped: 0,
      postsPassed: passedCount,
      postsExcluded: excludedCount,
      threadExpansions: inspected,
      errorMessage: message,
    };
  } finally {
    await context.close();
  }
}
