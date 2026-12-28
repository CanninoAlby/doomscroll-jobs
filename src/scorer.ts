import { extractFields } from './extractor.js';
import type {
  EvaluationResult,
  ProfileConfig,
  RawThreadPost,
  ScoreBreakdownItem,
  ScoringConfig,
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

export interface PerRoleCvFitItem {
  role: string;
  score: number;
  isTech: boolean;
  skills: string[];
  workMode: string | null;
  experience: string | null;
  matchedSnippet: string | null;
}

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

  const items: PerRoleCvFitItem[] = [];

  for (const roleLabel of input.roles) {
    const rule = scoring.roles.find((r) => r.label === roleLabel);
    const isTech = rule ? rule.category === 'dev' || rule.category === 'eng' : false;
    const isHighAffinity = [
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

    // Location/remote: prefer segment-level cue if explicitly stated, else fall back to post-level
    const segRemote = /\b(?:fully\s+remote|100%\s*remote|remote|wfh|wfa)\b/i.test(localText);
    const segWfo = /\b(?:wfo|on-?site|in-?office)\b/i.test(localText);
    const segEastJava = /\b(?:malang|surabaya|sidoarjo|batu|pasuruan|east\s+java|jawa\s+timur|jatim)\b/i.test(localText);
    let localWorkMode: string | null = segRemote && !segWfo ? 'Remote' : segWfo && !segRemote ? 'WFO' : null;

    if (segEastJava || input.locationTier === 'home' || input.locationTier === 'east-java') {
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
    } else if (isTech) {
      score += scoring.cvWeights.roleAffinityOtherDev;
    }

    // Check line-local experience requirement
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

  // --- PIN MATCH SCORE ---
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

  // --- CV FIT SCORE ---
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
