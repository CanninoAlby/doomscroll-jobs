import { detectLocation, extractFields } from './extractor.js';
import {
  detectRoleFamilies,
  getRoleFamilyLabel,
  isNonComputerOnlyPost,
  isTechRoleFamily,
  mapRoleCategoryToFamily,
} from './role-families.js';
import type {
  EvaluationResult,
  ExtractedFields,
  PerRoleCvFitItem,
  ProfileConfig,
  RawThreadPost,
  RoleFamily,
  ScoreBreakdownItem,
  ScoringConfig,
  SkillRule,
  WorkMode,
} from './types.js';

function clamp(val: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function matchesAny(text: string, patterns: string[]): string | null {
  for (const p of patterns) {
    const match = text.match(new RegExp(p, 'i'));
    if (match?.[0]) return match[0];
  }
  return null;
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function skillNameToPattern(name: string): string {
  const trimmed = name.trim();
  const escaped = escapeRegexLiteral(trimmed).replace(/\s+/g, '\\s+');
  const prefix = /^\w/.test(trimmed) ? '\\b' : '(?<!\\w)';
  const suffix = /\w$/.test(trimmed) ? '\\b' : '(?!\\w)';
  return `${prefix}${escaped}${suffix}`;
}

export function buildSkillRulesFromNames(names: string[]): SkillRule[] {
  const seen = new Set<string>();
  const out: SkillRule[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, patterns: [skillNameToPattern(name)] });
  }
  return out;
}

export const GENERAL_HIRING_INTENT_PATTERNS: readonly string[] = [
  "\\bwe(?:'|’)?re\\s+hiring\\b",
  '\\bwe\\s+are\\s+hiring\\b',
  '\\bhiring\\s+now\\b',
  '\\burgent(?:ly)?\\s+hiring\\b',
  '\\bopen\\s+(?:position|role|vacancy|recruitment|loker)\\b',
  '\\blooking\\s+for\\b.{0,45}\\b(?:talent|talents|specialist|analyst|designer|developer|engineer|manager|writer|editor|staff|admin|accountant|recruiter|support|assistant)\\b',
  '\\bjoin\\s+our\\s+team\\b',
  '\\b(?:lowongan|loker)\\b',
  '\\bdibutuhkan\\b',
  '\\bmembuka\\s+lowongan\\b',
  '#hiring\\b',
  '#loker\\b',
  '#lokerit\\b',
  '#lowongankerja\\b',
  '\\bhiring\\b',
];

export const GENERAL_HARD_EXCLUSIONS: ReadonlyArray<{ reason: string; patterns: string[] }> = [
  {
    reason: 'job-seeker-self-promo',
    patterns: [
      '#opentowork\\b',
      "\\bi(?:'|’)?m\\s+looking\\s+for\\s+(?:a\\s+)?(?:job|role|opportunity|opportunities|work|position)\\b",
      '\\bi\\s+am\\s+looking\\s+for\\s+(?:a\\s+)?(?:job|role|opportunity|opportunities|work|position)\\b',
      '\\bopen\\s+to\\s+work\\b',
      '\\bsaya\\s+(?:sedang\\s+)?mencari\\s+(?:kerja|pekerjaan|loker)\\b',
      '\\bavailable\\s+for\\s+hire\\b',
      '\\bis\\s+anyone\\s+hiring\\b',
      "\\bhere(?:'|’)?s\\s+my\\s+(?:cv|portfolio|resume)\\b",
    ],
  },
  {
    reason: 'reply-or-cold-pitch',
    patterns: [
      '\\breplying\\s+to\\s+@',
      '\\bizin\\s+(?:tanya|melamar|dm)\\b',
    ],
  },
  {
    reason: 'bootcamp-or-course-promo',
    patterns: [
      '\\bbootcamp\\b',
      '\\bdiskon\\s+kelas\\b',
      '\\bdigital\\s+course\\b',
      '\\bonline\\s+course\\b',
      '\\bwebinar\\s+gratis\\b',
      '\\bfree\\s+workshop\\b',
      '\\bdaftar\\s+(?:kelas|bootcamp|workshop)\\b',
    ],
  },
  {
    reason: 'foreign-eligibility-restriction',
    patterns: [
      '\\bus\\s+citizen(?:s)?\\s+only\\b',
      '\\beu\\s+residents?\\s+only\\b',
      '\\bsingapore\\s+citizen(?:s)?\\s+only\\b',
      '\\bsg\\s+citizen(?:s)?\\s+only\\b',
      '\\bmalaysian(?:s)?\\s+only\\b',
      '\\bmust\\s+be\\s+(?:located|based|residing)\\s+in\\s+(?:the\\s+)?(?:us|usa|uk|eu|europe|canada|australia|singapore|malaysia|india|germany|japan)\\b',
    ],
  },
];

