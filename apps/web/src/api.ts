import type {
  AiUsageSummary,
  AppRuntimeInfo,
  ByokSettingsView,
  CvMetadata,
  DatasetKind,
  DmLanguage,
  DmWarning,
  LeadFilters,
  LeadRecord,
  LeadStatus,
  OnboardingProfilePayload,
  ParsedCvDraft,
  PerRoleCvFitItem,
  ProfileSummaryResponse,
  RescoreBatchResponse,
  RunRecord,
  StatsResponse,
  UserSessionInfo,
} from './types.ts';

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'include', ...init });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

export async function fetchRuntimeMeta(): Promise<AppRuntimeInfo> {
  return jsonFetch<AppRuntimeInfo>('/api/meta');
}

export async function fetchMe(): Promise<{
  user: UserSessionInfo;
  cv: CvMetadata | null;
  aiUsage: AiUsageSummary;
}> {
  return jsonFetch('/api/me');
}

export async function signUpEmail(payload: {
  name: string;
  email: string;
  password: string;
  turnstileToken?: string;
}): Promise<unknown> {
  return jsonFetch('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function signInEmail(payload: {
  email: string;
  password: string;
  turnstileToken?: string;
}): Promise<unknown> {
  return jsonFetch('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function signInGoogle(): Promise<void> {
  const res = await jsonFetch<{ url?: string; redirect?: boolean }>('/api/auth/sign-in/social', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'google', callbackURL: window.location.origin }),
  });
  if (res.url) {
    window.location.assign(res.url);
  }
}

export async function signOut(): Promise<void> {
  await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'include' }).catch(() => {});
}

export async function deleteAccount(): Promise<{ ok: boolean }> {
  return jsonFetch('/api/account', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  });
}

export async function uploadCv(
  file: File,
  extractedText: string
): Promise<{ ok: boolean; cv: CvMetadata }> {
  const form = new FormData();
  form.set('file', file);
  form.set('extractedText', extractedText);
  return jsonFetch('/api/cv', { method: 'POST', body: form });
}

export async function deleteCv(): Promise<{ ok: boolean }> {
  return jsonFetch('/api/cv', { method: 'DELETE' });
}

export async function parseCvText(extractedText: string): Promise<{
  ok: boolean;
  draft: ParsedCvDraft;
  aiUsage: AiUsageSummary;
}> {
  return jsonFetch('/api/onboarding/parse-cv', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ extractedText }),
  });
}

