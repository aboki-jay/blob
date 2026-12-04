import { beforeAll, describe, expect, it } from 'vitest';
import { GoogleKeys } from '../../worker/api/src/google';
import { DAY, START, createServer, share, type Server } from './api-helpers';
import { id } from './helpers';
import { makeSigner, onePage, pass, type Signer } from './web-helpers';

/**
 * The server routes behind the recipients' web page: the page itself at
 * /t/<code>, and /api/v1/web/..., where the session is a cookie.
 *
 * The real request handler and database statements, with a stand-in database,
 * a stand-in mail service, a made-up page in place of the built one, and
 * tests playing Google's part.
 */

const HOST = 'http://localhost';
const PAGE = '<!doctype html><title>Blob · Shared conversation</title><div id="root"></div>';
const CLIENT_ID = 'blob-test-client.apps.googleusercontent.com';
const ADA = 'ada@example.com';

let google: Signer;
beforeAll(async () => {
  google = await makeSigner();
});

function setup(over: Record<string, unknown> = {}) {
  const server = createServer({ ASSETS: onePage(PAGE), RESEND_API_KEY: 're_not_a_real_key', OTP_FROM: 'Blob <no-reply@auth.davidokunlola.com>', GOOGLE_CLIENT_ID: CLIENT_ID, ...over });
  server.googleKeys = new GoogleKeys(async () => ({ keys: [google.publicKey], maxAgeMs: 3_600_000 }));
  return server;
}

interface Answer {
  status: number;
  body: Record<string, any>;
  headers: Headers;
  /** Cookies this answer set, by name. An empty value means the cookie was taken away. */
  cookies: Record<string, string>;
  setCookie: string[];
}

/** A browser's cookies for one site: kept between requests, as a browser would. */
type Jar = Record<string, string>;

