import { fileURLToPath } from 'node:url';
import { HOST, ORIGIN } from './origin.mjs';
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { handle } from '../../worker/api/src/index';
import { createServer } from '../unit/api-helpers';

/**
 * Drives Blob in a real browser on local fixture pages. Two ways to run:
 *
 * - `npm run test:e2e` loads the real, built extension into Chromium. The e2e
 *   build is identical to the release build except that it is allowed on
 *   http://127.0.0.1 from the start, because a test cannot click the browser
 *   toolbar or Chrome's permission prompt.
 * - `npm run test:e2e:harness` loads the built overlay script into an ordinary
 *   page with a stand-in for Chrome's extension APIs (see harness.ts). It
 *   covers the on-page behaviour but not Chrome's injection, permissions or
 *   chrome.storage.
 *
 * The toolbar click and the permission prompt are checked by hand either way
 * (see docs/STATUS.md).
 */

declare const chrome: any; // only used inside code that runs in the browser

const HARNESS = process.env.BLOB_E2E === 'harness';
const out = (path: string) => fileURLToPath(new URL(`../../.output/${path}`, import.meta.url));
const EXTENSION = out('chrome-mv3-e2e');

/** The few things the two ways of running do differently. */
interface Driver {
  /** Goes to a fixture page and waits for the Blob button. */
  open(page: Page, path?: string): Promise<void>;
  reload(page: Page): Promise<void>;
  /** Everything Blob has stored. */
  stored(page: Page): Promise<Record<string, any>>;
  /** Makes every storage write fail, or work again. */
  failWrites(page: Page, fail: boolean): Promise<void>;
  /** What happens when Chrome reports that site access was removed. */
  revokeSite(page: Page): Promise<void>;
  /** The last feedback the (stand-in) relay received, or null. */
  feedbackSent(page: Page): Promise<Record<string, unknown> | null>;
}

const blobReady = (page: Page) => expect(page.locator('blob-overlay .blob')).toBeVisible();

function extensionDriver(sw: Worker): Driver {
  return {
    async open(page, path = '/') {
      await page.goto(path);
      await blobReady(page);
    },
    async reload(page) {
      await page.reload();
      await blobReady(page);
    },
    stored: () => sw.evaluate(() => chrome.storage.local.get(null)),
    failWrites: (_page, fail) =>
      sw.evaluate((failing) => {
        const g = globalThis as any;
        g.realSet ??= chrome.storage.local.set;
        chrome.storage.local.set = failing ? () => Promise.reject(new Error('QUOTA_BYTES quota exceeded')) : g.realSet;
      }, fail),
    revokeSite: () => sw.evaluate(() => chrome.storage.local.set({ 'blob:sites': [] })),
    feedbackSent: async (page) => (await page.request.get(`${ORIGIN}/__feedback`)).json(),
  };
}

const harnessDriver: Driver = {
  async open(page, path = '/') {
    await page.goto(path);
    // Stands in for the toolbar click or the registered script putting Blob on the page.
    await page.addScriptTag({ path: out('chrome-mv3/overlay.js') });
    await blobReady(page);
  },
  async reload(page) {
    await page.reload();
    await page.addScriptTag({ path: out('chrome-mv3/overlay.js') });
    await blobReady(page);
  },
  stored: (page) => page.evaluate(() => chrome.storage.local.get(null)),
  failWrites: (page, fail) =>
    page.evaluate((failing) => {
      (globalThis as any).__blobHarness.failWrites = failing;
    }, fail),
  revokeSite: (page) => page.evaluate(() => chrome.storage.local.set({ 'blob:sites': [] })),
  feedbackSent: (page) => page.evaluate(() => (globalThis as any).__blobHarness.feedback.sent.at(-1) ?? null),
};

const VIEWPORT = { width: 1280, height: 900 };

const test = base.extend<{ driver: Driver }>({
  context: async ({ browser }, use) => {
    let context: BrowserContext;
    if (HARNESS) {
      context = await browser.newContext({ viewport: VIEWPORT, baseURL: ORIGIN });
      await context.addInitScript({ path: out('harness/harness.js') });
    } else {
      context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        viewport: VIEWPORT,
        baseURL: ORIGIN,
        args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
      });
    }
    await use(context);
    await context.close();
  },
  driver: async ({ context }, use) => {
    if (HARNESS) return use(harnessDriver);
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // Wait until Blob has registered itself for the fixture site.
    await expect.poll(() => sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(1);
    await use(extensionDriver(sw));
  },
  page: async ({ context, driver }, use, testInfo) => {
    void driver; // make sure the extension is ready before any page opens
    const page = await context.newPage();
    // Surface anything Blob or the fixture page throws.
    page.on('pageerror', (error) => console.log(`[page error] ${error.message}`));
    page.on('console', (message) => message.type() === 'error' && console.log(`[console] ${message.text()}`));
    await use(page);
    // When a test fails, say what Blob was showing. A failure that only happens
    // on CI cannot be looked at any other way.
    if (testInfo.status !== testInfo.expectedStatus) {
      const state = await page
        .evaluate(() => {
          const root = document.querySelector('blob-overlay')?.shadowRoot;
          const box = (el: Element | null | undefined) => {
            const r = el?.getBoundingClientRect();
            return r ? [r.x, r.y, r.width, r.height].map(Math.round).join(',') : null;
          };
          const harness = (globalThis as any).__blobHarness;
          const stored = JSON.parse(localStorage.getItem('blob-harness-storage') ?? '{}');
          const messages = Object.values((stored['blob:data']?.threads ?? {}) as Record<string, { messages: { reactions?: string[] }[] }>);
          return {
            url: location.href,
            viewport: [innerWidth, innerHeight],
            scroll: [scrollX, scrollY],
            focus: root?.activeElement ? `${root.activeElement.localName}.${root.activeElement.className}` : document.activeElement?.localName,
            alerts: [...(root?.querySelectorAll('[role=alert]') ?? [])].map((el) => el.textContent),
            card: box(root?.querySelector('.comment-tag')),
            pin: box(root?.querySelector('.pin')),
            pills: [...(root?.querySelectorAll('.tag-reaction') ?? [])].map((el) => `${el.textContent} @${box(el)}`),
            choices: box(root?.querySelector('.tag-react__choices')),
            requests: harness?.requests?.map((r: Record<string, unknown>) => [r.type, r.emoji, r.on].filter((v) => v !== undefined).join(' ')),
            storedReactions: messages.map((thread) => thread.messages.map((m) => m.reactions ?? [])),
          };
        })
        .catch((error: unknown) => `could not be read: ${String(error)}`);
      console.log(`[blob at failure] ${JSON.stringify(state)}`);
    }
  },
});

const blob = (page: Page) => page.locator('blob-overlay .blob');
// A drawer or card that has been closed lingers for about a tenth of a second
// while it fades out. To a person it is gone, so the tests do not count it either.
const drawer = (page: Page) => page.locator('blob-overlay .drawer:not([data-leaving] *)');
const pins = (page: Page) => page.locator('blob-overlay .pin');
/** The comment card on the page: used both to write a first comment and to read a conversation. */
const composer = (page: Page) => page.locator('blob-overlay .comment-tag:not([data-leaving] *)');
const tag = composer;

/**
 * Waits for anything still moving inside Blob (the card sliding in, the reaction
 * choices popping open) to come to rest. Positions measured mid-movement are a
 * few pixels off, and a fast machine measures sooner than a slow one.
 */
const settled = (page: Page) =>
  page.locator('blob-overlay').evaluate((host) =>
    Promise.all(
      host
        .shadowRoot!.getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime as number))
        .map((animation) => animation.finished.catch(() => undefined)),
    ).then(() => undefined),
  );

/** With the drawer already open on the welcome screen: carry on as a guest. */
async function continueFromWelcome(page: Page) {
  await page.getByRole('button', { name: 'Continue as a Guest' }).click();
  await expect(page.getByText('No Blobs on this website yet')).toBeVisible();
}

async function continueAsGuest(page: Page) {
  await blob(page).click();
  await page.getByRole('button', { name: 'Continue as a Guest' }).click();
  await expect(page.getByText('No Blobs on this website yet')).toBeVisible();
}

/** Clicks a point on the page itself, the way a person would while choosing a target. */
async function clickOnPage(page: Page, selector: string) {
  await page.locator(selector).scrollIntoViewIfNeeded();
  const box = (await page.locator(selector).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function pick(page: Page, selector: string) {
  await page.getByRole('button', { name: 'Add a Blob' }).first().click();
  await expect(page.locator('blob-overlay .catcher')).toBeVisible();
  await clickOnPage(page, selector);
  await expect(composer(page)).toBeVisible();
}

async function comment(page: Page, selector: string, text: string) {
  if (!(await drawer(page).isVisible())) await blob(page).click();
  await pick(page, selector);
  await page.getByRole('textbox', { name: 'Comment' }).fill(text);
  await page.getByRole('button', { name: 'Post comment' }).click();
  // The card stays open and now shows the saved comment.
  await expect(tag(page).locator('.tag-comment')).toContainText(text);
  await page.getByRole('button', { name: 'Close comment', exact: true }).click();
  await expect(tag(page)).toBeHidden();
}

const threads = async (driver: Driver, page: Page) =>
  Object.values(((await driver.stored(page))['blob:data']?.threads ?? {}) as Record<string, any>);

/** Distance between a pin's centre and the top-right corner of an element. */
async function pinGap(page: Page, selector: string, index = 0) {
  const pin = (await pins(page).nth(index).boundingBox())!;
  const el = (await page.locator(selector).boundingBox())!;
  return Math.hypot(pin.x + pin.width / 2 - (el.x + el.width), pin.y + pin.height / 2 - el.y);
}

test('guest journey: comment, reload, reply, resolve, reopen', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);

  // Choosing a target highlights it and does not press the page's own button.
  await page.getByRole('button', { name: 'Add a Blob' }).click();
  const hero = (await page.locator('#hero').boundingBox())!;
  await page.mouse.move(hero.x + 10, hero.y + 10);
  await expect(page.locator('blob-overlay .outline')).toBeVisible();
  await expect(page.getByText('Click to pin your comment here')).toBeVisible();
  await page.mouse.click(hero.x + 10, hero.y + 10);
  expect(await page.evaluate(() => (window as any).heroClicks ?? 0)).toBe(0);
  await expect(page).toHaveTitle('Studio — Example website');

  // An empty or whitespace-only comment is refused.
  await expect(composer(page)).toContainText('Only you · Guest');
  await page.getByRole('button', { name: 'Post comment' }).click();
  await expect(composer(page)).toContainText('Write a comment first.');
  await page.getByRole('textbox', { name: 'Comment' }).fill('   ');
  await page.getByRole('button', { name: 'Post comment' }).click();
  await expect(composer(page)).toContainText('Write a comment first.');
  expect(await threads(driver, page)).toHaveLength(0);

  await page.getByRole('textbox', { name: 'Comment' }).fill('Could we give this button more room?');
  await expect(composer(page)).toContainText('Draft kept in this browser');
  await page.getByRole('button', { name: 'Post comment' }).click();
  // The card stays open and shows the saved comment; a pin appears on the button.
  await expect(tag(page).locator('.tag-comment')).toHaveCount(1);
  await expect(tag(page)).toContainText('Could we give this button more room?');
  await expect(pins(page)).toHaveCount(1);
  expect(await pinGap(page, '#hero')).toBeLessThan(3);

  // After a reload the pin is back and opens the same conversation on the page.
  await driver.reload(page);
  await expect(pins(page)).toHaveCount(1);
  await pins(page).click();
  await expect(tag(page)).toContainText('Pinned to Button “Explore our work”');
  await expect(tag(page)).toContainText('Could we give this button more room?');
  await expect(tag(page)).toContainText('Just now');

  // Add a second comment, then reply to the first one.
  await page.getByRole('textbox', { name: 'Comment' }).fill('Looks better already.');
  await page.getByRole('textbox', { name: 'Comment' }).press('Enter');
  await expect(tag(page).locator('.tag-comment')).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'Comment' })).toHaveValue('');
  await tag(page).locator('.tag-comment').first().hover();
  await page.getByRole('button', { name: 'Reply', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Comment' }).fill('Agreed.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(tag(page)).toContainText('1 reply');
  await expect(tag(page).locator('.tag-replies .tag-comment')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: 'Comment' })).toBeInViewport();

  // The same conversation, in the drawer.
  await page.keyboard.press('Escape');
  await expect(tag(page)).toBeHidden();
  await blob(page).click();
  await page.getByRole('button', { name: /Agreed\./ }).click();
  await expect(drawer(page)).toContainText('Could we give this button more room?');
  await expect(drawer(page)).toContainText('Studio — Example website');
  await expect(drawer(page).locator('.message')).toHaveCount(3);

  // Resolve: the pin goes, the conversation stays and is listed under Resolved.
  const resolve = drawer(page).getByRole('button', { name: 'Resolve', exact: true });
  const offsets = await resolve.evaluate(button => {
    const center = (el: Element) => {
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const control = center(button);
    const icon = center(button.querySelector('svg')!);
    const title = center(button.closest('.thread-heading')!.querySelector('h1')!);
    return [icon.x - control.x, icon.y - control.y, title.y - control.y];
  });
  for (const offset of offsets) expect(Math.abs(offset)).toBeLessThan(0.5);
  await resolve.click();
  await expect(drawer(page)).toContainText('Resolved by you');
  const reopen = drawer(page).getByRole('button', { name: 'Reopen thread' });
  await expect(reopen).toHaveAttribute('aria-pressed', 'true');
  await reopen.press('Enter');
  await expect(drawer(page).getByRole('button', { name: 'Send reply' })).toBeDisabled();
  await drawer(page).getByRole('button', { name: 'Resolve', exact: true }).press('Enter');
  await expect(drawer(page)).toContainText('Resolved by you');
  await expect(pins(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to activity' }).click();
  await page.getByRole('button', { name: /^Resolved/ }).click();
  await expect(drawer(page)).toContainText('Completed conversations stay here until you reopen them.');
  await expect(drawer(page)).toContainText('Agreed.');

  // Reopen: it returns with every message.
  await page.getByRole('button', { name: /^Reopen conversation/ }).click();
  await expect(drawer(page)).toContainText('No resolved conversations');
  await expect(pins(page)).toHaveCount(1);
  const [thread] = await threads(driver, page);
  expect(thread).toMatchObject({ status: 'open', pageKey: `${ORIGIN}/`, number: 1 });
  expect(thread.messages).toHaveLength(3);
  expect(thread.messages[2].replyTo).toBe(thread.messages[0].id);
});

test('pages on the same website stay separate, and History groups them', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#hero', 'Home page comment');
  await driver.open(page, '/pricing.html');
  await expect(pins(page)).toHaveCount(0);
  await comment(page, '#buy', 'Pricing page comment');
  await expect(pins(page)).toHaveCount(1);

  await blob(page).click();
  await expect(drawer(page).getByLabel('This page')).toContainText('Pricing page comment');
  await expect(drawer(page).getByLabel('This page')).not.toContainText('Home page comment');
  await expect(drawer(page).getByLabel(/^Other pages on/)).toContainText('Home page comment');

  await page.getByRole('button', { name: 'History' }).click();
  const site = drawer(page).locator('.history-site > details');
  await expect(site).not.toHaveAttribute('open', '');
  await site.locator(':scope > summary').click();
  await expect(site.locator('.history-page > summary')).toHaveCount(2);
  await expect(drawer(page)).toContainText(`${HOST} · 2 conversations · Current website`);
  await expect(drawer(page)).toContainText('Pricing — Example website · /pricing.html');
  await expect(drawer(page)).toContainText('Studio — Example website · /');
  expect((await threads(driver, page)).map((t) => t.pageKey).sort()).toEqual([`${ORIGIN}/`, `${ORIGIN}/pricing.html`]);

  // Back on the home page only its own pin shows.
  await driver.open(page);
  await expect(pins(page)).toHaveCount(1);
  expect(await pinGap(page, '#hero')).toBeLessThan(3);
});

