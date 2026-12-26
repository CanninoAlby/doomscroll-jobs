import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadConfigs } from '../src/config.js';
import { isDuplicateJobPost } from '../src/dedupe.js';
import { extractFields } from '../src/extractor.js';

const configs = loadConfigs(path.resolve(process.cwd()));

describe('Cross-author deduplication & email sanitization', () => {
  it('strips zero-width spaces from extracted email addresses', () => {
    const extracted = extractFields(
      {
        url: 'https://www.threads.com/@_aimansyafiiq/post/test',
        author: '_aimansyafiiq',
        text: 'Send your CV to aim\u200ban.talib@aemenersol.com',
        threadParts: [],
        links: [],
        tag: null,
        postedAt: '2026-12-15',
        sourceId: 'test',
      },
      configs.profile,
      configs.scoring
    );
    assert.deepEqual(extracted.applyEmails, ['aiman.talib@aemenersol.com']);
  });

  it('dedupes AEM ENERSOL reposts from two different accounts and emails', () => {
    const a = {
      author: '_aimansyafiiq',
      text: `Anyone currently exploring new career opportunities? My company, AEM Energy Solutions, is hiring for several positions!
      • Project Manager • Technical Lead • Solutions Architect • Software Tester (Automation)
      • Senior OutSystems Engineer (with .NET experience) • Senior .NET Developer • Data Engineer
      • UI/UX Designer • AI/ML Data Engineer • DevOps Lead
      Send your CV to aim\u200ban.talib@aemenersol.com`,
      applyEmails: ['aiman.talib@aemenersol.com'],
    };
    const b = {
      author: 'rabiah.aishah',
      text: `Salam and Hi Everyone! We are currently hiring for the following positions:
      • Project Manager • Technical Lead • Solutions Architect • Software Tester (Automation)
      • Senior OutSystems Engineer (with .NET experience) • Senior .NET Developer • Data Engineer
      • UI/UX Designer • AI/ML Data Engineer • DevOps Lead
      Interested candidates are welcome to send their updated CV to: aishah.ahmad@aemenersol.com`,
      applyEmails: ['aishah.ahmad@aemenersol.com'],
    };
    assert.equal(isDuplicateJobPost(a, b), true);
  });

  it('does NOT merge distinct roles posted by the same agency account', () => {
    const fullStack = {
      author: 'kiranvision786',
      text: 'We are hiring Full Stack Developer (Remote). Required: Node.js, TypeScript, React, PostgreSQL. Email CV to support@readyforrole.com Subject: Full Stack Developer (Remote)',
      applyEmails: ['support@readyforrole.com'],
    };
    const frontend = {
      author: 'kiranvision786',
      text: 'We are hiring Frontend Engineer (Remote). Required: CSS Animations, Design Systems, Accessibility, Figma, Storybook. Email CV to support@readyforrole.com Subject: Frontend Engineer (Remote)',
      applyEmails: ['support@readyforrole.com'],
    };
    assert.equal(isDuplicateJobPost(fullStack, frontend), false);
  });
});
