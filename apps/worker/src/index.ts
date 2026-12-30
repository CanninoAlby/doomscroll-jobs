import {
  computePerRoleCvFit,
  detectDraftWarnings,
  evaluatePostForUser,
  generateDeterministicDm,
  generateDeterministicEmail,
  matchesCvMagicBytes,
  validateByokConfig,
  validateOnboardingProfile,
  type AppRuntimeInfo,
  type ByokSettingsView,
  type CvMetadata,
  type DatasetKind,
  type DmLanguage,
  type ExtractedFields,
  type LeadRecord,
  type LeadStatus,
  type OnboardingProfilePayload,
  type RescoreBatchResponse,
  type ScoringConfig,
} from '@doomscroll/shared';
import { hashPassword } from 'better-auth/crypto';
import { generateCloudDraftWithAi, getAiUsage, parseCvWithAi } from './ai.js';
import { createAuth, getSessionUser, isProdHttpsDeployment, isPublicSignupEnabled, verifyTurnstileToken } from './auth.js';
import { constantTimeEquals, encryptSecret } from './crypto.js';
import { MAX_CV_BYTES, MAX_CV_TEXT_CHARS, RESCORE_BATCH_SIZE, type WorkerEnv } from './env.js';
import { handleIngestRequest } from './ingest.js';
import {
  ingestRunRowToRecord,
  joinedRowToLeadRecord,
  parseJson,
  userProfileRowToConfigs,
  type IngestRunRow,
  type JoinedLeadRow,
  type UserProfileRow,
} from './mappers.js';
import { checkApiRateLimit, getTrustedClientIp } from './rate-limit.js';

