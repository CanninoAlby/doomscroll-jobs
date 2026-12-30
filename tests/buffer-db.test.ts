import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { ScraperBufferDatabase } from '../apps/scraper/src/buffer-db.js';
import type { RawThreadPost } from '@doomscroll/shared';

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function makePost(overrides: Partial<RawThreadPost> & { url: string; author: string }): RawThreadPost {
  return {
    text: 'Hiring Software Engineer Remote Indonesia',
    threadParts: [],
    links: [],
    mediaUrls: [],
    tag: 'loker',
    postedAt: '2026-12-24T08:00:00.000Z',
    sourceId: 'search-it',
    ...overrides,
  };
}

describe('ScraperBufferDatabase minimal buffer & non-destructive legacy seeding', () => {
  it('isolates search and accounts datasets and tracks pending/pushed retries', () => {
    const db = new ScraperBufferDatabase(':memory:');
    try {
      const p1 = makePost({
        url: 'https://www.threads.com/@board/post/ABC1?xmt=foo',
        author: 'board',
        sourceId: 'search-it',
      });
      const p2 = makePost({
        url: 'https://www.threads.com/@board/post/ABC1',
        author: 'board',
        sourceId: 'account-board',
        postedAt: '2026-12-26T09:00:00.000Z',
      });

      const r1 = db.upsertCollectedPost(p1, 'search');
      const r2 = db.upsertCollectedPost(p2, 'accounts');
      assert.equal(r1.action, 'inserted');
      assert.equal(r2.action, 'inserted');

      assert.equal(db.hasPostUrl(p1.url, 'search'), true);
      assert.equal(db.hasPostUrl(p1.url, 'accounts'), true);
      assert.equal(db.countPending('search'), 1);
      assert.equal(db.countPending('accounts'), 1);

      assert.equal(db.getNewestPostedAt('search', 'search-it'), '2026-12-24T08:00:00.000Z');
      assert.equal(db.getNewestPostedAt('accounts', '@board'), '2026-12-26T09:00:00.000Z');
      assert.equal(db.getNewestPostedAt('search', 'other-source'), null);

      // Mark only search post pushed; accounts post remains pending
      db.markPostsPushed([r1.id]);
      assert.equal(db.countPending('search'), 0);
      assert.equal(db.countPending('accounts'), 1);

      // Unchanged re-scrape does NOT re-queue pushed post
      const same = db.upsertCollectedPost(p1, 'search');
      assert.equal(same.action, 'unchanged');
      assert.equal(db.countPending('search'), 0);

      // Enriched re-scrape (new thread reply / media) DOES re-queue for re-push
      const enriched = db.upsertCollectedPost(
        { ...p1, threadParts: ['2/2 Apply via hr@example.com'] },
        'search'
      );
      assert.equal(enriched.action, 'updated');
      assert.equal(db.countPending('search'), 1);

      const pending = db.listPostsForPush('search');
      assert.equal(pending.length, 1);
      assert.deepEqual(pending[0]?.post.threadParts, ['2/2 Apply via hr@example.com']);
    } finally {
      db.close();
    }
  });

  it('seeds cutoffs read-only from legacy leads.sqlite without mutating the file', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-buffer-seed-'));
    const legacyPath = path.join(tmpDir, 'leads.sqlite');
    const bufferPath = path.join(tmpDir, 'scraper.sqlite');

    try {
      const legacy = new DatabaseSync(legacyPath);
      legacy.exec(`
        CREATE TABLE leads (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          dataset TEXT NOT NULL,
          author TEXT NOT NULL,
          source_ids_json TEXT NOT NULL,
          posted_at TEXT
        );
      `);
      legacy
        .prepare('INSERT INTO leads (dataset, author, source_ids_json, posted_at) VALUES (?, ?, ?, ?)')
        .run('search', 'recruiter_a', JSON.stringify(['search-remote']), '2026-12-21T10:00:00.000Z');
      legacy
        .prepare('INSERT INTO leads (dataset, author, source_ids_json, posted_at) VALUES (?, ?, ?, ?)')
        .run('accounts', 'hiresflow', JSON.stringify(['account-hiresflow']), '2026-12-25T12:30:00.000Z');
      legacy.close();

      const beforeHash = sha256File(legacyPath);

      const buf = new ScraperBufferDatabase(bufferPath, { legacyLeadsDbPath: legacyPath });
      try {
        assert.equal(buf.getNewestPostedAt('search', 'search-remote'), '2026-12-21T10:00:00.000Z');
        assert.equal(buf.getNewestPostedAt('accounts', '@HiresFlow'), '2026-12-25T12:30:00.000Z');
        assert.equal(buf.getNewestPostedAt('accounts', 'other_account'), null);
        assert.equal(buf.countPending('search'), 0);
        assert.equal(buf.countPending('accounts'), 0);
      } finally {
        buf.close();
      }

      const afterHash = sha256File(legacyPath);
      assert.equal(afterHash, beforeHash, 'Legacy leads.sqlite must never be mutated by cutoff seeding');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
