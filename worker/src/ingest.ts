import {
  canonicalizeThreadUrl,
  computeContentHashAsync,
  isDuplicateJobPost,
} from '../../src/shared/dedupe.js';
import { extractNeutralFields } from '../../src/shared/extractor.js';
import type {
  DatasetKind,
  IngestBatchRequest,
  IngestBatchResponse,
  RawThreadPost,
} from '../../src/shared/types.js';
import { constantTimeEquals } from './crypto.js';
import type { WorkerEnv } from './env.js';
import { parseJson } from './mappers.js';

function isValidPost(raw: unknown): raw is RawThreadPost {
  if (typeof raw !== 'object' || raw === null) return false;
  const p = raw as Record<string, unknown>;
  return (
    typeof p.url === 'string' &&
    p.url.trim().length > 0 &&
    typeof p.author === 'string' &&
    p.author.trim().length > 0 &&
    typeof p.text === 'string' &&
    Array.isArray(p.threadParts) &&
    Array.isArray(p.links)
  );
}

function mergeUniqueStrings(a: string[], b: string[]): string[] {
  return Array.from(new Set([...a, ...b].filter((s) => typeof s === 'string' && s.trim().length > 0)));
}

export async function handleIngestRequest(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  const expectedToken = env.INGEST_API_TOKEN?.trim();
  if (!expectedToken) {
    return Response.json(
      { ok: false, error: 'INGEST_API_TOKEN is not configured on this Worker.' },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get('Authorization') ?? '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer || !(await constantTimeEquals(bearer, expectedToken))) {
    return Response.json({ ok: false, error: 'Unauthorized ingest token.' }, { status: 401 });
  }

  let body: IngestBatchRequest;
  try {
    body = (await request.json()) as IngestBatchRequest;
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  const dataset: DatasetKind | null =
    body?.dataset === 'search' || body?.dataset === 'accounts' ? body.dataset : null;
  if (!dataset || !Array.isArray(body.posts) || body.posts.length > 100) {
    return Response.json(
      { ok: false, error: 'Expected { dataset: "search"|"accounts", posts: RawThreadPost[] (<=100) }.' },
      { status: 400 }
    );
  }

  const now = new Date().toISOString();
  const runMeta = body.run;
  const runInsert = await env.DB.prepare(
    `INSERT INTO ingest_runs (dataset, started_at, finished_at, status, sources_scanned, posts_seen, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      dataset,
      runMeta?.startedAt ?? now,
      runMeta?.finishedAt ?? now,
      runMeta?.status ?? 'completed',
      runMeta?.sourcesScanned ?? 0,
      body.posts.length,
      runMeta?.errorMessage ?? null
    )
    .run();

  const runId = Number(runInsert.meta?.last_row_id ?? 0);

  // Load recent posts within the SAME dataset for cross-author deduplication (isolated from other dataset)
  const recentRows = await env.DB.prepare(
    `SELECT id, author, raw_text, extracted_json
     FROM job_posts
     WHERE dataset = ?
     ORDER BY id DESC
     LIMIT 120`
  )
    .bind(dataset)
    .all<{ id: number; author: string; raw_text: string; extracted_json: string }>();

  const recentPool = (recentRows.results ?? []).map((r) => {
    const ext = parseJson<{ applyEmails?: string[]; links?: string[] }>(r.extracted_json, {});
    return {
      id: r.id,
      author: r.author,
      text: r.raw_text,
      applyEmails: ext.applyEmails ?? [],
      links: ext.links ?? [],
    };
  });

  let postsNew = 0;
  let postsUpdated = 0;
  let postsDeduped = 0;
  let postsSkipped = 0;

  for (const rawPost of body.posts) {
    if (!isValidPost(rawPost)) {
      postsSkipped++;
      continue;
    }

    const canonicalUrl = canonicalizeThreadUrl(rawPost.url);
    const cleanAuthor = rawPost.author.trim().replace(/^@+/, '');
    const combinedText = [rawPost.text, ...rawPost.threadParts].join('\n');
    const contentHash = await computeContentHashAsync(cleanAuthor, combinedText);
    const neutral = extractNeutralFields({ ...rawPost, author: cleanAuthor, dataset });

    const existing = await env.DB.prepare(
      `SELECT id, raw_text, thread_parts_json, links_json, media_urls_json, source_ids_json, content_hash, extracted_json
       FROM job_posts
       WHERE dataset = ? AND canonical_url = ?`
    )
      .bind(dataset, canonicalUrl)
      .first<{
        id: number;
        raw_text: string;
        thread_parts_json: string;
        links_json: string;
        media_urls_json: string;
        source_ids_json: string;
        content_hash: string;
        extracted_json: string;
      }>();

    if (existing) {
      const mergedThreads =
        rawPost.threadParts.length > parseJson<string[]>(existing.thread_parts_json, []).length
          ? rawPost.threadParts
          : parseJson<string[]>(existing.thread_parts_json, []);
      const mergedLinks = mergeUniqueStrings(parseJson<string[]>(existing.links_json, []), neutral.links);
      const mergedMedia = mergeUniqueStrings(
        parseJson<string[]>(existing.media_urls_json, []),
        rawPost.mediaUrls ?? []
      );
      const mergedSources = mergeUniqueStrings(
        parseJson<string[]>(existing.source_ids_json, []),
        rawPost.sourceId ? [rawPost.sourceId] : []
      );
      const contentChanged = existing.content_hash !== contentHash || rawPost.text.length > existing.raw_text.length;

      // Non-destructive merge: NEVER touches user_lead_state or deletes rows
      await env.DB.prepare(
        `UPDATE job_posts
         SET raw_text = ?,
             thread_parts_json = ?,
             links_json = ?,
             media_urls_json = ?,
             source_ids_json = ?,
             content_hash = ?,
             extracted_json = ?,
             last_seen_run_id = ?,
             updated_in_run_id = CASE WHEN ? = 1 THEN ? ELSE updated_in_run_id END,
             last_seen_at = ?
         WHERE id = ?`
      )
        .bind(
          rawPost.text.length >= existing.raw_text.length ? rawPost.text : existing.raw_text,
          JSON.stringify(mergedThreads),
          JSON.stringify(mergedLinks),
          JSON.stringify(mergedMedia),
          JSON.stringify(mergedSources),
          contentHash,
          JSON.stringify(neutral),
          runId,
          contentChanged ? 1 : 0,
          runId,
          now,
          existing.id
        )
        .run();

      postsUpdated++;
      continue;
    }

    // Same-dataset fingerprint / cross-author duplicate check
    const dupMatch = recentPool.find((candidate) =>
      isDuplicateJobPost(
        { author: cleanAuthor, text: combinedText, applyEmails: neutral.applyEmails, links: neutral.links },
        candidate
      )
    );
    if (dupMatch) {
      postsDeduped++;
      continue;
    }

    const inserted = await env.DB.prepare(
      `INSERT INTO job_posts (
         dataset, url, canonical_url, author, tag, posted_at, raw_text,
         thread_parts_json, links_json, media_urls_json, source_ids_json,
         content_hash, extracted_json, first_seen_run_id, last_seen_run_id,
         first_seen_at, last_seen_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        dataset,
        rawPost.url.trim(),
        canonicalUrl,
        cleanAuthor,
        rawPost.tag ?? null,
        rawPost.postedAt ?? null,
        rawPost.text,
        JSON.stringify(rawPost.threadParts),
        JSON.stringify(neutral.links),
        JSON.stringify(rawPost.mediaUrls ?? []),
        JSON.stringify(rawPost.sourceId ? [rawPost.sourceId] : []),
        contentHash,
        JSON.stringify(neutral),
        runId,
        runId,
        now,
        now
      )
      .run();

    recentPool.unshift({
      id: Number(inserted.meta?.last_row_id ?? 0),
      author: cleanAuthor,
      text: combinedText,
      applyEmails: neutral.applyEmails,
      links: neutral.links,
    });
    postsNew++;
  }

  await env.DB.prepare(
    `UPDATE ingest_runs
     SET posts_new = ?, posts_updated = ?, posts_deduped = ?
     WHERE id = ?`
  )
    .bind(postsNew, postsUpdated, postsDeduped, runId)
    .run();

  const response: IngestBatchResponse = {
    ok: true,
    runId,
    postsSeen: body.posts.length,
    postsNew,
    postsUpdated,
    postsDeduped,
    postsSkipped,
  };
  return Response.json(response);
}
