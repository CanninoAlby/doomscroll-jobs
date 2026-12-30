import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractNeutralFields } from '../src/shared/extractor.js';
import { detectRoleFamilies, isNonComputerOnlyPost } from '../src/shared/role-families.js';
import {
  buildSkillRulesFromNames,
  computePerRoleCvFit,
  evaluatePostForUser,
} from '../src/shared/scorer.js';
import { validateByokConfig, validateOnboardingProfile } from '../src/shared/settings-validators.js';
import type { ProfileConfig, RawThreadPost, ScoringConfig } from '../src/shared/types.js';

function makeProfile(overrides: Partial<ProfileConfig>): ProfileConfig {
  return {
    location: {
      homeCity: 'jakarta',
      preferredCities: ['jakarta', 'bandung'],
      domesticCities: ['jakarta', 'bandung', 'surabaya', 'yogyakarta', 'bali', 'indonesia'],
    },
    experience: { yearsApproximate: 2, summary: '2 years experience' },
    education: { degree: 'Bachelor', status: 'Graduate', gpa: 3.5, gpaScale: 4.0 },
    languages: { indonesian: 'Native', english: 'Professional working proficiency' },
    skills: { core: [], secondary: [], watchlistGaps: [] },
    ...overrides,
  };
}

describe('Role families & generalized per-user scoring', () => {
  it('detects computer-based role families and flags non-computer field-only posts', () => {
    assert.ok(detectRoleFamilies('Hiring Digital Marketing Specialist (SEO & Meta Ads)').includes('marketing'));
    assert.ok(detectRoleFamilies('Dibutuhkan Finance & Accounting Staff paham pajak').includes('finance'));
    assert.ok(detectRoleFamilies('UI/UX Designer remote needed').includes('design'));
    assert.equal(isNonComputerOnlyPost('Dibutuhkan Barista & Helper Kitchen full time'), true);
    assert.equal(isNonComputerOnlyPost('Hiring Social Media Specialist and Barista'), false);
  });

  it('scores the same digital marketing post distinctly for marketing vs engineering users', () => {
    const post: RawThreadPost = {
      url: 'https://www.threads.com/@agency/post/mkt1',
      author: 'agency',
      text: "We're hiring a Digital Marketing Specialist (Remote). Skills: Meta Ads, Google Ads, SEO, GA4. Send CV to hr@example-agency.com",
      threadParts: [],
      links: [],
      tag: 'loker',
      postedAt: '2026-12-20',
      sourceId: 'search-digital',
      dataset: 'search',
    };

    const neutral = extractNeutralFields(post);
    assert.ok(neutral.roleFamilies?.includes('marketing'));
    assert.equal(neutral.workMode, 'Remote');

    const marketingUser = makeProfile({
      roleFamilies: ['marketing'],
      targetRoles: ['Digital Marketing Specialist'],
      preferredWorkModes: ['Remote', 'Hybrid'],
      skills: {
        core: buildSkillRulesFromNames(['Meta Ads', 'Google Ads', 'SEO', 'GA4']),
        secondary: [],
        watchlistGaps: [],
      },
    });
    const engUser = makeProfile({
      roleFamilies: ['engineering'],
      targetRoles: ['Backend Developer'],
      preferredWorkModes: ['Remote'],
      skills: {
        core: buildSkillRulesFromNames(['TypeScript', 'Node.js', 'PostgreSQL']),
        secondary: [],
        watchlistGaps: [],
      },
    });

    const mktEval = evaluatePostForUser({ rawText: post.text, threadParts: [], extracted: neutral }, marketingUser);
    const engEval = evaluatePostForUser({ rawText: post.text, threadParts: [], extracted: neutral }, engUser);

    assert.equal(mktEval.excluded, false);
    assert.equal(mktEval.passed, true);
    assert.ok(mktEval.pinScore >= 70, `expected high marketing pinScore, got ${mktEval.pinScore}`);
    assert.ok(mktEval.cvScore >= 60, `expected high marketing cvScore, got ${mktEval.cvScore}`);

    assert.equal(engEval.excluded, true);
    assert.equal(engEval.excludeReason, 'role_family_mismatch');
    assert.equal(engEval.passed, false);
  });

  it('excludes WFO-only posts for Remote-only users while keeping them for WFO/Hybrid users', () => {
    const post: RawThreadPost = {
      url: 'https://www.threads.com/@corp/post/fin1',
      author: 'corp',
      text: 'Lowongan Accounting Staff (WFO Jakarta). Min 1 tahun pengalaman, paham Excel & Accurate. Email: finance@corp-example.com',
      threadParts: [],
      links: [],
      tag: 'loker',
      postedAt: '2026-12-20',
      sourceId: 'search-fin',
    };
    const neutral = extractNeutralFields(post);
    const remoteOnly = makeProfile({
      roleFamilies: ['finance'],
      preferredWorkModes: ['Remote'],
      skills: { core: buildSkillRulesFromNames(['Excel', 'Accurate']), secondary: [], watchlistGaps: [] },
    });
    const wfoAllowed = makeProfile({
      roleFamilies: ['finance'],
      preferredWorkModes: ['Remote', 'Hybrid', 'WFO'],
      skills: { core: buildSkillRulesFromNames(['Excel', 'Accurate']), secondary: [], watchlistGaps: [] },
    });

    assert.equal(
      evaluatePostForUser({ rawText: post.text, threadParts: [], extracted: neutral }, remoteOnly).excludeReason,
      'onsite_only_excluded'
    );
    const okEval = evaluatePostForUser({ rawText: post.text, threadParts: [], extracted: neutral }, wfoAllowed);
    assert.equal(okEval.excluded, false);
    assert.equal(okEval.passed, true);
  });

  it('isolates per-role fit across different computer-based role families in multi-role posts', () => {
    const designUser = makeProfile({
      roleFamilies: ['design'],
      targetRoles: ['UI/UX Designer'],
      skills: {
        core: buildSkillRulesFromNames(['Figma', 'Design System']),
        secondary: [],
        watchlistGaps: [],
      },
    });
    const minimalScoring: ScoringConfig = {
      thresholds: { minPassPinScore: 40, highPriorityPinScore: 70, minPassCvScore: 20 },
      pinWeights: {
        hiringIntent: 24,
        roleMatch: 28,
        fullStackWebBoost: 10,
        locationOrRemote: 16,
        applyChannel: 10,
        structuredDetails: 6,
        preferredTag: 4,
        nonDevRolePenalty: -10,
      },
      cvWeights: {
        remoteBonus: 24,
        homeOrEastJavaBonus: 30,
        domesticIndonesiaBonus: 10,
        coreSkillPerHit: 10,
        coreSkillCap: 40,
        secondarySkillPerHit: 5,
        secondarySkillCap: 15,
        roleAffinityFullStackBackend: 14,
        roleAffinityOtherDev: 7,
        experienceFitBonus: 8,
        gpaClearBonus: 4,
        englishRemoteBonus: 6,
      },
      hiringIntentPatterns: [],
      negativeHardExclusions: [],
      roles: [],
      preferredTags: [],
      applyChannelPatterns: { dm: [], form: [], email: [], ats: [] },
    };

    const items = computePerRoleCvFit(
      {
        text: 'We are hiring:\n- UI/UX Designer (Remote, Figma, Design System, 1 yr)\n- Finance Staff (WFO, Pajak, SAP, 3 yrs)',
        threadParts: [],
        roles: ['UI/UX Designer', 'Finance Staff'],
        locationTier: 'remote',
        workMode: 'Remote',
        englishFriendlyRemote: false,
      },
      designUser,
      minimalScoring
    );

    assert.equal(items[0]?.role, 'UI/UX Designer');
    assert.equal(items[0]?.roleFamily, 'design');
    assert.ok(items[0]!.score > items[1]!.score);
    assert.deepEqual(items[0]?.skills, ['Figma', 'Design System']);
    assert.deepEqual(items[1]?.skills, []);
  });

  it('validates onboarding profile and BYOK configs cleanly', () => {
    const badByok = validateByokConfig({
      byokEnabled: true,
      byokApiUrl: 'ftp://bad.example.com',
      byokModel: '',
    });
    assert.equal(badByok.ok, false);

    const goodByok = validateByokConfig({
      byokEnabled: true,
      byokApiUrl: 'https://api.openai.com/v1/chat/completions',
      byokModel: 'gpt-4o-mini',
      byokApiKey: 'sk-test-placeholder',
    });
    assert.equal(goodByok.ok, true);

    const badOnboarding = validateOnboardingProfile({
      roleFamilies: ['unknown_family'],
      fullName: '',
    });
    assert.equal(badOnboarding.ok, false);

    const goodOnboarding = validateOnboardingProfile({
      roleFamilies: ['marketing', 'content'],
      targetRoles: ['SEO Specialist'],
      preferredWorkModes: ['Remote', 'Hybrid'],
      seniority: 'entry',
      defaultLanguage: 'id',
      homeCity: 'Bandung',
      preferredCities: ['Bandung'],
      domesticCities: ['jakarta', 'indonesia'],
      experienceYears: 1.5,
      experienceSummary: '1-2 yrs SEO & copywriting',
      educationDegree: 'Communication',
      educationStatus: 'Graduate',
      educationGpa: 3.4,
      educationGpaScale: 4.0,
      indonesianLevel: 'Native',
      englishLevel: 'Conversational',
      coreSkills: ['SEO', 'Copywriting'],
      secondarySkills: ['GA4'],
      fullName: 'Test Candidate',
      email: 'candidate@example.com',
      headline: 'SEO & Content Specialist',
      linkedinUrl: 'https://linkedin.com/in/example',
      githubUrl: '',
      portfolioUrl: 'https://example.com',
      cvUrl: '',
      cvFactSheet: 'Verified summary.',
    });
    assert.equal(goodOnboarding.ok, true);
  });
});
