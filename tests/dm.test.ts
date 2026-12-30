import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  detectDraftWarnings,
  detectPostLanguage,
  evaluatePost,
  extractJobFocusSnippet,
  generateDeterministicDm,
  generateDeterministicEmail,
  pickBestRole,
  validateGeneratedDraft,
  type DmProfileConfig,
  type LeadRecord,
} from '@doomscroll/shared';
import { loadTestConfigs } from './helpers.js';

const root = path.resolve(process.cwd());
const configs = loadTestConfigs(root);

const mockDmProfile: DmProfileConfig = {
  fullName: 'Test Developer',
  email: 'test@example.com',
  linkedinUrl: 'https://www.linkedin.com/in/test/',
  githubUrl: 'https://github.com/test',
  cvUrl: '',
  portfolioUrl: '',
  headline: 'Backend Developer (.NET, Node.js, TypeScript)',
  locationLabel: 'Sample City, Indonesia',
  locationLabelId: 'Sample City',
  educationLine: 'a Computer Science graduate (awaiting graduation)',
  educationLineId: 'lulusan Teknik Informatika (menunggu wisuda)',
  experienceSummary: '~1.5 years of freelance backend development experience',
  experienceSummaryId: '~1,5 tahun sebagai freelance Backend Developer',
  primaryStack: '.NET',
  angleHighlights: {
    ai: {
      id: 'Saya tertarik menggabungkan web app, REST API, dan automation workflows dengan AI.',
      en: 'Lately I built a personal automation app combining REST APIs and AI automation workflows for practical tasks.',
    },
  },
};

function makeLead(overrides: {
  author: string;
  text: string;
  tag?: string | null;
  url?: string;
}): LeadRecord {
  const ev = evaluatePost(
    {
      url: overrides.url ?? `https://www.threads.com/@${overrides.author}/post/test`,
      author: overrides.author,
      text: overrides.text,
      threadParts: [],
      links: [],
      tag: overrides.tag ?? null,
      postedAt: '2026-12-20',
      sourceId: 'test',
    },
    configs.profile,
    configs.scoring
  );
  return {
    id: 1,
    dataset: 'search',
    url: overrides.url ?? `https://www.threads.com/@${overrides.author}/post/test`,
    author: overrides.author,
    tag: overrides.tag ?? null,
    postedAt: '2026-12-20',
    rawText: overrides.text,
    threadParts: [],
    links: ev.extracted.links,
    mediaUrls: [],
    sourceIds: ['test'],
    roles: ev.extracted.roles,
    location: ev.extracted.location,
    locationTier: ev.extracted.locationTier,
    workMode: ev.extracted.workMode,
    salaryText: ev.extracted.salaryText,
    experienceText: ev.extracted.experienceText,
    experienceMinYears: ev.extracted.experienceMinYears,
    experienceGap: ev.extracted.experienceGap,
    educationText: ev.extracted.educationText,
    gpaMin: ev.extracted.gpaMin,
    gpaStatus: ev.extracted.gpaStatus,
    eligibilityText: ev.extracted.eligibilityText,
    seniorityText: ev.extracted.seniorityText,
    companyText: ev.extracted.companyText,
    applyMethods: ev.extracted.applyMethods,
    applyEmails: ev.extracted.applyEmails,
    emailSubjectHint: ev.extracted.emailSubjectHint,
    englishFriendlyRemote: ev.extracted.englishFriendlyRemote,
    coreSkills: ev.extracted.coreSkills,
    secondarySkills: ev.extracted.secondarySkills,
    gapSkills: ev.extracted.gapSkills,
    pinScore: ev.pinScore,
    cvScore: ev.cvScore,
    pinBreakdown: ev.pinBreakdown,
    cvBreakdown: ev.cvBreakdown,
    excluded: ev.excluded,
    excludeReason: ev.excludeReason,
    passed: ev.passed,
    highPriority: ev.highPriority,
    status: 'new',
    notes: '',
    dmDraft: null,
    dmLanguage: null,
    dmSelectedRole: null,
    dmPreparedAt: null,
    emailSubjectDraft: null,
    emailBodyDraft: null,
    llmSummary: null,
    contentHash: 'hash',
    firstSeenRunId: null,
    lastSeenRunId: null,
    updatedInRunId: null,
    firstSeenAt: '2026-12-20T00:00:00.000Z',
    lastSeenAt: '2026-12-20T00:00:00.000Z',
    openedAt: null,
  };
}

