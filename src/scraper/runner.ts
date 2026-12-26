import fs from 'node:fs';
import path from 'node:path';
import type { AppPaths, LoadedConfigs } from '../config.js';
import type { LeadDatabase } from '../db.js';
import { writeDigests } from '../digest.js';
import { enrichWithLlm, isLlmEnabled } from '../llm.js';
import { evaluatePost } from '../scorer.js';
import type { RawThreadPost, RunRecord } from '../types.js';
import { detectGateState, openPersistentBrowser, randomBetween, sleep } from './browser.js';
import { buildSourceUrl, extractFeedCards, extractSelfReplyChain, normalizeToRawPost } from './parser.js';
import { resolveEffectiveCutoff, ScrollGuard, type ScrollStopReason } from './scroll-guard.js';

export type ScrapePhase = 'idle' | 'scanning' | 'expanding' | 'saving' | 'done';

export interface ScrapeProgressEvent {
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

export interface ScrapeSummary {
  runId: number;
  status: RunRecord['status'];
  sourcesScanned: number;
  postsSeen: number;
  postsNew: number;
  postsNewPassed: number;
  postsUpdated: number;
  postsDeduped: number;
  postsPassed: number;
  postsExcluded: number;
  threadExpansions: number;
  errorMessage?: string;
}

function isWithinCutoff(postedAt: string | null, cutoffMs: number): boolean {
  if (!postedAt) return true;
  const ts = Date.parse(postedAt);
  if (!Number.isFinite(ts)) return true;
  return ts >= cutoffMs;
}

function shouldExpandThread(
  post: RawThreadPost,
  configs: LoadedConfigs
): boolean {
  const lower = post.text.toLowerCase();
  const hasHiringCue =
    /\b(hiring|loker|lowongan|dibutuhkan|looking\s+for|open\s+position|vacancy|we'?re\s+hiring)\b/i.test(
      lower
    );
  if (!hasHiringCue) return false;

  // Skip obvious hard exclusions / non-dev-only posts so we don't waste thread expansions
  const preEval = evaluatePost(post, configs.profile, configs.scoring);
  if (preEval.excluded) return false;

  const hasFraction = Boolean(post.hasThreadFraction) || /\b1\s*\/\s*[2-9]\b/.test(lower);
  const hasDevOrEng = preEval.extracted.roleCategories.some((c) => c === 'dev' || c === 'eng');
  return hasFraction || (hasDevOrEng && !/https?:\/\/|forms\.gle/i.test(post.text));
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

export async function runProbeFlow(paths: AppPaths, configs: LoadedConfigs): Promise<string> {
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
  configs: LoadedConfigs,
  db: LeadDatabase,
  options: {
    headless?: boolean;
    debugDump?: boolean;
    sourceIds?: string[];
    lookbackDays?: number;
    sinceLastScrape?: boolean;
    signal?: AbortSignal;
    onEvent?: (event: ScrapeProgressEvent) => void;
  } = {}
): Promise<ScrapeSummary> {
  const useCheckpoint = options.sinceLastScrape !== false;
  const runId = db.startRun();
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
  let postsNewPassed = 0;
  let postsUpdated = 0;
  let postsDeduped = 0;
  let postsPassed = 0;
  let postsExcluded = 0;
  let threadExpansions = 0;

  const emit = (
    phase: ScrapePhase,
    patch: Partial<Omit<ScrapeProgressEvent, 'phase' | 'runId'>> = {}
  ) => {
    if (patch.log) console.log(patch.log);
    options.onEvent?.({
      phase,
      runId,
      sourceIndex: patch.sourceIndex ?? sourcesScanned,
      sourceTotal: enabledSources.length,
      sourceLabel: patch.sourceLabel,
      expandIndex: patch.expandIndex ?? threadExpansions,
      expandTotal: patch.expandTotal ?? 0,
      postsSeen: patch.postsSeen ?? postsSeen,
      log: patch.log,
    });
  };

  if (enabledSources.length === 0) {
    db.finishRun(runId, {
      status: 'failed',
      sourcesScanned: 0,
      postsSeen: 0,
      postsNew: 0,
      postsUpdated: 0,
      postsDeduped: 0,
      postsPassed: 0,
      postsExcluded: 0,
      errorMessage: 'No sources selected.',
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
      errorMessage: 'No sources selected.',
    };
  }

  const collected = new Map<string, RawThreadPost>();
  const postCutoffMs = new Map<string, number>();
  const context = await openPersistentBrowser(paths.profileDir, { headless });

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
    emit('done', { log: `[SCRAPE] Run #${runId} cancelled by user.` });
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

    for (const source of enabledSources) {
      if (options.signal?.aborted) {
        return finishCancelled();
      }
      const lastScrapedAt = db.getNewestPostedAt('search', source.id);
      const cutoff = resolveEffectiveCutoff({
        lookbackDays,
        lastScrapedAt,
        useCheckpoint,
      });
      const targetUrl = buildSourceUrl(source, lookbackDays, cutoff.afterDate);
      emit('scanning', {
        sourceIndex: sourcesScanned + 1,
        sourceLabel: source.label,
        postsSeen: collected.size,
        log: `[SCRAPE] (${sourcesScanned + 1}/${enabledSources.length}) ${source.label} -> cutoff ${cutoff.afterDate} (${cutoff.source})`,
      });

      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await sleep(randomBetween(configs.sources.pacing.minDelayMs, configs.sources.pacing.maxDelayMs));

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
        emit('done', { log: `[SCRAPE] Paused (${status}): ${gate.reason}` });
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
        if (options.signal?.aborted) {
          return finishCancelled();
        }
        const cards = await extractFeedCards(page);
        let seenThisScroll = 0;

        for (const card of cards) {
          if (sourceUrls.has(card.url)) continue;
          sourceUrls.add(card.url);
          seenThisScroll++;

          const isOld = !isWithinCutoff(card.postedAt, cutoff.cutoffMs);
          const existsInDb = db.hasLeadUrl(card.url, 'search');
          const normalized = normalizeToRawPost(card, source);
          const isAccepted =
            !isOld &&
            (() => {
              const ev = evaluatePost(normalized, configs.profile, configs.scoring);
              return ev.passed && !ev.excluded;
            })();

          stopReason = guard.recordPost({ isOld, existsInDb, isAccepted });

          if (isOld) {
            skippedOld++;
          } else if (existsInDb) {
            skippedExisting++;
          } else if (!collected.has(card.url)) {
            collected.set(card.url, normalized);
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
      emit('scanning', {
        sourceIndex: sourcesScanned,
        sourceLabel: source.label,
        postsSeen: collected.size,
        log: `         Scanned ${sourceUrls.size} cards from ${source.id} (${guard.acceptedCount} accepted, skipped ${skippedOld} old, ${skippedExisting} existing) — ${guard.describeStop(stopReason, lookbackDays)}.`,
      });
      if (sourcesScanned < enabledSources.length) {
        await sleep(configs.sources.pacing.betweenSourcesMs);
      }
    }

    // Expand author self-reply chains (1/N) for candidate posts
    const candidates = Array.from(collected.values());
    postsSeen = candidates.length;
    const toExpand = candidates
      .filter((post) => shouldExpandThread(post, configs))
      .slice(0, configs.sources.maxThreadExpansionsPerRun);

    emit('expanding', {
      expandIndex: 0,
      expandTotal: toExpand.length,
      postsSeen,
      log: `[SCRAPE] Feed scan complete (${candidates.length} unique posts). Expanding ${toExpand.length} candidate threads...`,
    });

    for (const post of toExpand) {
      if (options.signal?.aborted) {
        return finishCancelled();
      }
      try {
        emit('expanding', {
          expandIndex: threadExpansions + 1,
          expandTotal: toExpand.length,
          sourceLabel: `@${post.author}`,
          postsSeen,
          log: `[EXPAND] (${threadExpansions + 1}/${toExpand.length}) @${post.author} -> ${post.url}`,
        });
        await page.goto(post.url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
        await sleep(randomBetween(configs.sources.pacing.minDelayMs, configs.sources.pacing.maxDelayMs));

        const gate = await detectGateState(page);
        if (gate.state !== 'ok') {
          emit('expanding', {
            expandIndex: threadExpansions,
            expandTotal: toExpand.length,
            postsSeen,
            log: `[SCRAPE] Stopping thread expansion early (${gate.state}): ${gate.reason}`,
          });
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
        emit('expanding', {
          expandIndex: threadExpansions,
          expandTotal: toExpand.length,
          postsSeen,
          log: `[SCRAPE] Thread expansion skipped for ${post.url}: ${(err as Error).message}`,
        });
      }
    }

    if (options.debugDump) {
      const dumpPath = path.join(paths.logsDir, `dump-run-${runId}.json`);
      fs.writeFileSync(dumpPath, JSON.stringify(candidates, null, 2), 'utf8');
      emit('saving', { postsSeen, log: `[SCRAPE] Debug dump saved to ${dumpPath}` });
    }

    // Re-check effective cutoff after thread expansion in case postedAt was missing on the feed card
    const fallbackCutoffMs = Date.now() - (lookbackDays + 1) * 86_400_000;
    const freshCandidates = candidates.filter((post) =>
      isWithinCutoff(post.postedAt, postCutoffMs.get(post.url) ?? fallbackCutoffMs)
    );
    const droppedOldAfterExpand = candidates.length - freshCandidates.length;
    if (droppedOldAfterExpand > 0) {
      emit('saving', {
        expandIndex: toExpand.length,
        expandTotal: toExpand.length,
        postsSeen,
        log: `[SCRAPE] Dropped ${droppedOldAfterExpand} post(s) older than ${lookbackDays}d after checking thread timestamps.`,
      });
    }

    emit('saving', {
      expandIndex: toExpand.length,
      expandTotal: toExpand.length,
      postsSeen,
      log: `[SCRAPE] Scoring & safely merging ${freshCandidates.length} posts into SQLite...`,
    });

    const llmActive = isLlmEnabled();
    for (const post of freshCandidates) {
      const evaluation = evaluatePost(post, configs.profile, configs.scoring);
      let llmSummary: string | null = null;
      if (llmActive && evaluation.passed && !evaluation.excluded) {
        const llm = await enrichWithLlm(post);
        if (llm?.summary) llmSummary = llm.summary;
      }

      const res = db.upsertLead(post, evaluation, {
        dedupeWindowDays: configs.sources.dedupeWindowDays,
        llmSummary,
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

    const passedLeads = db.listLeads({ sortBy: 'pinScore', sortDir: 'desc', limit: 500 });
    const digestPaths = writeDigests(passedLeads, paths.digestsDir, `run-${runId}`);
    writeDigests(passedLeads, paths.digestsDir, 'latest');

    emit('done', {
      expandIndex: toExpand.length,
      expandTotal: toExpand.length,
      postsSeen,
      log: `[SCRAPE] Run #${runId} done: seen=${postsSeen}, new=${postsNew} (${postsNewPassed} passed), updated=${postsUpdated}, deduped=${postsDeduped}, excluded=${postsExcluded}, expanded=${threadExpansions}`,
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
    emit('done', { log: `[SCRAPE] Run #${runId} failed: ${message}` });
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