test('History filter floats over the list and Website limits results to the current origin', async ({ page, driver }, testInfo) => {
  test.skip(!HARNESS, 'Seeds a second website in the storage stand-in.');
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#hero', 'Review this heading');
  await page.evaluate(async () => {
    const key = 'blob:data';
    const data = (await chrome.storage.local.get(key))[key];
    const original = Object.values(data.threads)[0] as import('../../lib/types').Thread;
    const origin = 'https://other.example';
    data.threads.other = { ...original, id: 'other', origin, pageKey: origin + '/' };
    await chrome.storage.local.set({ [key]: data });
  });
  await blob(page).click();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const history = drawer(page);
  const sites = history.locator('.history-site');
  await expect(sites).toHaveCount(2);
  const bounds = await sites.first().boundingBox();
  const trigger = history.getByRole('button', { name: 'Filter', exact: true });
  await trigger.click();
  const menu = history.getByRole('menu', { name: 'History filter' });
  await expect(menu.getByRole('menuitemradio')).toHaveText(['All', 'Resolved', 'Website']);
  await expect(menu).toHaveCSS('width', '206px');
  await expect(menu).toHaveCSS('height', '156px');
  await expect(menu.getByRole('menuitemradio').first()).toHaveCSS('font-family', /Blob Inter/);
  expect(await sites.first().boundingBox()).toEqual(bounds);
  await history.getByRole('heading', { name: 'History' }).hover();
  const capture = testInfo.outputPath('history-filter.png');
  await history.screenshot({ path: capture });
  await testInfo.attach('History filter', { path: capture, contentType: 'image/png' });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(sites).toHaveCount(1);
  await expect(sites.first()).toHaveAttribute('aria-label', HOST);
  await history.getByRole('button', { name: 'Website', exact: true }).click();
  await menu.getByRole('menuitemradio', { name: 'Resolved' }).click();
  await expect(history.getByText('No resolved conversations')).toBeVisible();
  await history.getByRole('button', { name: 'Resolved', exact: true }).click();
  await menu.getByRole('menuitemradio', { name: 'All' }).click();
  await expect(sites).toHaveCount(2);
  await trigger.click();
  await history.getByRole('heading', { name: 'History' }).click();
  await expect(menu).toBeHidden();
  await page.setViewportSize({ width: 320, height: 640 });
  await trigger.click();
  const menuBox = (await menu.boundingBox())!;
  const drawerBox = (await history.boundingBox())!;
  expect(menuBox.x).toBeGreaterThanOrEqual(drawerBox.x);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(drawerBox.x + drawerBox.width);
});

test('anchoring: repeated text, moved target, removed target, reattach', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  const second = '.cards section:nth-of-type(2) a';
  await comment(page, second, 'About the second card');
  await comment(page, '#hero', 'About the hero button');
  await driver.reload(page);
  await expect(pins(page)).toHaveCount(2);
  // Three links say "Learn more"; the pin is on the one that was chosen.
  expect(await pinGap(page, second, 0)).toBeLessThan(3);

  // The page moves the button: the pin follows it.
  await page.evaluate(() => document.querySelector('nav')!.append(document.querySelector('#hero')!));
  await expect.poll(() => pinGap(page, '#hero', 1)).toBeLessThan(3);

  // Scrolling keeps the pin on its element.
  await page.evaluate(() => window.scrollTo(0, 120));
  await expect.poll(() => pinGap(page, '#hero', 1)).toBeLessThan(3);
  await page.evaluate(() => window.scrollTo(0, 0));

  // The page removes the button: no pin, but the conversation is kept.
  await page.evaluate(() => document.querySelector('#hero')!.remove());
  await expect(pins(page)).toHaveCount(1);
  await blob(page).click();
  await expect(drawer(page)).toContainText('Location unavailable');
  await page.getByRole('button', { name: /About the hero button/ }).click();
  await expect(drawer(page)).toContainText('Blob can’t find the part this comment was attached to');
  await expect(drawer(page)).toContainText('About the hero button');

  // Reattach to another element. Still one conversation, same number.
  await page.getByRole('button', { name: 'Choose a new location' }).click();
  await clickOnPage(page, '#intro');
  await expect(page.getByText(/^Move this comment to/)).toBeVisible();
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(drawer(page)).toContainText('About the hero button');
  await expect(drawer(page)).not.toContainText('Location unavailable');
  await expect(pins(page)).toHaveCount(2);
  const saved = await threads(driver, page);
  expect(saved).toHaveLength(2);
  expect(saved.find((t) => t.messages[0].body === 'About the hero button')).toMatchObject({ number: 2, anchor: { tag: 'p' } });
});

test('Escape cancels choosing, and the page works normally afterwards', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await page.getByRole('button', { name: 'Add a Blob' }).click();
  await expect(page.locator('blob-overlay .catcher')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('blob-overlay .catcher')).toHaveCount(0);
  await page.locator('#hero').click();
  expect(await page.evaluate(() => (window as any).heroClicks)).toBe(1);

  // Escape also closes the composer without saving, keeping the draft.
  await blob(page).click();
  await pick(page, '#intro');
  await page.getByRole('textbox', { name: 'Comment' }).fill('Unfinished thought');
  await page.keyboard.press('Escape');
  await expect(composer(page)).toBeHidden();
  await expect(pins(page)).toHaveCount(0);
  await blob(page).click();
  await pick(page, '#intro');
  await expect(page.getByRole('textbox', { name: 'Comment' })).toHaveValue('Unfinished thought');
});

/** Presses at one point of the page and drags to another, leaving the button down. */
async function dragBox(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
}

/** A box that just surrounds everything between two elements of the page. */
async function boxAround(page: Page, first: string, last: string) {
  const a = (await page.locator(first).boundingBox())!;
  const b = (await page.locator(last).boundingBox())!;
  return {
    from: { x: Math.min(a.x, b.x) - 10, y: Math.min(a.y, b.y) - 10 },
    to: { x: Math.max(a.x + a.width, b.x + b.width) + 10, y: Math.max(a.y + a.height, b.y + b.height) + 10 },
  };
}

async function startChoosing(page: Page) {
  if (!(await drawer(page).isVisible())) await blob(page).click();
  await page.getByRole('button', { name: 'Add a Blob' }).first().click();
  await expect(page.locator('blob-overlay .catcher')).toBeVisible();
}

test('dragging a box: one comment pinned to several elements', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  const outlines = page.locator('blob-overlay .outline');
  const marquee = page.locator('blob-overlay .marquee');
  const card = (n: number) => `.cards section:nth-of-type(${n})`;

  // Everything the page itself is sent while a box is drawn. Blob's own layer
  // shows up here as its host element, which is left out.
  await page.evaluate(() => {
    const seen: string[] = ((window as any).pageEvents = []);
    for (const type of ['pointerdown', 'mousedown', 'click', 'selectstart', 'dragstart']) {
      document.addEventListener(type, (event) => {
        const target = event.target as Element | null;
        if (target?.localName !== 'blob-overlay') seen.push(`${type} on ${target?.localName}`);
      }, true);
    }
  });
  const pageEvents = () => page.evaluate(() => (window as any).pageEvents as string[]);
  const selection = () => page.evaluate(() => getSelection()?.toString() ?? '');

  // Escape in the middle of a drag, started and ended on the page's own button:
  // choosing stops, nothing is chosen, and the button is not pressed.
  await startChoosing(page);
  const hero = (await page.locator('#hero').boundingBox())!;
  await dragBox(page, { x: hero.x + 10, y: hero.y + 10 }, { x: hero.x + 60, y: hero.y + 30 });
  await expect(marquee).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('blob-overlay .catcher')).toHaveCount(0);
  await expect(marquee).toHaveCount(0);
  await page.mouse.up();
  await expect(composer(page)).toBeHidden();
  expect(await page.evaluate(() => (window as any).heroClicks ?? 0)).toBe(0);
  await expect(page).toHaveTitle('Studio — Example website');

  // A box around the whole row of cards chooses the three cards, not the row.
  await startChoosing(page);
  await page.locator('.cards').scrollIntoViewIfNeeded();
  const row = await boxAround(page, '.cards', '.cards');
  await dragBox(page, row.from, row.to);
  await expect(outlines).toHaveCount(3);
  await expect(page.getByText('3 elements selected')).toBeVisible();

  // Pulling the box back so that it cuts the third card leaves two.
  const two = await boxAround(page, card(1), card(2));
  await page.mouse.move(two.to.x, two.to.y, { steps: 4 });
  await expect(marquee).toBeVisible();
  await expect(outlines).toHaveCount(2);
  await expect(page.getByText('2 elements selected')).toBeVisible();
  await page.mouse.up();

  // The comment card opens for both, with both outlined.
  await expect(composer(page)).toContainText('and 1 more');
  await expect(marquee).toHaveCount(0);
  await expect(outlines).toHaveCount(2);
  // Nothing reached the page: no press, no click, no text selected.
  expect(await pageEvents()).toEqual([]);
  expect(await selection()).toBe('');
  expect(await page.evaluate(() => (window as any).heroClicks ?? 0)).toBe(0);

  await page.getByRole('textbox', { name: 'Comment' }).fill('These two cards');
  await page.getByRole('button', { name: 'Post comment' }).click();
  await expect(tag(page).locator('.tag-comment')).toContainText('These two cards');
  // One numbered pin, on the corner of the first card; both cards outlined while the comment is open.
  await expect(pins(page)).toHaveCount(1);
  expect(await pinGap(page, card(1))).toBeLessThan(3);
  await expect(outlines).toHaveCount(2);
  await page.getByRole('button', { name: 'Close comment', exact: true }).click();
  await expect(outlines).toHaveCount(0);

  const [saved] = await threads(driver, page);
  expect(saved).toMatchObject({ number: 1, anchor: { tag: 'section' }, more: [{ tag: 'section' }] });
  expect(saved.more).toHaveLength(1);
  expect((await driver.stored(page))['blob:data'].version).toBe(5);

  // After a reload the pin is back and opening it outlines both cards again.
  await driver.reload(page);
  await expect(pins(page)).toHaveCount(1);
  await pins(page).click();
  await expect(tag(page)).toContainText('and 1 more');
  await expect(outlines).toHaveCount(2);
  await page.getByRole('button', { name: 'Close comment', exact: true }).click();

  // The page removes the second card: the pin stays on the first, and the drawer says one is missing.
  await page.evaluate(() => document.querySelectorAll('.card')[1]!.remove());
  await expect(pins(page)).toHaveCount(1);
  expect(await pinGap(page, card(1))).toBeLessThan(3);
  await blob(page).click();
  await expect(drawer(page)).toContainText('1 of 2 locations unavailable');
  await page.getByRole('button', { name: /These two cards/ }).click();
  await expect(drawer(page)).toContainText('Blob can’t find some of the parts this comment was attached to');

  // Choosing a new location with a box replaces the whole set. Still one conversation.
  await page.getByRole('button', { name: 'Choose a new location' }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  const top = await boxAround(page, 'main > h1', '#intro');
  await dragBox(page, top.from, top.to);
  await expect(page.getByText('2 elements selected')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByText(/^Move this comment to .* and 1 more\?$/)).toBeVisible();
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(drawer(page)).toContainText('These two cards');
  await expect(drawer(page)).not.toContainText('locations unavailable');
  const moved = await threads(driver, page);
  expect(moved).toHaveLength(1);
  expect(moved[0]).toMatchObject({ number: 1, anchor: { tag: 'h1' }, more: [{ tag: 'p' }] });
});

test('dragging a box: a plain click still chooses one element, and a narrow window works', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  const selection = () => page.evaluate(() => getSelection()?.toString() ?? '');

  // A plain click chooses one element, exactly as before.
  await pick(page, '#hero');
  await expect(composer(page)).toContainText('Pinned to Button “Explore our work”');
  await expect(composer(page)).not.toContainText('more');
  await page.keyboard.press('Escape');

  // On a narrow window the box, its message and the card all stay on screen.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await startChoosing(page);
  const links = await boxAround(page, 'body > nav', 'body > nav');
  await dragBox(page, links.from, links.to);
  // At this width the third link runs off the side of the box, so two are wholly inside it.
  const message = page.getByText('2 elements selected');
  await expect(message).toBeVisible();
  const said = (await message.boundingBox())!;
  expect(said.x).toBeGreaterThanOrEqual(0);
  expect(said.x + said.width).toBeLessThanOrEqual(360);
  await page.mouse.up();
  await expect(composer(page)).toContainText('and 1 more');
  const shown = (await composer(page).boundingBox())!;
  expect(shown.x).toBeGreaterThanOrEqual(0);
  expect(shown.x + shown.width).toBeLessThanOrEqual(360);
  expect(await page.evaluate(() => (window as any).heroClicks ?? 0)).toBe(0);
  expect(await selection()).toBe('');
});

test('keyboard can reach comment actions and Escape dismisses one layer at a time', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#hero', 'Keyboard comment');
  await pins(page).click();
  const card = tag(page);
  await page.mouse.move(1, 1);
  await card.getByRole('button', { name: 'Close comment', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('group', { name: 'Your comment: Keyboard comment' })).toBeFocused();
  await page.keyboard.press('Tab');
  const add = card.getByRole('button', { name: 'Add a reaction' });
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  const palette = card.getByRole('group', { name: 'Reactions' });
  await page.keyboard.press('Tab');
  await expect(palette.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: 'Reply', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
});

test('reactions: add one from the smiley, see it stay, take it back', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#hero', 'Could this be rounder?');
  await pins(page).click();
  await expect(tag(page)).toBeVisible();
  await settled(page);
  const first = tag(page).locator('.tag-comment').first();
  const chip = first.locator('.tag-reaction');
  const stored = async () => (await threads(driver, page))[0]?.messages[0]?.reactions;

  // Pointing at the comment shows the smiley beside Reply (Figma "Comment with emoji hover").
  await expect(first.getByRole('button', { name: 'Add a reaction' })).toBeHidden();
  await first.hover();
  const add = first.getByRole('button', { name: 'Add a reaction' });
  await expect(add).toBeVisible();
  await expect(first.getByRole('button', { name: 'Reply' })).toBeVisible();
  // The smiley sits to the left of Reply, 35px in from the comment's edge.
  const row = await first.evaluate((el) => {
    const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
    return { inset: box('.tag-react__add').left - el.getBoundingClientRect().left, order: box('.tag-react__add').right <= box('.tag-reply-btn').left };
  });
  expect(row).toEqual({ inset: 35, order: true });

  // The smiley offers a fixed set of reactions, in a pill that floats just above it.
  const rowBefore = await first.locator('.tag-comment__actions').boundingBox();
  await add.click();
  const choices = first.getByRole('group', { name: 'Reactions' });
  await expect(choices.getByRole('button')).toHaveCount(6);
  await expect(choices).toHaveText('👍❤️😂😮😢🙏');
  await expect(choices).toHaveCSS('visibility', 'visible');
  await settled(page);
  const [pill, smiley, card] = [(await choices.boundingBox())!, (await add.boundingBox())!, (await tag(page).boundingBox())!];
  expect(Math.round(smiley.y - (pill.y + pill.height))).toBe(8);
  expect(Math.round(smiley.x - pill.x)).toBe(8);
  // It sits over the card without being cut off, and takes no room in the row.
  expect(pill.y).toBeGreaterThan(card.y);
  expect(pill.x + pill.width).toBeLessThan(card.x + card.width);
  expect(await first.locator('.tag-comment__actions').boundingBox()).toEqual(rowBefore);
  const topmost = await choices.getByRole('button', { name: 'Thanks' }).evaluate((button) => {
    const box = button.getBoundingClientRect();
    const root = button.getRootNode() as ShadowRoot;
    return root.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === button;
  });
  expect(topmost).toBe(true);
  await choices.getByRole('button', { name: 'Thumbs up' }).click();
  await expect(choices).toHaveCount(0);
  await expect(chip).toHaveText('👍1');
  expect(await stored()).toEqual(['👍']);
  // The chip looks like the one in the design: grey pill, fully rounded.
  expect(await chip.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderRadius])).toEqual(['rgb(233, 234, 236)', '30px']);

  // A second one; they keep a fixed order whatever order they were added in.
  await add.click();
  await choices.getByRole('button', { name: 'Heart' }).click();
  await expect(chip).toHaveCount(2);
  expect(await stored()).toEqual(['👍', '❤️']);

  // Opening the choices again marks the ones already given; clicking elsewhere puts them away.
  await add.click();
  await expect(choices.getByRole('button', { name: 'Heart' })).toHaveAttribute('aria-pressed', 'true');
  await expect(choices.getByRole('button', { name: 'Sad' })).toHaveAttribute('aria-pressed', 'false');
  await tag(page).getByRole('textbox', { name: 'Comment' }).click();
  await expect(choices).toHaveCount(0);

  // Away from the comment the reactions stay in view and Reply steps back.
  await page.mouse.move(5, 5);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await expect(tag(page)).toBeVisible();
  await expect(chip.first()).toBeVisible();
  await expect(first.getByRole('button', { name: 'Reply' })).toBeHidden();

  // They are saved: still there after a reload.
  await driver.reload(page);
  await pins(page).click();
  await expect(chip).toHaveCount(2);

  // Pressing a chip takes that reaction back. Wait for the count first: for an
  // instant after the press both pills are still on screen, and a check of one
  // pill's text fails outright when it finds two instead of waiting.
  await chip.first().click();
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveText('❤️1');
  expect(await stored()).toEqual(['❤️']);
  await chip.click();
  await expect(chip).toHaveCount(0);
  expect(await stored()).toBeUndefined();

  // A failed save says so and shows nothing that was not saved.
  await driver.failWrites(page, true);
  await first.hover();
  await add.click();
  await choices.getByRole('button', { name: 'Thanks' }).click();
  await expect(first.getByRole('alert')).toContainText('Couldn’t save that reaction');
  await expect(chip).toHaveCount(0);
  await driver.failWrites(page, false);
});

