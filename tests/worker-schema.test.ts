import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { canonicalizeThreadUrl, computeContentHashAsync } from '../src/shared/dedupe.js';
import { extractNeutralFields } from '../src/shared/extractor.js';
import { buildSkillRulesFromNames, evaluatePostForUser } from '../src/shared/scorer.js';
import type { ProfileConfig, RawThreadPost } from '../src/shared/types.js';

const MIGRATION_PATH = path.resolve(process.cwd(), 'worker', 'migrations', '0001_init.sql');

function openTestD1(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  db.exec(sql);
  // Idempotency check: re-running migration must succeed cleanly
  db.exec(sql);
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
});
