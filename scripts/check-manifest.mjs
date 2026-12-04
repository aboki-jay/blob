// Fails if the built extension asks for more than it should. Run after `npm run build`.
// The generated manifest is what Chrome actually enforces, so this checks that, not the config.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile(new URL('../.output/chrome-mv3/manifest.json', import.meta.url), 'utf8'));
const problems = [];
const same = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...b].sort());

if (manifest.manifest_version !== 3) problems.push('manifest_version must be 3');
// identity was added on purpose for Milestone 2: it opens Google's sign-in window and nothing else.
if (!same(manifest.permissions, ['activeTab', 'identity', 'scripting', 'storage'])) {
  problems.push(`permissions changed: ${JSON.stringify(manifest.permissions)}`);
}
if (!same(manifest.optional_host_permissions, ['https://*/*', 'http://*/*'])) {
  problems.push(`optional_host_permissions changed: ${JSON.stringify(manifest.optional_host_permissions)}`);
}
// The fixed ID Google's sign-in returns to. See wxt.config.ts.
const EXTENSION_ID = 'afckmoackeidmenkdkpegmhfjcbnkdac';
const idOf = (key) => [...createHash('sha256').update(Buffer.from(key, 'base64')).digest().subarray(0, 16)].map((byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('');
if (typeof manifest.key !== 'string' || idOf(manifest.key) !== EXTENSION_ID) {
  problems.push(`"key" is missing or changed, so the extension's ID is no longer ${EXTENSION_ID} and Google sign-in would stop working`);
}
// Google's own sign-in, used through the identity permission, needs no "oauth2" section; one would mean a different kind of access.
for (const key of ['host_permissions', 'content_scripts', 'web_accessible_resources', 'optional_permissions', 'oauth2']) {
  if (manifest[key]) problems.push(`"${key}" must not be present: ${JSON.stringify(manifest[key])}`);
}

// Which web pages may send the extension a message: none, or exactly Blob's own
// page on the sharing server this copy was built for (see lib/connect.ts).
// Added on purpose for Milestone 2, step 5. The address is never printed here:
// the test copy's contains the Cloudflare account's name.
const connectable = manifest.externally_connectable;
const expected = await expectedPage();
if (connectable) {
  const matches = connectable.matches;
  const exact = Array.isArray(matches) && matches.length === 1 && /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+\/\*$/.test(matches[0]);
  if (Object.keys(connectable).join() !== 'matches' || !exact) {
    problems.push('"externally_connectable" must be one exact https address, with no wildcard in its name, and nothing else');
  } else if (matches[0] !== expected) {
    problems.push('"externally_connectable" names a different address from the sharing server this copy was built for (WXT_API_URL)');
  }
} else if (expected) {
  problems.push('"externally_connectable" is missing, though this copy was built for a sharing server (WXT_API_URL)');
}

/** The page this build should allow, from the same setting the build read; '' for none. */
async function expectedPage() {
  // Later files win, as they do in the build; a value in the environment, unless empty, wins over them all.
  let value = '';
  for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const text = await readFile(new URL(`../${name}`, import.meta.url), 'utf8').catch(() => '');
    for (const line of text.split(/\r?\n/)) {
      const found = /^\s*WXT_API_URL\s*=\s*(.*?)\s*$/.exec(line);
      if (found) value = found[1].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  if (process.env.WXT_API_URL) value = process.env.WXT_API_URL;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' ? `https://${url.hostname}/*` : '';
  } catch {
    return '';
  }
}

if (problems.length) {
  console.error(`Manifest check failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `Manifest check passed: activeTab, identity, scripting, storage; fixed ID; site access is optional and per website; ${
    connectable ? "only Blob's own page on this copy's sharing server may message the extension" : 'no web page may message the extension'
  }.`,
);
