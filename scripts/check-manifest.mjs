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
for (const key of ['host_permissions', 'content_scripts', 'web_accessible_resources', 'externally_connectable', 'optional_permissions', 'oauth2']) {
  if (manifest[key]) problems.push(`"${key}" must not be present: ${JSON.stringify(manifest[key])}`);
}

if (problems.length) {
  console.error(`Manifest check failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Manifest check passed: activeTab, identity, scripting, storage; fixed ID; site access is optional and per website.');
