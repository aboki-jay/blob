import { afterAll, describe, expect, it } from 'vitest';
import { createAccountService } from '@/lib/account';
import { handleRequest, type HandlerDeps } from '@/lib/handler';
import { createShareService, othersIn, ownRepliesIn, shareViewFor } from '@/lib/share';
import { BlobStore, KEYS, parseAccount } from '@/lib/storage/store';
import { FakeArea, anchor, id } from '../unit/helpers';

/**
 * Sharing against a sharing server running on this machine (`wrangler dev`):
 * the extension's real request handling, sharing, account and storage code,
 * sending real HTTP requests to the real Worker on Cloudflare's own runtime
 * and database engine. Run with `npm run test:share -- --url http://127.0.0.1:8787`
 * (see worker/api/README.md). Not part of `npm run check`.
 *
 * Only two things are stood in for: Chrome's storage, and Google, whose
 * sign-in becomes the server's test-only sign-in. The clock is the real one,
 * so what happens at the moment of expiry is not tested here; the unit tests
 * (tests/unit/share-flow.test.ts) do that on a clock they control.
 */

const BASE = process.env.BLOB_LOCAL_API ?? '';
const DAY = 24 * 60 * 60 * 1000;
const run = crypto.randomUUID().slice(0, 8);
const tokens = new Set<string>();

async function call(method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${BASE}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, any> };
}

let devices = 0;
function device() {
  // Each device has its own people, so one test's shares are not another's.
  const people = `share-local-${run}-${++devices}`;
  const area = new FakeArea();
  const store = new BlobStore(area);
  /** `lose`: the request reaches the Worker, which acts; its answer is then dropped on the way back. */
  const net = { lose: undefined as ((method: string, path: string) => boolean) | undefined, calls: [] as string[] };
  const who = { name: 'Ada Lovelace' };
  const realFetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const google = url.endsWith('/sign-in/google');
    const target = google ? url.replace('/sign-in/google', '/test/sign-in') : url;
    const path = new URL(target).pathname.replace('/api/v1', '');
    net.calls.push(`${init.method} ${path}`);
    const response = await fetch(target, {
      method: init.method,
      headers: init.headers,
      body: google ? JSON.stringify({ name: who.name, subject: `${people}-${who.name.toLowerCase().replace(/\W+/g, '-')}` }) : init.body,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text(); // the Worker has finished by now
    if (net.lose?.(init.method, path)) throw new TypeError('fetch failed');
    return { status: response.status, json: async () => JSON.parse(text) };
  };
  const account = createAccountService({
    store,
    apiUrl: BASE,
    clientId: 'client.apps.googleusercontent.com',
    redirectUrl: () => 'https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/',
    launch: async () => 'https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/#id_token=stand-in.google.note',
    nonce: () => 'nonce-0123456789abcdef',
    now: Date.now,
    fetch: realFetch,
  });
  const share = createShareService({ store, apiUrl: BASE, fetch: realFetch, now: Date.now, newId: () => crypto.randomUUID() });
  const deps: HandlerDeps = { store, account, share, activateTab: async () => undefined, disableSite: async () => undefined, feedback: { enabled: false, send: async () => undefined } };
  const ask = async <T = any>(message: Record<string, unknown>): Promise<T> => {
    const reply = await handleRequest(message, { fromExtensionPage: false, pageOrigin: 'https://example.com' }, deps);
    if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.error });
    return reply.data as T;
  };
  const d = {
    area,
    net,
    store,
    ask,
    async signIn(name = 'Ada Lovelace') {
      who.name = name;
      await ask({ type: 'account/sign-in' });
      const session = (await store.readSession())!;
      tokens.add(session.token);
      return session;
    },
    async comment(body: string) {
      const threadId = id();
      await ask({ type: 'thread/create', id: threadId, messageId: id(), href: 'https://ada:hunter2@example.com/pricing?token=SECRET&plan=team', title: 'Pricing', anchor: anchor(), body });
      return threadId;
    },
    thread: async (threadId: string) => (await store.getThread(threadId))!,
    create: (threadId: string, days: null | 7 | 14 | 30 = null, includeOthers = false) => ask<{ url: string; expiresAt: number | null }>({ type: 'share/create', threadId, days, includeOthers }),
    refresh: (threadId: string) => ask({ type: 'share/refresh', threadId }),
    async view(threadId: string) {
      const stored = parseAccount((await area.get(KEYS.account))[KEYS.account]);
      return shareViewFor(await d.thread(threadId), stored?.ref, Date.now()).view;
    },
    async onServer() {
      const session = (await store.readSession())!;
      return (await call('GET', '/shares', session.token)).body.shares as { id: string; url: string; expiresAt: number | null; createdAt: number }[];
    },
  };
  return d;
}