describe('Easy Apply DM generator', () => {
  it('picks Full Stack Developer on multi-role post @rfdevv and omits phone', () => {
    const lead = makeLead({
      author: 'rfdevv',
      text: 'HIRING TECH POSITION (Jakarta | WFO)\n1. Sr. DevOps Engineer 2. Full Stack Developer (Golang, Vue.js) 3. IT Security Engineer 4. QA Engineer\nApply here: https://forms.gle/KidET8nrwy6bLMyt7',
    });
    assert.equal(pickBestRole(lead), 'Full Stack Developer');
    const out = generateDeterministicDm(lead, configs.profile, mockDmProfile);
    assert.ok(out.draft.includes('Full Stack Developer'));
    assert.ok(out.draft.includes('test@example.com'));
    assert.ok(out.draft.includes('https://www.linkedin.com/in/test/'));
    assert.ok(!/\+62|08\d{7,}/.test(out.draft), 'Draft must not contain phone numbers');
  });

  it('detects Bahasa Indonesia for local DM-only post @dinaaaputrii_', () => {
    const lead = makeLead({
      author: 'dinaaaputrii_',
      text: 'URGENT HIRING! Android Developer, iOS Developer. Jakarta | WNI only. Untuk detail requirementnya bisa dm aku yaa!',
    });
    assert.equal(detectPostLanguage(lead), 'id');
    const out = generateDeterministicDm(lead, configs.profile, mockDmProfile);
    assert.equal(out.language, 'id');
    assert.ok(out.draft.startsWith('Halo kak,'));
    assert.ok(out.draft.includes('Android Developer'));
    assert.ok(out.draft.includes('menunggu wisuda'));
    assert.ok(out.draft.includes(lead.url));
    assert.ok(!out.draft.includes('mahasiswa'));
  });

  it('warns on expected salary, portfolio, and missing CV link for @itpartners.sg', () => {
    const lead = makeLead({
      author: 'itpartners.sg',
      text: 'WE ARE HIRING REMOTE Full Stack Web Developer. Node.js, Express.js, MySQL, PostgreSQL. DM your CV, portfolio and expected salary.',
    });
    assert.equal(detectPostLanguage(lead), 'en');
    const warnings = detectDraftWarnings(lead, mockDmProfile, true);
    const codes = warnings.map((w) => w.code);
    assert.ok(codes.includes('asks_salary'));
    assert.ok(codes.includes('asks_portfolio'));
    assert.ok(codes.includes('asks_cv'));
    assert.ok(codes.includes('missing_cv_link'));

    const out = generateDeterministicDm(lead, configs.profile, mockDmProfile);
    assert.ok(out.draft.includes('Expected salary:'));
    assert.ok(out.draft.includes('Portfolio:'));
    assert.ok(out.draft.includes(configs.profile.languages.english));
    assert.ok(out.draft.includes('awaiting graduation'));
    assert.ok(!out.draft.includes('student'));
  });

  it('warns non_dm_preferred when post prefers Form/Email without DM, and includes GPA when cleared', () => {
    const lead = makeLead({
      author: 'hiring_delta',
      text: "WE'RE HIRING: .NET DEVELOPER. Experience: 3–5 years. GPA min. 3.00. Apply via https://forms.gle/abc123",
    });
    const warnings = detectDraftWarnings(lead, mockDmProfile, true);
    assert.ok(warnings.some((w) => w.code === 'non_dm_preferred'));
    assert.ok(warnings.some((w) => w.code === 'experience_stretch'));

    const out = generateDeterministicDm(lead, configs.profile, mockDmProfile, { language: 'id' });
    assert.ok(out.draft.includes(String(configs.profile.education.gpa)));
    assert.ok(out.draft.includes('pengalaman utama di .NET'));
    assert.ok(!out.draft.includes('serta .NET'));
  });

  it('generates email draft replacing [Position] and [Full Name] placeholders in subject hint', () => {
    const lead = makeLead({
      author: 'fataorganasolusi',
      text: 'We are hiring Backend Developer Remote. Send CV to hr@fata-organa.com Subject: [Position] - [Full Name]',
    });
    const out = generateDeterministicEmail(lead, configs.profile, mockDmProfile, { language: 'id' });
    assert.equal(out.subject, 'Backend Developer - Test Developer');
    assert.ok(out.body.startsWith('Halo Tim Rekrutmen,'));
    assert.ok(out.body.includes('menunggu wisuda'));
    assert.ok(out.body.includes(lead.url));
    assert.ok(out.body.includes('test@example.com'));
    assert.ok(!/\+62|08\d{7,}/.test(out.body));
  });

  it('personalizes DM and Email drafts using actual job focus & verified AI/ML CV angle', () => {
    const lead = makeLead({
      author: 'andrianarivomisaela',
      text: '[Hiring] Remote Web & AI Developer (US / EU)\nMy boss is currently hiring a hands-on Web & AI Developer to join the team and help build modern web applications and AI-powered automation tools.\nDM me if you are interested',
    });
    const focus = extractJobFocusSnippet(lead);
    assert.ok(focus?.includes('modern web applications and AI-powered automation tools'), `Got focus: ${focus}`);

    const dm = generateDeterministicDm(lead, configs.profile, mockDmProfile, { language: 'en' });
    assert.ok(dm.draft.includes('modern web applications and AI-powered automation tools'));
    assert.ok(dm.draft.includes('REST APIs'));
    assert.ok(dm.draft.includes('automation workflows'));
    assert.ok(!dm.draft.includes('Keras/TensorFlow'), 'Should not conflate Keras/TensorFlow with AI workflow automation');
    assert.ok(dm.draft.includes(lead.url));
    assert.ok(!/\+62|08\d{7,}/.test(dm.draft));
  });

  it('validates LLM drafts strictly for required links, email, and no phone leak', () => {
    const valid =
      'Hi! Saw your post https://www.threads.com/@a/post/1. Email: me@example.com LinkedIn: https://linkedin.com/in/me GitHub: https://github.com/me CV: https://drive.google.com/cv — happy to chat soon!';
    assert.equal(
      validateGeneratedDraft(valid, {
        requiredUrls: ['https://www.threads.com/@a/post/1', 'https://github.com/me', 'https://drive.google.com/cv'],
        requiredEmail: 'me@example.com',
      }).ok,
      true
    );
    assert.equal(
      validateGeneratedDraft(valid.replace('https://github.com/me', ''), {
        requiredUrls: ['https://github.com/me'],
      }).ok,
      false
    );
    assert.equal(
      validateGeneratedDraft(valid + ' WA +62 812-3456-7890', {
        requiredUrls: ['https://github.com/me'],
      }).ok,
      false
    );
    assert.equal(
      validateGeneratedDraft(valid + ' Call +1 (415) 555-0199', {
        requiredUrls: ['https://github.com/me'],
      }).ok,
      false
    );
    assert.equal(
      validateGeneratedDraft(valid + ' Check https://untrusted.example/apply', {
        requiredUrls: ['https://www.threads.com/@a/post/1', 'https://github.com/me', 'https://drive.google.com/cv'],
        allowedUrls: ['https://linkedin.com/in/me'],
      }).ok,
      false
    );
    assert.equal(
      validateGeneratedDraft(valid, {
        requiredUrls: ['https://www.threads.com/@a/post/1', 'https://github.com/me', 'https://drive.google.com/cv'],
        allowedUrls: ['https://linkedin.com/in/me'],
      }).ok,
      true
    );
  });
});
