import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'doomscroll-jobs',
    entrypoint,
    compatibilityDate: '2026-12-30',
    compatibilityFlags: ['nodejs_compat'],
    previewUrls: false,
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    observability: {
      enabled: true,
      headSamplingRate: 0.25,
      traces: {
        enabled: true,
        headSamplingRate: 0.25,
      },
    },
    env: {
      ASSETS: bindings.assets(),
      AI: bindings.ai({ dev: { remote: true } }),
      DB: bindings.d1({
        name: mode === 'development' ? 'doomscroll-jobs-db-dev' : 'doomscroll-jobs-db',
      }),
      // Optional R2 bucket for raw PDF/DOCX binary storage (enable R2 in Cloudflare Dashboard first):
      // CVS: bindings.r2({ name: 'doomscroll-jobs-cvs' }),
    },
  },
}));
