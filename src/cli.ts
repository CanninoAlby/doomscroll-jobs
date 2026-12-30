import fs from 'node:fs';
import path from 'node:path';
import { ensureDirs, getAppPaths, loadConfigs, loadEnvFile } from './config.js';
import { LeadDatabase } from './db.js';
import { writeDigests } from './digest.js';
import { buildFeedbackReport } from './feedback.js';
import { leadRecordToRawPost, pushIngestBatches } from './ingest-client.js';
import { evaluatePost } from './scorer.js';
import { runAccountsScrape } from './scraper/account-runner.js';
import { isDmBrowserOpen, probeDmUi } from './scraper/dm-browser.js';
import { runLoginFlow, runProbeFlow, runScrape, type ScrapeSummary } from './scraper/runner.js';
import { startDashboardServer } from './server.js';
import type { DatasetKind, LeadStatus } from './types.js';

loadEnvFile();

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  return undefined;
}

function parseDatasets(args: string[]): DatasetKind[] | null {
  const idx = args.indexOf('--dataset');
  if (idx < 0) return ['search'];
  const raw = args[idx + 1];
  if (!raw || raw.startsWith('--')) {
    console.error('Missing value for --dataset. Expected search, accounts, or both.');
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'search') return ['search'];
  if (normalized === 'accounts') return ['accounts'];
  if (normalized === 'both' || normalized === 'all') return ['search', 'accounts'];
  console.error(`Invalid --dataset value "${raw}". Expected search, accounts, or both.`);
  return null;
}

