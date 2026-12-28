import fs from 'node:fs';
import path from 'node:path';
import type { AccountsFileConfig, ProfileConfig, ScoringConfig, SourcesFileConfig } from './types.js';

export const PROJECT_ROOT = path.resolve(process.cwd());

export interface AppPaths {
  root: string;
  dataDir: string;
  dbPath: string;
  profileDir: string;
  logsDir: string;
  digestsDir: string;
  configDir: string;
}

export function getAppPaths(root = PROJECT_ROOT): AppPaths {
  const dataDir = path.join(root, 'data');
  const envProfileDir = process.env.THREADS_PROFILE_DIR?.trim();
  return {
    root,
    dataDir,
    dbPath: path.join(dataDir, 'leads.sqlite'),
    profileDir: envProfileDir ? path.resolve(root, envProfileDir) : path.join(dataDir, 'browser-profile'),
    logsDir: path.join(root, 'logs'),
    digestsDir: path.join(root, 'digests'),
    configDir: path.join(root, 'config'),
  };
}

export function ensureDirs(paths: AppPaths): void {
  for (const dir of [paths.dataDir, paths.logsDir, paths.digestsDir, paths.profileDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function readJsonFile<T>(filePath: string): T {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw) as T;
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
  return readJsonFile<T>(target);
}

export interface LoadedConfigs {
  sources: SourcesFileConfig;
  accounts: AccountsFileConfig;
  profile: ProfileConfig;
  scoring: ScoringConfig;
}

export function loadConfigs(root = PROJECT_ROOT): LoadedConfigs {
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
    profile: readJsonWithFallback<ProfileConfig>(
      path.join(configDir, 'profile.json'),
      path.join(configDir, 'profile.example.json')
    ),
    scoring: readJsonWithFallback<ScoringConfig>(
      path.join(configDir, 'scoring.json'),
      path.join(configDir, 'scoring.example.json')
    ),
  };
}

export function saveJsonConfig(filename: string, data: unknown, root = PROJECT_ROOT): void {
  const configDir = path.join(root, 'config');
  fs.mkdirSync(configDir, { recursive: true });
  const filePath = path.join(configDir, filename);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function saveAccountsConfig(accounts: AccountsFileConfig, root = PROJECT_ROOT): void {
  saveJsonConfig('accounts.json', accounts, root);
}
