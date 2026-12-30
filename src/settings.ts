import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_OPENCODE_MODEL } from './llm.js';
import { validateRoleFamilies } from './shared/settings-validators.js';
import type {
  AccountsFileConfig,
  DmAnglePair,
  DmProfileConfig,
  DraftDefaultLanguage,
  LeadRecord,
  ProfileConfig,
  RoleFamily,
  ScoringConfig,
  SkillRule,
  SourceConfig,
  SourcesFileConfig,
} from './types.js';

export interface EnvSettingsView {
  llmProvider: 'opencode' | 'http';
  opencodeModel: string;
  llmEnabled: boolean;
  llmApiUrl: string;
  llmModel: string;
  hasApiKey: boolean;
  threadsHeadless: boolean;
}

export interface EnvSettingsPatch {
  llmProvider?: 'opencode' | 'http';
  opencodeModel?: string;
  llmEnabled?: boolean;
  llmApiUrl?: string;
  llmModel?: string;
  llmApiKey?: string;
  clearApiKey?: boolean;
  threadsHeadless?: boolean;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asFiniteNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

function asStringArray(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string') return null;
    const trimmed = item.trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

function validateRegexList(patterns: unknown, label: string, errors: string[]): string[] {
  if (!Array.isArray(patterns)) {
    errors.push(`${label} must be an array of regex strings.`);
    return [];
  }
  const out: string[] = [];
  for (let i = 0; i < patterns.length; i++) {
    const raw = patterns[i];
    if (typeof raw !== 'string' || !raw.trim()) {
      errors.push(`${label}[${i}] must be a non-empty regex string.`);
      continue;
    }
    try {
      new RegExp(raw, 'i');
      out.push(raw);
    } catch (err) {
      errors.push(`${label}[${i}] invalid regex "${raw}": ${(err as Error).message}`);
    }
  }
  return out;
}

function validateOptionalHttpUrl(raw: unknown, label: string, errors: string[]): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    errors.push(`${label} must be a string.`);
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/^https?:\/\/\S+$/i.test(trimmed)) {
    errors.push(`${label} must start with http:// or https:// (or be empty).`);
  }
  return trimmed;
}