test('the page can still be scrolled while choosing where to comment',async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await page.getByRole('button', { name: 'Add a Blob' }).click();
  await expect(page.locator('blob-overlay .catcher')).toBeVisible();

  // An ordinary page: the wheel scrolls the document.
  await page.evaluate(() => {
    document.body.style.minHeight = '3000px';
  });
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await page.mouse.wheel(0, -400);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  // A page that scrolls inside its own panel, as many web apps do: the wheel scrolls
  // the panel under the pointer, and nothing in it is activated.
  await page.evaluate(() => {
    document.body.style.minHeight = '';
    const panel = document.createElement('div');
    panel.id = 'panel';
    panel.style.cssText = 'position:fixed;inset:0 50% 0 0;overflow:auto;background:#fff;';
    panel.innerHTML = '<button id="panel-button" style="margin:20px">In the panel</button><div style="height:3000px"></div><p id="deep">Far down</p>';
    panel.querySelector('button')!.addEventListener('click', () => ((window as any).panelClicks = ((window as any).panelClicks ?? 0) + 1));
    document.body.append(panel);
  });
  await page.mouse.move(200, 300);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(() => document.getElementById('panel')!.scrollTop)).toBe(500);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  // The highlight follows what is now under the pointer, and choosing still works after scrolling.
  await page.mouse.wheel(0, 5000);
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('deep')!.getBoundingClientRect().top))).toBeLessThan(832);
  await page.locator('#deep').scrollIntoViewIfNeeded();
  const deep = (await page.locator('#deep').boundingBox())!;
  await page.mouse.click(deep.x + 10, deep.y + deep.height / 2);
  await expect(page.getByRole('textbox', { name: 'Comment' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).panelClicks ?? 0)).toBe(0);
});

test('a failed save keeps the draft, says so, and a retry saves once',async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await pick(page, '#hero');
  await page.getByRole('textbox', { name: 'Comment' }).fill('Please keep this text');

  await driver.failWrites(page, true);
  await page.getByRole('button', { name: 'Post comment' }).click();
  await expect(composer(page)).toContainText('Couldn’t save. Draft kept here.');
  await expect(page.getByRole('textbox', { name: 'Comment' })).toHaveValue('Please keep this text');
  await expect(pins(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(composer(page)).toContainText('Couldn’t save. Draft kept here.');
  expect(await threads(driver, page)).toHaveLength(0);

  await driver.failWrites(page, false);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(tag(page).locator('.tag-comment')).toHaveCount(1);
  await expect(pins(page)).toHaveCount(1);
  const saved = await threads(driver, page);
  expect(saved).toHaveLength(1);
  expect(saved[0].messages).toHaveLength(1);
});

test('nothing typed into the page is stored', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#password', 'This field needs a label');
  await comment(page, 'textarea[name=notes]', 'Too small');
  const stored = JSON.stringify(await driver.stored(page));
  expect(stored).toContain('This field needs a label');
  expect(stored).not.toMatch(/hunter2|do-not-store|person@example\.com/);
  await driver.reload(page);
  await expect(pins(page)).toHaveCount(2);
});

test('single-page app navigation: no stale pins, one overlay', async ({ page, driver }) => {
  await driver.open(page, '/spa');
  await continueAsGuest(page);
  await comment(page, '#compose', 'Inbox comment');
  await expect(pins(page)).toHaveCount(1);

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.locator('#save')).toBeVisible();
  await expect(pins(page)).toHaveCount(0);
  await expect(page.locator('blob-overlay')).toHaveCount(1);
  await comment(page, '#save', 'Settings comment');
  await expect(pins(page)).toHaveCount(1);
  expect(await pinGap(page, '#save')).toBeLessThan(3);

  await page.goBack();
  await expect(page.locator('#compose')).toBeVisible();
  await expect(pins(page)).toHaveCount(1);
  await expect.poll(() => pinGap(page, '#compose')).toBeLessThan(3);
  await expect(page.locator('blob-overlay')).toHaveCount(1);
});

test('the Blob tab: docked to an edge, slides out, click opens, drag moves, position is remembered', async ({ page, driver }) => {
  await driver.open(page);
  const tab = blob(page);
  const width = page.viewportSize()!.width;
  const box = async () => (await tab.boundingBox())!;
  /** How far the tab pokes past the outer edge of its slot, where it is cut off. */
  const tuckedBy = async () => {
    const slot = (await page.locator('blob-overlay .edge-slot').boundingBox())!;
    const b = await box();
    return b.x + b.width - (slot.x + slot.width);
  };

  // Docked to the right edge. Once it has said hello it tucks away, still peeking.
  await expect(tab).toHaveAttribute('data-side', 'right');
  await expect(tab).not.toHaveClass(/edge-tab--out/, { timeout: 8000 });
  await expect.poll(tuckedBy).toBeGreaterThan(10);
  expect((await box()).x).toBeLessThan(width - 20);

  // It slides fully out when the pointer comes near.
  await page.mouse.move(width - 70, (await box()).y + 48);
  await expect(tab).toHaveClass(/edge-tab--out/);
  await expect.poll(tuckedBy).toBeLessThan(1);

  // Dragging moves it along the edge, and a drag is not a click.
  const out = await box();
  await page.mouse.move(out.x + out.width / 2, out.y + out.height / 2);
  await page.mouse.down();
  await page.mouse.move(out.x + out.width / 2 - 8, out.y + out.height / 2 - 250, { steps: 8 });
  await page.mouse.up();
  await expect(drawer(page)).toBeHidden();
  const moved = await box();
  expect(Math.abs(moved.y - (out.y - 250))).toBeLessThan(3);
  await expect(tab).toHaveAttribute('data-side', 'right');

  // Dragging it across the page docks it to the other edge.
  await page.mouse.move(moved.x + moved.width / 2, moved.y + moved.height / 2);
  await page.mouse.down();
  await page.mouse.move(80, moved.y + moved.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(tab).toHaveAttribute('data-side', 'left');
  await expect.poll(async () => Math.abs((await box()).x)).toBeLessThan(2);

  // The edge and height are remembered.
  await driver.reload(page);
  await expect(tab).toHaveAttribute('data-side', 'left');
  await expect.poll(async () => Math.abs((await box()).y - moved.y)).toBeLessThan(3);

  // In a small window it still fits, and keyboard focus brings it fully into view.
  await page.setViewportSize({ width: 420, height: 380 });
  await tab.focus();
  await expect(tab).toBeInViewport({ ratio: 1 });

  // Keyboard: Enter opens, Escape closes and returns focus to the tab.
  await page.keyboard.press('Enter');
  await expect(drawer(page)).toBeVisible();
  await expect(drawer(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toBeHidden();
  await expect(tab).toBeFocused();
});

test('the website card shows the site’s own icon, or its initial when there is none', async ({ page, driver }) => {
  // This page declares an icon.
  await driver.open(page, '/pricing.html');
  await continueAsGuest(page);
  await expect(drawer(page).locator('.site__tile img')).toHaveAttribute('src', `${ORIGIN}/site-icon.png`);
  await expect.poll(() => imageLoaded(page, 'blob-overlay .drawer .site__tile img')).toBe(true);
  // This one does not, and the website has no default icon either.
  await driver.open(page);
  await blob(page).click();
  await expect(drawer(page).locator('.site__tile')).toHaveText('1');
  await expect(drawer(page).locator('.site__tile img')).toHaveCount(0);
});

test('collapsed navigation: pointing at an item shows its name in a pill under the bar', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await page.getByRole('button', { name: 'Add a Blob' }).click();
  const nav = page.getByRole('navigation', { name: 'Comment tools' });
  const resolved = nav.getByRole('button', { name: 'Resolved conversations' });
  const guest = nav.getByRole('button', { name: 'Guest profile' });
  const signIn = nav.getByRole('button', { name: 'Sign in', exact: true });
  const size = async () => {
    const box = (await nav.boundingBox())!;
    return [Math.round(box.width), Math.round(box.height)];
  };
  await expect.poll(size).toEqual([319, 48]);
  await guest.focus();
  await page.keyboard.press('Enter');
  await expect(signIn).toBeDisabled();
  await expect.poll(size).toEqual([395, 48]);
  await page.keyboard.press('Escape');
  await expect(signIn).toHaveCount(0);
  await expect(guest).toBeFocused();
  const pill = resolved.locator('.nav-tip');
  await expect(pill).toBeHidden();

  await resolved.hover();
  await expect(pill).toBeVisible();
  await expect(pill).toHaveText('Resolved');
  // As in Figma: 32px tall, 5px under the bar, centred on the item, and fully on screen.
  const [bar, item, tip] = [(await nav.boundingBox())!, (await resolved.boundingBox())!, (await pill.boundingBox())!];
  expect(Math.round(tip.height)).toBe(32);
  expect(Math.round(tip.y - (bar.y + bar.height))).toBe(5);
  expect(Math.abs(tip.x + tip.width / 2 - (item.x + item.width / 2))).toBeLessThan(1.5);
  await expect(pill).toBeInViewport({ ratio: 1 });

  // An item that cannot be used yet says so.
  const inbox = nav.getByRole('button', { name: 'Inbox unavailable for guests' });
  await inbox.hover();
  await expect(inbox.locator('.nav-tip')).toBeVisible();
  await expect(pill).toBeHidden();

  // Expanded, the names are written out, so there are no pills.
  await nav.getByRole('button', { name: 'Expand tools' }).click();
  await resolved.hover();
  await expect(inbox).toHaveText('Inbox');
  await expect(nav.locator('.nav-tip')).toHaveCount(0);

  // Collapsed again, reaching an item with the keyboard shows its pill too.
  await nav.getByRole('button', { name: 'Collapse tools' }).click();
  await page.mouse.move(5, 5);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(guest).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(resolved).toBeFocused();
  await expect(pill).toBeVisible();
});

test('the Blob tab keeps clear of scrollbars', async ({ page, driver }) => {
  const slotRight = async () => {
    const box = (await page.locator('blob-overlay .edge-slot').boundingBox())!;
    return page.viewportSize()!.width - (box.x + box.width);
  };
  // A page with nothing to scroll: flush against the edge.
  await driver.open(page, '/demo.html');
  expect(await slotRight()).toBeLessThan(1);
  // A page that scrolls: room is left for the scrollbar, and the tucked part is cut off there.
  await driver.open(page, '/');
  await expect.poll(slotRight).toBeGreaterThan(8);
  expect(await page.locator('blob-overlay .edge-slot').evaluate((el) => getComputedStyle(el).clipPath)).toContain('inset');
});

test('motion: things fade out when closed, give when pressed, greet once, and calm down on request', async ({ page, driver }) => {
  await driver.open(page);
  const tab = blob(page);
  // The first appearance on a page is a greeting: the tab is fully out for a moment.
  await expect(tab).toHaveClass(/edge-tab--out/);

  await tab.click();
  await expect(drawer(page)).toBeVisible();
  await settled(page);
  // Watch what happens to the drawer when it is closed.
  await page.evaluate(() => {
    const root = document.querySelector('blob-overlay')!.shadowRoot!;
    const seen = { lingered: false, inert: false, hiddenFromReaders: false, fades: '', tabBack: false };
    (window as any).__leaving = seen;
    new MutationObserver(() => {
      const wrapper = root.querySelector('[data-leaving]');
      const leavingDrawer = wrapper?.querySelector(':scope > .drawer');
      if (!wrapper || !leavingDrawer) return;
      seen.lingered = true;
      seen.inert = (wrapper as HTMLElement).inert;
      seen.hiddenFromReaders = wrapper.getAttribute('aria-hidden') === 'true';
      seen.fades = getComputedStyle(leavingDrawer).transitionProperty;
      seen.tabBack = !!root.querySelector('.blob');
    }).observe(root, { subtree: true, childList: true, attributes: true });
  });
  await drawer(page).getByRole('button', { name: 'Close Blob' }).click();
  // To a person it is gone at once and the tab is back...
  await expect(drawer(page)).toHaveCount(0);
  await expect(tab).toBeVisible();
  // ...while the old drawer fades for a moment, out of reach, and is then really removed.
  await expect(page.locator('blob-overlay .drawer')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__leaving)).toEqual({
    lingered: true,
    inert: true,
    hiddenFromReaders: true,
    fades: 'opacity, transform',
    tabBack: true,
  });
  // Closing hands keyboard focus back to the tab.
  await expect(tab).toBeFocused();

  // Pressing gives a little: the button shrinks slightly while held.
  await tab.click();
  await continueFromWelcome(page);
  const add = page.getByRole('button', { name: 'Add a Blob' });
  const box = (await add.boundingBox())!;
  const scale = () => add.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  expect(await scale()).toBe(1);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(scale).toBeCloseTo(0.97, 2);
  await page.mouse.up();
  await expect(page.locator('blob-overlay .catcher')).toBeVisible();

  // The tab is back while choosing, without greeting a second time: the pointer
  // is nowhere near it and it does not have focus, so it stays tucked.
  await page.mouse.move(300, 300);
  await expect(tab).toBeVisible();
  await expect(tab).not.toHaveClass(/edge-tab--out/);
  await page.keyboard.press('Escape');

  // For people who ask for less motion: fades stay, movement goes.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await comment(page, '#hero', 'A calm comment');
  await pins(page).click();
  await expect(tag(page)).toBeVisible();
  const moves = (target: ReturnType<typeof tag>) => target.evaluate((el) => getComputedStyle(el).transitionProperty);
  // The card and the drawer fade in and out but do not slide or grow; the tab does not slide.
  expect(await moves(tag(page))).toContain('opacity');
  expect(await moves(tag(page))).not.toContain('transform');
  expect(await moves(tab)).not.toContain('transform');
  await page.keyboard.press('Escape');
  await expect(tag(page)).toHaveCount(0);
  await tab.click();
  const close = drawer(page).getByRole('button', { name: 'Close Blob' });
  expect(await moves(drawer(page))).toContain('opacity');
  expect(await moves(drawer(page))).not.toContain('transform');
  // The close corner still fades to red.
  expect(await moves(close)).toContain('background-color');
});

test('motion: arrivals can be interrupted, grow from where they belong, and keyboard and labels do not dawdle', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  const tab = blob(page);
  const style = (target: ReturnType<typeof tag>, property: string) => target.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);

  // Arrivals are transitions, not fixed animations: closing part-way through an
  // opening turns it around from wherever it had got to.
  await expect(drawer(page)).toBeVisible();
  expect(await style(drawer(page), 'animation-name')).toBe('none');
  expect(await style(drawer(page), 'transition-property')).toBe('opacity, transform');

  // The card grows out of the element it is pinned to: here it sits below the
  // button, so its origin is on its top edge, under the button's centre.
  await comment(page, '#hero', 'Grows from the button');
  await pins(page).click();
  await expect(tag(page)).toBeVisible();
  await settled(page);
  expect(await style(tag(page), 'animation-name')).toBe('none');
  const hero = (await page.locator('#hero').boundingBox())!;
  const card = (await tag(page).boundingBox())!;
  const origin = (await style(tag(page), 'transform-origin')).split(' ').map(parseFloat);
  expect(card.y).toBeGreaterThan(hero.y + hero.height);
  expect(origin[0]).toBeCloseTo(hero.x + hero.width / 2 - card.x, 0);
  expect(origin[1]).toBe(0);

  // The reaction choices grow out of the smiley, and start barely smaller.
  const first = tag(page).locator('.tag-comment').first();
  await first.hover();
  const smiley = first.getByRole('button', { name: 'Add a reaction' });
  await smiley.click();
  const choices = first.getByRole('group', { name: 'Reactions' });
  await expect(choices).toHaveCSS('visibility', 'visible');
  await settled(page);
  const [pill, from] = [(await choices.boundingBox())!, (await smiley.boundingBox())!];
  const pillOrigin = (await style(choices, 'transform-origin')).split(' ').map(parseFloat);
  expect(pillOrigin[0]).toBeCloseTo(from.x + from.width / 2 - pill.x, 0);
  expect(pillOrigin[1]).toBeCloseTo(pill.height, 0); // its bottom edge: it opened above the smiley
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(tag(page)).toHaveCount(0);

  // Reached with the keyboard, the tab is simply there: no slide. It tucks away
  // quicker than it comes out.
  await page.mouse.move(300, 300);
  await expect(tab).not.toHaveClass(/edge-tab--out/, { timeout: 8000 });
  expect(await style(tab, 'transition-duration')).toBe('0.17s, 0.12s');
  await page.keyboard.press('Tab');
  await tab.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(tab).toBeFocused();
  expect(await style(tab, 'transition-duration')).toBe('0s, 0.12s');

  // Navigation labels: the first waits a moment, the rest are immediate.
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Add a Blob' }).click();
  const nav = page.getByRole('navigation', { name: 'Comment tools' });
  const resolved = nav.getByRole('button', { name: 'Resolved conversations' });
  const label = resolved.locator('.nav-tip');
  await resolved.hover();
  expect(await style(label, 'transition-delay')).toContain('0.3s');
  await expect(label).toBeVisible();
  await expect(nav).toHaveClass(/guest-nav--warm/);
  expect(await style(label, 'transition-duration')).toBe('0s');
  // Leaving the bar cools it down again.
  await page.mouse.move(300, 300);
  await expect(nav).not.toHaveClass(/guest-nav--warm/);
  await expect(label).toBeHidden();
});

