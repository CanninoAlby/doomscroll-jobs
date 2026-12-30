/**
 * Timing-safe secret comparison using SHA-256 digests so lengths never leak via early exit.
 */
export async function constantTimeEquals(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  if (bytesA.length !== bytesB.length) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function importAesKey(secretSeed: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secretSeed));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function encodeAad(aad?: string): Uint8Array<ArrayBuffer> | undefined {
  if (!aad) return undefined;
  const encoded = new TextEncoder().encode(aad);
  const buffer = new ArrayBuffer(encoded.byteLength);
  const out = new Uint8Array(buffer);
  out.set(encoded);
  return out;
}

/**
 * Encrypts plaintext using AES-256-GCM and emits versioned `v1.<iv>.<ciphertext>`.
 * When `aad` is provided (e.g. owning user_id), decryption must supply the exact same `aad`.
 */
export async function encryptSecret(
  plaintext: string,
  secretSeed: string,
  aad?: string
): Promise<string> {
  if (!secretSeed) {
    throw new Error('Encryption secret is required.');
  }
  const key = await importAesKey(secretSeed);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const additionalData = encodeAad(aad);
  const ciphertext = await crypto.subtle.encrypt(
    additionalData ? { name: 'AES-GCM', iv, additionalData } : { name: 'AES-GCM', iv },
    key,
    encoded
  );
  return `v1.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ciphertext))}`;
}

/**
 * Decrypts `v1.<iv>.<ciphertext>` payloads with AAD binding.
 * Retains read-only compatibility for legacy unversioned `<iv>.<ciphertext>` payloads.
 */
export async function decryptSecret(
  payload: string,
  secretSeed: string,
  aad?: string
): Promise<string> {
  if (!secretSeed) {
    throw new Error('Encryption secret is required.');
  }
  const parts = payload.split('.');
  const key = await importAesKey(secretSeed);

  if (parts.length === 3 && parts[0] === 'v1' && parts[1] && parts[2]) {
    const iv = base64ToBytes(parts[1]);
    const data = base64ToBytes(parts[2]);
    const additionalData = encodeAad(aad);
    const plain = await crypto.subtle.decrypt(
      additionalData ? { name: 'AES-GCM', iv, additionalData } : { name: 'AES-GCM', iv },
      key,
      data
    );
    return new TextDecoder().decode(plain);
  }

  // Legacy 2-part fallback (read-only) for any pre-v1 encrypted value
  if (parts.length === 2 && parts[0] && parts[1]) {
    const iv = base64ToBytes(parts[0]);
    const data = base64ToBytes(parts[1]);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new TextDecoder().decode(plain);
  }

  throw new Error('Invalid encrypted secret format.');
}
