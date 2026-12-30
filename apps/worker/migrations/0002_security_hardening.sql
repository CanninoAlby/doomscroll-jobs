-- Security hardening migration (idempotent, non-destructive)
-- Adds persistent Better Auth rate-limit storage and generic fixed-window API throttling.

CREATE TABLE IF NOT EXISTS "rateLimit" (
  "id" text NOT NULL PRIMARY KEY,
  "key" text NOT NULL UNIQUE,
  "count" integer NOT NULL,
  "lastRequest" integer NOT NULL
);

CREATE TABLE IF NOT EXISTS api_rate_limits (
  key text NOT NULL PRIMARY KEY,
  window_start integer NOT NULL,
  count integer NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_window ON api_rate_limits (window_start);