test('closing the drawer: the close corner turns red when pointed at or focused', async ({ page, driver }) => {
  await driver.open(page);
  await blob(page).click();
  const close = drawer(page).getByRole('button', { name: 'Close Blob' });
  const look = () =>
    close.evaluate((button) => ({
      background: getComputedStyle(button).backgroundColor,
      cross: getComputedStyle(button.querySelector('svg path')!).stroke,
    }));
  const red = { background: 'rgb(255, 82, 82)', cross: 'rgb(255, 255, 255)' };

  // At rest it is as quiet as the rest of the header.
  expect(await look()).toEqual({ background: 'rgba(0, 0, 0, 0)', cross: 'rgb(103, 106, 121)' });
  // Pointed at: red corner, white cross (Figma "Main/welcome/close").
  await close.hover();
  await expect.poll(look).toEqual(red);
  await page.mouse.move(10, 10);
  await expect.poll(look).not.toEqual(red);
  // Reached with the keyboard: the same warning.
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await expect.poll(look).toEqual(red);

  await page.keyboard.press('Enter');
  await expect(drawer(page)).toBeHidden();
});

test('the page’s styles do not leak into Blob',async ({ page, driver }) => {
  await driver.open(page);
  await blob(page).click();
  const title = page.locator('blob-overlay .welcome__title');
  const style = await title.evaluate((el) => {
    const s = getComputedStyle(el);
    return { font: s.fontFamily, color: s.color, transform: s.textTransform, spacing: s.letterSpacing, align: s.textAlign, border: s.borderTopStyle, size: s.fontSize };
  });
  expect(style.font).toContain('Blob Geist');
  expect(style.font).not.toContain('Comic Sans');
  expect(style).toMatchObject({ color: 'rgb(38, 39, 44)', transform: 'none', align: 'center', border: 'none', size: '20px' });
  expect(style.spacing).not.toBe('3px');
  // And Blob changes nothing about the page's own elements.
  expect(await page.locator('#intro').evaluate((el) => getComputedStyle(el).textTransform)).toBe('uppercase');
});

test('deleting asks first, then removes the conversation and its replies', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#hero', 'Delete me');
  await pins(page).click();
  await page.getByRole('textbox', { name: 'Comment' }).fill('A reply');
  await page.getByRole('button', { name: 'Add comment' }).click();
  await expect(tag(page).locator('.tag-comment')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await blob(page).click();
  await page.getByRole('button', { name: /A reply/ }).click();
  await expect(drawer(page).locator('.message')).toHaveCount(2);

  await page.setViewportSize({ width: 320, height: 740 });
  // A website can force its own font on everything, and that reaches Blob's
  // text. A wide one must not push the menu out of the drawer: this is wider
  // than the fonts CI's Linux machine falls back to, where the menu once ran
  // off the side.
  await page.addStyleTag({ content: '* { font-family: "Courier New", monospace !important; letter-spacing: 5px !important; }' });
  const more = drawer(page).getByRole('button', { name: 'More actions' });
  await more.press('ArrowDown');
  const deleteItem = drawer(page).getByRole('menuitem', { name: 'Delete conversation…' });
  await expect(deleteItem).toBeFocused();
  await expect(deleteItem).toBeInViewport({ ratio: 1 });
  await deleteItem.press('Escape');
  await expect(more).toBeFocused();
  await expect(deleteItem).toHaveCount(0);
  await drawer(page).getByRole('button', { name: 'More actions' }).click();
  await drawer(page).getByRole('menuitem', { name: 'Delete conversation…' }).click();
  await expect(drawer(page)).toContainText('This removes the comment and its 1 reply from this device.');
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await threads(driver, page)).toHaveLength(1);

  await drawer(page).getByRole('button', { name: 'More actions' }).click();
  await drawer(page).getByRole('menuitem', { name: 'Delete conversation…' }).click();
  await page.getByRole('button', { name: 'Delete conversation' }).click();
  await expect(drawer(page)).toContainText('No Blobs on this website yet');
  await expect(pins(page)).toHaveCount(0);
  expect(await threads(driver, page)).toHaveLength(0);
});

test('losing site access removes Blob from the page but keeps the comments', async ({ page, driver }) => {
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#hero', 'Keep me');
  // What the background does when Chrome reports the permission was removed.
  await driver.revokeSite(page);
  await expect(page.locator('blob-overlay')).toHaveCount(0);
  expect(await page.evaluate(() => [...document.fonts].filter((f) => f.family.includes('Blob')).length)).toBe(0);
  expect(await threads(driver, page)).toHaveLength(1);
  // The page is fully usable again.
  await page.locator('#hero').click();
  expect(await page.evaluate(() => (window as any).heroClicks)).toBe(1);
});

test('the popup explains pages Blob cannot run on', async ({ page, context }) => {
  test.skip(HARNESS, 'Needs the real extension.');
  const id = new URL(context.serviceWorkers()[0]!.url()).host;
  await page.goto(`chrome-extension://${id}/popup.html`);
  // A fresh install: the popup welcomes you first, wherever it is opened.
  await expect(page.getByRole('heading', { name: 'Leave a thought right where it belongs.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  await page.getByRole('button', { name: 'Continue as a Guest' }).click();
  await expect(page.getByRole('heading', { name: 'Blob can’t run on this page' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use Blob on this page' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Login' })).toBeDisabled();
  await expect(page.locator('blob-overlay')).toHaveCount(0);
});

/* ---------- The toolbar popup, with stand-ins for chrome.tabs and chrome.permissions ---------- */

/** Tells the stand-in what tab the popup was opened on and how Chrome's prompt will answer. */
const popupSetup = (page: Page, settings: Record<string, unknown>) =>
  page.addInitScript((given) => Object.assign((globalThis as any).__blobHarness, given), settings);
const popupRequests = (page: Page) => page.evaluate(() => (globalThis as any).__blobHarness.requests as { type: string }[]);
/** Nothing in the popup's card is cut off, and its three parts do not overlap. */
async function expectPopupFits(page: Page) {
  const boxes = await page.evaluate(() => {
    const rect = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    };
    const card = document.querySelector('.card')!;
    const hero = document.querySelector('.hero')!;
    const content = [...hero.children].map((child) => child.getBoundingClientRect()).filter((r) => r.height > 0);
    return {
      card: rect('.card')!,
      top: rect('.card__top')!,
      recent: rect('.recent'),
      heroContent: { top: Math.min(...content.map((r) => r.top)), bottom: Math.max(...content.map((r) => r.bottom)) },
      clipped: card.scrollHeight > card.clientHeight + 1,
    };
  });
  expect(boxes.clipped).toBe(false);
  expect(boxes.heroContent.top).toBeGreaterThanOrEqual(boxes.top.bottom);
  // At least 12px of air above the recent list.
  expect(boxes.heroContent.bottom).toBeLessThanOrEqual(boxes.recent ? boxes.recent.top - 11.5 : boxes.card.bottom);
}

const wise = { id: 7, url: 'https://www.wise.com/pricing?token=SECRET', title: 'Wise: The International account', favIconUrl: `${ORIGIN}/site-icon.png` };
const welcomeHeading = (page: Page) => page.getByRole('heading', { name: 'Leave a thought right where it belongs.' });
/** Opens the popup for the first time and gets past its welcome screen, leaving a freshly loaded popup. */
async function openPopupAsGuest(page: Page) {
  await page.goto('/popup.html');
  await page.getByRole('button', { name: 'Continue as a Guest' }).click();
  await expect(welcomeHeading(page)).toHaveCount(0);
  await page.reload();
}
/** True once an image has actually loaded and has something to show. */
const imageLoaded = (page: Page, selector: string) =>
  page.locator(selector).evaluate((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0);

test('popup: the first time, it welcomes you and lets you continue as a guest', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses the stand-in for chrome.tabs and chrome.permissions.');
  await popupSetup(page, { tab: wise });
  await page.setViewportSize({ width: 450, height: 500 });
  await page.goto('/popup.html');

  // The welcome screen, and nothing that assumes a choice has been made.
  await expect(welcomeHeading(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use Blob on this page' })).toHaveCount(0);
  await expect(page.locator('.chip')).toHaveCount(0);
  // Signing in is in the design but not built: shown, and switched off.
  const signIn = page.getByRole('button', { name: 'Sign in' });
  await expect(signIn).toBeDisabled();
  await expect(signIn).toHaveAttribute('title', 'Signing in isn’t available yet');
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([450, 500]);
  // Sizes from the Figma frame "Main/welcome": 268px buttons, 12px apart, 16px under the text.
  const layout = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const [card, welcome, intro, actions] = [box('.card'), box('.welcome'), box('.welcome__intro'), box('.welcome__actions')];
    const buttons = [...document.querySelectorAll('.welcome__actions button')].map((button) => button.getBoundingClientRect());
    return {
      offCentre: Math.abs((welcome.top + welcome.bottom) / 2 - (card.top + card.bottom) / 2),
      introToActions: actions.top - intro.bottom,
      buttonWidths: buttons.map((b) => b.width),
      buttonHeights: buttons.map((b) => b.height),
      betweenButtons: buttons[1]!.top - buttons[0]!.bottom,
    };
  });
  expect(layout.offCentre).toBeLessThan(1);
  expect(layout).toMatchObject({ introToActions: 16, buttonWidths: [268, 268], buttonHeights: [36, 36], betweenButtons: 12 });

  // Continuing as a guest is remembered, and the popup becomes the usual one.
  await page.getByRole('button', { name: 'Continue as a Guest' }).click();
  await expect(page.getByRole('heading', { name: 'No Blobs on this website yet' })).toBeVisible();
  await expect(page.locator('.chip')).toContainText('Guest');
  expect(await popupRequests(page)).toContainEqual({ type: 'settings/set', settings: { onboarded: true } });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Use Blob on this page' })).toBeVisible();
  await expect(welcomeHeading(page)).toHaveCount(0);

  // The drawer on the page does not ask again.
  await driver.open(page);
  await blob(page).click();
  await expect(drawer(page).getByText('No Blobs on this website yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue as a Guest' })).toHaveCount(0);
});

test('popup: guest layout, recent websites, and using Blob on the page', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses the stand-in for chrome.tabs and chrome.permissions.');
  // One saved comment, so there is a website to list.
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#hero', 'Saved before opening the popup');

  await popupSetup(page, { tab: wise });
  await page.setViewportSize({ width: 450, height: 500 });
  await page.goto('/popup.html');
  await expect(page.getByRole('heading', { name: 'No Blobs on this website yet' })).toBeVisible();
  await expect(page.locator('.site')).toContainText('Wise: The International account');
  await expect(page.locator('.site')).toContainText('https://www.wise.com');
  // The website's own icon, from the address Chrome supplies for the tab.
  await expect.poll(() => imageLoaded(page, '.site__tile img')).toBe(true);
  await expect(page.locator('body')).not.toContainText('SECRET');
  await expect(page.locator('.chip')).toContainText('Guest');
  // Signing in is in the design but not built: shown, and switched off.
  await expect(page.getByRole('button', { name: 'Login' })).toBeDisabled();
  // The popup is 450 x 500 and everything fits without scrolling or overlapping.
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([450, 500]);
  await expectPopupFits(page);
  // Margins from the 450 x 500 Figma frame: 10px at the sides, 8px above and below, 8px between card and footer.
  const frame = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const [card, footer] = [box('.card'), box('.footer')];
    return { left: card.left, top: card.top, right: 450 - card.right, cardHeight: card.height, gap: footer.top - card.bottom, footerHeight: footer.height, below: 500 - footer.bottom };
  });
  expect(frame).toEqual({ left: 10, top: 8, right: 10, cardHeight: 446, gap: 8, footerHeight: 30, below: 8 });
  // The message is centred in the card, and Recent websites sits 18px above the card's edge.
  const placed = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const [card, hero, recent] = [box('.card'), box('.hero'), box('.recent')];
    return { offCentre: Math.abs((hero.top + hero.bottom) / 2 - (card.top + card.bottom) / 2), recentGap: card.bottom - recent.bottom };
  });
  expect(placed.offCentre).toBeLessThan(1);
  expect(Math.round(placed.recentGap)).toBe(19); // 18px inside the card's 1px border

  // Recent websites: pointing at one shows "Open"; it links to the page that was commented on.
  const recent = page.getByRole('navigation', { name: 'Recent websites' });
  await expect(recent).toContainText(`${HOST} (1)`);
  const link = recent.getByRole('link');
  await expect(link.locator('.recent__open')).toBeHidden();
  await link.hover();
  await expect(link.locator('.recent__open')).toBeVisible();
  await expect(link).toHaveAttribute('href', `${ORIGIN}/`);

  await page.getByRole('button', { name: 'Use Blob on this page' }).click();
  await expect.poll(() => popupRequests(page)).toContainEqual({ type: 'tab/activate', tabId: 7 });
});

