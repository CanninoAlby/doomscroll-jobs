import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AccountsFileConfig, SourcesFileConfig } from '@doomscroll/shared';

function hasWorkspacesRoot(dir: string): boolean {
  const pkgPath = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { workspaces?: unknown };
    return Array.isArray(raw.workspaces);
  } catch {
    return false;
  }
}

export function resolveWorkspaceRoot(startDir = process.cwd()): string {
  const envRoot = process.env.DOOMSCROLL_ROOT?.trim();
  if (envRoot) return path.resolve(envRoot);

  // Check cwd upwards first
  let cur = path.resolve(startDir);
  while (true) {
    if (hasWorkspacesRoot(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }

  // Fallback relative to this file (apps/scraper/dist/config.js -> repo root)
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  cur = path.resolve(moduleDir);
  while (true) {
    if (hasWorkspacesRoot(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }

  return path.resolve(startDir);
}

export const PROJECT_ROOT = resolveWorkspaceRoot();

export interface AppPaths {
  root: string;
  dataDir: string;
  bufferDbPath: string;
  legacyLeadsDbPath: string;
  profileDir: string;
  logsDir: string;
  configDir: string;
}

export function getAppPaths(root = PROJECT_ROOT): AppPaths {
  const resolvedRoot = path.resolve(root);
  const dataDir = path.join(resolvedRoot, 'data');
  const envProfileDir = process.env.THREADS_PROFILE_DIR?.trim();
  return {
    root: resolvedRoot,
    dataDir,
    bufferDbPath: path.join(dataDir, 'scraper.sqlite'),
    legacyLeadsDbPath: path.join(dataDir, 'leads.sqlite'),
    profileDir: envProfileDir
      ? path.resolve(resolvedRoot, envProfileDir)
      : path.join(dataDir, 'browser-profile'),
    logsDir: path.join(resolvedRoot, 'logs'),
    configDir: path.join(resolvedRoot, 'config'),
  };
}

export function ensureDirs(paths: AppPaths): void {
  for (const dir of [paths.dataDir, paths.logsDir, paths.profileDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function loadEnvFile(root = PROJECT_ROOT): void {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function readJsonWithFallback<T>(filePath: string, fallbackPath?: string): T {
  const target = fs.existsSync(filePath)
    ? filePath
    : fallbackPath && fs.existsSync(fallbackPath)
      ? fallbackPath
      : filePath;
  return JSON.parse(fs.readFileSync(target, 'utf8')) as T;
}

export interface CollectorConfigs {
  sources: SourcesFileConfig;
  accounts: AccountsFileConfig;
}

export function loadConfigs(root = PROJECT_ROOT): CollectorConfigs {
  const configDir = path.join(root, 'config');
  return {
    sources: readJsonWithFallback<SourcesFileConfig>(
      path.join(configDir, 'sources.json'),
      path.join(configDir, 'sources.example.json')
    ),
    accounts: readJsonWithFallback<AccountsFileConfig>(
      path.join(configDir, 'accounts.json'),
      path.join(configDir, 'accounts.example.json')
    ),
  };
}
