import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';
import { GoogleKeys } from '../../worker/api/src/google';
import { EMAIL_PICTURES } from '../../worker/api/src/pictures';
import { createServer, share, type Server } from '../unit/api-helpers';
import { id } from '../unit/helpers';
import { filesFrom, makeSigner, pass, type Signer } from '../unit/web-helpers';

/**
 * The recipients' web page, from opening a shared link to reading the
 * conversation, in Chromium.
 *
 * Real: the built page (`npm run build:recipient`), the browser's own cookies,
 * navigation and history, and the sharing server's request handler and
 * database statements, reached over HTTP on this machine.
 * Stood in for: Cloudflare (a small Node server passes requests to the
 * handler), the database engine (SQLite in Node), the mail service (the code
 * is read from what the server tried to send), and Google (a made-up page at
 * Google's address that answers as Google does, signed with a test key).
 * No test sends email or contacts Google.
 */

const BUILT = fileURLToPath(new URL('../../.output/recipient/', import.meta.url));
const CLIENT_ID = 'blob-test-client.apps.googleusercontent.com';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ENDED = 'This conversation is no longer shared.';

interface Site {
  origin: string;
  server: Server;
  /** How far ahead of the real clock the server's clock runs. Move it to pass a deadline. */
  ahead: number;
  /** Requests whose address contains this get no answer, as when the connection drops. */
  down: string | null;
  /** Every request the page made to the server's API, as "METHOD path". */
  asked: string[];
  /** How the Google stand-in answers. */
  google: 'approve' | 'cancel' | 'wrong-note' | 'wait';
  owner: string;
  /** The code in the latest email the server tried to send. */
  emailedCode(): string;
  link(code: string): string;
}

const test = base.extend<{ site: Site }>({
  site: async ({ context }, use) => {
    const google: Signer = await makeSigner();
    const stranger: Signer = await makeSigner();
    const server = createServer({ ASSETS: filesFrom(BUILT), RESEND_API_KEY: 're_not_a_real_key', OTP_FROM: 'Blob <no-reply@auth.davidokunlola.com>', GOOGLE_CLIENT_ID: CLIENT_ID });
    server.googleKeys = new GoogleKeys(async () => ({ keys: [google.publicKey], maxAgeMs: 3_600_000 }));
    server.clock.now = Date.now();
    const site: Site = {
      origin: '',
      server,
      ahead: 0,
      down: null,
      asked: [],
      google: 'approve',
      owner: await server.signIn('Olu Owner'),
      emailedCode: () => /\n([0-9]{6})\n/.exec(server.mail.sent.at(-1)!.text)![1]!,
      link: (code) => `${site.origin}/t/${code}`,
    };

    const http: HttpServer = createHttpServer(async (incoming, outgoing) => {
      try {
        const address = incoming.url ?? '/';
        if (address.startsWith('/api/')) site.asked.push(`${incoming.method} ${address}`);
        if (site.down && address.includes(site.down)) return void incoming.socket.destroy();
        const chunks: Buffer[] = [];
        for await (const chunk of incoming) chunks.push(chunk as Buffer);
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(name, value);
        const withBody = incoming.method !== 'GET' && incoming.method !== 'HEAD';
        server.clock.now = Date.now() + site.ahead;
        const answer = await pass(server, new Request(`${site.origin}${address}`, { method: incoming.method, headers, body: withBody ? Buffer.concat(chunks) : undefined }));
        outgoing.statusCode = answer.status;
        answer.headers.forEach((value, name) => {
          if (name !== 'set-cookie') outgoing.setHeader(name, value);
        });
        const cookies = answer.headers.getSetCookie();
        if (cookies.length) outgoing.setHeader('set-cookie', cookies);
        outgoing.end(Buffer.from(await answer.arrayBuffer()));
      } catch {
        outgoing.statusCode = 500;
        outgoing.end();
      }
    });
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    site.origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

    // Google's part. Whatever the page is sent to at Google's address is answered here.
    await context.route('https://accounts.google.com/**', async (route) => {
      const asked = new URL(route.request().url());
      const back = asked.searchParams.get('redirect_uri')!;
      const state = asked.searchParams.get('state')!;
      const now = Math.floor((Date.now() + site.ahead) / 1000);
      const note = await (site.google === 'wrong-note' ? stranger : google).sign({
        iss: 'https://accounts.google.com',
        aud: asked.searchParams.get('client_id'),
        sub: '112233445566778899000',
        name: 'Ada Lovelace',
        nonce: asked.searchParams.get('nonce'),
        iat: now - 5,
        exp: now + 3600,
      });
      const target = site.google === 'cancel' ? `${back}#error=access_denied&state=${state}` : `${back}#id_token=${note}&state=${state}`;
      const body = site.google === 'wait' ? '<title>Google stand-in</title><h1>Choose an account</h1>' : `<title>Google stand-in</title><script>location.replace(${JSON.stringify(target)})</script>`;
      await route.fulfill({ status: 200, contentType: 'text/html', body });
    });

    await use(site);
    // Stop taking requests, then drop the connections the browser is still holding open:
    // waiting for those first can outlast the test.
    const closed = new Promise((resolve) => http.close(resolve));
    http.closeAllConnections();
    await closed;
  },
});

