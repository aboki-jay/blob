// The real service's public settings, read from the sharing server's own
// configuration (worker/api/wrangler.jsonc): its address, its Google client,
// and the test copy's Google client to tell the two apart.
//
// One place holds them, so the build made for the Chrome Web Store
// (`npm run build:store`) and the server it talks to cannot disagree. None of
// these is a secret.
import { readFileSync } from 'node:fs';

/** A Google client id, as Google writes them. */
export const GOOGLE_CLIENT_ID_SHAPE = /^[0-9]{6,}-[a-z0-9]{10,}\.apps\.googleusercontent\.com$/;

export function productionSettings() {
  // The file has comments, which plain JSON does not allow. Remove whole-line ones.
  const text = readFileSync(new URL('../worker/api/wrangler.jsonc', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  const config = JSON.parse(text);
  const text_ = (value) => (typeof value === 'string' ? value.trim() : '');
  return {
    /** Where shared links live, e.g. https://blob.example.com. '' if not set. */
    origin: text_(config.vars?.PUBLIC_ORIGIN),
    /** The real service's Google client. '' until the maintainer has made one. */
    googleClientId: text_(config.vars?.GOOGLE_CLIENT_ID),
    /** The test copy's Google client, which the real service must never use. */
    testGoogleClientId: text_(config.env?.test?.vars?.GOOGLE_CLIENT_ID),
  };
}
