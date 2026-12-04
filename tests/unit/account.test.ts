import { describe, expect, it } from 'vitest';
import { apiUrlForBuild, apiUrlFrom, createAccountService, googleClientIdFrom, type AccountDeps } from '@/lib/account';
import { handleRequest, type HandlerDeps } from '@/lib/handler';
import { parseRequest } from '@/lib/messages';
import { createShareService } from '@/lib/share';
import { getPageInfo } from '@/lib/page';
import { BlobStore, KEYS, SESSION_KEY, parseAccount, parseSettings, readData } from '@/lib/storage/store';
import { FakeArea, anchor, id } from './helpers';

/**
 * Signing in and out in the extension, with stand-ins for Google's window and
 * for the sharing server. The logic between them is the real one.
 */

const REDIRECT = 'https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/';
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const SECRET = 'session-secret-abcdefghijklmnopqrstuvwxyz';

type FetchInit = Parameters<AccountDeps['fetch']>[1];

function setup(over: Partial<AccountDeps> = {}) {
  const area = new FakeArea();
  const store = new BlobStore(area);
  const world = {
    now: NOW,
    windows: [] as string[],
    calls: [] as { url: string; init: FetchInit }[],
    /** What Google's window does. */
    launch: async (_url: string): Promise<string | undefined> => `${REDIRECT}#id_token=header.payload.signature&authuser=0`,
    /** What the server answers. */
    respond: async (url: string): Promise<{ status: number; body: unknown }> =>
      url.endsWith('/sign-in/google')
        ? { status: 200, body: { ok: true, token: SECRET, account: { name: 'Ada Lovelace' }, expiresAt: NOW + 30 * DAY } }
        : { status: 200, body: { ok: true } },
  };
  const deps: AccountDeps = {
    store,
    apiUrl: 'https://sharing.example',
    clientId: 'client-123.apps.googleusercontent.com',
    redirectUrl: () => REDIRECT,
    nonce: () => 'nonce-0123456789abcdef',
    now: () => world.now,
    launch: (url) => {
      world.windows.push(url);
      return world.launch(url);
    },
    fetch: async (url, init) => {
      world.calls.push({ url, init });
      const { status, body } = await world.respond(url);
      return { status, json: async () => body };
    },
    ...over,
  };
  return { area, store, world, account: createAccountService(deps) };
}