export type { PerRoleCvFitItem };

/**
 * Estimates CV Fit for each individual role inside a multi-role post by isolating
 * each role's own line/segment (preventing cross-role skill and experience bleeding).
 */
export function computePerRoleCvFit(
  input: {
    text: string;
    threadParts: string[];
    roles: string[];
    locationTier: string;
    workMode: string;
    englishFriendlyRemote: boolean;
  },
  profile: ProfileConfig,
  scoring: ScoringConfig
): PerRoleCvFitItem[] {
  if (input.roles.length === 0) return [];
  const normalized = [input.text, ...input.threadParts].join('\n').normalize('NFKC').trim();
  const segments = normalized
    .split(/\r?\n|(?=\s*(?:\d+[️⃣.)]|[•·▪▸])\s+)/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);

  const userFamilies = new Set<RoleFamily>(profile.roleFamilies ?? []);
  const targetRoleLowers = (profile.targetRoles ?? []).map((t) => t.toLowerCase().trim()).filter(Boolean);
  const items: PerRoleCvFitItem[] = [];

  for (const roleLabel of input.roles) {
    const rule = scoring.roles.find((r) => r.label === roleLabel);
    const detectedFamilies = detectRoleFamilies(roleLabel);
    const roleFamily: RoleFamily | null =
      rule?.roleFamily ??
      detectedFamilies[0] ??
      (rule ? mapRoleCategoryToFamily(rule.label, rule.category) : null);
    const isTech = rule
      ? rule.category === 'dev' || rule.category === 'eng'
      : roleFamily
      ? isTechRoleFamily(roleFamily)
      : false;
    const isHighAffinity =
      userFamilies.size > 0
        ? Boolean(
            (roleFamily && userFamilies.has(roleFamily)) ||
              targetRoleLowers.some((t) => roleLabel.toLowerCase().includes(t) || t.includes(roleLabel.toLowerCase()))
          )
        : [
            'Full Stack Developer',
            'Backend Developer',
            '.NET Developer',
            'Software Engineer',
          ].includes(roleLabel);

    const matchedSegs = segments.filter((seg) =>
      rule
        ? rule.patterns.some((p) => new RegExp(p, 'i').test(seg))
        : seg.toLowerCase().includes(roleLabel.toLowerCase())
    );
    const localText = matchedSegs.join(' | ');

    let score = 0;

    const segRemote = /\b(?:fully\s+remote|100%\s*remote|remote|wfh|wfa)\b/i.test(localText);
    const segWfo = /\b(?:wfo|on-?site|in-?office)\b/i.test(localText);
    const segPreferredCity =
      Boolean(profile.location.homeCity && new RegExp(`\\b${escapeRegexLiteral(profile.location.homeCity)}\\b`, 'i').test(localText)) ||
      profile.location.preferredCities.some(
        (c) => c.trim() && new RegExp(`\\b${escapeRegexLiteral(c.trim())}\\b`, 'i').test(localText)
      );
    let localWorkMode: string | null = segRemote && !segWfo ? 'Remote' : segWfo && !segRemote ? 'WFO' : null;

    if (segPreferredCity || input.locationTier === 'home' || input.locationTier === 'east-java') {
      score += scoring.cvWeights.homeOrEastJavaBonus;
    } else if (segRemote || input.workMode === 'Remote' || input.locationTier === 'remote') {
      score += scoring.cvWeights.remoteBonus;
      if (!localWorkMode) localWorkMode = 'Remote';
    } else if (input.locationTier === 'domestic') {
      score += scoring.cvWeights.domesticIndonesiaBonus;
    }

    const coreHits = localText
      ? profile.skills.core.filter((s) => s.patterns.some((p) => new RegExp(p, 'i').test(localText))).map((s) => s.name)
      : [];
    const secHits = localText
      ? profile.skills.secondary.filter((s) => s.patterns.some((p) => new RegExp(p, 'i').test(localText))).map((s) => s.name)
      : [];

    if (coreHits.length > 0) {
      score += Math.min(coreHits.length * scoring.cvWeights.coreSkillPerHit, scoring.cvWeights.coreSkillCap);
    }
    if (secHits.length > 0) {
      score += Math.min(secHits.length * scoring.cvWeights.secondarySkillPerHit, scoring.cvWeights.secondarySkillCap);
    }

    if (isHighAffinity) {
      score += scoring.cvWeights.roleAffinityFullStackBackend;
    } else if (isTech && userFamilies.size === 0) {
      score += scoring.cvWeights.roleAffinityOtherDev;
    }

    let experience: string | null = null;
    const expMatch = localText.match(/\b(\d{1,2})\s*(?:\+|[-–—]\s*\d{1,2})?\s*(?:yrs?|years?|tahun|thn)\b/i);
    if (expMatch?.[0] && expMatch[1]) {
      experience = expMatch[0].trim();
      const minYrs = Number.parseInt(expMatch[1], 10);
      if (Number.isFinite(minYrs) && minYrs <= profile.experience.yearsApproximate + 0.5) {
        score += scoring.cvWeights.experienceFitBonus;
      }
    }

    if (input.englishFriendlyRemote && (segRemote || input.workMode === 'Remote')) {
      score += scoring.cvWeights.englishRemoteBonus;
    }

    items.push({
      role: roleLabel,
      score: clamp(score),
      isTech,
      roleFamily,
      skills: [...coreHits, ...secHits],
      workMode: localWorkMode,
      experience,
      matchedSnippet: matchedSegs[0] ? matchedSegs[0].slice(0, 120) : null,
    });
  }

  return items.sort((a, b) => b.score - a.score);
}

