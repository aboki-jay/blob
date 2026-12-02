// Captures the sign-in screens for design review. Run with:
//   npm run build && node scripts/sign-in-screenshots.mjs
// Like the other screenshot scripts, Blob is opened as an ordinary page with
// stand-ins for Chrome's extension APIs (tests/e2e/harness.ts). Google's window
// and the sharing server are stand-ins too: nobody is really signed in.
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import buildHarness from '../tests/e2e/build-harness.ts';
import { HEALTH, ORIGIN } from '../tests/e2e/origin.mjs';

const out = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
await buildHarness();
if (!(await fetch(HEALTH).then((r) => r.ok).catch(() => false))) await import('../tests/e2e/server.mjs');

const browser = await chromium.launch();
const shot = async (page, name) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  await page.screenshot({ path: out(`docs/screenshots/${name}.png`) });
  console.log(name);
};
const withSignIn = (context, settings = {}) =>
  context.addInitScript((given) => Object.assign(globalThis.__blobHarness.signIn, { available: true }, given), settings);

/* ----- The toolbar popup ----- */

const popup = await browser.newContext({ viewport: { width: 450, height: 500 }, deviceScaleFactor: 2 });
await popup.addInitScript({ path: out('.output/harness/harness.js') });
await withSignIn(popup, { outcome: 'server-down' });
const page = await popup.newPage();
await page.addInitScript((icon) => {
  globalThis.__blobHarness.tab.favIconUrl = icon;
}, `${ORIGIN}/site-icon.png`);
await page.goto(`${ORIGIN}/popup.html`);
await shot(page, '24-popup-welcome-google');

await page.getByRole('button', { name: 'Sign in', exact: true }).click();
await page.getByRole('button', { name: 'Continue with Google' }).click();
await page.getByRole('alert').waitFor();
await shot(page, '25-popup-sign-in-failed');

await page.evaluate(() => {
  globalThis.__blobHarness.signIn.outcome = 'ok';
});
await page.getByRole('button', { name: 'Continue with Google' }).click();
await page.getByRole('button', { name: 'Sign out' }).waitFor();
await shot(page, '26-popup-signed-in');
await popup.close();

/* ----- The drawer on a page ----- */

const site = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
await site.addInitScript({ path: out('.output/harness/harness.js') });
await withSignIn(site);
const tab = await site.newPage();
await tab.goto(`${ORIGIN}/demo.html`);
await tab.addScriptTag({ path: out('.output/chrome-mv3/overlay.js') });
await tab.locator('blob-overlay .blob').click();
await tab.getByRole('button', { name: 'Continue with Google' }).waitFor();
await shot(tab, '27-drawer-welcome-google');

await tab.getByRole('button', { name: 'Continue with Google' }).click();
await tab.getByLabel('Profile: Ada Lovelace').click();
await tab.getByRole('button', { name: 'Sign out' }).waitFor();
await shot(tab, '28-drawer-profile-signed-in');

await browser.close();
process.exit(0);
