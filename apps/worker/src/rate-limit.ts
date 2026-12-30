export interface RateLimitResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
}

/**
 * Extracts Cloudflare's trusted client IP header, never falling back to spoofable x-forwarded-for.
 */
export function getTrustedClientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP')?.trim() || 'unknown';
}

/**
 * Atomic fixed-window rate limiter backed by D1 `api_rate_limits`.
 */
export async function checkApiRateLimit(
  db: D1Database,
  key: string,
  maxRequests: number,
  windowSeconds: number,
  nowMs = Date.now()
): Promise<RateLimitResult> {
  const windowMs = windowSeconds * 1000;
  const threshold = nowMs - windowMs;

  const row = await db
    .prepare(
      `INSERT INTO api_rate_limits (key, window_start, count)
       VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN api_rate_limits.window_start <= ? THEN 1 ELSE api_rate_limits.count + 1 END,
         window_start = CASE WHEN api_rate_limits.window_start <= ? THEN excluded.window_start ELSE api_rate_limits.window_start END
       RETURNING count, window_start`
    )
    .bind(key, nowMs, threshold, threshold)
    .first<{ count: number; window_start: number }>();

  const count = row?.count ?? 1;
  const windowStart = row?.window_start ?? nowMs;
  const remainingMs = Math.max(0, windowStart + windowMs - nowMs);
  return {
    allowed: count <= maxRequests,
    count,
    retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
  };
}