function exitCodeForStatus(status: ScrapeSummary['status']): number {
  if (status === 'completed') return 0;
  if (status === 'paused_auth') return 2;
  if (status === 'paused_challenge') return 3;
  return 1;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0] ?? 'help';
  const paths = getAppPaths();
  ensureDirs(paths);
  const configs = loadConfigs();

  switch (command) {
    case 'login': {
      await runLoginFlow(paths);
      return;
    }
    case 'probe': {
      await runProbeFlow(paths, configs);
      return;
    }
    case 'probe-dm': {
      const handle = args[1];
      if (!handle) {
        console.error('Usage: probe-dm <@threads_handle>');
        process.exitCode = 1;
        return;
      }
      await probeDmUi(paths, handle);
      return;
    }
    case 'scrape': {
      const datasets = parseDatasets(args);
      if (!datasets) {
        process.exitCode = 1;
        return;
      }
      if (isDmBrowserOpen()) {
        console.error('[LOCK] DM browser window is open — close it before launching a scrape.');
        process.exitCode = 4;
        return;
      }
      const headless = hasFlag(args, '--headless') ? true : undefined;
      const debugDump = hasFlag(args, '--debug-dump');
      const db = new LeadDatabase(paths.dbPath);
      try {
        let worstExitCode = 0;
        for (const dataset of datasets) {
          const summary =
            dataset === 'accounts'
              ? await runAccountsScrape(paths, configs, db, { headless })
              : await runScrape(paths, configs, db, { headless, debugDump });
          console.log(
            `[SCRAPE] dataset=${dataset} status=${summary.status} sources=${summary.sourcesScanned} seen=${summary.postsSeen} new=${summary.postsNew} updated=${summary.postsUpdated}`
          );
          const code = exitCodeForStatus(summary.status);
          if (code > worstExitCode) worstExitCode = code;
          if (summary.status === 'paused_auth' || summary.status === 'paused_challenge') {
            break;
          }
        }
        if (worstExitCode !== 0) {
          process.exitCode = worstExitCode;
        }
      } finally {
        db.close();
      }
      return;
    }
    case 'scrape:push': {
      const datasets = parseDatasets(args);
      if (!datasets) {
        process.exitCode = 1;
        return;
      }
      const ingestUrl = getFlagValue(args, '--url') ?? process.env.CLOUD_INGEST_URL ?? '';
      const token = process.env.CLOUD_INGEST_TOKEN ?? '';
      const fromDbOnly = hasFlag(args, '--from-db');
      const headless = hasFlag(args, '--headless') ? true : undefined;
      const debugDump = hasFlag(args, '--debug-dump');
      const limit = Number(getFlagValue(args, '--limit') ?? 200);

      if (!fromDbOnly && isDmBrowserOpen()) {
        console.error('[LOCK] DM browser window is open — close it before running scrape:push.');
        process.exitCode = 4;
        return;
      }

      const db = new LeadDatabase(paths.dbPath);
      try {
        let worstExitCode = 0;
        for (const dataset of datasets) {
          const startedAt = new Date().toISOString();
          let scrapeStatus: 'completed' | 'paused_auth' | 'paused_challenge' | 'failed' = 'completed';
          let sourcesScanned = 0;
          let errorMessage: string | null = null;
          if (!fromDbOnly) {
            const summary =
              dataset === 'accounts'
                ? await runAccountsScrape(paths, configs, db, { headless })
                : await runScrape(paths, configs, db, { headless, debugDump });
            sourcesScanned = summary.sourcesScanned;
            if (summary.status !== 'completed') {
              scrapeStatus =
                summary.status === 'paused_auth'
                  ? 'paused_auth'
                  : summary.status === 'paused_challenge'
                  ? 'paused_challenge'
                  : 'failed';
              errorMessage = summary.errorMessage ?? null;
            }
          }

          const leads = db.listLeads({ dataset, includeExcluded: true, limit: Math.max(1, Math.min(1000, limit)) });
          const rawPosts = leads.map(leadRecordToRawPost);
          const result = await pushIngestBatches(
            dataset,
            rawPosts,
            { ingestUrl, token, batchSize: 25 },
            {
              dataset,
              startedAt,
              finishedAt: new Date().toISOString(),
              status: scrapeStatus,
              sourcesScanned,
              postsSeen: rawPosts.length,
              errorMessage,
            }
          );
          console.log(`[SCRAPE:PUSH:${dataset.toUpperCase()}]`, JSON.stringify(result, null, 2));
          const code = exitCodeForStatus(scrapeStatus);
          if (code > worstExitCode) worstExitCode = code;
          if (!fromDbOnly && (scrapeStatus === 'paused_auth' || scrapeStatus === 'paused_challenge')) {
            break;
          }
        }
        if (worstExitCode !== 0) {
          process.exitCode = worstExitCode;
        }
      } finally {
        db.close();
      }
      return;
    }
    case 'seed-fixture': {
      const fixturePath = path.join(paths.root, 'fixtures', 'pinned-eval.json');
      const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as {
        positives: Array<{
          url: string;
          author: string;
          tag: string | null;
          postedAt: string;
          text: string;
        }>;
      };
      const db = new LeadDatabase(paths.dbPath);
      try {
        for (const pin of fixture.positives) {
          const post = {
            url: pin.url,
            author: pin.author,
            text: pin.text,
            threadParts: [],
            links: [],
            tag: pin.tag,
            postedAt: pin.postedAt,
            sourceId: 'fixture-pin',
          };
          const ev = evaluatePost(post, configs.profile, configs.scoring);
          const res = db.upsertLead(post, ev, { dedupeWindowDays: configs.sources.dedupeWindowDays });
          db.updateLeadStatus(res.id, 'pinned');
        }
        const passed = db.listLeads({ sortBy: 'pinScore', sortDir: 'desc' });
        writeDigests(passed, paths.digestsDir, 'latest');
        console.log(`[SEED] Seeded ${fixture.positives.length} pinned fixture posts into ${paths.dbPath}`);
      } finally {
        db.close();
      }
      return;
    }
    case 'rescore': {
      const db = new LeadDatabase(paths.dbPath);
      try {
        const all = db.listLeads({ includeExcluded: true, limit: 1000 });
        for (const lead of all) {
          const ev = evaluatePost(
            {
              url: lead.url,
              author: lead.author,
              text: lead.rawText,
              threadParts: lead.threadParts,
              links: lead.links,
              tag: lead.tag,
              postedAt: lead.postedAt,
              sourceId: lead.sourceIds[0] ?? 'manual',
            },
            configs.profile,
            configs.scoring
          );
          db.updateEvaluation(lead.id, ev);
        }
        console.log(`[RESCORE] Updated ${all.length} leads.`);
      } finally {
        db.close();
      }
      return;
    }
    case 'dedupe': {
      const db = new LeadDatabase(paths.dbPath);
      try {
        const res = db.dedupeExistingLeads();
        console.log(`[DEDUPE] Marked ${res.markedDuplicates} duplicate lead(s) as excluded ('duplicate').`);
        for (const pair of res.pairs) {
          console.log(`  kept #${pair.keptId} (@${pair.keptAuthor}) <- dropped #${pair.droppedId} (@${pair.droppedAuthor})`);
        }
      } finally {
        db.close();
      }
      return;
    }
    case 'list': {
      const db = new LeadDatabase(paths.dbPath);
      try {
        const status = (getFlagValue(args, '--status') ?? 'all') as LeadStatus | 'all';
        const leads = db.listLeads({ status, limit: Number(getFlagValue(args, '--limit') ?? 30) });
        if (leads.length === 0) {
          console.log('No leads found.');
          return;
        }
        console.table(
          leads.map((l) => ({
            id: l.id,
            status: l.status,
            pin: l.pinScore,
            cv: l.cvScore,
            author: `@${l.author}`,
            roles: l.roles.slice(0, 2).join(', '),
            location: `${l.location} (${l.workMode})`,
            apply: l.applyMethods.join('/'),
          }))
        );
      } finally {
        db.close();
      }
      return;
    }
    case 'set-status': {
      const id = Number(args[1]);
      const status = args[2] as LeadStatus;
      const valid: LeadStatus[] = ['new', 'pinned', 'applied', 'dismissed'];
      if (!Number.isFinite(id) || !valid.includes(status)) {
        console.error('Usage: set-status <id> <new|pinned|applied|dismissed>');
        process.exitCode = 1;
        return;
      }
      const db = new LeadDatabase(paths.dbPath);
      try {
        const updated = db.updateLeadStatus(id, status);
        console.log(updated ? `[TRIAGE] #${id} -> ${updated.status}` : `Lead #${id} not found.`);
      } finally {
        db.close();
      }
      return;
    }
    case 'digest': {
      const db = new LeadDatabase(paths.dbPath);
      try {
        const leads = db.listLeads({ includeExcluded: false, limit: 500 });
        const out = writeDigests(leads, paths.digestsDir, 'latest');
        console.log(`[DIGEST] Wrote:\n  ${out.markdown}\n  ${out.json}\n  ${out.csv}`);
      } finally {
        db.close();
      }
      return;
    }
    case 'feedback': {
      const db = new LeadDatabase(paths.dbPath);
      try {
        const leads = db.listLeads({ includeExcluded: false, limit: 1000 });
        const report = buildFeedbackReport(leads, configs.scoring);
        const outPath = path.join(paths.digestsDir, 'feedback-suggestions.json');
        fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
        console.log(`[FEEDBACK] Saved manual weight suggestions to ${outPath}`);
        console.log(JSON.stringify(report.suggestedWeightAdjustments, null, 2));
      } finally {
        db.close();
      }
      return;
    }
    case 'cloud:create-user': {
      const baseUrl = (getFlagValue(args, '--url') ?? process.env.CLOUD_ADMIN_URL ?? '').trim().replace(/\/+$/, '');
      const token = (process.env.CLOUD_ADMIN_TOKEN ?? '').trim();
      const email = (getFlagValue(args, '--email') ?? '').trim().toLowerCase();
      const name = (getFlagValue(args, '--name') ?? '').trim();
      const password = getFlagValue(args, '--password') ?? process.env.NEW_USER_PASSWORD ?? '';

      if (!/^https?:\/\/\S+$/i.test(baseUrl)) {
        console.error('Missing or invalid CLOUD_ADMIN_URL in .env (or pass --url https://...).');
        process.exitCode = 1;
        return;
      }
      if (!token) {
        console.error('Missing CLOUD_ADMIN_TOKEN in .env.');
        process.exitCode = 1;
        return;
      }
      if (!email || !password || password.length < 8) {
        console.error('Usage: npm run cloud:create-user -- --email <email> --name "<name>" --password "<min 8 chars>"');
        process.exitCode = 1;
        return;
      }

      const res = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ email, name: name || email.split('@')[0], password }),
      });
      const text = await res.text();
      if (!res.ok) {
        console.error(`[CLOUD:CREATE-USER] Failed HTTP ${res.status}: ${text}`);
        process.exitCode = 1;
        return;
      }
      console.log('[CLOUD:CREATE-USER]', text);
      return;
    }
    case 'serve': {
      const db = new LeadDatabase(paths.dbPath);
      const port = Number(getFlagValue(args, '--port') ?? process.env.DASHBOARD_PORT ?? 4173);
      const server = startDashboardServer(paths, configs, db, port);
      const shutdown = () => {
        server.close(() => {
          db.close();
          process.exit(0);
        });
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      return;
    }
    default: {
      console.log(`DoomScroll Jobs CLI
Commands:
  login                               Open Chromium to log into Threads manually (saves persistent profile)
  probe                               Verify live DOM selectors on first enabled source & dump report
  probe-dm <@handle>                  Inspect live Threads profile DM buttons/composer (never sends)
  scrape [--dataset search|accounts|both] [--headless] [--debug-dump]
                                      Run search/tags and/or curated accounts scrape, score, digest
  scrape:push [--from-db] [--dataset search|accounts|both] [--headless] [--debug-dump]
                                      Push scraped posts from local runner/SQLite to CLOUD_INGEST_URL
  cloud:create-user --email --name    Provision a cloud user account via ADMIN_API_TOKEN (owner-only)
  seed-fixture                        Seed the 6 pinned eval posts into SQLite to preview dashboard
  rescore                             Re-score all stored leads after editing config/*.json
  dedupe                              Deduplicate existing same- & cross-author reposts in SQLite
  list [--status <st>] [--limit <n>]  Print table of leads
  set-status <id> <status>            Update lead status (new|pinned|applied|dismissed)
  digest                              Regenerate digests/digest-latest.{md,json,csv}
  feedback                            Export suggested scoring.json tweaks from pinned/dismissed leads
  serve [--port <p>]                  Serve local review dashboard & REST API on 127.0.0.1`);
    }
  }
}

main().catch((err) => {
  console.error('[ERROR]', err);
  process.exitCode = 1;
});
