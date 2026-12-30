import { detectRoleFamilies, mapRoleCategoryToFamily } from './role-families.js';
import type {
  ExtractedFields,
  ProfileConfig,
  RawThreadPost,
  RoleFamily,
  ScoringConfig,
  WorkMode,
} from './types.js';

function compileRegex(pattern: string, flags = 'i'): RegExp {
  return new RegExp(pattern, flags);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTermRegex(term: string): RegExp {
  const trimmed = term.trim();
  const escaped = escapeRegex(trimmed).replace(/\s+/g, '\\s+');
  const prefix = /^\w/.test(trimmed) ? '\\b' : '(?<!\\w)';
  const suffix = /\w$/.test(trimmed) ? '\\b' : '(?!\\w)';
  return new RegExp(`${prefix}${escaped}${suffix}`, 'i');
}

function capitalize(word: string): string {
  return word
    .split(/\s+/)
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function detectSkills(
  text: string,
  rules: Array<{ name: string; patterns: string[] }>
): string[] {
  const hits: string[] = [];
  for (const rule of rules) {
    if (rule.patterns.some((p) => compileRegex(p).test(text))) {
      hits.push(rule.name);
    }
  }
  return hits;
}

export function detectWorkMode(text: string): WorkMode {
  const hasRemote = /\b(?:fully\s+remote|100%\s*remote|full\s+remote|remote|wfh|work\s+from\s+home|work\s+from\s+anywhere|wfa)\b/i.test(text);
  const hasHybrid = /\bhybrid\b/i.test(text);
  const hasWfo = /\b(?:wfo|on-?site|in-?office|work\s+from\s+office)\b/i.test(text);

  if (hasHybrid) return 'Hybrid';
  if (hasRemote && !hasWfo) return 'Remote';
  if (hasWfo && !hasRemote) return 'WFO';
  if (hasRemote && hasWfo) return 'Hybrid';
  return 'Unknown';
}

export function detectLocation(
  text: string,
  profile: ProfileConfig,
  workMode: WorkMode
): { location: string; locationTier: ExtractedFields['locationTier'] } {
  const lower = text.toLowerCase();

  if (profile.location.homeCity.trim() && buildTermRegex(profile.location.homeCity).test(lower)) {
    return { location: capitalize(profile.location.homeCity), locationTier: 'home' };
  }

  for (const city of profile.location.preferredCities) {
    if (city.trim() && buildTermRegex(city).test(lower)) {
      return { location: capitalize(city), locationTier: 'east-java' };
    }
  }

  for (const city of profile.location.domesticCities) {
    if (city === 'indonesia' || !city.trim()) continue;
    if (buildTermRegex(city).test(lower)) {
      return { location: capitalize(city), locationTier: 'domestic' };
    }
  }

  if (workMode === 'Remote') {
    return { location: 'Remote', locationTier: 'remote' };
  }

  if (/\bindonesia\b/i.test(lower)) {
    return { location: 'Indonesia', locationTier: 'domestic' };
  }

  return { location: 'Unknown', locationTier: 'unknown' };
}

export const DEFAULT_DOMESTIC_CITIES: readonly string[] = [
  'jakarta',
  'bandung',
  'surabaya',
  'malang',
  'yogyakarta',
  'jogja',
  'semarang',
  'bali',
  'denpasar',
  'tangerang',
  'bekasi',
  'bogor',
  'depok',
  'medan',
  'makassar',
  'solo',
  'palembang',
  'balikpapan',
  'batam',
  'sidoarjo',
  'gresik',
  'indonesia',
];

function extractSalary(text: string): string | null {
  const patterns = [
    /(?:salary|gaji|range|budget)\s*[:\-]?\s*(rp\.?\s*[\d.,]+\s*(?:[-–—to]+|\s+to\s+)\s*[\d.,]+\s*(?:juta|jt|mio|million|k)?(?:\s*(?:gross|nett?|net)\s*(?:\/\s*(?:month|bulan|bln))?)?)/i,
    /(rp\.?\s*[\d.,]+\s*(?:[-–—]|to)\s*[\d.,]+\s*(?:juta|jt|mio|million)(?:\s*(?:gross|nett?|net))?(?:\s*\/\s*(?:month|bulan|bln))?)/i,
    /(idr\s*[\d.,]+\s*(?:[-–—]|to)\s*[\d.,]+\s*(?:juta|jt|mio|m|k)?(?:\s*\/\s*(?:month|mo|bulan))?)/i,
    /(\$\s*[\d.,]+k?\s*(?:[-–—]|to)?\s*(?:\$?\s*[\d.,]+k?)?\s*(?:\/\s*(?:month|mo|year|yr|hr|hour)|per\s+(?:month|year|hour)|usd))/i,
  ];
  for (const re of patterns) {
    const match = text.match(re);
    if (match?.[1]) return match[1].replace(/\s+/g, ' ').trim();
  }
  return null;
}

function extractExperience(
  text: string,
  approxYears: number
): { text: string | null; minYears: number | null; gap: ExtractedFields['experienceGap'] } {
  const patterns = [
    /(?:min\.?|minimal|experience[:\-]?|pengalaman[:\-]?)\s*(\d+(?:\.\d+)?)\s*(?:\+|[-–—]\s*\d+(?:\.\d+)?)?\s*(?:years?|yrs?|tahun|thn)\b/i,
    /(\d+(?:\.\d+)?)\s*[-–—]\s*\d+(?:\.\d+)?\s*(?:years?|yrs?|tahun|thn)\b(?:\s+(?:of\s+)?experience)?/i,
    /(\d+(?:\.\d+)?)\+\s*(?:years?|yrs?|tahun|thn)\b/i,
  ];
  for (const re of patterns) {
    const match = text.match(re);
    if (match?.[0] && match?.[1]) {
      const minYears = Number.parseFloat(match[1]);
      if (Number.isFinite(minYears) && minYears <= 20) {
        const gap: ExtractedFields['experienceGap'] = minYears <= approxYears + 0.5 ? 'fit' : 'stretch';
        return {
          text: match[0]
            .replace(/\s+/g, ' ')
            .replace(/^(?:experience|pengalaman)\s*[:\-]\s*/i, '')
            .trim(),
          minYears,
          gap,
        };
      }
    }
  }
  return { text: null, minYears: null, gap: 'unknown' };
}

function extractEducationAndGpa(
  text: string,
  userGpa: number
): { educationText: string | null; gpaMin: number | null; gpaStatus: ExtractedFields['gpaStatus'] } {
  let educationText: string | null = null;
  const eduMatch = text.match(
    /(?:min\.?\s*)?(?:bachelor(?:'s)?\s+degree|diploma\s+degree|s1|d3|d4|sarjana)(?:[^\n•|]{0,55})/i
  );
  if (eduMatch?.[0]) {
    educationText = eduMatch[0].replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '');
  }

  let gpaMin: number | null = null;
  let gpaStatus: ExtractedFields['gpaStatus'] = 'unknown';
  const gpaMatch = text.match(/\b(?:gpa|ipk)\s*(?:min\.?|minimum|>=|:)?\s*(\d\.\d{1,2})/i);
  if (gpaMatch?.[1]) {
    const parsed = Number.parseFloat(gpaMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 4) {
      gpaMin = parsed;
      gpaStatus = userGpa >= parsed ? 'clears' : 'below';
    }
  }

  return { educationText, gpaMin, gpaStatus };
}

function extractEligibility(text: string): string | null {
  const match = text.match(
    /\b(?:wni\s+only|indonesia(?:n)?\s+citizen(?:s)?\s+only|indonesian\s+only|open\s+to\s+indonesia|worldwide|global\s+remote|anywhere\s+in\s+the\s+world)\b/i
  );
  return match?.[0] ? match[0].replace(/\s+/g, ' ').trim() : null;
}

function extractSeniority(text: string): string | null {
  const levels: string[] = [];
  if (/\b(?:fresh\s*grad(?:uate)?|entry[\s-]?level|junior|jr\.?)\b/i.test(text)) levels.push('Junior/Entry');
  if (/\b(?:mid(?:dle)?[\s-]?level|intermediate)\b/i.test(text)) levels.push('Middle');
  if (/\b(?:senior|sr\.?)\b/i.test(text)) levels.push('Senior');
  if (/\b(?:staff|principal|lead|tech\s+lead)\b/i.test(text)) levels.push('Staff/Lead');
  return levels.length > 0 ? levels.join(' / ') : null;
}

function extractCompany(text: string): string | null {
  const ptMatch = text.match(/\b((?:PT|CV)\.?\s+[A-Z][A-Za-z0-9&.,\s]{2,40}?)(?:\s+(?:is\s+looking|sedang|membuka|hiring|we\s+are)\b|[.,\n|])/);
  if (ptMatch?.[1]) {
    return ptMatch[1].replace(/\s+/g, ' ').trim();
  }
  return null;
}

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s)>\]]+/gi) ?? [];
  return matches.map((u) => u.replace(/[.,;]+$/, ''));
}