export function loadExampleJson<T>(root: string, exampleFile: string): T {
  const filePath = path.join(root, 'config', exampleFile);
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

export function readEnvSettings(): EnvSettingsView {
  const rawProvider = process.env.LLM_PROVIDER?.trim().toLowerCase();
  return {
    llmProvider: rawProvider === 'http' ? 'http' : 'opencode',
    opencodeModel: process.env.OPENCODE_MODEL?.trim() || DEFAULT_OPENCODE_MODEL,
    llmEnabled: process.env.LLM_ENABLED?.trim().toLowerCase() === 'true',
    llmApiUrl: process.env.LLM_API_URL?.trim() || 'http://localhost:11434/v1/chat/completions',
    llmModel: process.env.LLM_MODEL?.trim() || 'qwen2.5:7b-instruct',
    hasApiKey: Boolean(process.env.LLM_API_KEY?.trim()),
    threadsHeadless: process.env.THREADS_HEADLESS?.trim().toLowerCase() === 'true',
  };
}

function formatEnvValue(value: string): string {
  if (/[\s#'"`]/.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}

/**
 * Updates targeted keys in `.env` while preserving comments, ordering, and unrelated keys.
 * Also applies updates to `process.env` immediately so changes hot-reload without restart.
 */
export function updateEnvFile(root: string, patch: EnvSettingsPatch): EnvSettingsView {
  const updates = new Map<string, string>();
  if (patch.llmProvider !== undefined) updates.set('LLM_PROVIDER', patch.llmProvider);
  if (patch.opencodeModel !== undefined) updates.set('OPENCODE_MODEL', patch.opencodeModel.trim());
  if (patch.llmEnabled !== undefined) updates.set('LLM_ENABLED', String(patch.llmEnabled));
  if (patch.llmApiUrl !== undefined) updates.set('LLM_API_URL', patch.llmApiUrl.trim());
  if (patch.llmModel !== undefined) updates.set('LLM_MODEL', patch.llmModel.trim());
  if (patch.threadsHeadless !== undefined) {
    updates.set('THREADS_HEADLESS', String(patch.threadsHeadless));
  }
  if (patch.clearApiKey) {
    updates.set('LLM_API_KEY', '');
  } else if (typeof patch.llmApiKey === 'string' && patch.llmApiKey.trim() !== '') {
    updates.set('LLM_API_KEY', patch.llmApiKey.trim());
  }

  const envPath = path.join(root, '.env');
  const existingLines = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
    : [];

  const seen = new Set<string>();
  const nextLines = existingLines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) return line;
    const key = line.slice(0, eqIndex).trim();
    if (!updates.has(key)) return line;
    seen.add(key);
    return `${key}=${formatEnvValue(updates.get(key) ?? '')}`;
  });

  // Remove trailing empty lines before appending missing keys to keep file tidy
  while (nextLines.length > 0 && nextLines[nextLines.length - 1] === '' && seen.size < updates.size) {
    nextLines.pop();
  }
  for (const [key, val] of updates.entries()) {
    if (!seen.has(key)) {
      nextLines.push(`${key}=${formatEnvValue(val)}`);
    }
  }

  fs.writeFileSync(envPath, nextLines.join('\n').replace(/\n+$/, '') + '\n', 'utf8');

  for (const [key, val] of updates.entries()) {
    process.env[key] = val;
  }

  const view = readEnvSettings();
  if (!patch.clearApiKey && !view.hasApiKey) {
    const fileHasKey = nextLines.some((l) => {
      const t = l.trim();
      if (!t.startsWith('LLM_API_KEY=')) return false;
      return t.slice('LLM_API_KEY='.length).replace(/^['"]|['"]$/g, '').trim().length > 0;
    });
    view.hasApiKey = fileHasKey;
  }
  return view;
}

export function validateSourcesConfig(input: unknown): ValidationResult<SourcesFileConfig> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['Expected a JSON object.'] };

  const lookbackDays = asFiniteNumber(input.lookbackDays);
  if (lookbackDays === null || lookbackDays < 1 || lookbackDays > 365) {
    errors.push('lookbackDays must be between 1 and 365.');
  }
  const maxScrollsPerSource = asFiniteNumber(input.maxScrollsPerSource);
  if (maxScrollsPerSource === null || maxScrollsPerSource < 1 || maxScrollsPerSource > 500) {
    errors.push('maxScrollsPerSource must be between 1 and 500.');
  }
  const maxThreadExpansionsPerRun = asFiniteNumber(input.maxThreadExpansionsPerRun);
  if (
    maxThreadExpansionsPerRun === null ||
    maxThreadExpansionsPerRun < 0 ||
    maxThreadExpansionsPerRun > 500
  ) {
    errors.push('maxThreadExpansionsPerRun must be between 0 and 500.');
  }
  const dedupeWindowDays = asFiniteNumber(input.dedupeWindowDays);
  if (dedupeWindowDays === null || dedupeWindowDays < 0 || dedupeWindowDays > 365) {
    errors.push('dedupeWindowDays must be between 0 and 365.');
  }

  const checkOptionalCap = (key: string, min: number, max: number): number | undefined => {
    const raw = input[key];
    if (raw === undefined || raw === null || raw === '') return undefined;
    const num = asFiniteNumber(raw);
    if (num === null || num < min || num > max) {
      errors.push(`${key} must be between ${min} and ${max}.`);
      return undefined;
    }
    return Math.round(num);
  };

  const maxPostsPerSource = checkOptionalCap('maxPostsPerSource', 0, 5000);
  const maxAcceptedPerSource = checkOptionalCap('maxAcceptedPerSource', 0, 2000);
  const maxPostsSinceLastAccepted = checkOptionalCap('maxPostsSinceLastAccepted', 0, 2000);
  const maxConsecutiveOldPosts = checkOptionalCap('maxConsecutiveOldPosts', 0, 500);
  const maxConsecutiveExistingPosts = checkOptionalCap('maxConsecutiveExistingPosts', 0, 500);

  if (!isRecord(input.pacing)) {
    errors.push('pacing object is required.');
  }
  const pacingObj = isRecord(input.pacing) ? input.pacing : {};
  const minDelayMs = asFiniteNumber(pacingObj.minDelayMs);
  const maxDelayMs = asFiniteNumber(pacingObj.maxDelayMs);
  const scrollWaitMs = asFiniteNumber(pacingObj.scrollWaitMs);
  const betweenSourcesMs = asFiniteNumber(pacingObj.betweenSourcesMs);
  if (minDelayMs === null || minDelayMs < 0 || minDelayMs > 60_000) {
    errors.push('pacing.minDelayMs must be between 0 and 60000.');
  }
  if (maxDelayMs === null || maxDelayMs < 0 || maxDelayMs > 120_000) {
    errors.push('pacing.maxDelayMs must be between 0 and 120000.');
  }
  if (minDelayMs !== null && maxDelayMs !== null && minDelayMs > maxDelayMs) {
    errors.push('pacing.minDelayMs cannot exceed pacing.maxDelayMs.');
  }
  if (scrollWaitMs === null || scrollWaitMs < 0 || scrollWaitMs > 60_000) {
    errors.push('pacing.scrollWaitMs must be between 0 and 60000.');
  }
  if (betweenSourcesMs === null || betweenSourcesMs < 0 || betweenSourcesMs > 120_000) {
    errors.push('pacing.betweenSourcesMs must be between 0 and 120000.');
  }

  const sources: SourceConfig[] = [];
  const seenIds = new Set<string>();
  if (!Array.isArray(input.sources)) {
    errors.push('sources must be an array.');
  } else {
    input.sources.forEach((s, i) => {
      if (!isRecord(s)) {
        errors.push(`sources[${i}] must be an object.`);
        return;
      }
      const id = typeof s.id === 'string' ? s.id.trim() : '';
      const type = s.type === 'tag' ? 'tag' : s.type === 'search' ? 'search' : null;
      const label = typeof s.label === 'string' ? s.label.trim() : '';
      const query = typeof s.query === 'string' ? s.query.trim() : '';
      if (!id) errors.push(`sources[${i}].id is required.`);
      else if (seenIds.has(id.toLowerCase())) errors.push(`Duplicate source id "${id}".`);
      seenIds.add(id.toLowerCase());
      if (!type) errors.push(`sources[${i}].type must be "search" or "tag".`);
      if (!label) errors.push(`sources[${i}].label is required.`);
      if (!query) errors.push(`sources[${i}].query is required.`);

      if (id && type && label && query) {
        const entry: SourceConfig = {
          id,
          type,
          label,
          query,
          enabled: Boolean(s.enabled),
        };
        if (typeof s.tagId === 'string' && s.tagId.trim()) entry.tagId = s.tagId.trim();
        if (typeof s.useAfterDate === 'boolean') entry.useAfterDate = s.useAfterDate;
        if (s.roleFamilies !== undefined) {
          const rf = validateRoleFamilies(s.roleFamilies, `sources[${i}].roleFamilies`);
          if (!rf.ok) errors.push(...rf.errors);
          else entry.roleFamilies = rf.value;
        }
        sources.push(entry);
      }
    });
  }

  if (errors.length > 0) return { ok: false, errors };
  const value: SourcesFileConfig = {
    lookbackDays: Math.round(lookbackDays!),
    maxScrollsPerSource: Math.round(maxScrollsPerSource!),
    maxThreadExpansionsPerRun: Math.round(maxThreadExpansionsPerRun!),
    dedupeWindowDays: Math.round(dedupeWindowDays!),
    pacing: {
      minDelayMs: Math.round(minDelayMs!),
      maxDelayMs: Math.round(maxDelayMs!),
      scrollWaitMs: Math.round(scrollWaitMs!),
      betweenSourcesMs: Math.round(betweenSourcesMs!),
    },
    sources,
  };
  if (maxPostsPerSource !== undefined) value.maxPostsPerSource = maxPostsPerSource;
  if (maxAcceptedPerSource !== undefined) value.maxAcceptedPerSource = maxAcceptedPerSource;
  if (maxPostsSinceLastAccepted !== undefined) {
    value.maxPostsSinceLastAccepted = maxPostsSinceLastAccepted;
  }
  if (maxConsecutiveOldPosts !== undefined) value.maxConsecutiveOldPosts = maxConsecutiveOldPosts;
  if (maxConsecutiveExistingPosts !== undefined) {
    value.maxConsecutiveExistingPosts = maxConsecutiveExistingPosts;
  }
  return { ok: true, value };
}

export function validateAccountsSettings(
  input: unknown,
  existingAccounts: AccountsFileConfig['accounts']
): ValidationResult<AccountsFileConfig> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['Expected a JSON object.'] };

  const lookbackDays = asFiniteNumber(input.lookbackDays);
  if (lookbackDays === null || lookbackDays < 1 || lookbackDays > 365) {
    errors.push('lookbackDays must be between 1 and 365.');
  }
  const maxScrollsPerAccount = asFiniteNumber(input.maxScrollsPerAccount);
  if (maxScrollsPerAccount === null || maxScrollsPerAccount < 1 || maxScrollsPerAccount > 500) {
    errors.push('maxScrollsPerAccount must be between 1 and 500.');
  }

  const checkOptionalCap = (key: string, min: number, max: number): number | undefined => {
    const raw = input[key];
    if (raw === undefined || raw === null || raw === '') return undefined;
    const num = asFiniteNumber(raw);
    if (num === null || num < min || num > max) {
      errors.push(`${key} must be between ${min} and ${max}.`);
      return undefined;
    }
    return Math.round(num);
  };

  const maxRootPostsPerAccount = checkOptionalCap('maxRootPostsPerAccount', 0, 5000);
  const maxAcceptedPerAccount = checkOptionalCap('maxAcceptedPerAccount', 0, 5000);
  const maxConsecutiveOldPosts = checkOptionalCap('maxConsecutiveOldPosts', 0, 500);
  const maxConsecutiveExistingPosts = checkOptionalCap('maxConsecutiveExistingPosts', 0, 500);

  if (!isRecord(input.discovery)) {
    errors.push('discovery object is required.');
  }
  const d = isRecord(input.discovery) ? input.discovery : {};
  const minFollowers = asFiniteNumber(d.minFollowers);
  const minJobPostRatio = asFiniteNumber(d.minJobPostRatio);
  const minSampledPosts = asFiniteNumber(d.minSampledPosts);
  const maxSamplePosts = asFiniteNumber(d.maxSamplePosts);
  const maxCandidatesPerRun = asFiniteNumber(d.maxCandidatesPerRun);
  const queries = asStringArray(d.queries);
  const hiringBioKeywords = asStringArray(d.hiringBioKeywords);

  if (minFollowers === null || minFollowers < 0 || minFollowers > 100_000_000) {
    errors.push('discovery.minFollowers must be between 0 and 100000000.');
  }
  if (minJobPostRatio === null || minJobPostRatio < 0 || minJobPostRatio > 1) {
    errors.push('discovery.minJobPostRatio must be between 0 and 1.');
  }
  if (minSampledPosts === null || minSampledPosts < 1 || minSampledPosts > 50) {
    errors.push('discovery.minSampledPosts must be between 1 and 50.');
  }
  if (maxSamplePosts === null || maxSamplePosts < 1 || maxSamplePosts > 100) {
    errors.push('discovery.maxSamplePosts must be between 1 and 100.');
  }
  if (minSampledPosts !== null && maxSamplePosts !== null && minSampledPosts > maxSamplePosts) {
    errors.push('discovery.minSampledPosts cannot exceed discovery.maxSamplePosts.');
  }
  if (maxCandidatesPerRun === null || maxCandidatesPerRun < 1 || maxCandidatesPerRun > 200) {
    errors.push('discovery.maxCandidatesPerRun must be between 1 and 200.');
  }
  if (!queries) errors.push('discovery.queries must be an array of strings.');
  if (!hiringBioKeywords) errors.push('discovery.hiringBioKeywords must be an array of strings.');

  if (errors.length > 0) return { ok: false, errors };

  const value: AccountsFileConfig = {
    lookbackDays: Math.round(lookbackDays!),
    maxScrollsPerAccount: Math.round(maxScrollsPerAccount!),
    discovery: {
      minFollowers: Math.round(minFollowers!),
      minJobPostRatio: Number(minJobPostRatio!.toFixed(3)),
      minSampledPosts: Math.round(minSampledPosts!),
      maxSamplePosts: Math.round(maxSamplePosts!),
      maxCandidatesPerRun: Math.round(maxCandidatesPerRun!),
      queries: queries!,
      hiringBioKeywords: hiringBioKeywords!,
    },
    accounts: existingAccounts,
  };
  if (maxRootPostsPerAccount !== undefined) value.maxRootPostsPerAccount = maxRootPostsPerAccount;
  if (maxAcceptedPerAccount !== undefined) value.maxAcceptedPerAccount = maxAcceptedPerAccount;
  if (maxConsecutiveOldPosts !== undefined) value.maxConsecutiveOldPosts = maxConsecutiveOldPosts;
  if (maxConsecutiveExistingPosts !== undefined) {
    value.maxConsecutiveExistingPosts = maxConsecutiveExistingPosts;
  }
  return { ok: true, value };
}

