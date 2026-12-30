import type { RoleFamily } from './types.js';

export interface RoleFamilyDefinition {
  id: RoleFamily;
  label: string;
  description: string;
  isTech: boolean;
  patterns: string[];
}

export const ROLE_FAMILY_DEFINITIONS: readonly RoleFamilyDefinition[] = [
  {
    id: 'engineering',
    label: 'Software Engineering',
    description: 'Full-stack, backend, frontend, mobile, DevOps, cloud, security, IT infra',
    isTech: true,
    patterns: [
      '\\bfull[\\s-]?stack\\b',
      '\\bback[\\s-]?end\\b',
      '\\bfront[\\s-]?end\\b',
      '\\bsoftware\\s+(?:developer|engineer)\\b',
      '\\bweb\\s+developer\\b',
      '\\bprogrammer\\b',
      '\\b(?:android|ios|mobile|flutter|react|vue|angular|node\\.?js|laravel|php|golang|python|java|\\.net|dotnet|c#)\\s*(?:developer|dev|engineer)\\b',
      '\\bdevops\\b',
      '\\bsre\\b',
      '\\bcloud\\s+engineer\\b',
      '\\bplatform\\s+engineer\\b',
      '\\b(?:it|cyber)?\\s*security\\s*(?:engineer|analyst)?\\b',
      '\\bpentest(?:er)?\\b',
      '\\bsysadmin\\b',
      '\\bsystem\\s+admin(?:istrator)?\\b',
      '\\bnetwork\\s+(?:security\\s+)?engineer\\b',
      '\\bit\\s+(?:helpdesk|support|infra(?:structure)?)\\b',
      '\\berp\\s+(?:consultant|developer)\\b',
      '\\bwordpress\\s+developer\\b',
      '\\bshopify\\s+developer\\b',
      '\\bgame\\s+dev(?:eloper)?\\b',
      '\\bblockchain\\s+developer\\b',
    ],
  },
  {
    id: 'data',
    label: 'Data & AI',
    description: 'Data analyst, data engineer, BI, data scientist, ML/AI engineer',
    isTech: true,
    patterns: [
      '\\bdata\\s+(?:analyst|engineer|scientist|architect|governance)\\b',
      '\\bbi\\s+(?:analyst|developer|engineer)\\b',
      '\\bbusiness\\s+intelligence\\b',
      '\\b(?:ai|ml|llm|gen(?:erative)?\\s*ai|machine\\s+learning)\\s+engineer\\b',
      '\\banalytics\\s+engineer\\b',
      '\\bdba\\b',
      '\\bdatabase\\s+admin(?:istrator)?\\b',
      '\\b(?:it|technical)\\s+business\\s+analyst\\b',
    ],
  },
  {
    id: 'qa',
    label: 'QA & Testing',
    description: 'QA engineer, automation tester, SDET, software QC',
    isTech: true,
    patterns: [
      '\\bqa\\s*(?:automation\\s*)?(?:engineer|analyst|tester|specialist|lead)?\\b',
      '\\bquality\\s+assurance\\b',
      '\\bqc\\s+(?:software|automation|it)\\b',
      '\\bsdet\\b',
      '\\bsoftware\\s+tester\\b',
      '\\bautomation\\s+engineer\\b',
    ],
  },
  {
    id: 'design',
    label: 'Design & Creative',
    description: 'UI/UX designer, product designer, graphic designer, motion/video editor',
    isTech: false,
    patterns: [
      '\\bui\\s*\\/?\\s*ux\\s*(?:designer|researcher|specialist)?\\b',
      '\\bux\\s*(?:designer|researcher|writer)\\b',
      '\\bproduct\\s+designer\\b',
      '\\bgraphic\\s+design(?:er)?\\b',
      '\\bvisual\\s+design(?:er)?\\b',
      '\\bbrand\\s+design(?:er)?\\b',
      '\\bdesain\\s+grafis\\b',
      '\\bmotion\\s+design(?:er)?\\b',
      '\\bvideo\\s+editor\\b',
      '\\b3d\\s+(?:artist|designer)\\b',
      '\\billustrator\\b',
      '\\bcreative\\s+director\\b',
    ],
  },
  {
    id: 'product',
    label: 'Product & Project Mgmt',
    description: 'Product manager, product owner, project manager, scrum master',
    isTech: false,
    patterns: [
      '\\bproduct\\s+manager\\b',
      '\\bproduct\\s+owner\\b',
      '\\bproject\\s+manager\\b',
      '\\bprogram\\s+manager\\b',
      '\\bscrum\\s+master\\b',
      '\\bapm\\b',
      '\\bassociate\\s+product\\s+manager\\b',
      '\\bproject\\s+coordinator\\b',
    ],
  },
  {
    id: 'marketing',
    label: 'Digital Marketing & Growth',
    description: 'Performance ads, SEO, CRM, growth, social media, marketplace specialist',
    isTech: false,
    patterns: [
      '\\bdigital\\s+marketing\\b',
      '\\bperformance\\s+marketing\\b',
      '\\bmarketing\\s+(?:specialist|manager|executive|associate|analyst|lead|staff|officer)\\b',
      '\\bgrowth\\s+(?:marketing|hacker|manager|specialist)\\b',
      '\\bseo\\s+(?:specialist|analyst|manager|executive)\\b',
      '\\bsem\\s+specialist\\b',
      '\\bsocial\\s+media\\s+(?:specialist|manager|officer|admin|strategist|executive)?\\b',
      '\\bmarketplace\\s+(?:specialist|admin|manager|executive)\\b',
      '\\be-?commerce\\s+(?:specialist|manager|executive|admin)\\b',
      '\\bcrm\\s+(?:specialist|manager|analyst)\\b',
      '\\bkol\\s+specialist\\b',
      '\\baffiliate\\s+(?:specialist|manager)\\b',
      '\\bpaid\\s+ads\\b',
      '\\bmedia\\s+buyer\\b',
    ],
  },
  {
    id: 'content',
    label: 'Content & Copywriting',
    description: 'Copywriter, content writer, content strategist, technical writer, editor',
    isTech: false,
    patterns: [
      '\\bcopywriter\\b',
      '\\bcontent\\s+(?:writer|creator|strategist|specialist|editor|manager|producer)\\b',
      '\\btechnical\\s+writer\\b',
      '\\bscript\\s*writer\\b',
      '\\bjournalist\\b',
      '\\beditor\\b',
      '\\btranslator\\b',
      '\\bkomunikasi\\b',
      '\\bpublic\\s+relations\\b',
      '\\bpr\\s+(?:specialist|officer|manager)\\b',
    ],
  },
  {
    id: 'finance',
    label: 'Finance & Accounting',
    description: 'Accountant, finance staff, tax specialist, auditor, FP&A, billing',
    isTech: false,
    patterns: [
      '\\bfinance\\s*(?:staff|officer|analyst|manager|associate|executive|specialist|admin|lead|supervisor)?\\b',
      '\\baccounting\\s*(?:staff|officer|manager|associate|specialist|admin|supervisor)?\\b',
      '\\baccountant\\b',
      '\\bakuntansi\\b',
      '\\btax\\s+(?:specialist|staff|officer|consultant|manager|analyst)\\b',
      '\\bpajak\\b',
      '\\bauditor?\\b',
      '\\bbookkeep(?:er|ing)\\b',
      '\\bpayroll\\s*(?:specialist|staff|officer)?\\b',
      '\\bfp\\s*&\\s*a\\b',
      '\\baccounts?\\s+(?:payable|receivable)\\b',
      '\\bbilling\\s+(?:staff|specialist|admin)\\b',
      '\\btreasury\\b',
      '\\bkeuangan\\b',
    ],
  },
  {
    id: 'admin_ops',
    label: 'Admin, Ops & Back-Office',
    description: 'Virtual assistant, admin staff, operations, data entry, procurement, legal admin',
    isTech: false,
    patterns: [
      '\\bvirtual\\s+assistant\\b',
      '\\bexecutive\\s+assistant\\b',
      '\\bpersonal\\s+assistant\\b',
      '\\badmin(?:istrasi|istration|istrative)?\\s*(?:staff|officer|assistant|support|online|marketplace|sales|hr|finance|pmo|project|operasional)?\\b',
      '\\bback[\\s-]?office\\b',
      '\\bdata\\s+entry\\b',
      '\\boperations?\\s*(?:specialist|manager|analyst|associate|coordinator|staff|officer|admin|support)\\b',
      '\\bprocurement\\b',
      '\\bpurchasing\\b',
      '\\bsupply\\s+chain\\s+(?:analyst|planner|specialist|coordinator)\\b',
      '\\bdocument\\s+control\\b',
      '\\blegal\\s+(?:staff|officer|associate|counsel|manager|admin)\\b',
      '\\bcompliance\\s+(?:officer|analyst|specialist|manager)\\b',
    ],
  },
  {
    id: 'hr',
    label: 'HR & People',
    description: 'Recruiter, talent acquisition, HRBP, HR generalist, people ops',
    isTech: false,
    patterns: [
      '\\bhr\\s*(?:staff|officer|generalist|specialist|manager|admin|bp|business\\s+partner|intern|executive)?\\b',
      '\\bhuman\\s+resources?\\b',
      '\\bpeople\\s+(?:ops|operations|partner|manager|specialist)\\b',
      '\\btalent\\s+acquisition\\b',
      '\\brecruiter\\b',
      '\\brecruitment\\s+(?:specialist|officer|staff|manager)\\b',
      '\\bemployer\\s+branding\\b',
      '\\blearning\\s+(?:&|and)\\s+development\\b',
    ],
  },
  {
    id: 'sales_bd',
    label: 'Sales & Business Dev',
    description: 'Account executive, SDR/BDR, business development, inside sales, partnerships',
    isTech: false,
    patterns: [
      '\\baccount\\s+executive\\b',
      '\\baccount\\s+manager\\b',
      '\\bbusiness\\s+dev(?:elopment)?\\b',
      '\\b(?:sdr|bdr)\\b',
      '\\bsales\\s+(?:development|executive|manager|specialist|b2b|admin|representative|inside|online)\\b',
      '\\bpartnership(?:s)?\\s+(?:manager|specialist|executive|lead)\\b',
      '\\bkey\\s+account\\b',
    ],
  },
  {
    id: 'support',
    label: 'Customer Support & Success',
    description: 'Customer success, customer support, chat/email support, community manager',
    isTech: false,
    patterns: [
      '\\bcustomer\\s+(?:support|service|success|care|experience|relations)\\b',
      '\\bclient\\s+(?:success|support|relations)\\b',
      '\\bhelpdesk\\b',
      '\\btechnical\\s+support\\b',
      '\\bchat\\s+support\\b',
      '\\bcommunity\\s+(?:manager|specialist|moderator)\\b',
      '\\bcs\\s+(?:online|remote|chat)\\b',
    ],
  },
] as const;