/** Everything the browser complained about: script errors and anything the page's safety rules blocked. */
function complaints(page: Page): string[] {
  const seen: string[] = [];
  page.on('pageerror', (error) => seen.push(`error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) seen.push(`console: ${message.text()}`);
  });
  return seen;
}

const landing = (page: Page) => page.getByRole('heading', { name: 'Open this conversation' });
const codeBox = (page: Page) => page.getByLabel('6-digit verification code');

async function askForCode(page: Page, site: Site, address = 'ada@example.com') {
  const sent = site.server.mail.sent.length;
  await page.getByLabel('Email address').fill(address);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  expect(site.server.mail.sent.length).toBe(sent + 1);
  return site.emailedCode();
}

const wrongFor = (code: string) => (code === '111111' ? '222222' : '111111');

test('signed out: every link shows the same sign-in page, and the server is asked nothing', async ({ page, site }) => {
  const problems = complaints(page);
  const live = await share(site.server, site.owner);
  const stopped = await share(site.server, site.owner);
  await site.server.call('DELETE', `/shares/${stopped.code}`, { token: site.owner });

  const seen: string[] = [];
  for (const code of [live.code, stopped.code, 'never-existed-0123456789abcdef', 'x']) {
    const response = await page.goto(site.link(code));
    expect(response!.headers()['content-type']).toContain('text/html');
    await expect(landing(page)).toBeVisible();
    await expect(page).toHaveTitle('Blob · Shared conversation');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', 'Sign in to read and reply.');
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    // Nothing of the conversation, and not the server's raw answer.
    await expect(page.locator('body')).not.toContainText('Pricing');
    await expect(page.locator('body')).not.toContainText('not-found');
    seen.push(await page.locator('#root').innerHTML());
  }
  expect(new Set(seen).size).toBe(1);
  expect(site.asked).toEqual([]);
  expect(problems).toEqual([]);
});

test('email code: a wrong code keeps the reader on the link, the right one opens the conversation', async ({ page, site }) => {
  const problems = complaints(page);
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  const code = await askForCode(page, site);
  await expect(page.getByText('a•••@example.com')).toBeVisible();

  await codeBox(page).fill(wrongFor(code));
  await expect(page.getByRole('alert')).toHaveText('That code didn’t work. Check your most recent code.');
  await expect(codeBox(page)).toHaveValue('');
  expect(page.url()).toBe(site.link(link));
  await expect(page.locator('body')).not.toContainText('Is this price right?');

  await codeBox(page).fill(code);
  await expect(page.getByRole('heading', { name: 'Pricing' })).toBeVisible();
  await expect(page.getByText('Is this price right?')).toBeVisible();
  await expect(page.getByText('Shared by Olu Owner')).toBeVisible();
  await expect(page.getByText('Pinned to:')).toBeVisible();
  // The cleaned address the owner shared, never the one with a token in it.
  await expect(page.locator('.recipient-address')).not.toContainText('SECRET');
  expect(page.url()).toBe(site.link(link));

  // The session is a cookie scripts cannot read; the page can see only the "signed in" marker.
  expect(await page.evaluate(() => document.cookie)).toBe('blob_in=1');
  const cookies = await page.context().cookies();
  expect(cookies.find((cookie) => cookie.name === 'blob_session')).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
  // Nothing of the sign-in is left in the tab: no digits, no address, no secret.
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).toBe('{}');
  expect(problems).toEqual([]);
});

test('already signed in: a link opens straight to the conversation, in this tab and a new one', async ({ page, site, context }) => {
  const first = await share(site.server, site.owner);
  const second = await share(site.server, site.owner, { page: { url: 'https://example.com/about', title: 'About us' }, messages: [{ id: id(), body: 'Who wrote this page?', createdAt: Date.now() - MINUTE }] });
  await page.goto(site.link(first.code));
  await codeBox(page).fill(await askForCode(page, site));
  await expect(page.getByText('Is this price right?')).toBeVisible();

  await page.reload();
  await expect(page.getByText('Is this price right?')).toBeVisible();
  await expect(landing(page)).toHaveCount(0);

  const other = await context.newPage();
  await other.goto(site.link(second.code));
  await expect(other.getByRole('heading', { name: 'About us' })).toBeVisible();
  await expect(other.getByText('Who wrote this page?')).toBeVisible();
  await expect(landing(other)).toHaveCount(0);
});

test('an expired code: the reader is told, sends a new one, and lands on the same link', async ({ page, site }) => {
  await page.clock.install();
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  const old = await askForCode(page, site);

  // The server's deadline passes while the page still thinks there is time: the server decides.
  site.ahead += 11 * MINUTE;
  await codeBox(page).fill(old);
  await expect(page.getByRole('heading', { name: 'Your code has expired' })).toBeVisible();
  await expect(page.getByText('Request a new code to continue.')).toBeVisible();
  expect(page.url()).toBe(site.link(link));
  await expect(page.locator('body')).not.toContainText('Is this price right?');

  // A minute must pass between codes for one address.
  await page.clock.fastForward(11 * MINUTE);
  await page.getByRole('button', { name: 'Send a new code' }).click();
  await expect(page.getByRole('status')).toHaveText('New code sent. Use the most recent code.');
  const fresh = site.emailedCode();
  expect(site.server.mail.sent).toHaveLength(2);
  await codeBox(page).fill(fresh);
  await expect(page.getByText('Is this price right?')).toBeVisible();
  expect(page.url()).toBe(site.link(link));
});

test('a code whose answer is lost: Retry asks about the same try, and it counts once', async ({ page, site }) => {
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  const code = await askForCode(page, site);

  site.down = '/sign-in/email/verify';
  await codeBox(page).fill(wrongFor(code));
  await expect(page.getByRole('alert')).toHaveText('Couldn’t confirm sign-in.');
  await expect(codeBox(page)).toHaveValue(wrongFor(code));
  site.down = null;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toHaveText('That code didn’t work. Check your most recent code.');

  await codeBox(page).fill(code);
  await expect(page.getByText('Is this price right?')).toBeVisible();
});

test('changing the address: back to the first screen with it filled in, and the same address sends no second email', async ({ page, site }) => {
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  const code = await askForCode(page, site, 'ada@example.com');

  await page.getByRole('button', { name: 'Change email' }).click();
  await expect(landing(page)).toBeVisible();
  await expect(page.getByLabel('Email address')).toHaveValue('ada@example.com');
  // The same address while its code is still good: straight back, no new email.
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  expect(site.server.mail.sent).toHaveLength(1);

  // A reload keeps the waiting code (not its digits) and the link.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  await expect(codeBox(page)).toHaveValue('');

  // A different address gets its own code, and the first address's code stops working.
  await page.getByRole('button', { name: 'Use another sign-in method' }).click();
  const second = await askForCode(page, site, 'grace@example.com');
  await expect(page.getByText('g•••@example.com')).toBeVisible();
  if (code !== second) {
    await codeBox(page).fill(code);
    await expect(page.getByRole('alert')).toHaveText('That code didn’t work. Check your most recent code.');
  }
  await codeBox(page).fill(second);
  await expect(page.getByText('Is this price right?')).toBeVisible();
  expect(page.url()).toBe(site.link(link));
});

test('a code that cannot be sent: the first screen says so and keeps the address', async ({ page, site }) => {
  const { code: link } = await share(site.server, site.owner);
  site.server.mail.failing = true;
  await page.goto(site.link(link));
  await page.getByLabel('Email address').fill('ada@example.com');
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t start sign-in. Please try again.');
  await expect(page.getByLabel('Email address')).toHaveValue('ada@example.com');
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toHaveCount(0);

  site.server.mail.failing = false;
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  expect(page.url()).toBe(site.link(link));
});

test('a stopped link: signing in works, and the conversation stays private', async ({ page, site }) => {
  const stopped = await share(site.server, site.owner);
  const live = await share(site.server, site.owner, { page: { url: 'https://example.com/about', title: 'About us' } });
  await page.goto(site.link(stopped.code));
  const code = await askForCode(page, site);
  // The owner stops sharing while the reader is looking for their code.
  await site.server.call('DELETE', `/shares/${stopped.code}`, { token: site.owner });
  await codeBox(page).fill(code);

  await expect(page.getByRole('heading', { name: ENDED })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Pricing');
  await expect(page.locator('body')).not.toContainText('Is this price right?');
  expect(page.url()).toBe(site.link(stopped.code));
  await page.reload();
  await expect(page.getByRole('heading', { name: ENDED })).toBeVisible();

  // The sign-in itself succeeded: another link opens without signing in again.
  await page.goto(site.link(live.code));
  await expect(page.getByRole('heading', { name: 'About us' })).toBeVisible();
  // A link that never existed reads the same as one that ended.
  await page.goto(site.link('never-existed-0123456789abcdef'));
  await expect(page.getByRole('heading', { name: ENDED })).toBeVisible();
});

test('a timed link: shows its expiry date, and is gone at the deadline', async ({ page, site }) => {
  const timed = await share(site.server, site.owner, { expires: '7d' });
  await page.goto(site.link(timed.code));
  await codeBox(page).fill(await askForCode(page, site));
  await expect(page.getByText('Is this price right?')).toBeVisible();
  await expect(page.getByText(/Link expires \d{1,2} \w+ \d{4}|Link expires \w+ \d{1,2}, \d{4}/)).toBeVisible();

  site.ahead += 7 * DAY - 2 * MINUTE;
  await page.reload();
  await expect(page.getByText('Is this price right?')).toBeVisible();
  site.ahead += 3 * MINUTE;
  await page.reload();
  await expect(page.getByRole('heading', { name: ENDED })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Is this price right?');
});

test('Google: signing in returns to the same link and opens the conversation', async ({ page, site }) => {
  const problems = complaints(page);
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByText('Is this price right?')).toBeVisible();
  expect(page.url()).toBe(site.link(link));

  // Google's note was taken out of the address and the history: Back does not bring it back.
  expect(site.asked.filter((line) => line.includes('/sign-in/google'))).toEqual(['POST /api/v1/web/sign-in/google/start', 'POST /api/v1/web/sign-in/google']);
  const cookies = await page.context().cookies();
  expect(cookies.map((cookie) => cookie.name).sort()).toEqual(['blob_in', 'blob_session']);
  expect(await page.evaluate(() => sessionStorage.getItem('blob:notice'))).toBeNull();
  await page.goBack();
  expect(page.url()).not.toContain('id_token');
  expect(problems).toEqual([]);
});

test('Google cancelled: back on the same link with no message, and a second try works', async ({ page, site }) => {
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));

  // Pressing Cancel on Google's screen.
  site.google = 'cancel';
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  // The sign-in screen is on show before the trip to Google as well as after it,
  // so wait for the whole trip: the page telling the server about the answer, then the link again.
  await expect.poll(() => site.asked.filter((request) => request === 'POST /api/v1/web/sign-in/google').length).toBe(1);
  await page.waitForURL(site.link(link));
  await expect(landing(page)).toBeVisible();
  await expect(page.locator('.recipient-status')).toHaveText('');
  await expect(page.locator('body')).not.toContainText('Is this price right?');
  await expect.poll(async () => (await page.context().cookies()).map((cookie) => cookie.name)).toEqual([]);

  // Leaving Google's screen with the browser's Back button.
  site.google = 'wait';
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Choose an account' })).toBeVisible();
  await page.goBack();
  await expect(landing(page)).toBeVisible();
  expect(page.url()).toBe(site.link(link));
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();

  site.google = 'approve';
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByText('Is this price right?')).toBeVisible();
  expect(page.url()).toBe(site.link(link));
});

test('Google cancelled while a code is waiting: back to typing the code, on the same link', async ({ page, site }) => {
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  const code = await askForCode(page, site);
  await page.getByRole('button', { name: 'Use another sign-in method' }).click();
  site.google = 'cancel';
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the 6-digit code' })).toBeVisible();
  expect(page.url()).toBe(site.link(link));
  await codeBox(page).fill(code);
  await expect(page.getByText('Is this price right?')).toBeVisible();
  expect(site.server.mail.sent).toHaveLength(1);
});

test('Google fails: back on the same link with "Couldn’t sign in", once', async ({ page, site }) => {
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  // A note Google did not sign.
  site.google = 'wrong-note';
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('status')).toHaveText('Couldn’t sign in. Try again.');
  expect(page.url()).toBe(site.link(link));
  expect((await page.context().cookies()).map((cookie) => cookie.name)).toEqual([]);
  await page.reload();
  await expect(page.locator('.recipient-status')).toHaveText('');

  site.google = 'approve';
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByText('Is this price right?')).toBeVisible();
  expect(page.url()).toBe(site.link(link));
});

test('the connection drops while opening: the reader stays signed in and can try again', async ({ page, site }) => {
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  await codeBox(page).fill(await askForCode(page, site));
  await expect(page.getByText('Is this price right?')).toBeVisible();

  site.down = '/shares/';
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Couldn’t open this conversation.' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Is this price right?');
  site.down = null;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Is this price right?')).toBeVisible();
  expect(page.url()).toBe(site.link(link));
});

test('reading: the original comment, three replies, then the rest in place', async ({ page, site }) => {
  const root = id();
  const shared = await share(site.server, site.owner, {
    messages: [
      { id: root, body: 'Is this price right?', createdAt: Date.now() - 10 * MINUTE },
      { id: id(), body: 'Reply one, from the owner', createdAt: Date.now() - 9 * MINUTE, replyTo: root },
    ],
  });
  const grace = await site.server.signIn('Grace Hopper');
  for (const body of ['Reply two', 'Reply three', 'Reply four', 'Reply five <b>not bold</b>']) {
    site.server.clock.now += 1000;
    const reply = await site.server.call('POST', `/shares/${shared.code}/messages`, { token: grace, body: { id: id(), body, replyTo: root } });
    expect(reply.body.ok).toBe(true);
  }

  await page.goto(site.link(shared.code));
  await codeBox(page).fill(await askForCode(page, site));
  const words = page.locator('.recipient-words');
  await expect(words).toHaveText(['Is this price right?', 'Reply one, from the owner', 'Reply two', 'Reply three']);
  const more = page.getByRole('button', { name: 'View 2 more replies' });
  await more.click();
  await expect(words).toHaveText(['Is this price right?', 'Reply one, from the owner', 'Reply two', 'Reply three', 'Reply four', 'Reply five <b>not bold</b>']);
  await expect(more).toHaveCount(0);
  // What people wrote is shown as text, never as markup.
  await expect(page.locator('.recipient-words b')).toHaveCount(0);
  await expect(page.locator('.recipient-byline strong')).toHaveText(['Olu Owner', 'Olu Owner', 'Grace Hopper', 'Grace Hopper', 'Grace Hopper', 'Grace Hopper']);
});

test('reading: exactly one hidden reply is counted in the singular, three or fewer show no button', async ({ page, site }) => {
  const root = id();
  const four = await share(site.server, site.owner, {
    messages: [{ id: root, body: 'Original', createdAt: Date.now() - 10 * MINUTE }, ...[1, 2, 3, 4].map((n) => ({ id: id(), body: `Reply ${n}`, createdAt: Date.now() - (9 - n) * MINUTE, replyTo: root }))],
  });
  const three = await share(site.server, site.owner, {
    messages: [{ id: root, body: 'Original', createdAt: Date.now() - 10 * MINUTE }, ...[1, 2, 3].map((n) => ({ id: id(), body: `Reply ${n}`, createdAt: Date.now() - (9 - n) * MINUTE, replyTo: root }))],
  });
  await page.goto(site.link(four.code));
  await codeBox(page).fill(await askForCode(page, site));
  await expect(page.getByRole('button', { name: 'View 1 more reply' })).toBeVisible();
  await page.goto(site.link(three.code));
  await expect(page.locator('.recipient-words')).toHaveCount(4);
  await expect(page.getByRole('button', { name: /more repl/ })).toHaveCount(0);
});

test('reading: the replies are counted, revealing the rest moves to the first of them, and on a phone nothing runs off the side', async ({ page, site }) => {
  const problems = complaints(page);
  const root = id();
  const shared = await share(site.server, site.owner, {
    messages: [
      { id: root, body: 'Is this price right? It was lower on the old page, and the yearly plan seems to be missing.', createdAt: Date.now() - 50 * MINUTE },
      { id: id(), body: 'Good catch. The yearly plan moved under “Compare plans”.', createdAt: Date.now() - 40 * MINUTE, replyTo: root },
    ],
  });
  const grace = await site.server.signIn('Grace Hopper');
  for (const body of ['Then the table is out of date too.', 'Short one', 'A line\nbreak, kept as typed.', `One long word: ${'wide'.repeat(60)}`]) {
    site.server.clock.now += 1000;
    const reply = await site.server.call('POST', `/shares/${shared.code}/messages`, { token: grace, body: { id: id(), body, replyTo: root } });
    expect(reply.body.ok).toBe(true);
  }

  await page.goto(site.link(shared.code));
  await codeBox(page).fill(await askForCode(page, site));
  await expect(page.getByRole('heading', { name: '5 replies' })).toBeVisible();
  // One round tile per message, with the first letter of who wrote it; hidden from screen readers, who hear the name.
  await expect(page.locator('.recipient-avatar')).toHaveText(['O', 'O', 'G', 'G']);

  await page.getByRole('button', { name: 'View 2 more replies' }).focus();
  await page.keyboard.press('Enter');
  const replies = page.locator('.recipient-messages > li');
  await expect(replies).toHaveCount(5);
  await expect(replies.nth(3)).toBeFocused();
  await expect(page.getByRole('heading', { name: '5 replies' })).toBeVisible();

  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await expect(replies.nth(4)).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test('signing out: back to the sign-in screen on the same link, and it stays that way', async ({ page, site }) => {
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  await codeBox(page).fill(await askForCode(page, site));
  await expect(page.getByText('Is this price right?')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(landing(page)).toBeVisible();
  expect(page.url()).toBe(site.link(link));
  expect((await page.context().cookies()).map((cookie) => cookie.name)).toEqual([]);
  await page.reload();
  await expect(landing(page)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Is this price right?');
});

test('the pictures move gently, and not at all for someone who asked for less motion', async ({ page, site }) => {
  await page.goto(site.link('any-link-0123456789abcdef'));
  await expect(landing(page)).toBeVisible();
  const moving = () =>
    page.evaluate(() => [...document.querySelectorAll('.recipient-flower, .recipient-tags img')].map((picture) => getComputedStyle(picture).animationName));
  expect(await moving()).toEqual(['recipient-rock', 'recipient-rock', 'recipient-rock', 'recipient-turn']);
  // The tilt each picture was designed with is untouched: the movement is added to it.
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.recipient-flower')!).transform)).not.toBe('none');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await moving()).toEqual(['none', 'none', 'none', 'none']);
});

test('on a phone: the sign-in page and the conversation fit without sideways scrolling', async ({ page, site }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { code: link } = await share(site.server, site.owner);
  await page.goto(site.link(link));
  await expect(landing(page)).toBeVisible();
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(await fits()).toBe(true);
  const code = await askForCode(page, site);
  expect(await fits()).toBe(true);
  await codeBox(page).fill(code);
  await expect(page.getByText('Is this price right?')).toBeVisible();
  expect(await fits()).toBe(true);
});

/*
 * Blob's two public pages, at / and /privacy. They are plain pages built beside
 * the recipients' one and served by the same handler.
 */

test('home and privacy: each leads to the other, with no script, no cookie and nothing asked of the server', async ({ page, site }) => {
  const seen = complaints(page);
  const fetched: string[] = [];
  page.on('request', (request) => fetched.push(request.url()));

  await page.goto(`${site.origin}/`);
  await expect(page).toHaveTitle('Blob · Comments on any website');
  await expect(page.getByRole('heading', { level: 1, name: 'Leave comments on any website' })).toBeVisible();
  // What signing in with Google is for, and what Blob gets, is said on the home page itself.
  await expect(page.getByRole('main')).toContainText('Blob asks Google for one thing: who you are');
  await expect(page.getByRole('main')).toContainText('It does not ask for your email address');
  await expect(page.getByRole('main').getByRole('link', { name: 'github.com/aboki-jay/blob' })).toHaveAttribute('href', 'https://github.com/aboki-jay/blob');
  // Blob is in the Chrome Web Store, and the home page leads there: once, as a plain
  // link to Blob's own listing. A link is not a request: nothing is fetched from the
  // store unless someone follows it (the list of what was fetched is checked below).
  const add = page.getByRole('link', { name: 'Add to Chrome' });
  await expect(add).toHaveCount(1);
  await expect(page.getByRole('main').getByRole('link', { name: 'Add to Chrome' })).toBeVisible();
  await expect(add).toHaveAttribute('href', 'https://chromewebstore.google.com/detail/blob/dfianbjppajkhplpodmafkdpgghmnpfj');
  await expect(add).toHaveAttribute('rel', 'noopener');
  // Every link that leaves Blob's address is one of the three the page is meant to have.
  expect(await page.locator('a[href]').evaluateAll((links) => [...new Set(links.map((link) => link.getAttribute('href')!).filter((href) => !href.startsWith('/')))].sort())).toEqual([
    'https://chromewebstore.google.com/detail/blob/dfianbjppajkhplpodmafkdpgghmnpfj',
    'https://github.com/aboki-jay/blob',
    'mailto:blob@davidokunlola.com',
  ]);

  await page.getByRole('link', { name: 'Read the privacy policy' }).click();
  await expect(page).toHaveURL(`${site.origin}/privacy`);
  await expect(page).toHaveTitle('Blob · Privacy policy');
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  const policy = page.getByRole('main');
  for (const said of ['Continue with Google', 'Google’s account number', 'Resend', 'Cloudflare', 'Stop sharing', 'no analytics', 'blob@davidokunlola.com']) await expect(policy).toContainText(said);

  // The footer and the name in the header both lead home.
  await page.getByRole('contentinfo').getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(`${site.origin}/`);
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy policy' }).click();
  await expect(page).toHaveURL(`${site.origin}/privacy`);
  await page.getByRole('banner').getByRole('link', { name: 'Blob' }).click();
  await expect(page).toHaveURL(`${site.origin}/`);

  for (const path of ['/', '/privacy']) {
    await page.goto(`${site.origin}${path}`);
    // Nothing runs on the page, nothing is styled in place, and every picture arrived.
    expect(await page.locator('script').count()).toBe(0);
    expect(await page.locator('[style]').count()).toBe(0);
    expect(await page.locator('img').evaluateAll((pictures) => pictures.filter((picture) => !(picture as HTMLImageElement).complete || (picture as HTMLImageElement).naturalWidth === 0).length)).toBe(0);
    // Blob's own typefaces, from Blob's own address.
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', /Geist/);
    expect(await page.evaluate(() => document.fonts.ready.then(() => [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family.replace(/"/g, '')).sort()))).toEqual(['Geist', 'Inter']);
  }

  // Every file came from this address, the server's API was never asked, and no cookie exists.
  expect(fetched.filter((address) => !address.startsWith(`${site.origin}/`) && !address.startsWith('data:'))).toEqual([]);
  expect(site.asked).toEqual([]);
  expect(await page.context().cookies()).toEqual([]);
  expect(seen).toEqual([]);
});

test('home and privacy: readable with scripts switched off, and on a phone nothing runs off the side', async ({ browser, site }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 640 } });
  const page = await context.newPage();
  try {
    for (const [path, heading] of [['/', 'Leave comments on any website'], ['/privacy', 'Privacy policy']] as const) {
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({ width, height: 640 });
        await page.goto(`${site.origin}${path}`);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        // The widest thing on the page is no wider than the page.
        const widest = Math.max(...(await page.locator('body *').evaluateAll((all) => all.map((one) => Math.ceil(one.getBoundingClientRect().right)))));
        expect([path, width, widest <= width]).toEqual([path, width, true]);
      }
    }
    await expect(page.getByRole('link', { name: 'Home' })).toBeVisible();
  } finally {
    await context.close();
  }
});

/*
 * The pictures in the sign-in email, at /email/. They are copied into the built
 * folder by the same build as the page and handed out by the same handler.
 */

test('the sign-in email’s pictures: the built files are the approved ones, shown as pictures, with no cookie and no trace', async ({ page, site }) => {
  for (const name of EMAIL_PICTURES) {
    const answer = await page.request.get(`${site.origin}/email/${name}?who=someone`);
    expect([name, answer.status(), answer.headers()['content-type']]).toEqual([name, 200, 'image/png']);
    expect(answer.headers()['cross-origin-resource-policy']).toBe('cross-origin');
    expect(answer.headers()['set-cookie']).toBeUndefined();
    // Byte for byte the file in docs/email/assets.
    expect((await answer.body()).equals(readFileSync(fileURLToPath(new URL(`../../docs/email/assets/${name}`, import.meta.url))))).toBe(true);
  }
  // A browser draws each one, from another site's page as a mail app would.
  await page.setContent(EMAIL_PICTURES.map((name) => `<img src="${site.origin}/email/${name}">`).join(''));
  await expect.poll(() => page.locator('img').evaluateAll((pictures) => pictures.map((picture) => (picture as HTMLImageElement).naturalWidth > 0))).toEqual(EMAIL_PICTURES.map(() => true));

  // Nothing else in that folder's place, and nobody was signed in, counted or remembered.
  expect((await page.request.get(`${site.origin}/email/`)).status()).toBe(404);
  expect((await page.request.get(`${site.origin}/email/index.html`)).status()).toBe(404);
  expect(await page.context().cookies()).toEqual([]);
  expect(site.asked).toEqual([]);
});
