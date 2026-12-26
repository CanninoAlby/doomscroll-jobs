import fs from 'node:fs';
import path from 'node:path';
import type { LeadRecord } from './types.js';

function csvEscape(value: string | number | boolean | null | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface DigestPaths {
  markdown: string;
  json: string;
  csv: string;
}

export function writeDigests(leads: LeadRecord[], digestsDir: string, label = 'latest'): DigestPaths {
  fs.mkdirSync(digestsDir, { recursive: true });
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_');

  const mdLines: string[] = [
    `# Threads Job Digest (${safeLabel})`,
    '',
    `Generated: ${new Date().toISOString()}`,
    `Total passed leads: ${leads.length}`,
    '',
    '| Pin | CV | Roles | Location | Mode | Exp | Salary | Apply | Author |',
    '|---:|---:|---|---|---|---|---|---|---|',
  ];

  for (const lead of leads) {
    const roles = lead.roles.join(', ') || 'Unclassified';
    const apply = lead.applyMethods.join('/') || '-';
    const salary = lead.salaryText ?? '-';
    const exp = lead.experienceText ? `${lead.experienceText} (${lead.experienceGap})` : '-';
    mdLines.push(
      `| ${lead.pinScore} | ${lead.cvScore} | ${roles} | ${lead.location} | ${lead.workMode} | ${exp} | ${salary} | ${apply} | [@${lead.author}](${lead.url}) |`
    );
  }

  mdLines.push('', '## Lead Details', '');
  for (const lead of leads) {
    mdLines.push(`### [${lead.roles.join(', ') || 'Role TBD'}] @${lead.author} (Pin ${lead.pinScore} / CV ${lead.cvScore})`);
    mdLines.push(`- **URL**: ${lead.url}`);
    mdLines.push(`- **Location / Mode**: ${lead.location} (${lead.workMode})`);
    if (lead.companyText) mdLines.push(`- **Company**: ${lead.companyText}`);
    if (lead.salaryText) mdLines.push(`- **Salary**: ${lead.salaryText}`);
    if (lead.experienceText) mdLines.push(`- **Experience**: ${lead.experienceText} (${lead.experienceGap})`);
    if (lead.gpaMin !== null) mdLines.push(`- **GPA**: min ${lead.gpaMin} (${lead.gpaStatus})`);
    if (lead.coreSkills.length > 0) mdLines.push(`- **Core CV Matches**: ${lead.coreSkills.join(', ')}`);
    if (lead.gapSkills.length > 0) mdLines.push(`- **Stack Gaps**: ${lead.gapSkills.join(', ')}`);
    if (lead.links.length > 0) mdLines.push(`- **Links**: ${lead.links.join(', ')}`);
    mdLines.push(`- **Excerpt**: ${lead.rawText.replace(/\s+/g, ' ').slice(0, 320)}`);
    mdLines.push('');
  }

  const mdPath = path.join(digestsDir, `digest-${safeLabel}.md`);
  const jsonPath = path.join(digestsDir, `digest-${safeLabel}.json`);
  const csvPath = path.join(digestsDir, `digest-${safeLabel}.csv`);

  fs.writeFileSync(mdPath, mdLines.join('\n'), 'utf8');
  fs.writeFileSync(jsonPath, JSON.stringify(leads, null, 2), 'utf8');

  const csvHeader = [
    'id',
    'status',
    'pinScore',
    'cvScore',
    'author',
    'roles',
    'location',
    'locationTier',
    'workMode',
    'salary',
    'experience',
    'experienceGap',
    'gpaMin',
    'gpaStatus',
    'coreSkills',
    'gapSkills',
    'applyMethods',
    'url',
    'postedAt',
  ].join(',');

  const csvRows = leads.map((l) =>
    [
      l.id,
      l.status,
      l.pinScore,
      l.cvScore,
      l.author,
      l.roles.join('; '),
      l.location,
      l.locationTier,
      l.workMode,
      l.salaryText ?? '',
      l.experienceText ?? '',
      l.experienceGap,
      l.gpaMin ?? '',
      l.gpaStatus,
      l.coreSkills.join('; '),
      l.gapSkills.join('; '),
      l.applyMethods.join('; '),
      l.url,
      l.postedAt ?? '',
    ]
      .map(csvEscape)
      .join(',')
  );

  fs.writeFileSync(csvPath, [csvHeader, ...csvRows].join('\n'), 'utf8');

  return { markdown: mdPath, json: jsonPath, csv: csvPath };
}
