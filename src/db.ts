import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  canonicalizeThreadUrl,
  computeContentHash,
  isDuplicateJobPost,
} from './dedupe.js';
import type {
  DatasetKind,
  DiscoveredAccountRecord,
  DmLanguage,
  EvaluationResult,
  LeadRecord,
  LeadStatus,
  RawThreadPost,
  RunRecord,
  ScoreBreakdownItem,
  WorkMode,
} from './types.js';

interface RawLeadRow {
  id: number;
  dataset: string | null;
  url: string;
  author: string;
  tag: string | null;
  posted_at: string | null;
  raw_text: string;
  thread_parts_json: string;
  links_json: string;
  media_urls_json: string | null;
  source_ids_json: string;
  roles_json: string;
  location: string;
  location_tier: string;
  work_mode: string;
  salary_text: string | null;
  experience_text: string | null;
  experience_min_years: number | null;
  experience_gap: string;
  education_text: string | null;
  gpa_min: number | null;
  gpa_status: string;
  eligibility_text: string | null;
  seniority_text: string | null;
  company_text: string | null;
  apply_methods_json: string;
  apply_emails_json: string | null;
  email_subject_hint: string | null;
  english_friendly_remote: number;
  core_skills_json: string;
  secondary_skills_json: string;
  gap_skills_json: string;
  pin_score: number;
  cv_score: number;
  pin_breakdown_json: string;
  cv_breakdown_json: string;
  excluded: number;
  exclude_reason: string | null;
  passed: number;
  high_priority: number;
  status: string;
  notes: string;
  dm_draft: string | null;
  dm_language: string | null;
  dm_selected_role: string | null;
  dm_prepared_at: string | null;
  email_subject_draft: string | null;
  email_body_draft: string | null;
  llm_summary: string | null;
  content_hash: string;
  first_seen_run_id: number | null;
  last_seen_run_id: number | null;
  updated_in_run_id: number | null;
  first_seen_at: string;
  last_seen_at: string;
  opened_at: string | null;
}

