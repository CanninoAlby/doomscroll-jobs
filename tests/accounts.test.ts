import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadConfigs } from '../src/config.js';
import { LeadDatabase } from '../src/db.js';
import { extractFallbackRoles } from '../src/extractor.js';
import {
  evaluateAccountCandidate,
  isContinuationCard,
  parseFollowerCount,
} from '../src/scraper/account-parser.js';
import { computePerRoleCvFit, evaluatePost } from '../src/scorer.js';
import { parseBatchClassificationJson } from '../src/llm.js';
import { resolveEffectiveCutoff, ScrollGuard } from '../src/scraper/scroll-guard.js';

const configs = loadConfigs(path.resolve(process.cwd()));

describe('Curated accounts parser & discovery criteria', () => {
  it('parses English and Indonesian follower count strings', () => {
    assert.equal(parseFollowerCount('7,095 followers'), 7095);
    assert.equal(parseFollowerCount('7.1K Followers'), 7100);
    assert.equal(parseFollowerCount('1.2M followers'), 1_200_000);
    assert.equal(parseFollowerCount('12,5 rb pengikut'), 12_500);
    assert.equal(parseFollowerCount('1,4 jt pengikut'), 1_400_000);
    assert.equal(parseFollowerCount('No followers here'), null);
  });

  it('detects continuation cards and keeps root posts', () => {
    assert.equal(isContinuationCard('Available Positions:\n• Backend Engineer\n2/2'), true);
    assert.equal(isContinuationCard('Details continued\n2\n/\n3'), true);
    assert.equal(isContinuationCard('Replying to @hiresflow\nMore info'), true);
    assert.equal(isContinuationCard('PT Bangunindo is hiring! 1/2'), false);
    assert.equal(isContinuationCard('We are hiring Full Stack Developer (Remote)'), false);
    assert.equal(isContinuationCard('We are hiring Backend Engineer. Apply before 12/25!'), false);
    assert.equal(isContinuationCard('Update loker IT tanggal 08/12 di Jakarta'), false);
  });

  it('passes @hiresflow-like accounts and rejects accounts failing any criterion', () => {
    const cfg = configs.accounts.discovery;
    const jobPosts = [
      { text: 'We are hiring Backend Engineer & Frontend Engineer. Send CV now.' },
      { text: 'Info loker IT Jakarta: Full Stack Developer, kirim CV via email.' },
      { text: 'Open positions at fintech company! Apply now for QA Engineer.' },
      { text: 'Urgent hiring Software Engineer (Remote Indonesia).' },
      { text: 'Tips interview untuk fresh graduate.' },
    ];

    const passed = evaluateAccountCandidate(
      {
        handle: 'hiresflow',
        displayName: 'HiresFlow | Career & Tech Jobs',
        bio: 'Curated hiring info & job opportunities for Indonesia talent.',
        followers: 7095,
        sampledPosts: jobPosts,
      },
      cfg
    );
    assert.equal(passed.passedCriteria, true);
    assert.equal(passed.jobPosts, 4);
    assert.equal(passed.sampledCount, 5);
    assert.ok(passed.jobPostRatio >= cfg.minJobPostRatio);

    const lowFollowers = evaluateAccountCandidate(
      {
        handle: 'smallloker',
        displayName: 'Loker Tech',
        bio: 'Hiring updates daily',
        followers: 1200,
        sampledPosts: jobPosts,
      },
      cfg
    );
    assert.equal(lowFollowers.passedCriteria, false);
    assert.match(lowFollowers.rejectReason ?? '', /5.?000|followers/i);

    const noKeyword = evaluateAccountCandidate(
      {
        handle: 'dailyquotes',
        displayName: 'Daily Vibes',
        bio: 'Coffee, code, and lifestyle thoughts.',
        followers: 15000,
        sampledPosts: jobPosts,
      },
      cfg
    );
    assert.equal(noKeyword.passedCriteria, false);
    assert.match(noKeyword.rejectReason ?? '', /keyword/i);

    const tooFewPosts = evaluateAccountCandidate(
      {
        handle: 'newloker',
        displayName: 'New Loker',
        bio: 'Hiring tech roles',
        followers: 9000,
        sampledPosts: [jobPosts[0]!],
      },
      cfg
    );
    assert.equal(tooFewPosts.passedCriteria, false);
    assert.match(tooFewPosts.rejectReason ?? '', /too-few-posts/i);

    const lowRatio = evaluateAccountCandidate(
      {
        handle: 'mostlymemes',
        displayName: 'Tech Memes & Loker',
        bio: 'Hiring memes & occasional job posts',
        followers: 12000,
        sampledPosts: [
          { text: 'Funny bug on Friday deployment' },
          { text: 'Coffee recommendation in Bandung' },
          { text: 'Keyboard setup review' },
          { text: 'We are hiring Backend Engineer' },
        ],
      },
      cfg
    );
    assert.equal(lowRatio.passedCriteria, false);
    assert.equal(lowRatio.jobPostRatio, 0.25);
  });

  it('scores merged @hiresflow 1/2 + 2/2 thread and extracts engineering roles', () => {
    const post = {
      url: 'https://www.threads.com/@hiresflow/post/DhUvbACn0kv',
      author: 'hiresflow',
      text: 'PT Bangunindo Teknusa Jaya is opening career opportunities! Check next post 1/2',
      threadParts: [
        'Available Positions:\n• Backend Engineer\n• Frontend Engineer\n• Customer Success Engineer\n• Account Manager\nJob opportunities shared here are for Indonesia-based talent. Apply via email hr@bangunindo.com #hiring #lokerIT',
      ],
      links: [],
      mediaUrls: ['https://scontent.example.com/poster1.jpg'],
      tag: '@hiresflow',
      postedAt: '2026-12-20T00:00:00.000Z',
      sourceId: 'account-hiresflow',
      dataset: 'accounts' as const,
    };

    const evaluation = evaluatePost(post, configs.profile, configs.scoring);
    assert.equal(evaluation.excluded, false);
    assert.ok(evaluation.extracted.roles.some((r) => /backend/i.test(r)));
    assert.ok(evaluation.extracted.roles.some((r) => /frontend/i.test(r)));
    assert.ok(evaluation.extracted.applyEmails.includes('hr@bangunindo.com'));
  });

  it('does NOT falsely exclude @hiresflow footer "Looking for your next opportunity?" and extracts AI Engineer', () => {
    const post = {
      url: 'https://www.threads.com/@hiresflow/post/DhUzTGZHzp7',
      author: 'hiresflow',
      text: "Infinite Learning is looking for a dedicated AI Engineer with expertise in Python, Vertex AI, or GCP in Batam.",
      threadParts: [
        "Looking for your next opportunity?\nJoin our WhatsApp Channel - link in bio.\n#AIEngineer #Python #Hiring",
      ],
      links: ['https://s.id/AIEng'],
      mediaUrls: [],
      tag: '@hiresflow',
      postedAt: '2026-12-25T00:00:00.000Z',
      sourceId: 'account-hiresflow',
      dataset: 'accounts' as const,
    };
    const evaluation = evaluatePost(post, configs.profile, configs.scoring);
    assert.equal(evaluation.excluded, false);
    assert.ok(evaluation.extracted.roles.includes('AI Engineer'));
  });

  it('isolates search and accounts datasets for stats, runs, dedupe, and discovered accounts', () => {
    const db = new LeadDatabase(':memory:');
    const searchRun = db.startRun('search');
    const accRun = db.startRun('accounts');

    const basePost = {
      author: 'hiresflow',
      text: 'We are hiring Full Stack Developer (React, Node.js, PostgreSQL) Remote Indonesia. Send CV to jobs@examplecorp.com',
      threadParts: [] as string[],
      links: [] as string[],
      mediaUrls: ['https://scontent.example.com/poster.jpg'],
      tag: 'loker',
      postedAt: '2026-12-20T00:00:00.000Z',
    };

    const searchPost = {
      ...basePost,
      url: 'https://www.threads.com/@hiresflow/post/SEARCH1',
      sourceId: 'search-1',
      dataset: 'search' as const,
    };
    const accountPost = {
      ...basePost,
      url: 'https://www.threads.com/@hiresflow/post/ACC1',
      tag: '@hiresflow',
      sourceId: 'account-hiresflow',
      dataset: 'accounts' as const,
    };

    const sRes = db.upsertLead(searchPost, evaluatePost(searchPost, configs.profile, configs.scoring), {
      dedupeWindowDays: 30,
      runId: searchRun,
    });
    const aRes = db.upsertLead(accountPost, evaluatePost(accountPost, configs.profile, configs.scoring), {
      dedupeWindowDays: 30,
      runId: accRun,
    });

    assert.equal(sRes.action, 'inserted');
    assert.equal(aRes.action, 'inserted');
    assert.equal(db.getStats({ dataset: 'search' }).total, 1);
    assert.equal(db.getStats({ dataset: 'accounts' }).total, 1);
    assert.equal(db.listRuns(10, 'search').length, 1);
    assert.equal(db.listRuns(10, 'accounts').length, 1);

    const accLead = db.getLead(aRes.id);
    assert.equal(accLead?.dataset, 'accounts');
    assert.deepEqual(accLead?.mediaUrls, ['https://scontent.example.com/poster.jpg']);

    db.upsertDiscoveredAccount({
      handle: 'techloker.id',
      displayName: 'Tech Loker ID',
      bio: 'Info loker IT & developer hiring daily',
      followers: 12400,
      jobPostRatio: 0.8,
      sampledPosts: 5,
      jobPosts: 4,
      matchedKeyword: 'loker',
      passedCriteria: true,
      rejectReason: null,
      discoveredFrom: 'search:loker it',
    });
    const list = db.listDiscoveredAccounts();
    assert.equal(list.length, 1);
    assert.equal(list[0]?.status, 'candidate');

    const approved = db.setDiscoveredAccountStatus('techloker.id', 'approved');
    assert.equal(approved?.status, 'approved');

    assert.equal(db.hasLeadUrl(searchPost.url, 'search'), true);
    assert.equal(db.hasLeadUrl(searchPost.url, 'accounts'), false);
    assert.equal(db.hasLeadUrl(accountPost.url, 'accounts'), true);
    assert.equal(db.hasLeadUrl(accountPost.url, 'search'), false);
  });

  it('enforces ScrollGuard stop limits (date, existing, dry-spell, accepted cap, stale)', () => {
    // Date limit resets on in-date post
    const dateGuard = new ScrollGuard({
      maxAccepted: 0,
      maxConsecutiveOld: 3,
      maxConsecutiveExisting: 0,
      maxSinceLastAccepted: 0,
      maxStaleScrolls: 3,
    });
    assert.equal(dateGuard.recordPost({ isOld: true, existsInDb: false }), null);
    assert.equal(dateGuard.recordPost({ isOld: true, existsInDb: false }), null);
    assert.equal(dateGuard.recordPost({ isOld: false, existsInDb: false }), null); // pinned reset
    assert.equal(dateGuard.recordPost({ isOld: true, existsInDb: false }), null);
    assert.equal(dateGuard.recordPost({ isOld: true, existsInDb: false }), null);
    assert.equal(dateGuard.recordPost({ isOld: true, existsInDb: false }), 'date_limit');

    // Existing-data limit stops after N consecutive already-in-DB posts
    const existingGuard = new ScrollGuard({
      maxAccepted: 0,
      maxConsecutiveOld: 0,
      maxConsecutiveExisting: 3,
      maxSinceLastAccepted: 0,
      maxStaleScrolls: 3,
    });
    assert.equal(existingGuard.recordPost({ isOld: false, existsInDb: true }), null);
    assert.equal(existingGuard.recordPost({ isOld: false, existsInDb: false }), null);
    assert.equal(existingGuard.recordPost({ isOld: false, existsInDb: true }), null);
    assert.equal(existingGuard.recordPost({ isOld: false, existsInDb: true }), null);
    assert.equal(existingGuard.recordPost({ isOld: false, existsInDb: true }), 'existing_limit');

    // Dry-spell resets on accepted post, then stops after N non-accepted posts
    const dryGuard = new ScrollGuard({
      maxAccepted: 10,
      maxConsecutiveOld: 0,
      maxConsecutiveExisting: 0,
      maxSinceLastAccepted: 3,
      maxStaleScrolls: 3,
    });
    assert.equal(dryGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: false }), null);
    assert.equal(dryGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: false }), null);
    assert.equal(dryGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: true }), null);
    assert.equal(dryGuard.sinceLastAccepted, 0);
    assert.equal(dryGuard.acceptedCount, 1);
    assert.equal(dryGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: false }), null);
    assert.equal(dryGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: false }), null);
    assert.equal(dryGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: false }), 'dry_spell');

    // Accepted cap counts only accepted posts
    const capGuard = new ScrollGuard({
      maxAccepted: 2,
      maxConsecutiveOld: 0,
      maxConsecutiveExisting: 0,
      maxSinceLastAccepted: 0,
      maxStaleScrolls: 3,
    });
    assert.equal(capGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: false }), null);
    assert.equal(capGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: true }), null);
    assert.equal(capGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: false }), null);
    assert.equal(capGuard.recordPost({ isOld: false, existsInDb: false, isAccepted: true }), 'accepted_cap');
  });

  it('normalizes Unicode bold text via NFKC when extracting roles', () => {
    const boldPost = {
      url: 'https://www.threads.com/@lokerjogjayk/post/BOLD1',
      author: 'lokerjogjayk',
      text: '𝗟𝗢𝗞𝗘𝗥 𝗝𝗢𝗚𝗝𝗔: 𝗦𝗼𝗳𝘁𝘄𝗮𝗿𝗲 𝗘𝗻𝗴𝗶𝗻𝗲𝗲𝗿 (Remote Indonesia)',
      threadParts: [],
      links: [],
      mediaUrls: [],
      tag: '@lokerjogjayk',
      postedAt: '2026-12-25T00:00:00.000Z',
      sourceId: 'account-lokerjogjayk',
      dataset: 'accounts' as const,
    };
    const ev = evaluatePost(boldPost, configs.profile, configs.scoring);
    assert.equal(ev.excluded, false);
    assert.ok(ev.extracted.roles.includes('Software Engineer'));
  });

  it('parses batched LLM classification JSON strictly and persists to DB', () => {
    const validIds = new Set([1, 2, 99]);
    const raw = `Here is the result:\n[\n  {"id":1,"isJobPost":true,"isTechRole":true,"roles":["Backend Developer"],"company":"PT Acme","summary":"Remote backend role"},\n  {"id":2,"isJobPost":false,"isTechRole":true,"roles":[],"company":null,"summary":"UMP 2027 news"},\n  {"id":999,"isJobPost":true,"isTechRole":true,"roles":["Ghost"],"company":null,"summary":"Ignored unknown id"}\n]`;
    const parsed = parseBatchClassificationJson(raw, validIds);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0]?.isTechRole, true);
    assert.deepEqual(parsed[0]?.roles, ['Backend Developer']);
    assert.equal(parsed[1]?.isJobPost, false);
    assert.equal(parsed[1]?.isTechRole, false); // forced false when isJobPost=false

    const db = new LeadDatabase(':memory:');
    const runId = db.startRun('accounts');
    const post = {
      url: 'https://www.threads.com/@hilokerid/post/NEWS1',
      author: 'hilokerid',
      text: 'UMP 2027 berlaku mulai Januari 2027!',
      threadParts: [],
      links: [],
      mediaUrls: [],
      tag: '@hilokerid',
      postedAt: '2026-12-25T00:00:00.000Z',
      sourceId: 'account-hilokerid',
      dataset: 'accounts' as const,
    };
    const ins = db.upsertLead(post, evaluatePost(post, configs.profile, configs.scoring), {
      dedupeWindowDays: 30,
      runId,
    });
    db.applyLlmClassification(ins.id, {
      isJobPost: false,
      isTechRole: false,
      roles: ['Market Update'],
      company: 'Kemnaker',
      summary: 'UMP 2027 minimum wage news',
    });
    const updated = db.getLead(ins.id);
    // Fill-the-blanks only: must NOT change excluded status
    assert.equal(updated?.excluded, false);
    assert.equal(updated?.excludeReason, null);
    assert.deepEqual(updated?.roles, ['Market Update']);
    assert.equal(updated?.companyText, 'Kemnaker');
    assert.equal(updated?.llmSummary, 'UMP 2027 minimum wage news');
  });

  it('uses newest saved posted_at per target as cutoff with safe overlap', () => {
    const db = new LeadDatabase(':memory:');
    assert.equal(db.getNewestPostedAt('accounts', 'hiresflow'), null);

    const accRun = db.startRun('accounts');
    const searchRun = db.startRun('search');
    const p1 = {
      url: 'https://www.threads.com/@hiresflow/post/D1',
      author: 'hiresflow',
      text: 'We are hiring Software Engineer Remote Indonesia',
      threadParts: [],
      links: [],
      mediaUrls: [],
      tag: '@hiresflow',
      postedAt: '2026-12-22T09:00:00.000Z',
      sourceId: 'account-hiresflow',
      dataset: 'accounts' as const,
    };
    const p2 = {
      ...p1,
      url: 'https://www.threads.com/@hiresflow/post/D2',
      text: 'PT Bangunindo is hiring Backend Engineer (Golang, PostgreSQL) Jakarta',
      postedAt: '2026-12-24T08:45:00.000Z',
    };
    const s1 = {
      ...p1,
      url: 'https://www.threads.com/@someone/post/S1',
      author: 'someone',
      postedAt: '2026-12-23T10:00:00.000Z',
      sourceId: 'tag-loker',
      dataset: 'search' as const,
    };
    db.upsertLead(p1, evaluatePost(p1, configs.profile, configs.scoring), { dedupeWindowDays: 30, runId: accRun });
    db.upsertLead(p2, evaluatePost(p2, configs.profile, configs.scoring), { dedupeWindowDays: 30, runId: accRun });
    db.upsertLead(s1, evaluatePost(s1, configs.profile, configs.scoring), { dedupeWindowDays: 30, runId: searchRun });

    assert.equal(db.getNewestPostedAt('accounts', '@HiresFlow'), '2026-12-24T08:45:00.000Z');
    assert.equal(db.getNewestPostedAt('search', 'tag-loker'), '2026-12-23T10:00:00.000Z');
    assert.equal(db.getNewestPostedAt('search', 'tag-loker-it'), null);

    const nowMs = Date.parse('2026-12-26T12:00:00.000Z');
    const recent = resolveEffectiveCutoff({
      lookbackDays: 30,
      lastScrapedAt: db.getNewestPostedAt('accounts', 'hiresflow'),
      useCheckpoint: true,
      nowMs,
    });
    assert.equal(recent.source, 'checkpoint');
    assert.equal(recent.cutoffIso, '2026-12-23T20:45:00.000Z');
    assert.equal(recent.afterDate, '2026-12-23');

    const stale = resolveEffectiveCutoff({
      lookbackDays: 30,
      lastScrapedAt: '2026-10-01T00:00:00.000Z',
      useCheckpoint: true,
      nowMs,
    });
    assert.equal(stale.source, 'lookback');

    const forced = resolveEffectiveCutoff({
      lookbackDays: 30,
      lastScrapedAt: db.getNewestPostedAt('accounts', 'hiresflow'),
      useCheckpoint: false,
      nowMs,
    });
    assert.equal(forced.source, 'lookback');
  });

  it('extracts structured non-dictionary roles offline without inflating dev/eng scores', () => {
    assert.deepEqual(extractFallbackRoles('📢 Hiring - Operator'), ['Operator']);
    assert.deepEqual(
      extractFallbackRoles('pekerjaan untuk posisi:\n• Pimpinan Cabang\n• Legal Officer\n• Teller\nLokasi: Jakarta'),
      ['Pimpinan Cabang', 'Legal Officer', 'Teller']
    );
    assert.deepEqual(extractFallbackRoles('➡️ Administration PMO'), ['Administration PMO']);
    assert.deepEqual(extractFallbackRoles('🚀 WE ARE HIRING! | ENVIRONMENT ENGINEERS – AI AGENT EVALUATION'), ['ENVIRONMENT ENGINEERS']);
    assert.deepEqual(extractFallbackRoles("🚀 WE'RE HIRING: Remote Developers"), ['Remote Developers']);
    assert.deepEqual(
      extractFallbackRoles("We're hiring! 👀\n- Account Manager\n- HRGA Staff\n- Staff Perizinan"),
      ['Account Manager', 'HRGA Staff', 'Staff Perizinan']
    );
    assert.deepEqual(
      extractFallbackRoles("🚨 WE'RE URGENTLY HIRING!\nCS & Documentation (NVOCC)\nPlacement: Surabaya"),
      ['CS & Documentation (NVOCC)']
    );
    assert.deepEqual(extractFallbackRoles('Open loker Data Analyst buat perusahaan fmcg'), ['Data Analyst']);
    assert.deepEqual(extractFallbackRoles('lagi nyari Website Developer. Fully remote'), ['Website Developer']);
    assert.deepEqual(extractFallbackRoles('CJP mencari Freelance Desain Grafis yang kreatif'), ['Freelance Desain Grafis']);
    assert.deepEqual(
      extractFallbackRoles('PT YuhanTech is looking for a Mechanical Field Engineer to join our team!'),
      ['Mechanical Field Engineer']
    );
    assert.deepEqual(extractFallbackRoles('posisi:\n- Catarim Sdn Bhd\n- Java Developer'), ['Java Developer']);
    assert.deepEqual(
      extractFallbackRoles('Staffinc Group sedang membuka lowongan untuk posisi Project HSE Support Officer. 📍 Lokasi: Jakarta'),
      ['Project HSE Support Officer']
    );
    assert.deepEqual(
      extractFallbackRoles('💬 Loker Tangerang! Customer Service Online — PT HERTA TRADE INDO ✅'),
      ['Customer Service Online']
    );
    assert.deepEqual(
      extractFallbackRoles('🛒 Loker Ecommerce Specialist di PT Distributor Gadget Indonesia, Jakarta Pusat!'),
      ['Ecommerce Specialist']
    );
    assert.deepEqual(
      extractFallbackRoles('📊Full Remote - Senior Game Mathematician\nSalary: Up to USD4,700'),
      ['Senior Game Mathematician']
    );
    assert.deepEqual(
      extractFallbackRoles('We are looking for a TECHNICAL PRODUCT OWNER who can bridge business requirements'),
      ['TECHNICAL PRODUCT OWNER']
    );
    assert.deepEqual(
      extractFallbackRoles('membuka kesempatan untuk beberapa posisi berikut:\n- Operation Hauling & Stockpile\n- Mine Plan Engineer'),
      ['Operation Hauling & Stockpile', 'Mine Plan Engineer']
    );

    // Noise lines must not leak as roles
    assert.deepEqual(
      extractFallbackRoles('Lowongan:\n• Minimal S1 jurusan apapun\n• Rp5.000.000/bulan\n• Kirim CV ke hr@example.com'),
      []
    );

    // Fallback titles are display-only (do NOT add dev/eng categories or boost score)
    const nonTechPost = {
      url: 'https://www.threads.com/@loker/post/FALLBACK1',
      author: 'loker',
      text: 'pekerjaan untuk posisi:\n• Pimpinan Cabang\n• Legal Officer\n• Teller',
      threadParts: [],
      links: [],
      mediaUrls: [],
      tag: 'loker',
      postedAt: '2026-12-25T00:00:00.000Z',
      sourceId: 'tag-loker',
      dataset: 'accounts' as const,
    };
    const ev = evaluatePost(nonTechPost, configs.profile, configs.scoring);
    assert.deepEqual(ev.extracted.roles, ['Pimpinan Cabang', 'Legal Officer', 'Teller']);
    assert.deepEqual(ev.extracted.roleCategories, []);
    assert.equal(ev.extracted.hasBoostedRole, false);
    // Posts with only non-tech fallback roles are cleanly excluded as non-dev-only on rescore
    assert.equal(ev.excluded, true);
    assert.equal(ev.excludeReason, 'non-dev-only');

    // Tech fallback titles (not in scoring.roles) stay active
    const flutterEv = evaluatePost(
      { ...nonTechPost, text: 'Hiring - Flutter Developer (Remote)', url: 'https://www.threads.com/@loker/post/FL1' },
      configs.profile,
      configs.scoring
    );
    assert.equal(flutterEv.excluded, false);
    assert.deepEqual(flutterEv.extracted.roles, ['Flutter Developer']);

    const envEngEv = evaluatePost(
      { ...nonTechPost, text: 'WE ARE HIRING! | ENVIRONMENT ENGINEERS – AI AGENT EVALUATION', url: 'https://www.threads.com/@loker/post/EV1' },
      configs.profile,
      configs.scoring
    );
    assert.equal(envEngEv.excluded, false);

    // Dictionary "Non-Dev Role" must NOT match \bdev\b inside "Non-Dev Role"
    const nonDevDictEv = evaluatePost(
      { ...nonTechPost, text: 'Lowongan Kerja Bekasi: Dibutuhkan Social Media Specialist & Sales', url: 'https://www.threads.com/@loker/post/ND1' },
      configs.profile,
      configs.scoring
    );
    assert.equal(nonDevDictEv.excluded, true);
    assert.equal(nonDevDictEv.excludeReason, 'non-dev-only');

    // Poster-only posts with no extracted role text stay active for manual review
    const posterOnlyEv = evaluatePost(
      { ...nonTechPost, text: 'WE ARE HIRING! Cek poster diatas ya', mediaUrls: ['https://example.com/poster.jpg'], url: 'https://www.threads.com/@loker/post/PO1' },
      configs.profile,
      configs.scoring
    );
    assert.equal(posterOnlyEv.excluded, false);
  });

  it('computes isolated per-role CV fit on multi-role posts without cross-role skill bleeding', () => {
    const scores = computePerRoleCvFit(
      {
        text: 'Hiring Jakarta (WFO):\n1. .NET Developer (C#, PostgreSQL, 1 year)\n2. Android Developer (Kotlin, 3 years)\n3. Project Manager',
        threadParts: [],
        roles: ['.NET Developer', 'Android Developer', 'Project/Product Manager'],
        locationTier: 'domestic',
        workMode: 'WFO',
        englishFriendlyRemote: false,
      },
      configs.profile,
      configs.scoring
    );
    const dotnet = scores.find((s) => s.role === '.NET Developer');
    const android = scores.find((s) => s.role === 'Android Developer');
    const pm = scores.find((s) => s.role === 'Project/Product Manager');
    assert.ok(dotnet && android && pm);
    assert.ok(dotnet.skills.includes('.NET') && dotnet.skills.includes('PostgreSQL'));
    assert.ok(!dotnet.skills.includes('Android/Kotlin')); // no bleeding!
    assert.ok(!android.skills.includes('.NET')); // no bleeding!
    assert.equal(pm.isTech, false);
    assert.equal(pm.skills.length, 0);
    assert.ok(dotnet.score > android.score && android.score > pm.score);
  });

  it('lists pinned and applied leads across both datasets including excluded rows', () => {
    const db = new LeadDatabase(':memory:');
    const sRun = db.startRun('search');
    const aRun = db.startRun('accounts');

    const make = (url: string, dataset: 'search' | 'accounts', text: string) => ({
      url,
      author: 'tester',
      text,
      threadParts: [] as string[],
      links: [] as string[],
      mediaUrls: [] as string[],
      tag: 'loker',
      postedAt: '2026-12-25T00:00:00.000Z',
      sourceId: dataset === 'search' ? 'search-1' : 'account-tester',
      dataset,
    });

    const pSearch = make('https://www.threads.com/@t/post/P1', 'search', 'Hiring Backend Developer Node.js Remote');
    const pAcc = make('https://www.threads.com/@t/post/P2', 'accounts', 'Hiring Full Stack Engineer React Jakarta');
    const pNew = make('https://www.threads.com/@t/post/P3', 'search', 'Hiring DevOps Engineer AWS Remote');
    const pExcludedPinned = make('https://www.threads.com/@t/post/P4', 'accounts', 'Hiring Sales Executive Jakarta');

    const id1 = db.upsertLead(pSearch, evaluatePost(pSearch, configs.profile, configs.scoring), { dedupeWindowDays: 30, runId: sRun }).id;
    const id2 = db.upsertLead(pAcc, evaluatePost(pAcc, configs.profile, configs.scoring), { dedupeWindowDays: 30, runId: aRun }).id;
    db.upsertLead(pNew, evaluatePost(pNew, configs.profile, configs.scoring), { dedupeWindowDays: 30, runId: sRun });
    const id4 = db.upsertLead(pExcludedPinned, evaluatePost(pExcludedPinned, configs.profile, configs.scoring), { dedupeWindowDays: 30, runId: aRun }).id;

    db.updateLeadStatus(id1, 'applied', 'Sent email on Dec 26');
    db.updateLeadStatus(id2, 'pinned');
    db.updateLeadStatus(id4, 'pinned');

    const all = db.listTrackerLeads();
    assert.equal(all.applied.length, 1);
    assert.equal(all.pinned.length, 2); // includes excluded id4!
    assert.ok(all.pinned.some((l) => l.id === id4 && l.excluded === true));

    const onlySearch = db.listTrackerLeads({ dataset: 'search' });
    assert.equal(onlySearch.applied.length, 1);
    assert.equal(onlySearch.pinned.length, 0);

    const searchNotes = db.listTrackerLeads({ search: 'Sent email' });
    assert.equal(searchNotes.applied.length, 1);
    assert.equal(searchNotes.pinned.length, 0);

    // Searching text present only inside thread reply parts (2/N) must match both listLeads and listTrackerLeads
    const pMulti = {
      ...make('https://www.threads.com/@t/post/P5', 'accounts', 'We are hiring! See details in next reply 1/2'),
      threadParts: ['Special keyword: RustWebAssembly role in Surabaya, send CV to rust@example.com 2/2'],
    };
    const id5 = db.upsertLead(pMulti, evaluatePost(pMulti, configs.profile, configs.scoring), { dedupeWindowDays: 30, runId: aRun }).id;
    db.updateLeadStatus(id5, 'pinned');
    assert.equal(db.listLeads({ dataset: 'accounts', search: 'RustWebAssembly' }).length, 1);
    assert.equal(db.listTrackerLeads({ search: 'RustWebAssembly' }).pinned.length, 1);
  });
});
