import type { ReactNode } from 'react';

interface LinkedTextProps {
  text: string;
  /** Extracted full URLs from the lead, used to resolve Threads-truncated inline URLs (e.g. `forms.gle/tcavj…`). */
  knownLinks?: string[];
}

// Match either:
// 1. Email addresses
// 2. Full http(s):// or www. URLs
// 3. Bare domain + path URLs (e.g. `forms.gle/tcavj…`, `remoteworkjobs.ai/Job/j…`)
//    Requiring a known TLD + `/` avoids false positives like `Node.js` or `B.Tech`.
const COMMON_TLDS =
  'com|net|org|io|co|id|my|sg|in|uk|us|au|ca|de|fr|jp|kr|ph|vn|th|me|ly|gle|app|dev|site|ai|edu|gov|gg|cc|be|to|ee|so|link|xyz|info|biz|career|careers|jobs|tech|page|cloud|work|hr|cv|sh|tv|fm|gl';

const TOKEN_RE = new RegExp(
  [
    `([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,})`,
    `(https?:\\/\\/[^\\s<>"'\\]\\)]+)`,
    `(www\\.[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+[^\\s<>"'\\]\\)]*)`,
    `((?:[A-Za-z0-9-]+\\.)+(?:${COMMON_TLDS})\\/[^\\s<>"'\\]\\)]*)`,
  ].join('|'),
  'gi'
);

const TRAILING_PUNCT_RE = /[.,);:!?'"»”’]+$/;

function normalizeForPrefixMatch(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/(?:…|\.{3,})$/, '')
    .toLowerCase();
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveTruncatedLink(display: string, knownLinks: string[]): string | null {
  if (knownLinks.length === 0) return null;
  const prefix = normalizeForPrefixMatch(display);
  if (!prefix) return null;
  const matches = knownLinks.filter((candidate) =>
    normalizeForPrefixMatch(candidate).startsWith(prefix)
  );
  if (matches.length === 1 && isSafeHttpUrl(matches[0]!)) {
    return matches[0]!;
  }
  return null;
}

function resolveDirectLink(display: string): string | null {
  const withScheme = /^https?:\/\//i.test(display) ? display : `https://${display}`;
  return isSafeHttpUrl(withScheme) ? withScheme : null;
}

function splitTrailingPunct(token: string): { core: string; trailing: string } {
  const match = token.match(TRAILING_PUNCT_RE);
  if (!match) return { core: token, trailing: '' };
  // Preserve `...` truncation ellipsis as part of core; strip other trailing punctuation.
  const trailing = match[0];
  if (trailing === '...') return { core: token, trailing: '' };
  return { core: token.slice(0, -trailing.length), trailing };
}

function isValidTokenBoundary(text: string, startIndex: number): boolean {
  if (startIndex === 0) return true;
  const prev = text[startIndex - 1] ?? '';
  // Don't start matching a bare URL/email mid-word (e.g. inside `foo@bar.com` or `myhttps://`)
  return !/[A-Za-z0-9]/.test(prev);
}

/**
 * Renders plain text with inline URLs and emails highlighted.
 * - Full URLs open directly in a new tab.
 * - Threads-truncated URLs (ending in `…` or `...`) are resolved against `knownLinks`
 *   when uniquely matched; otherwise styled with a dotted underline and explanatory tooltip.
 * - Email addresses render as `mailto:` links styled in violet to match Email badges.
 */
export function LinkedText({ text, knownLinks = [] }: LinkedTextProps) {
  if (!text) return null;

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    const rawToken = match[0];
    if (!isValidTokenBoundary(text, start)) {
      continue;
    }

    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }

    const emailMatch = match[1];
    const { core, trailing } = splitTrailingPunct(rawToken);
    const key = `${start}-${core}`;

    if (emailMatch) {
      const emailCore = core;
      nodes.push(
        <a
          key={key}
          href={`mailto:${emailCore}`}
          onClick={(e) => e.stopPropagation()}
          className="text-violet-300 underline underline-offset-2 decoration-violet-400/50 hover:text-violet-200 hover:decoration-violet-300 break-all"
        >
          {emailCore}
        </a>
      );
    } else {
      const truncated = /(?:…|\.{3,})$/.test(core);
      if (truncated) {
        const resolved = resolveTruncatedLink(core, knownLinks);
        if (resolved) {
          nodes.push(
            <a
              key={key}
              href={resolved}
              target="_blank"
              rel="noopener noreferrer"
              title={`Resolved link: ${resolved}`}
              onClick={(e) => e.stopPropagation()}
              className="text-sky-400 underline underline-offset-2 decoration-sky-400/55 hover:text-sky-300 hover:decoration-sky-300 break-all"
            >
              {core}
            </a>
          );
        } else {
          nodes.push(
            <span
              key={key}
              title="Link truncated by Threads — open the original thread to visit the full URL"
              className="text-sky-300/95 underline decoration-dotted decoration-sky-400/60 underline-offset-2 break-all"
            >
              {core}
            </span>
          );
        }
      } else {
        const href = resolveDirectLink(core);
        if (href) {
          nodes.push(
            <a
              key={key}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={href}
              onClick={(e) => e.stopPropagation()}
              className="text-sky-400 underline underline-offset-2 decoration-sky-400/55 hover:text-sky-300 hover:decoration-sky-300 break-all"
            >
              {core}
            </a>
          );
        } else {
          nodes.push(core);
        }
      }
    }

    if (trailing) {
      nodes.push(trailing);
    }
    lastIndex = start + rawToken.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return <>{nodes}</>;
}