const MAX_NOTES_CHARS = 4_000;
const MAX_DM_DRAFT_CHARS = 4_000;
const MAX_EMAIL_SUBJECT_CHARS = 300;
const MAX_EMAIL_BODY_CHARS = 8_000;

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  if (!headers.has('X-Content-Type-Options')) headers.set('X-Content-Type-Options', 'nosniff');
  if (!headers.has('X-Frame-Options')) headers.set('X-Frame-Options', 'DENY');
  if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'no-referrer');
  if (!headers.has('Strict-Transport-Security')) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (!headers.has('Permissions-Policy')) {
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function parseDataset(raw: string | null): DatasetKind {
  return raw === 'accounts' ? 'accounts' : 'search';
}

const VALID_STATUSES = new Set<LeadStatus>(['new', 'pinned', 'applied', 'dismissed']);

const DEFAULT_SCORING_META: ScoringConfig = {
  thresholds: { minPassPinScore: 42, highPriorityPinScore: 68, minPassCvScore: 25 },
  pinWeights: {
    hiringIntent: 24,
    roleMatch: 28,
    fullStackWebBoost: 10,
    locationOrRemote: 16,
    applyChannel: 10,
    structuredDetails: 6,
    preferredTag: 4,
    nonDevRolePenalty: -10,
  },
  cvWeights: {
    remoteBonus: 24,
    homeOrEastJavaBonus: 28,
    domesticIndonesiaBonus: 10,
    coreSkillPerHit: 9,
    coreSkillCap: 40,
    secondarySkillPerHit: 5,
    secondarySkillCap: 14,
    roleAffinityFullStackBackend: 14,
    roleAffinityOtherDev: 10,
    experienceFitBonus: 8,
    gpaClearBonus: 4,
    englishRemoteBonus: 6,
  },
  hiringIntentPatterns: [],
  negativeHardExclusions: [],
  roles: [],
  preferredTags: [],
  applyChannelPatterns: { dm: [], form: [], email: [], ats: [] },
};

async function requireUser(request: Request, env: WorkerEnv) {
  const user = await getSessionUser(request, env);
  if (!user) return { ok: false as const, response: json({ ok: false, error: 'Authentication required.' }, 401) };
  return { ok: true as const, user };
}

async function getUserProfileRow(env: WorkerEnv, userId: string): Promise<UserProfileRow | null> {
  return env.DB.prepare('SELECT * FROM user_profiles WHERE user_id = ?')
    .bind(userId)
    .first<UserProfileRow>();
}

async function getJoinedLeadById(
  env: WorkerEnv,
  userId: string,
  jobPostId: number
): Promise<LeadRecord | null> {
  const row = await env.DB.prepare(
    `SELECT
       jp.id, jp.dataset, jp.url, jp.author, jp.tag, jp.posted_at, jp.raw_text,
       jp.thread_parts_json, jp.links_json, jp.media_urls_json, jp.source_ids_json,
       jp.content_hash, jp.extracted_json, jp.llm_summary,
       jp.first_seen_run_id, jp.last_seen_run_id, jp.updated_in_run_id,
       jp.first_seen_at, jp.last_seen_at,
       s.pin_score, s.cv_score, s.pin_breakdown_json, s.cv_breakdown_json,
       s.excluded, s.exclude_reason, s.passed, s.high_priority, s.user_extracted_json,
       st.status, st.notes, st.dm_draft, st.dm_language, st.dm_selected_role,
       st.dm_prepared_at, st.email_subject_draft, st.email_body_draft, st.opened_at
     FROM job_posts jp
     LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
     LEFT JOIN user_lead_state st ON st.job_post_id = jp.id AND st.user_id = ?
     WHERE jp.id = ?`
  )
    .bind(userId, userId, jobPostId)
    .first<JoinedLeadRow>();
  return row ? joinedRowToLeadRecord(row) : null;
}

async function listUserLeads(
  env: WorkerEnv,
  userId: string,
  url: URL
): Promise<LeadRecord[]> {
  const dataset = parseDataset(url.searchParams.get('dataset'));
  const status = url.searchParams.get('status') ?? 'all';
  const workMode = url.searchParams.get('workMode') ?? 'all';
  const locationTier = url.searchParams.get('locationTier') ?? 'all';
  const tag = url.searchParams.get('tag') ?? 'all';
  const sourceId = url.searchParams.get('sourceId') ?? 'all';
  const applyMethod = url.searchParams.get('applyMethod') ?? 'all';
  const runIdRaw = url.searchParams.get('runId');
  const runMode = url.searchParams.get('runMode') ?? 'any';
  const minPinScore = Number(url.searchParams.get('minPinScore') ?? 0);
  const minCvScore = Number(url.searchParams.get('minCvScore') ?? 0);
  const includeExcluded = url.searchParams.get('includeExcluded') === 'true';
  const search = (url.searchParams.get('search') ?? '').trim().toLowerCase();
  const sortBy = url.searchParams.get('sortBy') ?? 'pinScore';
  const sortDir = url.searchParams.get('sortDir') === 'asc' ? 'ASC' : 'DESC';

  const orderCol =
    sortBy === 'cvScore'
      ? 'COALESCE(s.cv_score, 0)'
      : sortBy === 'postedAt'
      ? 'COALESCE(jp.posted_at, jp.first_seen_at)'
      : sortBy === 'lastSeenAt'
      ? 'jp.last_seen_at'
      : 'COALESCE(s.pin_score, 0)';

  const where: string[] = ['jp.dataset = ?'];
  const binds: unknown[] = [userId, userId, dataset];

  if (!includeExcluded) {
    where.push('COALESCE(s.excluded, 0) = 0');
  }
  if (status !== 'all' && VALID_STATUSES.has(status as LeadStatus)) {
    where.push("COALESCE(st.status, 'new') = ?");
    binds.push(status);
  }
  if (Number.isFinite(minPinScore) && minPinScore > 0) {
    where.push('COALESCE(s.pin_score, 0) >= ?');
    binds.push(minPinScore);
  }
  if (Number.isFinite(minCvScore) && minCvScore > 0) {
    where.push('COALESCE(s.cv_score, 0) >= ?');
    binds.push(minCvScore);
  }
  if (runIdRaw && runIdRaw !== 'all') {
    const runId = Number(runIdRaw);
    if (Number.isFinite(runId)) {
      if (runMode === 'new') {
        where.push('jp.first_seen_run_id = ?');
        binds.push(runId);
      } else if (runMode === 'updated') {
        where.push('jp.updated_in_run_id = ?');
        binds.push(runId);
      } else {
        where.push('(jp.first_seen_run_id = ? OR jp.last_seen_run_id = ?)');
        binds.push(runId, runId);
      }
    }
  }

  const sql = `
    SELECT
      jp.id, jp.dataset, jp.url, jp.author, jp.tag, jp.posted_at, jp.raw_text,
      jp.thread_parts_json, jp.links_json, jp.media_urls_json, jp.source_ids_json,
      jp.content_hash, jp.extracted_json, jp.llm_summary,
      jp.first_seen_run_id, jp.last_seen_run_id, jp.updated_in_run_id,
      jp.first_seen_at, jp.last_seen_at,
      s.pin_score, s.cv_score, s.pin_breakdown_json, s.cv_breakdown_json,
      s.excluded, s.exclude_reason, s.passed, s.high_priority, s.user_extracted_json,
      st.status, st.notes, st.dm_draft, st.dm_language, st.dm_selected_role,
      st.dm_prepared_at, st.email_subject_draft, st.email_body_draft, st.opened_at
    FROM job_posts jp
    LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
    LEFT JOIN user_lead_state st ON st.job_post_id = jp.id AND st.user_id = ?
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderCol} ${sortDir}, jp.id DESC
    LIMIT 300
  `;

  const rows = await env.DB.prepare(sql).bind(...binds).all<JoinedLeadRow>();
  let leads = (rows.results ?? []).map(joinedRowToLeadRecord);

  if (workMode !== 'all') {
    leads = leads.filter((l) => l.workMode === workMode);
  }
  if (locationTier !== 'all') {
    leads = leads.filter((l) => l.locationTier === locationTier);
  }
  if (tag !== 'all') {
    leads = leads.filter((l) => (l.tag ?? '').toLowerCase() === tag.toLowerCase());
  }
  if (sourceId !== 'all') {
    leads = leads.filter((l) => l.sourceIds.includes(sourceId));
  }
  if (applyMethod !== 'all') {
    leads = leads.filter((l) => l.applyMethods.includes(applyMethod));
  }
  if (search) {
    leads = leads.filter((l) => {
      const hay = [l.author, l.rawText, l.roles.join(' '), l.location, l.companyText ?? '', l.notes]
        .join(' ')
        .toLowerCase();
      return hay.includes(search);
    });
  }
  return leads;
}

async function handleApi(request: Request, env: WorkerEnv, url: URL): Promise<Response> {
  const { pathname } = url;
  const method = request.method.toUpperCase();

  // Public metadata endpoint
  if (pathname === '/api/meta' && method === 'GET') {
    const publicSignup = isPublicSignupEnabled(env);
    const lastRun = await env.DB.prepare(
      'SELECT finished_at FROM ingest_runs ORDER BY id DESC LIMIT 1'
    ).first<{ finished_at: string | null }>();
    const meta: AppRuntimeInfo = {
      mode: 'cloud',
      features: {
        auth: true,
        onboarding: true,
        dmBrowserPrefill: false,
        localScrapeControl: false,
        byokAi: true,
        googleOAuth: publicSignup && Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()),
        turnstile: Boolean(env.TURNSTILE_SITE_KEY?.trim() && env.TURNSTILE_SECRET_KEY?.trim()),
        publicSignup,
      },
      turnstileSiteKey: env.TURNSTILE_SITE_KEY?.trim() || null,
      lastIngestAt: lastRun?.finished_at ?? null,
    };
    return json(meta);
  }

  // Authenticated ingest endpoint for decoupled local scraper runner
  if (pathname === '/api/ingest' && method === 'POST') {
    return handleIngestRequest(request, env);
  }

  // Owner-only user provisioning endpoint (protected by separate ADMIN_API_TOKEN)
  if (pathname === '/api/admin/users' && method === 'POST') {
    const expectedAdminToken = env.ADMIN_API_TOKEN?.trim();
    if (!expectedAdminToken) {
      return json({ ok: false, error: 'ADMIN_API_TOKEN is not configured on this Worker.' }, 503);
    }
    const authHeader = request.headers.get('Authorization') ?? '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const tokenValid = bearer ? await constantTimeEquals(bearer, expectedAdminToken) : false;
    if (!tokenValid) {
      const clientIp = getTrustedClientIp(request);
      const rl = await checkApiRateLimit(env.DB, `admin-auth:${clientIp}`, 5, 60);
      if (!rl.allowed) {
        return new Response(JSON.stringify({ ok: false, error: 'Too many unauthorized requests.' }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Retry-After': String(rl.retryAfterSeconds),
          },
        });
      }
      return json({ ok: false, error: 'Unauthorized admin token.' }, 401);
    }

    const body = (await request.json().catch(() => null)) as {
      email?: string;
      password?: string;
      name?: string;
    } | null;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : email.split('@')[0] ?? 'User';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ ok: false, error: 'A valid email address is required.' }, 400);
    }
    if (password.length < 8) {
      return json({ ok: false, error: 'Password must be at least 8 characters.' }, 400);
    }

    const existing = await env.DB.prepare('SELECT id FROM "user" WHERE lower("email") = ?')
      .bind(email)
      .first<{ id: string }>();
    if (existing) {
      return json({ ok: false, error: 'A user with this email already exists.' }, 409);
    }

    const userId = crypto.randomUUID();
    const accountId = crypto.randomUUID();
    const passwordHash = await hashPassword(password);
    const nowMs = Date.now();

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO "user" ("id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt")
         VALUES (?, ?, ?, 1, NULL, ?, ?)`
      ).bind(userId, name.slice(0, 120), email, nowMs, nowMs),
      env.DB.prepare(
        `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
         VALUES (?, ?, 'credential', ?, ?, ?, ?)`
      ).bind(accountId, userId, userId, passwordHash, nowMs, nowMs),
    ]);

    return json({ ok: true, user: { id: userId, email, name: name.slice(0, 120) } }, 201);
  }

  // Better Auth endpoints + public signup gate + Turnstile check on public email login/signup
  if (pathname.startsWith('/api/auth/')) {
    if (method === 'POST' && pathname === '/api/auth/sign-up/email' && !isPublicSignupEnabled(env)) {
      return json(
        { ok: false, message: 'Public registration is disabled. Contact the owner for an account.' },
        403
      );
    }
    const needsTurnstile =
      method === 'POST' &&
      (pathname === '/api/auth/sign-up/email' || pathname === '/api/auth/sign-in/email');
    if (needsTurnstile) {
      const cloned = request.clone();
      const body = (await cloned.json().catch(() => ({}))) as { turnstileToken?: string };
      const headerToken = request.headers.get('cf-turnstile-response');
      const token = body.turnstileToken ?? headerToken;
      const check = await verifyTurnstileToken(token, env, request.headers.get('CF-Connecting-IP'));
      if (!check.ok) {
        return json({ ok: false, message: check.reason, error: check.reason }, check.status ?? 403);
      }
    }
    const auth = createAuth(env);
    return auth.handler(request);
  }

  // All remaining routes require an authenticated session
  const authCheck = await requireUser(request, env);
  if (!authCheck.ok) return authCheck.response;
  const user = authCheck.user;

  // Session summary
  if (pathname === '/api/me' && method === 'GET') {
    const row = await getUserProfileRow(env, user.id);
    const cvRow = await env.DB.prepare(
      'SELECT id, filename, mime_type, size_bytes, uploaded_at, length(extracted_text) as txt_len FROM user_cvs WHERE user_id = ? ORDER BY uploaded_at DESC LIMIT 1'
    )
      .bind(user.id)
      .first<{ id: string; filename: string; mime_type: string; size_bytes: number; uploaded_at: string; txt_len: number }>();
    const aiUsage = await getAiUsage(env.DB, user.id);
    const cv: CvMetadata | null = cvRow
      ? {
          id: cvRow.id,
          filename: cvRow.filename,
          mimeType: cvRow.mime_type,
          sizeBytes: cvRow.size_bytes,
          uploadedAt: cvRow.uploaded_at,
          hasExtractedText: (cvRow.txt_len ?? 0) > 0,
        }
      : null;

    return json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        onboardingCompleted: row?.onboarding_completed === 1,
        profileVersion: row?.profile_version ?? 1,
      },
      cv,
      aiUsage,
    });
  }

  // Self-serve account deletion (purges R2 objects + all D1 rows for this user only)
  if (pathname === '/api/account' && method === 'DELETE') {
    const body = (await request.json().catch(() => ({}))) as { confirm?: boolean };
    if (body.confirm !== true) {
      return json({ ok: false, error: 'Account deletion requires { confirm: true }.' }, 400);
    }

    const cvs = await env.DB.prepare('SELECT r2_key FROM user_cvs WHERE user_id = ?')
      .bind(user.id)
      .all<{ r2_key: string }>();
    if (env.CVS) {
      for (const row of cvs.results ?? []) {
        if (row.r2_key && row.r2_key !== 'd1-text-only') {
          await env.CVS.delete(row.r2_key).catch(() => {});
        }
      }
    }

    await env.DB.batch([
      env.DB.prepare('DELETE FROM user_cvs WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM user_lead_state WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM user_lead_scores WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM user_settings WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM user_ai_usage WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM user_profiles WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM "session" WHERE "userId" = ?').bind(user.id),
      env.DB.prepare('DELETE FROM "account" WHERE "userId" = ?').bind(user.id),
      env.DB.prepare('DELETE FROM "user" WHERE "id" = ?').bind(user.id),
    ]);

    const secureAttr = isProdHttpsDeployment(env) ? '; Secure' : '';
    const respHeaders = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    respHeaders.append('Set-Cookie', `better-auth.session_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secureAttr}`);
    respHeaders.append('Set-Cookie', `__Secure-better-auth.session_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure`);
    return new Response(JSON.stringify({ ok: true, deleted: true }), {
      status: 200,
      headers: respHeaders,
    });
  }

  // Private R2 CV endpoints
  if (pathname === '/api/cv' && method === 'POST') {
    const form = await request.formData().catch(() => null);
    if (!form) return json({ ok: false, error: 'Expected multipart form-data.' }, 400);
    const file = form.get('file');
    const extractedTextRaw = String(form.get('extractedText') ?? '');
    if (!(file instanceof File)) {
      return json({ ok: false, error: 'Missing CV file field ("file").' }, 400);
    }
    const allowedMime = new Set([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);
    const lowerName = file.name.toLowerCase();
    const isAllowedExt = lowerName.endsWith('.pdf') || lowerName.endsWith('.docx');
    if (!allowedMime.has(file.type) && !isAllowedExt) {
      return json({ ok: false, error: 'Only PDF and DOCX files are supported.' }, 400);
    }
    if (file.size <= 0 || file.size > MAX_CV_BYTES) {
      return json({ ok: false, error: 'CV file must be between 1 byte and 5 MB.' }, 400);
    }

    const ext = lowerName.endsWith('.docx') ? 'docx' : 'pdf';
    const headerBytes = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (!matchesCvMagicBytes(headerBytes, ext)) {
      return json({ ok: false, error: `Uploaded file content does not match a valid ${ext.toUpperCase()} document.` }, 400);
    }
    const cvId = crypto.randomUUID();
    const r2Key = env.CVS ? `cvs/${user.id}/${cvId}.${ext}` : 'd1-text-only';
    const mimeType =
      ext === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';

    // Remove previous CV object cleanly when replacing (if R2 binary storage is enabled)
    if (env.CVS) {
      const prev = await env.DB.prepare('SELECT id, r2_key FROM user_cvs WHERE user_id = ?')
        .bind(user.id)
        .all<{ id: string; r2_key: string }>();
      for (const old of prev.results ?? []) {
        if (old.r2_key && old.r2_key !== 'd1-text-only') {
          await env.CVS.delete(old.r2_key).catch(() => {});
        }
      }

      await env.CVS.put(r2Key, file.stream(), {
        httpMetadata: { contentType: mimeType },
        customMetadata: { userId: user.id, originalName: file.name.slice(0, 120) },
      });
    }

    const now = new Date().toISOString();
    const cleanText = extractedTextRaw.slice(0, MAX_CV_TEXT_CHARS).trim();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM user_cvs WHERE user_id = ?').bind(user.id),
      env.DB.prepare(
        `INSERT INTO user_cvs (id, user_id, r2_key, filename, mime_type, size_bytes, extracted_text, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(cvId, user.id, r2Key, file.name.slice(0, 160), mimeType, file.size, cleanText, now),
    ]);

    const cv: CvMetadata = {
      id: cvId,
      filename: file.name.slice(0, 160),
      mimeType,
      sizeBytes: file.size,
      uploadedAt: now,
      hasExtractedText: cleanText.length > 0,
    };
    return json({ ok: true, cv });
  }

  if (pathname === '/api/cv' && method === 'GET') {
    if (!env.CVS) {
      return json(
        { ok: false, error: 'Raw CV file storage (R2) is disabled on this deployment. Extracted CV text is stored privately in your profile.' },
        404
      );
    }
    const cvRow = await env.DB.prepare(
      'SELECT r2_key, filename, mime_type FROM user_cvs WHERE user_id = ? ORDER BY uploaded_at DESC LIMIT 1'
    )
      .bind(user.id)
      .first<{ r2_key: string; filename: string; mime_type: string }>();
    if (!cvRow || cvRow.r2_key === 'd1-text-only') {
      return json({ ok: false, error: 'No downloadable CV file stored for this account.' }, 404);
    }
    const obj = await env.CVS.get(cvRow.r2_key);
    if (!obj) return json({ ok: false, error: 'CV file not found in storage.' }, 404);
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': cvRow.mime_type,
        'Content-Disposition': `attachment; filename="${cvRow.filename.replace(/["\\\r\n]/g, '_')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  }

  if (pathname === '/api/cv' && method === 'DELETE') {
    if (env.CVS) {
      const prev = await env.DB.prepare('SELECT r2_key FROM user_cvs WHERE user_id = ?')
        .bind(user.id)
        .all<{ r2_key: string }>();
      for (const old of prev.results ?? []) {
        if (old.r2_key && old.r2_key !== 'd1-text-only') {
          await env.CVS.delete(old.r2_key).catch(() => {});
        }
      }
    }
    await env.DB.prepare('DELETE FROM user_cvs WHERE user_id = ?').bind(user.id).run();
    return json({ ok: true, deleted: true });
  }

  // Onboarding: AI parse extracted CV text
  if (pathname === '/api/onboarding/parse-cv' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { extractedText?: string };
    let cvText = String(body.extractedText ?? '').trim();
    if (!cvText) {
      const stored = await env.DB.prepare(
        'SELECT extracted_text FROM user_cvs WHERE user_id = ? ORDER BY uploaded_at DESC LIMIT 1'
      )
        .bind(user.id)
        .first<{ extracted_text: string }>();
      cvText = stored?.extracted_text ?? '';
    }
    const draft = await parseCvWithAi(env, user.id, cvText, {
      email: user.email,
      name: user.name,
    });
    const aiUsage = await getAiUsage(env.DB, user.id);
    return json({ ok: true, draft, aiUsage });
  }

  // Onboarding & profile save
  if ((pathname === '/api/onboarding/complete' && method === 'PUT') || (pathname === '/api/profile' && method === 'PUT')) {
    const raw = await request.json().catch(() => null);
    const parsed = validateOnboardingProfile(raw);
    if (!parsed.ok) {
      return json({ ok: false, errors: parsed.errors }, 400);
    }
    const p: OnboardingProfilePayload = parsed.value;
    const now = new Date().toISOString();

    const existing = await getUserProfileRow(env, user.id);
    const nextVersion = (existing?.profile_version ?? 0) + 1;

    const dmProfile = {
      fullName: p.fullName,
      email: p.email || user.email,
      linkedinUrl: p.linkedinUrl,
      githubUrl: p.githubUrl,
      cvUrl: p.cvUrl,
      portfolioUrl: p.portfolioUrl,
      headline: p.headline,
      locationLabel: p.homeCity,
      locationLabelId: p.homeCity,
      educationLine: `${p.educationDegree} ${p.educationStatus}`.trim(),
      educationLineId: `${p.educationDegree} ${p.educationStatus}`.trim(),
      experienceSummary: p.experienceSummary,
      experienceSummaryId: p.experienceSummary,
      primaryStack: p.coreSkills.slice(0, 4).join(', '),
      cvFactSheet: p.cvFactSheet,
      draftPreferences: {
        defaultLanguage: p.defaultLanguage,
        ...(p.customToneNotes !== undefined ? { customToneNotes: p.customToneNotes } : {}),
      },
    };

    await env.DB.prepare(
      `INSERT INTO user_profiles (
         user_id, onboarding_completed, profile_version, role_families_json, target_roles_json,
         location_json, preferred_work_modes_json, seniority, experience_json, education_json,
         languages_json, skills_json, dm_profile_json, updated_at
       ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         onboarding_completed = 1,
         profile_version = ?,
         role_families_json = excluded.role_families_json,
         target_roles_json = excluded.target_roles_json,
         location_json = excluded.location_json,
         preferred_work_modes_json = excluded.preferred_work_modes_json,
         seniority = excluded.seniority,
         experience_json = excluded.experience_json,
         education_json = excluded.education_json,
         languages_json = excluded.languages_json,
         skills_json = excluded.skills_json,
         dm_profile_json = excluded.dm_profile_json,
         updated_at = excluded.updated_at`
    )
      .bind(
        user.id,
        nextVersion,
        JSON.stringify(p.roleFamilies),
        JSON.stringify(p.targetRoles),
        JSON.stringify({
          homeCity: p.homeCity.toLowerCase(),
          preferredCities: p.preferredCities.map((c) => c.toLowerCase()),
          domesticCities: p.domesticCities.map((c) => c.toLowerCase()),
        }),
        JSON.stringify(p.preferredWorkModes),
        p.seniority,
        JSON.stringify({ yearsApproximate: p.experienceYears, summary: p.experienceSummary }),
        JSON.stringify({
          degree: p.educationDegree,
          status: p.educationStatus,
          gpa: p.educationGpa,
          gpaScale: p.educationGpaScale,
        }),
        JSON.stringify({ indonesian: p.indonesianLevel, english: p.englishLevel }),
        JSON.stringify({
          core: p.coreSkills,
          secondary: p.secondarySkills,
          watchlistGaps: [],
        }),
        JSON.stringify(dmProfile),
        now,
        nextVersion
      )
      .run();

    const remainingRes = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM job_posts jp
       LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
       WHERE s.job_post_id IS NULL OR s.profile_version < ?`
    )
      .bind(user.id, nextVersion)
      .first<{ cnt: number }>();

    return json({
      ok: true,
      profileVersion: nextVersion,
      remainingToScore: remainingRes?.cnt ?? 0,
    });
  }

  // Read full profile summary + editable payload
  if (pathname === '/api/profile' && method === 'GET') {
    const row = await getUserProfileRow(env, user.id);
    if (!row) {
      return json({
        onboardingCompleted: false,
        profileVersion: 0,
        onboardingPayload: null,
        homeCity: '',
        preferredCities: [],
        domesticCities: [],
        experience: '',
        education: '',
        english: '',
        coreSkills: [],
        secondarySkills: [],
        thresholds: DEFAULT_SCORING_META.thresholds,
      });
    }
    const { profile, dmProfile, onboardingCompleted, profileVersion } = userProfileRowToConfigs(row);
    const onboardingPayload: OnboardingProfilePayload = {
      roleFamilies: profile.roleFamilies ?? ['engineering'],
      targetRoles: profile.targetRoles ?? [],
      preferredWorkModes: profile.preferredWorkModes ?? ['Remote', 'Hybrid', 'WFO'],
      seniority: profile.seniority ?? 'any',
      defaultLanguage: dmProfile.draftPreferences?.defaultLanguage ?? 'auto',
      homeCity: profile.location.homeCity,
      preferredCities: profile.location.preferredCities,
      domesticCities: profile.location.domesticCities,
      experienceYears: profile.experience.yearsApproximate,
      experienceSummary: profile.experience.summary,
      educationDegree: profile.education.degree,
      educationStatus: profile.education.status,
      educationGpa: profile.education.gpa,
      educationGpaScale: profile.education.gpaScale,
      indonesianLevel: profile.languages.indonesian,
      englishLevel: profile.languages.english,
      coreSkills: profile.skills.core.map((s) => s.name),
      secondarySkills: profile.skills.secondary.map((s) => s.name),
      fullName: dmProfile.fullName,
      email: dmProfile.email || user.email,
      headline: dmProfile.headline,
      linkedinUrl: dmProfile.linkedinUrl,
      githubUrl: dmProfile.githubUrl,
      portfolioUrl: dmProfile.portfolioUrl,
      cvUrl: dmProfile.cvUrl,
      cvFactSheet: dmProfile.cvFactSheet ?? '',
      customToneNotes: dmProfile.draftPreferences?.customToneNotes ?? '',
    };

    return json({
      onboardingCompleted,
      profileVersion,
      onboardingPayload,
      homeCity: profile.location.homeCity,
      preferredCities: profile.location.preferredCities,
      domesticCities: profile.location.domesticCities,
      experience: profile.experience.summary,
      education: `${profile.education.degree} (${profile.education.status})`.trim(),
      english: profile.languages.english,
      coreSkills: onboardingPayload.coreSkills,
      secondarySkills: onboardingPayload.secondarySkills,
      thresholds: DEFAULT_SCORING_META.thresholds,
    });
  }

  // Cloud BYOK + AI usage settings
  if (pathname === '/api/settings/byok' && method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT byok_enabled, byok_api_url, byok_model, byok_api_key_enc, auto_llm_draft FROM user_settings WHERE user_id = ?'
    )
      .bind(user.id)
      .first<{
        byok_enabled: number;
        byok_api_url: string;
        byok_model: string;
        byok_api_key_enc: string | null;
        auto_llm_draft: number;
      }>();
    const view: ByokSettingsView = {
      byokEnabled: row?.byok_enabled === 1,
      byokApiUrl: row?.byok_api_url ?? '',
      byokModel: row?.byok_model ?? '',
      hasApiKey: Boolean(row?.byok_api_key_enc),
      autoLlmDraft: row?.auto_llm_draft === 1,
    };
    const aiUsage = await getAiUsage(env.DB, user.id);
    return json({ settings: view, aiUsage });
  }

  if (pathname === '/api/settings/byok' && method === 'PUT') {
    const raw = await request.json().catch(() => null);
    const parsed = validateByokConfig(raw);
    if (!parsed.ok) return json({ ok: false, errors: parsed.errors }, 400);
    const existing = await env.DB.prepare(
      'SELECT byok_api_key_enc, auto_llm_draft FROM user_settings WHERE user_id = ?'
    )
      .bind(user.id)
      .first<{ byok_api_key_enc: string | null; auto_llm_draft: number }>();

    let nextKeyEnc = existing?.byok_api_key_enc ?? null;
    if (parsed.value.clearApiKey) {
      nextKeyEnc = null;
    } else if (parsed.value.byokApiKey) {
      const seed = env.BYOK_ENCRYPTION_KEY?.trim();
      if (!seed) {
        return json({ ok: false, error: 'BYOK_ENCRYPTION_KEY is not configured on this Worker.' }, 503);
      }
      nextKeyEnc = await encryptSecret(parsed.value.byokApiKey, seed, user.id);
    }

    const autoLlmDraft =
      parsed.value.autoLlmDraft !== undefined
        ? parsed.value.autoLlmDraft
          ? 1
          : 0
        : existing?.auto_llm_draft ?? 0;

    await env.DB.prepare(
      `INSERT INTO user_settings (user_id, byok_enabled, byok_api_url, byok_model, byok_api_key_enc, auto_llm_draft, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         byok_enabled = excluded.byok_enabled,
         byok_api_url = excluded.byok_api_url,
         byok_model = excluded.byok_model,
         byok_api_key_enc = excluded.byok_api_key_enc,
         auto_llm_draft = excluded.auto_llm_draft,
         updated_at = excluded.updated_at`
    )
      .bind(
        user.id,
        parsed.value.byokEnabled ? 1 : 0,
        parsed.value.byokApiUrl,
        parsed.value.byokModel,
        nextKeyEnc,
        autoLlmDraft,
        new Date().toISOString()
      )
      .run();

    const view: ByokSettingsView = {
      byokEnabled: parsed.value.byokEnabled,
      byokApiUrl: parsed.value.byokApiUrl,
      byokModel: parsed.value.byokModel,
      hasApiKey: Boolean(nextKeyEnc),
      autoLlmDraft: autoLlmDraft === 1,
    };
    return json({ ok: true, settings: view });
  }

  // Bounded chunked scoring endpoint (safe for Workers Free 10 ms CPU limit)
  if (pathname === '/api/rescore-batch' && method === 'POST') {
    const profileRow = await getUserProfileRow(env, user.id);
    if (!profileRow) {
      return json({ ok: false, error: 'Complete onboarding before scoring leads.' }, 400);
    }
    const { profile, profileVersion } = userProfileRowToConfigs(profileRow);

    const body = (await request.json().catch(() => ({}))) as { limit?: number };
    const limit = Math.max(1, Math.min(RESCORE_BATCH_SIZE, Math.floor(Number(body.limit ?? RESCORE_BATCH_SIZE))));

    const pending = await env.DB.prepare(
      `SELECT jp.id, jp.raw_text, jp.thread_parts_json, jp.tag, jp.extracted_json
       FROM job_posts jp
       LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
       WHERE s.job_post_id IS NULL OR s.profile_version < ?
       ORDER BY jp.id DESC
       LIMIT ?`
    )
      .bind(user.id, profileVersion, limit)
      .all<{ id: number; raw_text: string; thread_parts_json: string; tag: string | null; extracted_json: string }>();

    const batch = pending.results ?? [];
    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];

    for (const row of batch) {
      const extracted = parseJson<ExtractedFields>(row.extracted_json, {
        roles: [],
        roleCategories: [],
        roleFamilies: [],
        hasBoostedRole: false,
        location: 'Unknown',
        locationTier: 'unknown',
        workMode: 'Unknown',
        salaryText: null,
        experienceText: null,
        experienceMinYears: null,
        experienceGap: 'unknown',
        educationText: null,
        gpaMin: null,
        gpaStatus: 'unknown',
        eligibilityText: null,
        seniorityText: null,
        companyText: null,
        applyMethods: [],
        applyEmails: [],
        emailSubjectHint: null,
        links: [],
        isMultiPart: false,
        englishFriendlyRemote: false,
        coreSkills: [],
        secondarySkills: [],
        gapSkills: [],
      });
      const threadParts = parseJson<string[]>(row.thread_parts_json, []);
      const ev = evaluatePostForUser(
        { rawText: row.raw_text, threadParts, tag: row.tag, extracted },
        profile,
        DEFAULT_SCORING_META.thresholds
      );
      const userExtPatch = {
        location: ev.extracted.location,
        locationTier: ev.extracted.locationTier,
        experienceGap: ev.extracted.experienceGap,
        gpaStatus: ev.extracted.gpaStatus,
        coreSkills: ev.extracted.coreSkills,
        secondarySkills: ev.extracted.secondarySkills,
        gapSkills: ev.extracted.gapSkills,
      };
      stmts.push(
        env.DB.prepare(
          `INSERT INTO user_lead_scores (
             user_id, job_post_id, profile_version, pin_score, cv_score,
             pin_breakdown_json, cv_breakdown_json, excluded, exclude_reason,
             passed, high_priority, user_extracted_json, scored_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, job_post_id) DO UPDATE SET
             profile_version = excluded.profile_version,
             pin_score = excluded.pin_score,
             cv_score = excluded.cv_score,
             pin_breakdown_json = excluded.pin_breakdown_json,
             cv_breakdown_json = excluded.cv_breakdown_json,
             excluded = excluded.excluded,
             exclude_reason = excluded.exclude_reason,
             passed = excluded.passed,
             high_priority = excluded.high_priority,
             user_extracted_json = excluded.user_extracted_json,
             scored_at = excluded.scored_at`
        ).bind(
          user.id,
          row.id,
          profileVersion,
          ev.pinScore,
          ev.cvScore,
          JSON.stringify(ev.pinBreakdown),
          JSON.stringify(ev.cvBreakdown),
          ev.excluded ? 1 : 0,
          ev.excludeReason,
          ev.passed ? 1 : 0,
          ev.highPriority ? 1 : 0,
          JSON.stringify(userExtPatch),
          now
        )
      );
    }

    if (stmts.length > 0) {
      await env.DB.batch(stmts);
    }

    const rem = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM job_posts jp
       LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
       WHERE s.job_post_id IS NULL OR s.profile_version < ?`
    )
      .bind(user.id, profileVersion)
      .first<{ cnt: number }>();

    const resp: RescoreBatchResponse = {
      ok: true,
      scored: batch.length,
      remaining: rem?.cnt ?? 0,
      profileVersion,
    };
    return json(resp);
  }

  // Feed / Table leads
  if (pathname === '/api/leads' && method === 'GET') {
    const leads = await listUserLeads(env, user.id, url);
    return json({ leads });
  }

  // Bulk dismiss / restore (user-scoped only; mirrors local { pinBelow, cvBelow, includeExcluded } contract)
  if (pathname === '/api/leads/bulk-dismiss' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      dataset?: DatasetKind;
      pinBelow?: number | null;
      cvBelow?: number | null;
      includeExcluded?: boolean;
      preview?: boolean;
      ids?: number[];
    };
    const dataset = parseDataset(body.dataset ?? 'search');
    const pinBelow = typeof body.pinBelow === 'number' && Number.isFinite(body.pinBelow) ? body.pinBelow : null;
    const cvBelow = typeof body.cvBelow === 'number' && Number.isFinite(body.cvBelow) ? body.cvBelow : null;
    const includeExcluded = Boolean(body.includeExcluded);
    const preview = Boolean(body.preview);

    const explicitIds = Array.isArray(body.ids)
      ? Array.from(new Set(body.ids.filter((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0))).slice(0, 500)
      : null;

    let ids: number[];
    if (explicitIds && explicitIds.length > 0) {
      ids = explicitIds;
    } else {
      const conds: string[] = ['jp.dataset = ?', "COALESCE(st.status, 'new') = 'new'"];
      const binds: unknown[] = [user.id, user.id, dataset];
      if (!includeExcluded) conds.push('COALESCE(s.excluded, 0) = 0');
      const scoreConds: string[] = [];
      if (pinBelow !== null) {
        scoreConds.push('COALESCE(s.pin_score, 0) < ?');
        binds.push(pinBelow);
      }
      if (cvBelow !== null) {
        scoreConds.push('COALESCE(s.cv_score, 0) < ?');
        binds.push(cvBelow);
      }
      if (scoreConds.length > 0) {
        conds.push(`(${scoreConds.join(' OR ')})`);
      } else {
        return json({ ok: true, dismissed: 0, ids: [] });
      }

      const rows = await env.DB.prepare(
        `SELECT jp.id
         FROM job_posts jp
         LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
         LEFT JOIN user_lead_state st ON st.job_post_id = jp.id AND st.user_id = ?
         WHERE ${conds.join(' AND ')}`
      )
        .bind(...binds)
        .all<{ id: number }>();

      ids = (rows.results ?? []).map((r) => r.id).slice(0, 500);
    }

    if (preview) {
      return json({ ok: true, count: ids.length, ids });
    }

    const now = new Date().toISOString();
    let dismissedCount = 0;
    const dismissedIds: number[] = [];
    if (ids.length > 0) {
      const stmts = ids.map((id) =>
        env.DB.prepare(
          `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, updated_at)
           SELECT ?, id, 'dismissed', '', ?
           FROM job_posts
           WHERE id = ? AND dataset = ?
           ON CONFLICT(user_id, job_post_id) DO UPDATE SET
             status = 'dismissed',
             updated_at = excluded.updated_at
           WHERE user_lead_state.status = 'new'`
        ).bind(user.id, now, id, dataset)
      );
      const results = await env.DB.batch(stmts);
      for (let i = 0; i < results.length; i++) {
        if ((results[i]?.meta?.changes ?? 0) > 0) {
          dismissedCount++;
          dismissedIds.push(ids[i]!);
        }
      }
    }
    return json({ ok: true, dismissed: dismissedCount, ids: dismissedIds });
  }

  if (pathname === '/api/leads/bulk-restore' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { ids?: number[] };
    const ids = Array.isArray(body.ids) ? body.ids.filter((n) => Number.isFinite(n)).slice(0, 500) : [];
    const now = new Date().toISOString();
    if (ids.length > 0) {
      const stmts = ids.map((id) =>
        env.DB.prepare(
          `UPDATE user_lead_state SET status = 'new', updated_at = ?
           WHERE user_id = ? AND job_post_id = ? AND status = 'dismissed'`
        ).bind(now, user.id, id)
      );
      await env.DB.batch(stmts);
    }
    return json({ ok: true, restored: ids.length });
  }

  // Tracker merges search + accounts AND always retains pinned/applied even if later excluded
  if (pathname === '/api/tracker' && method === 'GET') {
    const datasetFilter = url.searchParams.get('dataset') ?? 'all';
    const search = (url.searchParams.get('search') ?? '').trim().toLowerCase();
    const sortBy = url.searchParams.get('sortBy') ?? 'lastSeenAt';
    const sortDir = url.searchParams.get('sortDir') === 'asc' ? 'ASC' : 'DESC';

    const where = ["st.user_id = ?", "st.status IN ('pinned', 'applied')"];
    const binds: unknown[] = [user.id, user.id];
    if (datasetFilter === 'search' || datasetFilter === 'accounts') {
      where.push('jp.dataset = ?');
      binds.push(datasetFilter);
    }

    const orderCol =
      sortBy === 'pinScore'
        ? 'COALESCE(s.pin_score, 0)'
        : sortBy === 'cvScore'
        ? 'COALESCE(s.cv_score, 0)'
        : sortBy === 'postedAt'
        ? 'COALESCE(jp.posted_at, jp.first_seen_at)'
        : 'st.updated_at';

    const rows = await env.DB.prepare(
      `SELECT
         jp.id, jp.dataset, jp.url, jp.author, jp.tag, jp.posted_at, jp.raw_text,
         jp.thread_parts_json, jp.links_json, jp.media_urls_json, jp.source_ids_json,
         jp.content_hash, jp.extracted_json, jp.llm_summary,
         jp.first_seen_run_id, jp.last_seen_run_id, jp.updated_in_run_id,
         jp.first_seen_at, jp.last_seen_at,
         s.pin_score, s.cv_score, s.pin_breakdown_json, s.cv_breakdown_json,
         s.excluded, s.exclude_reason, s.passed, s.high_priority, s.user_extracted_json,
         st.status, st.notes, st.dm_draft, st.dm_language, st.dm_selected_role,
         st.dm_prepared_at, st.email_subject_draft, st.email_body_draft, st.opened_at
       FROM user_lead_state st
       INNER JOIN job_posts jp ON jp.id = st.job_post_id
       LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
       WHERE ${where.join(' AND ')}
       ORDER BY ${orderCol} ${sortDir}, jp.id DESC`
    )
      .bind(...binds)
      .all<JoinedLeadRow>();

    let all = (rows.results ?? []).map(joinedRowToLeadRecord);
    if (search) {
      all = all.filter((l) =>
        [l.author, l.rawText, l.roles.join(' '), l.location, l.companyText ?? '', l.notes]
          .join(' ')
          .toLowerCase()
          .includes(search)
      );
    }
    return json({
      pinned: all.filter((l) => l.status === 'pinned'),
      applied: all.filter((l) => l.status === 'applied'),
    });
  }

  // Lead detail + state updates + drafts
  const leadOpenedMatch = pathname.match(/^\/api\/leads\/(\d+)\/opened$/);
  if (leadOpenedMatch?.[1] && method === 'POST') {
    const id = Number(leadOpenedMatch[1]);
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, opened_at, updated_at)
       VALUES (?, ?, 'new', '', ?, ?)
       ON CONFLICT(user_id, job_post_id) DO UPDATE SET
         opened_at = excluded.opened_at`
    )
      .bind(user.id, id, now, now)
      .run();
    const lead = await getJoinedLeadById(env, user.id, id);
    return lead ? json({ ok: true, lead }) : json({ ok: false, error: 'Lead not found.' }, 404);
  }

  const dmDraftMatch = pathname.match(/^\/api\/leads\/(\d+)\/dm-draft$/);
  if (dmDraftMatch?.[1]) {
    const id = Number(dmDraftMatch[1]);
    const lead = await getJoinedLeadById(env, user.id, id);
    if (!lead) return json({ ok: false, error: 'Lead not found.' }, 404);
    const profileRow = await getUserProfileRow(env, user.id);
    if (!profileRow) return json({ ok: false, error: 'Complete onboarding first.' }, 400);
    const { profile, dmProfile } = userProfileRowToConfigs(profileRow);
    const warnings = detectDraftWarnings(lead, dmProfile, Boolean(dmProfile.fullName && dmProfile.email));

    if (method === 'GET') {
      return json({
        lead,
        draft: lead.dmDraft,
        language: lead.dmLanguage,
        role: lead.dmSelectedRole,
        warnings,
      });
    }
    if (method === 'PATCH') {
      const body = (await request.json().catch(() => ({}))) as {
        draft?: string;
        language?: DmLanguage;
        role?: string;
      };
      if (typeof body.draft === 'string' && body.draft.length > MAX_DM_DRAFT_CHARS) {
        return json({ ok: false, error: `DM draft must not exceed ${MAX_DM_DRAFT_CHARS} characters.` }, 400);
      }
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, dm_draft, dm_language, dm_selected_role, dm_prepared_at, updated_at)
         VALUES (?, ?, 'new', '', ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, job_post_id) DO UPDATE SET
           dm_draft = excluded.dm_draft,
           dm_language = COALESCE(excluded.dm_language, user_lead_state.dm_language),
           dm_selected_role = COALESCE(excluded.dm_selected_role, user_lead_state.dm_selected_role),
           dm_prepared_at = excluded.dm_prepared_at,
           updated_at = excluded.updated_at`
      )
        .bind(user.id, id, body.draft ?? '', body.language ?? null, body.role ?? null, now, now)
        .run();
      const updated = await getJoinedLeadById(env, user.id, id);
      return json({ ok: true, lead: updated, warnings });
    }
    if (method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        language?: DmLanguage;
        role?: string;
        useLlm?: boolean;
      };
      const det = generateDeterministicDm(lead, profile, dmProfile, {
        language: body.language,
        role: body.role,
      });
      let finalDraft = det.draft;
      let usedLlm = false;
      let llmError: string | null = null;
      let llmModel: string | null = null;

      if (body.useLlm) {
        const llmRes = await generateCloudDraftWithAi({
          env,
          userId: user.id,
          kind: 'dm',
          lead,
          baseDraft: det.draft,
          dmProfile,
          language: det.language,
          role: det.role,
        });
        if (llmRes.text) {
          finalDraft = llmRes.text;
          usedLlm = true;
        }
        llmError = llmRes.error;
        llmModel = llmRes.model;
      }

      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, dm_draft, dm_language, dm_selected_role, dm_prepared_at, updated_at)
         VALUES (?, ?, 'new', '', ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, job_post_id) DO UPDATE SET
           dm_draft = excluded.dm_draft,
           dm_language = excluded.dm_language,
           dm_selected_role = excluded.dm_selected_role,
           dm_prepared_at = excluded.dm_prepared_at,
           updated_at = excluded.updated_at`
      )
        .bind(user.id, id, finalDraft, det.language, det.role, now, now)
        .run();

      const updated = await getJoinedLeadById(env, user.id, id);
      return json({
        ok: true,
        lead: updated,
        draft: finalDraft,
        language: det.language,
        role: det.role,
        usedLlm,
        llmModel,
        llmError,
        warnings,
      });
    }
  }

  const emailDraftMatch = pathname.match(/^\/api\/leads\/(\d+)\/email-draft$/);
  if (emailDraftMatch?.[1]) {
    const id = Number(emailDraftMatch[1]);
    const lead = await getJoinedLeadById(env, user.id, id);
    if (!lead) return json({ ok: false, error: 'Lead not found.' }, 404);
    const profileRow = await getUserProfileRow(env, user.id);
    if (!profileRow) return json({ ok: false, error: 'Complete onboarding first.' }, 400);
    const { profile, dmProfile } = userProfileRowToConfigs(profileRow);

    if (method === 'PATCH') {
      const body = (await request.json().catch(() => ({}))) as { subject?: string; body?: string };
      if (typeof body.subject === 'string' && body.subject.length > MAX_EMAIL_SUBJECT_CHARS) {
        return json({ ok: false, error: `Email subject must not exceed ${MAX_EMAIL_SUBJECT_CHARS} characters.` }, 400);
      }
      if (typeof body.body === 'string' && body.body.length > MAX_EMAIL_BODY_CHARS) {
        return json({ ok: false, error: `Email body must not exceed ${MAX_EMAIL_BODY_CHARS} characters.` }, 400);
      }
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, email_subject_draft, email_body_draft, updated_at)
         VALUES (?, ?, 'new', '', ?, ?, ?)
         ON CONFLICT(user_id, job_post_id) DO UPDATE SET
           email_subject_draft = excluded.email_subject_draft,
           email_body_draft = excluded.email_body_draft,
           updated_at = excluded.updated_at`
      )
        .bind(user.id, id, body.subject ?? '', body.body ?? '', now)
        .run();
      const updated = await getJoinedLeadById(env, user.id, id);
      return json({ ok: true, lead: updated });
    }
    if (method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        language?: DmLanguage;
        role?: string;
        useLlm?: boolean;
      };
      const det = generateDeterministicEmail(lead, profile, dmProfile, {
        language: body.language,
        role: body.role,
      });
      let finalBody = det.body;
      let usedLlm = false;
      let llmError: string | null = null;
      let llmModel: string | null = null;
      if (body.useLlm) {
        const llmRes = await generateCloudDraftWithAi({
          env,
          userId: user.id,
          kind: 'email',
          lead,
          baseDraft: det.body,
          dmProfile,
          language: det.language,
          role: det.role,
        });
        if (llmRes.text) {
          finalBody = llmRes.text;
          usedLlm = true;
        }
        llmError = llmRes.error;
        llmModel = llmRes.model;
      }
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, email_subject_draft, email_body_draft, updated_at)
         VALUES (?, ?, 'new', '', ?, ?, ?)
         ON CONFLICT(user_id, job_post_id) DO UPDATE SET
           email_subject_draft = excluded.email_subject_draft,
           email_body_draft = excluded.email_body_draft,
           updated_at = excluded.updated_at`
      )
        .bind(user.id, id, det.subject, finalBody, now)
        .run();
      const updated = await getJoinedLeadById(env, user.id, id);
      const warnings = detectDraftWarnings(lead, dmProfile, Boolean(dmProfile.fullName && dmProfile.email));
      return json({
        ok: true,
        lead: updated,
        subject: det.subject,
        body: finalBody,
        language: det.language,
        role: det.role,
        warnings,
        usedLlm,
        llmModel,
        llmError,
      });
    }
  }

  const leadMatch = pathname.match(/^\/api\/leads\/(\d+)$/);
  if (leadMatch?.[1]) {
    const id = Number(leadMatch[1]);
    if (method === 'GET') {
      const lead = await getJoinedLeadById(env, user.id, id);
      if (!lead) return json({ ok: false, error: 'Lead not found.' }, 404);
      const profileRow = await getUserProfileRow(env, user.id);
      const perRoleCvFit = profileRow
        ? computePerRoleCvFit(
            {
              text: lead.rawText,
              threadParts: lead.threadParts,
              roles: lead.roles,
              locationTier: lead.locationTier,
              workMode: lead.workMode,
              englishFriendlyRemote: lead.englishFriendlyRemote,
            },
            userProfileRowToConfigs(profileRow).profile,
            DEFAULT_SCORING_META
          )
        : [];
      return json({ lead, perRoleCvFit });
    }
    if (method === 'PATCH') {
      const body = (await request.json().catch(() => ({}))) as { status?: LeadStatus; notes?: string };
      if (body.status !== undefined && !VALID_STATUSES.has(body.status)) {
        return json({ ok: false, error: 'Invalid status value.' }, 400);
      }
      if (typeof body.notes === 'string' && body.notes.length > MAX_NOTES_CHARS) {
        return json({ ok: false, error: `Notes must not exceed ${MAX_NOTES_CHARS} characters.` }, 400);
      }
      const existing = await env.DB.prepare('SELECT id FROM job_posts WHERE id = ?')
        .bind(id)
        .first<{ id: number }>();
      if (!existing) return json({ ok: false, error: 'Lead not found.' }, 404);
      const now = new Date().toISOString();
      const statusVal = body.status ?? null;
      const notesVal = typeof body.notes === 'string' ? body.notes : null;
      await env.DB.prepare(
        `INSERT INTO user_lead_state (user_id, job_post_id, status, notes, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, job_post_id) DO UPDATE SET
           status = COALESCE(?, user_lead_state.status),
           notes = COALESCE(?, user_lead_state.notes),
           updated_at = excluded.updated_at`
      )
        .bind(user.id, id, statusVal ?? 'new', notesVal ?? '', now, statusVal, notesVal)
        .run();
      const lead = await getJoinedLeadById(env, user.id, id);
      return json({ ok: true, lead });
    }
  }

  // Stats & facets (dataset-isolated, user-scoped, SQL-aggregated for Free Tier CPU safety)
  if (pathname === '/api/stats' && method === 'GET') {
    const dataset = parseDataset(url.searchParams.get('dataset'));

    const [agg, tagRows, sourceRows, applyRows, latestRun] = await Promise.all([
      env.DB.prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 1 THEN 1 ELSE 0 END) AS excluded,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 THEN 1 ELSE 0 END) AS active_count,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 AND COALESCE(s.passed, 0) = 1 THEN 1 ELSE 0 END) AS passed,
           AVG(CASE WHEN COALESCE(s.excluded, 0) = 0 THEN COALESCE(s.pin_score, 0) END) AS avg_pin,
           AVG(CASE WHEN COALESCE(s.excluded, 0) = 0 THEN COALESCE(s.cv_score, 0) END) AS avg_cv,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 AND COALESCE(st.status, 'new') = 'new' THEN 1 ELSE 0 END) AS status_new,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 AND st.status = 'pinned' THEN 1 ELSE 0 END) AS status_pinned,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 AND st.status = 'applied' THEN 1 ELSE 0 END) AS status_applied,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 AND st.status = 'dismissed' THEN 1 ELSE 0 END) AS status_dismissed,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 AND json_extract(jp.extracted_json, '$.workMode') = 'Remote' THEN 1 ELSE 0 END) AS remote_count,
           SUM(CASE WHEN COALESCE(s.excluded, 0) = 0 AND COALESCE(json_extract(s.user_extracted_json, '$.locationTier'), json_extract(jp.extracted_json, '$.locationTier')) IN ('home', 'east-java') THEN 1 ELSE 0 END) AS east_java_count
         FROM job_posts jp
         LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
         LEFT JOIN user_lead_state st ON st.job_post_id = jp.id AND st.user_id = ?
         WHERE jp.dataset = ?`
      )
        .bind(user.id, user.id, dataset)
        .first<{
          total: number;
          excluded: number;
          active_count: number;
          passed: number;
          avg_pin: number | null;
          avg_cv: number | null;
          status_new: number;
          status_pinned: number;
          status_applied: number;
          status_dismissed: number;
          remote_count: number;
          east_java_count: number;
        }>(),
      env.DB.prepare(
        `SELECT jp.tag AS value, COUNT(*) AS count
         FROM job_posts jp
         LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
         WHERE jp.dataset = ? AND COALESCE(s.excluded, 0) = 0 AND jp.tag IS NOT NULL AND jp.tag != ''
         GROUP BY jp.tag
         ORDER BY count DESC
         LIMIT 50`
      )
        .bind(user.id, dataset)
        .all<{ value: string; count: number }>(),
      env.DB.prepare(
        `SELECT je.value AS value, COUNT(*) AS count
         FROM job_posts jp
         LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
         JOIN json_each(jp.source_ids_json) je
         WHERE jp.dataset = ? AND COALESCE(s.excluded, 0) = 0 AND je.value IS NOT NULL
         GROUP BY je.value
         ORDER BY count DESC
         LIMIT 50`
      )
        .bind(user.id, dataset)
        .all<{ value: string; count: number }>(),
      env.DB.prepare(
        `SELECT je.value AS value, COUNT(*) AS count
         FROM job_posts jp
         LEFT JOIN user_lead_scores s ON s.job_post_id = jp.id AND s.user_id = ?
         JOIN json_each(COALESCE(json_extract(jp.extracted_json, '$.applyMethods'), '[]')) je
         WHERE jp.dataset = ? AND COALESCE(s.excluded, 0) = 0 AND je.value IS NOT NULL
         GROUP BY je.value
         ORDER BY count DESC
         LIMIT 20`
      )
        .bind(user.id, dataset)
        .all<{ value: string; count: number }>(),
      env.DB.prepare(
        "SELECT id FROM ingest_runs WHERE dataset = ? AND status = 'completed' ORDER BY id DESC LIMIT 1"
      )
        .bind(dataset)
        .first<{ id: number }>(),
    ]);

    const byStatus: Record<LeadStatus, number> = {
      new: agg?.status_new ?? 0,
      pinned: agg?.status_pinned ?? 0,
      applied: agg?.status_applied ?? 0,
      dismissed: agg?.status_dismissed ?? 0,
    };

    return json({
      total: agg?.total ?? 0,
      passed: agg?.passed ?? 0,
      excluded: agg?.excluded ?? 0,
      byStatus,
      avgPinScore: Math.round(agg?.avg_pin ?? 0),
      avgCvScore: Math.round(agg?.avg_cv ?? 0),
      remoteCount: agg?.remote_count ?? 0,
      eastJavaCount: agg?.east_java_count ?? 0,
      tags: tagRows.results ?? [],
      sources: sourceRows.results ?? [],
      applyMethods: applyRows.results ?? [],
      latestCompletedRunId: latestRun?.id ?? null,
    });
  }

  if (pathname === '/api/runs' && method === 'GET') {
    const dataset = parseDataset(url.searchParams.get('dataset'));
    const rows = await env.DB.prepare(
      'SELECT * FROM ingest_runs WHERE dataset = ? ORDER BY id DESC LIMIT 30'
    )
      .bind(dataset)
      .all<IngestRunRow>();
    return json({ runs: (rows.results ?? []).map(ingestRunRowToRecord) });
  }

  if (pathname === '/api/sources' && method === 'GET') {
    return json({ sources: [] });
  }

  if (pathname === '/api/scrape/status' && method === 'GET') {
    return json({
      lockOwner: 'idle',
      mode: 'search',
      phase: 'idle',
      runId: null,
      sourceIndex: 0,
      sourceTotal: 0,
      sourceLabel: null,
      expandIndex: 0,
      expandTotal: 0,
      postsSeen: 0,
      logs: [],
      lastSummary: null,
      cancelling: false,
    });
  }

  return json({ ok: false, error: `Unknown API route: ${method} ${pathname}` }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return withSecurityHeaders(await handleApi(request, env, url));
      } catch (err) {
        console.error(JSON.stringify({ level: 'error', path: url.pathname, error: (err as Error).message }));
        return withSecurityHeaders(json({ ok: false, error: 'Internal server error.' }, 500));
      }
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<WorkerEnv>;