export const TECH_ROLE_TITLE_RE =
  /\b(?:developers?|(?<!non[- ])dev\b|engineers?|programmers?|coders?|software|web\b|full[\s-]?stack|back[\s-]?end|front[\s-]?end|mobile|android|ios|flutter|react|vue|angular|next\.?js|nest\.?js|node\.?js|laravel|php|java|spring|golang|python|\.net|dotnet|c#|c\+\+|rust|solidity|web3|wordpress|shopify|odoo|erp|sap|devops|sre|cloud|infra(?:structure)?|network|noc\b|sysadmin|system\s+admin|it\b|qa\b|qc\s+(?:software|automation)|testers?|testing|sdet|security|cyber|pentest|soc\b|data\s*(?:analyst|engineer|scientist|architect)|bi\s+developer|\bai\b|\bml\b|llm|machine\s+learning|automation|database|dba\b|sql|oracle|mysql|postgres|blockchain|game\s+dev|unity|unreal|embedded|firmware|iot\b|robotics|solutions?\s+architect|tech(?:nical)?\s+lead|cto\b|scrum|product\s+owner|business\s+analyst|gis\b|ui\/?ux)\b/i;

/**
 * Evaluates a shared neutral job post for a specific user across ANY computer-based RoleFamily.
 * Never mutates the shared post; returns strictly user-scoped scores and exclusion reasons.
 */
export function evaluatePostForUser(
  input: {
    rawText: string;
    threadParts: string[];
    tag?: string | null;
    extracted: ExtractedFields;
  },
  profile: ProfileConfig,
  thresholds: ScoringConfig['thresholds'] = {
    minPassPinScore: 42,
    highPriorityPinScore: 68,
    minPassCvScore: 25,
  }
): EvaluationResult {
  const combinedText = [input.rawText, ...input.threadParts].join('\n').normalize('NFKC').trim();
  const baseExtracted = input.extracted;
  const userFamilies: RoleFamily[] =
    profile.roleFamilies && profile.roleFamilies.length > 0 ? profile.roleFamilies : ['engineering'];
  const userFamilySet = new Set<RoleFamily>(userFamilies);
  const preferredModes: WorkMode[] =
    profile.preferredWorkModes && profile.preferredWorkModes.length > 0
      ? profile.preferredWorkModes
      : ['Remote', 'Hybrid', 'WFO'];
  const targetRoleLowers = (profile.targetRoles ?? []).map((r) => r.trim().toLowerCase()).filter(Boolean);

  // Compute user-specific skill hits, location tier, experience gap, and GPA status on top of neutral fields
  const coreSkills = profile.skills.core
    .filter((s) => s.patterns.some((p) => new RegExp(p, 'i').test(combinedText)))
    .map((s) => s.name);
  const secondarySkills = profile.skills.secondary
    .filter((s) => s.patterns.some((p) => new RegExp(p, 'i').test(combinedText)))
    .map((s) => s.name);
  const gapSkills = profile.skills.watchlistGaps
    .filter((s) => s.patterns.some((p) => new RegExp(p, 'i').test(combinedText)))
    .map((s) => s.name);

  const loc = detectLocation(combinedText, profile, baseExtracted.workMode);
  const experienceGap: ExtractedFields['experienceGap'] =
    baseExtracted.experienceMinYears === null
      ? 'unknown'
      : baseExtracted.experienceMinYears <= profile.experience.yearsApproximate + 0.5
      ? 'fit'
      : 'stretch';
  const gpaStatus: ExtractedFields['gpaStatus'] =
    baseExtracted.gpaMin === null
      ? 'unknown'
      : profile.education.gpa >= baseExtracted.gpaMin
      ? 'clears'
      : 'below';

  const postFamilies =
    baseExtracted.roleFamilies && baseExtracted.roleFamilies.length > 0
      ? baseExtracted.roleFamilies
      : detectRoleFamilies(combinedText);

  const extracted: ExtractedFields = {
    ...baseExtracted,
    roleFamilies: postFamilies,
    location: loc.location,
    locationTier: loc.locationTier,
    experienceGap,
    gpaStatus,
    coreSkills,
    secondarySkills,
    gapSkills,
  };

  // Hard exclusions (self-promo, cold pitches, foreign citizen only, non-computer field jobs)
  for (const rule of GENERAL_HARD_EXCLUSIONS) {
    const hit = matchesAny(combinedText, rule.patterns);
    if (hit) {
      return {
        excluded: true,
        excludeReason: rule.reason,
        pinScore: 0,
        cvScore: 0,
        pinBreakdown: [{ key: 'excluded', label: 'Hard Exclusion', points: 0, detail: `${rule.reason}: "${hit}"` }],
        cvBreakdown: [],
        extracted,
        passed: false,
        highPriority: false,
      };
    }
  }

  if (isNonComputerOnlyPost(combinedText, postFamilies)) {
    return {
      excluded: true,
      excludeReason: 'non-computer-role',
      pinScore: 0,
      cvScore: 0,
      pinBreakdown: [{ key: 'excluded', label: 'Non-Computer Role', points: 0, detail: 'Post appears limited to non-computer field work' }],
      cvBreakdown: [],
      extracted,
      passed: false,
      highPriority: false,
    };
  }

  // Per-user role family match
  const matchedFamilies = postFamilies.filter((f) => userFamilySet.has(f));
  const matchedTargetRole = targetRoleLowers.find(
    (t) =>
      extracted.roles.some((r) => r.toLowerCase().includes(t) || t.includes(r.toLowerCase())) ||
      combinedText.toLowerCase().includes(t)
  );

  if (postFamilies.length > 0 && matchedFamilies.length === 0 && !matchedTargetRole) {
    return {
      excluded: true,
      excludeReason: 'role_family_mismatch',
      pinScore: 0,
      cvScore: 0,
      pinBreakdown: [
        {
          key: 'excluded',
          label: 'Role Family Mismatch',
          points: 0,
          detail: `Post families (${postFamilies.map(getRoleFamilyLabel).join(', ')}) do not match your target roles`,
        },
      ],
      cvBreakdown: [],
      extracted,
      passed: false,
      highPriority: false,
    };
  }

  // Per-user work mode exclusion (only when explicitly WFO and user wants Remote-only)
  if (
    extracted.workMode === 'WFO' &&
    preferredModes.length === 1 &&
    preferredModes[0] === 'Remote'
  ) {
    return {
      excluded: true,
      excludeReason: 'onsite_only_excluded',
      pinScore: 0,
      cvScore: 0,
      pinBreakdown: [
        {
          key: 'excluded',
          label: 'Work Mode Mismatch',
          points: 0,
          detail: 'Post is WFO/On-site only while your preference is Remote only',
        },
      ],
      cvBreakdown: [],
      extracted,
      passed: false,
      highPriority: false,
    };
  }

  const pinBreakdown: ScoreBreakdownItem[] = [];
  const hiringHit = matchesAny(combinedText, [...GENERAL_HIRING_INTENT_PATTERNS]);
  if (hiringHit) {
    pinBreakdown.push({
      key: 'hiringIntent',
      label: 'Hiring Intent',
      points: 24,
      detail: `Matched "${hiringHit.trim()}"`,
    });
  }

  if (matchedFamilies.length > 0 || matchedTargetRole) {
    pinBreakdown.push({
      key: 'roleFamilyMatch',
      label: 'Role Match',
      points: 28,
      detail: matchedTargetRole
        ? `Target role "${matchedTargetRole}"`
        : matchedFamilies.map(getRoleFamilyLabel).join(', '),
    });
  }

  if (matchedTargetRole && matchedFamilies.length > 0) {
    pinBreakdown.push({
      key: 'targetRoleBoost',
      label: 'Exact Target Boost',
      points: 10,
      detail: `Matches "${matchedTargetRole}" in ${getRoleFamilyLabel(matchedFamilies[0]!)}`,
    });
  }

  if (extracted.locationTier !== 'unknown' || extracted.workMode === 'Remote') {
    pinBreakdown.push({
      key: 'locationOrRemote',
      label: 'Location / Remote',
      points: 16,
      detail: `${extracted.location} (${extracted.workMode})`,
    });
  }

  if (extracted.applyMethods.length > 0) {
    pinBreakdown.push({
      key: 'applyChannel',
      label: 'Apply Channel',
      points: 10,
      detail: extracted.applyMethods.join(', '),
    });
  }

  const structuredSignals = [
    extracted.salaryText ? 'salary' : null,
    extracted.experienceText ? 'exp' : null,
    extracted.educationText ? 'edu' : null,
    extracted.eligibilityText ? 'eligibility' : null,
    extracted.isMultiPart ? '1/N thread' : null,
    coreSkills.length + secondarySkills.length > 0 ? 'skills' : null,
  ].filter(Boolean) as string[];
  if (structuredSignals.length >= 2) {
    pinBreakdown.push({
      key: 'structuredDetails',
      label: 'Structured Job Details',
      points: 6,
      detail: structuredSignals.join(', '),
    });
  } else if (structuredSignals.length === 1) {
    pinBreakdown.push({
      key: 'structuredDetails',
      label: 'Partial Job Details',
      points: 3,
      detail: structuredSignals[0]!,
    });
  }

  if (extracted.workMode !== 'Unknown' && preferredModes.includes(extracted.workMode)) {
    pinBreakdown.push({
      key: 'workModePref',
      label: 'Preferred Work Mode',
      points: 6,
      detail: extracted.workMode,
    });
  }

  const pinScore = clamp(pinBreakdown.reduce((sum, i) => sum + i.points, 0));

  // CV Fit
  const cvBreakdown: ScoreBreakdownItem[] = [];
  if (extracted.locationTier === 'home' || extracted.locationTier === 'east-java') {
    cvBreakdown.push({
      key: 'location',
      label: 'Home / Preferred City',
      points: 28,
      detail: `${extracted.location} (${extracted.workMode})`,
    });
  } else if (extracted.workMode === 'Remote' || extracted.locationTier === 'remote') {
    cvBreakdown.push({
      key: 'location',
      label: 'Remote Friendly',
      points: 24,
      detail: 'Compatible with remote work preference',
    });
  } else if (extracted.locationTier === 'domestic') {
    cvBreakdown.push({
      key: 'location',
      label: 'Indonesia (Domestic)',
      points: 10,
      detail: `${extracted.location} (${extracted.workMode})`,
    });
  }

  if (coreSkills.length > 0) {
    cvBreakdown.push({
      key: 'coreSkills',
      label: 'Core CV Skills',
      points: Math.min(coreSkills.length * 9, 40),
      detail: coreSkills.join(', '),
    });
  }

  if (secondarySkills.length > 0) {
    cvBreakdown.push({
      key: 'secondarySkills',
      label: 'Secondary CV Skills',
      points: Math.min(secondarySkills.length * 5, 14),
      detail: secondarySkills.join(', '),
    });
  }

  if (matchedTargetRole) {
    cvBreakdown.push({
      key: 'roleAffinity',
      label: 'Target Role Match',
      points: 14,
      detail: matchedTargetRole,
    });
  } else if (matchedFamilies.length > 0) {
    cvBreakdown.push({
      key: 'roleAffinity',
      label: 'Role Family Match',
      points: 10,
      detail: matchedFamilies.map(getRoleFamilyLabel).join(', '),
    });
  }

  if (experienceGap === 'fit') {
    cvBreakdown.push({
      key: 'experienceFit',
      label: 'Experience Match',
      points: 8,
      detail: `Asks ${extracted.experienceText} (profile ~${profile.experience.yearsApproximate}y)`,
    });
  }

  if (gpaStatus === 'clears') {
    cvBreakdown.push({
      key: 'gpaClear',
      label: 'GPA Clears Floor',
      points: 4,
      detail: `Profile ${profile.education.gpa} >= ${extracted.gpaMin}`,
    });
  }

  if (extracted.englishFriendlyRemote) {
    cvBreakdown.push({
      key: 'englishRemote',
      label: 'English Remote Bonus',
      points: 6,
      detail: `Global remote (${profile.languages.english || 'English'})`,
    });
  }

  const cvScore = clamp(cvBreakdown.reduce((sum, i) => sum + i.points, 0));
  const hasRelevantMatch = matchedFamilies.length > 0 || Boolean(matchedTargetRole) || postFamilies.length === 0;
  const passed = Boolean(hiringHit) && hasRelevantMatch && pinScore >= thresholds.minPassPinScore;
  const highPriority = passed && pinScore >= thresholds.highPriorityPinScore;

  return {
    excluded: false,
    excludeReason: null,
    pinScore,
    cvScore,
    pinBreakdown,
    cvBreakdown,
    extracted,
    passed,
    highPriority,
  };
}

/**
 * Legacy config-driven evaluator used by local single-user CLI, server, and existing tests.
 */
export function evaluatePost(
  post: RawThreadPost,
  profile: ProfileConfig,
  scoring: ScoringConfig
): EvaluationResult {
  const combinedText = [post.text, ...post.threadParts].join('\n').normalize('NFKC').trim();
  const extracted = extractFields(post, profile, scoring);

  for (const rule of scoring.negativeHardExclusions) {
    const hit = matchesAny(combinedText, rule.patterns);
    if (hit) {
      return {
        excluded: true,
        excludeReason: rule.reason,
        pinScore: 0,
        cvScore: 0,
        pinBreakdown: [{ key: 'excluded', label: 'Hard Exclusion', points: 0, detail: `${rule.reason}: "${hit}"` }],
        cvBreakdown: [],
        extracted,
        passed: false,
        highPriority: false,
      };
    }
  }

  const hasDevOrEngRole =
    extracted.roleCategories.includes('dev') || extracted.roleCategories.includes('eng');
  const hasTechFallbackRole = extracted.roles.some(
    (r) => r.toLowerCase() !== 'non-dev role' && TECH_ROLE_TITLE_RE.test(r)
  );
  const hasOnlyNonDevRole =
    extracted.roles.length > 0 && !hasDevOrEngRole && !hasTechFallbackRole;

  if (hasOnlyNonDevRole) {
    return {
      excluded: true,
      excludeReason: 'non-dev-only',
      pinScore: 0,
      cvScore: 0,
      pinBreakdown: [
        {
          key: 'excluded',
          label: 'Non-Dev Role Only',
          points: 0,
          detail: `Matched only non-dev roles: ${extracted.roles.join(', ')}`,
        },
      ],
      cvBreakdown: [],
      extracted,
      passed: false,
      highPriority: false,
    };
  }

  const pinBreakdown: ScoreBreakdownItem[] = [];
  const hiringHit = matchesAny(combinedText, scoring.hiringIntentPatterns);
  if (hiringHit) {
    pinBreakdown.push({
      key: 'hiringIntent',
      label: 'Hiring Intent',
      points: scoring.pinWeights.hiringIntent,
      detail: `Matched "${hiringHit.trim()}"`,
    });
  }

  if (hasDevOrEngRole) {
    pinBreakdown.push({
      key: 'roleMatch',
      label: 'Dev/Eng Role Match',
      points: scoring.pinWeights.roleMatch,
      detail: extracted.roles.join(', '),
    });
  }

  if (extracted.hasBoostedRole) {
    pinBreakdown.push({
      key: 'fullStackWebBoost',
      label: 'Core Web/Dev Boost',
      points: scoring.pinWeights.fullStackWebBoost,
      detail: 'Matches Full Stack / Backend / Frontend / .NET / Software Engineer',
    });
  } else if (hasDevOrEngRole && extracted.roles.length > 1) {
    pinBreakdown.push({
      key: 'multiRoleBonus',
      label: 'Multi-Role Listing',
      points: 6,
      detail: `${extracted.roles.length} roles listed`,
    });
  }

  if (extracted.locationTier !== 'unknown' || extracted.workMode === 'Remote') {
    pinBreakdown.push({
      key: 'locationOrRemote',
      label: 'Indonesia / Remote',
      points: scoring.pinWeights.locationOrRemote,
      detail: `${extracted.location} (${extracted.workMode})`,
    });
  }

  if (extracted.applyMethods.length > 0) {
    pinBreakdown.push({
      key: 'applyChannel',
      label: 'Apply Channel',
      points: scoring.pinWeights.applyChannel,
      detail: extracted.applyMethods.join(', '),
    });
  }

  const structuredSignals = [
    extracted.salaryText ? 'salary' : null,
    extracted.experienceText ? 'exp' : null,
    extracted.educationText ? 'edu' : null,
    extracted.eligibilityText ? 'eligibility' : null,
    extracted.isMultiPart ? '1/N thread' : null,
    extracted.coreSkills.length + extracted.gapSkills.length > 0 ? 'tech stack' : null,
  ].filter(Boolean) as string[];

  if (structuredSignals.length >= 2) {
    pinBreakdown.push({
      key: 'structuredDetails',
      label: 'Structured Job Details',
      points: scoring.pinWeights.structuredDetails,
      detail: structuredSignals.join(', '),
    });
  } else if (structuredSignals.length === 1) {
    pinBreakdown.push({
      key: 'structuredDetails',
      label: 'Partial Job Details',
      points: Math.round(scoring.pinWeights.structuredDetails / 2),
      detail: structuredSignals[0]!,
    });
  }

  const tagLower = (post.tag ?? '').toLowerCase();
  const textLower = combinedText.toLowerCase();
  const matchedTag = scoring.preferredTags.find((t) => {
    const norm = t.trim().toLowerCase();
    return norm.length > 0 && (tagLower.includes(norm) || textLower.includes(`#${norm.replace(/\s+/g, '')}`));
  });
  if (matchedTag) {
    pinBreakdown.push({
      key: 'preferredTag',
      label: 'Preferred Tag',
      points: scoring.pinWeights.preferredTag,
      detail: `#${matchedTag.trim().toLowerCase()}`,
    });
  }

  if (extracted.roleCategories.includes('non-dev') && !hasDevOrEngRole) {
    pinBreakdown.push({
      key: 'nonDevRolePenalty',
      label: 'Non-Dev Penalty',
      points: scoring.pinWeights.nonDevRolePenalty,
      detail: 'No dev/eng role found',
    });
  }

  const pinScore = clamp(pinBreakdown.reduce((sum, item) => sum + item.points, 0));

  const cvBreakdown: ScoreBreakdownItem[] = [];
  const homeCityLabel = profile.location.homeCity
    ? profile.location.homeCity
        .split(/\s+/)
        .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : ''))
        .join(' ')
    : 'Home City';

  if (extracted.locationTier === 'home' || extracted.locationTier === 'east-java') {
    cvBreakdown.push({
      key: 'location',
      label: `${homeCityLabel} / Preferred`,
      points: scoring.cvWeights.homeOrEastJavaBonus,
      detail: `${extracted.location} (${extracted.workMode})`,
    });
  } else if (extracted.workMode === 'Remote' || extracted.locationTier === 'remote') {
    cvBreakdown.push({
      key: 'location',
      label: 'Remote Friendly',
      points: scoring.cvWeights.remoteBonus,
      detail: `No relocation needed from ${homeCityLabel}`,
    });
  } else if (extracted.locationTier === 'domestic') {
    cvBreakdown.push({
      key: 'location',
      label: 'Indonesia (Relocation)',
      points: scoring.cvWeights.domesticIndonesiaBonus,
      detail: `${extracted.location} (${extracted.workMode})`,
    });
  }

  if (extracted.coreSkills.length > 0) {
    const rawCorePts = extracted.coreSkills.length * scoring.cvWeights.coreSkillPerHit;
    const corePts = Math.min(rawCorePts, scoring.cvWeights.coreSkillCap);
    cvBreakdown.push({
      key: 'coreSkills',
      label: 'Core CV Stack',
      points: corePts,
      detail: extracted.coreSkills.join(', '),
    });
  }

  if (extracted.secondarySkills.length > 0) {
    const rawSecPts = extracted.secondarySkills.length * scoring.cvWeights.secondarySkillPerHit;
    const secPts = Math.min(rawSecPts, scoring.cvWeights.secondarySkillCap);
    cvBreakdown.push({
      key: 'secondarySkills',
      label: 'Secondary CV Stack',
      points: secPts,
      detail: extracted.secondarySkills.join(', '),
    });
  }

  const hasHighAffinityRole = extracted.roles.some((r) =>
    ['Full Stack Developer', 'Backend Developer', '.NET Developer', 'Software Engineer'].includes(r)
  );
  if (hasHighAffinityRole) {
    cvBreakdown.push({
      key: 'roleAffinity',
      label: 'CV Role Affinity',
      points: scoring.cvWeights.roleAffinityFullStackBackend,
      detail: 'Aligns with backend / .NET / full-stack track',
    });
  } else if (hasDevOrEngRole) {
    cvBreakdown.push({
      key: 'roleAffinity',
      label: 'Adjacent Dev/Eng Role',
      points: scoring.cvWeights.roleAffinityOtherDev,
      detail: extracted.roles.join(', '),
    });
  }

  if (extracted.experienceGap === 'fit') {
    cvBreakdown.push({
      key: 'experienceFit',
      label: 'Experience Match',
      points: scoring.cvWeights.experienceFitBonus,
      detail: `Asks ${extracted.experienceText} (CV ~${profile.experience.yearsApproximate}y)`,
    });
  }

  if (extracted.gpaStatus === 'clears') {
    cvBreakdown.push({
      key: 'gpaClear',
      label: 'GPA Clears Floor',
      points: scoring.cvWeights.gpaClearBonus,
      detail: `CV ${profile.education.gpa} >= ${extracted.gpaMin}`,
    });
  }

  if (extracted.englishFriendlyRemote) {
    cvBreakdown.push({
      key: 'englishRemote',
      label: 'English Remote Bonus',
      points: scoring.cvWeights.englishRemoteBonus,
      detail: `Global remote fits ${profile.languages.english}`,
    });
  }

  const cvScore = clamp(cvBreakdown.reduce((sum, item) => sum + item.points, 0));
  const passed = Boolean(hiringHit) && hasDevOrEngRole && pinScore >= scoring.thresholds.minPassPinScore;
  const highPriority = passed && pinScore >= scoring.thresholds.highPriorityPinScore;

  return {
    excluded: false,
    excludeReason: null,
    pinScore,
    cvScore,
    pinBreakdown,
    cvBreakdown,
    extracted,
    passed,
    highPriority,
  };
}
