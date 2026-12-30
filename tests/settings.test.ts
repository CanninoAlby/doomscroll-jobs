import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  evaluatePost,
  generateDeterministicDm,
  generateDeterministicEmail,
  validateByokConfig,
  validateOnboardingProfile,
  validateRoleFamilies,
  type AccountsFileConfig,
  type DmProfileConfig,
  type LeadRecord,
  type ProfileConfig,
  type ScoringConfig,
  type SourcesFileConfig,
} from '@doomscroll/shared';
import { loadExampleJson } from './helpers.js';

const root = path.resolve(process.cwd());

function makeSampleLead(profile: ProfileConfig): LeadRecord {
  const skills = profile.skills.core.slice(0, 3).map((s) => s.name);
  return {
    id: 0,
    dataset: 'search',
    url: 'https://www.threads.com/@sample/post/preview',
    author: 'sample_hiring',
    tag: 'IT',
    postedAt: new Date().toISOString(),
    rawText: `We are hiring Backend Developer (Remote). Stack: ${skills.join(', ')}. DM or email your CV.`,
    threadParts: [],
    links: [],
    mediaUrls: [],
    sourceIds: ['preview'],
    roles: ['Backend Developer'],
    location: 'Remote',
    locationTier: 'remote',
    workMode: 'Remote',
    salaryText: null,
    experienceText: null,
    experienceMinYears: 1,
    experienceGap: 'fit',
    educationText: null,
    gpaMin: null,
    gpaStatus: 'not_stated',
    eligibilityText: null,
    seniorityText: null,
    companyText: 'Sample Corp',
    applyMethods: ['dm', 'email'],
    applyEmails: ['hr@example.com'],
    emailSubjectHint: null,
    englishFriendlyRemote: true,
    coreSkills: skills,
    secondarySkills: [],
    gapSkills: [],
    pinScore: 90,
    cvScore: 88,
    pinBreakdown: [],
    cvBreakdown: [],
    excluded: false,
    excludeReason: null,
    passed: true,
    highPriority: true,
    status: 'new',
    notes: '',
    dmDraft: null,
    dmLanguage: null,
    dmSelectedRole: null,
    dmPreparedAt: null,
    emailSubjectDraft: null,
    emailBodyDraft: null,
    llmSummary: null,
    contentHash: 'preview',
    firstSeenRunId: null,
    lastSeenRunId: null,
    updatedInRunId: null,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    openedAt: null,
  };
}

