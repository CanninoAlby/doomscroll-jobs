import {
  ALL_ROLE_FAMILIES,
  buildDraftPrompt,
  detectRoleFamilies,
  extractRawHttpUrls,
  validateGeneratedDraft,
  validatePublicHttpsEndpoint,
  type AiUsageSummary,
  type DmLanguage,
  type DmProfileConfig,
  type LeadRecord,
  type ParsedCvDraft,
  type RoleFamily,
} from '@doomscroll/shared';
import { decryptSecret } from './crypto.js';
import { AI_DAILY_LIMITS, type WorkerEnv } from './env.js';

const DEFAULT_AI_MODEL = '@cf/meta/llama-3.1-8b-instruct';
const MAX_BYOK_RESPONSE_BYTES = 256 * 1024;
const BYOK_TIMEOUT_MS = 15_000;

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('BYOK provider response exceeded maximum allowed size.');
    }
    chunks.push(value);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function getAiUsage(db: D1Database, userId: string): Promise<AiUsageSummary> {
  const dateUtc = todayUtc();
  const rows = await db
    .prepare('SELECT operation, count FROM user_ai_usage WHERE user_id = ? AND usage_date_utc = ?')
    .bind(userId, dateUtc)
    .all<{ operation: string; count: number }>();
  let cvParseUsed = 0;
  let draftLlmUsed = 0;
  for (const r of rows.results ?? []) {
    if (r.operation === 'cv_parse') cvParseUsed = r.count;
    if (r.operation === 'draft_llm') draftLlmUsed = r.count;
  }
  return {
    dateUtc,
    cvParseUsed,
    cvParseLimit: AI_DAILY_LIMITS.cv_parse,
    draftLlmUsed,
    draftLlmLimit: AI_DAILY_LIMITS.draft_llm,
  };
}

