import fs from 'node:fs';
import path from 'node:path';
import {
  extractNeutralFields,
  isNonComputerOnlyPost,
  type RawThreadPost,
} from '@doomscroll/shared';
import type { ScraperBufferDatabase, ScrapeRunStatus } from '../buffer-db.js';
import type { AppPaths, CollectorConfigs } from '../config.js';
import { detectGateState, openPersistentBrowser, randomBetween, sleep } from './browser.js';
import {
  buildSourceUrl,
  extractFeedCards,
  extractSelfReplyChain,
  normalizeToRawPost,
} from './parser.js';
import { resolveEffectiveCutoff, ScrollGuard, type ScrollStopReason } from './scroll-guard.js';

export interface ScrapeSummary {
  runId: number;
  status: ScrapeRunStatus;
  sourcesScanned: number;
  postsSeen: number;
  postsNew: number;
  postsUpdated: number;
  threadExpansions: number;
  errorMessage?: string;
}

function isWithinCutoff(postedAt: string | null, cutoffMs: number): boolean {
  if (!postedAt) return true;
  const ts = Date.parse(postedAt);
  if (!Number.isFinite(ts)) return true;
  return ts >= cutoffMs;
}

function looksLikeHiringPost(post: RawThreadPost): boolean {
  const lower = post.text.toLowerCase();
  const hasHiringCue =
    /\b(hiring|loker|lowongan|dibutuhkan|looking\s+for|open\s+position|vacancy|we'?re\s+hiring|rekrutmen|dicari)\b/i.test(
      lower
    );
  if (!hasHiringCue) return false;
  if (isNonComputerOnlyPost(post.text)) return false;
  return true;
}

function shouldExpandThread(post: RawThreadPost): boolean {
  if (!looksLikeHiringPost(post)) return false;
  const hasFraction = Boolean(post.hasThreadFraction) || /\b1\s*\/\s*[2-9]\b/.test(post.text);
  const neutral = extractNeutralFields(post);
  const hasApplyTarget =
    neutral.applyEmails.length > 0 ||
    neutral.links.length > 0 ||
    /https?:\/\/|forms\.gle/i.test(post.text);
  return hasFraction || !hasApplyTarget;
}

export async function runLoginFlow(paths: AppPaths): Promise<void> {
  const context = await openPersistentBrowser(paths.profileDir, { headless: false });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto('https://www.threads.com/login', { waitUntil: 'domcontentloaded' });

  console.log('\n[LOGIN] A Chromium window opened with your dedicated scraper profile:');
  console.log(`        ${paths.profileDir}`);
  console.log('[LOGIN] Please log in to Threads manually (complete any 2FA/verification yourself).');
  console.log('[LOGIN] Press ENTER in this terminal once your Threads home feed is loaded.\n');

  await new Promise<void>((resolve) => {
    process.stdin.resume();
    process.stdin.once('data', () => resolve());
  });

  await context.close();
  console.log('[LOGIN] Profile saved. Run `npm run probe` next to verify selectors on live feeds.');
}

