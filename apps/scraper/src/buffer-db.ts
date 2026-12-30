import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  buildContentHashInput,
  canonicalizeThreadUrl,
  type DatasetKind,
  type RawThreadPost,
} from '@doomscroll/shared';

export type ScrapeRunStatus =
  | 'running'
  | 'completed'
  | 'paused_auth'
  | 'paused_challenge'
  | 'cancelled'
  | 'failed';

export interface BufferPostRecord {
  id: number;
  dataset: DatasetKind;
  canonicalUrl: string;
  post: RawThreadPost;
  pushedAt: string | null;
}

export interface UpsertCollectedResult {
  id: number;
  action: 'inserted' | 'updated' | 'unchanged';
}

export interface BufferFinishRunPatch {
  status: ScrapeRunStatus;
  sourcesScanned: number;
  postsSeen: number;
  postsNew: number;
  postsUpdated: number;
  postsPushed?: number;
  errorMessage?: string | null;
}

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function mergeUniqueStrings(a: string[], b: string[]): string[] {
  return Array.from(
    new Set([...a, ...b].filter((s) => typeof s === 'string' && s.trim().length > 0))
  );
}

function computeContentHashSync(author: string, text: string): string {
  const normalized = buildContentHashInput(author, text);
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}

export class ScraperBufferDatabase {
  private readonly db: DatabaseSync;

  constructor(
    dbPath: string,
    options: { legacyLeadsDbPath?: string } = {}
  ) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.migrate();

