import {
  buildSkillRulesFromNames,
  type DatasetKind,
  type DmLanguage,
  type DmProfileConfig,
  type ExtractedFields,
  type LeadRecord,
  type LeadStatus,
  type ProfileConfig,
  type RoleFamily,
  type RunRecord,
  type ScoreBreakdownItem,
  type SeniorityLevel,
  type WorkMode,
} from '@doomscroll/shared';

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface UserProfileRow {
  user_id: string;
  onboarding_completed: number;
  profile_version: number;
  role_families_json: string;
  target_roles_json: string;
  location_json: string;
  preferred_work_modes_json: string;
  seniority: string;
  experience_json: string;
  education_json: string;
  languages_json: string;
  skills_json: string;
  dm_profile_json: string;
  updated_at: string;
}

export function userProfileRowToConfigs(row: UserProfileRow): {
  profile: ProfileConfig;
  dmProfile: DmProfileConfig;
  onboardingCompleted: boolean;
  profileVersion: number;
} {
  const roleFamilies = parseJson<RoleFamily[]>(row.role_families_json, ['engineering']);
  const targetRoles = parseJson<string[]>(row.target_roles_json, []);
  const location = parseJson<ProfileConfig['location']>(row.location_json, {
    homeCity: '',
    preferredCities: [],
    domesticCities: ['jakarta', 'bandung', 'surabaya', 'yogyakarta', 'bali', 'indonesia'],
  });
  const preferredWorkModes = parseJson<WorkMode[]>(row.preferred_work_modes_json, [
    'Remote',
    'Hybrid',
    'WFO',
  ]);
  const experience = parseJson<ProfileConfig['experience']>(row.experience_json, {
    yearsApproximate: 0,
    summary: '',
  });
  const education = parseJson<ProfileConfig['education']>(row.education_json, {
    degree: '',
    status: '',
    gpa: 0,
    gpaScale: 4.0,
  });
  const languages = parseJson<ProfileConfig['languages']>(row.languages_json, {
    indonesian: 'Native',
    english: 'Working proficiency',
  });
  const skillsRaw = parseJson<{ core?: string[]; secondary?: string[]; watchlistGaps?: string[] }>(
    row.skills_json,
    {}
  );
  const dmProfile = parseJson<DmProfileConfig>(row.dm_profile_json, {
    fullName: '',
    email: '',
    linkedinUrl: '',
    githubUrl: '',
    cvUrl: '',
    portfolioUrl: '',
    headline: '',
  });

  const profile: ProfileConfig = {
    location,
    experience,
    education,
    languages,
    skills: {
      core: buildSkillRulesFromNames(skillsRaw.core ?? []),
      secondary: buildSkillRulesFromNames(skillsRaw.secondary ?? []),
      watchlistGaps: buildSkillRulesFromNames(skillsRaw.watchlistGaps ?? []),
    },
    roleFamilies,
    targetRoles,
    preferredWorkModes,
    seniority: (row.seniority || 'any') as SeniorityLevel,
  };

  return {
    profile,
    dmProfile,
    onboardingCompleted: row.onboarding_completed === 1,
    profileVersion: row.profile_version ?? 1,
  };
}

export interface JoinedLeadRow {
  id: number;
  dataset: string;
  url: string;
  author: string;
  tag: string | null;
  posted_at: string | null;
  raw_text: string;
  thread_parts_json: string;
  links_json: string;
  media_urls_json: string;
  source_ids_json: string;
  content_hash: string;
  extracted_json: string;
  llm_summary: string | null;
  first_seen_run_id: number | null;
  last_seen_run_id: number | null;
  updated_in_run_id: number | null;
  first_seen_at: string;
  last_seen_at: string;
  pin_score: number | null;
  cv_score: number | null;
  pin_breakdown_json: string | null;
  cv_breakdown_json: string | null;
  excluded: number | null;
  exclude_reason: string | null;
  passed: number | null;
  high_priority: number | null;
  user_extracted_json: string | null;
  status: string | null;
  notes: string | null;
  dm_draft: string | null;
  dm_language: string | null;
  dm_selected_role: string | null;
  dm_prepared_at: string | null;
  email_subject_draft: string | null;
  email_body_draft: string | null;
  opened_at: string | null;
}

