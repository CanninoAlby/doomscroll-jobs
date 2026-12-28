export interface ParsedThreadEngagement {
  rawNumbers: string[];
  likes: string | null;
  replies: string | null;
  reposts: string | null;
  shares: string | null;
  /** True only when all 4 counters are present; order reflects Threads' standard action bar (Like/Reply/Repost/Share). */
  labeled: boolean;
}

export interface ParsedThreadChrome {
  cleanText: string;
  headerAuthor: string | null;
  headerTopic: string | null;
  postedRelative: string | null;
  isRelativeAge: boolean;
  threadPart: number | null;
  threadLength: number | null;
  hadTranslateLabel: boolean;
  engagement: ParsedThreadEngagement | null;
}

const REL_AGE_ONLY_RE =
  /^(?:\d+\s*(?:s|m|h|d|w|j|sec|secs|min|mins|hr|hrs|day|days|wk|wks|mo|yr|yrs|mnt|hari|mgg)|yesterday|kemarin)$/i;

const DATE_OR_REL_RE =
  /^(?:\d+\s*(?:s|m|h|d|w|j|sec|secs|min|mins|hr|hrs|day|days|wk|wks|mo|yr|yrs|mnt|hari|mgg)|yesterday|kemarin|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)$/i;

const TOPIC_LINE_RE = /^[A-Za-z0-9 &.+/\-#]+$/;

const TRANSLATE_LINE_RE =
  /^(?:translate|terjemahkan|see translation|lihat terjemahan)$/i;

const TRAILING_NUM_RE = /^\d+(?:[.,]\d+)?\s*[KMB]?$/i;

const INLINE_FRAC_RE = /^(\d{1,2})\s*\/\s*(\d{1,2})$/;

function isValidFraction(part: number, total: number): boolean {
  return (
    Number.isFinite(part) &&
    Number.isFinite(total) &&
    part >= 1 &&
    total >= 2 &&
    total <= 30 &&
    part <= total
  );
}

/**
 * Parses and strips Threads card UI chrome (header author/topic/relative age,
 * trailing "Translate", thread pagination badge `1 / 2`, and trailing action-bar
 * engagement counters) from raw scraped `innerText`.
 *
 * Non-destructive: callers keep `lead.rawText` intact and render `cleanText`.
 * Because Threads omits zero-count action buttons in `innerText`, engagement labels
 * (Like / Reply / Repost / Share) are only assigned when all 4 counters are present.
 */
export function parseThreadChrome(rawText: string, author?: string): ParsedThreadChrome {
  const original = rawText.trim();
  const empty: ParsedThreadChrome = {
    cleanText: original,
    headerAuthor: null,
    headerTopic: null,
    postedRelative: null,
    isRelativeAge: false,
    threadPart: null,
    threadLength: null,
    hadTranslateLabel: false,
    engagement: null,
  };
  if (!original) return empty;

  const lines = rawText.split(/\r?\n/);

  // Trim outer blank lines
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start]!.trim()) start++;
  while (end > start && !lines[end - 1]!.trim()) end--;

  const nextNonEmpty = (from: number): number => {
    let i = from;
    while (i < end && !lines[i]!.trim()) i++;
    return i;
  };
  const prevNonEmpty = (fromExclusive: number): number => {
    let i = fromExclusive - 1;
    while (i >= start && !lines[i]!.trim()) i--;
    return i;
  };

  let headerAuthor: string | null = null;
  let headerTopic: string | null = null;
  let postedRelative: string | null = null;
  let isRelativeAge = false;

  // --- Header chrome ---
  const authorNorm = (author ?? '').trim().replace(/^@+/, '').toLowerCase();
  const h0 = nextNonEmpty(start);
  if (h0 < end && authorNorm) {
    const t0 = lines[h0]!.trim();
    if (t0.replace(/^@+/, '').toLowerCase() === authorNorm) {
      headerAuthor = t0;
      start = h0 + 1;

      const h1 = nextNonEmpty(start);
      if (h1 < end) {
        const t1 = lines[h1]!.trim();
        if (DATE_OR_REL_RE.test(t1)) {
          postedRelative = t1;
          isRelativeAge = REL_AGE_ONLY_RE.test(t1);
          start = h1 + 1;
        } else {
          const h2 = nextNonEmpty(h1 + 1);
          if (h2 < end) {
            const t2 = lines[h2]!.trim();
            if (
              t1.length >= 2 &&
              t1.length <= 40 &&
              TOPIC_LINE_RE.test(t1) &&
              DATE_OR_REL_RE.test(t2)
            ) {
              headerTopic = t1;
              postedRelative = t2;
              isRelativeAge = REL_AGE_ONLY_RE.test(t2);
              start = h2 + 1;
            }
          }
        }
      }
    }
  }

  // --- Footer chrome (strictly backwards from end) ---
  let threadPart: number | null = null;
  let threadLength: number | null = null;
  let hadTranslateLabel = false;

  // 1) Collect trailing numeric tokens with their original indices
  const tailNumEntries: Array<{ idx: number; val: string }> = [];
  let cursor = end;
  while (cursor > start) {
    const p = prevNonEmpty(cursor);
    if (p < start) break;
    const val = lines[p]!.trim();
    if (TRAILING_NUM_RE.test(val)) {
      tailNumEntries.unshift({ idx: p, val });
      cursor = p;
    } else {
      break;
    }
  }

  let engagementNums: string[] = [];

  // 2) Check for split thread fraction (`1`, `/`, `2`) immediately preceding trailing numbers
  const beforeNums = prevNonEmpty(cursor);
  if (
    tailNumEntries.length >= 1 &&
    beforeNums >= start &&
    lines[beforeNums]!.trim() === '/'
  ) {
    const partIdx = prevNonEmpty(beforeNums);
    if (partIdx >= start) {
      const partVal = lines[partIdx]!.trim();
      const totalVal = tailNumEntries[0]!.val;
      if (/^\d{1,2}$/.test(partVal) && /^\d{1,2}$/.test(totalVal)) {
        const pNum = Number.parseInt(partVal, 10);
        const tNum = Number.parseInt(totalVal, 10);
        if (isValidFraction(pNum, tNum)) {
          threadPart = pNum;
          threadLength = tNum;
          end = partIdx;
          const rest = tailNumEntries.slice(1).map((e) => e.val);
          engagementNums = rest.length <= 4 ? rest : rest.slice(-4);
        }
      }
    }
  }

  // 3) Otherwise pop up to 4 trailing numbers and check for inline `1/2` fraction
  if (threadLength === null) {
    const engSlice =
      tailNumEntries.length <= 4 ? tailNumEntries : tailNumEntries.slice(-4);
    if (engSlice.length > 0) {
      engagementNums = engSlice.map((e) => e.val);
      end = engSlice[0]!.idx;
    }

    const beforeEng = prevNonEmpty(end);
    if (beforeEng >= start) {
      const fracMatch = lines[beforeEng]!.trim().match(INLINE_FRAC_RE);
      if (fracMatch?.[1] && fracMatch?.[2]) {
        const pNum = Number.parseInt(fracMatch[1], 10);
        const tNum = Number.parseInt(fracMatch[2], 10);
        if (isValidFraction(pNum, tNum)) {
          threadPart = pNum;
          threadLength = tNum;
          end = beforeEng;
        }
      }
    }
  }

  // 4) Strip trailing `Translate` / `Terjemahkan` line
  const lastBody = prevNonEmpty(end);
  if (lastBody >= start && TRANSLATE_LINE_RE.test(lines[lastBody]!.trim())) {
    hadTranslateLabel = true;
    end = lastBody;
  }

  // Trim remaining outer blank lines
  while (start < end && !lines[start]!.trim()) start++;
  while (end > start && !lines[end - 1]!.trim()) end--;

  const bodyLines = lines.slice(start, end);
  // Also handle rare inline trailing `  Translate` suffix at end of final line
  if (bodyLines.length > 0) {
    const lastIdx = bodyLines.length - 1;
    const cleanedLast = bodyLines[lastIdx]!.replace(
      /\s{2,}(?:translate|terjemahkan|see translation|lihat terjemahan)\s*$/i,
      ''
    );
    if (cleanedLast !== bodyLines[lastIdx]) {
      hadTranslateLabel = true;
      bodyLines[lastIdx] = cleanedLast;
    }
  }

  const cleanText = bodyLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  let engagement: ParsedThreadEngagement | null = null;
  if (engagementNums.length === 4) {
    engagement = {
      rawNumbers: engagementNums,
      likes: engagementNums[0]!,
      replies: engagementNums[1]!,
      reposts: engagementNums[2]!,
      shares: engagementNums[3]!,
      labeled: true,
    };
  } else if (engagementNums.length > 0) {
    engagement = {
      rawNumbers: engagementNums,
      likes: null,
      replies: null,
      reposts: null,
      shares: null,
      labeled: false,
    };
  }

  return {
    cleanText: cleanText || original,
    headerAuthor,
    headerTopic,
    postedRelative,
    isRelativeAge,
    threadPart,
    threadLength,
    hadTranslateLabel,
    engagement,
  };
}
