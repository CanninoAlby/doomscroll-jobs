export type LeadStatus = 'new' | 'pinned' | 'applied' | 'dismissed';
export type DatasetKind = 'search' | 'accounts';
export type WorkMode = 'Remote' | 'Hybrid' | 'WFO' | 'Unknown';
export type DmLanguage = 'id' | 'en';
export type ScrapeJobMode = 'search' | 'accounts' | 'discover_accounts';

export interface CuratedAccountEntry {
  handle: string;
  enabled: boolean;
  displayName?: string;
  followers?: number | null;
  bio?: string;
  jobPostRatio?: number | null;
  addedSource?: 'seed' | 'manual' | 'discovered';
  lastScrapedAt?: string | null;
}

export interface AccountDiscoveryConfig {
  minFollowers: number;
  minJobPostRatio: number;
  minSampledPosts: number;
  maxSamplePosts: number;
  maxCandidatesPerRun: number;
  queries: string[];
  hiringBioKeywords: string[];
}

export interface DiscoveredAccountRecord {
  handle: string;
  displayName: string;
  bio: string;
  followers: number | null;
  jobPostRatio: number;
  sampledPosts: number;
  jobPosts: number;
  matchedKeyword: string | null;
  passedCriteria: boolean;
  rejectReason: string | null;
  status: 'candidate' | 'approved' | 'rejected';
  discoveredFrom: string;
  discoveredAt: string;
}

export interface AccountsResponse {
  lookbackDays: number;
  discovery: AccountDiscoveryConfig;
  accounts: CuratedAccountEntry[];
  discovered: DiscoveredAccountRecord[];
}

export interface DmWarning {
  code: string;
  message: string;
}

export interface DmPrefillResponse {
  ok: boolean;
  stage: string;
  message: string;
  profileUrl: string;
  fallbackUrl: string;
  activeUrl?: string;
}

export interface ScoreBreakdownItem {
  key: string;
  label: string;
  points: number;
  detail: string;
}

export interface PerRoleCvFitItem {
  role: string;
  score: number;
  isTech: boolean;
  skills: string[];
  workMode: string | null;
  experience: string | null;
  matchedSnippet: string | null;
}

export interface LeadRecord {
  id: number;
  dataset: DatasetKind;
  url: string;
  author: string;
  tag: string | null;
  postedAt: string | null;
  rawText: string;
  threadParts: string[];
  links: string[];
  mediaUrls: string[];
  sourceIds: string[];
  roles: string[];
  location: string;
  locationTier: string;
  workMode: WorkMode;
  salaryText: string | null;
  experienceText: string | null;
  experienceMinYears: number | null;
  experienceGap: string;
  educationText: string | null;
  gpaMin: number | null;
  gpaStatus: string;
  eligibilityText: string | null;
  seniorityText: string | null;
  companyText: string | null;
  applyMethods: string[];
  applyEmails: string[];
  emailSubjectHint: string | null;
  englishFriendlyRemote: boolean;
  coreSkills: string[];
  secondarySkills: string[];
  gapSkills: string[];
  pinScore: number;
  cvScore: number;
  pinBreakdown: ScoreBreakdownItem[];
  cvBreakdown: ScoreBreakdownItem[];
  excluded: boolean;
  excludeReason: string | null;
  passed: boolean;
  highPriority: boolean;
  status: LeadStatus;
  notes: string;
  dmDraft: string | null;
  dmLanguage: DmLanguage | null;
  dmSelectedRole: string | null;
  dmPreparedAt: string | null;
  emailSubjectDraft: string | null;
  emailBodyDraft: string | null;
  llmSummary: string | null;
  firstSeenRunId: number | null;
  lastSeenRunId: number | null;
  updatedInRunId: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface RunRecord {
  id: number;
  dataset?: string;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  sourcesScanned: number;
  postsSeen: number;
  postsNew: number;
  postsUpdated: number;
  postsDeduped: number;
  postsPassed: number;
  postsExcluded: number;
  errorMessage: string | null;
}

export interface SourceSummary {
  id: string;
  type: 'search' | 'tag';
  label: string;
  query: string;
  enabled: boolean;
  lastScrapedAt?: string | null;
}

export interface ScrapeSummary {
  runId: number;
  status: string;
  sourcesScanned: number;
  postsSeen: number;
  postsNew: number;
  postsNewPassed: number;
  postsUpdated: number;
  postsDeduped: number;
  postsPassed: number;
  postsExcluded: number;
  threadExpansions: number;
  errorMessage?: string;
}

export interface ScrapeSnapshot {
  lockOwner: 'idle' | 'scraping' | 'login' | 'dm_prefill';
  mode: ScrapeJobMode;
  phase: 'idle' | 'scanning' | 'expanding' | 'saving' | 'done';
  runId: number | null;
  sourceIndex: number;
  sourceTotal: number;
  sourceLabel: string | null;
  expandIndex: number;
  expandTotal: number;
  postsSeen: number;
  logs: string[];
  lastSummary: ScrapeSummary | null;
  cancelling: boolean;
}

export interface ClassifySnapshot {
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

export interface FacetItem {
  value: string;
  count: number;
}

export interface StatsResponse {
  total: number;
  passed: number;
  excluded: number;
  byStatus: Record<LeadStatus, number>;
  avgPinScore: number;
  avgCvScore: number;
  remoteCount: number;
  eastJavaCount: number;
  tags: FacetItem[];
  sources: FacetItem[];
  applyMethods: FacetItem[];
  latestCompletedRunId: number | null;
}

export interface FeedbackReport {
  generatedAt: string;
  pinnedCount: number;
  dismissedCount: number;
  topPinnedTags: Array<{ token: string; count: number }>;
  topPinnedRoles: Array<{ role: string; count: number }>;
  topDismissedRoles: Array<{ role: string; count: number }>;
  topPinnedSkills: Array<{ skill: string; count: number }>;
  topDismissedSkills: Array<{ skill: string; count: number }>;
  suggestedWeightAdjustments: Array<{
    field: string;
    current: number | string;
    suggested: string;
    reason: string;
  }>;
}

export interface LeadFilters {
  dataset: DatasetKind;
  status: LeadStatus | 'all';
  workMode: WorkMode | 'all';
  locationTier: string;
  tag: string;
  sourceId: string;
  applyMethod: string;
  runId: string;
  runMode: 'any' | 'new' | 'updated';
  minPinScore: number;
  minCvScore: number;
  includeExcluded: boolean;
  search: string;
  sortBy: 'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt';
  sortDir: 'asc' | 'desc';
}
