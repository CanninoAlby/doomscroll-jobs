export type LeadStatus = 'new' | 'pinned' | 'applied' | 'dismissed';

export type DatasetKind = 'search' | 'accounts';

export type WorkMode = 'Remote' | 'Hybrid' | 'WFO' | 'Unknown';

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

export const ALL_ROLE_FAMILIES: readonly RoleFamily[] = [
  'engineering',
  'data',
  'design',
  'product',
  'qa',
  'marketing',
  'content',
  'finance',
  'admin_ops',
  'hr',
  'sales_bd',
  'support',
] as const;

export type SeniorityLevel = 'intern' | 'entry' | 'mid' | 'senior' | 'lead' | 'any';

export interface CuratedAccountEntry {
  handle: string;
  enabled: boolean;
  displayName?: string;
  followers?: number | null;
  bio?: string;
  jobPostRatio?: number | null;
  addedSource?: 'seed' | 'manual' | 'discovered';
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

export interface AccountsFileConfig {
  lookbackDays: number;
  maxScrollsPerAccount: number;
  maxRootPostsPerAccount?: number;
  maxAcceptedPerAccount?: number;
  maxConsecutiveOldPosts?: number;
  maxConsecutiveExistingPosts?: number;
  discovery: AccountDiscoveryConfig;
  accounts: CuratedAccountEntry[];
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

export type DmLanguage = 'id' | 'en';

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

export interface DmWarning {
  code:
    | 'non_dm_preferred'
    | 'asks_salary'
    | 'asks_portfolio'
    | 'asks_cv'
    | 'missing_cv_link'
    | 'experience_stretch'
    | 'missing_local_profile';
  message: string;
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
  roleFamilies?: RoleFamily[];
  targetRoles?: string[];
  preferredWorkModes?: WorkMode[];
  seniority?: SeniorityLevel;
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

export interface RawThreadPost {
  url: string;
  author: string;
  text: string;
  threadParts: string[];
  links: string[];
  mediaUrls?: string[];
  tag: string | null;
  postedAt: string | null;
  sourceId: string;
  dataset?: DatasetKind;
  hasThreadFraction?: boolean;
}

export interface ExtractedFields {
  roles: string[];
  roleCategories: Array<'dev' | 'eng' | 'non-dev'>;
  roleFamilies?: RoleFamily[];
  hasBoostedRole: boolean;
  location: string;
  locationTier: 'home' | 'east-java' | 'remote' | 'domestic' | 'unknown';
  workMode: WorkMode;
  salaryText: string | null;
  experienceText: string | null;
  experienceMinYears: number | null;
  experienceGap: 'fit' | 'stretch' | 'unknown';
  educationText: string | null;
  gpaMin: number | null;
  gpaStatus: 'clears' | 'below' | 'unknown';
  eligibilityText: string | null;
  seniorityText: string | null;
  companyText: string | null;
  applyMethods: string[];
  applyEmails: string[];
  emailSubjectHint: string | null;
  links: string[];
  isMultiPart: boolean;
  englishFriendlyRemote: boolean;
  coreSkills: string[];
  secondarySkills: string[];
  gapSkills: string[];
}

export interface EvaluationResult {
  excluded: boolean;
  excludeReason: string | null;
  pinScore: number;
  cvScore: number;
  pinBreakdown: ScoreBreakdownItem[];
  cvBreakdown: ScoreBreakdownItem[];
  extracted: ExtractedFields;
  passed: boolean;
  highPriority: boolean;
}

export interface LeadRecord {
  id: number;
  url: string;
  author: string;
  tag: string | null;
  postedAt: string | null;
  rawText: string;
  threadParts: string[];
  links: string[];
  mediaUrls: string[];
  sourceIds: string[];
  dataset: DatasetKind;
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
  contentHash: string;
  firstSeenRunId: number | null;
  lastSeenRunId: number | null;
  updatedInRunId: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
  openedAt: string | null;
}

export interface RunRecord {
  id: number;
  dataset: DatasetKind | 'discover_accounts';
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'completed' | 'paused_auth' | 'paused_challenge' | 'cancelled' | 'failed';
  sourcesScanned: number;
  postsSeen: number;
  postsNew: number;
  postsUpdated: number;
  postsDeduped: number;
  postsPassed: number;
  postsExcluded: number;
  errorMessage: string | null;
}

export interface LlmEnrichment {
  company?: string | null;
  roles?: string[];
  workMode?: WorkMode;
  location?: string | null;
  salary?: string | null;
  summary?: string | null;
}

// --- Multi-user Cloud Runtime Contracts ---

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

export interface IngestRunMetadata {
  dataset: DatasetKind;
  startedAt: string;
  finishedAt: string | null;
  status: RunRecord['status'];
  sourcesScanned: number;
  postsSeen: number;
  errorMessage?: string | null;
}

export interface IngestBatchRequest {
  dataset: DatasetKind;
  run?: IngestRunMetadata;
  posts: RawThreadPost[];
}

export interface IngestBatchResponse {
  ok: boolean;
  runId: number;
  postsSeen: number;
  postsNew: number;
  postsUpdated: number;
  postsDeduped: number;
  postsSkipped: number;
}
