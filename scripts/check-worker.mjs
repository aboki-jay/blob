// Checks the sharing server's configuration (worker/api/wrangler.jsonc).
//
// The server has a test-only sign-in, so that tests can have accounts without
// Google. It must be impossible to switch on for the real service. The server
// itself refuses it at the real address; this is the second lock: a
// configuration that would switch it on for the real service fails the check
// before it can be deployed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GOOGLE_CLIENT_ID_SHAPE } from './production-settings.mjs';

const path = fileURLToPath(new URL('../worker/api/wrangler.jsonc', import.meta.url));
// The file has comments, which plain JSON does not allow. Remove whole-line ones.
const text = readFileSync(path, 'utf8')
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');
const config = JSON.parse(text);
const source = readFileSync(fileURLToPath(new URL('../worker/api/src/index.ts', import.meta.url)), 'utf8');

const problems = [];
const test = config.env?.test;

if (config.vars && 'TEST_SIGN_IN' in config.vars) problems.push('TEST_SIGN_IN is set for the real service. It may only appear under env.test.');
for (const [name, env] of Object.entries(config.env ?? {})) {
  if (name !== 'test' && env?.vars && 'TEST_SIGN_IN' in env.vars) problems.push(`TEST_SIGN_IN is set for "${name}". It may only appear under env.test.`);
}
if (config.workers_dev !== false) problems.push('The real service must not have a workers.dev address (workers_dev must be false).');
if (!test) problems.push('There is no env.test: the test copy is not described.');
else {
  if (test.name !== 'blob-api-test') problems.push('The test copy must be named "blob-api-test": the server only allows the test sign-in at that name.');
  if (test.name === config.name) problems.push('The test copy has the same name as the real service.');
  if (test.routes?.length) problems.push('The test copy must not be given a public address of its own (no routes).');
  const [realDb, testDb] = [config.d1_databases?.[0], test.d1_databases?.[0]];
  if (!testDb || testDb.database_name === realDb?.database_name) problems.push('The test copy must have its own database, by a different name.');
  if (testDb && realDb && !testDb.database_id.startsWith('REPLACE-') && testDb.database_id === realDb.database_id) problems.push('The test copy uses the real database.');
}

// The server must know the real address, so it can refuse the test sign-in there.
const origin = config.vars?.PUBLIC_ORIGIN;
const host = origin ? new URL(origin).hostname : null;
if (!host) problems.push('PUBLIC_ORIGIN is missing: shared links need an address.');
else if (!new RegExp(`PRODUCTION_HOSTS\\s*=\\s*\\[[^\\]]*'${host.replaceAll('.', '\\.')}'`).test(source)) {
  problems.push(`The server's PRODUCTION_HOSTS does not list ${host}, so the test sign-in would not be refused there.`);
}

// Email sign-in. The sending key is a secret and must never be written in the
// configuration; the stand-in mail address is for a developer's own machine
// (.dev.vars) and must never be configured for any deployed copy.
const everyVars = [config.vars ?? {}, ...Object.values(config.env ?? {}).map((env) => env?.vars ?? {})];
for (const vars of everyVars) {
  if ('RESEND_API_KEY' in vars) problems.push('RESEND_API_KEY is written in wrangler.jsonc. It is a secret: set it with `npx wrangler secret put RESEND_API_KEY`.');
  if ('MAIL_STAND_IN_URL' in vars) problems.push('MAIL_STAND_IN_URL is set in wrangler.jsonc. It belongs only in .dev.vars on a developer\'s machine.');
  if ('FINGERPRINT_KEY' in vars) problems.push('FINGERPRINT_KEY is written in wrangler.jsonc. It is a secret.');
}
if (!source.includes('env.MAIL_STAND_IN_URL && isLocal(url)')) {
  problems.push('The server no longer limits MAIL_STAND_IN_URL to localhost, so a deployed copy could be told to hand sign-in codes to another address.');
}
for (const [where, vars] of [['the real service', config.vars], ['the test copy', test?.vars]]) {
  if (vars && !/^[^<>]+ <[^<>@\s]+@[^<>@\s]+>$/.test(vars.OTP_FROM ?? '')) problems.push(`OTP_FROM for ${where} should read like "Blob <no-reply@example.com>".`);
}