test('popup: "Always show" follows Chrome’s answer, and can be turned off again', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the stand-in for chrome.tabs and chrome.permissions.');
  const always = page.getByRole('checkbox', { name: 'Always show on wise.com' });
  const label = page.getByText('Always show on wise.com');

  // Chrome's prompt is refused: the box stays empty and the popup says so.
  // (This tab's icon cannot be loaded, so the website's initial is shown instead.)
  await popupSetup(page, { tab: { ...wise, favIconUrl: `${ORIGIN}/no-such-icon.png` }, acceptPrompt: false });
  await openPopupAsGuest(page);
  await expect(page.locator('.site__tile')).toHaveText('W');
  await expect(page.locator('.site__tile img')).toHaveCount(0);
  await label.click();
  await expect(page.getByRole('status')).toContainText('Access wasn’t granted');
  await expect(always).not.toBeChecked();
  await expectPopupFits(page);
  // Nothing was asked of the background beyond the popup's one question on opening: is anyone signed in?
  expect(await popupRequests(page)).toEqual([{ type: 'account/status' }]);

  // Accepted: ticked, Blob is put on the page, and the button now opens it.
  await popupSetup(page, { acceptPrompt: true });
  await page.reload();
  await label.click();
  await expect(always).toBeChecked();
  await expect(page.getByRole('status')).toContainText('Blob will appear whenever you visit wise.com');
  // The footer mascot keeps its colour while the message is showing.
  expect(await page.locator('.footer__brand svg path').first().evaluate((el) => getComputedStyle(el).fill)).toContain('url(');
  await expect(page.locator('.art')).toHaveCount(0);
  await expectPopupFits(page);
  await expect(page.getByRole('button', { name: 'Open Blob' })).toBeVisible();
  expect(await popupRequests(page)).toContainEqual({ type: 'tab/activate', tabId: 7 });

  // Unticking gives the access up and keeps the comments.
  await label.click();
  await expect(always).not.toBeChecked();
  await expect(page.getByRole('status')).toContainText('Blob is off for wise.com. Your comments are kept on this device.');
  expect(await popupRequests(page)).toContainEqual({ type: 'site/disable', origin: 'https://www.wise.com/*' });
});

