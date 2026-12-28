import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadConfigs } from '../src/config.js';
import { LeadDatabase } from '../src/db.js';
import { evaluatePost } from '../src/scorer.js';
import type { RawThreadPost } from '../src/types.js';

const configs = loadConfigs(path.resolve(process.cwd()));

describe('Safe re-scrape merge & run tracking', () => {
  it('preserves status, notes, and DM/email drafts on unchanged and enriched re-scrapes', () => {
    const db = new LeadDatabase(':memory:');
    try {
      const run1 = db.startRun();
      const postV1: RawThreadPost = {
        url: 'https://www.threads.com/@hrtest/post/abc123',
        author: 'hrtest',
        text: "We're hiring Full Stack Developer Remote (Node.js, TypeScript). 1/2",
        threadParts: [],
        links: [],
        tag: 'IT Loker',
        postedAt: '2026-12-25',
        sourceId: 'tag-it-loker',
      };

      const eval1 = evaluatePost(postV1, configs.profile, configs.scoring);
      const r1 = db.upsertLead(postV1, eval1, {
        dedupeWindowDays: 14,
        runId: run1,
        reEvaluate: (m) => evaluatePost(m, configs.profile, configs.scoring),
      });
      assert.equal(r1.action, 'inserted');
      db.finishRun(run1, {
        status: 'completed',
        sourcesScanned: 1,
        postsSeen: 1,
        postsNew: 1,
        postsUpdated: 0,
        postsDeduped: 0,
        postsPassed: 1,
        postsExcluded: 0,
      });

      // User triages and saves notes + DM/email drafts
      db.updateLeadStatus(r1.id, 'applied', 'Sent DM on Dec 25');
      db.updateLeadDmDraft(r1.id, {
        dmDraft: 'My custom DM draft',
        dmLanguage: 'en',
        dmSelectedRole: 'Full Stack Developer',
        markPrepared: true,
      });
      db.updateLeadEmailDraft(r1.id, {
        subject: 'Custom Subject',
        body: 'Custom Body',
      });
      const firstOpen = db.markLeadOpened(r1.id)!;
      assert.ok(firstOpen.openedAt, 'openedAt should be set');
      const secondOpen = db.markLeadOpened(r1.id)!;
      assert.equal(secondOpen.openedAt, firstOpen.openedAt, 'openedAt should preserve first open timestamp');

      // Run 2 sees identical post -> MUST be deduped and NOT marked updated
      const run2 = db.startRun();
      const r2 = db.upsertLead(postV1, eval1, {
        dedupeWindowDays: 14,
        runId: run2,
        reEvaluate: (m) => evaluatePost(m, configs.profile, configs.scoring),
      });
      assert.equal(r2.action, 'deduped');
      let lead = db.getLead(r1.id)!;
      assert.equal(lead.firstSeenRunId, run1);
      assert.equal(lead.lastSeenRunId, run2);
      assert.equal(lead.updatedInRunId, null);

      // Run 3 finds expanded reply 2/2 with email & form link -> MUST merge, re-score, mark updated, keep user fields!
      const run3 = db.startRun();
      const postV2: RawThreadPost = {
        ...postV1,
        sourceId: 'search-remote-fullstack',
        threadParts: ['Apply via email hr@company.com or https://forms.gle/xyz999 Subject: [Position] - [Full Name]'],
        links: ['https://forms.gle/xyz999'],
      };
      const eval2 = evaluatePost(postV2, configs.profile, configs.scoring);
      const r3 = db.upsertLead(postV2, eval2, {
        dedupeWindowDays: 14,
        runId: run3,
        reEvaluate: (m) => evaluatePost(m, configs.profile, configs.scoring),
      });
      assert.equal(r3.action, 'updated');
      db.finishRun(run3, {
        status: 'completed',
        sourcesScanned: 1,
        postsSeen: 1,
        postsNew: 0,
        postsUpdated: 1,
        postsDeduped: 0,
        postsPassed: 1,
        postsExcluded: 0,
      });

      lead = db.getLead(r1.id)!;
      assert.equal(lead.status, 'applied');
      assert.equal(lead.notes, 'Sent DM on Dec 25');
      assert.equal(lead.dmDraft, 'My custom DM draft');
      assert.equal(lead.emailSubjectDraft, 'Custom Subject');
      assert.equal(lead.emailBodyDraft, 'Custom Body');
      assert.equal(lead.openedAt, firstOpen.openedAt);
      assert.equal(lead.firstSeenRunId, run1);
      assert.equal(lead.updatedInRunId, run3);
      assert.deepEqual(lead.applyEmails, ['hr@company.com']);
      assert.ok(lead.links.includes('https://forms.gle/xyz999'));
      assert.ok(lead.sourceIds.includes('tag-it-loker'));
      assert.ok(lead.sourceIds.includes('search-remote-fullstack'));

      // Run filters
      assert.equal(db.listLeads({ runId: run1, runMode: 'new' }).length, 1);
      assert.equal(db.listLeads({ runId: run3, runMode: 'new' }).length, 0);
      assert.equal(db.listLeads({ runId: run3, runMode: 'updated' }).length, 1);
      assert.equal(db.getStats().latestCompletedRunId, run3);
    } finally {
      db.close();
    }
  });
});
