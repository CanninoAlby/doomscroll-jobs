import type { Page } from 'playwright';
import type { RawThreadPost, SourceConfig } from '@doomscroll/shared';

export interface FeedCardRaw {
  url: string;
  author: string;
  text: string;
  links: string[];
  postedAt: string | null;
}

export function buildSourceUrl(
  source: SourceConfig,
  lookbackDays: number,
  afterDateOverride?: string
): string {
  const base = 'https://www.threads.com/search';
  const params = new URLSearchParams();
  params.set('q', source.query);

  if (source.type === 'tag') {
    params.set('serp_type', 'tags');
    if (source.tagId) {
      params.set('tag_id', source.tagId);
    }
  } else {
    params.set('serp_type', 'default');
    if (source.useAfterDate) {
      const afterDate =
        afterDateOverride ||
        new Date(Date.now() - lookbackDays * 86_400_000).toISOString().slice(0, 10);
      params.set('after_date', afterDate);
    }
  }

  return `${base}?${params.toString()}`;
}

/**
 * Resilient semantic DOM extractor for Threads search/tag feeds.
 * NOTE: Live Threads DOM markup is UNVERIFIED offline.
 * Anchors on post permalink patterns `/@handle/post/<shortcode>` rather than brittle obfuscated CSS classes.
 * Use `npm run probe` after logging in to inspect actual matched containers.
 */