test('popup: explains a page Chrome blocks, with nothing to press', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the stand-in for chrome.tabs and chrome.permissions.');
  await popupSetup(page, { tab: { id: 3, url: 'chrome://extensions/', title: 'Extensions' } });
  // Right after installing, this is the page most people are on: the welcome still shows.
  await page.goto('/popup.html');
  await expect(welcomeHeading(page)).toBeVisible();
  await page.getByRole('button', { name: 'Continue as a Guest' }).click();
  await expect(page.getByRole('heading', { name: 'Blob can’t run on this page' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use Blob on this page' })).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
});
/* ---------- Feedback ---------- */

async function openFeedback(page: Page) {
  await blob(page).click();
  await drawer(page).getByLabel('Guest profile').click();
  await drawer(page).getByRole('button', { name: 'Feedback' }).click();
}

test('pending feedback stays locked across drawer visits and failure preserves the draft', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Controls the stand-in relay to hold one request in flight.');
  await driver.open(page);
  await openFeedback(page);
  await page.evaluate(() => {
    const relay = (globalThis as any).__blobHarness.feedback;
    relay.fail = true;
    relay.calls = 0;
    relay.beforeSend = () => {
      relay.calls++;
      return new Promise<void>(resolve => { relay.release = resolve; });
    };
  });
  const form = drawer(page);
  const rating = form.getByRole('button', { name: 'Good', exact: true });
  const text = form.getByPlaceholder('Share your feedback');
  await rating.click();
  await text.fill('Keep my draft');
  await form.getByRole('button', { name: 'Submit' }).dblclick();
  await expect(form.getByRole('status')).toHaveText('Sending feedback…');
  await form.getByLabel('Close Blob').click();
  await openFeedback(page);
  await expect(rating).toBeDisabled();
  await expect(text).toBeDisabled();
  await expect(form.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  const calls = await page.evaluate(() => {
    const relay = (globalThis as any).__blobHarness.feedback;
    relay.release();
    return relay.calls;
  });
  expect(calls).toBe(1);
  await expect(form.getByRole('alert')).toBeVisible();
  await expect(text).toBeEnabled();
  await expect(text).toHaveValue('Keep my draft');
  await expect(rating).toHaveAttribute('aria-pressed', 'true');
});

test('feedback: Submit sends the rating and text to the Blob project, and nothing else', async ({ page, driver }) => {
  await driver.open(page);
  await openFeedback(page);
  const submit = drawer(page).getByRole('button', { name: 'Submit' });
  const text = drawer(page).getByPlaceholder('Share your feedback');
  // Nothing chosen or written yet, so there is nothing to send.
  await expect(submit).toBeDisabled();
  await expect(drawer(page)).toContainText('Only your feedback is sent to the Blob team.');

  await drawer(page).getByRole('button', { name: 'Good' }).click();
  await text.fill('Pins are easy to place');
  await submit.click();
  await expect(drawer(page).getByRole('status')).toContainText('Thank you. Your feedback was sent.');
  await expect(text).toHaveValue('');

  const sent = (await driver.feedbackSent(page)) ?? {};
  expect(sent).toMatchObject({ rating: 'Good', text: 'Pins are easy to place' });
  // Only the rating, the text and (from the real extension) Blob's version number.
  expect(Object.keys(sent).filter((key) => key !== 'version').sort()).toEqual(['rating', 'text']);
  expect(JSON.stringify(sent)).not.toContain('127.0.0.1');
});

test('feedback: a failed send keeps what was written, and without a relay an email is offered', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses the stand-in relay to force a failure and to switch sending off.');
  const harness = (change: string) => page.evaluate(`void (${change})`);
  const submit = drawer(page).getByRole('button', { name: 'Submit' });
  const text = drawer(page).getByPlaceholder('Share your feedback');
  const mailto = 'mailto:blob@davidokunlola.com?subject=Blob%20feedback&body=How%20I%20like%20Blob%3A%20Okay%0A%0AThe%20tab%20hides%20too%20fast';

  // The relay is failing: say so, keep the text, and offer the email route.
  await driver.open(page);
  await openFeedback(page);
  await harness('__blobHarness.feedback.fail = true');
  await drawer(page).getByRole('button', { name: 'Okay' }).click();
  await text.fill('The tab hides too fast');
  await submit.click();
  await expect(drawer(page).getByRole('alert')).toContainText('Couldn’t send it, and nothing was lost.');
  await expect(text).toHaveValue('The tab hides too fast');
  await expect(drawer(page).getByRole('link', { name: 'blob@davidokunlola.com' })).toHaveAttribute('href', mailto);
  expect(await driver.feedbackSent(page)).toBeNull();

  // It recovers: the same text goes through on the next try.
  await harness('__blobHarness.feedback.fail = false');
  await submit.click();
  await expect(drawer(page).getByRole('status')).toContainText('Thank you.');
  expect(await driver.feedbackSent(page)).toEqual({ rating: 'Okay', text: 'The tab hides too fast' });

  // No relay at all: Submit stays off and the form offers to start an email.
  await popupSetup(page, { feedback: { enabled: false, fail: false, sent: [] } });
  await driver.open(page);
  await openFeedback(page);
  await drawer(page).getByRole('button', { name: 'Okay' }).click();
  await text.fill('The tab hides too fast');
  await expect(submit).toBeDisabled();
  await expect(drawer(page)).toContainText('Blob can’t send feedback for you yet.');
  await expect(drawer(page).getByRole('link', { name: 'blob@davidokunlola.com' })).toHaveAttribute('href', mailto);
});

test('drawer icons explain their actions on hover and keyboard focus', async ({ page, driver }) => {
  await driver.open(page);
  await blob(page).click();
  const panel = drawer(page);
  await panel.getByRole('button', { name: 'Continue as a Guest' }).click();
  const history = panel.getByRole('button', { name: 'History', exact: true });
  const profile = panel.getByLabel('Guest profile');
  await history.click();
  await history.hover();
  await expect(history).toHaveCSS('visibility', 'visible', { pseudo: 'after' });
  await expect(history).toHaveCSS('content', /Your history/, { pseudo: 'after' });
  await expect(history).toHaveCSS('font-size', '13px', { pseudo: 'after' });
  await page.mouse.move(0, 0);
  await expect(history).toHaveCSS('visibility', 'hidden', { pseudo: 'after' });
  await history.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(history).toBeFocused();
  await expect(history).toHaveCSS('visibility', 'visible', { pseudo: 'after' });
  await profile.hover();
  await expect(profile).toHaveCSS('visibility', 'visible', { pseudo: 'after' });
  await profile.click();
  await expect(panel.getByText('Settings', { exact: true })).toBeVisible();
  await expect(profile).toHaveCSS('visibility', 'hidden', { pseudo: 'after' });
});

test('clicking outside the avatar menu dismisses it and preserves the clicked action', async ({ page, driver }) => {
  await driver.open(page);
  await blob(page).click();
  const panel = drawer(page);
  const avatar = panel.getByLabel('Guest profile');
  const dark = panel.getByRole('button', { name: 'Dark', exact: true });
  const menu = panel.locator('.profile-menu');
  const lightRings = 'rgb(255, 255, 255) 0px 0px 0px 2px, rgb(233, 234, 236) 0px 0px 0px 4px';
  await avatar.click();
  await expect(menu).toHaveCSS('box-shadow', lightRings);
  await page.keyboard.press('Tab');
  await expect(menu.getByText('Settings', { exact: true })).toBeFocused();
  await expect(menu).toHaveCSS('box-shadow', lightRings);
  await dark.click();
  await expect(dark).toBeVisible();
  await expect(panel).toHaveAttribute('data-theme', 'Dark');
  await expect(menu).toHaveCSS('box-shadow', 'rgb(9, 10, 11) 0px 0px 0px 2px, rgb(28, 29, 33) 0px 0px 0px 4px');
  await expect(menu).toHaveCSS('border-top-color', 'rgb(28, 29, 33)');
  await panel.locator('.drawer__title').click();
  await expect(dark).toBeHidden();
  await avatar.click();
  await page.locator('#hero').click();
  await expect(dark).toBeHidden();
  await expect(panel).toBeVisible();
  await expect(page).toHaveTitle('CLICKED');
});

test('drawer remembers appearance after closing and reloading', async ({ page, driver }) => {
  await driver.open(page);
  const panel = drawer(page);
  const profile = panel.getByLabel('Guest profile');
  const option = (name: string) => panel.getByRole('button', { name, exact: true });
  await blob(page).click();
  await profile.click();
  await expect(option('Light')).toHaveAttribute('aria-pressed', 'true');
  for (const name of ['Light', 'Dark', 'System']) {
    await expect(option(name).locator('svg')).toBeVisible();
  }
  await option('Dark').click();
  await expect(panel).toHaveCSS('color-scheme', 'dark');
  await panel.getByRole('button', { name: 'Close Blob' }).click();
  await expect(panel).toHaveCount(0);
  await blob(page).click();
  await expect(panel).toHaveAttribute('data-theme', 'Dark');

  await driver.reload(page);
  await blob(page).click();
  await profile.click();
  await expect(option('Dark')).toHaveAttribute('aria-pressed', 'true');
  await option('System').click();
  await expect(panel).toHaveAttribute('data-theme', 'System');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(panel).toHaveCSS('color-scheme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(panel).not.toHaveCSS('color-scheme', 'dark');
  await expect(option('System')).toHaveAttribute('aria-pressed', 'true');
});

test('approved guest screens fit a narrow viewport', async ({ page, driver }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await driver.open(page);
  await blob(page).click();
  await expect(drawer(page).getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
  await drawer(page).getByLabel('Guest profile').click();
  await drawer(page).getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(drawer(page)).toHaveAttribute('data-theme', 'Dark');
  await drawer(page).getByRole('button', { name: 'Feedback' }).click();
  await drawer(page).getByRole('button', { name: 'Good' }).click();
  await expect(drawer(page).getByRole('button', { name: 'Good' })).toHaveAttribute('aria-pressed', 'true');
  await expect(drawer(page).getByRole('button', { name: 'Submit' })).toBeEnabled();
  await drawer(page).getByLabel('Close feedback').click();
  await drawer(page).getByRole('button', { name: 'Continue as a Guest' }).click();
  await page.getByRole('button', { name: 'Add a Blob' }).click();
  const nav = page.getByRole('navigation', { name: 'Comment tools' });
  const guest = nav.getByRole('button', { name: 'Guest profile' });
  await guest.click();
  await expect(nav.getByRole('button', { name: 'Sign in' })).toBeInViewport({ ratio: 1 });
  await expect(nav.getByRole('button', { name: 'Exit', exact: true })).toBeInViewport({ ratio: 1 });
  await guest.click();
  await nav.getByRole('button', { name: 'Expand tools' }).click();
  const box = await nav.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(360);
  await nav.getByRole('button', { name: 'Resolved conversations' }).click();
  await expect(drawer(page).getByText('No resolved conversations')).toBeVisible();
});

/* ---------- Signing in (Milestone 2, step 2) ---------- */

/**
 * Switches signing in on for the stand-in, as in a copy of Blob built with a
 * sharing server, and says how the next attempt will go. Google's window and
 * the server are stand-ins; everything between them is Blob's real code.
 */
const signInSetup = (page: Page, settings: Record<string, unknown> = {}) =>
  page.addInitScript((given) => Object.assign((globalThis as any).__blobHarness.signIn, { available: true }, given), settings);
const signInState = (page: Page) =>
  page.evaluate(() => (globalThis as any).__blobHarness.signIn as { windows: string[]; serverCalls: { url: string; method: string; body?: any; authorization?: string }[] });
const setSignInOutcome = (page: Page, outcome: string) =>
  page.evaluate((next) => {
    (globalThis as any).__blobHarness.signIn.outcome = next;
  }, outcome);
const SESSION_SECRET = 'stand-in-session-secret-0123456789';

test('signing in: from the popup’s welcome screen, staying signed in, and signing out', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses stand-ins for Google’s sign-in window and the sharing server.');
  // A comment made as a guest, to check that signing in and out leave it alone.
  await driver.open(page);
  await continueAsGuest(page);
  await comment(page, '#hero', 'Written before signing in');
  await page.evaluate(() => chrome.storage.local.set({ 'blob:settings': { onboarded: false } }));

  await popupSetup(page, { tab: wise });
  await signInSetup(page);
  await page.setViewportSize({ width: 450, height: 500 });
  await page.goto('/popup.html');

  // With a sharing server, the welcome screen opens the sign-in chooser.
  await expect(welcomeHeading(page)).toBeVisible();
  // The welcome keeps its measured layout: two 268 x 36 buttons, 12px apart.
  const buttons = await page.evaluate(() => [...document.querySelectorAll('.welcome__actions button')].map((button) => { const r = button.getBoundingClientRect(); return [r.width, r.height]; }));
  expect(buttons).toEqual([[268, 36], [268, 36]]);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Email me a code' })).toBeDisabled();
  await page.getByRole('button', { name: 'Continue with Google' }).click();

  // Signed in: the usual popup, with a name where "Guest" was and Sign out where Login was.
  await expect(page.getByRole('heading', { name: '1 Blob on this website' })).toHaveCount(0); // the popup's tab is another website
  await expect(page.getByRole('button', { name: 'Use Blob on this page' })).toBeVisible();
  await expect(page.locator('.chip')).toContainText('Ada Lovelace');
  await expect(page.locator('.chip__initials')).toHaveText('AL');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Login' })).toHaveCount(0);
  await expectPopupFits(page);
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([450, 500]);

  // Google was asked only who this is, and its note went to Blob's server and nowhere else.
  const state = await signInState(page);
  expect(state.windows).toHaveLength(1);
  const asked = new URL(state.windows[0]!);
  expect(asked.origin).toBe('https://accounts.google.com');
  expect(asked.searchParams.get('scope')).toBe('openid profile');
  expect(asked.searchParams.get('response_type')).toBe('id_token');
  expect(state.serverCalls).toEqual([{ url: 'https://sharing.blob.test/api/v1/sign-in/google', method: 'POST', body: { idToken: 'stand-in.google.note', nonce: 'stand-in-nonce-0123456789' } }]);
  // No comment left the device.
  expect(JSON.stringify(state)).not.toContain('Written before signing in');

  // What is saved: a name and an expiry where screens read; the secret apart; the comment untouched.
  const saved = await driver.stored(page);
  expect(saved['blob:account']).toMatchObject({ name: 'Ada Lovelace' });
  expect(JSON.stringify(saved['blob:account'])).not.toContain(SESSION_SECRET);
  expect(saved['blob:session']).toBe(SESSION_SECRET);
  expect(saved['blob:settings']).toMatchObject({ onboarded: true });
  expect(JSON.stringify(saved['blob:data'])).toContain('Written before signing in');

  // Closing and reopening the popup: still signed in, no welcome.
  await page.reload();
  await expect(page.locator('.chip')).toContainText('Ada Lovelace');
  await expect(welcomeHeading(page)).toHaveCount(0);

  // A long name is cut short rather than pushing the layout about.
  await page.evaluate(() => chrome.storage.local.set({ 'blob:account': { name: 'Wolfeschlegelsteinhausenbergerdorff Hubert Blaine the Elder', expiresAt: Date.now() + 86_400_000 } }));
  await page.reload();
  await expect(page.locator('.chip__initials')).toHaveText('WE');
  await expectPopupFits(page);
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([450, 500]);
  expect(await page.evaluate(() => { const top = document.querySelector('.card__top')!.getBoundingClientRect(); const chip = document.querySelector('.chip')!.getBoundingClientRect(); return chip.right <= top.right + 0.5 && chip.left >= top.left; })).toBe(true);

  // Signing out: back to Guest, the server told, the comment still here.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.chip')).toContainText('Guest');
  await expect(page.getByRole('status')).toContainText('Signed out. Your comments are still on this device.');
  await expect(page.getByRole('button', { name: 'Login' })).toBeEnabled();
  expect((await signInState(page)).serverCalls.at(-1)).toEqual({ url: 'https://sharing.blob.test/api/v1/sign-out', method: 'POST', authorization: `Bearer ${SESSION_SECRET}` });
  const after = await driver.stored(page);
  expect(JSON.stringify(after)).not.toContain(SESSION_SECRET);
  expect(after['blob:account']).toBeNull();
  expect(JSON.stringify(after['blob:data'])).toContain('Written before signing in');
  // Signing out does not bring the welcome screen back.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Use Blob on this page' })).toBeVisible();

  // And "Login" in the footer signs in again.
  await page.getByRole('button', { name: 'Login' }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.locator('.chip')).toContainText('Ada Lovelace');
});

test('signing in: closing Google’s window changes nothing; a failure says so and can be retried', async ({ page }) => {
  test.skip(!HARNESS, 'Uses stand-ins for Google’s sign-in window and the sharing server.');
  await popupSetup(page, { tab: wise });
  await signInSetup(page, { outcome: 'cancel' });
  await page.setViewportSize({ width: 450, height: 500 });
  await page.goto('/popup.html');
  const google = page.getByRole('button', { name: 'Continue with Google' });

  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  // Closing Google's window returns to the method chooser.
  await google.click();
  await expect(google).toBeEnabled();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect((await signInState(page)).serverCalls).toEqual([]);
  expect(await page.evaluate(() => chrome.storage.local.get(['blob:account', 'blob:session']))).toEqual({});

  // Blob's server cannot be reached: it says so, and they are still a guest in waiting.
  await setSignInOutcome(page, 'server-down');
  await google.click();
  await expect(page.getByRole('alert')).toHaveText('Couldn’t sign in. Try again.');
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(google).toBeEnabled();
  expect(await page.evaluate(() => chrome.storage.local.get(['blob:account', 'blob:session']))).toEqual({});
  // The message does not push the buttons out of the popup.
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([450, 500]);

  // Google's own page failing reads the same.
  await setSignInOutcome(page, 'google-fails');
  await google.click();
  await expect(page.getByRole('alert')).toHaveText('Couldn’t sign in. Try again.');

  // Trying again works, and the message goes.
  await setSignInOutcome(page, 'ok');
  await google.click();
  await expect(page.locator('.chip')).toContainText('Ada Lovelace');
  await expect(page.getByRole('alert')).toHaveCount(0);

  // Continuing as a guest is still there for anyone who would rather not.
  await page.evaluate(() => chrome.storage.local.set({ 'blob:account': null, 'blob:session': null, 'blob:settings': { onboarded: false } }));
  await page.reload();
  await page.getByRole('button', { name: 'Continue as a Guest' }).click();
  await expect(page.locator('.chip')).toContainText('Guest');
  expect((await popupRequests(page)).map((request) => request.type)).not.toContain('account/sign-in');
});

test('signing in: from the drawer’s welcome, the profile menu shows who, and signs out', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses stand-ins for Google’s sign-in window and the sharing server.');
  await signInSetup(page, { name: 'Grace Brewster Hopper' });
  await driver.open(page);
  await blob(page).click();
  const panel = drawer(page);

  // The drawer's welcome offers Google too.
  await expect(panel.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Continue with Google' }).click();
  // Signed in: the welcome is answered, and the drawer is the usual one.
  await expect(panel.getByText('No Blobs on this website yet')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Continue as a Guest' })).toHaveCount(0);

  // The profile shows initials and the name, and says plainly where comments are.
  const profile = panel.getByLabel('Profile: Grace Brewster Hopper');
  await expect(profile).toHaveText('GH');
  await profile.click();
  await expect(panel.locator('.profile-id')).toContainText('Grace Brewster Hopper');
  await expect(panel.locator('.profile-id')).toContainText('Signed in · comments stay on this device');
  // The menu still fits inside the drawer.
  const fits = await panel.evaluate((el) => {
    const [outer, menu] = [el.getBoundingClientRect(), el.querySelector('.profile-menu')!.getBoundingClientRect()];
    return menu.left >= outer.left && menu.right <= outer.right && menu.top >= outer.top && menu.bottom <= outer.bottom;
  });
  expect(fits).toBe(true);

  // A comment made while signed in is still only on this device.
  await profile.click(); // closes the menu; the drawer stays open
  await expect(panel.locator('.profile-id')).toBeHidden();
  await comment(page, '#hero', 'Written while signed in');
  expect(JSON.stringify(await signInState(page))).not.toContain('Written while signed in');

  // Reloading the page: still signed in.
  await driver.reload(page);
  await blob(page).click();
  await drawer(page).getByLabel('Profile: Grace Brewster Hopper').click();

  // Signing out from the menu: Guest again, comment kept, and signing in is offered there.
  await drawer(page).getByRole('button', { name: 'Sign out' }).click();
  await expect(drawer(page).getByLabel('Guest profile')).toHaveText('G');
  await expect(drawer(page).locator('.profile-id')).toContainText('Stored on this device');
  const stored = await driver.stored(page);
  expect(JSON.stringify(stored)).not.toContain(SESSION_SECRET);
  expect(JSON.stringify(stored['blob:data'])).toContain('Written while signed in');
  await expect(drawer(page).locator('.activity__preview')).toHaveText('Written while signed in');

  // A failed attempt from the menu says so there; a retry works.
  await setSignInOutcome(page, 'server-down');
  await drawer(page).getByRole('button', { name: 'Sign in with Google' }).click();
  await expect(drawer(page).getByRole('alert')).toHaveText('Couldn’t sign in. Try again.');
  await setSignInOutcome(page, 'ok');
  await drawer(page).getByRole('button', { name: 'Sign in with Google' }).click();
  await expect(drawer(page).getByLabel('Profile: Grace Brewster Hopper')).toHaveText('GH');
  await expect(drawer(page).getByRole('alert')).toHaveCount(0);
});

test('signing in: a sign-in that has run its course quietly becomes Guest, and without a server it stays switched off', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses stand-ins for Google’s sign-in window and the sharing server.');
  await popupSetup(page, { tab: wise });
  await signInSetup(page);
  await page.setViewportSize({ width: 450, height: 500 });
  await page.goto('/popup.html');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.locator('.chip')).toContainText('Ada Lovelace');

  // Thirty days later (here: the saved expiry moved into the past).
  await page.evaluate(() => chrome.storage.local.set({ 'blob:account': { name: 'Ada Lovelace', expiresAt: Date.now() - 1000 } }));
  await page.reload();
  await expect(page.locator('.chip')).toContainText('Guest');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Login' })).toBeEnabled();
  const stored = await driver.stored(page);
  expect(stored['blob:account']).toBeNull();
  expect(stored['blob:session']).toBeNull();

  // A copy of Blob built without a sharing server: nothing to press, and nothing is asked of anyone.
  await page.addInitScript(() => Object.assign((globalThis as any).__blobHarness.signIn, { available: false }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Login' })).toBeDisabled();
  expect((await signInState(page)).windows).toEqual([]);
});

test('signing in: the bottom navigation’s Sign in works, and it then shows who is signed in', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses stand-ins for Google’s sign-in window and the sharing server.');
  // This test is about what the navigation does, not how it looks: its look is a separate design pass.
  await signInSetup(page, { outcome: 'server-down' });
  await driver.open(page);
  await continueAsGuest(page);
  // Two conversations, one of them resolved, so there is a real number to show.
  await comment(page, '#hero', 'To be resolved');
  await comment(page, 'h1', 'Left open');
  const [first] = await threads(driver, page);
  await page.evaluate((id) => chrome.runtime.sendMessage({ type: 'thread/status', threadId: id, status: 'resolved' }), first.id);

  await blob(page).click();
  await page.getByRole('button', { name: 'Add a Blob' }).first().click();
  const nav = page.getByRole('navigation', { name: 'Comment tools' });
  const signIn = nav.getByRole('button', { name: 'Sign in' });

  // A guest, in a copy of Blob that can sign in: the avatar's Sign in control is live.
  await nav.getByRole('button', { name: 'Guest profile' }).click();
  await expect(signIn).toBeEnabled();
  // The guest design shows no counts.
  await nav.getByRole('button', { name: 'Expand tools' }).click();
  await expect(nav.locator('.nav-count')).toHaveCount(0);
  await nav.getByRole('button', { name: 'Collapse tools' }).click();

  // An attempt that fails says so, and they are still a guest, still choosing.
  await nav.getByRole('button', { name: 'Guest profile' }).click();
  await signIn.click();
  await expect(nav.getByRole('alert')).toHaveText('Couldn’t sign in. Try again.');
  await expect(signIn).toBeEnabled();
  await expect(page.locator('blob-overlay .catcher')).toBeVisible();

  // Trying again works: the avatar becomes their initials and Sign in goes.
  await setSignInOutcome(page, 'ok');
  await signIn.click();
  const me = nav.getByLabel('Signed in as Ada Lovelace');
  await expect(me).toHaveText(/AL/);
  await expect(signIn).toHaveCount(0);
  await expect(nav.getByRole('alert')).toHaveCount(0);
  await expect(nav.getByRole('button', { name: 'Guest profile' })).toHaveCount(0);
  // Signing in did not interrupt choosing where to comment.
  await expect(page.locator('blob-overlay .catcher')).toBeVisible();

  // Signed in and expanded: Resolved carries the real count. Inbox does not exist yet, so it has none.
  await nav.getByRole('button', { name: 'Expand tools' }).click();
  await expect(nav.getByRole('button', { name: 'Resolved conversations (1)' })).toContainText('1');
  const inbox = nav.getByRole('button', { name: 'Inbox is not available yet' });
  await expect(inbox).toBeDisabled();
  await expect(inbox.locator('.nav-count')).toHaveCount(0);
  // The bar stays on screen with everything written out.
  const box = await nav.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1280);

  // The count follows the data: resolve the other conversation and it reads 2.
  const [, second] = await threads(driver, page);
  await page.evaluate((id) => chrome.runtime.sendMessage({ type: 'thread/status', threadId: id, status: 'resolved' }), second.id);
  await expect(nav.getByRole('button', { name: 'Resolved conversations (2)' })).toBeVisible();

  // Resolved still opens the Resolved view.
  await nav.getByRole('button', { name: 'Resolved conversations (2)' }).click();
  await expect(drawer(page).getByText('To be resolved').first()).toBeVisible();
  // And the drawer agrees about who is signed in.
  await expect(drawer(page).getByLabel('Profile: Ada Lovelace')).toHaveText('AL');
});

/* ---------- Signing in by emailed code (Milestone 2, step 7) ---------- */

/**
 * The popup's email screens, connected to the background. Email goes to a
 * local mail stand-in (see harness.ts): tests read the code from its inbox as a
 * person would from their email. No test sends real email.
 */
const mailState = (page: Page) => page.evaluate(() => (globalThis as any).__blobHarness.mail as { inbox: { to: string; code: string }[]; decided: number });
const latestCode = async (page: Page) => (await mailState(page)).inbox.at(-1)!.code;
const setMail = (page: Page, settings: Record<string, string>) => page.evaluate((given) => Object.assign((globalThis as any).__blobHarness.mail, given), settings);
/** Moves time on for the stand-ins: what the browser remembers of the request, and the imitation server's copy. */
const ageCode = (page: Page, change: { expired?: boolean; canResend?: boolean }) =>
  page.evaluate((how) => {
    const memory = JSON.parse(sessionStorage.getItem('blob-harness-session') ?? '{}');
    const pending = memory['blob:pending-email'];
    const codes = JSON.parse(sessionStorage.getItem('blob-harness-codes') ?? '[]');
    if (how.expired) {
      pending.challenge.expiresAt = Date.now() - 1000;
      for (const code of codes) code.expiresAt = Date.now() - 1000;
    }
    if (how.canResend) pending.challenge.resendAt = Date.now() - 1000;
    sessionStorage.setItem('blob-harness-session', JSON.stringify(memory));
    sessionStorage.setItem('blob-harness-codes', JSON.stringify(codes));
  }, change);
const otpField = (page: Page) => page.getByLabel('6-digit verification code');
const differentFrom = (code: string) => (code === '111111' ? '222222' : '111111');

/** Opens the popup's sign-in chooser and asks for a code to be emailed. */
async function askForCode(page: Page, address = 'ada@example.com') {
  await popupSetup(page, { tab: wise });
  await signInSetup(page);
  await page.setViewportSize({ width: 450, height: 500 });
  await page.goto('/popup.html');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill(address);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
}

test('email code: asking for one, typing it in, and being signed in for real', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await askForCode(page, 'ada@example.com');
  await expect(page.getByText('a•••@example.com')).toBeVisible();
  await expect(otpField(page)).toHaveValue('');
  await expect(page.getByRole('button', { name: /Resend code in 0[01]:\d\d/ })).toBeDisabled();
  // One email went out, to the address typed.
  expect((await mailState(page)).inbox.map((email) => email.to)).toEqual(['ada@example.com']);
  // The code screen keeps the popup's size.
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([450, 500]);

  // A wrong code: said so, the field is emptied and stays usable, and no email is sent by it.
  const code = await latestCode(page);
  await otpField(page).fill(differentFrom(code));
  await expect(page.getByRole('alert')).toHaveText('That code didn’t work. Check your most recent code.');
  await expect(otpField(page)).toHaveValue('');
  expect((await mailState(page)).inbox).toHaveLength(1);

  // Part of a code waits for the rest; the sixth digit checks it without a button.
  await otpField(page).fill(code.slice(0, 4));
  await expect(page.getByText('Verifying code…')).toHaveCount(0);
  await otpField(page).fill(code);

  // Signed in: the usual popup, showing the account the background really holds.
  await expect(page.getByRole('button', { name: 'Use Blob on this page' })).toBeVisible();
  await expect(page.locator('.chip')).toContainText('Blob user');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  await expectPopupFits(page);

  // What is kept. On disk: the name, the expiry and (apart) the session's secret; the welcome answered.
  const saved = await driver.stored(page);
  expect(saved['blob:account']).toMatchObject({ name: 'Blob user' });
  expect(saved['blob:session']).toBe(SESSION_SECRET);
  expect(saved['blob:settings']).toMatchObject({ onboarded: true });
  // Not on disk: the address, or any digits typed.
  const disk = JSON.stringify(saved);
  expect(disk).not.toContain('ada@example.com');
  expect(disk).not.toContain(code);
  expect(disk).not.toContain(differentFrom(code));
  // In the browser's memory: nothing left of the request.
  expect(await page.evaluate(() => sessionStorage.getItem('blob-harness-session'))).not.toContain('pending-email');
  // The popup itself was never handed the secret.
  const replies = await page.evaluate(() => JSON.stringify((globalThis as any).__blobHarness.requests));
  expect(replies).not.toContain(SESSION_SECRET);

  // Reopening: still signed in, straight to the usual popup.
  await page.reload();
  await expect(page.locator('.chip')).toContainText('Blob user');
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toHaveCount(0);
});

