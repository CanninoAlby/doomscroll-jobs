import { validatePublicHttpsEndpoint } from './security.js';
import {
  ALL_ROLE_FAMILIES,
  type OnboardingProfilePayload,
  type RoleFamily,
  type SeniorityLevel,
  type WorkMode,
} from './types.js';

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

const ROLE_FAMILY_SET = new Set<string>(ALL_ROLE_FAMILIES);
const WORK_MODE_SET = new Set<string>(['Remote', 'Hybrid', 'WFO', 'Unknown']);
const SENIORITY_SET = new Set<string>(['intern', 'entry', 'mid', 'senior', 'lead', 'any']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asTrimmedString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback;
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

export function validateRoleFamilies(raw: unknown, label = 'roleFamilies'): ValidationResult<RoleFamily[]> {
  const arr = asStringArray(raw);
  if (!arr) return { ok: false, errors: [`${label} must be an array of strings.`] };
  const invalid = arr.filter((r) => !ROLE_FAMILY_SET.has(r));
  if (invalid.length > 0) {
    return {
      ok: false,
      errors: [`${label} contains unknown role family: ${invalid.join(', ')}.`],
    };
  }
  return { ok: true, value: Array.from(new Set(arr)) as RoleFamily[] };
}

export function validateOptionalHttpUrl(
  raw: unknown,
  label: string,
  errors: string[]
): string {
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

export function validateByokConfig(input: unknown): ValidationResult<{
  byokEnabled: boolean;
  byokApiUrl: string;
  byokModel: string;
  byokApiKey?: string;
  clearApiKey?: boolean;
  autoLlmDraft?: boolean;
}> {
  if (!isRecord(input)) return { ok: false, errors: ['Expected a JSON object.'] };
  const errors: string[] = [];
  const byokEnabled = Boolean(input.byokEnabled);
  const rawByokUrl = asTrimmedString(input.byokApiUrl);
  let byokApiUrl = '';
  if (rawByokUrl) {
    const urlCheck = validatePublicHttpsEndpoint(rawByokUrl);
    if (!urlCheck.ok) {
      errors.push(`byokApiUrl: ${urlCheck.error}`);
    } else {
      byokApiUrl = urlCheck.url;
    }
  }
  const byokModel = asTrimmedString(input.byokModel);
  const byokApiKey = typeof input.byokApiKey === 'string' ? input.byokApiKey.trim() : undefined;
  const clearApiKey = typeof input.clearApiKey === 'boolean' ? input.clearApiKey : undefined;
  const autoLlmDraft = typeof input.autoLlmDraft === 'boolean' ? input.autoLlmDraft : undefined;

  if (byokEnabled) {
    if (!byokApiUrl) errors.push('byokApiUrl is required when BYOK is enabled.');
    if (!byokModel) errors.push('byokModel is required when BYOK is enabled.');
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      byokEnabled,
      byokApiUrl,
      byokModel,
      ...(byokApiKey !== undefined ? { byokApiKey } : {}),
      ...(clearApiKey !== undefined ? { clearApiKey } : {}),
      ...(autoLlmDraft !== undefined ? { autoLlmDraft } : {}),
    },
  };
}

export function validateOnboardingProfile(input: unknown): ValidationResult<OnboardingProfilePayload> {
  if (!isRecord(input)) return { ok: false, errors: ['Expected a JSON object.'] };
  const errors: string[] = [];

  const rfRes = validateRoleFamilies(input.roleFamilies ?? [], 'roleFamilies');
  if (!rfRes.ok) errors.push(...rfRes.errors);
  const roleFamilies = rfRes.ok ? rfRes.value : [];
  if (roleFamilies.length === 0) {
    errors.push('Select at least one target role family.');
  }

  const targetRoles = asStringArray(input.targetRoles ?? []) ?? [];
  const rawWorkModes = asStringArray(input.preferredWorkModes ?? ['Remote']);
  if (!rawWorkModes) errors.push('preferredWorkModes must be an array.');
  const preferredWorkModes = (rawWorkModes ?? []).filter((m) => WORK_MODE_SET.has(m)) as WorkMode[];
  if (preferredWorkModes.length === 0) {
    errors.push('Select at least one preferred work mode (Remote, Hybrid, or WFO).');
  }

  const seniorityRaw = asTrimmedString(input.seniority, 'any');
  if (!SENIORITY_SET.has(seniorityRaw)) {
    errors.push('seniority must be one of intern, entry, mid, senior, lead, any.');
  }

  const defaultLangRaw = asTrimmedString(input.defaultLanguage, 'auto');
  if (defaultLangRaw !== 'auto' && defaultLangRaw !== 'id' && defaultLangRaw !== 'en') {
    errors.push('defaultLanguage must be auto, id, or en.');
  }

  const experienceYears = Number(input.experienceYears ?? 0);
  if (!Number.isFinite(experienceYears) || experienceYears < 0 || experienceYears > 60) {
    errors.push('experienceYears must be between 0 and 60.');
  }

  const educationGpa = Number(input.educationGpa ?? 0);
  const educationGpaScale = Number(input.educationGpaScale ?? 4.0);
  if (!Number.isFinite(educationGpa) || educationGpa < 0 || educationGpa > 10) {
    errors.push('educationGpa must be between 0 and 10.');
  }
  if (!Number.isFinite(educationGpaScale) || educationGpaScale <= 0 || educationGpaScale > 10) {
    errors.push('educationGpaScale must be greater than 0 and at most 10.');
  }

  const fullName = asTrimmedString(input.fullName);
  if (!fullName) errors.push('fullName is required.');

  const email = asTrimmedString(input.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push('email must be a valid email address.');
  }

  const linkedinUrl = validateOptionalHttpUrl(input.linkedinUrl, 'linkedinUrl', errors);
  const githubUrl = validateOptionalHttpUrl(input.githubUrl, 'githubUrl', errors);
  const portfolioUrl = validateOptionalHttpUrl(input.portfolioUrl, 'portfolioUrl', errors);
  const cvUrl = validateOptionalHttpUrl(input.cvUrl, 'cvUrl', errors);

  const preferredCities = asStringArray(input.preferredCities ?? []) ?? [];
  const domesticCities = asStringArray(input.domesticCities ?? ['indonesia']) ?? ['indonesia'];
  const coreSkills = asStringArray(input.coreSkills ?? []) ?? [];
  const secondarySkills = asStringArray(input.secondarySkills ?? []) ?? [];

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      roleFamilies,
      targetRoles: targetRoles.slice(0, 20),
      preferredWorkModes,
      seniority: seniorityRaw as SeniorityLevel,
      defaultLanguage: defaultLangRaw as OnboardingProfilePayload['defaultLanguage'],
      homeCity: asTrimmedString(input.homeCity),
      preferredCities: preferredCities.slice(0, 15),
      domesticCities: domesticCities.slice(0, 30),
      experienceYears: Math.round(experienceYears * 10) / 10,
      experienceSummary: asTrimmedString(input.experienceSummary).slice(0, 240),
      educationDegree: asTrimmedString(input.educationDegree).slice(0, 160),
      educationStatus: asTrimmedString(input.educationStatus).slice(0, 80),
      educationGpa,
      educationGpaScale,
      indonesianLevel: asTrimmedString(input.indonesianLevel, 'Native').slice(0, 80),
      englishLevel: asTrimmedString(input.englishLevel, 'Working proficiency').slice(0, 80),
      coreSkills: Array.from(new Set(coreSkills)).slice(0, 40),
      secondarySkills: Array.from(new Set(secondarySkills)).slice(0, 40),
      fullName: fullName.slice(0, 120),
      email,
      headline: asTrimmedString(input.headline).slice(0, 160),
      linkedinUrl,
      githubUrl,
      portfolioUrl,
      cvUrl,
      cvFactSheet: asTrimmedString(input.cvFactSheet).slice(0, 6000),
      ...(typeof input.customToneNotes === 'string'
        ? { customToneNotes: input.customToneNotes.trim().slice(0, 600) }
        : {}),
    },
  };
}
