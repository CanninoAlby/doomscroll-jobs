-- DoomScroll Jobs multi-user D1 schema (idempotent)
-- Better Auth 1.7.x core tables (generated via better-auth/db/migration)

CREATE TABLE IF NOT EXISTS "user" (
  "id" text NOT NULL PRIMARY KEY,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "emailVerified" integer NOT NULL,
  "image" text,
  "createdAt" date NOT NULL,
  "updatedAt" date NOT NULL
);

CREATE TABLE IF NOT EXISTS "session" (
  "id" text NOT NULL PRIMARY KEY,
  "expiresAt" date NOT NULL,
  "token" text NOT NULL UNIQUE,
  "createdAt" date NOT NULL,
  "updatedAt" date NOT NULL,
  "ipAddress" text,
  "userAgent" text,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "account" (
  "id" text NOT NULL PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" date,
  "refreshTokenExpiresAt" date,
  "scope" text,
  "password" text,
  "createdAt" date NOT NULL,
  "updatedAt" date NOT NULL
);

CREATE TABLE IF NOT EXISTS "verification" (
  "id" text NOT NULL PRIMARY KEY,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expiresAt" date NOT NULL,
  "createdAt" date NOT NULL,
  "updatedAt" date NOT NULL
);

CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session" ("userId");
CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account" ("userId");
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification" ("identifier");

-- Application tables

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id text NOT NULL PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  onboarding_completed integer NOT NULL DEFAULT 0,
  profile_version integer NOT NULL DEFAULT 1,
  role_families_json text NOT NULL DEFAULT '[]',
  target_roles_json text NOT NULL DEFAULT '[]',
  location_json text NOT NULL DEFAULT '{}',
  preferred_work_modes_json text NOT NULL DEFAULT '["Remote","Hybrid","WFO"]',
  seniority text NOT NULL DEFAULT 'any',
  experience_json text NOT NULL DEFAULT '{}',
  education_json text NOT NULL DEFAULT '{}',
  languages_json text NOT NULL DEFAULT '{}',
  skills_json text NOT NULL DEFAULT '{}',
  dm_profile_json text NOT NULL DEFAULT '{}',
  updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS user_cvs (
  id text NOT NULL PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  r2_key text NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  extracted_text text NOT NULL DEFAULT '',
  uploaded_at text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_cvs_user_id ON user_cvs (user_id);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id text NOT NULL PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  byok_enabled integer NOT NULL DEFAULT 0,
  byok_api_url text NOT NULL DEFAULT '',
  byok_model text NOT NULL DEFAULT '',
  byok_api_key_enc text,
  auto_llm_draft integer NOT NULL DEFAULT 0,
  updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS user_ai_usage (
  user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  usage_date_utc text NOT NULL,
  operation text NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, usage_date_utc, operation)
);

CREATE TABLE IF NOT EXISTS ingest_runs (
  id integer PRIMARY KEY AUTOINCREMENT,
  dataset text NOT NULL,
  started_at text NOT NULL,
  finished_at text,
  status text NOT NULL DEFAULT 'completed',
  sources_scanned integer NOT NULL DEFAULT 0,
  posts_seen integer NOT NULL DEFAULT 0,
  posts_new integer NOT NULL DEFAULT 0,
  posts_updated integer NOT NULL DEFAULT 0,
  posts_deduped integer NOT NULL DEFAULT 0,
  error_message text
);

CREATE INDEX IF NOT EXISTS idx_ingest_runs_dataset ON ingest_runs (dataset, id DESC);

CREATE TABLE IF NOT EXISTS job_posts (
  id integer PRIMARY KEY AUTOINCREMENT,
  dataset text NOT NULL,
  url text NOT NULL,
  canonical_url text NOT NULL,
  author text NOT NULL,
  tag text,
  posted_at text,
  raw_text text NOT NULL,
  thread_parts_json text NOT NULL DEFAULT '[]',
  links_json text NOT NULL DEFAULT '[]',
  media_urls_json text NOT NULL DEFAULT '[]',
  source_ids_json text NOT NULL DEFAULT '[]',
  content_hash text NOT NULL,
  extracted_json text NOT NULL DEFAULT '{}',
  llm_summary text,
  first_seen_run_id integer,
  last_seen_run_id integer,
  updated_in_run_id integer,
  first_seen_at text NOT NULL,
  last_seen_at text NOT NULL,
  UNIQUE (dataset, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_job_posts_dataset_posted ON job_posts (dataset, posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_posts_dataset_hash ON job_posts (dataset, content_hash);

CREATE TABLE IF NOT EXISTS user_lead_scores (
  user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  job_post_id integer NOT NULL REFERENCES job_posts (id) ON DELETE CASCADE,
  profile_version integer NOT NULL DEFAULT 1,
  pin_score integer NOT NULL DEFAULT 0,
  cv_score integer NOT NULL DEFAULT 0,
  pin_breakdown_json text NOT NULL DEFAULT '[]',
  cv_breakdown_json text NOT NULL DEFAULT '[]',
  excluded integer NOT NULL DEFAULT 0,
  exclude_reason text,
  passed integer NOT NULL DEFAULT 0,
  high_priority integer NOT NULL DEFAULT 0,
  user_extracted_json text NOT NULL DEFAULT '{}',
  scored_at text NOT NULL,
  PRIMARY KEY (user_id, job_post_id)
);

CREATE INDEX IF NOT EXISTS idx_user_lead_scores_user_post ON user_lead_scores (user_id, job_post_id);
CREATE INDEX IF NOT EXISTS idx_user_lead_scores_user_version ON user_lead_scores (user_id, profile_version);

CREATE TABLE IF NOT EXISTS user_lead_state (
  user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  job_post_id integer NOT NULL REFERENCES job_posts (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'new',
  notes text NOT NULL DEFAULT '',
  dm_draft text,
  dm_language text,
  dm_selected_role text,
  dm_prepared_at text,
  email_subject_draft text,
  email_body_draft text,
  opened_at text,
  updated_at text NOT NULL,
  PRIMARY KEY (user_id, job_post_id)
);

CREATE INDEX IF NOT EXISTS idx_user_lead_state_user_status ON user_lead_state (user_id, status);