test('email code: pasting it works, with or without a space or dash', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await askForCode(page);
  const code = await latestCode(page);
  await otpField(page).evaluate((input, pasted) => {
    const data = new DataTransfer();
    data.setData('text', pasted);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, `${code.slice(0, 3)}-${code.slice(3)}`);
  await expect(page.locator('.chip')).toContainText('Blob user');
});

test('email code: closing the popup to read the email, then reopening it, carries on', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await askForCode(page, 'grace@example.com');
  await otpField(page).fill('12'); // a couple of digits typed, then the popup is closed
  const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem('blob-harness-session')!)['blob:pending-email']);

  await page.reload(); // the popup closes and is opened again
  // Straight back to the code, for the same address, with an empty field and the original deadlines.
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  await expect(page.getByText('g•••@example.com')).toBeVisible();
  await expect(otpField(page)).toHaveValue('');
  await expect(page.getByRole('button', { name: /Resend code in/ })).toBeDisabled();
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('blob-harness-session')!)['blob:pending-email'])).toEqual(before);
  // Reopening sent no email, and the digits typed earlier were not kept anywhere.
  expect((await mailState(page)).inbox).toHaveLength(1);
  expect(await page.evaluate(() => sessionStorage.getItem('blob-harness-session'))).not.toContain('"12"');

  // "Change email" has the address ready to edit; "Back" returns to the code.
  await page.getByRole('button', { name: 'Change email' }).click();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('grace@example.com');
  await page.getByRole('button', { name: 'Back', exact: true }).click();

  // The code from the first email still works.
  await otpField(page).fill(await latestCode(page));
  await expect(page.locator('.chip')).toContainText('Blob user');
});

test('email code: a delivery failure is said plainly, and a failed resend leaves the first code working', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await popupSetup(page, { tab: wise });
  await signInSetup(page);
  await page.setViewportSize({ width: 450, height: 500 });
  await page.goto('/popup.html');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  // The email service is unavailable: no code screen, no claim that anything was sent.
  await setMail(page, { delivery: 'fails' });
  await page.getByLabel('Email', { exact: true }).fill('ada@example.com');
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('alert')).toHaveText('Couldn’t send your code. Retry or use Google.');
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toHaveCount(0);
  expect((await mailState(page)).inbox).toEqual([]);
  // Reopening the popup does not pretend a code is waiting.
  await page.reload();
  await expect(welcomeHeading(page)).toBeVisible();

  // It recovers: "Try again" sends.
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill('ada@example.com');
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  const first = await latestCode(page);

  // A minute later, resending fails: said on the code screen, and the first code is untouched.
  await ageCode(page, { canResend: true });
  await page.reload();
  await setMail(page, { delivery: 'fails' });
  await page.getByRole('button', { name: 'Resend code' }).click();
  await expect(page.getByRole('alert')).toHaveText('Couldn’t resend. Your previous code still works.');
  expect((await mailState(page)).inbox).toHaveLength(1);
  await otpField(page).fill(first);
  await expect(page.locator('.chip')).toContainText('Blob user');
});

test('email code: a successful resend retires the old code', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await askForCode(page);
  const first = await latestCode(page);
  await ageCode(page, { canResend: true });
  await page.reload();
  await page.getByRole('button', { name: 'Resend code' }).click();
  await expect(page.getByRole('status')).toHaveText('New code sent. Use the most recent code.');
  await expect(page.getByRole('button', { name: /Resend code in/ })).toBeDisabled();
  const second = await latestCode(page);
  expect((await mailState(page)).inbox).toHaveLength(2);
  if (second !== first) {
    await otpField(page).fill(first);
    await expect(page.getByRole('alert')).toHaveText('That code didn’t work. Check your most recent code.');
  }
  await otpField(page).fill(second);
  await expect(page.locator('.chip')).toContainText('Blob user');
});

test('email code: correcting the address sends to the new one and drops the old code', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await askForCode(page, 'ada@exmaple.com');
  const mistaken = await latestCode(page);
  await page.getByRole('button', { name: 'Change email' }).click();
  const field = page.getByLabel('Email', { exact: true });
  await expect(field).toHaveValue('ada@exmaple.com');

  // Sending to the corrected address fails: the edit is kept, and the first request is still there behind "Back".
  await field.fill('ada@example.com');
  await setMail(page, { delivery: 'fails' });
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('alert')).toHaveText('Couldn’t send to this address. Try again.');
  await expect(field).toHaveValue('ada@example.com');
  await page.reload(); // even across a reopening, the first request is the one that is pending
  await expect(page.getByText('a•••@exmaple.com')).toBeVisible();

  // Now it sends: the screen switches to the corrected address.
  await page.getByRole('button', { name: 'Change email' }).click();
  await field.fill('ada@example.com');
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByText('a•••@example.com')).toBeVisible();
  expect((await mailState(page)).inbox.map((email) => email.to)).toEqual(['ada@exmaple.com', 'ada@example.com']);
  const corrected = await latestCode(page);
  if (corrected !== mistaken) {
    await otpField(page).fill(mistaken);
    await expect(page.getByRole('alert')).toHaveText('That code didn’t work. Check your most recent code.');
  }
  await otpField(page).fill(corrected);
  await expect(page.locator('.chip')).toContainText('Blob user');
});

test('email code: a dropped connection offers Retry, which finishes the same attempt once', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await askForCode(page);
  const code = await latestCode(page);
  await setMail(page, { connection: 'drops' });
  await otpField(page).fill(code);
  await expect(page.getByRole('alert')).toHaveText('Couldn’t confirm sign-in.');
  // The digits stay in the open popup; nobody is signed in yet.
  await expect(otpField(page)).toHaveValue(code);
  expect(await page.evaluate(() => chrome.storage.local.get(['blob:account', 'blob:session']))).toEqual({});

  await setMail(page, { connection: 'ok' });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.chip')).toContainText('Blob user');
  // The server decided that try once; the retry was given the same answer.
  expect((await mailState(page)).decided).toBe(1);
});