/** A request as Blob's own page would make it, unless `from` or `site` say otherwise. */
async function web(server: Server, method: string, path: string, options: { jar?: Jar; body?: unknown; from?: string | null; site?: string | null; bearer?: string } = {}): Promise<Answer> {
  const headers: Record<string, string> = {};
  const from = options.from === undefined ? (method === 'GET' ? null : HOST) : options.from;
  if (from !== null) headers.origin = from;
  const site = options.site === undefined ? 'same-origin' : options.site;
  if (site !== null) headers['sec-fetch-site'] = site;
  if (options.jar && Object.keys(options.jar).length) headers.cookie = Object.entries(options.jar).map(([name, value]) => `${name}=${value}`).join('; ');
  if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await pass(server, new Request(`${HOST}${path}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) }));
  const setCookie = response.headers.getSetCookie();
  const cookies: Record<string, string> = {};
  for (const line of setCookie) {
    const [pair] = line.split(';');
    const at = pair!.indexOf('=');
    cookies[pair!.slice(0, at)] = pair!.slice(at + 1);
    if (options.jar) {
      if (pair!.slice(at + 1) === '') delete options.jar[pair!.slice(0, at)];
      else options.jar[pair!.slice(0, at)] = pair!.slice(at + 1);
    }
  }
  const text = await response.text();
  let body: Record<string, any> = {};
  try {
    body = JSON.parse(text);
  } catch {
    body = { text };
  }
  return { status: response.status, body, headers: response.headers, cookies, setCookie };
}

/** Signs someone in on the web page with an emailed code and returns their browser's cookies. */
async function signInByEmail(server: Server, email = ADA): Promise<Jar> {
  const jar: Jar = {};
  const asked = await web(server, 'POST', '/api/v1/web/sign-in/email/request', { jar, body: { email } });
  const code = /\n([0-9]{6})\n/.exec(server.mail.sent.at(-1)!.text)![1]!;
  const verified = await web(server, 'POST', '/api/v1/web/sign-in/email/verify', { jar, body: { challengeId: asked.body.challenge.id, code, attemptId: id() } });
  expect(verified.body.result).toBe('accepted');
  return jar;
}

describe('the page at /t/<code>', () => {
  it('is the same for a live link, an ended one and one that never existed, and asks the database nothing', async () => {
    const server = setup();
    const owner = await server.signIn('Owner');
    const live = await share(server, owner);
    const ended = await share(server, owner);
    await server.call('DELETE', `/shares/${ended.code}`, { token: owner });
    const before = server.db.total.trips;

    const answers = [];
    for (const code of [live.code, ended.code, 'never-existed-0123456789abcdef', 'x', '%3Cscript%3E']) answers.push(await web(server, 'GET', `/t/${code}`, { site: 'none' }));
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      expect(answer.body.text).toBe(PAGE);
      expect(answer.setCookie).toEqual([]);
      expect(Object.fromEntries(answer.headers)).toEqual(Object.fromEntries(answers[0]!.headers));
    }
    expect(server.db.total.trips).toBe(before);
    // Nothing about any conversation is in the page.
    expect(PAGE).not.toContain(live.code);
  });

  it('is sent with headers that keep the link private and the page out of frames', async () => {
    const page = await web(setup(), 'GET', '/t/some-code-0123456789abcdef', { site: 'none' });
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    const policy = page.headers.get('content-security-policy')!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain('unsafe');
    // Any other website may not read it.
    expect(page.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('serves the Google return page, and nothing at any other address', async () => {
    const server = setup();
    expect((await web(server, 'GET', '/auth/google', { site: 'cross-site' })).body.text).toBe(PAGE);
    for (const path of ['/t', '/t/', '/t/a/b', '/index.html', '/home.html', '/privacy.html', '/privacy/', '/privacy/x', '//', '/auth', '/favicon.ico']) {
      const answer = await web(server, 'GET', path, { site: 'none' });
      expect([path, answer.status, answer.body.error]).toEqual([path, 404, 'not-found']);
    }
    expect((await web(server, 'POST', '/t/some-code', { body: {} })).status).toBe(405);
    // A copy of the server with no built page has no page: the API works as before.
    const bare = createServer();
    expect((await web(bare, 'GET', '/t/some-code')).body).toEqual({ ok: false, error: 'not-found' });
    expect((await bare.call('GET', '/health')).body.ok).toBe(true);
  });
});

describe('Blob’s home page and privacy policy', () => {
  const HOME = '<!doctype html><title>Blob · Comments on any website</title><h1>Leave comments on any website</h1>';
  const PRIVACY = '<!doctype html><title>Blob · Privacy policy</title><h1>Privacy policy</h1>';
  const withPages = (over: Record<string, unknown> = {}) => setup({ ASSETS: onePage(PAGE, { '/home.html': HOME, '/privacy.html': PRIVACY }), ...over });

  it('are served at / and /privacy, each its own page', async () => {
    const server = withPages();
    const home = await web(server, 'GET', '/', { site: 'none' });
    const privacy = await web(server, 'GET', '/privacy', { site: 'none' });
    expect([home.status, home.body.text]).toEqual([200, HOME]);
    expect([privacy.status, privacy.body.text]).toEqual([200, PRIVACY]);
    // A shared link still gets the page for recipients, not either of these.
    expect((await web(server, 'GET', '/t/some-code', { site: 'none' })).body.text).toBe(PAGE);
    // HEAD says the page is there without sending it.
    const head = await pass(server, new Request(`${HOST}/privacy`, { method: 'HEAD' }));
    expect([head.status, await head.text()]).toEqual([200, '']);
  });

  it('are the same for everyone: signed in or not, from another site or none, with nothing asked of the database and no cookie set', async () => {
    const server = withPages();
    const jar = await signInByEmail(server);
    const before = server.db.total.trips;
    for (const path of ['/', '/privacy']) {
      const answers = [
        await web(server, 'GET', path, { site: 'none' }),
        await web(server, 'GET', path, { site: 'cross-site' }),
        await web(server, 'GET', path, { jar, site: 'same-origin' }),
      ];
      for (const answer of answers) {
        expect(answer.status).toBe(200);
        expect(answer.body.text).toBe(answers[0]!.body.text);
        expect(answer.setCookie).toEqual([]);
        expect(Object.fromEntries(answer.headers)).toEqual(Object.fromEntries(answers[0]!.headers));
      }
    }
    expect(server.db.total.trips).toBe(before);
  });

  it('are sent with headers that allow no script at all and keep them out of frames, and may be found by search', async () => {
    for (const path of ['/', '/privacy']) {
      const page = await web(withPages(), 'GET', path, { site: 'none' });
      expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(page.headers.get('x-frame-options')).toBe('DENY');
      expect(page.headers.get('x-content-type-options')).toBe('nosniff');
      expect(page.headers.get('referrer-policy')).toBe('no-referrer');
      const policy = page.headers.get('content-security-policy')!;
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("style-src 'self'");
      expect(policy).toContain("frame-ancestors 'none'");
      // No script may run and the page may talk to nothing: neither is named, so "none" applies.
      expect(policy).not.toContain('script-src');
      expect(policy).not.toContain('connect-src');
      expect(policy).not.toContain('unsafe');
      // Unlike a shared link, these are for anyone to find.
      expect(page.headers.get('x-robots-tag')).toBeNull();
      expect(page.headers.get('access-control-allow-origin')).toBeNull();
    }
    // A shared link is still kept out of search results.
    expect((await web(withPages(), 'GET', '/t/some-code', { site: 'none' })).headers.get('x-robots-tag')).toContain('noindex');
  });

  it('can only be read: nothing else is at these addresses, and a server without the built pages has none', async () => {
    const server = withPages();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      expect([method, (await web(server, method, '/', { body: {} })).status]).toEqual([method, 405]);
      expect([method, (await web(server, method, '/privacy', { body: {} })).status]).toEqual([method, 405]);
    }
    // Built without them (as the made-up page in the other tests is): no home page, and shared links still open.
    const without = setup();
    expect((await web(without, 'GET', '/', { site: 'none' })).body).toEqual({ ok: false, error: 'not-found' });
    expect((await web(without, 'GET', '/privacy', { site: 'none' })).body).toEqual({ ok: false, error: 'not-found' });
    expect((await web(without, 'GET', '/t/some-code', { site: 'none' })).status).toBe(200);
    expect((await web(createServer(), 'GET', '/')).body).toEqual({ ok: false, error: 'not-found' });
  });
});

describe('signing in on the web page', () => {
  it('puts the session in a cookie scripts cannot read, and never hands the page the secret', async () => {
    const server = setup();
    const jar: Jar = {};
    const asked = await web(server, 'POST', '/api/v1/web/sign-in/email/request', { jar, body: { email: ADA } });
    expect(asked.body.challenge.maskedEmail).toBe('a•••@example.com');
    const code = /\n([0-9]{6})\n/.exec(server.mail.sent.at(-1)!.text)![1]!;
    const verified = await web(server, 'POST', '/api/v1/web/sign-in/email/verify', { body: { challengeId: asked.body.challenge.id, code, attemptId: id() } });

    expect(verified.body).toEqual({ ok: true, result: 'accepted', account: { name: 'Blob user', ref: expect.any(String) }, expiresAt: START + 30 * DAY });
    expect(JSON.stringify(verified.body)).not.toContain(verified.cookies.blob_session);
    const session = verified.setCookie.find((line) => line.startsWith('blob_session='))!;
    expect(session).toMatch(/^blob_session=[A-Za-z0-9_-]{20,}; Path=\/; Max-Age=2592000; SameSite=Strict; HttpOnly$/);
    // The marker says only "probably signed in". It is the one cookie the page can read.
    expect(verified.setCookie.find((line) => line.startsWith('blob_in='))).toBe('blob_in=1; Path=/; Max-Age=2592000; SameSite=Strict');
    expect(verified.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('uses cookies no other address can set when served over https', async () => {
    const server = setup();
    const response = await pass(server, new Request('https://blob.davidokunlola.com/api/v1/web/sign-in/google/start', { method: 'POST', headers: { origin: 'https://blob.davidokunlola.com', 'sec-fetch-site': 'same-origin' }, body: '{}' }));
    expect(response.headers.getSetCookie()[0]).toMatch(/^__Host-blob_google=[A-Za-z0-9_.-]+; Path=\/; Max-Age=600; SameSite=Strict; HttpOnly; Secure$/);
  });

  it('leaves the extension answers as they were: a secret in the answer, no cookie', async () => {
    const server = setup();
    const asked = await server.call('POST', '/sign-in/email/request', { body: { email: ADA } });
    const code = /\n([0-9]{6})\n/.exec(server.mail.sent.at(-1)!.text)![1]!;
    const response = await pass(server, new Request(`${HOST}/api/v1/sign-in/email/verify`, { method: 'POST', body: JSON.stringify({ challengeId: asked.body.challenge.id, code, attemptId: id() }) }));
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(await response.json()).toEqual({ ok: true, result: 'accepted', token: expect.stringMatching(/^[A-Za-z0-9_-]{20,}$/), account: { name: 'Blob user', ref: expect.any(String) }, expiresAt: START + 30 * DAY });
  });

  it('gives the same answers about a wrong and an expired code as the extension gets', async () => {
    const server = setup();
    const jar: Jar = {};
    const asked = await web(server, 'POST', '/api/v1/web/sign-in/email/request', { jar, body: { email: ADA } });
    const code = /\n([0-9]{6})\n/.exec(server.mail.sent.at(-1)!.text)![1]!;
    const wrong = await web(server, 'POST', '/api/v1/web/sign-in/email/verify', { jar, body: { challengeId: asked.body.challenge.id, code: code === '111111' ? '222222' : '111111', attemptId: id() } });
    expect(wrong.body).toEqual({ ok: true, result: 'incorrect' });
    expect(wrong.setCookie).toEqual([]);
    server.clock.now += 10 * 60_000;
    const late = await web(server, 'POST', '/api/v1/web/sign-in/email/verify', { jar, body: { challengeId: asked.body.challenge.id, code, attemptId: id() } });
    expect(late.body).toEqual({ ok: true, result: 'expired' });
    expect(jar).toEqual({});
  });
});

describe('Google sign-in on the web page', () => {
  const claims = (nonce: string, over: Record<string, unknown> = {}) => ({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: '112233445566778899000',
    name: 'Ada Lovelace',
    nonce,
    iat: Math.floor(START / 1000) - 5,
    exp: Math.floor(START / 1000) + 3600,
    ...over,
  });

  async function start(server: Server, jar: Jar) {
    const started = await web(server, 'POST', '/api/v1/web/sign-in/google/start', { jar, body: {} });
    const address = new URL(started.body.url);
    return { started, address, nonce: address.searchParams.get('nonce')!, state: address.searchParams.get('state')! };
  }

  it('sends the browser to Google asking only who this is, with nothing about the link', async () => {
    const server = setup();
    const jar: Jar = {};
    const { started, address } = await start(server, jar);
    expect(address.origin + address.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(address.searchParams)).toEqual({
      client_id: CLIENT_ID,
      response_type: 'id_token',
      scope: 'openid profile',
      redirect_uri: `${HOST}/auth/google`,
      nonce: expect.stringMatching(/^[A-Za-z0-9_-]{24,}$/),
      state: expect.stringMatching(/^[A-Za-z0-9_-]{16,}$/),
      prompt: 'select_account',
    });
    // What Google's answer must match stays in a cookie the page cannot read.
    expect(started.setCookie).toEqual([expect.stringMatching(/^blob_google=[A-Za-z0-9_.-]+; Path=\/; Max-Age=600; SameSite=Strict; HttpOnly$/)]);
    expect(Object.keys(started.body)).toEqual(['ok', 'url']);
  });

  it('starts a session for the note Google sent back, once', async () => {
    const server = setup();
    const jar: Jar = {};
    const { nonce, state } = await start(server, jar);
    const idToken = await google.sign(claims(nonce));
    const done = await web(server, 'POST', '/api/v1/web/sign-in/google', { jar, body: { idToken, state } });
    expect(done.body).toEqual({ ok: true, account: { name: 'Ada Lovelace', ref: expect.any(String) }, expiresAt: START + 30 * DAY });
    expect(Object.keys(jar).sort()).toEqual(['blob_in', 'blob_session']);
    expect((await web(server, 'GET', '/api/v1/web/me', { jar })).body.account.name).toBe('Ada Lovelace');

    // The same note a second time, from this browser or another: what it had to match is gone.
    const again = await web(server, 'POST', '/api/v1/web/sign-in/google', { jar: {}, body: { idToken, state } });
    expect([again.status, again.body.error, again.cookies.blob_session]).toEqual([401, 'unauthorized', undefined]);
  });

  it('refuses a note that does not answer the sign-in this browser started', async () => {
    const server = setup();
    const victim: Jar = {};
    const attacker: Jar = {};
    const mine = await start(server, victim);
    const theirs = await start(server, attacker);
    const theirNote = await google.sign(claims(theirs.nonce, { sub: '999', name: 'Mallory' }));

    // Someone else's note and state, handed to this browser (signing the victim in as the attacker).
    const planted = await web(server, 'POST', '/api/v1/web/sign-in/google', { jar: victim, body: { idToken: theirNote, state: theirs.state } });
    expect([planted.status, planted.cookies.blob_session]).toEqual([401, undefined]);
    // The attempt used up what this browser was waiting for.
    expect(victim).toEqual({});

    // Right state, a note made for another sign-in.
    const second: Jar = {};
    const fresh = await start(server, second);
    const mismatched = await web(server, 'POST', '/api/v1/web/sign-in/google', { jar: second, body: { idToken: theirNote, state: fresh.state } });
    expect([mismatched.status, mismatched.cookies.blob_session]).toEqual([401, undefined]);
    expect(mine.nonce).not.toBe(theirs.nonce);
  });

  it('forgets the sign-in when the person cancels at Google', async () => {
    const server = setup();
    const jar: Jar = {};
    const { state } = await start(server, jar);
    const cancelled = await web(server, 'POST', '/api/v1/web/sign-in/google', { jar, body: { idToken: '', state } });
    expect([cancelled.status, cancelled.body.error]).toEqual([401, 'unauthorized']);
    expect(jar).toEqual({});
  });

  it('sends the browser to Google with this server’s own client, and refuses a note made for another server’s', async () => {
    // Two copies of the server, as the test copy and the real service are: each with its own Google client.
    const REAL = '123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com';
    const STAGING = '210987654321-zyxwvutsrqponmlkjihgfedcba543210.apps.googleusercontent.com';
    const real = setup({ GOOGLE_CLIENT_ID: REAL });
    const jar: Jar = {};
    const { address, nonce, state } = await start(real, jar);
    expect(address.searchParams.get('client_id')).toBe(REAL);
    expect(address.searchParams.get('redirect_uri')).toBe(`${HOST}/auth/google`);

    // Google's genuine note for this very sign-in, but made for the other copy's client.
    const forStaging = await google.sign(claims(nonce, { aud: STAGING }));
    const refused = await web(real, 'POST', '/api/v1/web/sign-in/google', { jar, body: { idToken: forStaging, state } });
    expect([refused.status, refused.body.error, refused.cookies.blob_session]).toEqual([401, 'unauthorized', undefined]);
    expect(real.db.raw.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 0 });

    // Made for this server's own client, it is believed.
    const again: Jar = {};
    const second = await start(real, again);
    const own = await web(real, 'POST', '/api/v1/web/sign-in/google', { jar: again, body: { idToken: await google.sign(claims(second.nonce, { aud: REAL })), state: second.state } });
    expect(own.status).toBe(200);
  });

  it('does not exist without a Google client, or for the extension', async () => {
    expect((await web(setup({ GOOGLE_CLIENT_ID: undefined }), 'POST', '/api/v1/web/sign-in/google/start', { body: {} })).status).toBe(404);
    // Empty, as the real service's is until its own client is made: neither half exists.
    const empty = setup({ GOOGLE_CLIENT_ID: '' });
    expect((await web(empty, 'POST', '/api/v1/web/sign-in/google/start', { body: {} })).status).toBe(404);
    expect((await web(empty, 'POST', '/api/v1/web/sign-in/google', { body: { idToken: 'x', state: 'y' } })).status).toBe(404);
    // The extension has its own way of starting; this address is the web page's alone.
    expect((await setup().call('POST', '/sign-in/google/start', { body: {} })).status).toBe(401);
  });
});

describe('opening a conversation with the cookie', () => {
  it('shows a signed-in reader the conversation, checked by the server', async () => {
    const server = setup();
    const owner = await server.signIn('Owner');
    const { code } = await share(server, owner);
    const jar = await signInByEmail(server);
    const opened = await web(server, 'GET', `/api/v1/web/shares/${code}`, { jar });
    expect(opened.status).toBe(200);
    expect(opened.body.share).toMatchObject({ pageTitle: 'Pricing', owner: { name: 'Owner' }, isOwner: false });
    expect(opened.body.messages.map((message: { body: string }) => message.body)).toEqual(['Is this price right?']);
    expect(opened.headers.get('cache-control')).toBe('no-store');
  });

  it('tells a signed-out visitor nothing: a live, an ended and an unknown link answer alike', async () => {
    const server = setup();
    const owner = await server.signIn('Owner');
    const live = await share(server, owner);
    const ended = await share(server, owner);
    await server.call('DELETE', `/shares/${ended.code}`, { token: owner });
    const answers = [];
    for (const code of [live.code, ended.code, 'never-existed-0123456789abcdef', 'x']) answers.push(await web(server, 'GET', `/api/v1/web/shares/${code}`));
    for (const answer of answers) expect([answer.status, answer.body]).toEqual([401, { ok: false, error: 'unauthorized' }]);
  });

  it('says "gone" for a link that was stopped, has expired, or never existed', async () => {
    const server = setup();
    const owner = await server.signIn('Owner');
    const stopped = await share(server, owner);
    const timed = await share(server, owner, { expires: '7d' });
    const jar = await signInByEmail(server);
    await server.call('DELETE', `/shares/${stopped.code}`, { token: owner });

    for (const code of [stopped.code, 'never-existed-0123456789abcdef', 'x']) {
      const answer = await web(server, 'GET', `/api/v1/web/shares/${code}`, { jar });
      expect([code, answer.status, answer.body]).toEqual([code, 410, { ok: false, error: 'gone' }]);
    }
    // A timed link: readable one millisecond before its deadline, gone at it. The reader stays signed in.
    server.clock.now = timed.share.expiresAt! - 1;
    expect((await web(server, 'GET', `/api/v1/web/shares/${timed.code}`, { jar })).status).toBe(200);
    server.clock.now = timed.share.expiresAt!;
    expect((await web(server, 'GET', `/api/v1/web/shares/${timed.code}`, { jar })).status).toBe(410);
    expect((await web(server, 'GET', '/api/v1/web/me', { jar })).status).toBe(200);
  });

  it('keeps the cookie and the extension secret apart', async () => {
    const server = setup();
    const owner = await server.signIn('Owner');
    const { code } = await share(server, owner);
    const jar = await signInByEmail(server);

    // The extension's secret is not accepted where the cookie is expected…
    expect((await web(server, 'GET', `/api/v1/web/shares/${code}`, { bearer: owner })).status).toBe(401);
    // …and the cookie is not read by the addresses the extension uses, which any website may call.
    const response = await pass(server, new Request(`${HOST}/api/v1/shares/${code}`, { headers: { cookie: `blob_session=${jar.blob_session}` } }));
    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('refuses a request another website caused, before looking at the cookie', async () => {
    const server = setup();
    const owner = await server.signIn('Owner');
    const { code } = await share(server, owner);
    const jar = await signInByEmail(server);
    const path = `/api/v1/web/shares/${code}`;

    expect((await web(server, 'GET', path, { jar, from: 'https://evil.example' })).status).toBe(403);
    expect((await web(server, 'GET', path, { jar, site: 'cross-site' })).status).toBe(403);
    expect((await web(server, 'GET', path, { jar, site: 'same-site' })).status).toBe(403);
    // Typing the address into the address bar is not the page asking.
    expect((await web(server, 'GET', path, { jar, site: 'none' })).status).toBe(403);
    // A request that changes something must say where it came from.
    expect((await web(server, 'POST', '/api/v1/web/sign-out', { jar, from: null, site: null, body: {} })).status).toBe(403);
    expect((await web(server, 'POST', '/api/v1/web/sign-out', { jar, from: 'https://evil.example', site: null, body: {} })).status).toBe(403);
    // Refused requests set and clear nothing, and the reader is still signed in.
    expect((await web(server, 'GET', path, { jar })).status).toBe(200);
  });

  it('reaches nothing with a cookie beyond reading and signing out', async () => {
    const server = setup();
    const owner = await server.signIn('Owner');
    const { code } = await share(server, owner);
    const jar = await signInByEmail(server);
    const tries: [string, string, unknown?][] = [
      ['POST', '/api/v1/web/shares', {}],
      ['GET', '/api/v1/web/shares'],
      ['DELETE', `/api/v1/web/shares/${code}`],
      ['POST', `/api/v1/web/shares/${code}/messages`, { id: id(), body: 'hello' }],
      ['PATCH', '/api/v1/web/me', { name: 'Someone Else' }],
      ['DELETE', '/api/v1/web/me'],
    ];
    for (const [method, path, body] of tries) {
      const answer = await web(server, method, path, { jar, body });
      expect([method, path, answer.status]).toEqual([method, path, 404]);
    }
    expect((await web(server, 'GET', `/api/v1/web/shares/${code}`, { jar })).body.messages).toHaveLength(1);
  });

  it('signs out: the cookies go and the session ends on the server', async () => {
    const server = setup();
    const jar = await signInByEmail(server);
    const secret = jar.blob_session!;
    const out = await web(server, 'POST', '/api/v1/web/sign-out', { jar, body: {} });
    expect(out.body).toEqual({ ok: true });
    expect(out.setCookie).toEqual(['blob_session=; Path=/; Max-Age=0; SameSite=Strict; HttpOnly', 'blob_in=; Path=/; Max-Age=0; SameSite=Strict']);
    expect(jar).toEqual({});
    expect((await web(server, 'GET', '/api/v1/web/me', { jar: { blob_session: secret } })).status).toBe(401);
  });

  it('takes away a cookie that no longer signs anyone in', async () => {
    const server = setup();
    const jar = await signInByEmail(server);
    server.clock.now += 30 * DAY;
    const answer = await web(server, 'GET', '/api/v1/web/me', { jar });
    expect(answer.status).toBe(401);
    expect(jar).toEqual({});
  });
});