export function validateDmProfileConfig(input: unknown): ValidationResult<DmProfileConfig> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['Expected a JSON object.'] };

  const fullName = typeof input.fullName === 'string' ? input.fullName.trim() : '';
  if (!fullName) errors.push('fullName is required.');

  const email = typeof input.email === 'string' ? input.email.trim() : '';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push('email format is invalid.');
  }

  const linkedinUrl = validateOptionalHttpUrl(input.linkedinUrl, 'linkedinUrl', errors);
  const githubUrl = validateOptionalHttpUrl(input.githubUrl, 'githubUrl', errors);
  const cvUrl = validateOptionalHttpUrl(input.cvUrl, 'cvUrl', errors);
  const portfolioUrl = validateOptionalHttpUrl(input.portfolioUrl, 'portfolioUrl', errors);

  const headline = typeof input.headline === 'string' ? input.headline.trim() : '';

  const value: DmProfileConfig = {
    fullName,
    email,
    linkedinUrl,
    githubUrl,
    cvUrl,
    portfolioUrl,
    headline,
  };

  for (const key of [
    'locationLabel',
    'locationLabelId',
    'educationLine',
    'educationLineId',
    'experienceSummary',
    'experienceSummaryId',
    'primaryStack',
    'cvFactSheet',
  ] as const) {
    const raw = input[key];
    if (typeof raw === 'string' && raw.trim()) {
      value[key] = raw.trim();
    }
  }

  if (isRecord(input.angleHighlights)) {
    const cleanedAngles: NonNullable<DmProfileConfig['angleHighlights']> = {};
    for (const key of ['ai', 'mobile', 'backend', 'enterprise', 'web'] as const) {
      const pair = input.angleHighlights[key];
      if (!isRecord(pair)) continue;
      const idText = typeof pair.id === 'string' ? pair.id.trim() : '';
      const enText = typeof pair.en === 'string' ? pair.en.trim() : '';
      if (idText || enText) {
        cleanedAngles[key] = { id: idText, en: enText } satisfies DmAnglePair;
      }
    }
    if (Object.keys(cleanedAngles).length > 0) {
      value.angleHighlights = cleanedAngles;
    }
  }

  if (isRecord(input.draftPreferences)) {
    const dp = input.draftPreferences;
    const rawLang = dp.defaultLanguage;
    let defaultLanguage: DraftDefaultLanguage = 'auto';
    if (rawLang === 'id' || rawLang === 'en' || rawLang === 'auto') {
      defaultLanguage = rawLang;
    } else if (rawLang !== undefined) {
      errors.push('draftPreferences.defaultLanguage must be "auto", "id", or "en".');
    }

    const dmMaxWordsRaw =
      dp.dmMaxWords === undefined || dp.dmMaxWords === null || dp.dmMaxWords === ''
        ? 180
        : asFiniteNumber(dp.dmMaxWords);
    const emailMaxWordsRaw =
      dp.emailMaxWords === undefined || dp.emailMaxWords === null || dp.emailMaxWords === ''
        ? 260
        : asFiniteNumber(dp.emailMaxWords);

    if (dmMaxWordsRaw === null || dmMaxWordsRaw < 40 || dmMaxWordsRaw > 600) {
      errors.push('draftPreferences.dmMaxWords must be between 40 and 600.');
    }
    if (emailMaxWordsRaw === null || emailMaxWordsRaw < 60 || emailMaxWordsRaw > 800) {
      errors.push('draftPreferences.emailMaxWords must be between 60 and 800.');
    }

    value.draftPreferences = {
      defaultLanguage,
      dmMaxWords: dmMaxWordsRaw !== null ? Math.round(dmMaxWordsRaw) : 180,
      emailMaxWords: emailMaxWordsRaw !== null ? Math.round(emailMaxWordsRaw) : 260,
      customToneNotes: typeof dp.customToneNotes === 'string' ? dp.customToneNotes.trim() : '',
      emailSubjectTemplateId:
        typeof dp.emailSubjectTemplateId === 'string' ? dp.emailSubjectTemplateId.trim() : '',
      emailSubjectTemplateEn:
        typeof dp.emailSubjectTemplateEn === 'string' ? dp.emailSubjectTemplateEn.trim() : '',
    };
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value };
}