export function joinedRowToLeadRecord(row: JoinedLeadRow): LeadRecord {
  const baseExtracted = parseJson<ExtractedFields>(row.extracted_json, {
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
  const userExtracted = row.user_extracted_json
    ? parseJson<Partial<ExtractedFields>>(row.user_extracted_json, {})
    : {};
  const merged: ExtractedFields = { ...baseExtracted, ...userExtracted };

  return {
    id: row.id,
    dataset: (row.dataset === 'accounts' ? 'accounts' : 'search') as DatasetKind,
    url: row.url,
    author: row.author,
    tag: row.tag,
    postedAt: row.posted_at,
    rawText: row.raw_text,
    threadParts: parseJson<string[]>(row.thread_parts_json, []),
    links: parseJson<string[]>(row.links_json, []),
    mediaUrls: parseJson<string[]>(row.media_urls_json, []),
    sourceIds: parseJson<string[]>(row.source_ids_json, []),
    roles: merged.roles,
    roleFamilies: merged.roleFamilies ?? [],
    location: merged.location,
    locationTier: merged.locationTier,
    workMode: merged.workMode,
    salaryText: merged.salaryText,
    experienceText: merged.experienceText,
    experienceMinYears: merged.experienceMinYears,
    experienceGap: merged.experienceGap,
    educationText: merged.educationText,
    gpaMin: merged.gpaMin,
    gpaStatus: merged.gpaStatus,
    eligibilityText: merged.eligibilityText,
    seniorityText: merged.seniorityText,
    companyText: merged.companyText,
    applyMethods: merged.applyMethods,
    applyEmails: merged.applyEmails,
    emailSubjectHint: merged.emailSubjectHint,
    englishFriendlyRemote: merged.englishFriendlyRemote,
    coreSkills: merged.coreSkills,
    secondarySkills: merged.secondarySkills,
    gapSkills: merged.gapSkills,
    pinScore: row.pin_score ?? 0,
    cvScore: row.cv_score ?? 0,
    pinBreakdown: parseJson<ScoreBreakdownItem[]>(row.pin_breakdown_json, []),
    cvBreakdown: parseJson<ScoreBreakdownItem[]>(row.cv_breakdown_json, []),
    excluded: (row.excluded ?? 0) === 1,
    excludeReason: row.exclude_reason,
    passed: (row.passed ?? 0) === 1,
    highPriority: (row.high_priority ?? 0) === 1,
    status: (row.status ?? 'new') as LeadStatus,
    notes: row.notes ?? '',
    dmDraft: row.dm_draft,
    dmLanguage: (row.dm_language ?? null) as DmLanguage | null,
    dmSelectedRole: row.dm_selected_role,
    dmPreparedAt: row.dm_prepared_at,
    emailSubjectDraft: row.email_subject_draft,
    emailBodyDraft: row.email_body_draft,
    llmSummary: row.llm_summary,
    contentHash: row.content_hash,
    firstSeenRunId: row.first_seen_run_id,
    lastSeenRunId: row.last_seen_run_id,
    updatedInRunId: row.updated_in_run_id,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    openedAt: row.opened_at,
  };
}

export interface IngestRunRow {
  id: number;
  dataset: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  sources_scanned: number;
  posts_seen: number;
  posts_new: number;
  posts_updated: number;
  posts_deduped: number;
  error_message: string | null;
}

export function ingestRunRowToRecord(row: IngestRunRow): RunRecord {
  return {
    id: row.id,
    dataset: (row.dataset === 'accounts' ? 'accounts' : 'search') as DatasetKind,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    status: row.status as RunRecord['status'],
    sourcesScanned: row.sources_scanned,
    postsSeen: row.posts_seen,
    postsNew: row.posts_new,
    postsUpdated: row.posts_updated,
    postsDeduped: row.posts_deduped,
    postsPassed: 0,
    postsExcluded: 0,
    errorMessage: row.error_message,
  };
}
