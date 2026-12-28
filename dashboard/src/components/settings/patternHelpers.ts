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

function unescapeSimple(s: string): string {
  return s
    .replace(/\\\.\?/g, '.')
    .replace(/\\s[\*\+]/g, ' ')
    .replace(/\[\\s-\]\??/g, '-')
    .replace(/\\([.*+?^${}()|[\]\\/#-])/g, '$1');
}

function isPlainLiteral(raw: string): boolean {
  // Check for unescaped regex metacharacters (ignore escaped literals, \.?, \s+, \s*, [\s-]?)
  const stripped = raw
    .replace(/\\\.\?/g, '')
    .replace(/\\s[\*\+]/g, '')
    .replace(/\[\\s-\]\??/g, '')
    .replace(/\\./g, '');
  return !/[()[\]{}|*+?^$]/.test(stripped);
}

/**
 * Decodes common word-boundary regex patterns into human-readable labels for display.
 * The underlying regex string in `raw` is always preserved verbatim when saving.
 */
export function decodePattern(pattern: string): DecodedPattern {
  const raw = pattern.trim();
  const error = validateRegexPattern(raw);
  if (error) {
    return { label: raw || '(empty)', isRegex: true, raw, error };
  }

  let body = raw;
  let hadPrefix = false;
  let hadSuffix = false;
  let notFollowing = '';

  if (body.startsWith('\\b')) {
    body = body.slice(2);
    hadPrefix = true;
  } else if (body.startsWith('(?<!\\w)')) {
    body = body.slice(7); // '(?<!\\w)'.length === 7
    hadPrefix = true;
  }

  // Handle negative lookahead suffix like \bjava\b(?!script)
  const negMatch = body.match(/^(.*)\\b\(\?!([a-z0-9_]+)\)$/i);
  if (negMatch?.[1] && negMatch[2]) {
    body = negMatch[1];
    notFollowing = negMatch[2];
    hadSuffix = true;
  } else if (body.endsWith('\\b')) {
    body = body.slice(0, -2);
    hadSuffix = true;
  } else if (body.endsWith('(?!\\w)')) {
    body = body.slice(0, -6); // '(?!\\w)'.length === 6
    hadSuffix = true;
  }

  // 1) Plain literal (handles C#, C++, .NET, Node.js, TypeScript, "(go", etc.)
  if (hadPrefix && isPlainLiteral(body)) {
    const label = unescapeSimple(body);
    if (label.length > 0 && label.length <= 60) {
      if (notFollowing) {
        return { label: `${label} (not ${label}${notFollowing})`, isRegex: false, raw, error: null };
      }
      if (!hadSuffix) {
        return { label: `${label}*`, isRegex: false, raw, error: null };
      }
      return { label, isRegex: false, raw, error: null };
    }
  }

  // 2) Simple optional plural like \bmicroservices?\b
  const pluralMatch = body.match(/^([a-z0-9._-]+)s\?$/i);
  if (hadPrefix && hadSuffix && pluralMatch?.[1] && isPlainLiteral(pluralMatch[1])) {
    return {
      label: `${unescapeSimple(pluralMatch[1])}(s)`,
      isRegex: false,
      raw,
      error: null,
    };
  }

  // 3) Simple optional non-capturing suffix like \bpostgre(?:sql)?\b, \breact(?:\.?js)?\b, \btailwind(?:\s*css)?\b
  const optSuffixMatch = body.match(/^([a-z0-9._\\-]+)\(\?:([^()|]+)\)\?$/i);
  if (hadPrefix && hadSuffix && optSuffixMatch?.[1] && optSuffixMatch[2]) {
    const base = optSuffixMatch[1];
    const ext = optSuffixMatch[2];
    if (isPlainLiteral(base) && isPlainLiteral(ext)) {
      const baseText = unescapeSimple(base);
      const extText = unescapeSimple(ext);
      const joiner = extText.startsWith(' ') || extText.startsWith('.') ? '' : '';
      return {
        label: `${baseText} / ${baseText}${joiner}${extText}`,
        isRegex: false,
        raw,
        error: null,
      };
    }
  }

  // 4) Optional middle + optional plural like \brest(?:ful)?\s*api(?:s)?\b
  const humanised = body
    .replace(/\(\?:([^()|]+)\)\?/g, '($1)')
    .replace(/\\s[\*\+]/g, ' ')
    .replace(/\[\\s-\]\??/g, '-')
    .replace(/\\\.\?/g, '.')
    .replace(/\\([.*+?^${}()|[\]\\/#-])/g, '$1');

  if (hadPrefix && hadSuffix && !/[[\]{}|*+^$\\]/.test(humanised) && !/\(\?/.test(humanised) && humanised.length <= 50) {
    return {
      label: humanised,
      isRegex: false,
      raw,
      error: null,
    };
  }

  // 5) Simple alternation like \b(foo|bar)\b or \b(?:foo|bar)\b
  const altMatch = body.match(/^\(\?:([^()]+)\)$/);
  if (hadPrefix && hadSuffix && altMatch?.[1]) {
    const parts = altMatch[1].split('|').map((p) => p.trim());
    if (parts.length >= 2 && parts.length <= 5 && parts.every((p) => isPlainLiteral(p))) {
      return {
        label: parts.map(unescapeSimple).join(' / '),
        isRegex: false,
        raw,
        error: null,
      };
    }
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
