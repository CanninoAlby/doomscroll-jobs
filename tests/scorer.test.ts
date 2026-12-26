import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadConfigs } from '../src/config.js';
import { isNearDuplicate } from '../src/dedupe.js';
import { evaluatePost } from '../src/scorer.js';

interface EvalPositive {
  id: string;
  author: string;
  tag: string | null;
  postedAt: string;
  url: string;
  text: string;
  expectedRoles: string[];
  expectedLocation: string;
  expectedMode: string;
}

interface EvalNegative {
  id: string;
  text: string;
  expectedExcluded: boolean;
  expectedReason: string;
}

interface EvalFixture {
  positives: EvalPositive[];
  negatives: EvalNegative[];
}

const root = path.resolve(process.cwd());
const configs = loadConfigs(root);
const fixture = JSON.parse(
  fs.readFileSync(path.join(root, 'fixtures', 'pinned-eval.json'), 'utf8')
) as EvalFixture;

describe('Pinned Threads evaluation fixture', () => {
  for (const pin of fixture.positives) {
    it(`passes and scores high for ${pin.id} (@${pin.author})`, () => {
      const result = evaluatePost(
        {
          url: pin.url,
          author: pin.author,
          text: pin.text,
          threadParts: [],
          links: [],
          tag: pin.tag,
          postedAt: pin.postedAt,
          sourceId: 'eval',
        },
        configs.profile,
        configs.scoring
      );

      assert.equal(result.excluded, false, `${pin.id} was unexpectedly excluded: ${result.excludeReason}`);
      assert.equal(result.passed, true, `${pin.id} failed threshold (pinScore=${result.pinScore})`);
      assert.ok(
        result.pinScore >= 70,
        `${pin.id} expected pinScore >= 70, got ${result.pinScore}: ${JSON.stringify(result.pinBreakdown)}`
      );
      assert.equal(result.extracted.location, pin.expectedLocation);
      assert.equal(result.extracted.workMode, pin.expectedMode);
      for (const expectedRole of pin.expectedRoles) {
        assert.ok(
          result.extracted.roles.includes(expectedRole),
          `${pin.id} missing role "${expectedRole}", got [${result.extracted.roles.join(', ')}]`
        );
      }
    });
  }

  it('gives CV Fit boosts for .NET, Node/Express/TS, GPA floor, and Malang/East Java', () => {
    const malangDotnet = evaluatePost(
      {
        url: 'https://www.threads.com/@test/post/1',
        author: 'malangdev',
        text: "We're hiring .NET Developer in Malang (Hybrid). Stack: .NET, Blazor, PostgreSQL, REST API. Min 1 year exp. GPA min 3.00. DM CV.",
        threadParts: [],
        links: [],
        tag: 'IT Loker',
        postedAt: '2026-12-20',
        sourceId: 'eval',
      },
      configs.profile,
      configs.scoring
    );
    assert.equal(malangDotnet.excluded, false);
    assert.equal(malangDotnet.extracted.locationTier, 'home');
    assert.equal(malangDotnet.extracted.gpaStatus, 'clears');
    assert.equal(malangDotnet.extracted.experienceGap, 'fit');
    assert.ok(malangDotnet.cvScore >= 85, `Expected Malang .NET CV score >= 85, got ${malangDotnet.cvScore}`);

    const dotnetPin = fixture.positives.find((p) => p.id === 'pin-dotnet-jakarta')!;
    const dotnetRes = evaluatePost(
      {
        url: dotnetPin.url,
        author: dotnetPin.author,
        text: dotnetPin.text,
        threadParts: [],
        links: [],
        tag: dotnetPin.tag,
        postedAt: dotnetPin.postedAt,
        sourceId: 'eval',
      },
      configs.profile,
      configs.scoring
    );
    assert.equal(dotnetRes.extracted.gpaStatus, 'clears');
    assert.equal(dotnetRes.extracted.experienceGap, 'stretch');
    assert.ok(dotnetRes.extracted.salaryText?.includes('8'), `Expected salary extracted, got ${dotnetRes.extracted.salaryText}`);
  });
});

describe('Negative hard exclusions', () => {
  for (const neg of fixture.negatives) {
    it(`excludes ${neg.id} with reason ${neg.expectedReason}`, () => {
      const result = evaluatePost(
        {
          url: `https://www.threads.com/@neg/post/${neg.id}`,
          author: 'neguser',
          text: neg.text,
          threadParts: [],
          links: [],
          tag: null,
          postedAt: '2026-12-20',
          sourceId: 'eval',
        },
        configs.profile,
        configs.scoring
      );

      assert.equal(result.excluded, neg.expectedExcluded, `${neg.id} should be excluded`);
      assert.equal(result.excludeReason, neg.expectedReason);
      assert.equal(result.passed, false);
    });
  }
  it('does not falsely exclude company posts using "is currently looking for"', () => {
    const res = evaluatePost(
      {
        url: 'https://www.threads.com/@koran.loker.online/post/test',
        author: 'koran.loker.online',
        text: 'HIRING – SENIOR FULLSTACK & FRONTEND DEVELOPER [Indonesian Citizen Only]. PT NawaData Solutions is currently looking for experienced Senior Fullstack & Frontend Developers. Jakarta Selatan Onsite 1/3',
        threadParts: [],
        links: [],
        tag: 'Loker Jakarta',
        postedAt: '2026-12-25',
        sourceId: 'eval',
      },
      configs.profile,
      configs.scoring
    );
    assert.equal(res.excluded, false);
    assert.equal(res.passed, true);
  });
});

describe('Near-duplicate detection', () => {
  it('flags reposts by the same author with minor wording/hashtag edits', () => {
    const a = 'We are hiring Remote Full Stack Web Developer (Node.js, TypeScript, PostgreSQL). DM your CV! 1/2 #hiring';
    const b = 'We are hiring Remote Full Stack Web Developer (Node.js, TypeScript, PostgreSQL). DM your CV! 1/3 #lokerIT #remote';
    assert.equal(isNearDuplicate('recruiter_a', a, 'recruiter_a', b), true);
    assert.equal(isNearDuplicate('recruiter_a', a, 'recruiter_b', b), false);
  });
});
