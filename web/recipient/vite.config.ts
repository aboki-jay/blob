import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { EMAIL_PICTURE_FOLDER, EMAIL_PICTURES } from '../../worker/api/src/pictures';

// Three pages are built into .output/recipient, and the sharing server
// (worker/api) decides which address gets which:
//   index.html    the page for recipients, at /t/<code> and /auth/google
//   home.html     Blob's home page, at /
//   privacy.html  the privacy policy, at /privacy
// The last two are plain pages: no scripts, and nothing asked of the server.
const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));

// The pictures in the sign-in email go into the same folder, under email/, with
// their names unchanged: the server hands them out at /email/ (see
// worker/api/src/pictures.ts). Only the files that list names are copied.
const emailPictures: Plugin = {
  name: 'blob:email-pictures',
  generateBundle() {
    for (const name of EMAIL_PICTURES) {
      this.emitFile({ type: 'asset', fileName: `${EMAIL_PICTURE_FOLDER}/${name}`, source: readFileSync(here(`../../docs/email/assets/${name}`)) });
    }
  },
};

export default defineConfig({
  plugins: [emailPictures],
  build: {
    rollupOptions: {
      input: { index: here('./index.html'), home: here('./home.html'), privacy: here('./privacy.html') },
    },
  },
});
