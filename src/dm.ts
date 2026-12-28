import fs from 'node:fs';
import path from 'node:path';
import {
  getDraftLlmProvider,
  getOpenCodeModel,
  isLlmEnabled,
  runHttpLlmPrompt,
  runOpenCodePrompt,
} from './llm.js';
import type {
  DmLanguage,
  DmProfileConfig,
  DmWarning,
  LeadRecord,
  ProfileConfig,
} from './types.js';

const ROLE_AFFINITY_ORDER = [
  '.NET Developer',
  'Backend Developer',
  'Full Stack Developer',
  'Software Engineer',
  'Frontend Developer',
  'Android Developer',
  'DevOps Engineer',
  'QA Engineer',
  'IT Security Engineer',
  'Data/ML Engineer',
  'iOS Developer',
];

export function loadDmProfile(root: string): { profile: DmProfileConfig; isLocal: boolean } {
  const localPath = path.join(root, 'config', 'dm-profile.local.json');
  const examplePath = path.join(root, 'config', 'dm-profile.example.json');

  if (fs.existsSync(localPath)) {
    return {
      profile: JSON.parse(fs.readFileSync(localPath, 'utf8')) as DmProfileConfig,
      isLocal: true,
    };
  }
  return {
    profile: JSON.parse(fs.readFileSync(examplePath, 'utf8')) as DmProfileConfig,
    isLocal: false,
  };
}

