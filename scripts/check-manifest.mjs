// Fails if the built extension asks for more than it should. Run after `npm run build`.
// The generated manifest is what Chrome actually enforces, so this checks that, not the config.
//
// With the word "store" it checks the build made for the Chrome Web Store
// instead (`npm run check:store`): the same permissions, and also that nothing
// of the test copy went into a download the public will have.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { productionSettings } from './production-settings.mjs';

const store = process.argv[2] === 'store';
const built = new URL(store ? '../.output/chrome-mv3-store/' : '../.output/chrome-mv3/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', built), 'utf8'));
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
if (store) {
  // The Chrome Web Store gives the extension its own ID and refuses an upload that names one.
  if ('key' in manifest) problems.push('"key" must not be in the build for the Chrome Web Store: the store assigns the ID');
} else if (typeof manifest.key !== 'string' || idOf(manifest.key) !== EXTENSION_ID) {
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
const real = productionSettings();
const expected = store ? pageOf(real.origin) : await expectedPage();
if (connectable) {
  const matches = connectable.matches;
  const exact = Array.isArray(matches) && matches.length === 1 && /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+\/\*$/.test(matches[0]);
  if (Object.keys(connectable).join() !== 'matches' || !exact) {
    problems.push('"externally_connectable" must be one exact https address, with no wildcard in its name, and nothing else');
  } else if (matches[0] !== expected) {
    problems.push(`"externally_connectable" names a different address from the sharing server this copy was built for (${store ? 'the real service' : 'WXT_API_URL'})`);
  }
} else if (expected) {
  problems.push(`"externally_connectable" is missing, though this copy was built for a sharing server (${store ? 'the real service' : 'WXT_API_URL'})`);
}

// The build for the store is a public download. It must carry the real
// service's address and Google client and nothing of the test copy: not its
// address (which contains the Cloudflare account's name), and not its Google
// client (which only lets a short list of test accounts in).
let storeSignIn = '';
if (store) {
  const code = await everyFile(built);
  if (/[a-z0-9-]+\.workers\.dev/i.test(code)) problems.push('the build contains a workers.dev address: the test copy must not be in the build for the store');
  if (real.testGoogleClientId && code.includes(real.testGoogleClientId)) problems.push("the build contains the test copy's Google client");
  // React's development build is larger and slower and prints warnings; `jsxDEV`
  // is only ever in code built that way (see `productionCode` in wxt.config.ts).
  if (/\bjsxDEV\b/.test(code)) problems.push("the build contains React's development code: the build for the store must be a production one");
  if (!real.origin) problems.push('the real service has no address (PUBLIC_ORIGIN in worker/api/wrangler.jsonc)');
  else if (!code.includes(real.origin)) problems.push("the build does not contain the real service's address");
  if (real.googleClientId && !code.includes(real.googleClientId)) problems.push("the build does not contain the real service's Google client");
  storeSignIn = real.googleClientId
    ? "It signs in at the real service, with the real service's own Google client."
    : 'SIGNING IN IS SWITCHED OFF in it, because the real service has no Google client yet (GOOGLE_CLIENT_ID in worker/api/wrangler.jsonc). That is enough for a draft upload, not for a release.';
}

/** The text of every script, page and data file in the build. */
async function everyFile(folder) {
  let text = '';
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), folder);
    if (entry.isDirectory()) text += await everyFile(url);
    else if (/\.(js|mjs|html|json|css|map|txt)$/.test(entry.name)) text += `${await readFile(url, 'utf8')}\n`;
  }
  return text;
}

/** The one page a server's address allows to message the extension; '' for none. */
function pageOf(address) {
  try {
    const url = new URL(String(address).trim());
    return url.protocol === 'https:' ? `https://${url.hostname}/*` : '';
  } catch {
    return '';
  }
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
  return pageOf(value);
}

if (problems.length) {
  console.error(`${store ? 'Store build check' : 'Manifest check'} failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `${store ? 'Store build check' : 'Manifest check'} passed: activeTab, identity, scripting, storage; ${store ? 'no fixed ID (the store assigns it)' : 'fixed ID'}; site access is optional and per website; ${
    connectable ? "only Blob's own page on this copy's sharing server may message the extension" : 'no web page may message the extension'
  }.${store ? `\nNothing of the test copy is in it. ${storeSignIn}` : ''}`,
);