export const ROLE_FAMILY_BY_ID: ReadonlyMap<RoleFamily, RoleFamilyDefinition> = new Map(
  ROLE_FAMILY_DEFINITIONS.map((d) => [d.id, d])
);

const NON_COMPUTER_ONLY_RE =
  /\b(?:kitchen\s+staff|staff\s+kitchen|helper\s+kitchen|barista|cook|chef|waiter|waitress|pramusaji|dishwasher|cleaning\s+service|housekeeping|office\s+boy|office\s+girl|tukang\s+(?:payet|pola|jahit|bangunan|las|listrik|serabutan)|driver|sopir|supir|kurir|courier|rider|ojol|security\s+guard|satpam|nail\s+therapist|terapis|babysitter|art\s+prt|mekanik|montir|welder|operator\s+produksi|operator\s+forklift|packer|helper\s+gudang|crew\s+outlet|crew\s+store|spg|spb|kasir|cashier)\b/i;

export function detectRoleFamilies(text: string): RoleFamily[] {
  const normalized = text.normalize('NFKC');
  const hits: RoleFamily[] = [];
  for (const def of ROLE_FAMILY_DEFINITIONS) {
    if (def.patterns.some((p) => new RegExp(p, 'i').test(normalized))) {
      hits.push(def.id);
    }
  }
  return hits;
}

export function isNonComputerOnlyPost(text: string, matchedFamilies?: RoleFamily[]): boolean {
  const families = matchedFamilies ?? detectRoleFamilies(text);
  if (families.length > 0) return false;
  return NON_COMPUTER_ONLY_RE.test(text.normalize('NFKC'));
}

export function isTechRoleFamily(family: RoleFamily): boolean {
  return ROLE_FAMILY_BY_ID.get(family)?.isTech ?? false;
}

export function mapRoleCategoryToFamily(
  label: string,
  category: 'dev' | 'eng' | 'non-dev'
): RoleFamily | null {
  const detected = detectRoleFamilies(label);
  if (detected.length > 0) return detected[0]!;
  if (category === 'dev') return 'engineering';
  if (category === 'eng') return 'engineering';
  return null;
}

export function getRoleFamilyLabel(family: RoleFamily): string {
  return ROLE_FAMILY_BY_ID.get(family)?.label ?? family;
}