describe('Shared settings validators & draft preferences', () => {
  it('parses all shipped *.example.json templates and validates roleFamilies', () => {
    const sources = loadExampleJson<SourcesFileConfig>(root, 'sources.example.json');
    assert.ok(Array.isArray(sources.sources) && sources.sources.length > 0);
    for (const src of sources.sources) {
      if (src.roleFamilies) {
        assert.equal(validateRoleFamilies(src.roleFamilies).ok, true);
      }
    }

    const accounts = loadExampleJson<AccountsFileConfig>(root, 'accounts.example.json');
    assert.ok(Array.isArray(accounts.accounts));

    const dmProfile = loadExampleJson<DmProfileConfig>(root, 'dm-profile.example.json');
    assert.equal(typeof dmProfile.fullName, 'string');

    const profile = loadExampleJson<ProfileConfig>(root, 'profile.example.json');
    assert.ok(Array.isArray(profile.skills.core));

    const scoring = loadExampleJson<ScoringConfig>(root, 'scoring.example.json');
    for (const role of scoring.roles) {
      if (role.roleFamily) {
        assert.equal(validateRoleFamilies([role.roleFamily]).ok, true);
      }
    }
    assert.equal(validateRoleFamilies(['invalid_family']).ok, false);
  });

  it('validates BYOK and onboarding profile payloads', () => {
    assert.equal(
      validateByokConfig({
        byokEnabled: true,
        byokApiUrl: 'https://api.example.com/v1/chat/completions',
        byokModel: 'gpt-4o-mini',
      }).ok,
      true
    );
    assert.equal(
      validateByokConfig({
        byokEnabled: true,
        byokApiUrl: 'ftp://bad.example.com',
        byokModel: '',
      }).ok,
      false
    );

    const profile = validateOnboardingProfile({
      roleFamilies: ['engineering'],
      targetRoles: ['Backend Developer'],
      preferredWorkModes: ['Remote', 'Hybrid'],
      seniority: 'mid',
      defaultLanguage: 'auto',
      homeCity: 'jakarta',
      preferredCities: ['jakarta'],
      domesticCities: ['jakarta', 'bandung'],
      experienceYears: 2,
      experienceSummary: '2 years backend experience',
      educationDegree: 'Bachelor',
      educationStatus: 'Graduate',
      educationGpa: 3.5,
      educationGpaScale: 4,
      indonesianLevel: 'Native',
      englishLevel: 'Professional',
      coreSkills: ['TypeScript', 'Node.js'],
      secondarySkills: ['PostgreSQL'],
      fullName: 'Jane Doe',
      email: 'jane@example.com',
      headline: 'Backend Developer',
      linkedinUrl: 'https://linkedin.com/in/janedoe',
      githubUrl: 'https://github.com/janedoe',
      portfolioUrl: '',
      cvUrl: '',
      cvFactSheet: '',
    });
    assert.equal(profile.ok, true);
  });

  it('applies draftPreferences (defaultLanguage & emailSubjectTemplate) to deterministic drafts', () => {
    const profile = loadExampleJson<ProfileConfig>(root, 'profile.example.json');
    const dmProfile: DmProfileConfig = {
      ...loadExampleJson<DmProfileConfig>(root, 'dm-profile.example.json'),
      fullName: 'Jane Doe',
      draftPreferences: {
        defaultLanguage: 'id',
        dmMaxWords: 120,
        emailMaxWords: 200,
        customToneNotes: 'Keep concise and direct.',
        emailSubjectTemplateId: 'Apply {role} | {fullName}',
        emailSubjectTemplateEn: 'Hiring: {role} ({fullName})',
      },
    };
    const lead = makeSampleLead(profile);
    const dm = generateDeterministicDm(lead, profile, dmProfile);
    assert.equal(dm.language, 'id');
    assert.ok(dm.draft.startsWith('Halo kak,'));

    const email = generateDeterministicEmail(lead, profile, dmProfile);
    assert.equal(email.language, 'id');
    assert.equal(email.subject, 'Apply Backend Developer | Jane Doe');
  });

  it('escapes regex chars in homeCity, uses dynamic location label, and matches preferredTags case-insensitively', () => {
    const profile = loadExampleJson<ProfileConfig>(root, 'profile.example.json');
    const scoring = loadExampleJson<ScoringConfig>(root, 'scoring.example.json');
    const customProfile: ProfileConfig = {
      ...profile,
      location: {
        ...profile.location,
        homeCity: 'st. louis (west)',
        preferredCities: ['bandung'],
      },
    };
    const customScoring: ScoringConfig = {
      ...scoring,
      preferredTags: ['TechThreads'],
    };
    const evalRes = evaluatePost(
      {
        url: 'https://www.threads.com/@a/post/99',
        author: 'recruiter',
        text: "We're hiring Backend Developer in St. Louis (West). Stack: TypeScript, Node.js. DM CV.",
        threadParts: [],
        links: [],
        tag: 'techthreads',
        postedAt: '2026-12-20',
        sourceId: 'test',
      },
      customProfile,
      customScoring
    );
    assert.equal(evalRes.extracted.locationTier, 'home');
    assert.ok(evalRes.pinBreakdown.some((b) => b.key === 'preferredTag'));
    const locBreak = evalRes.cvBreakdown.find((b) => b.key === 'location');
    assert.ok(locBreak && !locBreak.label.includes('Malang'), `Unexpected hardcoded label: ${locBreak?.label}`);
  });
});