    if (options.legacyLeadsDbPath) {
      this.seedCutoffsFromLegacyIfNeeded(options.legacyLeadsDbPath);
    }
  }

  private migrate(): void {
    this.db.exec(`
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
    `);
  }

  /**
   * One-time read-only cutoff seed from legacy single-user `data/leads.sqlite`.
   * Never mutates or deletes the legacy database file.
   */
  private seedCutoffsFromLegacyIfNeeded(legacyPath: string): number {
    if (!legacyPath || !fs.existsSync(legacyPath)) return 0;

    const postCount = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM collected_posts').get() as { cnt: number }
    ).cnt;
    const seedCount = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM cutoff_seeds').get() as { cnt: number }
    ).cnt;
    if (postCount > 0 || seedCount > 0) return 0;

    let legacy: DatabaseSync | null = null;
    try {
      legacy = new DatabaseSync(legacyPath, { readOnly: true });
      const tableCheck = legacy
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'leads'")
        .get() as { name: string } | undefined;
      if (!tableCheck) return 0;

      const insertSeed = this.db.prepare(`
        INSERT OR IGNORE INTO cutoff_seeds (dataset, source_key, max_posted_at)
        VALUES (?, ?, ?)
      `);

      let seeded = 0;

      // Seed per dataset + author for curated accounts (accounts cutoffs are keyed by handle)
      const accRows = legacy
        .prepare(`
          SELECT lower(author) AS source_key, MAX(posted_at) AS max_posted_at
          FROM leads
          WHERE dataset = 'accounts' AND posted_at IS NOT NULL AND trim(posted_at) != ''
          GROUP BY lower(author)
        `)
        .all() as Array<{ source_key: string; max_posted_at: string }>;
      for (const r of accRows) {
        if (!r.source_key || !r.max_posted_at) continue;
        insertSeed.run('accounts', r.source_key, r.max_posted_at);
        seeded++;
      }

      // Seed per dataset + source_id for search (source_ids_json is a JSON array of source IDs)
      const searchRows = legacy
        .prepare(`
          SELECT source_ids_json, posted_at
          FROM leads
          WHERE dataset = 'search' AND posted_at IS NOT NULL AND trim(posted_at) != ''
        `)
        .all() as Array<{ source_ids_json: string | null; posted_at: string }>;

      const maxBySource = new Map<string, string>();
      for (const r of searchRows) {
        const ids = parseJsonArray(r.source_ids_json);
        for (const id of ids) {
          const key = id.trim();
          const prev = maxBySource.get(key);
          if (!prev || r.posted_at > prev) {
            maxBySource.set(key, r.posted_at);
          }
        }
      }
      for (const [sourceKey, maxPostedAt] of maxBySource.entries()) {
        insertSeed.run('search', sourceKey, maxPostedAt);
        seeded++;
      }

      // Also store dataset-level fallback max if available
      for (const ds of ['search', 'accounts'] as const) {
        const dsRow = legacy
          .prepare(`
            SELECT MAX(posted_at) AS max_posted_at
            FROM leads
            WHERE dataset = ? AND posted_at IS NOT NULL AND trim(posted_at) != ''
          `)
          .get(ds) as { max_posted_at: string | null } | undefined;
        if (dsRow?.max_posted_at) {
          insertSeed.run(ds, '*', dsRow.max_posted_at);
        }
      }

      return seeded;
    } catch {
      return 0;
    } finally {
      legacy?.close();
    }
  }

  startRun(dataset: DatasetKind): number {
    const res = this.db
      .prepare(`
        INSERT INTO scrape_runs (dataset, started_at, status)
        VALUES (?, ?, 'running')
      `)
      .run(dataset, new Date().toISOString());
    return Number(res.lastInsertRowid);
  }

  finishRun(runId: number, patch: BufferFinishRunPatch): void {
    this.db
      .prepare(`
        UPDATE scrape_runs
        SET finished_at = ?,
            status = ?,
            sources_scanned = ?,
            posts_seen = ?,
            posts_new = ?,
            posts_updated = ?,
            posts_pushed = ?,
            error_message = ?
        WHERE id = ?
      `)
      .run(
        new Date().toISOString(),
        patch.status,
        patch.sourcesScanned,
        patch.postsSeen,
        patch.postsNew,
        patch.postsUpdated,
        patch.postsPushed ?? 0,
        patch.errorMessage ?? null,
        runId
      );
  }

  hasPostUrl(url: string, dataset: DatasetKind): boolean {
    const canonical = canonicalizeThreadUrl(url);
    const row = this.db
      .prepare('SELECT 1 FROM collected_posts WHERE dataset = ? AND canonical_url = ? LIMIT 1')
      .get(dataset, canonical);
    return Boolean(row);
  }

  /**
   * Returns MAX(posted_at) across collected_posts and read-only legacy cutoff_seeds
   * strictly within the given dataset.
   */
  getNewestPostedAt(dataset: DatasetKind, sourceKey: string): string | null {
    const normalizedKey = sourceKey.trim().toLowerCase().replace(/^@+/, '');

    let maxFromPosts: string | null = null;
    if (dataset === 'accounts') {
      const row = this.db
        .prepare(`
          SELECT MAX(posted_at) AS max_posted_at
          FROM collected_posts
          WHERE dataset = 'accounts'
            AND lower(author) = ?
            AND posted_at IS NOT NULL
            AND trim(posted_at) != ''
        `)
        .get(normalizedKey) as { max_posted_at: string | null } | undefined;
      maxFromPosts = row?.max_posted_at ?? null;
    } else {
      const row = this.db
        .prepare(`
          SELECT MAX(posted_at) AS max_posted_at
          FROM collected_posts
          WHERE dataset = 'search'
            AND lower(source_id) = ?
            AND posted_at IS NOT NULL
            AND trim(posted_at) != ''
        `)
        .get(normalizedKey) as { max_posted_at: string | null } | undefined;
      maxFromPosts = row?.max_posted_at ?? null;
    }

    const seedRow = this.db
      .prepare(`
        SELECT max_posted_at
        FROM cutoff_seeds
        WHERE dataset = ? AND lower(source_key) = ?
        LIMIT 1
      `)
      .get(dataset, normalizedKey) as { max_posted_at: string } | undefined;
    const maxFromSeed = seedRow?.max_posted_at ?? null;

    if (!maxFromPosts) return maxFromSeed;
    if (!maxFromSeed) return maxFromPosts;
    return maxFromPosts >= maxFromSeed ? maxFromPosts : maxFromSeed;
  }

  upsertCollectedPost(post: RawThreadPost, dataset: DatasetKind): UpsertCollectedResult {
    const now = new Date().toISOString();
    const canonical = canonicalizeThreadUrl(post.url);
    const author = post.author.replace(/^@+/, '').trim();
    const contentHash = computeContentHashSync(author, post.text);
    const threadParts = Array.isArray(post.threadParts) ? post.threadParts : [];
    const links = Array.isArray(post.links) ? post.links : [];
    const mediaUrls = Array.isArray(post.mediaUrls) ? post.mediaUrls : [];

    const existing = this.db
      .prepare(`
        SELECT id, raw_text, thread_parts_json, links_json, media_urls_json, posted_at, tag
        FROM collected_posts
        WHERE dataset = ? AND canonical_url = ?
        LIMIT 1
      `)
      .get(dataset, canonical) as
      | {
          id: number;
          raw_text: string;
          thread_parts_json: string;
          links_json: string;
          media_urls_json: string;
          posted_at: string | null;
          tag: string | null;
        }
      | undefined;

    if (!existing) {
      const res = this.db
        .prepare(`
          INSERT INTO collected_posts (
            dataset, canonical_url, url, author, raw_text,
            thread_parts_json, links_json, media_urls_json,
            tag, posted_at, source_id, content_hash,
            first_seen_at, last_seen_at, pushed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        `)
        .run(
          dataset,
          canonical,
          post.url,
          author,
          post.text,
          JSON.stringify(threadParts),
          JSON.stringify(links),
          JSON.stringify(mediaUrls),
          post.tag ?? null,
          post.postedAt ?? null,
          post.sourceId,
          contentHash,
          now,
          now
        );
      return { id: Number(res.lastInsertRowid), action: 'inserted' };
    }

    const oldParts = parseJsonArray(existing.thread_parts_json);
    const oldLinks = parseJsonArray(existing.links_json);
    const oldMedia = parseJsonArray(existing.media_urls_json);

    const mergedParts = mergeUniqueStrings(oldParts, threadParts);
    const mergedLinks = mergeUniqueStrings(oldLinks, links);
    const mergedMedia = mergeUniqueStrings(oldMedia, mediaUrls);
    const nextText = post.text.length > existing.raw_text.length ? post.text : existing.raw_text;
    const nextPostedAt = existing.posted_at ?? post.postedAt ?? null;
    const nextTag = existing.tag ?? post.tag ?? null;

    const changed =
      nextText !== existing.raw_text ||
      mergedParts.length !== oldParts.length ||
      mergedLinks.length !== oldLinks.length ||
      mergedMedia.length !== oldMedia.length ||
      nextPostedAt !== existing.posted_at;

    if (!changed) {
      this.db
        .prepare('UPDATE collected_posts SET last_seen_at = ? WHERE id = ?')
        .run(now, existing.id);
      return { id: existing.id, action: 'unchanged' };
    }

    this.db
      .prepare(`
        UPDATE collected_posts
        SET raw_text = ?,
            thread_parts_json = ?,
            links_json = ?,
            media_urls_json = ?,
            tag = ?,
            posted_at = ?,
            content_hash = ?,
            last_seen_at = ?,
            pushed_at = NULL
        WHERE id = ?
      `)
      .run(
        nextText,
        JSON.stringify(mergedParts),
        JSON.stringify(mergedLinks),
        JSON.stringify(mergedMedia),
        nextTag,
        nextPostedAt,
        computeContentHashSync(author, nextText),
        now,
        existing.id
      );

    return { id: existing.id, action: 'updated' };
  }

  listPostsForPush(
    dataset: DatasetKind,
    options: { all?: boolean; limit?: number } = {}
  ): BufferPostRecord[] {
    const limit = Math.max(1, Math.min(2000, Math.floor(options.limit ?? 500)));
    const rows = options.all
      ? (this.db
          .prepare(`
            SELECT id, dataset, canonical_url, url, author, raw_text,
                   thread_parts_json, links_json, media_urls_json,
                   tag, posted_at, source_id, pushed_at
            FROM collected_posts
            WHERE dataset = ?
            ORDER BY id ASC
            LIMIT ?
          `)
          .all(dataset, limit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(`
            SELECT id, dataset, canonical_url, url, author, raw_text,
                   thread_parts_json, links_json, media_urls_json,
                   tag, posted_at, source_id, pushed_at
            FROM collected_posts
            WHERE dataset = ? AND pushed_at IS NULL
            ORDER BY id ASC
            LIMIT ?
          `)
          .all(dataset, limit) as Array<Record<string, unknown>>);

    return rows.map((r) => ({
      id: Number(r.id),
      dataset: r.dataset as DatasetKind,
      canonicalUrl: String(r.canonical_url),
      pushedAt: (r.pushed_at as string | null) ?? null,
      post: {
        url: String(r.url),
        author: String(r.author),
        text: String(r.raw_text),
        threadParts: parseJsonArray(r.thread_parts_json as string),
        links: parseJsonArray(r.links_json as string),
        mediaUrls: parseJsonArray(r.media_urls_json as string),
        tag: (r.tag as string | null) ?? null,
        postedAt: (r.posted_at as string | null) ?? null,
        sourceId: String(r.source_id),
        dataset: r.dataset as DatasetKind,
      },
    }));
  }

  markPostsPushed(ids: number[]): number {
    if (ids.length === 0) return 0;
    const now = new Date().toISOString();
    const stmt = this.db.prepare('UPDATE collected_posts SET pushed_at = ? WHERE id = ?');
    let updated = 0;
    for (const id of ids) {
      const res = stmt.run(now, id);
      updated += Number(res.changes ?? 0);
    }
    return updated;
  }

  countPending(dataset: DatasetKind): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM collected_posts WHERE dataset = ? AND pushed_at IS NULL')
      .get(dataset) as { cnt: number };
    return row.cnt;
  }

  close(): void {
    this.db.close();
  }
}