describe('signing in', () => {
  it('asks Google only who this is, and passes Google’s note to Blob’s server', async () => {
    const { account, world, area } = setup();
    expect(await account.signIn()).toEqual({ name: 'Ada Lovelace' });

    const asked = new URL(world.windows[0]!);
    expect(asked.origin + asked.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(asked.searchParams)).toEqual({
      client_id: 'client-123.apps.googleusercontent.com',
      response_type: 'id_token',
      scope: 'openid profile', // no email, and nothing that reads the Google account
      redirect_uri: REDIRECT,
      nonce: 'nonce-0123456789abcdef',
      prompt: 'select_account',
    });

    expect(world.calls).toHaveLength(1);
    expect(world.calls[0]!.url).toBe('https://sharing.example/api/v1/sign-in/google');
    expect(JSON.parse(world.calls[0]!.init.body!)).toEqual({ idToken: 'header.payload.signature', nonce: 'nonce-0123456789abcdef' });

    // The name and expiry where Blob's screens can read them; the secret apart.
    expect(area.items[KEYS.account]).toEqual({ name: 'Ada Lovelace', expiresAt: NOW + 30 * DAY });
    expect(area.items[SESSION_KEY]).toBe(SECRET);
    expect(JSON.stringify(area.items[KEYS.account])).not.toContain(SECRET);
    expect(Object.values(KEYS)).not.toContain(SESSION_KEY);
    // Google's note itself is not kept.
    expect(JSON.stringify(area.items)).not.toContain('header.payload.signature');
  });

  it('uploads nothing: guest comments are untouched and unsent', async () => {
    const { account, world, store, area } = setup();
    await store.createThread({ id: id(), messageId: id(), page: getPageInfo('https://example.com/')!, title: 'Home', anchor: anchor(), body: 'A private thought' });
    const before = structuredClone(await readData(area));
    await account.signIn();
    expect(await readData(area)).toEqual(before);
    expect(JSON.stringify(world.calls)).not.toContain('A private thought');
    expect(world.windows.join()).not.toContain('private');
  });

  it('closing Google’s window changes nothing and is not reported as a failure', async () => {
    const { account, world, area } = setup();
    world.launch = async () => {
      throw new Error('The user did not approve access.');
    };
    await expect(account.signIn()).rejects.toMatchObject({ code: 'cancelled' });
    expect(world.calls).toEqual([]);
    expect(area.items).toEqual({});
    expect(await account.status()).toEqual({ available: true, account: null, failed: false });

    world.launch = async () => `${REDIRECT}#error=access_denied`;
    await expect(account.signIn()).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('a server that cannot be reached leaves the person a guest, and says so once', async () => {
    const { account, world, area } = setup();
    world.respond = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(account.signIn()).rejects.toMatchObject({ code: 'sign-in-failed' });
    expect(area.items).toEqual({});
    // Asking does not use the note up, unless the asker is going to show it.
    expect(await account.status()).toEqual({ available: true, account: null, failed: true });
    expect(await account.status(true)).toEqual({ available: true, account: null, failed: true, pendingEmail: null });
    expect((await account.status()).failed).toBe(false);
  });

  it.each([
    ['the server refuses the note', { status: 401, body: { ok: false, error: 'unauthorized' } }],
    ['the server is busy', { status: 503, body: { ok: false, error: 'busy' } }],
    ['the answer has no session', { status: 200, body: { ok: true, account: { name: 'Ada' }, expiresAt: NOW + DAY } }],
    ['the answer has no name', { status: 200, body: { ok: true, token: SECRET, account: {}, expiresAt: NOW + DAY } }],
    ['the answer has no expiry', { status: 200, body: { ok: true, token: SECRET, account: { name: 'Ada' } } }],
    ['the answer is not what was expected', { status: 200, body: 'hello' }],
  ])('stays signed out when %s', async (_what, answer) => {
    const { account, world, area } = setup();
    world.respond = async () => answer;
    await expect(account.signIn()).rejects.toMatchObject({ code: 'sign-in-failed' });
    expect(area.items).toEqual({});
  });

  it.each([
    ['Google’s page could not be loaded', async () => Promise.reject(new Error('Authorization page could not be loaded.'))],
    ['the window finished somewhere else', async () => 'https://evil.example/#id_token=a.b.c'],
    ['Google sent back no note', async () => `${REDIRECT}#state=1`],
    ['Google reported an error', async () => `${REDIRECT}#error=server_error`],
    ['nothing came back', async () => undefined],
  ])('fails without calling the server when %s', async (_what, launch) => {
    const { account, world } = setup();
    world.launch = launch as typeof world.launch;
    await expect(account.signIn()).rejects.toMatchObject({ code: 'sign-in-failed' });
    expect(world.calls).toEqual([]);
  });

  it('a second press while Google’s window is open joins the first attempt', async () => {
    const { account, world } = setup();
    let finish!: (url: string) => void;
    world.launch = () => new Promise((resolve) => (finish = resolve));
    const [first, second] = [account.signIn(), account.signIn()];
    await new Promise((resolve) => setTimeout(resolve, 5));
    finish(`${REDIRECT}#id_token=a.b.c`);
    expect(await first).toEqual(await second);
    expect(world.windows).toHaveLength(1);
    expect(world.calls).toHaveLength(1);
  });

  it('is switched off, and asks nobody anything, where no server is configured', async () => {
    const { account, world } = setup({ apiUrl: '' });
    expect(await account.status()).toEqual({ available: false, account: null, failed: false });
    await expect(account.signIn()).rejects.toMatchObject({ code: 'unavailable' });
    expect(world.windows).toEqual([]);
    expect(world.calls).toEqual([]);
  });
});

describe('being signed in, and signing out', () => {
  it('reports who is signed in', async () => {
    const { account } = setup();
    await account.signIn();
    expect(await account.status()).toEqual({ available: true, account: { name: 'Ada Lovelace' }, failed: false });
  });

  it('quietly signs out when the sign-in has run its course, keeping comments', async () => {
    const { account, world, store, area } = setup();
    await store.createThread({ id: id(), messageId: id(), page: getPageInfo('https://example.com/')!, title: 'Home', anchor: anchor(), body: 'Still here' });
    await account.signIn();
    world.now = NOW + 30 * DAY - 1;
    expect((await account.status()).account).toEqual({ name: 'Ada Lovelace' });
    world.now = NOW + 30 * DAY;
    expect(await account.status()).toEqual({ available: true, account: null, failed: false });
    expect(area.items[SESSION_KEY]).toBeNull();
    expect(parseAccount(area.items[KEYS.account])).toBeNull();
    expect(Object.values((await readData(area)).threads)).toHaveLength(1);
  });

  it('signing out ends the session on the server and forgets it here, keeping comments', async () => {
    const { account, world, store, area } = setup();
    await store.createThread({ id: id(), messageId: id(), page: getPageInfo('https://example.com/')!, title: 'Home', anchor: anchor(), body: 'Still here' });
    await account.signIn();
    await account.signOut();
    const last = world.calls.at(-1)!;
    expect(last.url).toBe('https://sharing.example/api/v1/sign-out');
    expect(last.init).toMatchObject({ method: 'POST', headers: { authorization: `Bearer ${SECRET}` } });
    expect(JSON.stringify(area.items)).not.toContain(SECRET);
    expect(await account.status()).toMatchObject({ account: null });
    expect(Object.values((await readData(area)).threads)).toHaveLength(1);
  });

  it('signs out on this device even when the server cannot be reached', async () => {
    const { account, world, area } = setup();
    await account.signIn();
    world.respond = async () => {
      throw new TypeError('Failed to fetch');
    };
    await account.signOut();
    expect(JSON.stringify(area.items)).not.toContain(SECRET);
    expect((await account.status()).account).toBeNull();
  });

  it('signing out twice, or as a guest, is not an error and calls nobody', async () => {
    const { account, world } = setup();
    await account.signOut();
    expect(world.calls).toEqual([]);
  });

  it('ignores a stored sign-in that is incomplete', async () => {
    const { account, area } = setup();
    area.items[KEYS.account] = { name: 'Ada Lovelace', expiresAt: NOW + DAY };
    expect((await account.status()).account).toBeNull();
    area.items[SESSION_KEY] = SECRET;
    area.items[KEYS.account] = { name: '', expiresAt: 'soon' };
    expect((await account.status()).account).toBeNull();
  });
});

describe('the server address a build may use', () => {
  it('accepts an encrypted address, or this machine', () => {
    expect(apiUrlFrom('https://blob-api-test.example.workers.dev/')).toBe('https://blob-api-test.example.workers.dev');
    expect(apiUrlFrom(' https://blob.davidokunlola.com/api/v1 ')).toBe('https://blob.davidokunlola.com');
    expect(apiUrlFrom('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
    expect(apiUrlFrom('http://localhost:8787')).toBe('http://localhost:8787');
  });

  it('refuses anything else, which leaves signing in switched off', () => {
    for (const bad of ['http://blob.example.com', 'ftp://blob.example.com', 'blob.example.com', '', undefined, 42]) expect(apiUrlFrom(bad)).toBe('');
  });

  it('is never given to the build made for automated browser tests', () => {
    const address = 'https://blob-api-test.example.workers.dev';
    expect(apiUrlForBuild(address, false)).toBe(address);
    expect(apiUrlForBuild(address, true)).toBe('');
    expect(apiUrlForBuild(undefined, false)).toBe('');
  });
});

describe('the Google client a build may use', () => {
  const STAGING = '89981324590-rij6cnetp3e76gg8lt4ggft2345mjkhv.apps.googleusercontent.com';

  it('accepts a Google client id, as Google writes them', () => {
    expect(googleClientIdFrom(STAGING)).toBe(STAGING);
    expect(googleClientIdFrom(`  ${STAGING}\n`)).toBe(STAGING);
  });

  it('refuses anything else, which leaves signing in switched off', () => {
    // 'none' is what the build for the Chrome Web Store passes while the real service has no client yet.
    for (const bad of ['', 'none', undefined, null, 42, 'client.apps.googleusercontent.com', `${STAGING}.evil.example`, `https://${STAGING}`, STAGING.replace('.apps.googleusercontent.com', '')]) {
      expect(googleClientIdFrom(bad)).toBe('');
    }
    expect(apiUrlFrom('none')).toBe('');
  });

  it('with no client, a build makes no sign-in request and opens no Google window', async () => {
    const { account, world } = setup({ apiUrl: 'https://blob.davidokunlola.com', clientId: googleClientIdFrom('none') });
    expect((await account.status()).available).toBe(false);
    await expect(account.signIn()).rejects.toMatchObject({ code: 'unavailable' });
    expect(world.windows).toEqual([]);
    expect(world.calls).toEqual([]);
  });

  it('asks Google with the build’s own client, returning to whatever ID the extension has', async () => {
    // The copy from the Chrome Web Store has the ID the store gave it, not the fixed one used in development.
    const storeRedirect = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/';
    const { account, world } = setup({ clientId: googleClientIdFrom(STAGING), redirectUrl: () => storeRedirect });
    world.launch = async () => `${storeRedirect}#id_token=header.payload.signature`;
    await account.signIn();
    const asked = new URL(world.windows[0]!);
    expect(asked.searchParams.get('client_id')).toBe(STAGING);
    expect(asked.searchParams.get('redirect_uri')).toBe(storeRedirect);
    expect(asked.searchParams.get('scope')).toBe('openid profile');
    expect([...asked.searchParams.keys()]).not.toContain('client_secret');
  });
});

describe('requests from Blob’s screens', () => {
  function handlerSetup() {
    const base = setup();
    const deps: HandlerDeps = {
      store: base.store,
      account: base.account,
      share: createShareService({ store: base.store, apiUrl: '', fetch: async () => ({ status: 503, json: async () => null }), now: Date.now, newId: () => 'unused' }),
      activateTab: async () => undefined,
      disableSite: async () => undefined,
      feedback: { enabled: false, send: async () => undefined },
    };
    return { ...base, deps };
  }
  const popup = { fromExtensionPage: true };
  const page = { fromExtensionPage: false, pageOrigin: 'https://example.com' };

  it('understands the three account requests and nothing extra on them', () => {
    expect(parseRequest({ type: 'account/status', extra: 1 })).toEqual({ type: 'account/status' });
    expect(parseRequest({ type: 'account/sign-in', token: 'x' })).toEqual({ type: 'account/sign-in' });
    expect(parseRequest({ type: 'account/sign-out' })).toEqual({ type: 'account/sign-out' });
    expect(parseRequest({ type: 'account/delete' })).toBeNull();
  });

  it('signing in from the welcome screen also answers the welcome screen', async () => {
    const { deps, area } = handlerSetup();
    expect(await handleRequest({ type: 'account/sign-in' }, popup, deps)).toEqual({ ok: true, data: { account: { name: 'Ada Lovelace' } } });
    expect(parseSettings(area.items[KEYS.settings]).onboarded).toBe(true);
    expect(await handleRequest({ type: 'account/status' }, page, deps)).toEqual({ ok: true, data: { available: true, account: { name: 'Ada Lovelace' }, failed: false } });
  });

  it('never hands the session’s secret to a screen', async () => {
    const { deps } = handlerSetup();
    const replies = [
      await handleRequest({ type: 'account/sign-in' }, page, deps),
      await handleRequest({ type: 'account/status' }, page, deps),
      await handleRequest({ type: 'account/sign-out' }, page, deps),
    ];
    expect(JSON.stringify(replies)).not.toContain(SECRET);
  });

  it('a cancelled or failed sign-in comes back as such, and the welcome screen stays', async () => {
    const { deps, world, area } = handlerSetup();
    world.launch = async () => {
      throw new Error('The user did not approve access.');
    };
    expect(await handleRequest({ type: 'account/sign-in' }, popup, deps)).toMatchObject({ ok: false, error: 'cancelled' });
    world.launch = async () => undefined;
    expect(await handleRequest({ type: 'account/sign-in' }, popup, deps)).toMatchObject({ ok: false, error: 'sign-in-failed' });
    expect(parseSettings(area.items[KEYS.settings]).onboarded).toBe(false);
  });

  it('signing out keeps the welcome screen answered', async () => {
    const { deps, area } = handlerSetup();
    await handleRequest({ type: 'account/sign-in' }, popup, deps);
    expect(await handleRequest({ type: 'account/sign-out' }, popup, deps)).toEqual({ ok: true, data: null });
    expect(parseSettings(area.items[KEYS.settings]).onboarded).toBe(true);
    expect(await handleRequest({ type: 'account/status' }, popup, deps)).toMatchObject({ ok: true, data: { account: null } });
  });
});
