import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.', testMatch: 'share.spec.ts',
  use: { baseURL: 'http://127.0.0.1:43119', viewport: { width: 960, height: 850 } },
  webServer: {
    command: 'node scripts/preview-auth.mjs --share', cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    url: 'http://127.0.0.1:43119', reuseExistingServer: true,
  },
});