// Google sign-in. The real service and the test copy each have their own
// client, in separate Google projects: the test copy's lets in only a short
// list of test accounts, and a server believes only the sign-ins Google made
// for its own client. So the real service must never be given the test copy's.
// It may be empty, which switches Google sign-in off there until the
// maintainer has made the real one.
const [realClient, testClient] = [config.vars?.GOOGLE_CLIENT_ID ?? '', test?.vars?.GOOGLE_CLIENT_ID ?? ''];
if (typeof realClient !== 'string' || (realClient !== '' && !GOOGLE_CLIENT_ID_SHAPE.test(realClient))) {
  problems.push('GOOGLE_CLIENT_ID for the real service is not a Google client id. It should end in .apps.googleusercontent.com, or be "" until there is one.');
}
if (typeof testClient !== 'string' || !GOOGLE_CLIENT_ID_SHAPE.test(testClient)) problems.push('GOOGLE_CLIENT_ID for the test copy is missing or is not a Google client id.');
if (realClient && realClient === testClient) {
  problems.push('The real service has the test copy\'s Google client (GOOGLE_CLIENT_ID). It needs its own, from its own Google project: the test copy\'s only lets test accounts in.');
}
for (const vars of [config.vars ?? {}, ...Object.values(config.env ?? {}).map((env) => env?.vars ?? {})]) {
  if (Object.keys(vars).some((name) => /CLIENT_SECRET/i.test(name))) problems.push('A Google client secret is written in wrangler.jsonc. Blob uses none, anywhere.');
}
if (!source.includes("if (!env.GOOGLE_CLIENT_ID) return refuse('not-found');") || !source.includes('clientId: env.GOOGLE_CLIENT_ID')) {
  problems.push('The server no longer refuses Google sign-in when it has no client, or no longer checks a sign-in against its own configured client.');
}

// The web page for recipients. The server itself must answer every address
// except the page's own files: if Cloudflare served the page directly, it would
// go out without the headers that keep a shared link's address private and the
// page out of frames.
const pageFiles = config.assets;
if (!pageFiles || pageFiles.binding !== 'ASSETS') problems.push('The recipients\' page is not configured ("assets" with the binding "ASSETS").');
else {
  const first = pageFiles.run_worker_first;
  if (!Array.isArray(first) || !first.includes('/*') || first.some((rule) => rule.startsWith('!') && rule !== '!/assets/*')) {
    problems.push('"assets.run_worker_first" must be ["/*", "!/assets/*"]: the server answers everything but the page\'s own files.');
  }
  if (pageFiles.html_handling !== 'none' || pageFiles.not_found_handling !== 'none') problems.push('"assets" must set html_handling and not_found_handling to "none", so Cloudflare never serves the page by itself.');
}
if (test?.assets) problems.push('The test copy must not have its own "assets": it uses the real service\'s, so both serve the page the same way.');
if (!source.includes("if (!fromOwnPage(request, url)) return refuse('forbidden');")) {
  problems.push('The server no longer checks that a request relying on a cookie came from Blob\'s own page.');
}

// The Worker that serves the sign-in email's two pictures. It must stay what
// it is: no logs of who fetched a picture, no address carrying the Cloudflare
// account's name, and no address other than Blob's own.
const assetsPath = fileURLToPath(new URL('../worker/email-assets/wrangler.jsonc', import.meta.url));
const assets = JSON.parse(
  readFileSync(assetsPath, 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n'),
);
if (assets.observability?.enabled !== false) problems.push('worker/email-assets: logging must be off ("observability": { "enabled": false }), so that who fetched a picture is not recorded.');
if (assets.workers_dev !== false) problems.push('worker/email-assets: must not have a workers.dev address.');
if (assets.vars || assets.d1_databases || assets.kv_namespaces || assets.r2_buckets) problems.push('worker/email-assets: must have no settings or storage. It serves two pictures.');
for (const route of assets.routes ?? []) {
  if (!/^blob\.davidokunlola\.com(\/\*)?$/.test(route.pattern ?? '')) problems.push(`worker/email-assets: unexpected address "${route.pattern}". It may only answer blob.davidokunlola.com.`);
}
const assetsSource = readFileSync(fileURLToPath(new URL('../worker/email-assets/src/index.ts', import.meta.url)), 'utf8');
if (/console\.(log|info|warn|error)|Set-Cookie|set-cookie/.test(assetsSource)) problems.push('worker/email-assets: must not log or set cookies.');

if (problems.length) {
  console.error('Worker check failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `Worker check passed: the test-only sign-in is confined to the test copy; ${
    realClient ? 'the real service has its own Google client, not the test copy\'s' : 'the real service has no Google client yet, so Google sign-in is off there'
  }; the email pictures Worker keeps no logs.`,
);
