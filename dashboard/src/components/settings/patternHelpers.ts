export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converts a plain human-readable keyword/alias (e.g. "Node.js", ".NET", "C#", "REST API")
 * into a safe case-insensitive regex pattern for scoring/extraction.
 */
export function keywordToPattern(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  const escaped = escapeRegex(trimmed).replace(/\s+/g, '\\s+');
  const prefix = /^\w/.test(trimmed) ? '\\b' : '(?<!\\w)';
  const suffix = /\w$/.test(trimmed) ? '\\b' : '(?!\\w)';
  return `${prefix}${escaped}${suffix}`;
}

export interface DecodedPattern {
  label: string;
  isRegex: boolean;
  raw: string;
  error: string | null;
}

export function validateRegexPattern(pattern: string): string | null {
  try {
    new RegExp(pattern, 'i');
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

/**
 * Decodes common word-boundary regex patterns into friendly keywords for display.
 * Complex regexes (lookarounds, alternations, groups, quantifiers) stay marked as `isRegex: true`
 * so they are never silently distorted or lost.
 */
export function decodePattern(pattern: string): DecodedPattern {
  const raw = pattern.trim();
  const error = validateRegexPattern(raw);
  if (error) {
    return { label: raw || '(empty)', isRegex: true, raw, error };
  }

  let body = raw;
  const hadPrefix = body.startsWith('\\b') || body.startsWith('(?<!\\w)');
  const hadSuffix = body.endsWith('\\b') || body.endsWith('(?!\\w)');

  if (body.startsWith('\\b')) body = body.slice(2);
  else if (body.startsWith('(?<!\\w)')) body = body.slice(8);

  if (body.endsWith('\\b')) body = body.slice(0, -2);
  else if (body.endsWith('(?!\\w)')) body = body.slice(0, -7);

  // Only decode simple literal expressions (plus \.?, [\s-]?, and \s+)
  const simplified = body
    .replace(/\\\.\?/g, '.')
    .replace(/\[\\s-\]\??/g, '-')
    .replace(/\\s\+/g, ' ')
    .replace(/\\([.*+?^${}()|[\]\\/#-])/g, '$1');

  const hasComplexSyntax = /(?<!\\)[()[\]{}|*+?^$]/.test(simplified);
  if (hadPrefix && hadSuffix && !hasComplexSyntax && simplified.length > 0 && simplified.length <= 60) {
    return {
      label: simplified,
      isRegex: false,
      raw,
      error: null,
    };
  }

  return {
    label: raw,
    isRegex: true,
    raw,
    error: null,
  };
}

export function testPatternsAgainstText(patterns: string[], sampleText: string): boolean {
  if (!sampleText.trim()) return false;
  for (const p of patterns) {
    if (!p.trim()) continue;
    try {
      if (new RegExp(p, 'i').test(sampleText)) return true;
    } catch {
      // skip invalid pattern during preview
    }
  }
  return false;
}
