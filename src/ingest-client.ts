import type {
  DatasetKind,
  IngestBatchRequest,
  IngestBatchResponse,
  IngestRunMetadata,
  LeadRecord,
  RawThreadPost,
} from './types.js';

export interface IngestClientOptions {
  ingestUrl: string;
  token: string;
  batchSize?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
}

export interface IngestAggregateResult {
  batchesSent: number;
  postsSeen: number;
  postsNew: number;
  postsUpdated: number;
  postsDeduped: number;
  postsSkipped: number;
  lastRunId: number | null;
}

export function leadRecordToRawPost(lead: LeadRecord): RawThreadPost {
  return {
    url: lead.url,
    author: lead.author,
    text: lead.rawText,
    threadParts: lead.threadParts,
    links: lead.links,
    mediaUrls: lead.mediaUrls,
    tag: lead.tag,
    postedAt: lead.postedAt,
    sourceId: lead.sourceIds[0] ?? 'local-push',
    dataset: lead.dataset,
  };
}

export function chunkPosts(posts: RawThreadPost[], batchSize = 25): RawThreadPost[][] {
  const safeSize = Math.max(1, Math.min(100, Math.floor(batchSize)));
  const out: RawThreadPost[][] = [];
  for (let i = 0; i < posts.length; i += safeSize) {
    out.push(posts.slice(i, i + safeSize));
  }
  return out;
}

export async function pushIngestBatches(
  dataset: DatasetKind,
  posts: RawThreadPost[],
  options: IngestClientOptions,
  runMeta?: IngestRunMetadata
): Promise<IngestAggregateResult> {
  const url = options.ingestUrl.trim();
  const token = options.token.trim();
  if (!/^https?:\/\/\S+$/i.test(url)) {
    throw new Error('CLOUD_INGEST_URL must be a valid http:// or https:// URL.');
  }
  if (!token) {
    throw new Error('CLOUD_INGEST_TOKEN is required to push to the cloud ingest API.');
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const maxRetries = options.maxRetries ?? 2;
  const batches = posts.length > 0 ? chunkPosts(posts, options.batchSize ?? 25) : [[]];

  const aggregate: IngestAggregateResult = {
    batchesSent: 0,
    postsSeen: 0,
    postsNew: 0,
    postsUpdated: 0,
    postsDeduped: 0,
    postsSkipped: 0,
    lastRunId: null,
  };

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i]!;
    const isLast = i === batches.length - 1;
    const payload: IngestBatchRequest = {
      dataset,
      posts: batch,
      ...(isLast && runMeta ? { run: { ...runMeta, postsSeen: posts.length } } : {}),
    };

    let attempt = 0;
    while (true) {
      attempt++;
      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const data = (await res.json()) as IngestBatchResponse;
        aggregate.batchesSent++;
        aggregate.postsSeen += data.postsSeen;
        aggregate.postsNew += data.postsNew;
        aggregate.postsUpdated += data.postsUpdated;
        aggregate.postsDeduped += data.postsDeduped;
        aggregate.postsSkipped += data.postsSkipped;
        aggregate.lastRunId = data.runId;
        break;
      }

      const body = await res.text().catch(() => '');
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt > maxRetries) {
        throw new Error(`Ingest batch ${i + 1}/${batches.length} failed with HTTP ${res.status}: ${body.slice(0, 300)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
  }

  return aggregate;
}
