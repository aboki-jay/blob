// Captures screenshots for the Chrome Web Store listing, which accepts exactly
// 1280x800 (or 640x400) and no transparency. Run with:
//   npm run build && node scripts/store-screenshots.mjs
// Writes docs/store/*.png.
//
// Each picture is a plain browser window on a soft background. Inside it is the
// demo page with its words and pictures drawn as grey placeholder bars, so the
// eye goes to Blob, which is the real interface running on that page (with the
// stand-in extension APIs scripts/screenshots.mjs also uses).
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { HEALTH, ORIGIN } from '../tests/e2e/origin.mjs';
// Shown under a made-up address, so the listing does not show this machine's.
const SHOWN = 'https://studio.example';
const demoUrl = `${SHOWN}/demo.html`;
if (!await fetch(HEALTH).then(r => r.ok).catch(() => false)) await import('../tests/e2e/server.mjs');
import buildHarness from '../tests/e2e/build-harness.ts';

const out = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
mkdirSync(out('docs/store'), { recursive: true });
await buildHarness();

// The finished picture, and the window drawn inside it.
const PICTURE = { width: 1280, height: 800 };
const WINDOW = { left: 64, top: 48, bar: 48 };
const INSIDE = { width: PICTURE.width - 2 * WINDOW.left, height: PICTURE.height - 2 * WINDOW.top - WINDOW.bar };

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: INSIDE, deviceScaleFactor: 1 });
await context.addInitScript({ path: out('.output/harness/harness.js') });
// The demo page's files come from the fixture server on this machine.
await context.route(`${SHOWN}/**`, async (route) => {
  const answer = await fetch(ORIGIN + new URL(route.request().url()).pathname);
  await route.fulfill({ status: answer.status, contentType: answer.headers.get('content-type') ?? undefined, body: Buffer.from(await answer.arrayBuffer()) });
});
const page = await context.newPage();
await page.goto(demoUrl);

// The page's own content becomes a skeleton: every run of words is a rounded
// grey bar of about its length. Done before Blob is added, so Blob is untouched.
await page.addStyleTag({
  content: `
    .sk { color: transparent !important; background: #e9eaec; border-radius: 6px; font-size: .68em; vertical-align: middle; -webkit-box-decoration-break: clone; box-decoration-break: clone; user-select: none; }
    a { text-decoration: none !important; }
    header strong .sk, h1 .sk, .card h2 .sk { background: #dedfe3; }
    h1 .sk { border-radius: 10px; }
    .lead { line-height: 26px !important; }
    .card p { line-height: 22px; }
    .panel { background: #f1eefd !important; }
    .panel .sk, .card a .sk { background: #dcd4fb; border-radius: 10px; }
    /* The thing being commented on stays a solid block, in a quieter purple. */
    #hero { background: #b7a6f9 !important; color: transparent !important; user-select: none; }
  `,
});
await page.evaluate(() => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const words = [];
  // The button keeps its own words (unseen), so the comment is pinned to the button itself.
  while (walker.nextNode()) if (walker.currentNode.nodeValue.trim() && !walker.currentNode.parentElement.closest('#hero')) words.push(walker.currentNode);
  for (const node of words) {
    const bar = document.createElement('span');
    bar.className = 'sk';
    node.replaceWith(bar);
    bar.append(node);
  }
});

await page.addScriptTag({ path: out('.output/chrome-mv3/overlay.js') });
await page.evaluate(() => document.fonts.ready);

// The window the capture is shown in. Plain shapes, no browser's own look.
const frame = await browser.newPage({ viewport: PICTURE, deviceScaleFactor: 1 });
const framed = (capture) => `<!doctype html>
<style>
  body { margin: 0; width: ${PICTURE.width}px; height: ${PICTURE.height}px; overflow: hidden; background: linear-gradient(135deg, #e3dbfd, #f3f0fe 55%, #e9e3fd); }
  .window { position: absolute; left: ${WINDOW.left}px; top: ${WINDOW.top}px; width: ${INSIDE.width}px; height: ${WINDOW.bar + INSIDE.height}px; overflow: hidden; border-radius: 14px; background: #fff; box-shadow: 0 28px 64px #41303c33, 0 2px 6px #41303c1f; }
  .bar { box-sizing: border-box; display: flex; align-items: center; height: ${WINDOW.bar}px; padding: 0 18px; border-bottom: 1px solid #dedfe3; background: #f4f4f6; }
  .dots { display: flex; gap: 8px; width: 120px; }
  .dots i { width: 12px; height: 12px; border-radius: 50%; background: #d3d5db; }
  .address { flex: 1; display: flex; align-items: center; justify-content: center; gap: 8px; max-width: 520px; height: 28px; margin: 0 auto; border: 1px solid #e9eaec; border-radius: 14px; background: #fff; color: #676a79; font: 13px/1 system-ui, sans-serif; }
  .address i { width: 8px; height: 8px; border-radius: 50%; background: #c9cbd3; }
  .bar::after { content: ''; width: 120px; }
  img { display: block; width: ${INSIDE.width}px; height: ${INSIDE.height}px; }
</style>
<div class="window">
  <div class="bar"><div class="dots"><i></i><i></i><i></i></div><div class="address"><i></i>studio.example</div></div>
  <img src="data:image/png;base64,${capture.toString('base64')}" alt="">
</div>`;

const shot = async (name) => {
  await page.waitForTimeout(250);
  await frame.setContent(framed(await page.screenshot()));
  await frame.waitForFunction(() => document.images[0].complete && document.images[0].naturalWidth > 0);
  await frame.screenshot({ path: out(`docs/store/${name}.png`) });
  console.log(name);
};
const button = (name) => page.getByRole('button', { name, exact: true });
const hero = await page.locator('#hero').boundingBox();
const overHero = [hero.x + hero.width / 2, hero.y + hero.height / 2];

await page.locator('blob-overlay .blob').click();
await shot('spare-welcome');
await button('Continue as a Guest').click();
await button('Add a Blob').click();
await page.mouse.move(...overHero);
await shot('1-pin-to-any-part-of-a-page');
await page.mouse.click(...overHero);
await page.getByRole('textbox', { name: 'Comment' }).fill('Could we give this button a little more breathing room?');
await shot('2-write-a-comment');
await button('Post comment').click();
const comment = page.getByRole('textbox', { name: 'Comment' });
const firstComment = page.locator('blob-overlay .tag-comment').first();
await comment.fill('Agreed. The corners could match the cards below.');
await button('Add comment').click();
await firstComment.hover();
await button('Reply').first().click();
await comment.fill('Tried 16px of padding. Much better.');
await button('Send reply').click();
// The reaction button shows while the comment is pointed at.
await firstComment.hover();
await button('Add a reaction').first().click();
await button('Thumbs up').click();
await page.mouse.move(10, 10);
await shot('3-conversation-on-the-page');
// The same conversation in the drawer.
await page.keyboard.press('Escape');
await page.locator('blob-overlay .blob').click();
await page.locator('blob-overlay .activity').first().click();
await page.mouse.move(10, 10);
await shot('4-conversation-in-the-drawer');
await button('Back to activity').click();
await shot('spare-activity');
await button('History').click();
await page.locator('.history-site > details > summary').click();
await page.locator('.history-page > summary').click();
await shot('5-history');

await browser.close();
process.exit(0);
