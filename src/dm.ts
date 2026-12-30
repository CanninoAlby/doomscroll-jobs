import fs from 'node:fs';
import path from 'node:path';
import {
  getDraftLlmProvider,
  getOpenCodeModel,
  runHttpLlmPrompt,
  runOpenCodePrompt,
} from './llm.js';
import {
  buildDraftPrompt,
  detectDraftWarnings,
  detectPostLanguage,
  extractJobFocusSnippet,
  generateDeterministicDm,
  generateDeterministicEmail,
  pickBestRole,
  validateGeneratedDraft,
} from './shared/dm.js';
import type {
  DmLanguage,
  DmProfileConfig,
  LeadRecord,
  ProfileConfig,
} from './types.js';

export {
  buildDraftPrompt,
  detectDraftWarnings,
  detectPostLanguage,
  extractJobFocusSnippet,
  generateDeterministicDm,
  generateDeterministicEmail,
  pickBestRole,
  validateGeneratedDraft,
};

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

export interface LlmDraftResult {
  text: string | null;
  usedLlm: boolean;
  model: string | null;
  error: string | null;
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
  const { prompt, requiredUrls } = buildDraftPrompt({
    kind,
    lead,
    baseDraft,
    dmProfile,
    language,
    role,
  });

  const provider = getDraftLlmProvider();
  try {
    let rawOutput = '';
    let model = '';

    if (provider === 'http') {
      rawOutput = await runHttpLlmPrompt(prompt, 30_000);
      model = process.env.LLM_MODEL?.trim() || 'http-llm';
    } else {
      const res = await runOpenCodePrompt(prompt, { timeoutMs: 60_000 });
      rawOutput = res.text;
      model = res.model;
    }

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