export async function completeOnboarding(
  payload: OnboardingProfilePayload
): Promise<{ ok: boolean; profileVersion: number; remainingToScore: number }> {
  return jsonFetch('/api/onboarding/complete', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function fetchCloudProfile(): Promise<{
  onboardingCompleted: boolean;
  profileVersion: number;
  onboardingPayload: OnboardingProfilePayload | null;
}> {
  return jsonFetch('/api/profile');
}

export async function saveCloudProfile(
  payload: OnboardingProfilePayload
): Promise<{ ok: boolean; profileVersion: number; remainingToScore: number }> {
  return jsonFetch('/api/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function fetchByokSettings(): Promise<{
  settings: ByokSettingsView;
  aiUsage: AiUsageSummary;
}> {
  return jsonFetch('/api/settings/byok');
}

export async function saveByokSettings(payload: {
  byokEnabled: boolean;
  byokApiUrl: string;
  byokModel: string;
  byokApiKey?: string;
  clearApiKey?: boolean;
  autoLlmDraft?: boolean;
}): Promise<{ ok: boolean; settings: ByokSettingsView }> {
  return jsonFetch('/api/settings/byok', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function triggerRescoreBatch(limit = 25): Promise<RescoreBatchResponse> {
  return jsonFetch('/api/rescore-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ limit }),
  });
}

function buildFilterParams(filters: LeadFilters): URLSearchParams {
  const params = new URLSearchParams();
  params.set('dataset', filters.dataset);
  params.set('status', filters.status);
  params.set('workMode', filters.workMode);
  params.set('locationTier', filters.locationTier);
  params.set('tag', filters.tag);
  params.set('sourceId', filters.sourceId);
  params.set('applyMethod', filters.applyMethod);
  if (filters.runId !== 'all') {
    params.set('runId', filters.runId);
    params.set('runMode', filters.runMode);
  }
  params.set('minPinScore', String(filters.minPinScore));
  params.set('minCvScore', String(filters.minCvScore));
  params.set('includeExcluded', String(filters.includeExcluded));
  params.set('sortBy', filters.sortBy);
  params.set('sortDir', filters.sortDir);
  if (filters.search.trim()) {
    params.set('search', filters.search.trim());
  }
  return params;
}

export async function fetchLeads(filters: LeadFilters): Promise<LeadRecord[]> {
  const params = buildFilterParams(filters);
  const data = await jsonFetch<{ leads: LeadRecord[] }>(`/api/leads?${params.toString()}`);
  return data.leads;
}

export async function fetchLeadDetail(id: number): Promise<{
  lead: LeadRecord;
  perRoleCvFit: PerRoleCvFitItem[];
}> {
  return jsonFetch(`/api/leads/${id}`);
}

export async function fetchTracker(
  options: {
    dataset?: DatasetKind | 'all';
    search?: string;
    sortBy?: 'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt';
    sortDir?: 'asc' | 'desc';
  } = {}
): Promise<{ pinned: LeadRecord[]; applied: LeadRecord[] }> {
  const params = new URLSearchParams();
  if (options.dataset) params.set('dataset', options.dataset);
  if (options.search?.trim()) params.set('search', options.search.trim());
  if (options.sortBy) params.set('sortBy', options.sortBy);
  if (options.sortDir) params.set('sortDir', options.sortDir);
  const qs = params.toString();
  return jsonFetch(`/api/tracker${qs ? `?${qs}` : ''}`);
}

export async function fetchStats(filters?: LeadFilters): Promise<StatsResponse> {
  const qs = filters ? `?${buildFilterParams(filters).toString()}` : '';
  return jsonFetch<StatsResponse>(`/api/stats${qs}`);
}

export async function fetchRuns(dataset?: DatasetKind): Promise<RunRecord[]> {
  const qs = dataset ? `?dataset=${encodeURIComponent(dataset)}` : '';
  const data = await jsonFetch<{ runs: RunRecord[] }>(`/api/runs${qs}`);
  return data.runs;
}

export async function updateLead(
  id: number,
  status: LeadStatus,
  notes?: string
): Promise<LeadRecord> {
  const data = await jsonFetch<{ lead: LeadRecord }>(`/api/leads/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, notes }),
  });
  return data.lead;
}

export async function bulkDismissLeads(payload: {
  dataset: DatasetKind;
  pinBelow: number | null;
  cvBelow: number | null;
  includeExcluded: boolean;
}): Promise<{ ok: boolean; dismissed: number; ids: number[] }> {
  return jsonFetch('/api/leads/bulk-dismiss', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function bulkRestoreLeads(
  ids: number[]
): Promise<{ ok: boolean; restored: number }> {
  return jsonFetch('/api/leads/bulk-restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}

export async function markLeadOpened(id: number): Promise<LeadRecord> {
  const data = await jsonFetch<{ lead: LeadRecord }>(`/api/leads/${id}/opened`, {
    method: 'POST',
  });
  return data.lead;
}

export async function generateDmDraft(
  id: number,
  options: { language?: DmLanguage; role?: string; useLlm?: boolean } = {}
): Promise<{
  draft: string;
  language: DmLanguage;
  role: string;
  warnings: DmWarning[];
  usedLlm: boolean;
  llmModel: string | null;
  llmError: string | null;
  lead: LeadRecord;
}> {
  return jsonFetch(`/api/leads/${id}/dm-draft`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
}

export async function fetchDmDraftInfo(id: number): Promise<{
  draft: string | null;
  language: DmLanguage | null;
  role: string | null;
  warnings: DmWarning[];
}> {
  return jsonFetch(`/api/leads/${id}/dm-draft`);
}

export async function saveDmDraft(
  id: number,
  payload: { draft: string; language?: DmLanguage; role?: string }
): Promise<{ lead: LeadRecord; warnings: DmWarning[] }> {
  return jsonFetch(`/api/leads/${id}/dm-draft`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function generateEmailDraft(
  id: number,
  options: { language?: DmLanguage; role?: string; useLlm?: boolean } = {}
): Promise<{
  subject: string;
  body: string;
  language: DmLanguage;
  role: string;
  warnings: DmWarning[];
  usedLlm: boolean;
  llmModel: string | null;
  llmError: string | null;
  lead: LeadRecord;
}> {
  return jsonFetch(`/api/leads/${id}/email-draft`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
}

export async function saveEmailDraft(
  id: number,
  payload: { subject: string; body: string; language?: DmLanguage; role?: string }
): Promise<{ lead: LeadRecord }> {
  return jsonFetch(`/api/leads/${id}/email-draft`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function fetchProfileSummary(): Promise<ProfileSummaryResponse> {
  return jsonFetch<ProfileSummaryResponse>('/api/profile/summary');
}
