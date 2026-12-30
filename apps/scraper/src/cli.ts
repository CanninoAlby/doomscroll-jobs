import type { DatasetKind } from '@doomscroll/shared';
import { ScraperBufferDatabase } from './buffer-db.js';
import { ensureDirs, getAppPaths, loadConfigs, loadEnvFile } from './config.js';
import { pushIngestBatches } from './ingest-client.js';
import { runAccountsScrape } from './scraper/account-runner.js';
import { runLoginFlow, runProbeFlow, runScrape, type ScrapeSummary } from './scraper/runner.js';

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
  const configs = loadConfigs(paths.root);

  switch (command) {
    case 'login': {
      await runLoginFlow(paths);
      return;
    }
    case 'probe': {
      await runProbeFlow(paths, configs);
      return;
    }
    case 'scrape': {
      const datasets = parseDatasets(args);
      if (!datasets) {
        process.exitCode = 1;
        return;
      }
      const headless = hasFlag(args, '--headless') ? true : undefined;
      const debugDump = hasFlag(args, '--debug-dump');
      const db = new ScraperBufferDatabase(paths.bufferDbPath, {
        legacyLeadsDbPath: paths.legacyLeadsDbPath,
      });
      try {
        let worstExitCode = 0;
        for (const dataset of datasets) {
          const summary =
            dataset === 'accounts'
              ? await runAccountsScrape(paths, configs, db, { headless })
              : await runScrape(paths, configs, db, { headless, debugDump });
          console.log(
            `[SCRAPE] dataset=${dataset} status=${summary.status} sources=${summary.sourcesScanned} seen=${summary.postsSeen} new=${summary.postsNew} updated=${summary.postsUpdated} pending=${db.countPending(dataset)}`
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
      const pushAll = hasFlag(args, '--all');
      const headless = hasFlag(args, '--headless') ? true : undefined;
      const debugDump = hasFlag(args, '--debug-dump');
      const limit = Number(getFlagValue(args, '--limit') ?? 500);

      const db = new ScraperBufferDatabase(paths.bufferDbPath, {
        legacyLeadsDbPath: paths.legacyLeadsDbPath,
      });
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

          const buffered = db.listPostsForPush(dataset, { all: pushAll, limit });
          const idByUrl = new Map<string, number>();
          for (const rec of buffered) {
            idByUrl.set(rec.post.url, rec.id);
          }
          const rawPosts = buffered.map((rec) => rec.post);

          const result = await pushIngestBatches(
            dataset,
            rawPosts,
            {
              ingestUrl,
              token,
              batchSize: 25,
              onBatchSuccess: (_idx, batch) => {
                const ids = batch
                  .map((p) => idByUrl.get(p.url))
                  .filter((id): id is number => typeof id === 'number');
                db.markPostsPushed(ids);
              },
            },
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

          console.log(
            `[SCRAPE:PUSH:${dataset.toUpperCase()}]`,
            JSON.stringify({ ...result, remainingPending: db.countPending(dataset) }, null, 2)
          );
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
    case 'cloud:create-user': {
      const baseUrl = (getFlagValue(args, '--url') ?? process.env.CLOUD_ADMIN_URL ?? '')
        .trim()
        .replace(/\/+$/, '');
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
        console.error(
          'Usage: npm run cloud:create-user -- --email <email> --name "<name>" --password "<min 8 chars>"'
        );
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
    default: {
      console.log(`DoomScroll Jobs Scraper CLI
Root: ${paths.root}
Data: ${paths.dataDir}
Config: ${paths.configDir}

Commands:
  login                               Open Chromium to log into Threads manually (saves persistent profile)
  probe                               Verify live DOM selectors on first enabled source & dump report
  scrape [--dataset search|accounts|both] [--headless] [--debug-dump]
                                      Collect neutral hiring posts into data/scraper.sqlite
  scrape:push [--from-db] [--all] [--dataset search|accounts|both] [--headless] [--debug-dump] [--limit <n>]
                                      Push pending buffered posts (or scrape + push) to CLOUD_INGEST_URL
  cloud:create-user --email --name    Provision a cloud user account via CLOUD_ADMIN_TOKEN (owner-only)`);
    }
  }
}

main().catch((err) => {
  console.error('[ERROR]', err);
  process.exitCode = 1;
});
