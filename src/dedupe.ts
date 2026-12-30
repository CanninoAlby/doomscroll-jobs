import crypto from 'node:crypto';
import { buildContentHashInput } from './shared/dedupe.js';

export * from './shared/dedupe.js';

export function computeContentHash(author: string, text: string): string {
  const normalized = buildContentHashInput(author, text);
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}