async function consumePlatformAiQuota(
  db: D1Database,
  userId: string,
  operation: keyof typeof AI_DAILY_LIMITS
): Promise<boolean> {
  const dateUtc = todayUtc();
  const limit = AI_DAILY_LIMITS[operation];
  // Atomic insert-or-increment gated by count < limit
  const res = await db
    .prepare(
      `INSERT INTO user_ai_usage (user_id, usage_date_utc, operation, count)
       VALUES (?, ?, ?, 1)
       ON CONFLICT(user_id, usage_date_utc, operation)
       DO UPDATE SET count = count + 1
       WHERE user_ai_usage.count < ?`
    )
    .bind(userId, dateUtc, operation, limit)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

interface ByokRow {
  byok_enabled: number;
  byok_api_url: string;
  byok_model: string;
  byok_api_key_enc: string | null;
}

async function callByokLlm(
  row: ByokRow,
  userId: string,
  env: WorkerEnv,
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  if (!row.byok_api_url || !row.byok_model) {
    throw new Error('BYOK endpoint or model is missing.');
  }
  const urlCheck = validatePublicHttpsEndpoint(row.byok_api_url);
  if (!urlCheck.ok) {
    throw new Error(`BYOK endpoint rejected: ${urlCheck.error}`);
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (row.byok_api_key_enc) {
    const keySeed = env.BYOK_ENCRYPTION_KEY?.trim();
    if (!keySeed) {
      throw new Error('BYOK_ENCRYPTION_KEY is not configured on this Worker.');
    }
    const apiKey = await decryptSecret(row.byok_api_key_enc, keySeed, userId);
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  }
  const res = await fetch(urlCheck.url, {
    method: 'POST',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(BYOK_TIMEOUT_MS),
    body: JSON.stringify({
      model: row.byok_model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
    }),
  });
  if (!res.ok) {
    throw new Error(`BYOK provider returned HTTP ${res.status}`);
  }
  const rawBody = await readBoundedText(res, MAX_BYOK_RESPONSE_BYTES);
  const data = JSON.parse(rawBody) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('BYOK provider returned empty content.');
  return text;
}

async function callWorkersAi(
  env: WorkerEnv,
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string; model: string }> {
  const model = env.WORKERS_AI_MODEL?.trim() || DEFAULT_AI_MODEL;
  const result = (await env.AI.run(model as keyof AiModels, {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  } as never)) as { response?: string } | string;
  const text = typeof result === 'string' ? result : result?.response ?? '';
  if (!text.trim()) throw new Error('Workers AI returned empty output.');
  return { text: text.trim(), model };
}

function emptyCvDraft(cvText: string, fallbackEmail: string, fallbackName: string, reason?: string): ParsedCvDraft {
  const emails = cvText.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? [];
  const linkedin = cvText.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[^\s)>\]]+/i)?.[0] ?? '';
  const github = cvText.match(/https?:\/\/(?:www\.)?github\.com\/[^\s)>\]]+/i)?.[0] ?? '';
  const detectedFamilies = detectRoleFamilies(cvText);
  return {
    fullName: fallbackName,
    email: emails[0] ?? fallbackEmail,
    headline: '',
    linkedinUrl: linkedin,
    githubUrl: github,
    portfolioUrl: '',
    homeCity: '',
    experienceYears: 0,
    experienceSummary: '',
    educationDegree: '',
    educationStatus: '',
    educationGpa: 0,
    englishLevel: 'Working proficiency',
    indonesianLevel: 'Native',
    roleFamilies: detectedFamilies.length > 0 ? detectedFamilies : [],
    targetRoles: [],
    coreSkills: [],
    secondarySkills: [],
    cvFactSheet: cvText.slice(0, 4000).trim(),
    usedAi: false,
    fallbackReason: reason ?? null,
  };
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function parseCvWithAi(
  env: WorkerEnv,
  userId: string,
  cvText: string,
  fallback: { email: string; name: string }
): Promise<ParsedCvDraft> {
  const base = emptyCvDraft(cvText, fallback.email, fallback.name);
  const trimmed = cvText.trim().slice(0, 12_000);
  if (trimmed.length < 30) {
    return { ...base, fallbackReason: 'Extracted CV text was too short for AI parsing.' };
  }

  const byok = await env.DB.prepare(
    'SELECT byok_enabled, byok_api_url, byok_model, byok_api_key_enc FROM user_settings WHERE user_id = ?'
  )
    .bind(userId)
    .first<ByokRow>();

  const systemPrompt =
    'Extract factual structured candidate profile data from the CV text. Return ONLY a single valid JSON object with no markdown fences and no invented facts.';
  const userPrompt = [
    `Allowed roleFamilies values: ${ALL_ROLE_FAMILIES.join(', ')}.`,
    'Return JSON with keys:',
    'fullName (string), email (string), headline (string), linkedinUrl (string), githubUrl (string), portfolioUrl (string),',
    'homeCity (string), experienceYears (number), experienceSummary (string), educationDegree (string), educationStatus (string),',
    'educationGpa (number, 0 if absent), englishLevel (string), indonesianLevel (string),',
    'roleFamilies (array of allowed strings), targetRoles (array of 1-5 job titles),',
    'coreSkills (array of up to 12 strings), secondarySkills (array of up to 8 strings),',
    'cvFactSheet (concise factual summary <= 1500 chars; never include phone numbers).',
    '',
    'CV TEXT:',
    trimmed,
  ].join('\n');

  let raw = '';
  try {
    if (byok?.byok_enabled === 1 && byok.byok_api_url && byok.byok_model) {
      raw = await callByokLlm(byok, userId, env, systemPrompt, userPrompt);
    } else {
      const allowed = await consumePlatformAiQuota(env.DB, userId, 'cv_parse');
      if (!allowed) {
        return {
          ...base,
          fallbackReason: `Daily CV parse quota reached (${AI_DAILY_LIMITS.cv_parse}/day). Please review and complete fields manually.`,
        };
      }
      const res = await callWorkersAi(env, systemPrompt, userPrompt);
      raw = res.text;
    }
  } catch (err) {
    return {
      ...base,
      fallbackReason: `AI parsing unavailable (${(err as Error).message}). Please review fields manually.`,
    };
  }

  const obj = extractFirstJsonObject(raw);
  if (!obj) {
    return { ...base, fallbackReason: 'AI returned non-JSON output. Please review fields manually.' };
  }

  const validFamilySet = new Set<string>(ALL_ROLE_FAMILIES);
  const str = (v: unknown, fb = ''): string => (typeof v === 'string' ? v.trim() : fb);
  const strArr = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()) : [];
  const num = (v: unknown, fb = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb);

  const aiFamilies = strArr(obj.roleFamilies).filter((f) => validFamilySet.has(f)) as RoleFamily[];
  const rawFactSheet = str(obj.cvFactSheet, base.cvFactSheet)
    .replace(/\+62[\s-]?(?:\d[\s-]?){7,14}|\b08(?:\d[\s-]?){7,12}\b/g, '[redacted]')
    .slice(0, 4000);

  return {
    fullName: str(obj.fullName, base.fullName),
    email: str(obj.email, base.email),
    headline: str(obj.headline, base.headline).slice(0, 160),
    linkedinUrl: str(obj.linkedinUrl, base.linkedinUrl),
    githubUrl: str(obj.githubUrl, base.githubUrl),
    portfolioUrl: str(obj.portfolioUrl, base.portfolioUrl),
    homeCity: str(obj.homeCity, base.homeCity),
    experienceYears: Math.max(0, Math.min(60, num(obj.experienceYears, base.experienceYears))),
    experienceSummary: str(obj.experienceSummary, base.experienceSummary).slice(0, 240),
    educationDegree: str(obj.educationDegree, base.educationDegree).slice(0, 160),
    educationStatus: str(obj.educationStatus, base.educationStatus).slice(0, 80),
    educationGpa: Math.max(0, Math.min(10, num(obj.educationGpa, base.educationGpa))),
    englishLevel: str(obj.englishLevel, base.englishLevel).slice(0, 80),
    indonesianLevel: str(obj.indonesianLevel, base.indonesianLevel).slice(0, 80),
    roleFamilies: aiFamilies.length > 0 ? aiFamilies : base.roleFamilies,
    targetRoles: strArr(obj.targetRoles).slice(0, 10),
    coreSkills: strArr(obj.coreSkills).slice(0, 20),
    secondarySkills: strArr(obj.secondarySkills).slice(0, 12),
    cvFactSheet: rawFactSheet,
    usedAi: true,
    fallbackReason: null,
  };
}

