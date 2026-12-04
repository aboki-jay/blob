import { defineConfig } from '@playwright/test';

// Browser tests of the recipients' web page: the built page (.output/recipient)
// in Chromium, served by the sharing server's real request handler on this
// machine, with stand-ins for the database, the mail service and Google.
// Run with: npm run test:recipient
export default defineConfig({
  testDir: '.',
  testMatch: 'recipient.spec.ts',
  reporter: 'list',
  use: { viewport: { width: 1280, height: 900 } },
});
