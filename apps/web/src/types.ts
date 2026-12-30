export * from '@doomscroll/shared';

import type { DatasetKind, LeadStatus, ScoringConfig, WorkMode } from '@doomscroll/shared';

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