const codeOf = (url: string) => url.split('/t/')[1]!;
async function recipient(name: string) {
  const signedIn = await call('POST', '/test/sign-in', undefined, { name, subject: `share-local-${run}-${name.toLowerCase().replace(/\W+/g, '-')}` });
  const token = signedIn.body.token as string;
  tokens.add(token);
  return {
    open: (url: string) => call('GET', `/shares/${codeOf(url)}`, token),
    reply: (url: string, body: string) => call('POST', `/shares/${codeOf(url)}/messages`, token, { id: crypto.randomUUID(), body }),
  };
}
const failing = async (work: Promise<unknown>) => work.then(() => 'ok', (error: { code?: string }) => error.code);

// Leave the local database as it was found: every account this run made is deleted, with its shares.
afterAll(async () => {
  for (const token of tokens) await call('DELETE', '/me', token).catch(() => undefined);
});

describe.skipIf(!BASE)('sharing, against the Worker on this machine', () => {
  it('is a sharing server with the test-only sign-in on', async () => {
    expect((await call('GET', '/health')).status).toBe(200);
    const d = device();
    const me = await d.signIn();
    expect(me.ref).toMatch(/^[0-9a-f]{24}$/);
  });

  it('uploads nothing until Share is pressed, then shares what the panel lists and returns the Worker’s link', async () => {
    const d = device();
    const threadId = await d.comment('The price is hard to find');
    await d.ask({ type: 'thread/reply', threadId, messageId: id(), body: 'Worse on a phone' });
    await d.signIn();
    await d.refresh(threadId);
    expect(d.net.calls.filter((c) => c.includes('/shares'))).toEqual([]);
    const before = (await d.onServer()).length;

    // An impatient double press.
    const [made, again] = await Promise.all([d.create(threadId, 7), d.create(threadId, 7)]);
    expect(again.url).toBe(made.url);
    const mine = await d.onServer();
    expect(mine).toHaveLength(before + 1);
    const onServer = mine.find((s) => s.url === made.url)!;
    expect(onServer).toBeDefined();
    expect(d.net.calls.filter((c) => c === 'POST /shares')).toHaveLength(1);
    // The deadline is the Worker's, counted from when it made the share.
    expect(made.expiresAt).toBe(onServer.createdAt + 7 * DAY);
    expect(Math.abs(onServer.createdAt - Date.now())).toBeLessThan(60_000);

    const grace = await recipient('Grace Hopper');
    const read = await grace.open(made.url);
    expect(read.status).toBe(200);
    expect(read.body.share).toMatchObject({ pageUrl: 'https://example.com/pricing?plan=team', pageTitle: 'Pricing', expiresAt: made.expiresAt, owner: { name: 'Ada Lovelace' } });
    expect(read.body.messages.map((m: any) => [m.body, m.author.name])).toEqual([['The price is hard to find', 'Ada Lovelace'], ['Worse on a phone', 'Ada Lovelace']]);
    expect(JSON.stringify(read.body)).not.toMatch(/hunter2|SECRET/);
    // Reading and replying do not move the deadline.
    expect((await grace.reply(made.url, 'Agreed')).status).toBe(200);
    expect((await grace.open(made.url)).body.share.expiresAt).toBe(made.expiresAt);
  });

  it('a lost create answer is "could not confirm"; trying again, or reopening, finds the one share', async () => {
    const d = device();
    const first = await d.comment('Its answer will be lost');
    const second = await d.comment('Settled by reopening');
    await d.signIn();
    d.net.lose = (method, path) => method === 'POST' && path === '/shares';
    expect(await failing(d.create(first))).toBe('uncertain');
    expect(await failing(d.create(second, 14))).toBe('uncertain');
    d.net.lose = undefined;
    expect(await d.onServer()).toHaveLength(2); // the Worker did make them
    expect(await d.view(first)).toEqual({ kind: 'local' });

    const made = await d.create(first);
    await d.refresh(second);
    const mine = await d.onServer();
    expect(mine).toHaveLength(2);
    expect(mine.map((s) => s.url)).toContain(made.url);
    expect(await d.view(second)).toMatchObject({ kind: 'active', url: mine.find((s) => s.url !== made.url)!.url });
    expect(d.net.calls.filter((c) => c === 'POST /shares')).toHaveLength(2);
  });

  it('Stop sharing ends the link; Share again makes a fresh one, with other people’s replies only by choice', async () => {
    const d = device();
    const threadId = await d.comment('Shared, stopped, shared again');
    await d.signIn();
    const first = await d.create(threadId);
    const grace = await recipient('Grace Hopper');
    expect((await grace.reply(first.url, 'A reply from Grace')).status).toBe(200);
    await d.refresh(threadId);
    expect(await d.view(threadId)).toEqual({ kind: 'active', url: first.url, expiresAt: null, otherReplies: 1 });

    await d.ask({ type: 'share/stop', threadId });
    expect((await grace.open(first.url)).status).toBe(410);
    expect(await d.onServer()).toEqual([]);
    const kept = await d.thread(threadId);
    expect([kept.messages.length, ownRepliesIn(kept), othersIn(kept)]).toEqual([2, 0, 1]);
    expect(await d.view(threadId)).toEqual({ kind: 'ended', otherReplies: 1 });

    const second = await d.create(threadId, null, false);
    expect(second.url).not.toBe(first.url);
    expect((await grace.open(first.url)).status).toBe(410);
    expect((await grace.open(second.url)).body.messages.map((m: any) => m.body)).toEqual(['Shared, stopped, shared again']);

    await d.ask({ type: 'share/stop', threadId });
    const third = await d.create(threadId, null, true);
    expect((await grace.open(second.url)).status).toBe(410);
    expect((await grace.open(third.url)).body.messages.map((m: any) => [m.body, m.author.name, m.carried])).toEqual([
      ['Shared, stopped, shared again', 'Ada Lovelace', false],
      ['A reply from Grace', 'Grace Hopper', true],
    ]);
  });

  it('Change name shows on an earlier contribution, and a failed save changes nothing', async () => {
    const d = device();
    const threadId = await d.comment('Shared before the rename');
    await d.signIn('Ada Before');
    const made = await d.create(threadId);
    const grace = await recipient('Grace Hopper');
    expect((await grace.open(made.url)).body.messages[0].author.name).toBe('Ada Before');

    d.net.lose = (method, path) => method === 'PATCH' && path === '/me';
    expect(await failing(d.ask({ type: 'account/rename', name: 'Lost On The Way' }))).toBe('uncertain');
    d.net.lose = undefined;
    expect((await d.store.readSession())!.name).toBe('Ada Before');

    await d.ask({ type: 'account/rename', name: 'Ada After' });
    expect((await d.store.readSession())!.name).toBe('Ada After');
    const read = await grace.open(made.url);
    expect([read.body.share.owner.name, read.body.messages[0].author.name]).toEqual(['Ada After', 'Ada After']);
  });

  it('survives a restart, and another person on the device cannot use the owner’s controls', async () => {
    const d = device();
    const threadId = await d.comment('Whose controls?');
    const ada = await d.signIn('Ada Lovelace');
    const made = await d.create(threadId);
    // A new background reading the same saved data would see this; the store keeps nothing in memory.
    expect((await new BlobStore(d.area).getThread(threadId))!.share).toMatchObject({ state: 'active', url: made.url, owner: ada.ref });

    await d.ask({ type: 'account/sign-out' });
    const alan = await d.signIn('Alan Turing');
    expect(alan.ref).not.toBe(ada.ref);
    expect(await d.view(threadId)).toEqual({ kind: 'local' });
    expect(await failing(d.ask({ type: 'share/stop', threadId }))).toBe('forbidden');
    expect(await failing(d.create(threadId))).toBe('forbidden');
    expect((await (await recipient('Grace Hopper')).open(made.url)).status).toBe(200);

    await d.ask({ type: 'account/sign-out' });
    const back = await d.signIn('Ada Lovelace');
    expect(back.ref).toBe(ada.ref);
    await d.ask({ type: 'share/stop', threadId });
    expect(await d.view(threadId)).toEqual({ kind: 'ended', otherReplies: 0 });
  });
});
