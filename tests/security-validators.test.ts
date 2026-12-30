import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canonicalizeThreadUrl,
  matchesCvMagicBytes,
  toSafeHttpUrl,
  validateByokConfig,
  validatePublicHttpsEndpoint,
  validateRemoteHttpsUrl,
} from '@doomscroll/shared';
import { decryptSecret, encryptSecret } from '../apps/worker/src/crypto.js';

describe('Security URL, SSRF, CV signature, and crypto helpers', () => {
  it('allows only http/https schemes in toSafeHttpUrl and canonicalizeThreadUrl', () => {
    assert.equal(toSafeHttpUrl('https://www.threads.com/@a/post/1'), 'https://www.threads.com/@a/post/1');
    assert.equal(toSafeHttpUrl('http://example.com/job'), 'http://example.com/job');
    assert.equal(toSafeHttpUrl('javascript:alert(1)'), null);
    assert.equal(toSafeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(toSafeHttpUrl('vbscript:msgbox(1)'), null);
    assert.equal(toSafeHttpUrl(''), null);

    assert.equal(canonicalizeThreadUrl('javascript:alert(1)'), '');
    assert.equal(canonicalizeThreadUrl('https://threads.net/@a/post/1?x=2'), 'https://www.threads.com/@a/post/1');
  });

  it('blocks SSRF targets in validatePublicHttpsEndpoint and validateByokConfig', () => {
    const valid = [
      'https://api.openai.com/v1/chat/completions',
      'https://openrouter.ai/api/v1/chat/completions',
      'https://api.groq.com/openai/v1/chat/completions',
    ];
    for (const u of valid) {
      assert.equal(validatePublicHttpsEndpoint(u).ok, true, `Expected valid: ${u}`);
    }

    const blocked = [
      'http://api.openai.com/v1/chat/completions',
      'https://user:pass@api.openai.com/v1/chat/completions',
      'https://localhost/v1/chat/completions',
      'https://127.0.0.1/v1/chat/completions',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.1/internal',
      'https://192.168.1.1/api',
      'https://[::1]/api',
      'https://2130706433/api',
      'https://0177.0.0.1/api',
      'https://0x7f.0.0.1/api',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://service.internal/api',
      'https://printer.local/api',
      'https://other-worker.workers.dev/api',
      'https://intranet/api',
    ];
    for (const u of blocked) {
      assert.equal(validatePublicHttpsEndpoint(u).ok, false, `Expected blocked: ${u}`);
      const byok = validateByokConfig({
        byokEnabled: true,
        byokApiUrl: u,
        byokModel: 'gpt-4o-mini',
      });
      assert.equal(byok.ok, false, `Expected BYOK blocked: ${u}`);
    }
  });

  it('enforces https on remote CLI endpoints while allowing localhost http for dev', () => {
    assert.equal(validateRemoteHttpsUrl('https://example.workers.dev/api/ingest', { allowLocalhost: true }).ok, true);
    assert.equal(validateRemoteHttpsUrl('http://127.0.0.1:8787/api/ingest', { allowLocalhost: true }).ok, true);
    assert.equal(validateRemoteHttpsUrl('http://localhost:8787/api/ingest', { allowLocalhost: true }).ok, true);
    assert.equal(validateRemoteHttpsUrl('http://example.workers.dev/api/ingest', { allowLocalhost: true }).ok, false);
    assert.equal(validateRemoteHttpsUrl('http://127.0.0.1:8787/api/ingest', { allowLocalhost: false }).ok, false);
  });

  it('verifies PDF and DOCX magic bytes accurately', () => {
    assert.equal(matchesCvMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]), 'pdf'), true);
    assert.equal(matchesCvMagicBytes(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c]), 'pdf'), false);
    assert.equal(matchesCvMagicBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]), 'docx'), true);
    assert.equal(matchesCvMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), 'docx'), false);
  });

  it('encrypts secrets with v1 prefix and enforces AAD binding on decrypt', async () => {
    const enc = await encryptSecret('sk-test-secret-1234', 'dedicated-enc-key', 'user-a');
    assert.ok(enc.startsWith('v1.'));
    assert.equal(await decryptSecret(enc, 'dedicated-enc-key', 'user-a'), 'sk-test-secret-1234');
    await assert.rejects(() => decryptSecret(enc, 'dedicated-enc-key', 'user-b'));
    await assert.rejects(() => decryptSecret(enc, 'wrong-key', 'user-a'));
  });
});
