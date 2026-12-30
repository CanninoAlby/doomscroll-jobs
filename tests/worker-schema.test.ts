import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import {
  buildSkillRulesFromNames,
  canonicalizeThreadUrl,
  computeContentHashAsync,
  evaluatePostForUser,
  extractNeutralFields,
  type ProfileConfig,
  type RawThreadPost,
} from '@doomscroll/shared';

const MIGRATION_PATH = path.resolve(process.cwd(), 'apps', 'worker', 'migrations', '0001_init.sql');
const MIGRATION_2_PATH = path.resolve(process.cwd(), 'apps', 'worker', 'migrations', '0002_security_hardening.sql');

function openTestD1(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const sql1 = fs.readFileSync(MIGRATION_PATH, 'utf8');
  const sql2 = fs.readFileSync(MIGRATION_2_PATH, 'utf8');
  db.exec(sql1);
  db.exec(sql2);
  // Idempotency check: re-running both migrations must succeed cleanly
  db.exec(sql1);
  db.exec(sql2);
  return db;
}

describe('Cloudflare D1 schema, multi-user isolation & non-destructive invariants', () => {
  it('applies 0001_init.sql idempotently and isolates search vs accounts datasets', async () => {
    const db = openTestD1();
    try {
      const url = 'https://www.threads.com/@board/post/shared1';
      const canonical = canonicalizeThreadUrl(url);
      const hash = await computeContentHashAsync('board', 'Hiring Digital Marketing Remote');

      db.prepare(
        `INSERT INTO job_posts (dataset, url, canonical_url, author, raw_text, content_hash, extracted_json, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('search', url, canonical, 'board', 'Hiring Digital Marketing Remote', hash, '{}', '2026-12-20', '2026-12-20');

      db.prepare(
        `INSERT INTO job_posts (dataset, url, canonical_url, author, raw_text, content_hash, extracted_json, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('accounts', url, canonical, 'board', 'Hiring Digital Marketing Remote', hash, '{}', '2026-12-20', '2026-12-20');

      const counts = db.prepare('SELECT dataset, COUNT(*) as cnt FROM job_posts GROUP BY dataset ORDER BY dataset').all() as Array<{ dataset: string; cnt: number }>;
      assert.deepEqual(
        counts.map((c) => [c.dataset, c.cnt]),
        [
          ['accounts', 1],
          ['search', 1],
        ]
      );

      // Duplicate canonical URL within SAME dataset must fail unique constraint
      assert.throws(() => {
        db.prepare(
          `INSERT INTO job_posts (dataset, url, canonical_url, author, raw_text, content_hash, extracted_json, first_seen_at, last_seen_at)
           VALUES ('search', ?, ?, 'board', 'dup', ?, '{}', '2026-12-20', '2026-12-20')`
        ).run(url, canonical, hash);
      });
    } finally {
      db.close();
    }
  });

  it('scores shared neutral post distinctly per user, keeps pinned lead in Tracker when excluded, and purges only deleted user', async () => {
    const db = openTestD1();
    try {
      const now = '2026-12-30T00:00:00.000Z';
      db.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)').run(
        'u-mkt',
        'Mkt User',
        'mkt@example.com',
        now,
        now
      );
      db.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)').run(
        'u-eng',
        'Eng User',
        'eng@example.com',
        now,
        now
      );

      const post: RawThreadPost = {
        url: 'https://www.threads.com/@agency/post/101',
        author: 'agency',
        text: "We're hiring a Digital Marketing Specialist (Remote). SEO, Meta Ads, GA4. Email hr@example-agency.com",
        threadParts: [],
        links: [],
        tag: 'loker',
        postedAt: '2026-12-20',
        sourceId: 'search-digital',
        dataset: 'search',
      };
      const neutral = extractNeutralFields(post);
      const hash = await computeContentHashAsync(post.author, post.text);
      const ins = db
        .prepare(
          `INSERT INTO job_posts (dataset, url, canonical_url, author, raw_text, content_hash, extracted_json, first_seen_at, last_seen_at)
           VALUES ('search', ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(post.url, canonicalizeThreadUrl(post.url), post.author, post.text, hash, JSON.stringify(neutral), now, now);
      const jobPostId = Number(ins.lastInsertRowid);

      const mktProfile: ProfileConfig = {
        location: { homeCity: 'jakarta', preferredCities: ['jakarta'], domesticCities: ['jakarta', 'indonesia'] },
        experience: { yearsApproximate: 2, summary: '2y marketing' },
        education: { degree: 'Comm', status: 'Graduate', gpa: 3.5, gpaScale: 4 },
        languages: { indonesian: 'Native', english: 'Fluent' },
        skills: { core: buildSkillRulesFromNames(['SEO', 'Meta Ads', 'GA4']), secondary: [], watchlistGaps: [] },
        roleFamilies: ['marketing'],
        targetRoles: ['Digital Marketing Specialist'],
        preferredWorkModes: ['Remote'],
      };
      const engProfile: ProfileConfig = {
        ...mktProfile,
        roleFamilies: ['engineering'],
        targetRoles: ['Backend Developer'],
        skills: { core: buildSkillRulesFromNames(['TypeScript', 'Node.js']), secondary: [], watchlistGaps: [] },
      };

      const mktEv = evaluatePostForUser({ rawText: post.text, threadParts: [], extracted: neutral }, mktProfile);
      const engEv = evaluatePostForUser({ rawText: post.text, threadParts: [], extracted: neutral }, engProfile);
      assert.equal(mktEv.excluded, false);
      assert.equal(engEv.excluded, true);

      const upsertScore = db.prepare(
        `INSERT INTO user_lead_scores (user_id, job_post_id, profile_version, pin_score, cv_score, excluded, exclude_reason, passed, high_priority, scored_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
      );
      upsertScore.run('u-mkt', jobPostId, mktEv.pinScore, mktEv.cvScore, 0, null, 1, 1, now);
      upsertScore.run('u-eng', jobPostId, engEv.pinScore, engEv.cvScore, 1, engEv.excludeReason, 0, 0, now);

      // u-eng pins the post BEFORE rescore marks it excluded — Tracker MUST still retain it
      db.prepare(
        `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, dm_draft, updated_at)
         VALUES ('u-eng', ?, 'pinned', 'Keep note safe', 'Saved draft', ?)`
      ).run(jobPostId, now);

      const trackerEng = db
        .prepare(
          `SELECT jp.id, st.status, st.notes, st.dm_draft, s.excluded
           FROM user_lead_state st
           INNER JOIN job_posts jp ON jp.id = st.job_post_id
           LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = st.user_id
           WHERE st.user_id = 'u-eng' AND st.status IN ('pinned', 'applied')`
        )
        .all() as Array<{ id: number; status: string; notes: string; dm_draft: string; excluded: number }>;

      assert.equal(trackerEng.length, 1);
      assert.equal(trackerEng[0]?.excluded, 1);
      assert.equal(trackerEng[0]?.notes, 'Keep note safe');
      assert.equal(trackerEng[0]?.dm_draft, 'Saved draft');

      // Atomic daily AI quota check
      const quotaSql = `
        INSERT INTO user_ai_usage (user_id, usage_date_utc, operation, count)
        VALUES ('u-mkt', '2026-12-30', 'cv_parse', 1)
        ON CONFLICT(user_id, usage_date_utc, operation)
        DO UPDATE SET count = count + 1
        WHERE user_ai_usage.count < 2
      `;
      assert.equal(db.prepare(quotaSql).run().changes, 1);
      assert.equal(db.prepare(quotaSql).run().changes, 1);
      assert.equal(db.prepare(quotaSql).run().changes, 0); // capped at 2/day

      // Delete u-eng -> cascades u-eng rows ONLY; u-mkt & shared job_posts survive
      db.prepare('DELETE FROM "user" WHERE id = ?').run('u-eng');
      assert.equal((db.prepare('SELECT COUNT(*) as c FROM user_lead_state WHERE user_id = ?').get('u-eng') as { c: number }).c, 0);
      assert.equal((db.prepare('SELECT COUNT(*) as c FROM user_lead_scores WHERE user_id = ?').get('u-mkt') as { c: number }).c, 1);
      assert.equal((db.prepare('SELECT COUNT(*) as c FROM job_posts').get() as { c: number }).c, 1);
    } finally {
      db.close();
    }
  });

  it('enforces api_rate_limits fixed windows and preserves pinned/applied on guarded bulk-dismiss', () => {
    const db = openTestD1();
    try {
      const now = '2026-12-30T00:00:00.000Z';
      db.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)').run(
        'u-1',
        'User One',
        'u1@example.com',
        now,
        now
      );

      const post1 = db
        .prepare(
          `INSERT INTO job_posts (dataset, url, canonical_url, author, raw_text, content_hash, extracted_json, source_ids_json, first_seen_at, last_seen_at)
           VALUES ('search', 'https://www.threads.com/@a/post/1', 'https://www.threads.com/@a/post/1', 'a', 'Dev role', 'h1', ?, '["src-a"]', ?, ?)`
        )
        .run(JSON.stringify({ workMode: 'Remote', locationTier: 'remote', applyMethods: ['DM'] }), now, now);
      const post2 = db
        .prepare(
          `INSERT INTO job_posts (dataset, url, canonical_url, author, raw_text, content_hash, extracted_json, source_ids_json, first_seen_at, last_seen_at)
           VALUES ('search', 'https://www.threads.com/@a/post/2', 'https://www.threads.com/@a/post/2', 'a', 'QA role', 'h2', ?, '["src-b"]', ?, ?)`
        )
        .run(JSON.stringify({ workMode: 'WFO', locationTier: 'home', applyMethods: ['Email'] }), now, now);

      const id1 = Number(post1.lastInsertRowid);
      const id2 = Number(post2.lastInsertRowid);

      // Pin post1, leave post2 new
      db.prepare(
        `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, updated_at)
         VALUES ('u-1', ?, 'pinned', 'important', ?)`
      ).run(id1, now);

      // Guarded bulk-dismiss SQL (must NOT overwrite pinned/applied or non-existent ids)
      const dismissStmt = db.prepare(
        `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, updated_at)
         SELECT ?, id, 'dismissed', '', ?
         FROM job_posts
         WHERE id = ? AND dataset = ?
         ON CONFLICT(user_id, job_post_id) DO UPDATE SET
           status = 'dismissed',
           updated_at = excluded.updated_at
         WHERE user_lead_state.status = 'new'`
      );
      dismissStmt.run('u-1', now, id1, 'search');
      dismissStmt.run('u-1', now, id2, 'search');
      dismissStmt.run('u-1', now, 99999, 'search');

      const st1 = db.prepare('SELECT status FROM user_lead_state WHERE user_id = ? AND job_post_id = ?').get('u-1', id1) as { status: string };
      const st2 = db.prepare('SELECT status FROM user_lead_state WHERE user_id = ? AND job_post_id = ?').get('u-1', id2) as { status: string };
      assert.equal(st1.status, 'pinned');
      assert.equal(st2.status, 'dismissed');

      // SQL-side stats aggregation & json_each facet query
      const agg = db
        .prepare(
          `SELECT
             COUNT(*) AS total,
             SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 THEN 1 ELSE 0 END) AS active_count,
             SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 AND json_extract(jp.extracted_json, '$.workMode') = 'Remote' THEN 1 ELSE 0 END) AS remote_count
           FROM job_posts jp
           LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
           WHERE jp.dataset = ?`
        )
        .get('u-1', 'search') as { total: number; active_count: number; remote_count: number };
      assert.equal(agg.total, 2);
      assert.equal(agg.active_count, 2);
      assert.equal(agg.remote_count, 1);

      const facets = db
        .prepare(
          `SELECT je.value AS value, COUNT(*) AS count
           FROM job_posts jp, json_each(jp.source_ids_json) je
           WHERE jp.dataset = ?
           GROUP BY je.value
           ORDER BY count DESC`
        )
        .all('search') as Array<{ value: string; count: number }>;
      assert.equal(facets.length, 2);

      // Fixed-window api_rate_limits atomic counter
      const rlSql = `
        INSERT INTO api_rate_limits (key, window_start, count)
        VALUES (?, ?, 1)
        ON CONFLICT(key) DO UPDATE SET
          count = CASE WHEN api_rate_limits.window_start <= ? THEN 1 ELSE api_rate_limits.count + 1 END,
          window_start = CASE WHEN api_rate_limits.window_start <= ? THEN excluded.window_start ELSE api_rate_limits.window_start END
        RETURNING count, window_start
      `;
      const r1 = db.prepare(rlSql).get('admin:1.2.3.4', 1000, 0, 0) as { count: number };
      const r2 = db.prepare(rlSql).get('admin:1.2.3.4', 2000, -58000, -58000) as { count: number };
      const r3 = db.prepare(rlSql).get('admin:1.2.3.4', 70000, 10000, 10000) as { count: number };
      assert.equal(r1.count, 1);
      assert.equal(r2.count, 2);
      assert.equal(r3.count, 1); // reset after window expiry
    } finally {
      db.close();
    }
  });
});