export async function runProbeFlow(paths: AppPaths, configs: CollectorConfigs): Promise<string> {
  const targetSource = configs.sources.sources.find((s) => s.enabled);
  if (!targetSource) throw new Error('No enabled sources in config/sources.json');

  const url = buildSourceUrl(targetSource, configs.sources.lookbackDays);
  const headless = process.env.THREADS_HEADLESS?.toLowerCase() === 'true';
  const context = await openPersistentBrowser(paths.profileDir, { headless });

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await sleep(3500);

    const gate = await detectGateState(page);
    const cards = gate.state === 'ok' ? await extractFeedCards(page) : [];
    const anchorCount = await page.locator('a[href*="/post/"]').count().catch(() => 0);

    const report = {
      probedAt: new Date().toISOString(),
      sourceId: targetSource.id,
      url,
      finalUrl: page.url(),
      gate,
      postAnchorCount: anchorCount,
      extractedCardCount: cards.length,
      sampleCards: cards.slice(0, 5),
    };

    const outPath = path.join(paths.logsDir, `probe-${Date.now()}.json`);
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[PROBE] Gate: ${gate.state}${gate.reason ? ` (${gate.reason})` : ''}`);
    console.log(`[PROBE] Found ${anchorCount} /post/ anchors, extracted ${cards.length} cards.`);
    console.log(`[PROBE] Report saved to ${outPath}`);
    return outPath;
  } finally {
    await context.close();
  }
}

export async function runScrape(
  paths: AppPaths,
  configs: CollectorConfigs,
  db: ScraperBufferDatabase,
  options: {
    headless?: boolean;
    debugDump?: boolean;
    sourceIds?: string[];
    lookbackDays?: number;
    sinceLastScrape?: boolean;
  } = {}
): Promise<ScrapeSummary> {
  const useCheckpoint = options.sinceLastScrape !== false;
  const runId = db.startRun('search');
  const headless = options.headless ?? process.env.THREADS_HEADLESS?.toLowerCase() === 'true';
  const lookbackDays =
    typeof options.lookbackDays === 'number' && options.lookbackDays >= 1
      ? Math.round(options.lookbackDays)
      : configs.sources.lookbackDays;
  const requestedSet =
    options.sourceIds && options.sourceIds.length > 0 ? new Set(options.sourceIds) : null;
  const enabledSources = configs.sources.sources.filter((s) =>
    requestedSet ? requestedSet.has(s.id) : s.enabled
  );

  let sourcesScanned = 0;
  let postsSeen = 0;
  let postsNew = 0;
  let postsUpdated = 0;
  let threadExpansions = 0;

  if (enabledSources.length === 0) {
    db.finishRun(runId, {
      status: 'failed',
      sourcesScanned: 0,
      postsSeen: 0,
      postsNew: 0,
      postsUpdated: 0,
      errorMessage: 'No enabled sources configured.',
    });
    return {
      runId,
      status: 'failed',
      sourcesScanned: 0,
      postsSeen: 0,
      postsNew: 0,
      postsUpdated: 0,
      threadExpansions: 0,
      errorMessage: 'No enabled sources configured.',
    };
  }

  const collected = new Map<string, RawThreadPost>();
  const postCutoffMs = new Map<string, number>();
  const context = await openPersistentBrowser(paths.profileDir, { headless });

  try {
    const page = context.pages()[0] ?? (await context.newPage());

    for (const source of enabledSources) {
      const lastScrapedAt = db.getNewestPostedAt('search', source.id);
      const cutoff = resolveEffectiveCutoff({
        lookbackDays,
        lastScrapedAt,
        useCheckpoint,
      });
      const targetUrl = buildSourceUrl(source, lookbackDays, cutoff.afterDate);
      console.log(
        `[SCRAPE] (${sourcesScanned + 1}/${enabledSources.length}) ${source.label} -> cutoff ${cutoff.afterDate} (${cutoff.source})`
      );

      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await sleep(randomBetween(configs.sources.pacing.minDelayMs, configs.sources.pacing.maxDelayMs));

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
        console.log(`[SCRAPE] Paused (${status}): ${gate.reason}`);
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

      const sourceUrls = new Set<string>();
      const guard = new ScrollGuard({
        maxAccepted: configs.sources.maxAcceptedPerSource ?? 40,
        maxConsecutiveOld: configs.sources.maxConsecutiveOldPosts ?? 8,
        maxConsecutiveExisting: configs.sources.maxConsecutiveExistingPosts ?? 15,
        maxSinceLastAccepted: configs.sources.maxPostsSinceLastAccepted ?? 25,
        maxStaleScrolls: 3,
      });

      let skippedOld = 0;
      let skippedExisting = 0;
      let stopReason: ScrollStopReason = null;

      for (let scroll = 0; scroll < configs.sources.maxScrollsPerSource; scroll++) {
        const cards = await extractFeedCards(page);
        let seenThisScroll = 0;

        for (const card of cards) {
          if (sourceUrls.has(card.url)) continue;
          sourceUrls.add(card.url);
          seenThisScroll++;

          const isOld = !isWithinCutoff(card.postedAt, cutoff.cutoffMs);
          const existsInDb = db.hasPostUrl(card.url, 'search');
          const normalized = normalizeToRawPost(card, source);
          const isAccepted = !isOld && looksLikeHiringPost(normalized);

          stopReason = guard.recordPost({ isOld, existsInDb, isAccepted });

          if (isOld) {
            skippedOld++;
          } else if (existsInDb) {
            skippedExisting++;
          } else if (!collected.has(card.url)) {
            collected.set(card.url, { ...normalized, dataset: 'search' });
            postCutoffMs.set(card.url, cutoff.cutoffMs);
          }

          if (stopReason) break;
        }

        if (stopReason) break;
        stopReason = guard.recordScroll(seenThisScroll);
        if (stopReason) break;

        await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.85));
        await sleep(configs.sources.pacing.scrollWaitMs);
      }

      sourcesScanned++;
      console.log(
        `         Scanned ${sourceUrls.size} cards from ${source.id} (${guard.acceptedCount} accepted, skipped ${skippedOld} old, ${skippedExisting} existing) — ${guard.describeStop(stopReason, lookbackDays)}.`
      );
      if (sourcesScanned < enabledSources.length) {
        await sleep(configs.sources.pacing.betweenSourcesMs);
      }
    }

    const candidates = Array.from(collected.values());
    postsSeen = candidates.length;
    const toExpand = candidates
      .filter((post) => shouldExpandThread(post))
      .slice(0, configs.sources.maxThreadExpansionsPerRun);

    console.log(
      `[SCRAPE] Feed scan complete (${candidates.length} unique posts). Expanding ${toExpand.length} candidate threads...`
    );

    for (const post of toExpand) {
      try {
        console.log(`[EXPAND] (${threadExpansions + 1}/${toExpand.length}) @${post.author} -> ${post.url}`);
        await page.goto(post.url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
        await sleep(randomBetween(configs.sources.pacing.minDelayMs, configs.sources.pacing.maxDelayMs));

        const gate = await detectGateState(page);
        if (gate.state !== 'ok') {
          console.log(`[SCRAPE] Stopping thread expansion early (${gate.state}): ${gate.reason}`);
          break;
        }

        const chain = await extractSelfReplyChain(page, post.author);
        if (chain.parts.length > 0) {
          post.threadParts = chain.parts.slice(1);
          post.links = Array.from(new Set([...post.links, ...chain.links]));
          if (!post.postedAt && chain.postedAt) post.postedAt = chain.postedAt;
        }
        threadExpansions++;
      } catch (err) {
        console.log(`[SCRAPE] Thread expansion skipped for ${post.url}: ${(err as Error).message}`);
      }
    }

    if (options.debugDump) {
      const dumpPath = path.join(paths.logsDir, `dump-run-${runId}.json`);
      fs.writeFileSync(dumpPath, JSON.stringify(candidates, null, 2), 'utf8');
      console.log(`[SCRAPE] Debug dump saved to ${dumpPath}`);
    }

    const fallbackCutoffMs = Date.now() - (lookbackDays + 1) * 86_400_000;
    const freshCandidates = candidates.filter((post) =>
      isWithinCutoff(post.postedAt, postCutoffMs.get(post.url) ?? fallbackCutoffMs)
    );

    console.log(`[SCRAPE] Buffering ${freshCandidates.length} neutral posts into scraper.sqlite...`);
    for (const post of freshCandidates) {
      if (isNonComputerOnlyPost(post.text)) continue;
      const res = db.upsertCollectedPost(post, 'search');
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
      `[SCRAPE] Run #${runId} done: seen=${postsSeen}, new=${postsNew}, updated=${postsUpdated}, expanded=${threadExpansions}`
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
    console.log(`[SCRAPE] Run #${runId} failed: ${message}`);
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
