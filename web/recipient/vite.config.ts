import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Three pages are built into .output/recipient, and the sharing server
// (worker/api) decides which address gets which:
//   index.html    the page for recipients, at /t/<code> and /auth/google
//   home.html     Blob's home page, at /
//   privacy.html  the privacy policy, at /privacy
// The last two are plain pages: no scripts, and nothing asked of the server.
const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  build: {
    rollupOptions: {
      input: { index: here('./index.html'), home: here('./home.html'), privacy: here('./privacy.html') },
    },
  },
});
