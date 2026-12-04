import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests that need a sharing server running on this machine (`wrangler dev`).
// Not part of `npm run check`. Run with: npm run test:share -- --url http://127.0.0.1:8787
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    include: ['tests/local/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // One at a time: they share the local server, and its sign-in limit.
    fileParallelism: false,
  },
});