test('email code: five wrong codes lock it, an expired one says so, and both survive reopening', async ({ page }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await askForCode(page);
  const code = await latestCode(page);
  for (let attempt = 1; attempt <= 5; attempt++) {
    await otpField(page).fill(differentFrom(code));
    if (attempt < 5) await expect(page.getByRole('alert')).toHaveText('That code didn’t work. Check your most recent code.');
    if (attempt < 5) await expect(otpField(page)).toHaveValue('');
  }
  await expect(page.getByRole('heading', { name: 'Too many attempts' })).toBeVisible();
  await expect(page.getByText('Request a new code to continue.')).toBeVisible();
  await expect(otpField(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Send a new code in/ })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Change email' })).toBeEnabled();

  // Reopened: still locked, not a fresh field to guess in.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Too many attempts' })).toBeVisible();
  await expect(page.getByText('a•••@example.com')).toBeVisible();

  // Once the minute is up, a new code can be sent, and it works.
  await ageCode(page, { canResend: true });
  await page.reload();
  await page.getByRole('button', { name: 'Send a new code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();

  // Ten minutes pass before it is entered.
  await ageCode(page, { expired: true, canResend: true });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your code has expired' })).toBeVisible();
  await expect(otpField(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Send a new code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  await otpField(page).fill(await latestCode(page));
  await expect(page.locator('.chip')).toContainText('Blob user');
});

test('email code: switching to Google while a code is pending, and the page’s copy of Blob learns nothing', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Uses the local mail stand-in and stand-ins for the sharing server.');
  await askForCode(page, 'ada@example.com');
  // Cancelling Google comes back to the pending code.
  await setSignInOutcome(page, 'cancel');
  await page.getByRole('button', { name: 'Use another sign-in method' }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  await expect(page.getByText('a•••@example.com')).toBeVisible();

  // On a web page, Blob's drawer still offers Google only, and is told nothing about the pending email.
  await driver.open(page);
  expect(await page.evaluate(() => chrome.runtime.sendMessage({ type: 'account/status' }))).toEqual({ ok: true, data: { available: true, account: null, failed: false } });
  expect(await page.evaluate(() => chrome.runtime.sendMessage({ type: 'auth/email-request', email: 'eve@example.com' }))).toMatchObject({ ok: false, error: 'forbidden' });
  await blob(page).click();
  await expect(drawer(page).getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(drawer(page).getByLabel('Email', { exact: true })).toHaveCount(0);

  // Signing in with Google instead clears the waiting code.
  await page.goto('/popup.html');
  await setSignInOutcome(page, 'ok');
  await page.getByRole('button', { name: 'Use another sign-in method' }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.locator('.chip')).toContainText('Ada Lovelace');
  expect(await page.evaluate(() => sessionStorage.getItem('blob-harness-session'))).not.toContain('pending-email');
});

/* ---------- Sharing a conversation (Milestone 2, step 3) ---------- */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The share panel, driven as a person would drive it, with Blob's real code
 * behind it and the sharing server's real code answering. Each request Blob
 * sends to the stand-in server address is caught here and handed to the
 * server's own request handler (worker/api), with SQLite standing in for its
 * database and a clock this test can move. Only Google is imitated.
 *
 * net.lose drops chosen answers after the server has acted; net.down stops
 * requests arriving at all.
 */
async function sharingServer(page: Page) {
  const server = createServer({ PUBLIC_ORIGIN: 'https://blob.example' });
  const clock = { ahead: 0 };
  const now = () => (server.clock.now = Date.now() + clock.ahead);
  const net = { down: false, lose: undefined as undefined | ((call: string) => boolean), calls: [] as string[] };
  await page.route('https://sharing.blob.test/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const call = request.method() + ' ' + url.pathname.replace('/api/v1', '');
    if (request.method() !== 'OPTIONS') net.calls.push(call);
    if (net.down) return route.abort('connectionfailed');
    const headers: Record<string, string> = {};
    for (const name of ['authorization', 'content-type']) {
      const value = await request.headerValue(name);
      if (value) headers[name] = value;
    }
    // A local address, as on a developer's machine: the test-only sign-in exists nowhere else.
    const response = await handle(new Request('http://localhost' + url.pathname, { method: request.method(), headers, body: request.postData() ?? undefined }), server.env, { now });
    const body = await response.text();
    if (net.lose?.(call)) return route.abort('connectionfailed');
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body });
  });
  const rows = <T,>(sql: string) => server.db.raw.prepare(sql).all() as T[];
  return {
    net,
    /** Every share the server holds, oldest first. */
    shares: () => rows<{ code: string; expiresAt: number | null; createdAt: number }>('SELECT code, expires_at AS expiresAt, created_at AS createdAt FROM shares ORDER BY created_at').map((share) => ({ ...share, url: 'https://blob.example/t/' + share.code })),
    accountNames: () => rows<{ name: string }>('SELECT name FROM accounts ORDER BY created_at').map((account) => account.name),
    uploads: () => net.calls.filter((call) => call === 'POST /shares').length,
    /** Moves the server's clock to an instant. */
    setTime: (instant: number) => void (clock.ahead = instant - Date.now()),
    /** Someone the link was sent to, on their own device. */
    async recipient(name: string) {
      now();
      const token = await server.signIn(name);
      const code = (url: string) => url.split('/t/')[1];
      return {
        open: (url: string) => (now(), server.call('GET', '/shares/' + code(url), { token })),
        reply: (url: string, body: string) => (now(), server.call('POST', '/shares/' + code(url) + '/messages', { token, body: { id: crypto.randomUUID(), body } })),
      };
    },
  };
}

/** Signs in at the drawer's welcome, against the real server code. */
async function startSharing(page: Page, driver: Driver, name = 'Ada Lovelace') {
  const sharing = await sharingServer(page);
  await signInSetup(page, { worker: true, name });
  await driver.open(page);
  await blob(page).click();
  await drawer(page).getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByText('No Blobs on this website yet')).toBeVisible();
  return sharing;
}

async function openConversation(page: Page, text: string) {
  if (!(await drawer(page).isVisible())) await blob(page).click();
  await drawer(page).locator('button.activity', { hasText: text }).click();
  await expect(drawer(page).locator('.message').first()).toContainText(text);
}

const shareButton = (page: Page) => drawer(page).getByRole('button', { name: /^Shared?$/ });
const sheet = (page: Page) => page.locator('blob-overlay .share-sheet');
const sheetButton = (page: Page, name: string) => sheet(page).getByRole('button', { name, exact: true });

test('sharing: share and copy, Keep sharing, a reload, Stop sharing and Share again', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Answers the sharing server’s address with its real code, from the stand-in page.');
  const sharing = await startSharing(page, driver);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await comment(page, '#hero', 'Shared from the drawer');
  await openConversation(page, 'Shared from the drawer');
  await expect(drawer(page).getByText('Open · Saved on this device')).toBeVisible();

  // Signing in, opening the conversation and opening the panel upload nothing.
  await shareButton(page).click();
  await expect(sheet(page).getByRole('heading', { name: 'Share this conversation' })).toBeVisible();
  await expect(sheet(page).locator('.share-person')).toContainText('Ada Lovelace');
  await expect(sheetButton(page, 'Until I stop sharing')).toHaveAttribute('aria-pressed', 'true');
  expect(sharing.uploads()).toBe(0);
  expect(sharing.shares()).toEqual([]);
  expect(sharing.net.calls.join()).not.toContain('/shares');

  // Share and copy link, with an impatient double click.
  await sheetButton(page, '14 days').click();
  await sheetButton(page, 'Share and copy link').dblclick();
  await expect(sheet(page).getByRole('heading', { name: 'This conversation is shared' })).toBeVisible();
  const [made] = sharing.shares();
  expect(sharing.shares()).toHaveLength(1);
  expect(sharing.uploads()).toBe(1);
  // The link is the server's, the deadline is the server's, and "Copied" is true.
  await expect(sheet(page).getByRole('textbox', { name: 'Shared link' })).toHaveValue(made!.url);
  await expect(sheetButton(page, 'Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(made!.url);
  expect(made!.expiresAt).toBe(made!.createdAt + 14 * DAY_MS);
  await expect(drawer(page).getByRole('button', { name: 'Shared', exact: true })).toBeVisible();
  const grace = await sharing.recipient('Grace Hopper');
  const read = await grace.open(made!.url);
  expect(read.body.messages.map((m: any) => [m.body, m.author.name])).toEqual([['Shared from the drawer', 'Ada Lovelace']]);
  expect(read.body.share.pageUrl).toBe(ORIGIN + '/');
  await grace.reply(made!.url, 'A reply from Grace');

  // The stop confirmation, then Keep sharing: nothing changes.
  await sheetButton(page, 'Stop sharing').click();
  await expect(sheet(page).getByRole('heading', { name: 'Stop sharing?' })).toBeVisible();
  await sheetButton(page, 'Keep sharing').click();
  await expect(sheet(page).getByRole('heading', { name: 'This conversation is shared' })).toBeVisible();
  expect((await grace.open(made!.url)).status).toBe(200);
  expect(sharing.net.calls.filter((call) => call.startsWith('DELETE'))).toEqual([]);
  await sheetButton(page, 'Done').click();
  await expect(sheet(page)).toHaveCount(0);

  // Reloading the page (a fresh background, nothing in memory): still shared, same link, and the reply has arrived.
  await driver.reload(page);
  await blob(page).click();
  await openConversation(page, 'Shared from the drawer');
  await expect(drawer(page).getByRole('button', { name: 'Shared', exact: true })).toBeVisible();
  await expect(drawer(page).locator('.message')).toHaveCount(2);
  await expect(drawer(page).locator('.message').nth(1)).toContainText('Grace Hopper');
  await expect(drawer(page).locator('.message').nth(1)).toContainText('A reply from Grace');
  await shareButton(page).click();
  await expect(sheet(page).getByRole('textbox', { name: 'Shared link' })).toHaveValue(made!.url);
  await expect(sheet(page).locator('dl')).toContainText('1 from other people');
  expect(sharing.uploads()).toBe(1);

  // Stop sharing: the link dies for everyone, the server's copy goes, the conversation stays here.
  await sheetButton(page, 'Stop sharing').click();
  await expect(sheet(page).getByText('1 reply from other people will be deleted too')).toBeVisible();
  await sheetButton(page, 'Stop sharing').click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(drawer(page).getByText('Open · No longer shared')).toBeVisible();
  expect(sharing.shares()).toEqual([]);
  expect((await grace.open(made!.url)).status).toBe(410);
  await expect(drawer(page).locator('.message')).toHaveCount(2);

  // Share again: a fresh link, the owner's words only unless they opt in.
  await shareButton(page).click();
  await expect(sheet(page).getByRole('heading', { name: 'Share again' })).toBeVisible();
  await expect(sheet(page).locator('.share-details')).toContainText('Your comment');
  await expect(sheet(page).locator('.share-details')).not.toContainText('Your comment and');
  const optIn = sheet(page).getByRole('checkbox');
  await expect(sheet(page).locator('.share-include')).toContainText('Also include 1 reply other people wrote');
  await expect(optIn).not.toBeChecked();
  await sheetButton(page, 'Share and copy link').click();
  await expect(sheet(page).getByRole('heading', { name: 'This conversation is shared' })).toBeVisible();
  const [fresh] = sharing.shares();
  expect(fresh!.url).not.toBe(made!.url);
  expect(fresh!.expiresAt).toBeNull();
  await expect(sheet(page).getByRole('textbox', { name: 'Shared link' })).toHaveValue(fresh!.url);
  expect((await grace.open(made!.url)).status).toBe(410);
  expect((await grace.open(fresh!.url)).body.messages.map((m: any) => m.body)).toEqual(['Shared from the drawer']);
  // Grace's earlier reply is still on this device, and is not counted as a reply to the new link.
  await expect(sheet(page).locator('dl')).toContainText('0 from other people');
  await expect(drawer(page).locator('.message')).toHaveCount(2);
  // The session's secret is in nothing the page's copy of Blob was sent.
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem('blob-harness-storage') ?? '{}')['blob:session'] as string);
  expect(token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
  expect(await drawer(page).evaluate((el, secret) => (el.getRootNode() as ShadowRoot).innerHTML.includes(secret), token)).toBe(false);
});

test('sharing: a lost answer is settled by asking the server, and a refused copy still shows the link', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Answers the sharing server’s address with its real code, from the stand-in page.');
  const sharing = await startSharing(page, driver);
  await comment(page, '#hero', 'Its answer will be lost');
  await openConversation(page, 'Its answer will be lost');

  // The server makes the share; the answer never arrives.
  await shareButton(page).click();
  sharing.net.lose = (call) => call === 'POST /shares';
  await sheetButton(page, '7 days').click();
  await sheetButton(page, 'Share and copy link').click();
  await expect(sheet(page).getByRole('alert')).toContainText('The sharing result could not be confirmed. Please try again.');
  await expect(sheet(page).getByRole('alert')).not.toContainText('Nothing was uploaded');
  expect(sharing.shares()).toHaveLength(1);
  await expect(drawer(page).getByText('Open · Saved on this device')).toBeVisible(); // not claimed as shared until confirmed
  await expect(sheetButton(page, '7 days')).toHaveAttribute('aria-pressed', 'true');

  // Trying again finds the share that exists rather than making another. This time the browser refuses to copy.
  sharing.net.lose = undefined;
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')) }));
  await sheetButton(page, 'Share and copy link').click();
  await expect(sheet(page).getByRole('heading', { name: 'This conversation is shared' })).toBeVisible();
  const [made] = sharing.shares();
  expect(sharing.shares()).toHaveLength(1);
  expect(sharing.uploads()).toBe(1);
  await expect(sheet(page).getByRole('textbox', { name: 'Shared link' })).toHaveValue(made!.url);
  await expect(sheet(page).getByText('Select the link and copy it manually.')).toBeVisible();
  await expect(sheetButton(page, 'Copied')).toHaveCount(0);
  await expect(sheetButton(page, 'Copy link')).toBeVisible();
  await sheetButton(page, 'Done').click();

  // A second conversation: the answer is lost, the panel is closed, and reopening the drawer settles it.
  await page.getByRole('button', { name: 'Back to activity' }).click();
  await page.keyboard.press('Escape');
  await comment(page, '#intro', 'Settled by reopening');
  await openConversation(page, 'Settled by reopening');
  await shareButton(page).click();
  sharing.net.lose = (call) => call === 'POST /shares';
  await sheetButton(page, 'Share and copy link').click();
  await expect(sheet(page).getByRole('alert')).toContainText('could not be confirmed');
  await sheetButton(page, 'Cancel').click();
  await expect(sheet(page)).toHaveCount(0);
  sharing.net.lose = undefined;
  await drawer(page).getByRole('button', { name: 'Close Blob' }).click();
  await expect(drawer(page)).toBeHidden();
  await blob(page).click();
  await expect(drawer(page).getByRole('button', { name: 'Shared', exact: true })).toBeVisible();
  expect(sharing.shares()).toHaveLength(2);
  expect(sharing.uploads()).toBe(2);
  await shareButton(page).click();
  await expect(sheet(page).getByRole('textbox', { name: 'Shared link' })).toHaveValue(sharing.shares()[1]!.url);

  // A request the server refuses outright is the other message: nothing was uploaded.
  await sheetButton(page, 'Done').click();
  await page.getByRole('button', { name: 'Back to activity' }).click();
  await page.keyboard.press('Escape');
  await comment(page, '#far', 'Refused by the server');
  await openConversation(page, 'Refused by the server');
  await page.route('https://sharing.blob.test/api/v1/shares', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 429, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":false,"error":"too-many"}' }) : route.fallback()));
  await shareButton(page).click();
  await sheetButton(page, 'Share and copy link').click();
  await expect(sheet(page).getByRole('alert')).toContainText('Nothing was uploaded. Your comment is still only on this device.');
  expect(sharing.shares()).toHaveLength(2);
  const stored = await threads(driver, page);
  expect(stored.find((thread) => thread.messages[0].body === 'Refused by the server').share).toBeUndefined();
});

test('sharing: a first name, Change name, expiry at the deadline, and another person on this device', async ({ page, driver }) => {
  test.skip(!HARNESS, 'Answers the sharing server’s address with its real code, from the stand-in page.');
  const sharing = await startSharing(page, driver, 'Blob user');
  await comment(page, '#hero', 'First conversation');
  await comment(page, '#intro', 'Second conversation');
  await openConversation(page, 'First conversation');

  // Someone still called "Blob user" names themselves before the first share.
  await shareButton(page).click();
  const nameField = sheet(page).getByRole('textbox', { name: 'Sharing as' });
  await expect(nameField).toBeFocused();
  await expect(sheetButton(page, 'Share and copy link')).toBeDisabled();
  await expect(sheet(page).getByText('Save your name to share.')).toBeVisible();
  // Saving fails: the typed name stays for another try, and Share stays off.
  sharing.net.down = true;
  await nameField.fill('Ada L.');
  await nameField.press('Enter');
  await expect(sheet(page).getByRole('alert')).toHaveText('Couldn’t save your name. Try again.');
  await expect(nameField).toHaveValue('Ada L.');
  await expect(sheetButton(page, 'Share and copy link')).toBeDisabled();
  expect(sharing.accountNames()).toEqual(['Blob user']);
  sharing.net.down = false;
  await nameField.press('Enter');
  await expect(sheet(page).locator('.share-person')).toContainText('Ada L.');
  await expect(sheetButton(page, 'Share and copy link')).toBeEnabled();
  expect(sharing.accountNames()).toEqual(['Ada L.']);
  await expect(drawer(page).getByLabel('Profile: Ada L.')).toBeAttached();
  // Cancel throws the edit away.
  await sheetButton(page, 'Change name').click();
  await expect(sheetButton(page, 'Share and copy link')).toBeDisabled();
  await nameField.fill('Never saved');
  await sheetButton(page, 'Cancel').click();
  await expect(sheet(page).locator('.share-person')).toContainText('Ada L.');
  expect(sharing.accountNames()).toEqual(['Ada L.']);
  expect(sharing.uploads()).toBe(0);

  // Shared for 7 days.
  await sheetButton(page, '7 days').click();
  await sheetButton(page, 'Share and copy link').click();
  await expect(sheet(page).getByRole('heading', { name: 'This conversation is shared' })).toBeVisible();
  const [made] = sharing.shares();
  expect(made!.expiresAt).toBe(made!.createdAt + 7 * DAY_MS);
  const grace = await sharing.recipient('Grace Hopper');
  expect((await grace.open(made!.url)).body.messages[0].author.name).toBe('Ada L.');
  await sheetButton(page, 'Done').click();

  // The name is changed from another conversation's panel (Save, this time), and shows on the earlier share.
  await page.getByRole('button', { name: 'Back to activity' }).click();
  await openConversation(page, 'Second conversation');
  await shareButton(page).click();
  await sheetButton(page, 'Change name').click();
  await nameField.fill('Ada Lovelace');
  await sheetButton(page, 'Save').click();
  await expect(sheet(page).locator('.share-person')).toContainText('Ada Lovelace');
  const renamed = await grace.open(made!.url);
  expect([renamed.body.share.owner.name, renamed.body.messages[0].author.name]).toEqual(['Ada Lovelace', 'Ada Lovelace']);
  expect(sharing.uploads()).toBe(1); // renaming and looking shared nothing more
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);

  // Reading and replying just before the end do not move the deadline; at the deadline it is over.
  sharing.setTime(made!.expiresAt! - 60_000);
  expect((await grace.reply(made!.url, 'Just in time')).status).toBe(200);
  expect((await grace.open(made!.url)).body.share.expiresAt).toBe(made!.expiresAt);
  await page.getByRole('button', { name: 'Back to activity' }).click();
  await openConversation(page, 'First conversation');
  await expect(drawer(page).locator('.message')).toHaveCount(2);
  await expect(drawer(page).getByRole('button', { name: 'Shared', exact: true })).toBeVisible();
  sharing.setTime(made!.expiresAt!);
  expect((await grace.open(made!.url)).status).toBe(410);
  // Reopening the drawer learns it has ended. The conversation, and the reply that came in, stay on the device.
  await drawer(page).getByRole('button', { name: 'Close Blob' }).click();
  await expect(drawer(page)).toBeHidden();
  await blob(page).click();
  await expect(drawer(page).getByText('Open · No longer shared')).toBeVisible();
  await expect(drawer(page).locator('.message')).toHaveCount(2);

  // Share again, this time opting in to carry Grace's reply over.
  await shareButton(page).click();
  await expect(sheet(page).getByRole('heading', { name: 'Share again' })).toBeVisible();
  await sheet(page).getByRole('checkbox').check();
  await sheetButton(page, 'Share and copy link').click();
  await expect(sheet(page).getByRole('heading', { name: 'This conversation is shared' })).toBeVisible();
  const fresh = sharing.shares().at(-1)!;
  expect(fresh.url).not.toBe(made!.url);
  expect((await grace.open(made!.url)).status).toBe(410);
  expect((await grace.open(fresh.url)).body.messages.map((m: any) => [m.body, m.author.name, m.carried])).toEqual([
    ['First conversation', 'Ada Lovelace', false],
    ['Just in time', 'Grace Hopper', true],
  ]);
  await sheetButton(page, 'Done').click();

  // Ada signs out; someone else signs in on this device. They get none of Ada's controls.
  await drawer(page).getByLabel('Profile: Ada Lovelace').click();
  await drawer(page).getByRole('button', { name: 'Sign out' }).click();
  await expect(drawer(page).getByText('Open · Saved on this device')).toBeVisible();
  await page.evaluate(() => void ((globalThis as any).__blobHarness.signIn.name = 'Alan Turing'));
  await drawer(page).getByRole('button', { name: 'Sign in with Google' }).click();
  await expect(drawer(page).getByLabel('Profile: Alan Turing')).toBeAttached();
  await drawer(page).getByLabel('Profile: Alan Turing').click(); // closes the menu
  await expect(drawer(page).getByText('Open · Saved on this device')).toBeVisible();
  await shareButton(page).click();
  await expect(sheet(page).getByRole('heading', { name: 'Share this conversation' })).toBeVisible();
  await expect(sheetButton(page, 'Share and copy link')).toBeDisabled();
  await expect(sheet(page).getByRole('textbox', { name: 'Shared link' })).toHaveCount(0);
  await expect(sheetButton(page, 'Stop sharing')).toHaveCount(0);
  expect(await drawer(page).evaluate((el, url) => (el.getRootNode() as ShadowRoot).innerHTML.includes(url), fresh.url)).toBe(false);
  expect(sharing.shares().at(-1)!.url).toBe(fresh.url); // Ada's link is untouched
  expect(sharing.accountNames()).toEqual(['Ada Lovelace', 'Grace Hopper', 'Alan Turing']);
});