export async function generateCloudDraftWithAi(params: {
  env: WorkerEnv;
  userId: string;
  kind: 'dm' | 'email';
  lead: LeadRecord;
  baseDraft: string;
  dmProfile: DmProfileConfig;
  language: DmLanguage;
  role: string;
}): Promise<{ text: string | null; usedLlm: boolean; model: string | null; error: string | null }> {
  const { env, userId, kind, lead, baseDraft, dmProfile, language, role } = params;
  const { prompt, requiredUrls } = buildDraftPrompt({
    kind,
    lead,
    baseDraft,
    dmProfile,
    language,
    role,
  });

  const byok = await env.DB.prepare(
    'SELECT byok_enabled, byok_api_url, byok_model, byok_api_key_enc FROM user_settings WHERE user_id = ?'
  )
    .bind(userId)
    .first<ByokRow>();

  const systemPrompt =
    'Write concise, truthful, human-sounding job application outreach. Never fabricate facts or include phone numbers.';

  try {
    let rawOutput = '';
    let model = '';

    if (byok?.byok_enabled === 1 && byok.byok_api_url && byok.byok_model) {
      rawOutput = await callByokLlm(byok, userId, env, systemPrompt, prompt);
      model = `byok:${byok.byok_model}`;
    } else {
      const allowed = await consumePlatformAiQuota(env.DB, userId, 'draft_llm');
      if (!allowed) {
        return {
          text: null,
          usedLlm: false,
          model: null,
          error: `Daily AI draft quota reached (${AI_DAILY_LIMITS.draft_llm}/day). Returned deterministic template draft.`,
        };
      }
      const res = await callWorkersAi(env, systemPrompt, prompt);
      rawOutput = res.text;
      model = res.model;
    }

    const cleaned = rawOutput
      .replace(/^```[a-z]*\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();

    const allowedUrls = Array.from(
      new Set([
        ...requiredUrls,
        lead.url,
        ...lead.links,
        ...extractRawHttpUrls(baseDraft),
        ...extractRawHttpUrls([lead.rawText, ...lead.threadParts].join('\n')),
      ])
    );
    const check = validateGeneratedDraft(cleaned, {
      requiredUrls,
      requiredEmail: dmProfile.email || undefined,
      allowedUrls,
    });
    if (!check.ok) {
      return {
        text: null,
        usedLlm: false,
        model,
        error: `Validation fallback: ${check.reason}`,
      };
    }

    return { text: cleaned, usedLlm: true, model, error: null };
  } catch (err) {
    return {
      text: null,
      usedLlm: false,
      model: null,
      error: (err as Error).message,
    };
  }
}