function validateSkillRuleArray(
  raw: unknown,
  label: string,
  errors: string[]
): SkillRule[] {
  if (!Array.isArray(raw)) {
    errors.push(`${label} must be an array.`);
    return [];
  }
  const out: SkillRule[] = [];
  raw.forEach((item, i) => {
    if (!isRecord(item)) {
      errors.push(`${label}[${i}] must be an object.`);
      return;
    }
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) errors.push(`${label}[${i}].name is required.`);
    const patterns = validateRegexList(item.patterns, `${label}[${i}].patterns`, errors);
    if (name && patterns.length > 0) {
      out.push({ name, patterns });
    } else if (name && patterns.length === 0) {
      errors.push(`${label}[${i}] ("${name}") must have at least one valid regex pattern.`);
    }
  });
  return out;
}

export function validateProfileConfig(input: unknown): ValidationResult<ProfileConfig> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['Expected a JSON object.'] };

  const loc = isRecord(input.location) ? input.location : {};
  const homeCity = typeof loc.homeCity === 'string' ? loc.homeCity.trim() : '';
  const preferredCities = asStringArray(loc.preferredCities);
  const domesticCities = asStringArray(loc.domesticCities);
  if (!homeCity) errors.push('location.homeCity is required.');
  if (!preferredCities) errors.push('location.preferredCities must be an array of strings.');
  if (!domesticCities) errors.push('location.domesticCities must be an array of strings.');

  const exp = isRecord(input.experience) ? input.experience : {};
  const yearsApproximate = asFiniteNumber(exp.yearsApproximate);
  const expSummary = typeof exp.summary === 'string' ? exp.summary.trim() : '';
  if (yearsApproximate === null || yearsApproximate < 0 || yearsApproximate > 60) {
    errors.push('experience.yearsApproximate must be between 0 and 60.');
  }
  if (!expSummary) errors.push('experience.summary is required.');

  const edu = isRecord(input.education) ? input.education : {};
  const degree = typeof edu.degree === 'string' ? edu.degree.trim() : '';
  const status = typeof edu.status === 'string' ? edu.status.trim() : '';
  const gpa = asFiniteNumber(edu.gpa);
  const gpaScale = asFiniteNumber(edu.gpaScale);
  if (!degree) errors.push('education.degree is required.');
  if (!status) errors.push('education.status is required.');
  if (gpa === null || gpa < 0) errors.push('education.gpa must be a non-negative number.');
  if (gpaScale === null || gpaScale <= 0) errors.push('education.gpaScale must be greater than 0.');
  if (gpa !== null && gpaScale !== null && gpa > gpaScale) {
    errors.push('education.gpa cannot exceed education.gpaScale.');
  }

  const langs = isRecord(input.languages) ? input.languages : {};
  const indonesian = typeof langs.indonesian === 'string' ? langs.indonesian.trim() : '';
  const english = typeof langs.english === 'string' ? langs.english.trim() : '';

  const skills = isRecord(input.skills) ? input.skills : {};
  const core = validateSkillRuleArray(skills.core, 'skills.core', errors);
  const secondary = validateSkillRuleArray(skills.secondary, 'skills.secondary', errors);
  const watchlistGaps = validateSkillRuleArray(skills.watchlistGaps, 'skills.watchlistGaps', errors);

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      location: {
        homeCity,
        preferredCities: preferredCities!,
        domesticCities: domesticCities!,
      },
      experience: {
        yearsApproximate: yearsApproximate!,
        summary: expSummary,
      },
      education: {
        degree,
        status,
        gpa: gpa!,
        gpaScale: gpaScale!,
      },
      languages: {
        indonesian,
        english,
      },
      skills: {
        core,
        secondary,
        watchlistGaps,
      },
    },
  };
}

