export type LeadStatus = 'new' | 'pinned' | 'applied' | 'dismissed';
export type DatasetKind = 'search' | 'accounts';
export type WorkMode = 'Remote' | 'Hybrid' | 'WFO' | 'Unknown';
export type DmLanguage = 'id' | 'en';
export type ScrapeJobMode = 'search' | 'accounts' | 'discover_accounts';
export type RoleFamily =
  | 'engineering'
  | 'data'
  | 'design'
  | 'product'
  | 'qa'
  | 'marketing'
  | 'content'
  | 'finance'
  | 'admin_ops'
  | 'hr'
  | 'sales_bd'
  | 'support';
export type SeniorityLevel = 'intern' | 'entry' | 'mid' | 'senior' | 'lead' | 'any';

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
  roleFamily?: RoleFamily | null;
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
  roleFamilies?: RoleFamily[];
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
  openedAt: string | null;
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

export type DraftDefaultLanguage = 'auto' | DmLanguage;

export interface DraftPreferences {
  defaultLanguage?: DraftDefaultLanguage;
  dmMaxWords?: number;
  emailMaxWords?: number;
  customToneNotes?: string;
  emailSubjectTemplateId?: string;
  emailSubjectTemplateEn?: string;
}

export interface DmAnglePair {
  id: string;
  en: string;
}

export interface DmProfileConfig {
  fullName: string;
  email: string;
  linkedinUrl: string;
  githubUrl: string;
  cvUrl: string;
  portfolioUrl: string;
  headline: string;
  locationLabel?: string;
  locationLabelId?: string;
  educationLine?: string;
  educationLineId?: string;
  experienceSummary?: string;
  experienceSummaryId?: string;
  primaryStack?: string;
  cvFactSheet?: string;
  angleHighlights?: {
    ai?: DmAnglePair;
    mobile?: DmAnglePair;
    backend?: DmAnglePair;
    enterprise?: DmAnglePair;
    web?: DmAnglePair;
  };
  draftPreferences?: DraftPreferences;
}

export interface SourceConfig {
  id: string;
  type: 'search' | 'tag';
  label: string;
  query: string;
  tagId?: string;
  useAfterDate?: boolean;
  enabled: boolean;
  roleFamilies?: RoleFamily[];
}

export interface SourcesFileConfig {
  lookbackDays: number;
  maxScrollsPerSource: number;
  maxPostsPerSource?: number;
  maxAcceptedPerSource?: number;
  maxPostsSinceLastAccepted?: number;
  maxConsecutiveOldPosts?: number;
  maxConsecutiveExistingPosts?: number;
  maxThreadExpansionsPerRun: number;
  dedupeWindowDays: number;
  pacing: {
    minDelayMs: number;
    maxDelayMs: number;
    scrollWaitMs: number;
    betweenSourcesMs: number;
  };
  sources: SourceConfig[];
}

export interface AccountsSettingsConfig {
  lookbackDays: number;
  maxScrollsPerAccount: number;
  maxRootPostsPerAccount?: number;
  maxAcceptedPerAccount?: number;
  maxConsecutiveOldPosts?: number;
  maxConsecutiveExistingPosts?: number;
  discovery: AccountDiscoveryConfig;
}

export interface SkillRule {
  name: string;
  patterns: string[];
}

export interface ProfileConfig {
  location: {
    homeCity: string;
    preferredCities: string[];
    domesticCities: string[];
  };
  experience: {
    yearsApproximate: number;
    summary: string;
  };
  education: {
    degree: string;
    status: string;
    gpa: number;
    gpaScale: number;
  };
  languages: {
    indonesian: string;
    english: string;
  };
  skills: {
    core: SkillRule[];
    secondary: SkillRule[];
    watchlistGaps: SkillRule[];
  };
}

export interface RoleRule {
  id: string;
  label: string;
  category: 'dev' | 'eng' | 'non-dev';
  priority: 'boost' | 'normal' | 'penalty';
  patterns: string[];
  roleFamily?: RoleFamily;
}

export interface ExclusionRule {
  reason: string;
  patterns: string[];
}

export interface ScoringConfig {
  thresholds: {
    minPassPinScore: number;
    highPriorityPinScore: number;
    minPassCvScore: number;
  };
  pinWeights: {
    hiringIntent: number;
    roleMatch: number;
    fullStackWebBoost: number;
    locationOrRemote: number;
    applyChannel: number;
    structuredDetails: number;
    preferredTag: number;
    nonDevRolePenalty: number;
  };
  cvWeights: {
    remoteBonus: number;
    homeOrEastJavaBonus: number;
    domesticIndonesiaBonus: number;
    coreSkillPerHit: number;
    coreSkillCap: number;
    secondarySkillPerHit: number;
    secondarySkillCap: number;
    roleAffinityFullStackBackend: number;
    roleAffinityOtherDev: number;
    experienceFitBonus: number;
    gpaClearBonus: number;
    englishRemoteBonus: number;
  };
  hiringIntentPatterns: string[];
  negativeHardExclusions: ExclusionRule[];
  roles: RoleRule[];
  preferredTags: string[];
  applyChannelPatterns: {
    dm: string[];
    form: string[];
    email: string[];
    ats: string[];
  };
}

