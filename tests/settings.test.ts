import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { saveJsonConfig } from '../src/config.js';
import { generateDeterministicDm, generateDeterministicEmail } from '../src/dm.js';
import { evaluatePost } from '../src/scorer.js';
import {
  buildSamplePreviewLead,
  loadExampleJson,
  updateEnvFile,
  validateAccountsSettings,
  validateDmProfileConfig,
  validateEnvPatch,
  validateProfileConfig,
  validateScoringConfig,
  validateSourcesConfig,
} from '../src/settings.js';
import type {
  AccountsFileConfig,
  DmProfileConfig,
  ProfileConfig,
  ScoringConfig,
  SourcesFileConfig,
} from '../src/types.js';

const root = path.resolve(process.cwd());

describe('Settings validators & persistence', () => {
  it('accepts all shipped *.example.json templates', () => {
    const sources = loadExampleJson<SourcesFileConfig>(root, 'sources.example.json');
    assert.equal(validateSourcesConfig(sources).ok, true);

    const accounts = loadExampleJson<AccountsFileConfig>(root, 'accounts.example.json');
    assert.equal(validateAccountsSettings(accounts, accounts.accounts).ok, true);

    const dmProfile = loadExampleJson<DmProfileConfig>(root, 'dm-profile.example.json');
    assert.equal(validateDmProfileConfig(dmProfile).ok, true);

    const profile = loadExampleJson<ProfileConfig>(root, 'profile.example.json');
    assert.equal(validateProfileConfig(profile).ok, true);

    const scoring = loadExampleJson<ScoringConfig>(root, 'scoring.example.json');
    assert.equal(validateScoringConfig(scoring).ok, true);
  });

  it('rejects invalid regex patterns in profile skills and scoring rules', () => {
    const profile = loadExampleJson<ProfileConfig>(root, 'profile.example.json');
    const badProfile = {
      ...profile,
      skills: {
        ...profile.skills,
        core: [{ name: 'Broken', patterns: ['[unclosed'] }],
      },
    };
    const res = validateProfileConfig(badProfile);
    assert.equal(res.ok, false);
    if (!res.ok) assert.ok(res.errors.some((e) => e.includes('invalid regex')));

    const scoring = loadExampleJson<ScoringConfig>(root, 'scoring.example.json');
    const badScoring = {
      ...scoring,
      hiringIntentPatterns: ['(unclosed'],
    };
    const sRes = validateScoringConfig(badScoring);
    assert.equal(sRes.ok, false);
    if (!sRes.ok) assert.ok(sRes.errors.some((e) => e.includes('invalid regex')));
  });

  it('rejects invalid pacing, duplicate source ids, and bad dm URLs', () => {
    const sources = loadExampleJson<SourcesFileConfig>(root, 'sources.example.json');
    const badSources = {
      ...sources,
      pacing: { ...sources.pacing, minDelayMs: 5000, maxDelayMs: 1000 },
      sources: [sources.sources[0], sources.sources[0]],
    };
    const sr = validateSourcesConfig(badSources);
    assert.equal(sr.ok, false);
    if (!sr.ok) {
      assert.ok(sr.errors.some((e) => e.includes('minDelayMs')));
      assert.ok(sr.errors.some((e) => e.includes('Duplicate source id')));
    }

    const dmProfile = loadExampleJson<DmProfileConfig>(root, 'dm-profile.example.json');
    const badDm = {
      ...dmProfile,
      linkedinUrl: 'ftp://invalid.example.com',
      draftPreferences: { defaultLanguage: 'id', dmMaxWords: 10 },
    };
    const dr = validateDmProfileConfig(badDm);
    assert.equal(dr.ok, false);
    if (!dr.ok) {
      assert.ok(dr.errors.some((e) => e.includes('linkedinUrl')));
      assert.ok(dr.errors.some((e) => e.includes('dmMaxWords')));
    }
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
    const lead = buildSamplePreviewLead(profile);
    const dm = generateDeterministicDm(lead, profile, dmProfile);
    assert.equal(dm.language, 'id');
    assert.ok(dm.draft.startsWith('Halo kak,'));

    const email = generateDeterministicEmail(lead, profile, dmProfile);
    assert.equal(email.language, 'id');
    assert.equal(email.subject, 'Apply Backend Developer | Jane Doe');
  });

  it('updates .env preserving comments and unrelated keys, and masks API key in view', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-settings-env-'));
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(
      envPath,
      ['# My comment', 'DASHBOARD_PORT=4999', 'LLM_PROVIDER=opencode', 'LLM_API_KEY=secret123', ''].join('\n'),
      'utf8'
    );

    const backup: Record<string, string | undefined> = {};
    for (const k of ['LLM_PROVIDER', 'OPENCODE_MODEL', 'LLM_API_KEY', 'LLM_MODEL', 'THREADS_HEADLESS']) {
      backup[k] = process.env[k];
    }

    try {
      assert.equal(validateEnvPatch({ llmProvider: 'http', llmApiUrl: 'https://example.com/v1/chat/completions' }).ok, true);
      assert.equal(validateEnvPatch({ llmProvider: 'invalid' }).ok, false);

      const view1 = updateEnvFile(tmpDir, { llmProvider: 'http', llmModel: 'gpt-4o-mini', threadsHeadless: true });
      assert.equal(view1.llmProvider, 'http');
      assert.equal(view1.llmModel, 'gpt-4o-mini');
      assert.equal(view1.hasApiKey, true);
      assert.equal(view1.threadsHeadless, true);

      const content = fs.readFileSync(envPath, 'utf8');
      assert.ok(content.includes('# My comment'));
      assert.ok(content.includes('DASHBOARD_PORT=4999'));
      assert.ok(content.includes('LLM_API_KEY=secret123'));
      assert.ok(content.includes('LLM_PROVIDER=http'));
      assert.ok(content.includes('LLM_MODEL=gpt-4o-mini'));
      assert.ok(content.includes('THREADS_HEADLESS=true'));

      const view2 = updateEnvFile(tmpDir, { clearApiKey: true });
      assert.equal(view2.hasApiKey, false);
      assert.ok(fs.readFileSync(envPath, 'utf8').includes('LLM_API_KEY=\n'));
    } finally {
      for (const [k, v] of Object.entries(backup)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates scoring bounds, duplicate ids, threshold ordering, and lowercases preferredTags', () => {
    const scoring = loadExampleJson<ScoringConfig>(root, 'scoring.example.json');
    const bad = {
      ...scoring,
      thresholds: { minPassPinScore: 80, highPriorityPinScore: 50, minPassCvScore: 150 },
      pinWeights: { ...scoring.pinWeights, hiringIntent: 200 },
      roles: [scoring.roles[0], scoring.roles[0]],
      negativeHardExclusions: [
        scoring.negativeHardExclusions[0],
        scoring.negativeHardExclusions[0],
      ],
      preferredTags: ['TechThreads', 'techthreads', 'LokerIT'],
    };
    const res = validateScoringConfig(bad);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.errors.some((e) => e.includes('highPriorityPinScore')));
      assert.ok(res.errors.some((e) => e.includes('minPassCvScore')));
      assert.ok(res.errors.some((e) => e.includes('hiringIntent')));
      assert.ok(res.errors.some((e) => e.includes('Duplicate role id')));
      assert.ok(res.errors.some((e) => e.includes('Duplicate negativeHardExclusions reason')));
    }

    const normalized = validateScoringConfig({
      ...scoring,
      preferredTags: ['TechThreads', 'techthreads', 'LokerIT'],
    });
    assert.equal(normalized.ok, true);
    if (normalized.ok) {
      assert.deepEqual(normalized.value.preferredTags, ['techthreads', 'lokerit']);
    }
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

  it('saves config JSON atomically without leaving .tmp files behind', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-atomic-cfg-'));
    try {
      saveJsonConfig('sample.json', { hello: 'world' }, tmpDir);
      const files = fs.readdirSync(path.join(tmpDir, 'config'));
      assert.deepEqual(files, ['sample.json']);
      assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(tmpDir, 'config', 'sample.json'), 'utf8')),
        { hello: 'world' }
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates optional roleFamilies on sources and roleFamily on scoring roles', () => {
    const sources = loadExampleJson<SourcesFileConfig>(root, 'sources.example.json');
    const badSources = {
      ...sources,
      sources: [{ ...sources.sources[0]!, roleFamilies: ['invalid_family'] }],
    };
    const sr = validateSourcesConfig(badSources);
    assert.equal(sr.ok, false);
    if (!sr.ok) assert.ok(sr.errors.some((e) => e.includes('roleFamilies')));

    const scoring = loadExampleJson<ScoringConfig>(root, 'scoring.example.json');
    const badScoring = {
      ...scoring,
      roles: [{ ...scoring.roles[0]!, roleFamily: 'not_real' }],
    };
    const scr = validateScoringConfig(badScoring);
    assert.equal(scr.ok, false);
    if (!scr.ok) assert.ok(scr.errors.some((e) => e.includes('roleFamily')));

    const goodScoring = {
      ...scoring,
      roles: [{ ...scoring.roles[0]!, roleFamily: 'engineering' }],
    };
    assert.equal(validateScoringConfig(goodScoring).ok, true);
  });
});
