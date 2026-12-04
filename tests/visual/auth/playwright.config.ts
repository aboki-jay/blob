import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'auth.spec.ts',
  use: { baseURL: 'http://127.0.0.1:43118' },
  webServer: {
    command: 'node scripts/preview-auth.mjs',
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    url: 'http://127.0.0.1:43118',
    reuseExistingServer: true,
  },
});
