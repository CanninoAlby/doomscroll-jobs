import { isNonComputerOnlyPost, type RawThreadPost } from '@doomscroll/shared';
import type { ScraperBufferDatabase, ScrapeRunStatus } from '../buffer-db.js';
import type { AppPaths, CollectorConfigs } from '../config.js';
import { extractAccountProfile, extractFullThreadWithMedia } from './account-parser.js';
import { detectGateState, openPersistentBrowser, randomBetween, sleep } from './browser.js';
import type { ScrapeSummary } from './runner.js';
import { resolveEffectiveCutoff, ScrollGuard, type ScrollStopReason } from './scroll-guard.js';

function isWithinCutoff(postedAt: string | null, cutoffMs: number): boolean {
  if (!postedAt) return true;
  const ts = Date.parse(postedAt);
  if (!Number.isFinite(ts)) return true;
  return ts >= cutoffMs;
}

export async function runAccountsScrape(
  paths: AppPaths,
  configs: CollectorConfigs,
  db: ScraperBufferDatabase,
  options: {
    headless?: boolean;
    handles?: string[];
    lookbackDays?: number;
    sinceLastScrape?: boolean;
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
  let postsUpdated = 0;
  let threadExpansions = 0;

  if (targetAccounts.length === 0) {
    db.finishRun(runId, {
      status: 'failed',
      sourcesScanned: 0,
      postsSeen: 0,
      postsNew: 0,
      postsUpdated: 0,
      errorMessage: 'No enabled curated accounts configured.',
    });
    return {
      runId,
      status: 'failed',
      sourcesScanned: 0,
      postsSeen: 0,
      postsNew: 0,
      postsUpdated: 0,
      threadExpansions: 0,
      errorMessage: 'No enabled curated accounts configured.',
    };
  }

  const context = await openPersistentBrowser(paths.profileDir, { headless });
  const collected = new Map<string, RawThreadPost>();
  const postCutoffMs = new Map<string, number>();

  try {
    const page = context.pages()[0] ?? (await context.newPage());

    for (const acc of targetAccounts) {
      const handle = acc.handle.toLowerCase().replace(/^@+/, '');
      const profileUrl = `https://www.threads.com/@${handle}`;
      const lastScrapedAt = db.getNewestPostedAt('accounts', handle);
      const cutoff = resolveEffectiveCutoff({
        lookbackDays,
        lastScrapedAt,
        useCheckpoint,
      });

      console.log(
        `[ACCOUNTS] (${sourcesScanned + 1}/${targetAccounts.length}) @${handle} -> cutoff ${cutoff.afterDate} (${cutoff.source})`
      );

      await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await sleep(randomBetween(2200, 3800));

      const gate = await detectGateState(page);
      if (gate.state !== 'ok') {
        const status: ScrapeRunStatus =
          gate.state === 'auth_required' ? 'paused_auth' : 'paused_challenge';
        db.finishRun(runId, {
          status,
          sourcesScanned,
          postsSeen,
          postsNew,
          postsUpdated,
          errorMessage: gate.reason,
        });
        console.log(`[ACCOUNTS] Paused (${status}): ${gate.reason}`);
        return {
          runId,
          status,
          sourcesScanned,
          postsSeen,
          postsNew,
          postsUpdated,
          threadExpansions,
          errorMessage: gate.reason ?? undefined,
        };
      }

      const accPosts = new Set<string>();
      const maxConsecutiveOld = configs.accounts.maxConsecutiveOldPosts ?? 5;
      const maxConsecutiveExisting = configs.accounts.maxConsecutiveExistingPosts ?? 10;
      const domExtractLimit = Math.max(configs.accounts.maxRootPostsPerAccount ?? 0, 150);
      const guard = new ScrollGuard({
        maxAccepted: 0,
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
        const snap = await extractAccountProfile(page, handle, domExtractLimit);
        let seenThisScroll = 0;

        for (const p of snap.rootPosts) {
          if (accPosts.has(p.url)) continue;
          accPosts.add(p.url);
          seenThisScroll++;

          const isOld = !isWithinCutoff(p.postedAt, cutoff.cutoffMs);
          const existsInDb = db.hasPostUrl(p.url, 'accounts');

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
      console.log(
        `           Collected ${collectedForAcc} new in-date posts from @${handle} (skipped ${skippedOld} old, ${skippedExisting} existing) — ${guard.describeStop(stopReason, lookbackDays)}.`
      );
      if (sourcesScanned < targetAccounts.length) {
        await sleep(3000);
      }
    }

    const candidates = Array.from(collected.values());
    postsSeen = candidates.length;
    console.log(
      `[ACCOUNTS] Expanding full threads & posters for ${candidates.length} root posts...`
    );

    for (const post of candidates) {
      try {
        console.log(`[EXPAND-ACC] (${threadExpansions + 1}/${candidates.length}) @${post.author} -> ${post.url}`);
        await page.goto(post.url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
        await sleep(randomBetween(1800, 3200));

        const gate = await detectGateState(page);
        if (gate.state !== 'ok') {
          console.log(`[ACCOUNTS] Stopping expansion early (${gate.state}): ${gate.reason}`);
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
        console.log(`[ACCOUNTS] Expansion skipped for ${post.url}: ${(err as Error).message}`);
      }
    }

    const fallbackCutoffMs = Date.now() - (lookbackDays + 1) * 86_400_000;
    const freshCandidates = candidates.filter((post) =>
      isWithinCutoff(post.postedAt, postCutoffMs.get(post.url) ?? fallbackCutoffMs)
    );

    console.log(`[ACCOUNTS] Buffering ${freshCandidates.length} neutral account posts into scraper.sqlite...`);
    const maxPerAccount = configs.accounts.maxAcceptedPerAccount ?? 0;
    const savedByAuthor = new Map<string, number>();

    for (const post of freshCandidates) {
      if (isNonComputerOnlyPost(post.text)) continue;
      const authorKey = post.author.toLowerCase();
      if (maxPerAccount > 0) {
        const used = savedByAuthor.get(authorKey) ?? 0;
        if (used >= maxPerAccount) continue;
        savedByAuthor.set(authorKey, used + 1);
      }
      const res = db.upsertCollectedPost(post, 'accounts');
      if (res.action === 'inserted') postsNew++;
      else if (res.action === 'updated') postsUpdated++;
    }

    db.finishRun(runId, {
      status: 'completed',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsUpdated,
    });

    console.log(
      `[ACCOUNTS] Run #${runId} done: seen=${postsSeen}, new=${postsNew}, updated=${postsUpdated}, expanded=${threadExpansions}`
    );

    return {
      runId,
      status: 'completed',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsUpdated,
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
      errorMessage: message,
    });
    console.log(`[ACCOUNTS] Run #${runId} failed: ${message}`);
    return {
      runId,
      status: 'failed',
      sourcesScanned,
      postsSeen,
      postsNew,
      postsUpdated,
      threadExpansions,
      errorMessage: message,
    };
  } finally {
    await context.close();
  }
}
