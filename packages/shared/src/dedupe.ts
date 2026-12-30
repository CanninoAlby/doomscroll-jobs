const GENERIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'yahoo.co.id',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'proton.me',
  'protonmail.com',
]);

const BOILERPLATE_WORDS = new Set([
  'the', 'and', 'for', 'with', 'are', 'you', 'our', 'your', 'this', 'that',
  'from', 'have', 'will', 'who', 'any', 'feel', 'free', 'share', 'thank',
  'thanks', 'hiring', 'currently', 'looking', 'position', 'positions',
  'following', 'interested', 'candidates', 'send', 'updated', 'resume',
  'email', 'apply', 'role', 'roles', 'job', 'vacancy', 'opportunity',
  'opportunities', 'threads', 'everyone', 'here', 'more', 'please', 'yang',
  'dan', 'untuk', 'dengan', 'bisa', 'jika', 'kami', 'saya', 'kirim', 'terima',
  'kasih', 'lowongan', 'loker', 'posisi', 'info', 'jakarta', 'bali', 'remote',
  'indonesia', 'work', 'full', 'time', 'hybrid', 'wfo', 'wfh',
]);

export function canonicalizeThreadUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return '';
    }
    url.hostname = url.hostname.replace(/^threads\.net$/i, 'www.threads.com');
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function normalizeTextForDedupe(text: string): string {
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/#\w+/g, ' ')
    .replace(/\b\d+\s*\/\s*\d+\b/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildContentHashInput(author: string, text: string): string {
  return `${author.toLowerCase().trim()}::${normalizeTextForDedupe(text)}`;
}

/**
 * Web Crypto-compatible SHA-256 content hash (works in Cloudflare Workers and Node 20+).
 */
export async function computeContentHashAsync(author: string, text: string): Promise<string> {
  const input = buildContentHashInput(author, text);
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);
}

export function tokenSet(text: string): Set<string> {
  const words = normalizeTextForDedupe(text)
    .split(' ')
    .filter((w) => w.length >= 3);
  return new Set(words);
}

function distinctiveTokenSet(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of tokenSet(text)) {
    if (!BOILERPLATE_WORDS.has(w) && !/^\d+$/.test(w)) {
      out.add(w);
    }
  }
  return out;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function overlapMetrics(a: Set<string>, b: Set<string>): {
  intersection: number;
  overlap: number;
  jaccard: number;
} {
  if (a.size === 0 || b.size === 0) {
    return { intersection: 0, overlap: 0, jaccard: 0 };
  }
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  const minSize = Math.min(a.size, b.size);
  const union = a.size + b.size - intersection;
  return {
    intersection,
    overlap: minSize === 0 ? 0 : intersection / minSize,
    jaccard: union === 0 ? 0 : intersection / union,
  };
}

function extractCorporateEmailDomains(emails: string[]): Set<string> {
  const domains = new Set<string>();
  for (const email of emails) {
    const cleaned = email.replace(/[\u200B-\u200D\uFEFF]/g, '').toLowerCase();
    const at = cleaned.lastIndexOf('@');
    if (at < 0) continue;
    const domain = cleaned.slice(at + 1).trim();
    if (domain && !GENERIC_EMAIL_DOMAINS.has(domain)) {
      domains.add(domain);
    }
  }
  return domains;
}

function hasSharedItem(a: Set<string>, b: Set<string>): boolean {
  for (const item of a) {
    if (b.has(item)) return true;
  }
  return false;
}

export function isNearDuplicate(
  authorA: string,
  textA: string,
  authorB: string,
  textB: string,
  threshold = 0.8
): boolean {
  if (authorA.toLowerCase().trim() !== authorB.toLowerCase().trim()) {
    return false;
  }
  const sim = jaccardSimilarity(tokenSet(textA), tokenSet(textB));
  return sim >= threshold;
}

/**
 * Detects whether two job posts from the SAME or DIFFERENT accounts are reposts
 * of the exact same opening — while avoiding false merges of distinct roles
 * posted by the same agency/recruiter.
 */
export function isDuplicateJobPost(
  a: { author: string; text: string; applyEmails?: string[]; links?: string[] },
  b: { author: string; text: string; applyEmails?: string[]; links?: string[] }
): boolean {
  const sameAuthor = a.author.toLowerCase().trim() === b.author.toLowerCase().trim();
  const tokA = tokenSet(a.text);
  const tokB = tokenSet(b.text);
  const full = overlapMetrics(tokA, tokB);

  if (sameAuthor) {
    return full.jaccard >= 0.78;
  }

  if (full.jaccard >= 0.72) {
    return true;
  }

  const distA = distinctiveTokenSet(a.text);
  const distB = distinctiveTokenSet(b.text);
  const dist = overlapMetrics(distA, distB);

  const domA = extractCorporateEmailDomains(a.applyEmails ?? []);
  const domB = extractCorporateEmailDomains(b.applyEmails ?? []);
  if (hasSharedItem(domA, domB) && dist.intersection >= 10 && dist.overlap >= 0.55) {
    return true;
  }

  if (dist.intersection >= 14 && dist.overlap >= 0.75 && dist.jaccard >= 0.5) {
    return true;
  }

  return false;
}
