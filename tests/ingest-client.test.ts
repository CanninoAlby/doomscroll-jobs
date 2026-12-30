import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chunkPosts, pushIngestBatches } from '../apps/scraper/src/ingest-client.js';
import type { RawThreadPost } from '@doomscroll/shared';

function makePost(i: number): RawThreadPost {
  return {
    url: `https://www.threads.com/@board/post/${i}`,
    author: 'board',
    text: `Hiring Role ${i} Remote`,
    threadParts: [],
    links: [],
    tag: 'loker',
    postedAt: '2026-12-20',
    sourceId: 'search-remote',
    dataset: 'search',
  };
}

describe('Cloud ingest push client', () => {
  it('chunks posts deterministically by batchSize', () => {
    const posts = Array.from({ length: 53 }, (_, i) => makePost(i));
    const batches = chunkPosts(posts, 25);
    assert.equal(batches.length, 3);
    assert.equal(batches[0]?.length, 25);
    assert.equal(batches[1]?.length, 25);
    assert.equal(batches[2]?.length, 3);
  });

  it('retries transient 5xx responses and aggregates batch totals', async () => {
    const calls: Array<{ url: string; auth: string | null; count: number; hasRun: boolean }> = [];
    let failOnce = true;

    const mockFetch: typeof fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { posts: RawThreadPost[]; run?: unknown };
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        auth: headers.get('Authorization'),
        count: body.posts.length,
        hasRun: Boolean(body.run),
      });

      if (failOnce) {
        failOnce = false;
        return new Response('temporary error', { status: 503 });
      }

      return new Response(
        JSON.stringify({
          ok: true,
          runId: 7,
          postsSeen: body.posts.length,
          postsNew: body.posts.length,
          postsUpdated: 0,
          postsDeduped: 0,
          postsSkipped: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const succeededBatches: number[] = [];
    const result = await pushIngestBatches(
      'search',
      Array.from({ length: 30 }, (_, i) => makePost(i)),
      {
        ingestUrl: 'https://example.workers.dev/api/ingest',
        token: 'test-token',
        batchSize: 25,
        maxRetries: 2,
        fetchImpl: mockFetch,
        onBatchSuccess: (idx, batch) => {
          succeededBatches.push(idx * 100 + batch.length);
        },
      },
      {
        dataset: 'search',
        startedAt: '2026-12-20T00:00:00Z',
        finishedAt: '2026-12-20T00:01:00Z',
        status: 'completed',
        sourcesScanned: 2,
        postsSeen: 30,
      }
    );

    assert.equal(result.batchesSent, 2);
    assert.equal(result.postsNew, 30);
    assert.equal(result.lastRunId, 7);
    assert.equal(calls.length, 3);
    assert.equal(calls[0]?.auth, 'Bearer test-token');
    assert.equal(calls[0]?.hasRun, false);
    assert.equal(calls[2]?.hasRun, true);
    assert.deepEqual(succeededBatches, [25, 105]);
  });

  it('rejects missing token or invalid URL without calling fetch', async () => {
    let called = false;
    await assert.rejects(() =>
      pushIngestBatches('search', [makePost(1)], {
        ingestUrl: 'ftp://bad',
        token: 'abc',
        fetchImpl: async () => {
          called = true;
          return new Response('{}');
        },
      })
    );
    await assert.rejects(() =>
      pushIngestBatches('search', [makePost(1)], {
        ingestUrl: 'http://example.workers.dev/api/ingest',
        token: 'abc',
        fetchImpl: async () => {
          called = true;
          return new Response('{}');
        },
      })
    );
    await assert.rejects(() =>
      pushIngestBatches('search', [makePost(1)], {
        ingestUrl: 'https://example.workers.dev/api/ingest',
        token: '',
        fetchImpl: async () => {
          called = true;
          return new Response('{}');
        },
      })
    );
    assert.equal(called, false);
  });
});