export async function extractFeedCards(page: Page): Promise<FeedCardRaw[]> {
  return page.evaluate(() => {
    const POST_HREF_RE = /\/@([^/?#]+)\/post\/([A-Za-z0-9_-]+)/;
    const seen = new Set<string>();
    const results: Array<{
      url: string;
      author: string;
      text: string;
      links: string[];
      postedAt: string | null;
    }> = [];

    const anchors = Array.from(document.querySelectorAll('a[href*="/post/"]'));

    for (const anchor of anchors) {
      const hrefAttr = anchor.getAttribute('href') ?? '';
      const match = hrefAttr.match(POST_HREF_RE);
      if (!match?.[1] || !match?.[2]) continue;

      const author = match[1];
      const shortcode = match[2];
      const canonical = `https://www.threads.com/@${author}/post/${shortcode}`;
      if (seen.has(canonical)) continue;

      // Walk up to a reasonable container representing one post card.
      let card: HTMLElement | null = anchor.parentElement;
      for (let depth = 0; depth < 9 && card; depth++) {
        const textLen = (card.innerText ?? '').trim().length;
        const distinctPostLinks = new Set(
          Array.from(card.querySelectorAll('a[href*="/post/"]'))
            .map((a) => (a.getAttribute('href') ?? '').match(POST_HREF_RE)?.[2])
            .filter(Boolean)
        );
        if (distinctPostLinks.size > 1) {
          card = card.firstElementChild === anchor ? card : card.parentElement;
          break;
        }
        if (textLen >= 50 && card.querySelector('time[datetime]')) {
          break;
        }
        if (textLen >= 180) {
          break;
        }
        card = card.parentElement;
      }

      if (!card) continue;
      const rawText = (card.innerText ?? '').trim();
      if (rawText.length < 25) continue;
      // Skip reply fragments / comment replies rendered inside search or tag feeds
      if (/\bReplying to\s+@/i.test(rawText.slice(0, 160))) continue;

      const timeEl = card.querySelector('time[datetime]');
      const postedAt = timeEl?.getAttribute('datetime') ?? null;

      const links = Array.from(card.querySelectorAll('a[href^="http"]'))
        .map((a) => a.getAttribute('href') ?? '')
        .map((href) => {
          if (!href) return '';
          // Unwrap Threads/Instagram link shim (`l.threads.com/?u=...` or `l.instagram.com/?u=...`) BEFORE filtering
          try {
            const u = new URL(href);
            if ((u.hostname.includes('l.threads.') || u.hostname.includes('l.instagram.')) && u.searchParams.has('u')) {
              return u.searchParams.get('u') ?? href;
            }
          } catch {
            // keep original
          }
          return href;
        })
        .filter((href) => {
          if (!href) return false;
          try {
            const u = new URL(href);
            if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
            const host = u.hostname.toLowerCase();
            if (
              host.includes('threads.com') ||
              host.includes('threads.net') ||
              host.includes('instagram.com') ||
              host.includes('meta.com') ||
              host.includes('facebook.com')
            ) {
              return false;
            }
            return true;
          } catch {
            return false;
          }
        });

      seen.add(canonical);
      results.push({
        url: canonical,
        author,
        text: rawText.replace(/\n{3,}/g, '\n\n').trim(),
        links: Array.from(new Set(links)),
        postedAt,
      });
    }

    return results;
  });
}

/**
 * Extracts continuation self-replies by the exact same author from a post detail page (e.g. 2/3, 3/3).
 */
export async function extractSelfReplyChain(
  page: Page,
  expectedAuthor: string
): Promise<{ parts: string[]; links: string[]; postedAt: string | null }> {
  return page.evaluate((authorLower) => {
    const POST_HREF_RE = /\/@([^/?#]+)\/post\/([A-Za-z0-9_-]+)/;
    const parts: string[] = [];
    const links: string[] = [];
    const seenCodes = new Set<string>();
    const seenTexts = new Set<string>();
    let firstPostedAt: string | null = null;

    const anchors = Array.from(document.querySelectorAll('a[href*="/post/"]'));
    for (const anchor of anchors) {
      const match = (anchor.getAttribute('href') ?? '').match(POST_HREF_RE);
      if (!match?.[1] || !match?.[2]) continue;
      if (match[1].toLowerCase() !== authorLower) continue;
      if (seenCodes.has(match[2])) continue;

      let card: HTMLElement | null = anchor.parentElement;
      for (let depth = 0; depth < 8 && card; depth++) {
        const distinct = new Set(
          Array.from(card.querySelectorAll('a[href*="/post/"]'))
            .map((a) => (a.getAttribute('href') ?? '').match(POST_HREF_RE)?.[2])
            .filter(Boolean)
        );
        if (distinct.size > 1) break;
        if ((card.innerText ?? '').trim().length >= 30 && card.querySelector('time[datetime]')) {
          break;
        }
        card = card.parentElement;
      }

      if (!card) continue;
      seenCodes.add(match[2]);
      const text = (card.innerText ?? '').replace(/\n{3,}/g, '\n\n').trim();
      if (text.length < 15) continue;

      const dedupeKey = text.slice(0, 120).toLowerCase();
      if (seenTexts.has(dedupeKey)) continue;
      seenTexts.add(dedupeKey);
      parts.push(text);

      if (!firstPostedAt) {
        const dt = card.querySelector('time[datetime]')?.getAttribute('datetime');
        if (dt) firstPostedAt = dt;
      }

      for (const a of Array.from(card.querySelectorAll('a[href^="http"]'))) {
        const href = a.getAttribute('href') ?? '';
        if (!href) continue;
        try {
          const u = new URL(href);
          if ((u.hostname.includes('l.threads.') || u.hostname.includes('l.instagram.')) && u.searchParams.has('u')) {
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
          // ignore malformed href
        }
      }
    }

    return {
      parts,
      links: Array.from(new Set(links)),
      postedAt: firstPostedAt,
    };
  }, expectedAuthor.toLowerCase());
}

export function normalizeToRawPost(
  card: FeedCardRaw,
  source: SourceConfig
): RawThreadPost {
  const hasThreadFraction = /\b1\s*\/\s*[2-9]\b/.test(card.text);
  return {
    url: card.url,
    author: card.author,
    text: card.text,
    threadParts: [],
    links: card.links,
    tag: source.type === 'tag' ? source.query : null,
    postedAt: card.postedAt,
    sourceId: source.id,
    hasThreadFraction,
  };
}