export function extractEmailsFromText(text: string): string[] {
  const sanitized = text.replace(/[\u200B-\u200D\uFEFF]/g, '');
  const matches = sanitized.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:)>]+$/, '');
    if (/\.(?:png|jpg|jpeg|webp|gif|svg)$/i.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

function extractEmailSubjectHint(text: string): string | null {
  const match = text.match(/\b(?:subject|subjek|judul\s+email)\s*[:\-]\s*([^\n]{3,100})/i);
  return match?.[1] ? match[1].trim() : null;
}

export const DEFAULT_APPLY_CHANNEL_PATTERNS: ScoringConfig['applyChannelPatterns'] = {
  dm: ['\\bdm\\b', '\\bdirect\\s+message\\b', '\\bdrop\\s+(?:a\\s+)?dm\\b', '\\bmessage\\s+me\\b', '\\bchat\\s+me\\b'],
  form: ['forms\\.gle', 'docs\\.google\\.com/forms', 'bit\\.ly', 'airtable\\.com', 'typeform\\.com', 'tally\\.so', 'notion\\.site'],
  email: ['[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}'],
  ats: ['linkedin\\.com/jobs', 'glints\\.com', 'jobstreet', 'kalibrr', 'dealls', 'lever\\.co', 'greenhouse\\.io', 'workable\\.com', 'ashbyhq\\.com'],
};

function detectApplyMethods(
  text: string,
  links: string[],
  patterns: ScoringConfig['applyChannelPatterns']
): string[] {
  const haystack = `${text}\n${links.join('\n')}`;
  const methods: string[] = [];
  if (patterns.dm.some((p) => compileRegex(p).test(haystack))) methods.push('DM');
  if (patterns.form.some((p) => compileRegex(p).test(haystack))) methods.push('Form');
  if (patterns.email.some((p) => compileRegex(p).test(haystack))) methods.push('Email');
  if (patterns.ats.some((p) => compileRegex(p).test(haystack))) methods.push('ATS/Link');
  return methods;
}

function stripLeadingMarkers(line: string): string {
  return line
    .replace(
      /^[\s•·▪▸►▶→➔➜➡➤📌📍🔹🔸✅☑️🔹⭐🔥🚀📢💼🎯📋📝✨📦🏢🚚🎬☕️💅\uFE0F\u200D\d️⃣.\-–—*)\]]+/u,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanRoleCandidate(raw: string): string {
  return stripLeadingMarkers(raw)
    .replace(/\s+(?:—|–|\|)\s+.*$/, '')
    .replace(/\s+\b(?:di|at)\s+(?:PT\.?|CV\.?|[A-Z]).*$/, '')
    .replace(
      /\s*\((?:code|kode|penempatan|lokasi|area|based|wfo|wfh|remote(?:\s+opportunit(?:y|ies))?|hybrid|full[\s-]?time|part[\s-]?time|contract|freelance)[^)]*\)\s*$/i,
      ''
    )
    .replace(/\s+(?:buat|untuk|yang|to\s+join|with\s+expertise|urgently|please\s+dm).*$/i, '')
    .replace(/[!?.:,;\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const FALLBACK_NOISE_RE =
  /(?:https?:\/\/|www\.|@|#|(?:\b(?:rp|idr)\b|\$|\b(?:juta|jt|ribu|rb)\b)|\b(?:gpa|ipk|sma|smk|s1|s2|d3|d4|tahun|thn|years?|bulan|bln|months?|wfo|wfh|email|kirim(?:kan)?|send|apply|dm|link|poster|follow|swipe|deadline|penempatan|lokasi|gaji|salary|tugas|jobdesk|kualifikasi|requirements?|fasilitas|benefits?|syarat|pendidikan|usia|maks(?:imal)?|min(?:imal)?\.?|pria|wanita|jam\s+\d|libur|pembayaran|target|pengalaman|experience|fresh\s+grad|join\s+our|whatsapp|channel|bio|comment|share|reposts?|threads?|sdn\s+bhd|llc|inc\.?|tbk)\b|^\d{1,2}\/\d{1,2}|^\d{4}$)/i;

const FALLBACK_PROSE_START_RE =
  /^(?:yang|dan|atau|untuk|dengan|dalam|pada|dari|ke|memiliki|mampu|bersedia|dapat|bisa|menguasai|melakukan|bertanggung|mencari|membuka|sedang|kami|kita|anda|kamu|jika|apabila|silakan|silahkan|cek|info|baca|pelajari|tertarik|hubungi|we\b|you\b|our\b|the\b|this\b|that\b|if\b|please\b|to\b|for\b|with\b|able\b|strong\b|good\b|have\b|has\b|must\b|looking\b)\b/i;

const FALLBACK_GENERIC_RE =
  /^(?:all|urgent|hiring|now|team|operator\s+info|lowongan|loker|posisi|position|positions|roles?|jobs?|career|karir|jakarta(?:\s+(?:selatan|utara|barat|timur|pusat))?|bandung|surabaya|malang|sidoarjo|gresik|yogyakarta|jogja|semarang|bali|tangerang|bekasi|bogor|depok|medan|makassar|solo|indonesia|pt|cv|staff|officer|info|baru|terbaru|segera|update|hari\s+ini|staff\s+atau\s+officer)$/i;

function isValidFallbackRole(candidate: string): boolean {
  if (candidate.length < 3 || candidate.length > 56) return false;
  const words = candidate.split(/\s+/);
  if (words.length > 6) return false;
  if (!/^[A-Za-z]/.test(candidate)) return false;
  if (/^\d+$/.test(candidate)) return false;
  if (FALLBACK_NOISE_RE.test(candidate)) return false;
  if (FALLBACK_PROSE_START_RE.test(candidate)) return false;
  if (FALLBACK_GENERIC_RE.test(candidate)) return false;
  return true;
}

export function extractFallbackRoles(text: string): string[] {
  const normalized = text.normalize('NFKC');
  const lines = normalized.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const found: string[] = [];
  const seen = new Set<string>();

  const pushRole = (raw: string) => {
    const cleaned = cleanRoleCandidate(raw);
    if (!isValidFallbackRole(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    found.push(cleaned);
  };

  const headerRe =
    /(?:we(?:'|’)?re\s+(?:urgently\s+)?hiring|we\s+are\s+(?:urgently\s+)?hiring|urgent(?:ly)?\s+hiring|hiring\s+now|open\s+(?:position|role|recruitment)|hiring|lowongan(?:\s+kerja)?|loker|posisi(?:\s+(?:yang|yg)\s+dibuka)?|position|dibutuhkan(?:\s+segera)?)\s*[!🚀📢👀💻\uFE0F]*\s*[:\-–—|]\s*([^\n]{3,90})/gi;
  for (const m of normalized.matchAll(headerRe)) {
    if (m[1]) pushRole(m[1]);
  }

  const listHeaderRe =
    /(?:posisi(?:\s+(?:yang|yg)\s+dibuka)?|positions?|available\s+(?:roles?|positions?)|open\s+(?:roles?|positions?)|sebagai|untuk\s+posisi|lowongan(?:\s+posisi|\s+untuk)?|beberapa\s+posisi(?:\s+berikut)?|we(?:'|’)?re\s+(?:urgently\s+)?hiring|we\s+are\s+(?:urgently\s+)?hiring|hiring\s+for\s+[^.\n]{0,40}\broles?\b)[^a-zA-Z0-9\n]*$/i;
  const bulletPrefixRe = /^(?:[•·▪▸►▶→➔➜➡➤📌🔹🔸✅☑️⭐️]|[-*–—]|\d+[.)]|[\d]️⃣)/u;
  const sectionStopRe =
    /^(?:lokasi|penempatan|placement|kualifikasi|requirement|requirements|cara\s+melamar|kirim|send|apply|benefit|fasilitas|tugas|jobdesk|syarat|pendidikan|contact|hubungi|email|catatan|note)\b/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!listHeaderRe.test(line)) continue;
    let grabbedAnyBullet = false;
    for (let j = i + 1; j < lines.length && j <= i + 12; j++) {
      const next = lines[j]!;
      const stripped = stripLeadingMarkers(next);
      if (sectionStopRe.test(stripped)) break;
      if (bulletPrefixRe.test(next)) {
        pushRole(next);
        grabbedAnyBullet = true;
      } else if (!grabbedAnyBullet && j === i + 1 && /\b(?:we(?:'|’)?re|we\s+are|urgent)/i.test(line)) {
        pushRole(next);
        break;
      } else {
        break;
      }
    }
  }

  const arrowPrefixRe = /^(?:➡\uFE0F?|→|➔|➜|➤|▶\uFE0F?)\s*(.+)$/u;
  for (const line of lines) {
    const m = line.match(arrowPrefixRe);
    if (m?.[1]) pushRole(m[1]);
  }

  const inlinePatterns = [
    /\bis\s+looking\s+for\s+(?:a|an)\s+([A-Z][A-Za-z0-9/+\s&-]{2,48}?)(?:\s+to\s+join|\s+who\b|\s+that\b|[.,!;\n])/g,
    /\blooking\s+for\s+(?:a|an)\s+([A-Z][A-Za-z0-9/+\s&-]{2,48}?)(?:\s+to\s+join|\s+who\b|\s+that\b|\s+with\b|\s+for\b|[.,!;\n💻])/g,
    /\bmembuka\s+lowongan\s+(?:untuk\s+)?posisi\s+([A-Za-z0-9/+\s&()-]{2,56}?)(?:\s+(?:di|untuk|penempatan|lokasi|area)\b|[.,!;\n📍])/gi,
    /\b[Ll]oker\s+[^!\n]{2,28}!\s*([A-Z][A-Za-z0-9/+\s&()-]{2,48}?)(?:\s+(?:—|–|-|di)\s+|[.,!;\n✅📍💰])/g,
    /\b[Ll]oker\s+([A-Z][A-Za-z0-9/+\s&()-]{2,44}?)\s+(?:di|—|–)\s+(?:PT\.?|CV\.?|[A-Z])/g,
    /\b[Ff]ull(?:y)?\s+[Rr]emote\s*[-–—:]\s*([A-Z][A-Za-z0-9/+\s&()-]{2,48}?)(?:[.,!;\n]|$)/g,
    /\bopen\s+loker\s+([A-Za-z0-9/+\s&-]{2,40}?)(?:\s+(?:buat|di|untuk|at|area|lokasi|penempatan)\b|[.,!;\n])/gi,
    /\blagi\s+nyari\s+([A-Za-z0-9/+\s&-]{2,40}?)(?:[.,!;\n💻])/gi,
    /\bmencari\s+([A-Z][A-Za-z0-9/+\s&-]{2,40}?)(?:\s+yang\b|\s+untuk\b|\s+dengan\b|[.,!;\n])/g,
  ];
  for (const re of inlinePatterns) {
    for (const m of normalized.matchAll(re)) {
      if (m[1]) pushRole(m[1]);
    }
  }

  return found.slice(0, 10);
}

/**
 * Extracts neutral job-post metadata at ingestion time without binding to any single user's profile.
 */
export function extractNeutralFields(post: RawThreadPost): ExtractedFields {
  const combinedText = [post.text, ...post.threadParts].join('\n').normalize('NFKC').trim();
  const links = Array.from(new Set([...post.links, ...extractUrlsFromText(combinedText)]));
  const roles = extractFallbackRoles(combinedText);
  const roleFamilies = detectRoleFamilies(combinedText);
  const workMode = detectWorkMode(combinedText);
  const neutralProfile: ProfileConfig = {
    location: {
      homeCity: '',
      preferredCities: [],
      domesticCities: [...DEFAULT_DOMESTIC_CITIES],
    },
    experience: { yearsApproximate: 0, summary: '' },
    education: { degree: '', status: '', gpa: 0, gpaScale: 4 },
    languages: { indonesian: '', english: '' },
    skills: { core: [], secondary: [], watchlistGaps: [] },
  };
  const { location, locationTier } = detectLocation(combinedText, neutralProfile, workMode);
  const salaryText = extractSalary(combinedText);
  const exp = extractExperience(combinedText, 0);
  const edu = extractEducationAndGpa(combinedText, 0);
  const eligibilityText = extractEligibility(combinedText);
  const seniorityText = extractSeniority(combinedText);
  const companyText = extractCompany(combinedText);
  const applyMethods = detectApplyMethods(combinedText, links, DEFAULT_APPLY_CHANNEL_PATTERNS);
  const applyEmails = extractEmailsFromText(combinedText);
  const emailSubjectHint = applyEmails.length > 0 ? extractEmailSubjectHint(combinedText) : null;
  if (applyEmails.length > 0 && !applyMethods.includes('Email')) {
    applyMethods.push('Email');
  }
  const isMultiPart =
    Boolean(post.hasThreadFraction) ||
    post.threadParts.length > 0 ||
    /\b1\s*\/\s*[2-9]\b/.test(combinedText);
  const isIndoSpecific = /\b(?:wni|indonesia(?:n)?\s+citizen|juta|jt|loker|dibutuhkan|lowongan|kirim\s+cv|dm\s+aku)\b/i.test(
    combinedText
  );
  const englishFriendlyRemote = workMode === 'Remote' && !isIndoSpecific;

  return {
    roles,
    roleCategories: [],
    roleFamilies,
    hasBoostedRole: false,
    location,
    locationTier,
    workMode,
    salaryText,
    experienceText: exp.text,
    experienceMinYears: exp.minYears,
    experienceGap: 'unknown',
    educationText: edu.educationText,
    gpaMin: edu.gpaMin,
    gpaStatus: 'unknown',
    eligibilityText,
    seniorityText,
    companyText,
    applyMethods,
    applyEmails,
    emailSubjectHint,
    links,
    isMultiPart,
    englishFriendlyRemote,
    coreSkills: [],
    secondarySkills: [],
    gapSkills: [],
  };
}

export function extractFields(
  post: RawThreadPost,
  profile: ProfileConfig,
  scoring: ScoringConfig
): ExtractedFields {
  const combinedText = [post.text, ...post.threadParts].join('\n').normalize('NFKC').trim();
  const links = Array.from(new Set([...post.links, ...extractUrlsFromText(combinedText)]));

  const matchedRoles = scoring.roles.filter((role) =>
    role.patterns.some((p) => compileRegex(p).test(combinedText))
  );
  const dictRoles = Array.from(new Set(matchedRoles.map((r) => r.label)));
  const roles = dictRoles.length > 0 ? dictRoles : extractFallbackRoles(combinedText);
  const roleCategories = Array.from(new Set(matchedRoles.map((r) => r.category)));
  const familySet = new Set<RoleFamily>();
  for (const r of matchedRoles) {
    const fam = r.roleFamily ?? mapRoleCategoryToFamily(r.label, r.category);
    if (fam) familySet.add(fam);
  }
  for (const fam of detectRoleFamilies(combinedText)) {
    familySet.add(fam);
  }
  const hasBoostedRole = matchedRoles.some((r) => r.priority === 'boost');

  const workMode = detectWorkMode(combinedText);
  const { location, locationTier } = detectLocation(combinedText, profile, workMode);
  const salaryText = extractSalary(combinedText);
  const exp = extractExperience(combinedText, profile.experience.yearsApproximate);
  const edu = extractEducationAndGpa(combinedText, profile.education.gpa);
  const eligibilityText = extractEligibility(combinedText);
  const seniorityText = extractSeniority(combinedText);
  const companyText = extractCompany(combinedText);
  const applyMethods = detectApplyMethods(combinedText, links, scoring.applyChannelPatterns);
  const applyEmails = extractEmailsFromText(combinedText);
  const emailSubjectHint = applyEmails.length > 0 ? extractEmailSubjectHint(combinedText) : null;
  if (applyEmails.length > 0 && !applyMethods.includes('Email')) {
    applyMethods.push('Email');
  }
  const isMultiPart =
    Boolean(post.hasThreadFraction) ||
    post.threadParts.length > 0 ||
    /\b1\s*\/\s*[2-9]\b/.test(combinedText);

  const isIndoSpecific = /\b(?:wni|indonesia(?:n)?\s+citizen|juta|jt|loker|dibutuhkan|lowongan|kirim\s+cv|dm\s+aku)\b/i.test(
    combinedText
  );
  const englishFriendlyRemote = workMode === 'Remote' && !isIndoSpecific;

  const coreSkills = detectSkills(combinedText, profile.skills.core);
  const secondarySkills = detectSkills(combinedText, profile.skills.secondary);
  const gapSkills = detectSkills(combinedText, profile.skills.watchlistGaps);

  return {
    roles,
    roleCategories,
    roleFamilies: Array.from(familySet),
    hasBoostedRole,
    location,
    locationTier,
    workMode,
    salaryText,
    experienceText: exp.text,
    experienceMinYears: exp.minYears,
    experienceGap: exp.gap,
    educationText: edu.educationText,
    gpaMin: edu.gpaMin,
    gpaStatus: edu.gpaStatus,
    eligibilityText,
    seniorityText,
    companyText,
    applyMethods,
    applyEmails,
    emailSubjectHint,
    links,
    isMultiPart,
    englishFriendlyRemote,
    coreSkills,
    secondarySkills,
    gapSkills,
  };
}