interface RawRunRow {
  id: number;
  dataset: string | null;
  started_at: string;
  finished_at: string | null;
  status: string;
  sources_scanned: number;
  posts_seen: number;
  posts_new: number;
  posts_updated: number;
  posts_deduped: number | null;
  posts_passed: number;
  posts_excluded: number;
  error_message: string | null;
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface RawDiscoveredRow {
  handle: string;
  display_name: string;
  bio: string;
  followers: number | null;
  job_post_ratio: number;
  sampled_posts: number;
  job_posts: number;
  matched_keyword: string | null;
  passed_criteria: number;
  reject_reason: string | null;
  status: string;
  discovered_from: string;
  discovered_at: string;
}

function mapDiscoveredRow(row: RawDiscoveredRow): DiscoveredAccountRecord {
  return {
    handle: row.handle,
    displayName: row.display_name,
    bio: row.bio,
    followers: row.followers,
    jobPostRatio: row.job_post_ratio,
    sampledPosts: row.sampled_posts,
    jobPosts: row.job_posts,
    matchedKeyword: row.matched_keyword,
    passedCriteria: row.passed_criteria === 1,
    rejectReason: row.reject_reason,
    status: row.status as DiscoveredAccountRecord['status'],
    discoveredFrom: row.discovered_from,
    discoveredAt: row.discovered_at,
  };
}

function mapLeadRow(row: RawLeadRow): LeadRecord {
  return {
    id: row.id,
    dataset: (row.dataset === 'accounts' ? 'accounts' : 'search'),
    url: row.url,
    author: row.author,
    tag: row.tag,
    postedAt: row.posted_at,
    rawText: row.raw_text,
    threadParts: parseJson<string[]>(row.thread_parts_json, []),
    links: parseJson<string[]>(row.links_json, []),
    mediaUrls: parseJson<string[]>(row.media_urls_json ?? '[]', []),
    sourceIds: parseJson<string[]>(row.source_ids_json, []),
    roles: parseJson<string[]>(row.roles_json, []),
    location: row.location,
    locationTier: row.location_tier,
    workMode: row.work_mode as WorkMode,
    salaryText: row.salary_text,
    experienceText: row.experience_text,
    experienceMinYears: row.experience_min_years,
    experienceGap: row.experience_gap,
    educationText: row.education_text,
    gpaMin: row.gpa_min,
    gpaStatus: row.gpa_status,
    eligibilityText: row.eligibility_text,
    seniorityText: row.seniority_text,
    companyText: row.company_text,
    applyMethods: parseJson<string[]>(row.apply_methods_json, []),
    applyEmails: parseJson<string[]>(row.apply_emails_json ?? '[]', []),
    emailSubjectHint: row.email_subject_hint ?? null,
    englishFriendlyRemote: row.english_friendly_remote === 1,
    coreSkills: parseJson<string[]>(row.core_skills_json, []),
    secondarySkills: parseJson<string[]>(row.secondary_skills_json, []),
    gapSkills: parseJson<string[]>(row.gap_skills_json, []),
    pinScore: row.pin_score,
    cvScore: row.cv_score,
    pinBreakdown: parseJson<ScoreBreakdownItem[]>(row.pin_breakdown_json, []),
    cvBreakdown: parseJson<ScoreBreakdownItem[]>(row.cv_breakdown_json, []),
    excluded: row.excluded === 1,
    excludeReason: row.exclude_reason,
    passed: row.passed === 1,
    highPriority: row.high_priority === 1,
    status: row.status as LeadStatus,
    notes: row.notes,
    dmDraft: row.dm_draft ?? null,
    dmLanguage: (row.dm_language as DmLanguage | null) ?? null,
    dmSelectedRole: row.dm_selected_role ?? null,
    dmPreparedAt: row.dm_prepared_at ?? null,
    emailSubjectDraft: row.email_subject_draft ?? null,
    emailBodyDraft: row.email_body_draft ?? null,
    llmSummary: row.llm_summary,
    contentHash: row.content_hash,
    firstSeenRunId: row.first_seen_run_id ?? null,
    lastSeenRunId: row.last_seen_run_id ?? null,
    updatedInRunId: row.updated_in_run_id ?? null,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    openedAt: row.opened_at ?? null,
  };
}

function mapRunRow(row: RawRunRow): RunRecord {
  return {
    id: row.id,
    dataset: (row.dataset as RunRecord['dataset']) ?? 'search',
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    status: row.status as RunRecord['status'],
    sourcesScanned: row.sources_scanned,
    postsSeen: row.posts_seen,
    postsNew: row.posts_new,
    postsUpdated: row.posts_updated,
    postsDeduped: row.posts_deduped ?? 0,
    postsPassed: row.posts_passed,
    postsExcluded: row.posts_excluded,
    errorMessage: row.error_message,
  };
}

export interface LeadFilterQuery {
  dataset?: DatasetKind;
  status?: LeadStatus | 'all';
  workMode?: WorkMode | 'all';
  locationTier?: string | 'all';
  tag?: string | 'all';
  sourceId?: string | 'all';
  applyMethod?: string | 'all';
  runId?: number | 'all';
  runMode?: 'any' | 'new' | 'updated';
  minPinScore?: number;
  minCvScore?: number;
  includeExcluded?: boolean;
  search?: string;
  limit?: number;
  sortBy?: 'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt';
  sortDir?: 'asc' | 'desc';
}

export class LeadDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath, { timeout: 5000 });
    this.init();
  }

  private init(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS leads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        author TEXT NOT NULL,
        tag TEXT,
        posted_at TEXT,
        raw_text TEXT NOT NULL,
        thread_parts_json TEXT NOT NULL DEFAULT '[]',
        links_json TEXT NOT NULL DEFAULT '[]',
        source_ids_json TEXT NOT NULL DEFAULT '[]',
        roles_json TEXT NOT NULL DEFAULT '[]',
        location TEXT NOT NULL DEFAULT 'Unknown',
        location_tier TEXT NOT NULL DEFAULT 'unknown',
        work_mode TEXT NOT NULL DEFAULT 'Unknown',
        salary_text TEXT,
        experience_text TEXT,
        experience_min_years REAL,
        experience_gap TEXT NOT NULL DEFAULT 'unknown',
        education_text TEXT,
        gpa_min REAL,
        gpa_status TEXT NOT NULL DEFAULT 'unknown',
        eligibility_text TEXT,
        seniority_text TEXT,
        company_text TEXT,
        apply_methods_json TEXT NOT NULL DEFAULT '[]',
        apply_emails_json TEXT NOT NULL DEFAULT '[]',
        email_subject_hint TEXT,
        english_friendly_remote INTEGER NOT NULL DEFAULT 0,
        core_skills_json TEXT NOT NULL DEFAULT '[]',
        secondary_skills_json TEXT NOT NULL DEFAULT '[]',
        gap_skills_json TEXT NOT NULL DEFAULT '[]',
        pin_score INTEGER NOT NULL DEFAULT 0,
        cv_score INTEGER NOT NULL DEFAULT 0,
        pin_breakdown_json TEXT NOT NULL DEFAULT '[]',
        cv_breakdown_json TEXT NOT NULL DEFAULT '[]',
        excluded INTEGER NOT NULL DEFAULT 0,
        exclude_reason TEXT,
        passed INTEGER NOT NULL DEFAULT 0,
        high_priority INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'new',
        notes TEXT NOT NULL DEFAULT '',
        dm_draft TEXT,
        dm_language TEXT,
        dm_selected_role TEXT,
        dm_prepared_at TEXT,
        email_subject_draft TEXT,
        email_body_draft TEXT,
        llm_summary TEXT,
        content_hash TEXT NOT NULL,
        first_seen_run_id INTEGER,
        last_seen_run_id INTEGER,
        updated_in_run_id INTEGER,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        opened_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
      CREATE INDEX IF NOT EXISTS idx_leads_author ON leads(author);
      CREATE INDEX IF NOT EXISTS idx_leads_pin_score ON leads(pin_score);
      CREATE INDEX IF NOT EXISTS idx_leads_cv_score ON leads(cv_score);
      CREATE INDEX IF NOT EXISTS idx_leads_content_hash ON leads(content_hash);

      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dataset TEXT NOT NULL DEFAULT 'search',
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        sources_scanned INTEGER NOT NULL DEFAULT 0,
        posts_seen INTEGER NOT NULL DEFAULT 0,
        posts_new INTEGER NOT NULL DEFAULT 0,
        posts_updated INTEGER NOT NULL DEFAULT 0,
        posts_deduped INTEGER NOT NULL DEFAULT 0,
        posts_passed INTEGER NOT NULL DEFAULT 0,
        posts_excluded INTEGER NOT NULL DEFAULT 0,
        error_message TEXT
      );

      CREATE TABLE IF NOT EXISTS discovered_accounts (
        handle TEXT PRIMARY KEY,
        display_name TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        followers INTEGER,
        job_post_ratio REAL NOT NULL DEFAULT 0,
        sampled_posts INTEGER NOT NULL DEFAULT 0,
        job_posts INTEGER NOT NULL DEFAULT 0,
        matched_keyword TEXT,
        passed_criteria INTEGER NOT NULL DEFAULT 0,
        reject_reason TEXT,
        status TEXT NOT NULL DEFAULT 'candidate',
        discovered_from TEXT NOT NULL DEFAULT '',
        discovered_at TEXT NOT NULL
      );
    `);

    // Idempotent migration for existing SQLite databases created before Easy Apply DM support
    const cols = this.db.prepare('PRAGMA table_info(leads)').all() as unknown as Array<{ name: string }>;
    const existingNames = new Set(cols.map((c) => c.name));
    const migrations: Array<[string, string]> = [
      ['dataset', "TEXT NOT NULL DEFAULT 'search'"],
      ['media_urls_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['dm_draft', 'TEXT'],
      ['dm_language', 'TEXT'],
      ['dm_selected_role', 'TEXT'],
      ['dm_prepared_at', 'TEXT'],
      ['email_subject_draft', 'TEXT'],
      ['email_body_draft', 'TEXT'],
      ['apply_emails_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['email_subject_hint', 'TEXT'],
      ['first_seen_run_id', 'INTEGER'],
      ['last_seen_run_id', 'INTEGER'],
      ['updated_in_run_id', 'INTEGER'],
      ['opened_at', 'TEXT'],
    ];
    for (const [colName, colType] of migrations) {
      if (!existingNames.has(colName)) {
        this.db.exec(`ALTER TABLE leads ADD COLUMN ${colName} ${colType}`);
      }
    }

    const runCols = this.db.prepare('PRAGMA table_info(runs)').all() as unknown as Array<{ name: string }>;
    if (!runCols.some((c) => c.name === 'posts_deduped')) {
      this.db.exec('ALTER TABLE runs ADD COLUMN posts_deduped INTEGER NOT NULL DEFAULT 0');
    }
    if (!runCols.some((c) => c.name === 'dataset')) {
      this.db.exec("ALTER TABLE runs ADD COLUMN dataset TEXT NOT NULL DEFAULT 'search'");
    }
  }

  close(): void {
    this.db.close();
  }

  startRun(dataset: RunRecord['dataset'] = 'search'): number {
    const stmt = this.db.prepare(`
      INSERT INTO runs (dataset, started_at, status) VALUES (?, ?, 'running')
    `);
    const result = stmt.run(dataset, new Date().toISOString());
    return Number(result.lastInsertRowid);
  }

  finishRun(
    runId: number,
    patch: {
      status: RunRecord['status'];
      sourcesScanned: number;
      postsSeen: number;
      postsNew: number;
      postsUpdated: number;
      postsDeduped?: number;
      postsPassed: number;
      postsExcluded: number;
      errorMessage?: string | null;
    }
  ): void {
    const stmt = this.db.prepare(`
      UPDATE runs
      SET finished_at = ?,
          status = ?,
          sources_scanned = ?,
          posts_seen = ?,
          posts_new = ?,
          posts_updated = ?,
          posts_deduped = ?,
          posts_passed = ?,
          posts_excluded = ?,
          error_message = ?
      WHERE id = ?
    `);
    stmt.run(
      new Date().toISOString(),
      patch.status,
      patch.sourcesScanned,
      patch.postsSeen,
      patch.postsNew,
      patch.postsUpdated,
      patch.postsDeduped ?? 0,
      patch.postsPassed,
      patch.postsExcluded,
      patch.errorMessage ?? null,
      runId
    );
  }

  listRuns(limit = 20, dataset?: DatasetKind): RunRecord[] {
    if (dataset) {
      const stmt = this.db.prepare('SELECT * FROM runs WHERE dataset = ? ORDER BY id DESC LIMIT ?');
      const rows = stmt.all(dataset, limit) as unknown as RawRunRow[];
      return rows.map(mapRunRow);
    }
    const stmt = this.db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT ?');
    const rows = stmt.all(limit) as unknown as RawRunRow[];
    return rows.map(mapRunRow);
  }

  upsertLead(
    raw: RawThreadPost,
    evaluation: EvaluationResult,
    options: {
      dedupeWindowDays: number;
      llmSummary?: string | null;
      runId?: number;
      reEvaluate?: (merged: RawThreadPost) => EvaluationResult;
    }
  ): { action: 'inserted' | 'updated' | 'deduped'; id: number; passed: boolean; excluded: boolean } {
    const now = new Date().toISOString();
    const canonicalUrl = canonicalizeThreadUrl(raw.url);
    const contentHash = computeContentHash(raw.author, raw.text);
    const runId = options.runId ?? null;
    const dataset: DatasetKind = raw.dataset ?? 'search';
    const incomingMedia = Array.from(new Set(raw.mediaUrls ?? []));

    const byUrlStmt = this.db.prepare('SELECT * FROM leads WHERE url = ?');
    const existingByUrl = byUrlStmt.get(canonicalUrl) as unknown as RawLeadRow | undefined;

    if (existingByUrl) {
      // Keep previously deduplicated rows excluded so future scrapes don't resurface them
      if (existingByUrl.excluded === 1 && existingByUrl.exclude_reason === 'duplicate') {
        const touchStmt = this.db.prepare(
          'UPDATE leads SET last_seen_run_id = COALESCE(?, last_seen_run_id), last_seen_at = ? WHERE id = ?'
        );
        touchStmt.run(runId, now, existingByUrl.id);
        return { action: 'deduped', id: existingByUrl.id, passed: false, excluded: true };
      }
      const existingSources = parseJson<string[]>(existingByUrl.source_ids_json, []);
      const mergedSources = Array.from(new Set([...existingSources, raw.sourceId]));
      const existingLinks = parseJson<string[]>(existingByUrl.links_json, []);
      const mergedLinks = Array.from(new Set([...existingLinks, ...evaluation.extracted.links]));
      const existingMedia = parseJson<string[]>(existingByUrl.media_urls_json ?? '[]', []);
      const mergedMedia = Array.from(new Set([...existingMedia, ...incomingMedia]));
      const existingParts = parseJson<string[]>(existingByUrl.thread_parts_json, []);
      const bestParts = raw.threadParts.length > existingParts.length ? raw.threadParts : existingParts;
      const bestText = raw.text.length > existingByUrl.raw_text.length ? raw.text : existingByUrl.raw_text;

      const textGrew = bestText.length > existingByUrl.raw_text.length;
      const partsGrew = bestParts.length > existingParts.length;
      const linksGrew = mergedLinks.length > existingLinks.length;
      const mediaGrew = mergedMedia.length > existingMedia.length;
      const contentChanged = textGrew || partsGrew || linksGrew || mediaGrew;

      if (!contentChanged) {
        // Nothing new in content/replies/links — preserve status, notes, drafts, scores, and updated_in_run_id!
        const touchStmt = this.db.prepare(`
          UPDATE leads
          SET source_ids_json = ?,
              last_seen_run_id = COALESCE(?, last_seen_run_id),
              last_seen_at = ?
          WHERE id = ?
        `);
        touchStmt.run(JSON.stringify(mergedSources), runId, now, existingByUrl.id);
        return {
          action: 'deduped',
          id: existingByUrl.id,
          passed: existingByUrl.passed === 1,
          excluded: existingByUrl.excluded === 1,
        };
      }

      const finalEval = options.reEvaluate
        ? options.reEvaluate({
            ...raw,
            text: bestText,
            threadParts: bestParts,
            links: mergedLinks,
            tag: raw.tag ?? existingByUrl.tag,
            postedAt: raw.postedAt ?? existingByUrl.posted_at,
          })
        : evaluation;

      // Safe merge: NEVER overwrite status, notes, dm_draft, email_subject_draft, email_body_draft
      const updateStmt = this.db.prepare(`
        UPDATE leads SET
          tag = COALESCE(?, tag),
          posted_at = COALESCE(?, posted_at),
          raw_text = ?,
          thread_parts_json = ?,
          links_json = ?,
          media_urls_json = ?,
          source_ids_json = ?,
          roles_json = ?,
          location = ?,
          location_tier = ?,
          work_mode = ?,
          salary_text = ?,
          experience_text = ?,
          experience_min_years = ?,
          experience_gap = ?,
          education_text = ?,
          gpa_min = ?,
          gpa_status = ?,
          eligibility_text = ?,
          seniority_text = ?,
          company_text = ?,
          apply_methods_json = ?,
          apply_emails_json = ?,
          email_subject_hint = ?,
          english_friendly_remote = ?,
          core_skills_json = ?,
          secondary_skills_json = ?,
          gap_skills_json = ?,
          pin_score = ?,
          cv_score = ?,
          pin_breakdown_json = ?,
          cv_breakdown_json = ?,
          excluded = ?,
          exclude_reason = ?,
          passed = ?,
          high_priority = ?,
          llm_summary = COALESCE(?, llm_summary),
          content_hash = ?,
          last_seen_run_id = COALESCE(?, last_seen_run_id),
          updated_in_run_id = COALESCE(?, updated_in_run_id),
          last_seen_at = ?
        WHERE id = ?
      `);
      updateStmt.run(
        raw.tag,
        raw.postedAt,
        bestText,
        JSON.stringify(bestParts),
        JSON.stringify(mergedLinks),
        JSON.stringify(mergedMedia),
        JSON.stringify(mergedSources),
        JSON.stringify(finalEval.extracted.roles),
        finalEval.extracted.location,
        finalEval.extracted.locationTier,
        finalEval.extracted.workMode,
        finalEval.extracted.salaryText,
        finalEval.extracted.experienceText,
        finalEval.extracted.experienceMinYears,
        finalEval.extracted.experienceGap,
        finalEval.extracted.educationText,
        finalEval.extracted.gpaMin,
        finalEval.extracted.gpaStatus,
        finalEval.extracted.eligibilityText,
        finalEval.extracted.seniorityText,
        finalEval.extracted.companyText,
        JSON.stringify(finalEval.extracted.applyMethods),
        JSON.stringify(finalEval.extracted.applyEmails),
        finalEval.extracted.emailSubjectHint,
        finalEval.extracted.englishFriendlyRemote ? 1 : 0,
        JSON.stringify(finalEval.extracted.coreSkills),
        JSON.stringify(finalEval.extracted.secondarySkills),
        JSON.stringify(finalEval.extracted.gapSkills),
        finalEval.pinScore,
        finalEval.cvScore,
        JSON.stringify(finalEval.pinBreakdown),
        JSON.stringify(finalEval.cvBreakdown),
        finalEval.excluded ? 1 : 0,
        finalEval.excludeReason,
        finalEval.passed ? 1 : 0,
        finalEval.highPriority ? 1 : 0,
        options.llmSummary ?? null,
        computeContentHash(raw.author, bestText),
        runId,
        runId,
        now,
        existingByUrl.id
      );
      return {
        action: 'updated',
        id: existingByUrl.id,
        passed: finalEval.passed,
        excluded: finalEval.excluded,
      };
    }

    const dedupeDays = Math.max(options.dedupeWindowDays, 30);
    const cutoffIso = new Date(Date.now() - dedupeDays * 86_400_000).toISOString();
    // Dedupe strictly within the same dataset so 'search' and 'accounts' stay completely isolated
    const recentStmt = this.db.prepare(
      "SELECT * FROM leads WHERE dataset = ? AND last_seen_at >= ? AND COALESCE(exclude_reason, '') != 'duplicate'"
    );
    const recentCandidates = recentStmt.all(dataset, cutoffIso) as unknown as RawLeadRow[];

    for (const candidate of recentCandidates) {
      if (
        candidate.content_hash === contentHash ||
        isDuplicateJobPost(
          {
            author: raw.author,
            text: raw.text,
            applyEmails: evaluation.extracted.applyEmails,
            links: evaluation.extracted.links,
          },
          {
            author: candidate.author,
            text: candidate.raw_text,
            applyEmails: parseJson<string[]>(candidate.apply_emails_json ?? '[]', []),
            links: parseJson<string[]>(candidate.links_json, []),
          }
        )
      ) {
        const mergedSources = Array.from(
          new Set([...parseJson<string[]>(candidate.source_ids_json, []), raw.sourceId])
        );
        const touchStmt = this.db.prepare(
          'UPDATE leads SET source_ids_json = ?, last_seen_run_id = COALESCE(?, last_seen_run_id), last_seen_at = ? WHERE id = ?'
        );
        touchStmt.run(JSON.stringify(mergedSources), runId, now, candidate.id);
        return {
          action: 'deduped',
          id: candidate.id,
          passed: candidate.passed === 1,
          excluded: candidate.excluded === 1,
        };
      }
    }

    const insertStmt = this.db.prepare(`
      INSERT INTO leads (
        dataset, url, author, tag, posted_at, raw_text, thread_parts_json, links_json, media_urls_json, source_ids_json,
        roles_json, location, location_tier, work_mode, salary_text, experience_text,
        experience_min_years, experience_gap, education_text, gpa_min, gpa_status,
        eligibility_text, seniority_text, company_text, apply_methods_json,
        apply_emails_json, email_subject_hint,
        english_friendly_remote, core_skills_json, secondary_skills_json, gap_skills_json,
        pin_score, cv_score, pin_breakdown_json, cv_breakdown_json,
        excluded, exclude_reason, passed, high_priority, status, notes, llm_summary,
        content_hash, first_seen_run_id, last_seen_run_id, updated_in_run_id,
        first_seen_at, last_seen_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, 'new', '', ?,
        ?, ?, ?, NULL,
        ?, ?
      )
    `);
    const result = insertStmt.run(
      dataset,
      canonicalUrl,
      raw.author,
      raw.tag,
      raw.postedAt,
      raw.text,
      JSON.stringify(raw.threadParts),
      JSON.stringify(evaluation.extracted.links),
      JSON.stringify(incomingMedia),
      JSON.stringify([raw.sourceId]),
      JSON.stringify(evaluation.extracted.roles),
      evaluation.extracted.location,
      evaluation.extracted.locationTier,
      evaluation.extracted.workMode,
      evaluation.extracted.salaryText,
      evaluation.extracted.experienceText,
      evaluation.extracted.experienceMinYears,
      evaluation.extracted.experienceGap,
      evaluation.extracted.educationText,
      evaluation.extracted.gpaMin,
      evaluation.extracted.gpaStatus,
      evaluation.extracted.eligibilityText,
      evaluation.extracted.seniorityText,
      evaluation.extracted.companyText,
      JSON.stringify(evaluation.extracted.applyMethods),
      JSON.stringify(evaluation.extracted.applyEmails),
      evaluation.extracted.emailSubjectHint,
      evaluation.extracted.englishFriendlyRemote ? 1 : 0,
      JSON.stringify(evaluation.extracted.coreSkills),
      JSON.stringify(evaluation.extracted.secondarySkills),
      JSON.stringify(evaluation.extracted.gapSkills),
      evaluation.pinScore,
      evaluation.cvScore,
      JSON.stringify(evaluation.pinBreakdown),
      JSON.stringify(evaluation.cvBreakdown),
      evaluation.excluded ? 1 : 0,
      evaluation.excludeReason,
      evaluation.passed ? 1 : 0,
      evaluation.highPriority ? 1 : 0,
      options.llmSummary ?? null,
      contentHash,
      runId,
      runId,
      now,
      now
    );
    return {
      action: 'inserted',
      id: Number(result.lastInsertRowid),
      passed: evaluation.passed,
      excluded: evaluation.excluded,
    };
  }

  getLead(id: number): LeadRecord | null {
    const stmt = this.db.prepare('SELECT * FROM leads WHERE id = ?');
    const row = stmt.get(id) as unknown as RawLeadRow | undefined;
    return row ? mapLeadRow(row) : null;
  }

  private buildWhereClause(
    query: LeadFilterQuery,
    options: { omitStatus?: boolean } = {}
  ): { whereSql: string; params: Array<string | number> } {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (query.dataset) {
      where.push('dataset = ?');
      params.push(query.dataset);
    }
    if (!query.includeExcluded) {
      where.push('excluded = 0');
    }
    if (!options.omitStatus && query.status && query.status !== 'all') {
      where.push('status = ?');
      params.push(query.status);
    }
    if (query.workMode && query.workMode !== 'all') {
      where.push('work_mode = ?');
      params.push(query.workMode);
    }
    if (query.locationTier && query.locationTier !== 'all') {
      if (query.locationTier === 'indonesia') {
        where.push(
          `(location_tier IN ('home', 'east-java', 'domestic') OR (location_tier = 'remote' AND (LOWER(COALESCE(eligibility_text, '')) LIKE '%indonesia%' OR LOWER(COALESCE(eligibility_text, '')) LIKE '%wni%' OR LOWER(COALESCE(tag, '')) LIKE '%indonesia%' OR LOWER(COALESCE(tag, '')) LIKE '%loker%' OR LOWER(raw_text) LIKE '%indonesia%' OR LOWER(raw_text) LIKE '%wni%' OR LOWER(raw_text) LIKE '%loker%' OR LOWER(raw_text) LIKE '%lowongan%' OR LOWER(raw_text) LIKE '%dibutuhkan%' OR LOWER(raw_text) LIKE '%juta%' OR LOWER(raw_text) LIKE '%kirim cv%')))`
        );
      } else {
        where.push('location_tier = ?');
        params.push(query.locationTier);
      }
    }
    if (query.tag && query.tag !== 'all') {
      if (query.tag === '__none__') {
        where.push('(tag IS NULL OR tag = \'\')');
      } else {
        where.push('LOWER(COALESCE(tag, \'\')) = LOWER(?)');
        params.push(query.tag);
      }
    }
    if (query.sourceId && query.sourceId !== 'all') {
      where.push('source_ids_json LIKE ?');
      params.push(`%"${query.sourceId}"%`);
    }
    if (query.applyMethod && query.applyMethod !== 'all') {
      where.push('apply_methods_json LIKE ?');
      params.push(`%"${query.applyMethod}"%`);
    }
    if (typeof query.runId === 'number' && Number.isFinite(query.runId)) {
      if (query.runMode === 'new') {
        where.push('first_seen_run_id = ?');
        params.push(query.runId);
      } else if (query.runMode === 'updated') {
        where.push('updated_in_run_id = ?');
        params.push(query.runId);
      } else {
        where.push('(first_seen_run_id = ? OR updated_in_run_id = ? OR last_seen_run_id = ?)');
        params.push(query.runId, query.runId, query.runId);
      }
    }
    if (typeof query.minPinScore === 'number') {
      where.push('pin_score >= ?');
      params.push(query.minPinScore);
    }
    if (typeof query.minCvScore === 'number') {
      where.push('cv_score >= ?');
      params.push(query.minCvScore);
    }
    if (query.search && query.search.trim().length > 0) {
      const like = `%${query.search.trim()}%`;
      where.push(
        '(raw_text LIKE ? OR thread_parts_json LIKE ? OR COALESCE(llm_summary, \'\') LIKE ? OR author LIKE ? OR roles_json LIKE ? OR location LIKE ? OR core_skills_json LIKE ? OR company_text LIKE ? OR COALESCE(tag, \'\') LIKE ? OR source_ids_json LIKE ?)'
      );
      params.push(like, like, like, like, like, like, like, like, like, like);
    }

    return {
      whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
      params,
    };
  }

  listLeads(query: LeadFilterQuery = {}): LeadRecord[] {
    const { whereSql, params } = this.buildWhereClause(query);

    const sortColumnMap: Record<NonNullable<LeadFilterQuery['sortBy']>, string> = {
      pinScore: 'pin_score',
      cvScore: 'cv_score',
      postedAt: 'COALESCE(posted_at, last_seen_at)',
      lastSeenAt: 'last_seen_at',
    };
    const sortExpr = sortColumnMap[query.sortBy ?? 'pinScore'];
    const sortDir = query.sortDir === 'asc' ? 'ASC' : 'DESC';
    const limit = Math.min(Math.max(query.limit ?? 200, 1), 1000);

    const sql = `
      SELECT * FROM leads
      ${whereSql}
      ORDER BY ${sortExpr} ${sortDir}, cv_score DESC, id DESC
      LIMIT ?
    `;
    params.push(limit);

    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...params) as unknown as RawLeadRow[];
    return rows.map(mapLeadRow);
  }

  /**
   * Returns all user-tracked leads (`pinned` and `applied`) across one or both datasets,
   * always including leads that were later marked `excluded` by Rescore.
   */
  listTrackerLeads(options: {
    dataset?: DatasetKind | 'all';
    search?: string;
    sortBy?: 'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt';
    sortDir?: 'asc' | 'desc';
  } = {}): { pinned: LeadRecord[]; applied: LeadRecord[] } {
    const where: string[] = ["status IN ('pinned', 'applied')"];
    const params: Array<string | number> = [];

    if (options.dataset && options.dataset !== 'all') {
      where.push('dataset = ?');
      params.push(options.dataset);
    }
    if (options.search && options.search.trim().length > 0) {
      const like = `%${options.search.trim()}%`;
      where.push(
        '(raw_text LIKE ? OR thread_parts_json LIKE ? OR COALESCE(llm_summary, \'\') LIKE ? OR author LIKE ? OR roles_json LIKE ? OR location LIKE ? OR core_skills_json LIKE ? OR company_text LIKE ? OR notes LIKE ? OR COALESCE(tag, \'\') LIKE ?)'
      );
      params.push(like, like, like, like, like, like, like, like, like, like);
    }

    const sortColumnMap: Record<'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt', string> = {
      pinScore: 'pin_score',
      cvScore: 'cv_score',
      postedAt: 'COALESCE(posted_at, last_seen_at)',
      lastSeenAt: 'last_seen_at',
    };
    const sortExpr = sortColumnMap[options.sortBy ?? 'pinScore'];
    const sortDir = options.sortDir === 'asc' ? 'ASC' : 'DESC';

    const rows = this.db
      .prepare(`SELECT * FROM leads WHERE ${where.join(' AND ')} ORDER BY ${sortExpr} ${sortDir}, cv_score DESC, id DESC`)
      .all(...params) as unknown as RawLeadRow[];
    const mapped = rows.map(mapLeadRow);
    return {
      pinned: mapped.filter((l) => l.status === 'pinned'),
      applied: mapped.filter((l) => l.status === 'applied'),
    };
  }

  updateLeadStatus(id: number, status: LeadStatus, notes?: string): LeadRecord | null {
    if (notes !== undefined) {
      const stmt = this.db.prepare('UPDATE leads SET status = ?, notes = ? WHERE id = ?');
      stmt.run(status, notes, id);
    } else {
      const stmt = this.db.prepare('UPDATE leads SET status = ? WHERE id = ?');
      stmt.run(status, id);
    }
    return this.getLead(id);
  }

  bulkDismissBelowScores(options: {
    dataset: DatasetKind;
    pinBelow?: number | null;
    cvBelow?: number | null;
    includeExcluded?: boolean;
  }): { dismissed: number; ids: number[] } {
    const scoreClauses: string[] = [];
    const params: Array<string | number> = [options.dataset];

    if (typeof options.pinBelow === 'number' && Number.isFinite(options.pinBelow)) {
      scoreClauses.push('pin_score < ?');
      params.push(options.pinBelow);
    }
    if (typeof options.cvBelow === 'number' && Number.isFinite(options.cvBelow)) {
      scoreClauses.push('cv_score < ?');
      params.push(options.cvBelow);
    }
    if (scoreClauses.length === 0) {
      return { dismissed: 0, ids: [] };
    }

    const excludedClause = options.includeExcluded ? '' : ' AND excluded = 0';
    const selectSql = `
      SELECT id FROM leads
      WHERE dataset = ?
        AND status = 'new'${excludedClause}
        AND (${scoreClauses.join(' OR ')})
    `;
    const rows = this.db.prepare(selectSql).all(...params) as Array<{ id: number }>;
    if (rows.length === 0) {
      return { dismissed: 0, ids: [] };
    }

    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(', ');
    this.db
      .prepare(`UPDATE leads SET status = 'dismissed' WHERE id IN (${placeholders}) AND status = 'new'`)
      .run(...ids);
    return { dismissed: ids.length, ids };
  }

  bulkRestoreDismissed(ids: number[]): number {
    const cleanIds = Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id > 0)));
    if (cleanIds.length === 0) return 0;
    const placeholders = cleanIds.map(() => '?').join(', ');
    const result = this.db
      .prepare(`UPDATE leads SET status = 'new' WHERE id IN (${placeholders}) AND status = 'dismissed'`)
      .run(...cleanIds);
    return Number(result.changes ?? 0);
  }

  updateLeadDmDraft(
    id: number,
    patch: {
      dmDraft: string;
      dmLanguage?: DmLanguage | null;
      dmSelectedRole?: string | null;
      markPrepared?: boolean;
    }
  ): LeadRecord | null {
    const stmt = this.db.prepare(`
      UPDATE leads
      SET dm_draft = ?,
          dm_language = COALESCE(?, dm_language),
          dm_selected_role = COALESCE(?, dm_selected_role),
          dm_prepared_at = COALESCE(?, dm_prepared_at)
      WHERE id = ?
    `);
    stmt.run(
      patch.dmDraft,
      patch.dmLanguage ?? null,
      patch.dmSelectedRole ?? null,
      patch.markPrepared ? new Date().toISOString() : null,
      id
    );
    return this.getLead(id);
  }

  updateLeadEmailDraft(
    id: number,
    patch: {
      subject: string;
      body: string;
      language?: DmLanguage | null;
      role?: string | null;
    }
  ): LeadRecord | null {
    const stmt = this.db.prepare(`
      UPDATE leads
      SET email_subject_draft = ?,
          email_body_draft = ?,
          dm_language = COALESCE(?, dm_language),
          dm_selected_role = COALESCE(?, dm_selected_role)
      WHERE id = ?
    `);
    stmt.run(
      patch.subject,
      patch.body,
      patch.language ?? null,
      patch.role ?? null,
      id
    );
    return this.getLead(id);
  }

  markLeadOpened(id: number): LeadRecord | null {
    const stmt = this.db.prepare(`
      UPDATE leads
      SET opened_at = COALESCE(opened_at, ?)
      WHERE id = ?
    `);
    stmt.run(new Date().toISOString(), id);
    return this.getLead(id);
  }

  updateEvaluation(id: number, evaluation: EvaluationResult): void {
    // Preserve manual/retroactive duplicate exclusions across rescores
    const current = this.db
      .prepare('SELECT exclude_reason FROM leads WHERE id = ?')
      .get(id) as unknown as { exclude_reason: string | null } | undefined;
    const isDupe = current?.exclude_reason === 'duplicate';
    const stmt = this.db.prepare(`
      UPDATE leads SET
        roles_json = ?,
        location = ?,
        location_tier = ?,
        work_mode = ?,
        salary_text = ?,
        experience_text = ?,
        experience_min_years = ?,
        experience_gap = ?,
        education_text = ?,
        gpa_min = ?,
        gpa_status = ?,
        eligibility_text = ?,
        seniority_text = ?,
        company_text = ?,
        apply_methods_json = ?,
        apply_emails_json = ?,
        email_subject_hint = ?,
        english_friendly_remote = ?,
        core_skills_json = ?,
        secondary_skills_json = ?,
        gap_skills_json = ?,
        pin_score = ?,
        cv_score = ?,
        pin_breakdown_json = ?,
        cv_breakdown_json = ?,
        excluded = ?,
        exclude_reason = ?,
        passed = ?,
        high_priority = ?
      WHERE id = ?
    `);
    stmt.run(
      JSON.stringify(evaluation.extracted.roles),
      evaluation.extracted.location,
      evaluation.extracted.locationTier,
      evaluation.extracted.workMode,
      evaluation.extracted.salaryText,
      evaluation.extracted.experienceText,
      evaluation.extracted.experienceMinYears,
      evaluation.extracted.experienceGap,
      evaluation.extracted.educationText,
      evaluation.extracted.gpaMin,
      evaluation.extracted.gpaStatus,
      evaluation.extracted.eligibilityText,
      evaluation.extracted.seniorityText,
      evaluation.extracted.companyText,
      JSON.stringify(evaluation.extracted.applyMethods),
      JSON.stringify(evaluation.extracted.applyEmails),
      evaluation.extracted.emailSubjectHint,
      evaluation.extracted.englishFriendlyRemote ? 1 : 0,
      JSON.stringify(evaluation.extracted.coreSkills),
      JSON.stringify(evaluation.extracted.secondarySkills),
      JSON.stringify(evaluation.extracted.gapSkills),
      evaluation.pinScore,
      evaluation.cvScore,
      JSON.stringify(evaluation.pinBreakdown),
      JSON.stringify(evaluation.cvBreakdown),
      evaluation.excluded || isDupe ? 1 : 0,
      isDupe ? 'duplicate' : evaluation.excludeReason,
      isDupe ? 0 : evaluation.passed ? 1 : 0,
      isDupe ? 0 : evaluation.highPriority ? 1 : 0,
      id
    );
  }

  /**
   * Retroactively marks duplicate job posts across the database as excluded ('duplicate'),
   * always preserving the highest-priority row (applied > pinned > new > dismissed, then
   * higher pinScore / richer text) and merging sourceIds/links into the kept lead.
   */
  dedupeExistingLeads(dataset: DatasetKind = 'search'): { markedDuplicates: number; pairs: Array<{ keptId: number; droppedId: number; keptAuthor: string; droppedAuthor: string }> } {
    const statusRank: Record<string, number> = { applied: 4, pinned: 3, new: 2, dismissed: 1 };
    const rows = this.db
      .prepare('SELECT * FROM leads WHERE dataset = ? AND excluded = 0 ORDER BY id ASC')
      .all(dataset) as unknown as RawLeadRow[];

    // Prioritize triaged leads first, then highest pinScore, then longest content
    rows.sort((a, b) => {
      const sr = (statusRank[b.status] ?? 0) - (statusRank[a.status] ?? 0);
      if (sr !== 0) return sr;
      if (b.pin_score !== a.pin_score) return b.pin_score - a.pin_score;
      return b.raw_text.length - a.raw_text.length;
    });

    const kept: RawLeadRow[] = [];
    const pairs: Array<{ keptId: number; droppedId: number; keptAuthor: string; droppedAuthor: string }> = [];

    for (const row of rows) {
      const match = kept.find((k) =>
        isDuplicateJobPost(
          {
            author: row.author,
            text: row.raw_text,
            applyEmails: parseJson<string[]>(row.apply_emails_json ?? '[]', []),
            links: parseJson<string[]>(row.links_json, []),
          },
          {
            author: k.author,
            text: k.raw_text,
            applyEmails: parseJson<string[]>(k.apply_emails_json ?? '[]', []),
            links: parseJson<string[]>(k.links_json, []),
          }
        )
      );

      if (match) {
        const mergedSources = Array.from(
          new Set([
            ...parseJson<string[]>(match.source_ids_json, []),
            ...parseJson<string[]>(row.source_ids_json, []),
          ])
        );
        const mergedLinks = Array.from(
          new Set([
            ...parseJson<string[]>(match.links_json, []),
            ...parseJson<string[]>(row.links_json, []),
          ])
        );
        this.db
          .prepare('UPDATE leads SET source_ids_json = ?, links_json = ? WHERE id = ?')
          .run(JSON.stringify(mergedSources), JSON.stringify(mergedLinks), match.id);
        match.source_ids_json = JSON.stringify(mergedSources);
        match.links_json = JSON.stringify(mergedLinks);

        this.db
          .prepare("UPDATE leads SET excluded = 1, exclude_reason = 'duplicate', passed = 0, high_priority = 0 WHERE id = ?")
          .run(row.id);

        pairs.push({
          keptId: match.id,
          droppedId: row.id,
          keptAuthor: match.author,
          droppedAuthor: row.author,
        });
      } else {
        kept.push(row);
      }
    }

    return { markedDuplicates: pairs.length, pairs };
  }

  getFacets(dataset?: DatasetKind): {
    tags: Array<{ value: string; count: number }>;
    sources: Array<{ value: string; count: number }>;
    applyMethods: Array<{ value: string; count: number }>;
  } {
    const rows = dataset
      ? (this.db
          .prepare('SELECT tag, source_ids_json, apply_methods_json FROM leads WHERE dataset = ? AND excluded = 0')
          .all(dataset) as unknown as Array<{
          tag: string | null;
          source_ids_json: string;
          apply_methods_json: string;
        }>)
      : (this.db
          .prepare('SELECT tag, source_ids_json, apply_methods_json FROM leads WHERE excluded = 0')
          .all() as unknown as Array<{
          tag: string | null;
          source_ids_json: string;
          apply_methods_json: string;
        }>);

    const tagCounts = new Map<string, number>();
    const sourceCounts = new Map<string, number>();
    const applyCounts = new Map<string, number>();

    for (const row of rows) {
      const tagKey = row.tag && row.tag.trim() ? row.tag.trim() : '__none__';
      tagCounts.set(tagKey, (tagCounts.get(tagKey) ?? 0) + 1);
      for (const s of parseJson<string[]>(row.source_ids_json, [])) {
        if (!s) continue;
        sourceCounts.set(s, (sourceCounts.get(s) ?? 0) + 1);
      }
      for (const m of parseJson<string[]>(row.apply_methods_json, [])) {
        if (!m) continue;
        applyCounts.set(m, (applyCounts.get(m) ?? 0) + 1);
      }
    }

    return {
      tags: Array.from(tagCounts.entries())
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count),
      sources: Array.from(sourceCounts.entries())
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count),
      applyMethods: Array.from(applyCounts.entries())
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count),
    };
  }

  getStats(query: LeadFilterQuery = {}): {
    total: number;
    passed: number;
    excluded: number;
    byStatus: Record<LeadStatus, number>;
    avgPinScore: number;
    avgCvScore: number;
    remoteCount: number;
    eastJavaCount: number;
    tags: Array<{ value: string; count: number }>;
    sources: Array<{ value: string; count: number }>;
    applyMethods: Array<{ value: string; count: number }>;
    latestCompletedRunId: number | null;
  } {
    const { whereSql, params } = this.buildWhereClause(query, { omitStatus: true });
    const stmt = this.db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN passed = 1 AND excluded = 0 THEN 1 ELSE 0 END) AS passed,
        SUM(CASE WHEN excluded = 1 THEN 1 ELSE 0 END) AS excluded,
        SUM(CASE WHEN status = 'new' AND excluded = 0 THEN 1 ELSE 0 END) AS status_new,
        SUM(CASE WHEN status = 'pinned' AND excluded = 0 THEN 1 ELSE 0 END) AS status_pinned,
        SUM(CASE WHEN status = 'applied' AND excluded = 0 THEN 1 ELSE 0 END) AS status_applied,
        SUM(CASE WHEN status = 'dismissed' AND excluded = 0 THEN 1 ELSE 0 END) AS status_dismissed,
        ROUND(AVG(CASE WHEN excluded = 0 THEN pin_score ELSE NULL END), 1) AS avg_pin,
        ROUND(AVG(CASE WHEN excluded = 0 THEN cv_score ELSE NULL END), 1) AS avg_cv,
        SUM(CASE WHEN excluded = 0 AND work_mode = 'Remote' THEN 1 ELSE 0 END) AS remote_count,
        SUM(CASE WHEN excluded = 0 AND location_tier IN ('home', 'east-java') THEN 1 ELSE 0 END) AS east_java_count
      FROM leads
      ${whereSql}
    `);
    const row = stmt.get(...params) as unknown as Record<string, number | null>;
    const facets = this.getFacets(query.dataset);
    const latestRun = query.dataset
      ? (this.db
          .prepare("SELECT id FROM runs WHERE dataset = ? AND status = 'completed' ORDER BY id DESC LIMIT 1")
          .get(query.dataset) as unknown as { id: number } | undefined)
      : (this.db
          .prepare("SELECT id FROM runs WHERE status = 'completed' ORDER BY id DESC LIMIT 1")
          .get() as unknown as { id: number } | undefined);
    return {
      total: row.total ?? 0,
      passed: row.passed ?? 0,
      excluded: row.excluded ?? 0,
      byStatus: {
        new: row.status_new ?? 0,
        pinned: row.status_pinned ?? 0,
        applied: row.status_applied ?? 0,
        dismissed: row.status_dismissed ?? 0,
      },
      avgPinScore: row.avg_pin ?? 0,
      avgCvScore: row.avg_cv ?? 0,
      remoteCount: row.remote_count ?? 0,
      eastJavaCount: row.east_java_count ?? 0,
      tags: facets.tags,
      sources: facets.sources,
      applyMethods: facets.applyMethods,
      latestCompletedRunId: latestRun?.id ?? null,
    };
  }

  applyLlmClassification(
    id: number,
    res: {
      isJobPost: boolean;
      isTechRole: boolean;
      roles: string[];
      company: string | null;
      summary: string;
    }
  ): void {
    const existing = this.getLead(id);
    if (!existing || existing.excludeReason === 'duplicate') return;

    // Fill-the-blanks only: NEVER change excluded, exclude_reason, or passed.
    const mergedRoles = res.roles.length > 0 ? res.roles : existing.roles;
    const company = existing.companyText || res.company || null;

    this.db
      .prepare(`
        UPDATE leads
        SET roles_json = ?,
            company_text = ?,
            llm_summary = ?
        WHERE id = ?
      `)
      .run(
        JSON.stringify(mergedRoles),
        company,
        res.summary || existing.llmSummary,
        id
      );
  }

  listUniqueAuthors(dataset: DatasetKind = 'search'): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT author FROM leads WHERE dataset = ? AND excluded = 0')
      .all(dataset) as unknown as Array<{ author: string }>;
    return rows.map((r) => r.author).filter(Boolean);
  }

  hasLeadUrl(rawUrl: string, dataset: DatasetKind): boolean {
    const canonical = canonicalizeThreadUrl(rawUrl);
    const row = this.db
      .prepare('SELECT 1 AS found FROM leads WHERE url = ? AND dataset = ? LIMIT 1')
      .get(canonical, dataset) as unknown as { found: number } | undefined;
    return Boolean(row?.found);
  }

  /**
   * Returns a map of target key (`author` lowercase for `accounts`, `sourceId` for `search`)
   * -> newest `posted_at` ISO timestamp currently stored in `leads`.
   */
  listNewestPostedAt(dataset: DatasetKind): Record<string, string> {
    const map: Record<string, string> = {};
    const updateMax = (key: string, postedAt: string) => {
      const k = key.toLowerCase().replace(/^@+/, '').trim();
      if (!k) return;
      const ts = Date.parse(postedAt);
      if (!Number.isFinite(ts)) return;
      const prev = map[k];
      if (!prev || ts > Date.parse(prev)) {
        map[k] = postedAt;
      }
    };

    if (dataset === 'accounts') {
      const rows = this.db
        .prepare("SELECT LOWER(author) AS key, MAX(posted_at) AS newest FROM leads WHERE dataset = 'accounts' AND posted_at IS NOT NULL GROUP BY LOWER(author)")
        .all() as unknown as Array<{ key: string; newest: string }>;
      for (const r of rows) {
        if (r.newest) updateMax(r.key, r.newest);
      }
      return map;
    }

    const rows = this.db
      .prepare("SELECT source_ids_json, posted_at FROM leads WHERE dataset = 'search' AND posted_at IS NOT NULL")
      .all() as unknown as Array<{ source_ids_json: string; posted_at: string }>;
    for (const r of rows) {
      for (const srcId of parseJson<string[]>(r.source_ids_json, [])) {
        updateMax(srcId, r.posted_at);
      }
    }
    return map;
  }

  getNewestPostedAt(dataset: DatasetKind, targetKey: string): string | null {
    const key = targetKey.toLowerCase().replace(/^@+/, '').trim();
    return this.listNewestPostedAt(dataset)[key] ?? null;
  }

  upsertDiscoveredAccount(rec: Omit<DiscoveredAccountRecord, 'status' | 'discoveredAt'>): void {
    const handle = rec.handle.toLowerCase().replace(/^@+/, '');
    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT status FROM discovered_accounts WHERE handle = ?')
      .get(handle) as unknown as { status: string } | undefined;

    if (existing) {
      this.db
        .prepare(`
          UPDATE discovered_accounts
          SET display_name = ?, bio = ?, followers = ?, job_post_ratio = ?,
              sampled_posts = ?, job_posts = ?, matched_keyword = ?,
              passed_criteria = ?, reject_reason = ?, discovered_from = ?, discovered_at = ?
          WHERE handle = ?
        `)
        .run(
          rec.displayName,
          rec.bio,
          rec.followers,
          rec.jobPostRatio,
          rec.sampledPosts,
          rec.jobPosts,
          rec.matchedKeyword,
          rec.passedCriteria ? 1 : 0,
          rec.rejectReason,
          rec.discoveredFrom,
          now,
          handle
        );
      return;
    }

    this.db
      .prepare(`
        INSERT INTO discovered_accounts (
          handle, display_name, bio, followers, job_post_ratio,
          sampled_posts, job_posts, matched_keyword, passed_criteria,
          reject_reason, status, discovered_from, discovered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate', ?, ?)
      `)
      .run(
        handle,
        rec.displayName,
        rec.bio,
        rec.followers,
        rec.jobPostRatio,
        rec.sampledPosts,
        rec.jobPosts,
        rec.matchedKeyword,
        rec.passedCriteria ? 1 : 0,
        rec.rejectReason,
        rec.discoveredFrom,
        now
      );
  }

  listDiscoveredAccounts(limit = 100): DiscoveredAccountRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM discovered_accounts ORDER BY passed_criteria DESC, COALESCE(followers, 0) DESC, job_post_ratio DESC LIMIT ?'
      )
      .all(limit) as unknown as RawDiscoveredRow[];
    return rows.map(mapDiscoveredRow);
  }

  setDiscoveredAccountStatus(
    rawHandle: string,
    status: DiscoveredAccountRecord['status']
  ): DiscoveredAccountRecord | null {
    const handle = rawHandle.toLowerCase().replace(/^@+/, '');
    this.db.prepare('UPDATE discovered_accounts SET status = ? WHERE handle = ?').run(status, handle);
    const row = this.db
      .prepare('SELECT * FROM discovered_accounts WHERE handle = ?')
      .get(handle) as unknown as RawDiscoveredRow | undefined;
    return row ? mapDiscoveredRow(row) : null;
  }
}