export function detectPostLanguage(lead: LeadRecord): DmLanguage {
  const text = `${lead.rawText}\n${lead.threadParts.join('\n')}`.toLowerCase();
  const idPatterns = [
    /\b(?:loker|lowongan|dibutuhkan|kirim\s+cv|untuk\s+detail|persyaratan|pengalaman|gaji|juta|jt|bisa\s+dm|dm\s+aku|kak|halo|selamat|yaa+|min\.?\s*pendidikan|pendidikan|s1|d3|wni\s+only)\b/i,
  ];
  const idMatches = (text.match(new RegExp(idPatterns[0]!.source, 'gi')) ?? []).length;

  const enPatterns =
    /\b(?:we(?:'|’)?re\s+hiring|we\s+are\s+hiring|looking\s+for|requirements|hands-on|experience\s+with|expected\s+salary|drop\s+your|send\s+your|join\s+our\s+team|remote)\b/gi;
  const enMatches = (text.match(enPatterns) ?? []).length;

  if (lead.englishFriendlyRemote && idMatches === 0) return 'en';
  if (idMatches >= 2 && idMatches >= enMatches) return 'id';
  if (idMatches >= 1 && /\b(?:dm\s+aku|untuk\s+detail|dibutuhkan|kirim\s+cv|lowongan)\b/i.test(text)) {
    return 'id';
  }
  return 'en';
}

export function pickBestRole(lead: LeadRecord): string {
  if (lead.roles.length === 0) return 'Developer / Software Engineer';
  for (const preferred of ROLE_AFFINITY_ORDER) {
    if (lead.roles.includes(preferred)) return preferred;
  }
  const nonPm = lead.roles.find((r) => !/manager|designer|sales|marketing/i.test(r));
  return nonPm ?? lead.roles[0]!;
}

export function detectDraftWarnings(
  lead: LeadRecord,
  dmProfile: DmProfileConfig,
  isLocalProfile: boolean
): DmWarning[] {
  const combined = `${lead.rawText}\n${lead.threadParts.join('\n')}`.toLowerCase();
  const warnings: DmWarning[] = [];

  if (!isLocalProfile) {
    warnings.push({
      code: 'missing_local_profile',
      message: 'Create config/dm-profile.local.json so drafts use your real contact links.',
    });
  }

  const hasDm = lead.applyMethods.includes('DM');
  const hasOtherApply = lead.applyMethods.some((m) => m === 'Form' || m === 'Email' || m === 'ATS/Link');
  if (hasOtherApply && !hasDm) {
    warnings.push({
      code: 'non_dm_preferred',
      message: `Post specifies ${lead.applyMethods.join('/')} instead of DM — check that link/email first.`,
    });
  }

  if (/\b(?:expected\s+salary|salary\s+expectation|ekspektasi\s+gaji|range\s+gaji|gaji\s+yang\s+diharapkan)\b/i.test(combined)) {
    warnings.push({
      code: 'asks_salary',
      message: 'Post asks for expected salary — fill in your range before sending.',
    });
  }

  if (/\b(?:portfolio|portofolio)\b/i.test(combined) && !dmProfile.portfolioUrl.trim()) {
    warnings.push({
      code: 'asks_portfolio',
      message: 'Post asks for a portfolio — add portfolioUrl in dm-profile.local.json or edit draft.',
    });
  }

  const asksCv = /\b(?:cv|resume)\b/i.test(combined);
  if (asksCv) {
    warnings.push({
      code: 'asks_cv',
      message: 'Post mentions CV/resume — attach or paste a view-only Drive link.',
    });
    if (!dmProfile.cvUrl.trim()) {
      warnings.push({
        code: 'missing_cv_link',
        message: 'cvUrl is empty in config/dm-profile.local.json.',
      });
    }
  }

  if (lead.experienceGap === 'stretch' && lead.experienceText) {
    warnings.push({
      code: 'experience_stretch',
      message: `Post asks ${lead.experienceText} (your CV profile lists fewer years of experience).`,
    });
  }

  return warnings;
}

function selectAdditionalSkills(
  lead: LeadRecord,
  profile: ProfileConfig,
  primaryStack: string
): string[] {
  const primaryLower = primaryStack.toLowerCase();
  const matched = [...lead.coreSkills, ...lead.secondarySkills].filter(
    (s) => !primaryLower.includes(s.toLowerCase())
  );
  if (matched.length > 0) {
    return Array.from(new Set(matched)).slice(0, 4);
  }
  return profile.skills.core
    .map((c) => c.name)
    .filter((name) => !primaryLower.includes(name.toLowerCase()))
    .slice(0, 4);
}

/**
 * Extracts a short, human-readable phrase describing what the role is actually building
 * or what industry/team it serves, strictly from the post text (never invented).
 */
export function extractJobFocusSnippet(lead: LeadRecord): string | null {
  const raw = `${lead.rawText}\n${lead.threadParts.join('\n')}`
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/#\w+/g, ' ')
    .replace(/\b\d+\s*\/\s*\d+\b/g, ' ');

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 15 && !/^(?:dm\b|interested\??|apply\b|\d+$|@)/i.test(l));
  const clean = lines.join(' ').replace(/\s+/g, ' ');

  const patterns: Array<{ re: RegExp; prefix?: string }> = [
    { re: /\b(?:help\s+)?(?:to\s+)?(build(?:ing)?\s+[a-z0-9][a-z0-9\s,&/+.-]{10,85}?)(?:[.!?\n]|(?:\s+(?:dm|send|email|apply|interested|requirements?)\b))/i },
    { re: /\bwork(?:ing)?\s+on\s+([a-z0-9][a-z0-9\s,&/+.-]{10,80}?)(?:[.!?\n]|(?:\s+(?:dm|send|email|apply|interested)\b))/i, prefix: 'working on ' },
    { re: /\b(technology\s+team\s+in\s+the\s+[a-z0-9\s&.-]{6,50}?industry)\b/i },
    { re: /\bplacement\s+for\s+([a-z0-9\s&.-]{6,50}?)(?:[.|•\n]|(?:\s+jakarta|\s+bali|\s+remote))/i, prefix: 'in ' },
    { re: /\benjoy\s+(making\s+things\s+better[^.!?\n]{0,60})/i, prefix: '' },
  ];

  for (const { re, prefix } of patterns) {
    const match = clean.match(re);
    let captured = match?.[1]?.replace(/\s+/g, ' ').replace(/[.,;:\s-]+$/, '').trim();
    if (captured && /^build\s+/i.test(captured)) {
      captured = captured.replace(/^build\b/i, 'building');
    }
    if (captured && captured.length >= 10 && captured.length <= 95) {
      return `${prefix ?? ''}${captured}`;
    }
  }
  return null;
}

/**
 * Picks one concise highlight tailored to the actual job post using optional
 * `dmProfile.angleHighlights` from gitignored `config/dm-profile.local.json`.
 */
function pickPersonalizedAngle(
  lead: LeadRecord,
  dmProfile: DmProfileConfig,
  language: DmLanguage
): string | null {
  const angles = dmProfile.angleHighlights;
  if (!angles) return null;
  const combined = `${lead.rawText}\n${lead.threadParts.join('\n')}`.toLowerCase();

  if (angles.ai && /\b(?:ai|artificial\s+intelligence|machine\s+learning|ml|llm|automation\s+tools?|ai-powered|n8n|workflow)\b/i.test(combined)) {
    return angles.ai[language];
  }
  if (angles.mobile && /\b(?:android|kotlin|jetpack\s+compose|mobile\s+(?:app|dev|developer))\b/i.test(combined)) {
    return angles.mobile[language];
  }
  if (angles.backend && /\b(?:microservice|login\s+system|auth(?:entication)?|analytics|cms|pagination|data\s+export|migration)\b/i.test(combined)) {
    return angles.backend[language];
  }
  if (angles.enterprise && /\b(?:banking|fintech|financial|automotive|manufacturing|enterprise|erp)\b/i.test(combined)) {
    return angles.enterprise[language];
  }
  if (angles.web && /\b(?:web\s+app(?:lication)?s?|modern\s+web|full[\s-]?stack|dashboard|saas)\b/i.test(combined)) {
    return angles.web[language];
  }
  return null;
}

function resolveDraftLanguage(
  lead: LeadRecord,
  dmProfile: DmProfileConfig,
  explicit?: DmLanguage
): DmLanguage {
  if (explicit === 'id' || explicit === 'en') return explicit;
  const pref = dmProfile.draftPreferences?.defaultLanguage;
  if (pref === 'id' || pref === 'en') return pref;
  return detectPostLanguage(lead);
}

export function generateDeterministicDm(
  lead: LeadRecord,
  cvProfile: ProfileConfig,
  dmProfile: DmProfileConfig,
  options: { language?: DmLanguage; role?: string } = {}
): { draft: string; language: DmLanguage; role: string } {
  const language = resolveDraftLanguage(lead, dmProfile, options.language);
  const role = options.role?.trim() || pickBestRole(lead);
  const primaryStack = dmProfile.primaryStack?.trim() || cvProfile.skills.core[0]?.name || 'software development';
  const otherSkills = selectAdditionalSkills(lead, cvProfile, primaryStack);
  const otherSkillText = otherSkills.join(', ');
  const stackPhraseId = otherSkillText
    ? `pengalaman utama di ${primaryStack} (serta ${otherSkillText})`
    : `pengalaman utama di ${primaryStack}`;
  const stackPhraseEn = otherSkillText
    ? `primarily working with ${primaryStack} (as well as ${otherSkillText})`
    : `primarily working with ${primaryStack}`;
  const educationId = dmProfile.educationLineId?.trim() || `lulusan ${cvProfile.education.degree}`;
  const educationEn = dmProfile.educationLine?.trim() || `${cvProfile.education.degree} (${cvProfile.education.status})`;
  const expId = dmProfile.experienceSummaryId?.trim() || `pengalaman ${cvProfile.experience.summary}`;
  const expEn = dmProfile.experienceSummary?.trim() || cvProfile.experience.summary;
  const locationId = dmProfile.locationLabelId?.trim() || cvProfile.location.homeCity;
  const focusSnippet = extractJobFocusSnippet(lead);
  const personalizedAngle = pickPersonalizedAngle(lead, dmProfile, language);
  const companyPhrase = lead.companyText ? ` di ${lead.companyText}` : '';
  const companyPhraseEn = lead.companyText ? ` at ${lead.companyText}` : '';
  const combined = `${lead.rawText}\n${lead.threadParts.join('\n')}`;
  const asksSalary = /\b(?:expected\s+salary|salary\s+expectation|ekspektasi\s+gaji)\b/i.test(combined);
  const asksPortfolio = /\b(?:portfolio|portofolio)\b/i.test(combined);
  const mentionsGpa = lead.gpaMin !== null && lead.gpaStatus === 'clears';
  const isRemote = lead.workMode === 'Remote' || lead.locationTier === 'remote';
  const isHomeOrEastJava = lead.locationTier === 'home' || lead.locationTier === 'east-java';

  const contactLines: string[] = [];
  if (dmProfile.email) contactLines.push(`Email: ${dmProfile.email}`);
  if (dmProfile.linkedinUrl) contactLines.push(`LinkedIn: ${dmProfile.linkedinUrl}`);
  if (dmProfile.githubUrl) contactLines.push(`GitHub: ${dmProfile.githubUrl}`);
  if (dmProfile.cvUrl.trim()) {
    contactLines.push(`CV: ${dmProfile.cvUrl.trim()}`);
  } else {
    contactLines.push(language === 'id' ? 'CV: [link Google Drive CV]' : 'CV: [CV link]');
  }
  if (dmProfile.portfolioUrl.trim()) {
    contactLines.push(`Portfolio: ${dmProfile.portfolioUrl.trim()}`);
  } else if (asksPortfolio) {
    contactLines.push(language === 'id' ? 'Portfolio: [link portfolio]' : 'Portfolio: [portfolio link]');
  }

  if (language === 'id') {
    const focusClauseId = focusSnippet ? ` — khususnya untuk bagian ${focusSnippet}` : '';
    const lines: string[] = [
      `Halo kak, saya melihat info lowongan ${role}${companyPhrase} dari postingan Threads berikut (${lead.url})${focusClauseId} dan tertarik untuk melamar.`,
      '',
      `Perkenalkan, saya ${dmProfile.fullName}, ${educationId}${
        mentionsGpa ? `, IPK ${cvProfile.education.gpa}/${cvProfile.education.gpaScale.toFixed(2)}` : ''
      }. Saya memiliki ${expId} dengan ${stackPhraseId}.`,
    ];

    if (personalizedAngle) {
      lines.push(personalizedAngle);
    }

    if (isRemote || isHomeOrEastJava) {
      lines.push(
        isHomeOrEastJava
          ? `Saat ini saya berdomisili di ${locationId} sehingga fleksibel untuk area sekitar.`
          : `Saat ini saya berdomisili di ${locationId} dan siap bekerja secara remote.`
      );
    }

    if (asksSalary) {
      lines.push('Ekspektasi gaji: [isi range kamu].');
    }

    lines.push('', ...contactLines, '', 'Kalau posisinya masih terbuka atau ingin tahu lebih lanjut, boleh kabari lewat DM atau email ya kak. Terima kasih!');
    return { draft: lines.join('\n'), language, role };
  }

  const focusClauseEn = focusSnippet ? ` — especially the focus on ${focusSnippet}` : '';
  const lines: string[] = [
    `Hi! I saw your Threads post hiring for ${role}${companyPhraseEn} (${lead.url})${focusClauseEn} and would love to be considered.`,
    '',
    `I'm ${dmProfile.fullName}, ${educationEn}${
      mentionsGpa ? ` (GPA ${cvProfile.education.gpa}/${cvProfile.education.gpaScale.toFixed(2)})` : ''
    } with ${expEn}, ${stackPhraseEn}.`,
  ];

  if (personalizedAngle) {
    lines.push(personalizedAngle);
  }

  if (lead.englishFriendlyRemote) {
    lines.push(`I'm comfortable working remotely in English (${cvProfile.languages.english}).`);
  }

  if (asksSalary) {
    lines.push('Expected salary: [fill in your range].');
  }

  lines.push('', ...contactLines, '', 'Feel free to reach out here or by email if you\'d like to know more. Thanks!');
  return { draft: lines.join('\n'), language, role };
}

function resolveEmailSubject(
  lead: LeadRecord,
  role: string,
  fullName: string,
  language: DmLanguage,
  dmProfile?: DmProfileConfig
): string {
  if (lead.emailSubjectHint) {
    return lead.emailSubjectHint
      .replace(/\[\s*(?:position|role|posisi|job\s*title)\s*\]/gi, role)
      .replace(/\[\s*(?:full\s*name|nama\s*lengkap|name|nama)\s*\]/gi, fullName)
      .trim();
  }
  const customTemplate =
    language === 'id'
      ? dmProfile?.draftPreferences?.emailSubjectTemplateId?.trim()
      : dmProfile?.draftPreferences?.emailSubjectTemplateEn?.trim();
  if (customTemplate) {
    return customTemplate
      .replace(/\{\s*role\s*\}|\[\s*(?:position|role|posisi|job\s*title)\s*\]/gi, role)
      .replace(/\{\s*fullName\s*\}|\[\s*(?:full\s*name|nama\s*lengkap|name|nama)\s*\]/gi, fullName)
      .trim();
  }
  return language === 'id'
    ? `Lamaran ${role} - ${fullName}`
    : `Application: ${role} - ${fullName}`;
}

export function generateDeterministicEmail(
  lead: LeadRecord,
  cvProfile: ProfileConfig,
  dmProfile: DmProfileConfig,
  options: { language?: DmLanguage; role?: string } = {}
): { subject: string; body: string; language: DmLanguage; role: string } {
  const language = resolveDraftLanguage(lead, dmProfile, options.language);
  const role = options.role?.trim() || pickBestRole(lead);
  const primaryStack = dmProfile.primaryStack?.trim() || cvProfile.skills.core[0]?.name || 'software development';
  const otherSkills = selectAdditionalSkills(lead, cvProfile, primaryStack);
  const otherSkillText = otherSkills.join(', ');
  const stackPhraseId = otherSkillText
    ? `pengalaman utama di ${primaryStack} (serta ${otherSkillText})`
    : `pengalaman utama di ${primaryStack}`;
  const stackPhraseEn = otherSkillText
    ? `primarily working with ${primaryStack} (as well as ${otherSkillText})`
    : `primarily working with ${primaryStack}`;
  const educationId = dmProfile.educationLineId?.trim() || `lulusan ${cvProfile.education.degree}`;
  const educationEn = dmProfile.educationLine?.trim() || `${cvProfile.education.degree} (${cvProfile.education.status})`;
  const expId = dmProfile.experienceSummaryId?.trim() || `pengalaman ${cvProfile.experience.summary}`;
  const expEn = dmProfile.experienceSummary?.trim() || cvProfile.experience.summary;
  const locationId = dmProfile.locationLabelId?.trim() || cvProfile.location.homeCity;
  const focusSnippet = extractJobFocusSnippet(lead);
  const personalizedAngle = pickPersonalizedAngle(lead, dmProfile, language);
  const companyPhraseId = lead.companyText ? ` di ${lead.companyText}` : '';
  const companyPhraseEn = lead.companyText ? ` at ${lead.companyText}` : '';
  const combined = `${lead.rawText}\n${lead.threadParts.join('\n')}`;
  const asksSalary = /\b(?:expected\s+salary|salary\s+expectation|ekspektasi\s+gaji)\b/i.test(combined);
  const asksPortfolio = /\b(?:portfolio|portofolio)\b/i.test(combined);
  const mentionsGpa = lead.gpaMin !== null && lead.gpaStatus === 'clears';
  const isRemote = lead.workMode === 'Remote' || lead.locationTier === 'remote';
  const isHomeOrEastJava = lead.locationTier === 'home' || lead.locationTier === 'east-java';

  const subject = resolveEmailSubject(lead, role, dmProfile.fullName, language, dmProfile);

  const linkLines: string[] = [];
  if (dmProfile.cvUrl.trim()) {
    linkLines.push(`- CV: ${dmProfile.cvUrl.trim()}`);
  } else {
    linkLines.push(language === 'id' ? '- CV: [terlampir / link Google Drive CV]' : '- CV: [attached / CV link]');
  }
  if (dmProfile.linkedinUrl) linkLines.push(`- LinkedIn: ${dmProfile.linkedinUrl}`);
  if (dmProfile.githubUrl) linkLines.push(`- GitHub: ${dmProfile.githubUrl}`);
  if (dmProfile.portfolioUrl.trim()) {
    linkLines.push(`- Portfolio: ${dmProfile.portfolioUrl.trim()}`);
  } else if (asksPortfolio) {
    linkLines.push(language === 'id' ? '- Portfolio: [link portfolio]' : '- Portfolio: [portfolio link]');
  }

  if (language === 'id') {
    const emailFocusId = focusSnippet ? ` Saya sangat tertarik karena peran ini mencakup ${focusSnippet}.` : '';
    const lines: string[] = [
      'Halo Tim Rekrutmen,',
      '',
      `Melalui email ini, saya bermaksud melamar posisi ${role}${companyPhraseId} berdasarkan postingan lowongan di Threads berikut: ${lead.url}.${emailFocusId}`,
      '',
      `Saya ${dmProfile.fullName}, ${educationId}${
        mentionsGpa ? ` dengan IPK ${cvProfile.education.gpa}/${cvProfile.education.gpaScale.toFixed(2)}` : ''
      }. Saya memiliki ${expId} dengan ${stackPhraseId}.`,
    ];

    if (personalizedAngle) {
      lines.push(personalizedAngle);
    }

    if (isRemote || isHomeOrEastJava) {
      lines.push(
        isHomeOrEastJava
          ? `Saat ini saya berdomisili di ${locationId} sehingga siap bekerja di area sekitar.`
          : `Saat ini saya berdomisili di ${locationId} dan siap bekerja secara remote.`
      );
    }

    if (asksSalary) {
      lines.push('Ekspektasi gaji: [isi range kamu].');
    }

    lines.push(
      '',
      'Berikut tautan profil dan dokumen pendukung saya:',
      ...linkLines,
      '',
      'Besar harapan saya dapat berdiskusi lebih lanjut mengenai kesempatan ini. Terima kasih atas waktu dan perhatiannya.',
      '',
      'Salam hangat,',
      dmProfile.fullName,
      dmProfile.email
    );
    return { subject, body: lines.join('\n'), language, role };
  }

  const emailFocusEn = focusSnippet ? ` I was particularly drawn to the focus on ${focusSnippet}.` : '';
  const lines: string[] = [
    'Hello Hiring Team,',
    '',
    `I am writing to apply for the ${role} position${companyPhraseEn} from your Threads post: ${lead.url}.${emailFocusEn}`,
    '',
    `I am ${dmProfile.fullName}, ${educationEn}${
      mentionsGpa ? ` with a GPA of ${cvProfile.education.gpa}/${cvProfile.education.gpaScale.toFixed(2)}` : ''
    }. I have ${expEn}, ${stackPhraseEn}.`,
  ];

  if (personalizedAngle) {
    lines.push(personalizedAngle);
  }

  if (lead.englishFriendlyRemote) {
    lines.push(`I am comfortable collaborating remotely in English (${cvProfile.languages.english}).`);
  }

  if (asksSalary) {
    lines.push('Expected salary: [fill in your range].');
  }

  lines.push(
    '',
    'Here are my profile links and supporting documents:',
    ...linkLines,
    '',
    'I would welcome the opportunity to discuss how I can contribute to your team. Thank you for your time and consideration.',
    '',
    'Best regards,',
    dmProfile.fullName,
    dmProfile.email
  );
  return { subject, body: lines.join('\n'), language, role };
}

export interface LlmDraftResult {
  text: string | null;
  usedLlm: boolean;
  model: string | null;
  error: string | null;
}

function buildFactSheet(dmProfile: DmProfileConfig): string {
  if (dmProfile.cvFactSheet?.trim()) {
    return dmProfile.cvFactSheet.trim();
  }
  return [
    `Candidate headline: ${dmProfile.headline}`,
    dmProfile.locationLabel ? `Location: ${dmProfile.locationLabel}` : null,
    dmProfile.educationLine ? `Education: ${dmProfile.educationLine}` : null,
    dmProfile.experienceSummary ? `Experience: ${dmProfile.experienceSummary}` : null,
    dmProfile.primaryStack ? `Primary Stack: ${dmProfile.primaryStack}` : null,
    'DO NOT FABRICATE employers, degrees, certifications, years of experience, tools, or phone numbers.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function validateGeneratedDraft(
  text: string,
  checks: { requiredUrls: string[]; requiredEmail?: string }
): { ok: boolean; reason?: string } {
  const cleaned = text.trim();
  if (cleaned.length < 80) {
    return { ok: false, reason: 'LLM output was too short.' };
  }
  if (/\+62[\s-]?(?:\d[\s-]?){7,14}|\b08(?:\d[\s-]?){7,12}\b/.test(cleaned)) {
    return { ok: false, reason: 'LLM output included a phone number.' };
  }
  for (const url of checks.requiredUrls) {
    if (url && !cleaned.includes(url)) {
      return { ok: false, reason: `LLM omitted required link: ${url}` };
    }
  }
  if (checks.requiredEmail && !cleaned.toLowerCase().includes(checks.requiredEmail.toLowerCase())) {
    return { ok: false, reason: `LLM omitted email: ${checks.requiredEmail}` };
  }
  return { ok: true };
}

export async function generateDraftWithLlm(params: {
  kind: 'dm' | 'email';
  lead: LeadRecord;
  baseDraft: string;
  dmProfile: DmProfileConfig;
  language: DmLanguage;
  role: string;
}): Promise<LlmDraftResult> {
  const { kind, lead, baseDraft, dmProfile, language, role } = params;
  const fullThread = [lead.rawText, ...lead.threadParts].join('\n\n--- REPLY ---\n\n').slice(0, 4500);
  const langLabel =
    language === 'id'
      ? 'natural, polite Bahasa Indonesia (use "Halo kak" for DM or "Halo Tim Rekrutmen," for Email)'
      : 'concise, natural, recruiter-friendly English (no stiff corporate fluff)';

  const requiredUrls = [lead.url, dmProfile.linkedinUrl, dmProfile.githubUrl, dmProfile.cvUrl]
    .map((u) => u.trim())
    .filter(Boolean);
  if (dmProfile.portfolioUrl.trim()) requiredUrls.push(dmProfile.portfolioUrl.trim());

  const requiredLinksBlock = requiredUrls.map((u) => `- ${u}`).join('\n');
  const dmMax = dmProfile.draftPreferences?.dmMaxWords;
  const emailMax = dmProfile.draftPreferences?.emailMaxWords;
  const maxWords =
    kind === 'dm'
      ? typeof dmMax === 'number' && dmMax >= 40 && dmMax <= 600
        ? Math.round(dmMax)
        : 180
      : typeof emailMax === 'number' && emailMax >= 60 && emailMax <= 800
      ? Math.round(emailMax)
      : 260;
  const customToneNotes = dmProfile.draftPreferences?.customToneNotes?.trim();

  const prompt = [
    `Write a tailored job application ${kind === 'dm' ? 'Threads/Instagram DM' : 'email body (no Subject: header)'} in ${langLabel}.`,
    `Target role to apply for: ${role}.`,
    '',
    'GUARDRAILS:',
    '- Keep hard facts accurate to the Verified CV Fact Sheet — never fabricate employers, degrees, certs, years of professional experience, salary numbers, or claim production mastery of tools you haven\'t used professionally.',
    '- Keep EVERY required URL below EXACTLY verbatim in the final text:',
    requiredLinksBlock,
    `- Include email verbatim: ${dmProfile.email}`,
    '- Keep any unresolved placeholder like [isi range kamu] / [fill in your range] / [link portfolio] if present in the base draft.',
    '- NEVER include a phone number.',
    '',
    'VOICE & FREEDOM:',
    '- Write like a real person talking plainly to another developer — simple everyday words, natural contractions, no buzzwords or stiff essay lines.',
    '- You have creative freedom over structure and what you highlight: blend whatever mix of projects, work experience, tools, or background feels most relevant and natural for this specific post (no rigid template or forced single-project rule).',
    '- Let the CV link hold deep bullet lists when details don\'t add value here, and give brief concrete context where it actually helps connect to what the post is building.',
    '- Lead with confidence, never apologize for gaps or sound like a timid beginner. Never write self-disqualifying lines like "I don\'t have 3 years of experience", "I just started learning", or "I haven\'t done this professionally yet". State clearly what you HAVE built and worked on, and when a role leans into an adjacent tool or domain, frame your hands-on work and interest directly without overclaiming fake production years or titles.',
    '- Close lightly without pushing for a call/chat/meeting — just let them know you\'re reachable here or by email if they want to know more.',
    ...(customToneNotes ? [`- Additional user style/tone notes: ${customToneNotes}`] : []),
    `- Aim loosely around ${maxWords} words or fewer depending on how rich the post is (shorter is fine for brief posts, take a bit more room when it helps tell the story well). Output ONLY the final ${kind === 'dm' ? 'DM' : 'email body'} text with no commentary or markdown fences.`,
    '',
    '--- VERIFIED CV FACT SHEET ---',
    buildFactSheet(dmProfile),
    '',
    `Candidate contact: Name=${dmProfile.fullName}, Email=${dmProfile.email}`,
    '',
    '--- FULL THREAD POST (1/N) ---',
    fullThread,
    '',
    '--- BASE DETERMINISTIC DRAFT (for placeholders/structure reference) ---',
    baseDraft,
  ].join('\n');

  const provider = getDraftLlmProvider();
  try {
    let rawOutput = '';
    let model = '';

    if (provider === 'http' && isLlmEnabled()) {
      rawOutput = await runHttpLlmPrompt(prompt, 30_000);
      model = process.env.LLM_MODEL?.trim() || 'http-llm';
    } else {
      const res = await runOpenCodePrompt(prompt, { timeoutMs: 60_000 });
      rawOutput = res.text;
      model = res.model;
    }

    // Strip accidental surrounding code fences if model returned any
    const cleaned = rawOutput
      .replace(/^```[a-z]*\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();

    const check = validateGeneratedDraft(cleaned, {
      requiredUrls,
      requiredEmail: dmProfile.email,
    });
    if (!check.ok) {
      return {
        text: null,
        usedLlm: false,
        model,
        error: `Validation fallback: ${check.reason}`,
      };
    }

    return {
      text: cleaned,
      usedLlm: true,
      model,
      error: null,
    };
  } catch (err) {
    return {
      text: null,
      usedLlm: false,
      model: provider === 'opencode' ? getOpenCodeModel() : process.env.LLM_MODEL ?? null,
      error: (err as Error).message,
    };
  }
}

export async function polishDmWithLlm(
  baseDraft: string,
  lead: LeadRecord,
  _cvProfile: ProfileConfig,
  dmProfile: DmProfileConfig,
  language: DmLanguage
): Promise<string | null> {
  const res = await generateDraftWithLlm({
    kind: 'dm',
    lead,
    baseDraft,
    dmProfile,
    language,
    role: pickBestRole(lead),
  });
  return res.text;
}