export function validateScoringConfig(input: unknown): ValidationResult<ScoringConfig> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['Expected a JSON object.'] };

  const checkNumberMap = <K extends string>(
    objRaw: unknown,
    keys: readonly K[],
    prefix: string
  ): Record<K, number> => {
    const obj = isRecord(objRaw) ? objRaw : {};
    if (!isRecord(objRaw)) errors.push(`${prefix} object is required.`);
    const out = {} as Record<K, number>;
    for (const k of keys) {
      const val = asFiniteNumber(obj[k]);
      if (val === null) {
        errors.push(`${prefix}.${k} must be a finite number.`);
      } else {
        out[k] = val;
      }
    }
    return out;
  };

  const thresholds = checkNumberMap(
    input.thresholds,
    ['minPassPinScore', 'highPriorityPinScore', 'minPassCvScore'] as const,
    'thresholds'
  );
  for (const k of ['minPassPinScore', 'highPriorityPinScore', 'minPassCvScore'] as const) {
    if (thresholds[k] !== undefined && (thresholds[k] < 0 || thresholds[k] > 100)) {
      errors.push(`thresholds.${k} must be between 0 and 100.`);
    }
  }
  if (
    thresholds.minPassPinScore !== undefined &&
    thresholds.highPriorityPinScore !== undefined &&
    thresholds.highPriorityPinScore < thresholds.minPassPinScore
  ) {
    errors.push('thresholds.highPriorityPinScore cannot be lower than thresholds.minPassPinScore.');
  }
  const pinWeights = checkNumberMap(
    input.pinWeights,
    [
      'hiringIntent',
      'roleMatch',
      'fullStackWebBoost',
      'locationOrRemote',
      'applyChannel',
      'structuredDetails',
      'preferredTag',
      'nonDevRolePenalty',
    ] as const,
    'pinWeights'
  );
  for (const [k, v] of Object.entries(pinWeights)) {
    if (v < -100 || v > 100) {
      errors.push(`pinWeights.${k} must be between -100 and 100.`);
    }
  }
  const cvWeights = checkNumberMap(
    input.cvWeights,
    [
      'remoteBonus',
      'homeOrEastJavaBonus',
      'domesticIndonesiaBonus',
      'coreSkillPerHit',
      'coreSkillCap',
      'secondarySkillPerHit',
      'secondarySkillCap',
      'roleAffinityFullStackBackend',
      'roleAffinityOtherDev',
      'experienceFitBonus',
      'gpaClearBonus',
      'englishRemoteBonus',
    ] as const,
    'cvWeights'
  );
  for (const [k, v] of Object.entries(cvWeights)) {
    if (v < -100 || v > 100) {
      errors.push(`cvWeights.${k} must be between -100 and 100.`);
    }
  }

  const hiringIntentPatterns = validateRegexList(
    input.hiringIntentPatterns,
    'hiringIntentPatterns',
    errors
  );

  const negativeHardExclusions: ScoringConfig['negativeHardExclusions'] = [];
  const seenExclusionReasons = new Set<string>();
  if (!Array.isArray(input.negativeHardExclusions)) {
    errors.push('negativeHardExclusions must be an array.');
  } else {
    input.negativeHardExclusions.forEach((rule, i) => {
      if (!isRecord(rule)) {
        errors.push(`negativeHardExclusions[${i}] must be an object.`);
        return;
      }
      const reason = typeof rule.reason === 'string' ? rule.reason.trim() : '';
      if (!reason) errors.push(`negativeHardExclusions[${i}].reason is required.`);
      else if (seenExclusionReasons.has(reason.toLowerCase())) {
        errors.push(`Duplicate negativeHardExclusions reason "${reason}".`);
      }
      seenExclusionReasons.add(reason.toLowerCase());
      const patterns = validateRegexList(
        rule.patterns,
        `negativeHardExclusions[${i}].patterns`,
        errors
      );
      if (reason && patterns.length > 0) {
        negativeHardExclusions.push({ reason, patterns });
      }
    });
  }

  const roles: ScoringConfig['roles'] = [];
  const seenRoleIds = new Set<string>();
  if (!Array.isArray(input.roles)) {
    errors.push('roles must be an array.');
  } else {
    input.roles.forEach((role, i) => {
      if (!isRecord(role)) {
        errors.push(`roles[${i}] must be an object.`);
        return;
      }
      const id = typeof role.id === 'string' ? role.id.trim() : '';
      const label = typeof role.label === 'string' ? role.label.trim() : '';
      const category =
        role.category === 'dev' || role.category === 'eng' || role.category === 'non-dev'
          ? role.category
          : null;
      const priority =
        role.priority === 'boost' || role.priority === 'normal' || role.priority === 'penalty'
          ? role.priority
          : null;
      if (!id) errors.push(`roles[${i}].id is required.`);
      else if (seenRoleIds.has(id.toLowerCase())) errors.push(`Duplicate role id "${id}".`);
      seenRoleIds.add(id.toLowerCase());
      if (!label) errors.push(`roles[${i}].label is required.`);
      if (!category) errors.push(`roles[${i}].category must be dev | eng | non-dev.`);
      if (!priority) errors.push(`roles[${i}].priority must be boost | normal | penalty.`);
      const patterns = validateRegexList(role.patterns, `roles[${i}].patterns`, errors);
      let roleFamily: RoleFamily | undefined;
      if (role.roleFamily !== undefined) {
        const rf = validateRoleFamilies([role.roleFamily], `roles[${i}].roleFamily`);
        if (!rf.ok) errors.push(...rf.errors);
        else roleFamily = rf.value[0];
      }
      if (id && label && category && priority && patterns.length > 0) {
        roles.push({
          id,
          label,
          category,
          priority,
          patterns,
          ...(roleFamily ? { roleFamily } : {}),
        });
      }
    });
  }

  const rawPreferredTags = asStringArray(input.preferredTags);
  if (!rawPreferredTags) errors.push('preferredTags must be an array of strings.');
  const preferredTags = rawPreferredTags
    ? Array.from(new Set(rawPreferredTags.map((t) => t.toLowerCase())))
    : [];

  const ac = isRecord(input.applyChannelPatterns) ? input.applyChannelPatterns : {};
  if (!isRecord(input.applyChannelPatterns)) errors.push('applyChannelPatterns object is required.');
  const applyChannelPatterns = {
    dm: validateRegexList(ac.dm, 'applyChannelPatterns.dm', errors),
    form: validateRegexList(ac.form, 'applyChannelPatterns.form', errors),
    email: validateRegexList(ac.email, 'applyChannelPatterns.email', errors),
    ats: validateRegexList(ac.ats, 'applyChannelPatterns.ats', errors),
  };

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      thresholds,
      pinWeights,
      cvWeights,
      hiringIntentPatterns,
      negativeHardExclusions,
      roles,
      preferredTags: preferredTags!,
      applyChannelPatterns,
    },
  };
}

