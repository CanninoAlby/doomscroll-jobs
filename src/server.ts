import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { saveAccountsConfig, saveJsonConfig, type AppPaths, type LoadedConfigs } from './config.js';
import type { LeadDatabase, LeadFilterQuery } from './db.js';
import { writeDigests } from './digest.js';
import {
  detectDraftWarnings,
  generateDeterministicDm,
  generateDeterministicEmail,
  generateDraftWithLlm,
  loadDmProfile,
} from './dm.js';
import { buildFeedbackReport } from './feedback.js';
import { classifyPostsBatch, runHttpLlmPrompt, runOpenCodePrompt } from './llm.js';
import { computePerRoleCvFit, evaluatePost, TECH_ROLE_TITLE_RE } from './scorer.js';
import { isDmBrowserOpen, openAndPrefillDm } from './scraper/dm-browser.js';
import { ScrapeJobManager } from './scraper/job-manager.js';
import {
  buildSamplePreviewLead,
  loadExampleJson,
  readEnvSettings,
  updateEnvFile,
  validateAccountsSettings,
  validateDmProfileConfig,
  validateEnvPatch,
  validateProfileConfig,
  validateScoringConfig,
  validateSourcesConfig,
} from './settings.js';
import type {
  AccountsFileConfig,
  DatasetKind,
  DmLanguage,
  DmProfileConfig,
  LeadStatus,
  ProfileConfig,
  ScoringConfig,
  SourcesFileConfig,
  WorkMode,
} from './types.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
      if (body.length > 1_000_000) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

async function readJsonBody(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  allowEmpty = false
): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const raw = await readBody(req);
  if (!raw.trim()) {
    if (allowEmpty) return { ok: true, value: {} };
    sendJson(res, 400, { ok: false, errors: ['Request body is empty.'] });
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch (err) {
    sendJson(res, 400, {
      ok: false,
      errors: [`Invalid JSON body: ${(err as Error).message}`],
    });
    return { ok: false };
  }
}

function parseDataset(value: string | null): DatasetKind {
  return value === 'accounts' ? 'accounts' : 'search';
}

function sanitizeHandle(raw: string): string {
  return decodeURIComponent(raw).trim().toLowerCase().replace(/^@+/, '').replace(/[^a-z0-9_.]/g, '');
}

function parseLeadQuery(reqUrl: URL): LeadFilterQuery {
  const dataset = parseDataset(reqUrl.searchParams.get('dataset'));
  const statusParam = reqUrl.searchParams.get('status') ?? 'all';
  const modeParam = reqUrl.searchParams.get('workMode') ?? 'all';
  const tierParam = reqUrl.searchParams.get('locationTier') ?? 'all';
  const tagParam = reqUrl.searchParams.get('tag') ?? 'all';
  const sourceParam = reqUrl.searchParams.get('sourceId') ?? 'all';
  const applyParam = reqUrl.searchParams.get('applyMethod') ?? 'all';
  const runIdParam = reqUrl.searchParams.get('runId');
  const runModeParam = (reqUrl.searchParams.get('runMode') ?? 'any') as 'any' | 'new' | 'updated';
  const minPin = reqUrl.searchParams.get('minPinScore');
  const minCv = reqUrl.searchParams.get('minCvScore');
  const includeExcluded = reqUrl.searchParams.get('includeExcluded') === 'true';
  const search = reqUrl.searchParams.get('search') ?? undefined;
  const sortBy = (reqUrl.searchParams.get('sortBy') ?? 'pinScore') as
    | 'pinScore'
    | 'cvScore'
    | 'postedAt'
    | 'lastSeenAt';
  const sortDir = (reqUrl.searchParams.get('sortDir') ?? 'desc') as 'asc' | 'desc';

  return {
    dataset,
    status: statusParam as LeadStatus | 'all',
    workMode: modeParam as WorkMode | 'all',
    locationTier: tierParam,
    tag: tagParam,
    sourceId: sourceParam,
    applyMethod: applyParam,
    runId: runIdParam && runIdParam !== 'all' ? Number(runIdParam) : 'all',
    runMode: runModeParam,
    minPinScore: minPin ? Number(minPin) : undefined,
    minCvScore: minCv ? Number(minCv) : undefined,
    includeExcluded,
    search,
    sortBy,
    sortDir,
    limit: 500,
  };
}

