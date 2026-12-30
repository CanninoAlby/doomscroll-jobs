const RESERVED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.arpa',
  '.workers.dev',
] as const;

const RESERVED_EXACT_HOSTS = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

function normalizeHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.+$/, '');
}

function isLocalhostHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/**
 * Returns true if hostname is an IP literal (IPv4, IPv6, decimal, hex, or shorthand numeric form).
 */
export function isIpLiteralHost(hostname: string): boolean {
  const host = normalizeHost(hostname);
  if (!host) return true;
  if (host.startsWith('[') || host.includes(':')) return true;
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;
  const parts = host.split('.');
  if (parts.length > 0 && parts.every((p) => /^(?:0x[0-9a-f]+|0[0-7]*|\d+)$/i.test(p))) {
    return true;
  }
  return false;
}

/**
 * Returns normalized URL string only if scheme is strictly http: or https:; otherwise null.
 */
export function toSafeHttpUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export type UrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

/**
 * Validates a user-supplied outbound HTTPS endpoint (e.g. BYOK LLM API URL).
 * Blocks plaintext HTTP, embedded credentials, IP literals, loopback, local/internal,
 * workers.dev, and cloud metadata hostnames.
 */
export function validatePublicHttpsEndpoint(raw: string | null | undefined): UrlValidationResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'URL must be a non-empty https:// address.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'URL is not valid.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'URL must use https://.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL must not contain embedded credentials.' };
  }
  const host = normalizeHost(parsed.hostname);
  if (!host || !host.includes('.')) {
    return { ok: false, error: 'URL must specify a valid public domain name.' };
  }
  if (isIpLiteralHost(host)) {
    return { ok: false, error: 'URL must use a public hostname, not an IP address.' };
  }
  if (RESERVED_EXACT_HOSTS.has(host) || RESERVED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    return { ok: false, error: 'URL target host is not allowed.' };
  }
  return { ok: true, url: parsed.toString() };
}

/**
 * Validates a remote CLI endpoint URL. Requires https:// for remote hosts;
 * optionally permits http:// strictly for localhost/127.0.0.1/[::1] during local dev.
 */
export function validateRemoteHttpsUrl(
  raw: string | null | undefined,
  options: { allowLocalhost?: boolean } = {}
): UrlValidationResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'URL must be a non-empty https:// address.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'URL is not valid.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL must not contain embedded credentials.' };
  }
  const host = normalizeHost(parsed.hostname);
  if (parsed.protocol === 'https:') {
    return { ok: true, url: parsed.toString() };
  }
  if (parsed.protocol === 'http:' && options.allowLocalhost && isLocalhostHost(host)) {
    return { ok: true, url: parsed.toString() };
  }
  return {
    ok: false,
    error: options.allowLocalhost
      ? 'URL must use https:// (http:// is only allowed for localhost).'
      : 'URL must use https://.',
  };
}

/**
 * Extracts http(s) URLs from plain text and strips trailing sentence punctuation.
 */
export function extractRawHttpUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"'\])]+/gi) ?? [];
  return matches
    .map((m) => m.replace(/[.,);:!?'"»”’]+$/, '').trim())
    .filter(Boolean);
}

/**
 * Checks whether raw binary bytes match PDF (%PDF-) or DOCX/ZIP (PK\x03\x04) signatures.
 */
export function matchesCvMagicBytes(bytes: Uint8Array, ext: 'pdf' | 'docx'): boolean {
  if (ext === 'pdf') {
    return (
      bytes.length >= 5 &&
      bytes[0] === 0x25 && // %
      bytes[1] === 0x50 && // P
      bytes[2] === 0x44 && // D
      bytes[3] === 0x46 && // F
      bytes[4] === 0x2d // -
    );
  }
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 && // P
    bytes[1] === 0x4b && // K
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}
