import { spawn } from 'node:child_process';
import type { LlmEnrichment, RawThreadPost } from './types.js';

export const DEFAULT_OPENCODE_MODEL = 'opencode/deepseek-v4.1-flash-free';

export function isLlmEnabled(): boolean {
  return process.env.LLM_ENABLED?.toLowerCase() === 'true';
}

export function getOpenCodeModel(): string {
  return process.env.OPENCODE_MODEL?.trim() || DEFAULT_OPENCODE_MODEL;
}

export function getDraftLlmProvider(): 'opencode' | 'http' {
  const configured = process.env.LLM_PROVIDER?.trim().toLowerCase();
  if (configured === 'http') return 'http';
  return 'opencode';
}

/**
 * Invokes the local OpenCode CLI (`opencode run --archived --format json`) using stdin piping
 * so multi-line prompts never suffer Windows shell-escaping or command-length issues.
 */
export async function runOpenCodePrompt(
  prompt: string,
  options: { model?: string; timeoutMs?: number } = {}
): Promise<{ text: string; model: string }> {
  const model = options.model ?? getOpenCodeModel();
  const timeoutMs = options.timeoutMs ?? 45_000;
  const isWin = process.platform === 'win32';

  const cmd = isWin ? 'cmd.exe' : 'opencode';
  const args = isWin
    ? ['/d', '/s', '/c', 'opencode.cmd', 'run', '--archived', '-m', model, '--format', 'json']
    : ['run', '--archived', '-m', model, '--format', 'json'];

  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (isWin && child.pid) {
        spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
      } else {
        child.kill('SIGKILL');
      }
      reject(new Error(`OpenCode timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Failed to launch opencode CLI: ${err.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      const parts: string[] = [];
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const obj = JSON.parse(trimmed) as { type?: string; part?: { text?: string } };
          if (obj.type === 'text' && typeof obj.part?.text === 'string') {
            parts.push(obj.part.text);
          }
        } catch {
          // ignore non-JSON progress lines
        }
      }

      const text = parts.join('').trim();
      if (code !== 0 || !text) {
        reject(
          new Error(
            stderr.trim() ||
              `OpenCode exited with code ${code}${text ? '' : ' and empty text output'}`
          )
        );
        return;
      }

      resolve({ text, model });
    });

    child.stdin.write(prompt + '\n');
    child.stdin.end();
  });
}

export async function runHttpLlmPrompt(
  prompt: string,
  timeoutMs = 20_000,
  overrides?: { apiUrl?: string; model?: string; apiKey?: string }
): Promise<string> {
  const apiUrl = (overrides?.apiUrl ?? process.env.LLM_API_URL)?.trim();
  const model = (overrides?.model ?? process.env.LLM_MODEL)?.trim();
  const apiKey = (overrides?.apiKey ?? process.env.LLM_API_KEY)?.trim();
  if (!apiUrl || !model) {
    throw new Error('HTTP LLM requested but LLM_API_URL / LLM_MODEL is not set.');
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP LLM returned ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error('HTTP LLM returned empty response');
  return content;
}

export interface BatchClassifyInput {
  id: number;
  author: string;
  text: string;
}

export interface BatchClassifyResult {
  id: number;
  isJobPost: boolean;
  isTechRole: boolean;
  roles: string[];
  company: string | null;
  summary: string;
}

/**
 * Parses and strictly validates the JSON array returned by batch classification.
 * Only accepts entries whose `id` exists in `validIds`.
 */
export function parseBatchClassificationJson(
  raw: string,
  validIds: Set<number>
): BatchClassifyResult[] {
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match?.[0]) {
    throw new Error('LLM batch response did not contain a JSON array.');
  }
  const parsed = JSON.parse(match[0]) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('LLM batch JSON is not an array.');
  }

  const out: BatchClassifyResult[] = [];
  const seen = new Set<number>();
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = Number(obj.id);
    if (!Number.isInteger(id) || !validIds.has(id) || seen.has(id)) continue;
    seen.add(id);

    const isJobPost = Boolean(obj.isJobPost);
    const isTechRole = isJobPost && Boolean(obj.isTechRole);
    const roles = Array.isArray(obj.roles)
      ? Array.from(
          new Set(
            obj.roles
              .filter((r): r is string => typeof r === 'string')
              .map((r) => r.trim())
              .filter((r) => r.length > 0 && r.length <= 80)
          )
        ).slice(0, 10)
      : [];
    const company =
      typeof obj.company === 'string' && obj.company.trim().length > 0
        ? obj.company.trim().slice(0, 100)
        : null;
    const summary =
      typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 220) : '';

    out.push({ id, isJobPost, isTechRole, roles, company, summary });
  }
  return out;
}

/**
 * Classifies & extracts role names from a batch of unclassified Threads posts (text-only; posters ignored)
 * using the configured LLM provider (defaults to local free OpenCode CLI).
 */
export async function classifyPostsBatch(
  posts: BatchClassifyInput[],
  options: { timeoutMs?: number } = {}
): Promise<{ results: BatchClassifyResult[]; model: string }> {
  if (posts.length === 0) return { results: [], model: getOpenCodeModel() };

  const validIds = new Set(posts.map((p) => p.id));
  const compactItems = posts.map((p) => ({
    id: p.id,
    author: p.author,
    text: p.text.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 700),
  }));

  const prompt = [
    'You are classifying Indonesian/English Threads posts for a software developer job scraper.',
    'Ignore missing poster images — judge ONLY from the provided text.',
    'Return ONLY a valid JSON array (no markdown fences, no commentary) with one object per input id:',
    '{"id":number,"isJobPost":boolean,"isTechRole":boolean,"roles":string[],"company":string|null,"summary":string}',
    'Rules:',
    '- isJobPost=false for news, salary/UMP announcements, CPNS/government updates, promos, ads, memes, or career tips.',
    '- isTechRole=true ONLY if at least one role is software/web/mobile/backend/frontend/fullstack/DevOps/QA/security/data/AI/ML/IT engineering/IT support/ERP/technical business analyst.',
    '- roles: extract the actual job title(s) mentioned (even non-tech roles like "Kitchen Staff", "Procurement", "Accounting Staff"). Return [] only if no role name appears in the text.',
    '- company: hiring company name if stated, else null.',
    '- summary: short <= 12-word summary.',
    '',
    'POSTS:',
    JSON.stringify(compactItems),
  ].join('\n');

  const provider = getDraftLlmProvider();
  let rawText: string;
  let model = getOpenCodeModel();
  if (provider === 'http') {
    rawText = await runHttpLlmPrompt(prompt, options.timeoutMs ?? 45_000);
    model = process.env.LLM_MODEL?.trim() || 'http';
  } else {
    const res = await runOpenCodePrompt(prompt, { timeoutMs: options.timeoutMs ?? 90_000 });
    rawText = res.text;
    model = res.model;
  }

  return {
    results: parseBatchClassificationJson(rawText, validIds),
    model,
  };
}

/**
 * Optional pluggable OpenAI-compatible LLM pass for scrape-time extraction (disabled by default).
 * Does NOT send personal CV identifiers (phone/email/name).
 */
export async function enrichWithLlm(post: RawThreadPost): Promise<LlmEnrichment | null> {
  if (!isLlmEnabled()) return null;

  const combinedText = [post.text, ...post.threadParts].join('\n').slice(0, 4000);
  const prompt = [
    'Extract structured job metadata from this Threads post as strict JSON.',
    'Keys: company (string|null), roles (string[]), workMode ("Remote"|"Hybrid"|"WFO"|"Unknown"), location (string|null), salary (string|null), summary (1 concise sentence).',
    'Do not invent missing facts; use null if absent.',
    '',
    combinedText,
  ].join('\n');

  try {
    const content = await runHttpLlmPrompt(prompt);
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch?.[0]) return null;
    return JSON.parse(jsonMatch[0]) as LlmEnrichment;
  } catch {
    return null;
  }
}