export function validateEnvPatch(input: unknown): ValidationResult<EnvSettingsPatch> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['Expected a JSON object.'] };

  const out: EnvSettingsPatch = {};
  if (input.llmProvider !== undefined) {
    if (input.llmProvider !== 'opencode' && input.llmProvider !== 'http') {
      errors.push('llmProvider must be "opencode" or "http".');
    } else {
      out.llmProvider = input.llmProvider;
    }
  }
  if (input.opencodeModel !== undefined) {
    if (typeof input.opencodeModel !== 'string' || !input.opencodeModel.trim()) {
      errors.push('opencodeModel must be a non-empty string.');
    } else {
      out.opencodeModel = input.opencodeModel.trim();
    }
  }
  if (input.llmEnabled !== undefined) {
    if (typeof input.llmEnabled !== 'boolean') errors.push('llmEnabled must be a boolean.');
    else out.llmEnabled = input.llmEnabled;
  }
  if (input.llmApiUrl !== undefined) {
    out.llmApiUrl = validateOptionalHttpUrl(input.llmApiUrl, 'llmApiUrl', errors);
  }
  if (input.llmModel !== undefined) {
    if (typeof input.llmModel !== 'string') errors.push('llmModel must be a string.');
    else out.llmModel = input.llmModel.trim();
  }
  if (input.llmApiKey !== undefined) {
    if (typeof input.llmApiKey !== 'string') errors.push('llmApiKey must be a string.');
    else out.llmApiKey = input.llmApiKey;
  }
  if (input.clearApiKey !== undefined) {
    if (typeof input.clearApiKey !== 'boolean') errors.push('clearApiKey must be a boolean.');
    else out.clearApiKey = input.clearApiKey;
  }
  if (input.threadsHeadless !== undefined) {
    if (typeof input.threadsHeadless !== 'boolean') {
      errors.push('threadsHeadless must be a boolean.');
    } else {
      out.threadsHeadless = input.threadsHeadless;
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: out };
}