export function startDashboardServer(
  paths: AppPaths,
  configs: LoadedConfigs,
  db: LeadDatabase,
  port = Number(process.env.DASHBOARD_PORT ?? 4173)
): http.Server {
  const staticDir = path.join(paths.root, 'dashboard', 'dist');
  const jobManager = new ScrapeJobManager();

  interface ClassifySnapshot {
    running: boolean;
    done: boolean;
    dataset: DatasetKind;
    batchIndex: number;
    batchTotal: number;
    totalCandidates: number;
    processed: number;
    keptTech: number;
    excludedNonTech: number;
    excludedNonJob: number;
    errors: number;
    model: string;
    message: string;
  }

  let classifyState: ClassifySnapshot = {
    running: false,
    done: false,
    dataset: 'accounts',
    batchIndex: 0,
    batchTotal: 0,
    totalCandidates: 0,
    processed: 0,
    keptTech: 0,
    excludedNonTech: 0,
    excludedNonJob: 0,
    errors: 0,
    model: '',
    message: '',
  };
  const classifySubscribers = new Set<(snap: ClassifySnapshot) => void>();
  const broadcastClassify = () => {
    for (const fn of classifySubscribers) fn({ ...classifyState });
  };

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      const pathname = reqUrl.pathname;

      if (pathname === '/api/meta' && req.method === 'GET') {
        return sendJson(res, 200, {
          mode: 'local',
          features: {
            auth: false,
            onboarding: false,
            dmBrowserPrefill: true,
            localScrapeControl: true,
            byokAi: false,
            googleOAuth: false,
            turnstile: false,
          },
          turnstileSiteKey: null,
          lastIngestAt: null,
        });
      }

      if (pathname === '/api/leads' && req.method === 'GET') {
        const leads = db.listLeads(parseLeadQuery(reqUrl));
        return sendJson(res, 200, { leads });
      }

      if (pathname === '/api/leads/bulk-dismiss' && req.method === 'POST') {
        const parsedBody = await readJsonBody(req, res);
        if (!parsedBody.ok) return;
        const body = parsedBody.value as {
          dataset?: DatasetKind;
          pinBelow?: number | null;
          cvBelow?: number | null;
          includeExcluded?: boolean;
        };
        const dataset: DatasetKind = body.dataset === 'accounts' ? 'accounts' : 'search';
        const pinBelow =
          body.pinBelow === null || body.pinBelow === undefined
            ? null
            : Number(body.pinBelow);
        const cvBelow =
          body.cvBelow === null || body.cvBelow === undefined
            ? null
            : Number(body.cvBelow);

        if (pinBelow !== null && (!Number.isFinite(pinBelow) || pinBelow < 0 || pinBelow > 100)) {
          return sendJson(res, 400, { ok: false, error: 'pinBelow must be between 0 and 100.' });
        }
        if (cvBelow !== null && (!Number.isFinite(cvBelow) || cvBelow < 0 || cvBelow > 100)) {
          return sendJson(res, 400, { ok: false, error: 'cvBelow must be between 0 and 100.' });
        }
        if (pinBelow === null && cvBelow === null) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Provide at least one threshold (pinBelow or cvBelow).',
          });
        }

        const result = db.bulkDismissBelowScores({
          dataset,
          pinBelow,
          cvBelow,
          includeExcluded: Boolean(body.includeExcluded),
        });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/leads/bulk-restore' && req.method === 'POST') {
        const parsedBody = await readJsonBody(req, res);
        if (!parsedBody.ok) return;
        const body = parsedBody.value as { ids?: unknown };
        if (!Array.isArray(body.ids)) {
          return sendJson(res, 400, { ok: false, error: 'ids must be an array of numbers.' });
        }
        const ids = body.ids.map((n) => Number(n));
        const restored = db.bulkRestoreDismissed(ids);
        return sendJson(res, 200, { ok: true, restored });
      }

      if (pathname === '/api/tracker' && req.method === 'GET') {
        const dsParam = reqUrl.searchParams.get('dataset') ?? 'all';
        const dataset: DatasetKind | 'all' =
          dsParam === 'search' || dsParam === 'accounts' ? dsParam : 'all';
        const search = reqUrl.searchParams.get('search') ?? undefined;
        const sortBy = (reqUrl.searchParams.get('sortBy') ?? 'pinScore') as
          | 'pinScore'
          | 'cvScore'
          | 'postedAt'
          | 'lastSeenAt';
        const sortDir = (reqUrl.searchParams.get('sortDir') ?? 'desc') as 'asc' | 'desc';
        return sendJson(res, 200, db.listTrackerLeads({ dataset, search, sortBy, sortDir }));
      }

      const leadIdMatch = pathname.match(/^\/api\/leads\/(\d+)$/);
      if (leadIdMatch?.[1]) {
        const id = Number(leadIdMatch[1]);
        if (req.method === 'GET') {
          const lead = db.getLead(id);
          if (!lead) return sendJson(res, 404, { error: 'Not found' });
          const perRoleCvFit =
            lead.roles.length >= 2
              ? computePerRoleCvFit(
                  {
                    text: lead.rawText,
                    threadParts: lead.threadParts,
                    roles: lead.roles,
                    locationTier: lead.locationTier,
                    workMode: lead.workMode,
                    englishFriendlyRemote: lead.englishFriendlyRemote,
                  },
                  configs.profile,
                  configs.scoring
                )
              : [];
          return sendJson(res, 200, { lead, perRoleCvFit });
        }
        if (req.method === 'PATCH') {
          const raw = await readBody(req);
          const body = JSON.parse(raw) as { status?: LeadStatus; notes?: string };
          const validStatuses: LeadStatus[] = ['new', 'pinned', 'applied', 'dismissed'];
          if (!body.status || !validStatuses.includes(body.status)) {
            return sendJson(res, 400, { error: 'Invalid status' });
          }
          const updated = db.updateLeadStatus(id, body.status, body.notes);
          return updated ? sendJson(res, 200, { lead: updated }) : sendJson(res, 404, { error: 'Not found' });
        }
      }

      const openedMatch = pathname.match(/^\/api\/leads\/(\d+)\/opened$/);
      if (openedMatch?.[1] && req.method === 'POST') {
        const id = Number(openedMatch[1]);
        const updated = db.markLeadOpened(id);
        return updated ? sendJson(res, 200, { lead: updated }) : sendJson(res, 404, { error: 'Not found' });
      }

      const dmDraftMatch = pathname.match(/^\/api\/leads\/(\d+)\/dm-draft$/);
      if (dmDraftMatch?.[1]) {
        const id = Number(dmDraftMatch[1]);
        const lead = db.getLead(id);
        if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
        const { profile: dmProfile, isLocal } = loadDmProfile(paths.root);

        if (req.method === 'POST') {
          const raw = await readBody(req);
          const body = raw.trim()
            ? (JSON.parse(raw) as { language?: DmLanguage; role?: string; useLlm?: boolean })
            : {};
          const generated = generateDeterministicDm(lead, configs.profile, dmProfile, {
            language: body.language,
            role: body.role,
          });
          let finalDraft = generated.draft;
          let usedLlm = false;
          let llmModel: string | null = null;
          let llmError: string | null = null;
          if (body.useLlm) {
            const llmRes = await generateDraftWithLlm({
              kind: 'dm',
              lead,
              baseDraft: generated.draft,
              dmProfile,
              language: generated.language,
              role: generated.role,
            });
            llmModel = llmRes.model;
            if (llmRes.text) {
              finalDraft = llmRes.text;
              usedLlm = true;
            } else {
              llmError = llmRes.error;
            }
          }
          const updated = db.updateLeadDmDraft(id, {
            dmDraft: finalDraft,
            dmLanguage: generated.language,
            dmSelectedRole: generated.role,
            markPrepared: true,
          });
          const warnings = detectDraftWarnings(lead, dmProfile, isLocal);
          return sendJson(res, 200, {
            draft: finalDraft,
            language: generated.language,
            role: generated.role,
            warnings,
            usedLlm,
            llmModel,
            llmError,
            lead: updated,
          });
        }

        if (req.method === 'PATCH') {
          const raw = await readBody(req);
          const body = JSON.parse(raw) as {
            draft?: string;
            language?: DmLanguage;
            role?: string;
          };
          if (typeof body.draft !== 'string') {
            return sendJson(res, 400, { error: 'draft string is required' });
          }
          const updated = db.updateLeadDmDraft(id, {
            dmDraft: body.draft,
            dmLanguage: body.language ?? lead.dmLanguage,
            dmSelectedRole: body.role ?? lead.dmSelectedRole,
          });
          const warnings = detectDraftWarnings(lead, dmProfile, isLocal);
          return sendJson(res, 200, { lead: updated, warnings });
        }

        if (req.method === 'GET') {
          const warnings = detectDraftWarnings(lead, dmProfile, isLocal);
          return sendJson(res, 200, {
            draft: lead.dmDraft,
            language: lead.dmLanguage,
            role: lead.dmSelectedRole,
            warnings,
            isLocalProfile: isLocal,
          });
        }
      }

      const dmPrefillMatch = pathname.match(/^\/api\/leads\/(\d+)\/dm-prefill$/);
      if (dmPrefillMatch?.[1] && req.method === 'POST') {
        if (jobManager.isBusy()) {
          return sendJson(res, 409, {
            ok: false,
            stage: 'busy',
            message: `Browser profile is busy (${jobManager.getLockOwner()}). Wait until it finishes or cancel the scrape first.`,
            profileUrl: '',
            fallbackUrl: '',
          });
        }
        const id = Number(dmPrefillMatch[1]);
        const lead = db.getLead(id);
        if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
        const raw = await readBody(req);
        const body = raw.trim() ? (JSON.parse(raw) as { draft?: string }) : {};
        const draftText = (body.draft ?? lead.dmDraft ?? '').trim();
        if (!draftText) {
          return sendJson(res, 400, { error: 'Generate or enter a DM draft first.' });
        }
        // Persist latest draft before opening composer; do NOT change lead status to applied
        db.updateLeadDmDraft(id, { dmDraft: draftText, markPrepared: true });
        const result = await openAndPrefillDm(paths, lead.author, draftText);
        return sendJson(res, 200, result);
      }

      const emailDraftMatch = pathname.match(/^\/api\/leads\/(\d+)\/email-draft$/);
      if (emailDraftMatch?.[1]) {
        const id = Number(emailDraftMatch[1]);
        const lead = db.getLead(id);
        if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
        const { profile: dmProfile, isLocal } = loadDmProfile(paths.root);

        if (req.method === 'POST') {
          const raw = await readBody(req);
          const body = raw.trim()
            ? (JSON.parse(raw) as { language?: DmLanguage; role?: string; useLlm?: boolean })
            : {};
          const generated = generateDeterministicEmail(lead, configs.profile, dmProfile, {
            language: body.language,
            role: body.role,
          });
          let finalBody = generated.body;
          let usedLlm = false;
          let llmModel: string | null = null;
          let llmError: string | null = null;
          if (body.useLlm) {
            const llmRes = await generateDraftWithLlm({
              kind: 'email',
              lead,
              baseDraft: generated.body,
              dmProfile,
              language: generated.language,
              role: generated.role,
            });
            llmModel = llmRes.model;
            if (llmRes.text) {
              finalBody = llmRes.text;
              usedLlm = true;
            } else {
              llmError = llmRes.error;
            }
          }
          const updated = db.updateLeadEmailDraft(id, {
            subject: generated.subject,
            body: finalBody,
            language: generated.language,
            role: generated.role,
          });
          return sendJson(res, 200, {
            subject: generated.subject,
            body: finalBody,
            language: generated.language,
            role: generated.role,
            warnings: detectDraftWarnings(lead, dmProfile, isLocal),
            usedLlm,
            llmModel,
            llmError,
            lead: updated,
          });
        }

        if (req.method === 'PATCH') {
          const raw = await readBody(req);
          const body = JSON.parse(raw) as {
            subject?: string;
            body?: string;
            language?: DmLanguage;
            role?: string;
          };
          if (typeof body.subject !== 'string' || typeof body.body !== 'string') {
            return sendJson(res, 400, { error: 'subject and body strings are required' });
          }
          const updated = db.updateLeadEmailDraft(id, {
            subject: body.subject,
            body: body.body,
            language: body.language ?? lead.dmLanguage,
            role: body.role ?? lead.dmSelectedRole,
          });
          return sendJson(res, 200, { lead: updated });
        }
      }

      if (pathname === '/api/sources' && req.method === 'GET') {
        const newestDates = db.listNewestPostedAt('search');
        return sendJson(res, 200, {
          lookbackDays: configs.sources.lookbackDays,
          sources: configs.sources.sources.map((s) => ({
            id: s.id,
            type: s.type,
            label: s.label,
            query: s.query,
            enabled: s.enabled,
            lastScrapedAt: newestDates[s.id.toLowerCase()] ?? null,
          })),
        });
      }

      if (pathname === '/api/scrape/status' && req.method === 'GET') {
        return sendJson(res, 200, jobManager.getSnapshot());
      }

      if (pathname === '/api/scrape/stream' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        const unsubscribe = jobManager.subscribe((snapshot) => {
          res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
        });
        req.on('close', () => {
          unsubscribe();
        });
        return;
      }

      if (pathname === '/api/accounts' && req.method === 'GET') {
        const newestDates = db.listNewestPostedAt('accounts');
        return sendJson(res, 200, {
          lookbackDays: configs.accounts.lookbackDays,
          discovery: configs.accounts.discovery,
          accounts: configs.accounts.accounts.map((a) => ({
            ...a,
            lastScrapedAt: newestDates[a.handle.toLowerCase()] ?? null,
          })),
          discovered: db.listDiscoveredAccounts(100),
        });
      }

      if (pathname === '/api/accounts' && req.method === 'POST') {
        const raw = await readBody(req);
        const body = raw.trim() ? (JSON.parse(raw) as { handle?: string }) : {};
        const handle = sanitizeHandle(body.handle ?? '');
        if (!handle) {
          return sendJson(res, 400, { error: 'Valid Threads handle is required.' });
        }
        const exists = configs.accounts.accounts.find((a) => a.handle.toLowerCase() === handle);
        if (exists) {
          exists.enabled = true;
          saveAccountsConfig(configs.accounts, paths.root);
          return sendJson(res, 200, { account: exists, accounts: configs.accounts.accounts });
        }
        const entry = {
          handle,
          enabled: true,
          addedSource: 'manual' as const,
        };
        configs.accounts.accounts.push(entry);
        saveAccountsConfig(configs.accounts, paths.root);
        return sendJson(res, 201, { account: entry, accounts: configs.accounts.accounts });
      }

      if (pathname === '/api/accounts/discover' && req.method === 'POST') {
        if (isDmBrowserOpen()) {
          return sendJson(res, 409, {
            ok: false,
            error: 'Close the open DM Pre-fill Chromium window before running account discovery.',
          });
        }
        const raw = await readBody(req);
        const body = raw.trim() ? (JSON.parse(raw) as { headless?: boolean }) : {};
        const result = jobManager.startAccountDiscovery(paths, configs, db, {
          headless: typeof body.headless === 'boolean' ? body.headless : undefined,
        });
        return sendJson(res, result.ok ? 202 : 409, result);
      }

      const discoveredActionMatch = pathname.match(
        /^\/api\/accounts\/discovered\/([^/]+)\/(approve|reject)$/
      );
      if (discoveredActionMatch?.[1] && discoveredActionMatch[2] && req.method === 'POST') {
        const handle = sanitizeHandle(discoveredActionMatch[1]);
        const action = discoveredActionMatch[2];
        if (!handle) return sendJson(res, 400, { error: 'Invalid handle.' });

        if (action === 'reject') {
          const updated = db.setDiscoveredAccountStatus(handle, 'rejected');
          if (!updated) return sendJson(res, 404, { error: 'Candidate not found.' });
          return sendJson(res, 200, {
            discovered: updated,
            accounts: configs.accounts.accounts,
          });
        }

        const updated = db.setDiscoveredAccountStatus(handle, 'approved');
        if (!updated) return sendJson(res, 404, { error: 'Candidate not found.' });
        const existing = configs.accounts.accounts.find((a) => a.handle.toLowerCase() === handle);
        if (existing) {
          existing.enabled = true;
          existing.displayName = updated.displayName || existing.displayName;
          existing.followers = updated.followers ?? existing.followers;
          existing.bio = updated.bio || existing.bio;
          existing.jobPostRatio = updated.jobPostRatio;
        } else {
          configs.accounts.accounts.push({
            handle,
            enabled: true,
            displayName: updated.displayName,
            followers: updated.followers,
            bio: updated.bio,
            jobPostRatio: updated.jobPostRatio,
            addedSource: 'discovered',
          });
        }
        saveAccountsConfig(configs.accounts, paths.root);
        return sendJson(res, 200, {
          discovered: updated,
          accounts: configs.accounts.accounts,
        });
      }

      const accountHandleMatch = pathname.match(/^\/api\/accounts\/([^/]+)$/);
      if (accountHandleMatch?.[1]) {
        const handle = sanitizeHandle(accountHandleMatch[1]);
        if (!handle) return sendJson(res, 400, { error: 'Invalid handle.' });
        if (req.method === 'PATCH') {
          const raw = await readBody(req);
          const body = raw.trim() ? (JSON.parse(raw) as { enabled?: boolean }) : {};
          const entry = configs.accounts.accounts.find((a) => a.handle.toLowerCase() === handle);
          if (!entry) return sendJson(res, 404, { error: 'Account not found.' });
          if (typeof body.enabled === 'boolean') entry.enabled = body.enabled;
          saveAccountsConfig(configs.accounts, paths.root);
          return sendJson(res, 200, { account: entry, accounts: configs.accounts.accounts });
        }
        if (req.method === 'DELETE') {
          const idx = configs.accounts.accounts.findIndex((a) => a.handle.toLowerCase() === handle);
          if (idx < 0) return sendJson(res, 404, { error: 'Account not found.' });
          configs.accounts.accounts.splice(idx, 1);
          saveAccountsConfig(configs.accounts, paths.root);
          return sendJson(res, 200, { deleted: handle, accounts: configs.accounts.accounts });
        }
      }

      if (pathname === '/api/scrape/start' && req.method === 'POST') {
        if (isDmBrowserOpen()) {
          return sendJson(res, 409, {
            ok: false,
            error: 'Close the open DM Pre-fill Chromium window before starting a scrape (both share data/browser-profile).',
          });
        }
        const raw = await readBody(req);
        const body = raw.trim()
          ? (JSON.parse(raw) as {
              dataset?: DatasetKind;
              sourceIds?: string[];
              handles?: string[];
              lookbackDays?: number;
              sinceLastScrape?: boolean;
              headless?: boolean;
            })
          : {};
        const result =
          body.dataset === 'accounts'
            ? jobManager.startAccountsScrape(paths, configs, db, {
                handles: Array.isArray(body.handles) ? body.handles : undefined,
                lookbackDays: typeof body.lookbackDays === 'number' ? body.lookbackDays : undefined,
                sinceLastScrape:
                  typeof body.sinceLastScrape === 'boolean' ? body.sinceLastScrape : undefined,
                headless: typeof body.headless === 'boolean' ? body.headless : undefined,
              })
            : jobManager.startScrape(paths, configs, db, {
                sourceIds: Array.isArray(body.sourceIds) ? body.sourceIds : undefined,
                lookbackDays: typeof body.lookbackDays === 'number' ? body.lookbackDays : undefined,
                sinceLastScrape:
                  typeof body.sinceLastScrape === 'boolean' ? body.sinceLastScrape : undefined,
                headless: typeof body.headless === 'boolean' ? body.headless : undefined,
              });
        return sendJson(res, result.ok ? 202 : 409, result);
      }

      if (pathname === '/api/scrape/cancel' && req.method === 'POST') {
        return sendJson(res, 200, jobManager.cancelScrape());
      }

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        if (isDmBrowserOpen()) {
          return sendJson(res, 409, {
            ok: false,
            message: 'Close the open DM Pre-fill Chromium window first before opening Fix Login.',
          });
        }
        const result = await jobManager.openFixLogin(paths);
        return sendJson(res, result.ok ? 200 : 409, result);
      }

      if (pathname === '/api/stats' && req.method === 'GET') {
        return sendJson(res, 200, db.getStats(parseLeadQuery(reqUrl)));
      }

      if (pathname === '/api/runs' && req.method === 'GET') {
        const datasetParam = reqUrl.searchParams.get('dataset');
        const dataset = datasetParam ? parseDataset(datasetParam) : undefined;
        return sendJson(res, 200, { runs: db.listRuns(20, dataset) });
      }

      if (pathname === '/api/feedback' && req.method === 'GET') {
        const dataset = parseDataset(reqUrl.searchParams.get('dataset'));
        const allLeads = db.listLeads({ dataset, includeExcluded: false, limit: 1000 });
        return sendJson(res, 200, buildFeedbackReport(allLeads, configs.scoring));
      }

      if (pathname === '/api/profile' && req.method === 'GET') {
        return sendJson(res, 200, {
          homeCity: configs.profile.location.homeCity,
          preferredCities: configs.profile.location.preferredCities,
          domesticCities: configs.profile.location.domesticCities,
          experience: configs.profile.experience.summary,
          education: `${configs.profile.education.degree} (GPA ${configs.profile.education.gpa})`,
          english: configs.profile.languages.english,
          coreSkills: configs.profile.skills.core.map((s) => s.name),
          secondarySkills: configs.profile.skills.secondary.map((s) => s.name),
          thresholds: configs.scoring.thresholds,
        });
      }

      if (pathname === '/api/settings' && req.method === 'GET') {
        const { profile: dmProfile, isLocal: isLocalDmProfile } = loadDmProfile(paths.root);
        const recentPassed = db
          .listLeads({ dataset: 'search', includeExcluded: false, sortBy: 'pinScore', sortDir: 'desc', limit: 15 })
          .map((l) => ({
            id: l.id,
            author: l.author,
            roles: l.roles,
            label: `@${l.author} — ${l.roles[0] ?? 'Tech Role'} (${l.workMode})`,
          }));
        return sendJson(res, 200, {
          sources: configs.sources,
          accounts: {
            lookbackDays: configs.accounts.lookbackDays,
            maxScrollsPerAccount: configs.accounts.maxScrollsPerAccount,
            maxRootPostsPerAccount: configs.accounts.maxRootPostsPerAccount,
            maxAcceptedPerAccount: configs.accounts.maxAcceptedPerAccount,
            maxConsecutiveOldPosts: configs.accounts.maxConsecutiveOldPosts,
            maxConsecutiveExistingPosts: configs.accounts.maxConsecutiveExistingPosts,
            discovery: configs.accounts.discovery,
          },
          curatedAccountCount: configs.accounts.accounts.length,
          enabledAccountCount: configs.accounts.accounts.filter((a) => a.enabled).length,
          dmProfile,
          isLocalDmProfile,
          profile: configs.profile,
          scoring: configs.scoring,
          env: readEnvSettings(),
          sampleLeads: recentPassed,
          defaults: {
            sources: loadExampleJson<SourcesFileConfig>(paths.root, 'sources.example.json'),
            accounts: (() => {
              const ex = loadExampleJson<AccountsFileConfig>(paths.root, 'accounts.example.json');
              return {
                lookbackDays: ex.lookbackDays,
                maxScrollsPerAccount: ex.maxScrollsPerAccount,
                maxRootPostsPerAccount: ex.maxRootPostsPerAccount,
                maxAcceptedPerAccount: ex.maxAcceptedPerAccount,
                maxConsecutiveOldPosts: ex.maxConsecutiveOldPosts,
                maxConsecutiveExistingPosts: ex.maxConsecutiveExistingPosts,
                discovery: ex.discovery,
              };
            })(),
            dmProfile: loadExampleJson<DmProfileConfig>(paths.root, 'dm-profile.example.json'),
            profile: loadExampleJson<ProfileConfig>(paths.root, 'profile.example.json'),
            scoring: loadExampleJson<ScoringConfig>(paths.root, 'scoring.example.json'),
          },
        });
      }

      if (pathname === '/api/settings/sources' && req.method === 'PUT') {
        const body = await readJsonBody(req, res);
        if (!body.ok) return;
        const result = validateSourcesConfig(body.value);
        if (!result.ok) {
          return sendJson(res, 400, { ok: false, errors: result.errors });
        }
        saveJsonConfig('sources.json', result.value, paths.root);
        configs.sources = result.value;
        return sendJson(res, 200, { ok: true, sources: result.value });
      }

      if (pathname === '/api/settings/accounts' && req.method === 'PUT') {
        const body = await readJsonBody(req, res);
        if (!body.ok) return;
        const result = validateAccountsSettings(body.value, configs.accounts.accounts);
        if (!result.ok) {
          return sendJson(res, 400, { ok: false, errors: result.errors });
        }
        saveAccountsConfig(result.value, paths.root);
        configs.accounts = result.value;
        return sendJson(res, 200, {
          ok: true,
          accounts: {
            lookbackDays: result.value.lookbackDays,
            maxScrollsPerAccount: result.value.maxScrollsPerAccount,
            maxRootPostsPerAccount: result.value.maxRootPostsPerAccount,
            maxAcceptedPerAccount: result.value.maxAcceptedPerAccount,
            maxConsecutiveOldPosts: result.value.maxConsecutiveOldPosts,
            maxConsecutiveExistingPosts: result.value.maxConsecutiveExistingPosts,
            discovery: result.value.discovery,
          },
        });
      }

      if (pathname === '/api/settings/dm-profile' && req.method === 'PUT') {
        const body = await readJsonBody(req, res);
        if (!body.ok) return;
        const result = validateDmProfileConfig(body.value);
        if (!result.ok) {
          return sendJson(res, 400, { ok: false, errors: result.errors });
        }
        saveJsonConfig('dm-profile.local.json', result.value, paths.root);
        return sendJson(res, 200, { ok: true, dmProfile: result.value, isLocalDmProfile: true });
      }

      if (pathname === '/api/settings/profile' && req.method === 'PUT') {
        const body = await readJsonBody(req, res);
        if (!body.ok) return;
        const result = validateProfileConfig(body.value);
        if (!result.ok) {
          return sendJson(res, 400, { ok: false, errors: result.errors });
        }
        saveJsonConfig('profile.json', result.value, paths.root);
        configs.profile = result.value;
        return sendJson(res, 200, { ok: true, profile: result.value, rescoreRecommended: true });
      }

      if (pathname === '/api/settings/scoring' && req.method === 'PUT') {
        const body = await readJsonBody(req, res);
        if (!body.ok) return;
        const result = validateScoringConfig(body.value);
        if (!result.ok) {
          return sendJson(res, 400, { ok: false, errors: result.errors });
        }
        saveJsonConfig('scoring.json', result.value, paths.root);
        configs.scoring = result.value;
        return sendJson(res, 200, { ok: true, scoring: result.value, rescoreRecommended: true });
      }

      if (pathname === '/api/settings/profile-and-scoring' && req.method === 'PUT') {
        const body = await readJsonBody(req, res);
        if (!body.ok) return;
        const payload = body.value as { profile?: unknown; scoring?: unknown };
        const pRes = validateProfileConfig(payload?.profile);
        const sRes = validateScoringConfig(payload?.scoring);
        const combinedErrors = [
          ...(pRes.ok ? [] : pRes.errors.map((e) => `profile: ${e}`)),
          ...(sRes.ok ? [] : sRes.errors.map((e) => `scoring: ${e}`)),
        ];
        if (combinedErrors.length > 0 || !pRes.ok || !sRes.ok) {
          return sendJson(res, 400, { ok: false, errors: combinedErrors });
        }
        saveJsonConfig('profile.json', pRes.value, paths.root);
        saveJsonConfig('scoring.json', sRes.value, paths.root);
        configs.profile = pRes.value;
        configs.scoring = sRes.value;
        return sendJson(res, 200, {
          ok: true,
          profile: pRes.value,
          scoring: sRes.value,
          rescoreRecommended: true,
        });
      }

      if (pathname === '/api/settings/env' && req.method === 'PUT') {
        const body = await readJsonBody(req, res);
        if (!body.ok) return;
        const result = validateEnvPatch(body.value);
        if (!result.ok) {
          return sendJson(res, 400, { ok: false, errors: result.errors });
        }
        const env = updateEnvFile(paths.root, result.value);
        return sendJson(res, 200, { ok: true, env });
      }

      if (pathname === '/api/settings/dm-preview' && req.method === 'POST') {
        const parsedBody = await readJsonBody(req, res, true);
        if (!parsedBody.ok) return;
        const body = parsedBody.value as {
          dmProfile?: unknown;
          leadId?: number | null;
          language?: DmLanguage;
          kind?: 'dm' | 'email';
          useLlm?: boolean;
        };
        const validated = body.dmProfile
          ? validateDmProfileConfig(body.dmProfile)
          : { ok: true as const, value: loadDmProfile(paths.root).profile };
        if (!validated.ok) {
          return sendJson(res, 400, { ok: false, errors: validated.errors });
        }
        const dmProfile = validated.value;
        const lead =
          typeof body.leadId === 'number' && body.leadId > 0
            ? db.getLead(body.leadId) ?? buildSamplePreviewLead(configs.profile)
            : buildSamplePreviewLead(configs.profile);
        const dm = generateDeterministicDm(lead, configs.profile, dmProfile, {
          language: body.language,
        });
        const email = generateDeterministicEmail(lead, configs.profile, dmProfile, {
          language: body.language,
        });
        const warnings = detectDraftWarnings(lead, dmProfile, true);

        let llmText: string | null = null;
        let llmModel: string | null = null;
        let llmError: string | null = null;
        if (body.useLlm) {
          const kind = body.kind === 'email' ? 'email' : 'dm';
          const llmRes = await generateDraftWithLlm({
            kind,
            lead,
            baseDraft: kind === 'email' ? email.body : dm.draft,
            dmProfile,
            language: kind === 'email' ? email.language : dm.language,
            role: kind === 'email' ? email.role : dm.role,
          });
          llmText = llmRes.text;
          llmModel = llmRes.model;
          llmError = llmRes.error;
        }

        return sendJson(res, 200, {
          ok: true,
          lead: {
            id: lead.id,
            author: lead.author,
            url: lead.url,
            roles: lead.roles,
            workMode: lead.workMode,
          },
          dm,
          email,
          warnings,
          llmText,
          llmModel,
          llmError,
        });
      }

      if (pathname === '/api/settings/test-llm' && req.method === 'POST') {
        const parsedBody = await readJsonBody(req, res, true);
        if (!parsedBody.ok) return;
        const body = parsedBody.value as {
          llmProvider?: 'opencode' | 'http';
          opencodeModel?: string;
          llmApiUrl?: string;
          llmModel?: string;
          llmApiKey?: string;
        };
        const provider =
          body.llmProvider === 'http' || body.llmProvider === 'opencode'
            ? body.llmProvider
            : readEnvSettings().llmProvider;
        const started = Date.now();
        try {
          if (provider === 'http') {
            const envNow = readEnvSettings();
            const apiUrl = body.llmApiUrl?.trim() || envNow.llmApiUrl;
            const model = body.llmModel?.trim() || envNow.llmModel;
            const apiKey = body.llmApiKey?.trim() ? body.llmApiKey.trim() : undefined;
            const text = await runHttpLlmPrompt('Reply with exactly: OK', 20_000, {
              apiUrl,
              model,
              apiKey,
            });
            return sendJson(res, 200, {
              ok: true,
              provider: 'http',
              model,
              latencyMs: Date.now() - started,
              sample: text.slice(0, 120),
            });
          } else {
            const model = body.opencodeModel?.trim() || readEnvSettings().opencodeModel;
            const resObj = await runOpenCodePrompt('Reply with exactly: OK', {
              model,
              timeoutMs: 45_000,
            });
            return sendJson(res, 200, {
              ok: true,
              provider: 'opencode',
              model: resObj.model,
              latencyMs: Date.now() - started,
              sample: resObj.text.slice(0, 120),
            });
          }
        } catch (err) {
          return sendJson(res, 200, {
            ok: false,
            provider,
            model:
              provider === 'http'
                ? body.llmModel?.trim() || readEnvSettings().llmModel
                : body.opencodeModel?.trim() || readEnvSettings().opencodeModel,
            latencyMs: Date.now() - started,
            error: (err as Error).message,
          });
        }
      }

      if (pathname === '/api/rescore' && req.method === 'POST') {
        const datasetParam = reqUrl.searchParams.get('dataset');
        const dataset = datasetParam ? parseDataset(datasetParam) : undefined;
        const leads = db.listLeads({ dataset, includeExcluded: true, limit: 1000 });
        let rescored = 0;
        for (const lead of leads) {
          if (lead.excludeReason === 'duplicate') continue;
          const evalResult = evaluatePost(
            {
              url: lead.url,
              author: lead.author,
              text: lead.rawText,
              threadParts: lead.threadParts,
              links: lead.links,
              mediaUrls: lead.mediaUrls,
              tag: lead.tag,
              postedAt: lead.postedAt,
              sourceId: lead.sourceIds[0] ?? 'manual',
              dataset: lead.dataset,
            },
            configs.profile,
            configs.scoring
          );
          let finalEval = evalResult;
          if (finalEval.extracted.roles.length === 0 && lead.roles.length > 0) {
            // Preserve previously LLM-extracted roles and apply the same non-dev-only filter on rescore
            const hasTech = lead.roles.some(
              (r) => r.toLowerCase() !== 'non-dev role' && TECH_ROLE_TITLE_RE.test(r)
            );
            finalEval = {
              ...finalEval,
              extracted: {
                ...finalEval.extracted,
                roles: lead.roles,
              },
              ...(hasTech || finalEval.excluded
                ? {}
                : {
                    excluded: true,
                    excludeReason: 'non-dev-only',
                    pinScore: 0,
                    cvScore: 0,
                    passed: false,
                    highPriority: false,
                  }),
            };
          }
          db.updateEvaluation(lead.id, finalEval);
          rescored++;
        }
        return sendJson(res, 200, { rescored });
      }

      if (pathname === '/api/classify/stream' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        const send = (snap: ClassifySnapshot) => {
          res.write(`data: ${JSON.stringify(snap)}\n\n`);
        };
        classifySubscribers.add(send);
        send({ ...classifyState });
        req.on('close', () => {
          classifySubscribers.delete(send);
        });
        return;
      }

      if (pathname === '/api/classify' && req.method === 'POST') {
        if (classifyState.running) {
          return sendJson(res, 409, { ok: false, error: 'Classification already running.', snapshot: classifyState });
        }
        const dataset = parseDataset(reqUrl.searchParams.get('dataset'));
        const force = reqUrl.searchParams.get('force') === 'true';
        const candidates = db
          .listLeads({ dataset, includeExcluded: false, limit: 500 })
          .filter((l) => l.roles.length === 0 && (force || !l.llmSummary));

        const BATCH_SIZE = 12;
        const batchTotal = Math.ceil(candidates.length / BATCH_SIZE);

        if (candidates.length === 0) {
          classifyState = {
            running: false,
            done: true,
            dataset,
            batchIndex: 0,
            batchTotal: 0,
            totalCandidates: 0,
            processed: 0,
            keptTech: 0,
            excludedNonTech: 0,
            excludedNonJob: 0,
            errors: 0,
            model: '',
            message: 'No unclassified posts left to classify.',
          };
          broadcastClassify();
          return sendJson(res, 200, { ok: true, snapshot: classifyState });
        }

        classifyState = {
          running: true,
          done: false,
          dataset,
          batchIndex: 0,
          batchTotal,
          totalCandidates: candidates.length,
          processed: 0,
          keptTech: 0,
          excludedNonTech: 0,
          excludedNonJob: 0,
          errors: 0,
          model: '',
          message: `Starting ${batchTotal} batch(es) for ${candidates.length} posts...`,
        };
        broadcastClassify();

        void (async () => {
          for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
            const batchNum = Math.floor(i / BATCH_SIZE) + 1;
            const slice = candidates.slice(i, i + BATCH_SIZE);
            classifyState.batchIndex = batchNum;
            classifyState.message = `Running batch ${batchNum}/${batchTotal} (${slice.length} posts)...`;
            broadcastClassify();
            try {
              const out = await classifyPostsBatch(
                slice.map((l) => ({
                  id: l.id,
                  author: l.author,
                  text: [l.rawText, ...l.threadParts].join('\n'),
                }))
              );
              classifyState.model = out.model;
              for (const item of out.results) {
                db.applyLlmClassification(item.id, item);
                classifyState.processed++;
                if (!item.isJobPost) classifyState.excludedNonJob++;
                else if (!item.isTechRole) classifyState.excludedNonTech++;
                else classifyState.keptTech++;
              }
            } catch (err) {
              classifyState.errors++;
              console.error(`[CLASSIFY] Batch ${batchNum} failed:`, (err as Error).message);
            }
            broadcastClassify();
          }

          classifyState.running = false;
          classifyState.done = true;
          classifyState.message = `Done: ${classifyState.processed}/${classifyState.totalCandidates} enriched (${classifyState.keptTech} tech, ${classifyState.excludedNonTech} non-tech, ${classifyState.excludedNonJob} non-job — none removed).`;
          broadcastClassify();
        })();

        return sendJson(res, 202, { ok: true, snapshot: classifyState });
      }

      if (pathname === '/api/digest' && req.method === 'POST') {
        const dataset = parseDataset(reqUrl.searchParams.get('dataset'));
        const passed = db.listLeads({ dataset, includeExcluded: false, limit: 500 });
        const label = dataset === 'accounts' ? 'accounts-latest' : 'latest';
        const digestPaths = writeDigests(passed, paths.digestsDir, label);
        return sendJson(res, 200, { digestPaths, count: passed.length, dataset });
      }

      // Serve built React dashboard static assets
      if (fs.existsSync(staticDir)) {
        const safeRel = path.normalize(pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
        let filePath = path.join(staticDir, safeRel);
        if (!filePath.startsWith(staticDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(staticDir, 'index.html');
        }
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      sendJson(res, 200, {
        message: 'Dashboard not built yet. Run `npm run build:dashboard` then reload.',
      });
    } catch (err) {
      sendJson(res, 500, { error: (err as Error).message });
    }
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`[DASHBOARD] Serving on http://127.0.0.1:${port}`);
  });

  return server;
}
