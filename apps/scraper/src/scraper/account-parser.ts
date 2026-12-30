import type { Page } from 'playwright';
import type { AccountDiscoveryConfig } from '@doomscroll/shared';

export interface ProfileSnapshotRaw {
  handle: string;
  displayName: string;
  bio: string;
  followers: number | null;
  metaDescription: string;
  rootPosts: Array<{
    url: string;
    author: string;
    text: string;
    links: string[];
    mediaUrls: string[];
    postedAt: string | null;
  }>;
}

/**
 * Parses Threads follower counts in English or Indonesian formats:
 * - "7,095 followers" -> 7095
 * - "7.1K Followers" -> 7100
 * - "1.2M followers" -> 1200000
 * - "12,5 rb pengikut" -> 12500
 * - "1,4 jt pengikut" -> 1400000
 */
export function parseFollowerCount(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  const match = cleaned.match(
    /([\d.,]+)\s*(k|m|rb|ribu|jt|juta)?\s*(?:followers?|pengikut)\b/i
  );
  if (!match?.[1]) return null;

  const numStr = match[1];
  const suffix = (match[2] ?? '').toLowerCase();

  let value: number;
  if (suffix === 'k' || suffix === 'rb' || suffix === 'ribu') {
    value = Number.parseFloat(numStr.replace(',', '.')) * 1_000;
  } else if (suffix === 'm' || suffix === 'jt' || suffix === 'juta') {
    value = Number.parseFloat(numStr.replace(',', '.')) * 1_000_000;
  } else {
    // Plain integer count like "7,095" or "7.095"
    value = Number.parseInt(numStr.replace(/[.,]/g, ''), 10);
  }

  return Number.isFinite(value) ? Math.round(value) : null;
}

/**
 * Returns true for continuation parts of a multi-part thread (`2/2`, `2/3`, `3/4`, etc.),
 * keeping only root posts (`1/N` or standalone posts).
 */
export function isContinuationCard(text: string): boolean {
  if (/\bReplying to\s+@/i.test(text.slice(0, 160))) return true;
  // Matches Threads' standalone pagination badge (`2/2`, `2 / 3`, or newline-split `2\n/\n3`),
  // while avoiding false positives on DD/MM dates like "deadline 12/25" or "08/12".
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    const standalone = line.match(/^([2-9]|1\d)\s*\/\s*([2-9]|1\d)$/);
    if (standalone?.[1] && standalone?.[2]) {
      const part = Number.parseInt(standalone[1], 10);
      const total = Number.parseInt(standalone[2], 10);
      if (part >= 2 && part <= total && total <= 15) return true;
    }
  }
  const splitMatch = text.match(/(?:^|\n)([2-9]|1\d)\s*\n\/\n\s*([2-9]|1\d)(?:\n|$)/);
  if (splitMatch?.[1] && splitMatch?.[2]) {
    const part = Number.parseInt(splitMatch[1], 10);
    const total = Number.parseInt(splitMatch[2], 10);
    if (part >= 2 && part <= total && total <= 15) return true;
  }
  return false;
}

/**
 * Heuristic check for whether a post (or its preview) is a job opportunity post.
 * Used when scoring an account's recent post mix during discovery.
 */
