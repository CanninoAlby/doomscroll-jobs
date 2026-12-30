import fs from 'node:fs';
import path from 'node:path';
import type {
  AccountsFileConfig,
  DmProfileConfig,
  ProfileConfig,
  ScoringConfig,
  SourcesFileConfig,
} from '@doomscroll/shared';

export function loadExampleJson<T>(root: string, filename: string): T {
  const filePath = path.join(root, 'config', filename);
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

export function loadTestConfigs(root = path.resolve(process.cwd())): {
  sources: SourcesFileConfig;
  accounts: AccountsFileConfig;
  profile: ProfileConfig;
  scoring: ScoringConfig;
  dmProfile: DmProfileConfig;
} {
  const read = <T>(local: string, example: string): T => {
    const localPath = path.join(root, 'config', local);
    const target = fs.existsSync(localPath) ? localPath : path.join(root, 'config', example);
    return JSON.parse(fs.readFileSync(target, 'utf8')) as T;
  };
  return {
    sources: read<SourcesFileConfig>('sources.json', 'sources.example.json'),
    accounts: read<AccountsFileConfig>('accounts.json', 'accounts.example.json'),
    profile: read<ProfileConfig>('profile.json', 'profile.example.json'),
    scoring: read<ScoringConfig>('scoring.json', 'scoring.example.json'),
    dmProfile: read<DmProfileConfig>('dm-profile.local.json', 'dm-profile.example.json'),
  };
}