export interface EnvSettingsView {
  llmProvider: 'opencode' | 'http';
  opencodeModel: string;
  llmEnabled: boolean;
  llmApiUrl: string;
  llmModel: string;
  hasApiKey: boolean;
  threadsHeadless: boolean;
}

export interface EnvSettingsPatch {
  llmProvider?: 'opencode' | 'http';
  opencodeModel?: string;
  llmEnabled?: boolean;
  llmApiUrl?: string;
  llmModel?: string;
  llmApiKey?: string;
  clearApiKey?: boolean;
  threadsHeadless?: boolean;
}

export interface SampleLeadOption {
  id: number;
  author: string;
  roles: string[];
  label: string;
}

export interface SettingsPayload {
  sources: SourcesFileConfig;
  accounts: AccountsSettingsConfig;
  curatedAccountCount: number;
  enabledAccountCount: number;
  dmProfile: DmProfileConfig;
  isLocalDmProfile: boolean;
  profile: ProfileConfig;
  scoring: ScoringConfig;
  env: EnvSettingsView;
  sampleLeads: SampleLeadOption[];
  defaults: {
    sources: SourcesFileConfig;
    accounts: AccountsSettingsConfig;
    dmProfile: DmProfileConfig;
    profile: ProfileConfig;
    scoring: ScoringConfig;
  };
}

export interface DmPreviewResponse {
  ok: boolean;
  lead: {
    id: number;
    author: string;
    url: string;
    roles: string[];
    workMode: WorkMode;
  };
  dm: { draft: string; language: DmLanguage; role: string };
  email: { subject: string; body: string; language: DmLanguage; role: string };
  warnings: DmWarning[];
  llmText: string | null;
  llmModel: string | null;
  llmError: string | null;
}

export interface TestLlmResponse {
  ok: boolean;
  provider: 'opencode' | 'http';
  model: string;
  latencyMs: number;
  sample?: string;
  error?: string;
}

export interface ProfileSummaryResponse {
  homeCity: string;
  preferredCities: string[];
  domesticCities: string[];
  experience: string;
  education: string;
  english: string;
  coreSkills: string[];
  secondarySkills: string[];
  thresholds: ScoringConfig['thresholds'];
}

export interface AppRuntimeInfo {
  mode: 'local' | 'cloud';
  features: {
    auth: boolean;
    onboarding: boolean;
    dmBrowserPrefill: boolean;
    localScrapeControl: boolean;
    byokAi: boolean;
    googleOAuth: boolean;
    turnstile: boolean;
    publicSignup?: boolean;
  };
  turnstileSiteKey?: string | null;
  lastIngestAt?: string | null;
}

export interface UserSessionInfo {
  id: string;
  email: string;
  name: string;
  onboardingCompleted: boolean;
  profileVersion: number;
}

export interface CvMetadata {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  hasExtractedText: boolean;
}

export interface ParsedCvDraft {
  fullName: string;
  email: string;
  headline: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  homeCity: string;
  experienceYears: number;
  experienceSummary: string;
  educationDegree: string;
  educationStatus: string;
  educationGpa: number;
  englishLevel: string;
  indonesianLevel: string;
  roleFamilies: RoleFamily[];
  targetRoles: string[];
  coreSkills: string[];
  secondarySkills: string[];
  cvFactSheet: string;
  usedAi: boolean;
  fallbackReason?: string | null;
}

export interface OnboardingProfilePayload {
  roleFamilies: RoleFamily[];
  targetRoles: string[];
  preferredWorkModes: WorkMode[];
  seniority: SeniorityLevel;
  defaultLanguage: DraftDefaultLanguage;
  homeCity: string;
  preferredCities: string[];
  domesticCities: string[];
  experienceYears: number;
  experienceSummary: string;
  educationDegree: string;
  educationStatus: string;
  educationGpa: number;
  educationGpaScale: number;
  indonesianLevel: string;
  englishLevel: string;
  coreSkills: string[];
  secondarySkills: string[];
  fullName: string;
  email: string;
  headline: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  cvUrl: string;
  cvFactSheet: string;
  customToneNotes?: string;
}

export interface AiUsageSummary {
  dateUtc: string;
  cvParseUsed: number;
  cvParseLimit: number;
  draftLlmUsed: number;
  draftLlmLimit: number;
}

export interface ByokSettingsView {
  byokEnabled: boolean;
  byokApiUrl: string;
  byokModel: string;
  hasApiKey: boolean;
  autoLlmDraft: boolean;
}

export interface RescoreBatchResponse {
  ok: boolean;
  scored: number;
  remaining: number;
  profileVersion: number;
}
