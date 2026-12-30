import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'doomscroll-jobs',
    entrypoint,
    compatibilityDate: '2026-12-30',
    compatibilityFlags: ['nodejs_compat'],
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    env: {
      ASSETS: bindings.assets(),
      AI: bindings.ai({ dev: { remote: true } }),
      DB: bindings.d1({
        name: mode === 'production' ? 'doomscroll-jobs-db' : 'doomscroll-jobs-db-dev',
      }),
      CVS: bindings.r2({
        name: mode === 'production' ? 'doomscroll-jobs-cvs' : 'doomscroll-jobs-cvs-dev',
      }),
    },
  },
}));