export function looksLikeJobPost(text: string): boolean {
  return /\b(?:we(?:'|’)?re\s+hiring|we\s+are\s+hiring|hiring|urgent(?:ly)?\s+hiring|available\s+positions?|available\s+roles?|open\s+positions?|open\s+roles?|membuka\s+kesempatan|loker|lowongan|dibutuhkan|info\s*loker|kirim(?:kan)?\s+cv|send\s+(?:your\s+)?(?:cv|resume)|apply\s+(?:now|before|here|via)|full[\s-]?stack|backend\s+engineer|frontend\s+engineer|software\s+engineer|career\s+opportunities|join\s+our\s+team|paid\s+internship|fresh\s+graduates?\s+welcome)\b/i.test(
    text
  );
}

export function matchHiringKeyword(
  handle: string,
  displayName: string,
  bio: string,
  keywords: string[]
): string | null {
  const haystack = `${handle}\n${displayName}\n${bio}`.toLowerCase();
  for (const kw of keywords) {
    const needle = kw.toLowerCase().trim();
    if (!needle) continue;
    if (haystack.includes(needle)) return kw;
  }
  return null;
}

export function evaluateAccountCandidate(
  input: {
    handle: string;
    displayName: string;
    bio: string;
    followers: number | null;
    sampledPosts: Array<{ text: string }>;
  },
  config: AccountDiscoveryConfig
): {
  matchedKeyword: string | null;
  jobPosts: number;
  sampledCount: number;
  jobPostRatio: number;
  passedCriteria: boolean;
  rejectReason: string | null;
} {
  const matchedKeyword = matchHiringKeyword(
    input.handle,
    input.displayName,
    input.bio,
    config.hiringBioKeywords
  );
  const sampledCount = input.sampledPosts.length;
  const jobPosts = input.sampledPosts.filter((p) => looksLikeJobPost(p.text)).length;
  const jobPostRatio = sampledCount > 0 ? jobPosts / sampledCount : 0;

  if (input.followers === null || input.followers < config.minFollowers) {
    return {
      matchedKeyword,
      jobPosts,
      sampledCount,
      jobPostRatio,
      passedCriteria: false,
      rejectReason:
        input.followers === null
          ? 'followers-unknown'
          : `followers-below-${config.minFollowers} (${input.followers})`,
    };
  }
  if (!matchedKeyword) {
    return {
      matchedKeyword: null,
      jobPosts,
      sampledCount,
      jobPostRatio,
      passedCriteria: false,
      rejectReason: 'no-hiring-keyword-in-profile',
    };
  }
  if (sampledCount < config.minSampledPosts) {
    return {
      matchedKeyword,
      jobPosts,
      sampledCount,
      jobPostRatio,
      passedCriteria: false,
      rejectReason: `too-few-posts (${sampledCount}/${config.minSampledPosts})`,
    };
  }
  if (jobPostRatio < config.minJobPostRatio) {
    return {
      matchedKeyword,
      jobPosts,
      sampledCount,
      jobPostRatio,
      passedCriteria: false,
      rejectReason: `low-job-post-ratio (${Math.round(jobPostRatio * 100)}%)`,
    };
  }

  return {
    matchedKeyword,
    jobPosts,
    sampledCount,
    jobPostRatio,
    passedCriteria: true,
    rejectReason: null,
  };
}

/**
 * Extracts profile header metadata (displayName, bio, exact followers) and root posts
 * with attached poster image URLs from `https://www.threads.com/@<handle>`.
 */
export async function extractAccountProfile(
  page: Page,
  expectedHandle: string,
  maxPosts = 18
): Promise<ProfileSnapshotRaw> {
  const raw = await page.evaluate(
    ({ handleLower, limit }) => {
      const POST_HREF_RE = /\/@([^/?#]+)\/post\/([A-Za-z0-9_-]+)/;
      const metaDescription =
        document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '';

      const bodyLines = (document.body?.innerText ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      const followersIdx = bodyLines.findIndex((l) =>
        /[\d.,]+\s*(?:k|m|rb|ribu|jt|juta)?\s*(?:followers?|pengikut)\b/i.test(l)
      );
      const followersLine = followersIdx >= 0 ? bodyLines[followersIdx] ?? '' : '';

      let displayName = '';
      let bio = '';
      if (followersIdx > 0) {
        const headerLines = bodyLines
          .slice(0, followersIdx)
          .filter(
            (l) =>
              l.toLowerCase() !== handleLower &&
              l !== '+' &&
              !/^\+\d+$/.test(l) &&
              !/^https?:\/\//i.test(l) &&
              !/^[a-z0-9-]+\.[a-z]{2,}\//i.test(l)
          );
        displayName = headerLines[0] ?? '';
        bio = headerLines.slice(1).join(' | ').slice(0, 320);
      }

      const seenCodes = new Set<string>();
      const rootPosts: Array<{
        url: string;
        author: string;
        text: string;
        links: string[];
        mediaUrls: string[];
        postedAt: string | null;
      }> = [];

      const anchors = Array.from(document.querySelectorAll('a[href*="/post/"]'));
      for (const anchor of anchors) {
        const m = (anchor.getAttribute('href') ?? '').match(POST_HREF_RE);
        if (!m?.[1] || !m?.[2]) continue;
        if (m[1].toLowerCase() !== handleLower) continue;
        if (seenCodes.has(m[2])) continue;

        let card: HTMLElement | null = anchor.parentElement;
        for (let depth = 0; depth < 9 && card; depth++) {
          const distinctCodes = new Set(
            Array.from(card.querySelectorAll('a[href*="/post/"]'))
              .map((a) => (a.getAttribute('href') ?? '').match(POST_HREF_RE)?.[2])
              .filter(Boolean)
          );
          if (distinctCodes.size > 1) {
            card = card.firstElementChild === anchor ? card : card.parentElement;
            break;
          }
          if ((card.innerText ?? '').trim().length >= 40 && card.querySelector('time[datetime]')) {
            break;
          }
          card = card.parentElement;
        }
        if (!card) continue;

        const text = (card.innerText ?? '').replace(/\n{3,}/g, '\n\n').trim();
        if (text.length < 20) continue;

        // Skip continuation fragments inside profile feed (`2/2`, `2/3`, etc.) without dropping DD/MM dates
        if (/\bReplying to\s+@/i.test(text.slice(0, 160))) continue;
        let isCont = false;
        const cardLines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        for (const line of cardLines) {
          const sm = line.match(/^([2-9]|1\d)\s*\/\s*([2-9]|1\d)$/);
          if (sm?.[1] && sm?.[2]) {
            const p = Number.parseInt(sm[1], 10);
            const t = Number.parseInt(sm[2], 10);
            if (p >= 2 && p <= t && t <= 15) {
              isCont = true;
              break;
            }
          }
        }
        if (!isCont) {
          const splitM = text.match(/(?:^|\n)([2-9]|1\d)\s*\n\/\n\s*([2-9]|1\d)(?:\n|$)/);
          if (splitM?.[1] && splitM?.[2]) {
            const p = Number.parseInt(splitM[1], 10);
            const t = Number.parseInt(splitM[2], 10);
            if (p >= 2 && p <= t && t <= 15) isCont = true;
          }
        }
        if (isCont) continue;

        const postedAt = card.querySelector('time[datetime]')?.getAttribute('datetime') ?? null;

        const links = Array.from(card.querySelectorAll('a[href^="http"]'))
          .map((a) => a.getAttribute('href') ?? '')
          .map((href) => {
            try {
              const u = new URL(href);
              if (
                (u.hostname.includes('l.threads.') || u.hostname.includes('l.instagram.')) &&
                u.searchParams.has('u')
              ) {
                return u.searchParams.get('u') ?? href;
              }
              return href;
            } catch {
              return href;
            }
          })
          .filter((href) => {
            try {
              const h = new URL(href).hostname.toLowerCase();
              return (
                !h.includes('threads.com') &&
                !h.includes('threads.net') &&
                !h.includes('instagram.com') &&
                !h.includes('meta.com') &&
                !h.includes('facebook.com')
              );
            } catch {
              return false;
            }
          });

        const mediaUrls = Array.from(card.querySelectorAll('img[src]'))
          .filter((el) => {
            const img = el as {
              naturalWidth?: number;
              naturalHeight?: number;
              getBoundingClientRect: () => { width: number; height: number };
            };
            const rect = img.getBoundingClientRect();
            const w = img.naturalWidth || rect.width;
            const h = img.naturalHeight || rect.height;
            // Exclude small profile avatars/emojis/icons
            return w >= 180 && h >= 120;
          })
          .map((img) => img.getAttribute('src') ?? '')
          .filter((src) => src.startsWith('http'));

        seenCodes.add(m[2]);
        rootPosts.push({
          url: `https://www.threads.com/@${m[1]}/post/${m[2]}`,
          author: m[1],
          text,
          links: Array.from(new Set(links)),
          mediaUrls: Array.from(new Set(mediaUrls)),
          postedAt,
        });
        if (rootPosts.length >= limit) break;
      }

      return {
        displayName,
        bio,
        followersLine,
        metaDescription,
        rootPosts,
      };
    },
    { handleLower: expectedHandle.toLowerCase().replace(/^@+/, ''), limit: maxPosts }
  );

  const followers =
    parseFollowerCount(raw.followersLine) ?? parseFollowerCount(raw.metaDescription);

  return {
    handle: expectedHandle.toLowerCase().replace(/^@+/, ''),
    displayName: raw.displayName,
    bio: raw.bio,
    followers,
    metaDescription: raw.metaDescription,
    rootPosts: raw.rootPosts,
  };
}

/**
 * Extracts all continuation self-reply texts, external links, AND poster image URLs
 * from a post detail page (`1/N` -> `2/N`, `3/N`).
 */
export async function extractFullThreadWithMedia(
  page: Page,
  expectedAuthor: string
): Promise<{ parts: string[]; links: string[]; mediaUrls: string[]; postedAt: string | null }> {
  return page.evaluate((authorLower) => {
    const POST_HREF_RE = /\/@([^/?#]+)\/post\/([A-Za-z0-9_-]+)/;
    const parts: string[] = [];
    const links: string[] = [];
    const mediaUrls: string[] = [];
    const seenCodes = new Set<string>();
    const seenTexts = new Set<string>();
    let firstPostedAt: string | null = null;

    const anchors = Array.from(document.querySelectorAll('a[href*="/post/"]'));
    for (const anchor of anchors) {
      const m = (anchor.getAttribute('href') ?? '').match(POST_HREF_RE);
      if (!m?.[1] || !m?.[2]) continue;
      if (m[1].toLowerCase() !== authorLower) continue;
      if (seenCodes.has(m[2])) continue;

      let card: HTMLElement | null = anchor.parentElement;
      for (let depth = 0; depth < 8 && card; depth++) {
        const distinct = new Set(
          Array.from(card.querySelectorAll('a[href*="/post/"]'))
            .map((a) => (a.getAttribute('href') ?? '').match(POST_HREF_RE)?.[2])
            .filter(Boolean)
        );
        if (distinct.size > 1) break;
        if ((card.innerText ?? '').trim().length >= 25 && card.querySelector('time[datetime]')) {
          break;
        }
        card = card.parentElement;
      }
      if (!card) continue;

      seenCodes.add(m[2]);
      const text = (card.innerText ?? '').replace(/\n{3,}/g, '\n\n').trim();
      if (text.length >= 15) {
        const key = text.slice(0, 120).toLowerCase();
        if (!seenTexts.has(key)) {
          seenTexts.add(key);
          parts.push(text);
        }
      }

      if (!firstPostedAt) {
        const dt = card.querySelector('time[datetime]')?.getAttribute('datetime');
        if (dt) firstPostedAt = dt;
      }

      for (const a of Array.from(card.querySelectorAll('a[href^="http"]'))) {
        const href = a.getAttribute('href') ?? '';
        try {
          const u = new URL(href);
          if (
            (u.hostname.includes('l.threads.') || u.hostname.includes('l.instagram.')) &&
            u.searchParams.has('u')
          ) {
            const target = u.searchParams.get('u');
            if (target) links.push(target);
            continue;
          }
          if (
            !u.hostname.includes('threads.com') &&
            !u.hostname.includes('threads.net') &&
            !u.hostname.includes('instagram.com') &&
            !u.hostname.includes('meta.com')
          ) {
            links.push(href);
          }
        } catch {
          // ignore
        }
      }

      for (const el of Array.from(card.querySelectorAll('img[src]'))) {
        const img = el as {
          naturalWidth?: number;
          naturalHeight?: number;
          getBoundingClientRect: () => { width: number; height: number };
          getAttribute: (name: string) => string | null;
        };
        const rect = img.getBoundingClientRect();
        const w = img.naturalWidth || rect.width;
        const h = img.naturalHeight || rect.height;
        const src = img.getAttribute('src') ?? '';
        if (src.startsWith('http') && w >= 180 && h >= 120) {
          mediaUrls.push(src);
        }
      }
    }

    return {
      parts,
      links: Array.from(new Set(links)),
      mediaUrls: Array.from(new Set(mediaUrls)),
      postedAt: firstPostedAt,
    };
  }, expectedAuthor.toLowerCase().replace(/^@+/, ''));
}