export function buildSamplePreviewLead(profile: ProfileConfig): LeadRecord {
  const sampleSkills = profile.skills.core.map((s) => s.name).slice(0, 3);
  const stackLine = sampleSkills.length > 0 ? sampleSkills.join(', ') : 'TypeScript, Node.js, SQL';
  const now = new Date().toISOString();
  return {
    id: 0,
    url: 'https://www.threads.com/@sample_hiring/post/demo123',
    author: 'sample_hiring',
    tag: 'hiring',
    postedAt: now.slice(0, 10),
    rawText: `We are hiring a Full Stack Developer (Remote) to help build modern web applications and AI-powered automation tools.\nStack: ${stackLine}.\nDM your CV or email jobs@example-company.com with subject: [Position] - [Full Name]`,
    threadParts: [],
    links: [],
    mediaUrls: [],
    sourceIds: ['sample'],
    dataset: 'search',
    roles: ['Full Stack Developer', 'Backend Developer'],
    location: 'Remote',
    locationTier: 'remote',
    workMode: 'Remote',
    salaryText: null,
    experienceText: '1-2 years',
    experienceMinYears: 1,
    experienceGap: 'fit',
    educationText: null,
    gpaMin: null,
    gpaStatus: 'unknown',
    eligibilityText: null,
    seniorityText: null,
    companyText: 'Example Tech',
    applyMethods: ['DM', 'Email'],
    applyEmails: ['jobs@example-company.com'],
    emailSubjectHint: null,
    englishFriendlyRemote: true,
    coreSkills: sampleSkills,
    secondarySkills: profile.skills.secondary.map((s) => s.name).slice(0, 2),
    gapSkills: [],
    pinScore: 86,
    cvScore: 82,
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
    contentHash: 'sample',
    firstSeenRunId: null,
    lastSeenRunId: null,
    updatedInRunId: null,
    firstSeenAt: now,
    lastSeenAt: now,
    openedAt: null,
  };
}
