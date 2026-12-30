export interface WorkerEnv {
  DB: D1Database;
  CVS?: R2Bucket;
  AI: Ai;
  ASSETS: Fetcher;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  INGEST_API_TOKEN?: string;
  ADMIN_API_TOKEN?: string;
  ALLOW_PUBLIC_SIGNUP?: string;
  BYOK_ENCRYPTION_KEY?: string;
  WORKERS_AI_MODEL?: string;
}

export const AI_DAILY_LIMITS = {
  cv_parse: 2,
  draft_llm: 10,
} as const;

export const MAX_CV_BYTES = 5 * 1024 * 1024;
export const MAX_CV_TEXT_CHARS = 16_000;
export const RESCORE_BATCH_SIZE = 25;
