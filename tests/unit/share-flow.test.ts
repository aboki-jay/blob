import { describe, expect, it, vi } from 'vitest';
import { createAccountService } from '@/lib/account';
import { handleRequest, type HandlerDeps } from '@/lib/handler';
import { parseRequest } from '@/lib/messages';
import { createShareService, othersIn, ownRepliesIn, shareViewFor } from '@/lib/share';
import { BlobStore, KEYS, SESSION_KEY, parseAccount } from '@/lib/storage/store';
import { SCHEMA_VERSION, type Thread } from '@/lib/types';
import { handle } from '../../worker/api/src/index';
import { ApiStore, RULES } from '../../worker/api/src/store';
import { DAY, START, createServer, newShare, type Server } from './api-helpers';
import { FakeArea, anchor, id } from './helpers';

/**
 * Sharing, end to end without a browser: the extension's real request
 * handling (lib/handler.ts), sharing (lib/share.ts), account (lib/account.ts)
 * and storage code, talking to the real sharing server (worker/api) over its
 * real request handler, on a clock the test controls. Only Chrome's own
 * plumbing, the network and Google are replaced: Google's sign-in becomes the
 * server's test-only sign-in.
 */

// Each test is dozens of round trips through storage and the database stand-in, which both wait a tick
// per call. On a busy machine that passes Vitest's 5 seconds without anything being wrong.
vi.setConfig({ testTimeout: 30_000 });

const drawer = { fromExtensionPage: false, pageOrigin: 'https://example.com' };
// A local address: the server's test-only sign-in exists nowhere else.
const API = 'http://localhost';
const HREF = 'https://ada:hunter2@example.com/pricing?token=SECRET&plan=team#top';

function setup(options: { area?: FakeArea; server?: Server; apiUrl?: string; deviceOnTestClock?: boolean } = {}) {
  const server = options.server ?? createServer();
  const area = options.area ?? new FakeArea(); // chrome.storage.local: what is saved to disk
  // `deviceOnTestClock`: comments made on the device are timed by the test's clock, for a test whose
  // outcome would otherwise depend on the day it is run.
  const store = options.deviceOnTestClock ? new BlobStore(area, () => new Date(server.clock.now).toISOString()) : new BlobStore(area);
  /** `down`: nothing arrives. `dropAnswers`: the server acts, then its answer is lost. `drop`: the same, for chosen requests. */
  const net = { down: false, dropAnswers: false, drop: undefined as ((method: string, url: string) => boolean) | undefined, calls: [] as { method: string; path: string; body: any }[] };
  const who = { name: 'Ada Lovelace' };
  const apiUrl = options.apiUrl ?? API;
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    // Google is the one stand-in: whoever `who` names is who Google says this is.
    const google = url.endsWith('/sign-in/google');
    const target = google ? url.replace('/sign-in/google', '/test/sign-in') : url;
    const body = google ? JSON.stringify({ name: who.name, subject: who.name.toLowerCase().replace(/\W+/g, '-') }) : init.body;
    net.calls.push({ method: init.method, path: new URL(target).pathname.replace('/api/v1', ''), body: body ? JSON.parse(body) : undefined });
    if (net.down) throw new TypeError('Failed to fetch');
    const response = await handle(new Request(target, { method: init.method, headers: init.headers, body }), server.env, { now: () => server.clock.now });
    if (net.dropAnswers || net.drop?.(init.method, target)) throw new TypeError('Failed to fetch');
    return { status: response.status, json: () => response.json() };
  };
  const account = createAccountService({
    store,
    apiUrl,
    clientId: 'client.apps.googleusercontent.com',
    redirectUrl: () => 'https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/',
    launch: async () => 'https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/#id_token=stand-in.google.note',
    nonce: () => 'nonce-0123456789abcdef',
    now: () => server.clock.now,
    fetch,
  });
  const share = createShareService({ store, apiUrl, fetch, now: () => server.clock.now, newId: id });
  const deps: HandlerDeps = { store, account, share, activateTab: async () => undefined, disableSite: async () => undefined, feedback: { enabled: false, send: async () => undefined } };
  /** What the drawer does: a message to the background. Throws, with the error's code, when the answer is not ok. */
  const ask = async <T = any>(message: Record<string, unknown>): Promise<T> => {
    const reply = await handleRequest(message, drawer, deps);
    if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.error });
    return reply.data as T;
  };
  const t = {
    server,
    area,
    store,
    net,
    ask,
    async signIn(name = 'Ada Lovelace') {
      who.name = name;
      await ask({ type: 'account/sign-in' });
      return (await store.readSession())!;
    },
    /** A comment made on a page, as the overlay sends it. */
    async comment(body = 'The price is hard to find') {
      const threadId = id();
      await ask({ type: 'thread/create', id: threadId, messageId: id(), href: HREF, title: 'Pricing', anchor: anchor(), body });
      return threadId;
    },
    reply: (threadId: string, body: string) => ask({ type: 'thread/reply', threadId, messageId: id(), body }),
    thread: async (threadId: string) => (await store.getThread(threadId))!,
    create: (threadId: string, days: null | 7 | 14 | 30 = null, includeOthers = false) => ask<{ url: string; expiresAt: number | null }>({ type: 'share/create', threadId, days, includeOthers }),
    refresh: (threadId: string) => ask({ type: 'share/refresh', threadId }),
    /** What the share panel would show for the person signed in now. */
    async view(threadId: string) {
      const stored = parseAccount((await area.get(KEYS.account))[KEYS.account]);
      const signedIn = stored && stored.expiresAt > server.clock.now ? stored : null;
      return shareViewFor(await t.thread(threadId), signedIn?.ref, server.clock.now);
    },
    /** The shares the server holds for the signed-in person. */
    async onServer() {
      const session = await store.readSession();
      return (await server.call('GET', '/shares', { token: session!.token })).body.shares as { id: string; url: string; expiresAt: number | null }[];
    },
    uploads: () => net.calls.filter((call) => call.method === 'POST' && call.path === '/shares'),
  };
  return t;
}

const codeOf = (url: string) => url.split('/t/')[1]!;
/** Someone the link was sent to: signs in on their own device and opens it. */
async function recipient(server: Server, name = 'Grace Hopper') {
  const token = await server.signIn(name);
  return {
    token,
    open: (url: string) => server.call('GET', `/shares/${codeOf(url)}`, { token }),
    reply: (url: string, body: string) => server.call('POST', `/shares/${codeOf(url)}/messages`, { token, body: { id: id(), body } }),
  };
}
const failing = async (work: Promise<unknown>) => work.then(() => 'ok', (error: { code?: string }) => error.code);

describe('sharing: nothing leaves the device until Share is pressed', () => {
  it('uploads nothing on signing in, opening a conversation or refreshing it', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    await t.refresh(threadId);
    await t.refresh(threadId);
    expect(t.uploads()).toEqual([]);
    expect(t.net.calls.map((call) => `${call.method} ${call.path}`)).toEqual(['POST /test/sign-in', 'GET /me', 'GET /me']);
    expect(await t.onServer()).toEqual([]);
    expect((await t.thread(threadId)).share).toBeUndefined();
    expect(JSON.stringify(t.net.calls)).not.toContain('The price is hard to find');
  });

  it('a guest cannot share, and trying sends nothing', async () => {
    const t = setup();
    const threadId = await t.comment();
    expect(await failing(t.create(threadId))).toBe('forbidden');
    expect(await failing(t.ask({ type: 'share/stop', threadId }))).toBe('forbidden');
    await t.refresh(threadId);
    expect(t.net.calls).toEqual([]);
  });

  it('is unavailable, and silent, in a copy of Blob built without a sharing server', async () => {
    const t = setup({ apiUrl: '' });
    const threadId = await t.comment();
    expect(await failing(t.create(threadId))).toBe('unavailable');
    await t.refresh(threadId);
    expect(t.net.calls).toEqual([]);
    expect((await t.thread(threadId)).share).toBeUndefined();
  });

  it('is unavailable while the server has not said which account this is', async () => {
    // A sign-in from before the server learned to give each account a reference.
    const t = setup();
    const threadId = await t.comment();
    const session = await t.signIn();
    await t.store.setSession({ token: session.token, name: session.name, expiresAt: session.expiresAt });
    expect(await failing(t.create(threadId))).toBe('unavailable');
    expect(t.uploads()).toEqual([]);
    // Opening the conversation asks the server who this is, and sharing works from then on.
    await t.refresh(threadId);
    expect((await t.store.readSession())!.ref).toBe(session.ref);
    expect((await t.create(threadId)).url).toContain('/t/');
  });

  it('checks every sharing request before acting on it', () => {
    const threadId = id();
    expect(parseRequest({ type: 'share/create', threadId, days: null, includeOthers: false })).toEqual({ type: 'share/create', threadId, days: null, includeOthers: false });
    expect(parseRequest({ type: 'share/create', threadId, days: 14, includeOthers: true, token: 'x', url: 'https://evil.example' })).toEqual({ type: 'share/create', threadId, days: 14, includeOthers: true });
    for (const bad of [
      { type: 'share/create', threadId, days: 3, includeOthers: false },
      { type: 'share/create', threadId, days: '7', includeOthers: false },
      { type: 'share/create', threadId, includeOthers: false },
      { type: 'share/create', threadId, days: null },
      { type: 'share/create', threadId: '../x', days: null, includeOthers: false },
      { type: 'share/stop' },
      { type: 'share/refresh', threadId: 7 },
      { type: 'account/rename', name: '   ' },
      { type: 'account/rename', name: 'x'.repeat(61) },
      { type: 'account/rename' },
    ]) expect(parseRequest(bad)).toBeNull();
    expect(parseRequest({ type: 'account/rename', name: '  Ada   L.  ' })).toEqual({ type: 'account/rename', name: 'Ada L.' });
  });
});

describe('sharing: Share and copy link', () => {
  it('uploads the owner’s words, the sanitised page and the pin, and returns the server’s link', async () => {
    const t = setup();
    const threadId = await t.comment('The price is hard to find');
    await t.reply(threadId, 'Worse on a phone');
    const [first] = (await t.thread(threadId)).messages;
    await t.ask({ type: 'thread/react', threadId, messageId: first!.id, emoji: '👍', on: true }).catch(() => undefined);
    await t.ask({ type: 'draft/set', key: `reply:${threadId}`, text: 'half a thought, not sent' });
    const me = await t.signIn();

    const made = await t.create(threadId);
    const [onServer] = await t.onServer();
    expect(made.url).toBe(onServer!.url); // the server's link, not one made up here
    expect(made.expiresAt).toBeNull();

    // Exactly one upload, holding only what the panel lists.
    const [upload] = t.uploads();
    expect(t.uploads()).toHaveLength(1);
    expect(Object.keys(upload!.body).sort()).toEqual(['anchor', 'expires', 'id', 'messages', 'page']);
    expect(upload!.body.page).toEqual({ url: 'https://example.com/pricing?plan=team', title: 'Pricing' });
    expect(upload!.body.anchor).toEqual(anchor());
    expect(upload!.body.expires).toBe('never');
    expect(upload!.body.messages.map((m: { body: string }) => m.body)).toEqual(['The price is hard to find', 'Worse on a phone']);
    for (const message of upload!.body.messages) expect(Object.keys(message).sort()).toEqual(['body', 'createdAt', 'id']);
    const sent = JSON.stringify(t.net.calls);
    for (const secret of ['hunter2', 'SECRET', 'half a thought', '👍']) expect(sent).not.toContain(secret);

    // The session's secret is in the request's header only, and in nothing the drawer can read.
    expect(JSON.stringify(made)).not.toContain(me.token);
    const disk = await t.area.get(Object.values(KEYS));
    expect(JSON.stringify(disk)).not.toContain(me.token);
    expect(Object.values(KEYS)).not.toContain(SESSION_KEY);

    // Someone with the link, signed in, reads it.
    const grace = await recipient(t.server);
    const read = await grace.open(made.url);
    expect(read.status).toBe(200);
    expect(read.body.share).toMatchObject({ pageUrl: 'https://example.com/pricing?plan=team', pageTitle: 'Pricing', expiresAt: null, owner: { name: 'Ada Lovelace' }, isOwner: false });
    expect(read.body.messages.map((m: any) => [m.body, m.author.name, m.carried])).toEqual([
      ['The price is hard to find', 'Ada Lovelace', false],
      ['Worse on a phone', 'Ada Lovelace', false],
    ]);
    expect(await t.view(threadId)).toEqual({ view: { kind: 'active', url: made.url, expiresAt: null, otherReplies: 0 }, theirs: false });
  });

  it('a double click makes one share', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    const [a, b, c] = await Promise.all([t.create(threadId), t.create(threadId), t.create(threadId)]);
    expect(a.url).toBe(b.url);
    expect(b.url).toBe(c.url);
    expect(t.uploads()).toHaveLength(1);
    expect(await t.onServer()).toHaveLength(1);
    // And pressing again later gives the same link, not a new one.
    expect((await t.create(threadId)).url).toBe(a.url);
    expect(t.uploads()).toHaveLength(1);
    expect(await t.onServer()).toHaveLength(1);
  });

  it('a lost answer is "could not confirm", and trying again finds the share that was made', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    t.net.dropAnswers = true;
    expect(await failing(t.create(threadId))).toBe('uncertain'); // not "rejected": something may be up there
    t.net.dropAnswers = false;
    const [made] = await t.onServer();
    expect(made).toBeDefined(); // and it is
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'pending', id: made!.id });
    expect((await t.view(threadId)).view).toEqual({ kind: 'local' }); // no link is shown until it is confirmed

    const again = await t.create(threadId);
    expect(again.url).toBe(made!.url);
    expect(t.uploads()).toHaveLength(1); // found by asking, not by uploading again
    expect(await t.onServer()).toHaveLength(1);
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'active', id: made!.id, url: made!.url });
  });

  it('a lost answer is also settled by reopening the drawer', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    t.net.dropAnswers = true;
    expect(await failing(t.create(threadId, 7))).toBe('uncertain');
    // Still cannot reach the server: nothing is assumed either way.
    await t.refresh(threadId);
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'pending' });
    t.net.dropAnswers = false;

    await t.refresh(threadId);
    const [made] = await t.onServer();
    expect(await t.view(threadId)).toEqual({ view: { kind: 'active', url: made!.url, expiresAt: START + 7 * DAY, otherReplies: 0 }, theirs: false });
    expect(await t.onServer()).toHaveLength(1);
    expect(t.uploads()).toHaveLength(1);
  });

  it('a request that never arrived is retried under the same id, and leaves nothing behind if abandoned', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    t.net.down = true;
    expect(await failing(t.create(threadId))).toBe('uncertain');
    t.net.down = false;
    expect(await t.onServer()).toEqual([]);
    const pending = (await t.thread(threadId)).share as { id: string };

    // Reopening the drawer straight away settles nothing: a request that had left could still land.
    await t.refresh(threadId);
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'pending', id: pending.id });
    // Half a minute on, the server's "no such share" is final, and the conversation is plainly local again.
    t.server.clock.now += 30_000;
    await t.refresh(threadId);
    expect((await t.thread(threadId)).share).toBeUndefined();

    // Or, pressing Share again before that: the same id, so a late arrival could not make a second one.
    t.net.down = true;
    expect(await failing(t.create(threadId))).toBe('uncertain');
    t.net.down = false;
    const retryId = ((await t.thread(threadId)).share as { id: string }).id;
    const made = await t.create(threadId);
    expect(t.uploads().map((upload) => upload.body.id)).toEqual([pending.id, retryId, retryId]);
    expect((await t.onServer()).map((share) => share.id)).toEqual([retryId]);
    expect(made.url).toContain('/t/');
  });

  it('a lost answer followed by different choices ends the unseen link and makes one with the new choices', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    t.net.dropAnswers = true;
    expect(await failing(t.create(threadId, null))).toBe('uncertain');
    t.net.dropAnswers = false;
    const [unseen] = await t.onServer();

    const made = await t.create(threadId, 14);
    expect(made.url).not.toBe(unseen!.url);
    expect(made.expiresAt).toBe(START + 14 * DAY);
    expect((await t.onServer()).map((share) => share.url)).toEqual([made.url]);
    const grace = await recipient(t.server);
    expect((await grace.open(unseen!.url)).status).toBe(410);
    expect((await grace.open(made.url)).status).toBe(200);
  });

  it('says "rejected" only when the server refused, and then nothing was uploaded', async () => {
    const t = setup();
    const threadId = await t.comment();
    const me = await t.signIn();
    // The day's allowance of new shares is used up.
    for (let i = 0; i < RULES.sharesPerDay; i++) expect((await t.server.call('POST', '/shares', { token: me.token, body: newShare() })).status).toBe(200);
    expect(await failing(t.create(threadId))).toBe('rejected');
    expect((await t.thread(threadId)).share).toBeUndefined(); // no note left to chase
    expect(await t.onServer()).toHaveLength(RULES.sharesPerDay);
    expect((await t.view(threadId)).view).toEqual({ kind: 'local' });

    // Signed out by the server (the session was ended elsewhere): refused, and signed out here too.
    t.server.clock.now += DAY;
    await t.server.call('POST', '/sign-out', { token: me.token });
    expect(await failing(t.create(threadId))).toBe('rejected');
    expect(await t.store.readSession()).toBeNull();
    expect((await t.thread(threadId)).share).toBeUndefined();
  });

  it('a server that is struggling is "could not confirm", never "rejected"', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    const real = t.server.env.DB;
    t.server.env.DB = { ...real, batch: async () => { throw new Error('D1_ERROR: overloaded'); } } as typeof real;
    expect(await failing(t.create(threadId))).toBe('uncertain');
    t.server.env.DB = real;
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'pending' });
    // Different choices straight away: the first request could still land, so no second share is risked yet.
    expect(await failing(t.create(threadId, 30))).toBe('uncertain');
    expect(t.uploads()).toHaveLength(1);
    t.server.clock.now += 30_000;
    await t.refresh(threadId);
    expect((await t.thread(threadId)).share).toBeUndefined();
    expect((await t.create(threadId, 30)).expiresAt).toBe(t.server.clock.now + 30 * DAY);
    expect(await t.onServer()).toHaveLength(1);
  });

  it('a conversation deleted while it uploads leaves no link behind, and is not called "nothing uploaded"', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    let deleted: Promise<unknown> | undefined;
    // (Returning false: the answer does arrive. The hook is only the moment to delete, mid-upload.)
    t.net.drop = (method, url) => {
      if (method === 'POST' && url.endsWith('/shares')) deleted ??= t.ask({ type: 'thread/delete', threadId });
      return false;
    };
    const outcome = failing(t.create(threadId));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await outcome).toBe('uncertain');
    await deleted;
    expect(await t.store.getThread(threadId)).toBeNull();
    expect(await t.onServer()).toEqual([]);
  });

  it('opening the conversation in another tab mid-upload does not forget the upload', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    // The upload is slow: while it is in flight, another tab opens the conversation and refreshes it.
    let midFlight: Promise<unknown> | undefined;
    t.net.drop = (method, url) => {
      if (method === 'POST' && url.endsWith('/shares')) midFlight ??= t.refresh(threadId);
      return method === 'POST' && url.endsWith('/shares');
    };
    expect(await failing(t.create(threadId))).toBe('uncertain');
    await midFlight;
    t.net.drop = undefined;
    // The note was not thrown away mid-flight, so the share the server made is found rather than made twice.
    const [made] = await t.onServer();
    expect((await t.thread(threadId)).share).toMatchObject({ id: made!.id });
    expect((await t.create(threadId)).url).toBe(made!.url);
    expect(await t.onServer()).toHaveLength(1);
  });
});

describe('sharing: a comment pinned to several elements', () => {
  it('uploads the first element’s description only, named so a reader knows there are more', async () => {
    const t = setup();
    const second = anchor({ selector: '#two', tag: 'section', label: 'Section “Two”', text: 'Second card only' });
    const third = anchor({ selector: '#three', tag: 'section', label: 'Section “Three”', text: 'Third card only' });
    const threadId = id();
    await t.ask({ type: 'thread/create', id: threadId, messageId: id(), href: HREF, title: 'Pricing', anchor: anchor(), more: [second, third], body: 'All three of these' });
    await t.signIn();
    const made = await t.create(threadId);

    const [upload] = t.uploads();
    expect(Object.keys(upload!.body).sort()).toEqual(['anchor', 'expires', 'id', 'messages', 'page']);
    expect(upload!.body.anchor).toEqual({ ...anchor(), label: 'Button “Explore our work” and 2 more' });
    // Nothing of the other two elements leaves the device.
    expect(JSON.stringify(t.net.calls)).not.toMatch(/Second card only|Third card only|#two|#three/);
    // What a reader is shown.
    const read = await (await recipient(t.server)).open(made.url);
    expect(read.body.share.anchor.label).toBe('Button “Explore our work” and 2 more');
    // The device still has all three.
    expect(await t.thread(threadId)).toMatchObject({ anchor: anchor(), more: [second, third], share: { state: 'active' } });
  });
});

describe('sharing: expiry and Stop sharing', () => {
  it('ends at the server’s deadline exactly, counted from creation; reading and replying do not extend it', async () => {
    // Without this the owner's follow-up is timed by today's date, and sorts after Grace's reply once
    // today is later than the test's made-up deadline (it began failing on 5 December 2026).
    const t = setup({ deviceOnTestClock: true });
    const threadId = await t.comment();
    await t.reply(threadId, 'My own follow-up');
    await t.signIn();
    t.server.clock.now = START + 3 * 60 * 60 * 1000; // shared three hours after signing in
    const made = await t.create(threadId, 7);
    const deadline = t.server.clock.now + 7 * DAY;
    expect(made.expiresAt).toBe(deadline);

    // A recipient reads and replies one millisecond before the end.
    const grace = await recipient(t.server);
    t.server.clock.now = deadline - 1;
    expect((await grace.open(made.url)).status).toBe(200);
    expect((await grace.reply(made.url, 'Agreed, from Grace')).status).toBe(200);
    expect((await grace.open(made.url)).body.share.expiresAt).toBe(deadline);
    await t.refresh(threadId);
    expect(await t.view(threadId)).toEqual({ view: { kind: 'active', url: made.url, expiresAt: deadline, otherReplies: 1 }, theirs: false });

    // At the deadline, to the millisecond, it is over for everyone.
    t.server.clock.now = deadline;
    expect((await grace.open(made.url)).status).toBe(410);
    expect((await grace.reply(made.url, 'Too late')).status).toBe(410);
    expect((await t.view(threadId)).view).toEqual({ kind: 'ended', otherReplies: 1 }); // the drawer says so even before asking
    await t.refresh(threadId);
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'ended' });
    expect(await t.onServer()).toEqual([]);

    // The server's copy, replies included, is deleted by its sweep; the owner's device keeps the conversation.
    expect((await new ApiStore(t.server.db).sweep(t.server.clock.now)).shares).toBe(1);
    const thread = await t.thread(threadId);
    expect(thread.messages.map((m) => [m.body, m.author?.name])).toEqual([
      ['The price is hard to find', undefined],
      ['My own follow-up', undefined],
      ['Agreed, from Grace', 'Grace Hopper'],
    ]);
  });

  it('an expired link is known to have ended even if the server cannot be reached', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    const made = await t.create(threadId, 14);
    t.server.clock.now = made.expiresAt!;
    t.net.down = true;
    await t.refresh(threadId);
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'ended' });
  });

  it('Stop sharing ends the link and deletes the server’s copy; the owner’s conversation stays', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    const made = await t.create(threadId);
    const grace = await recipient(t.server);
    await grace.reply(made.url, 'A reply from Grace');
    await t.refresh(threadId);

    await t.ask({ type: 'share/stop', threadId });
    expect((await grace.open(made.url)).status).toBe(410);
    expect(await t.onServer()).toEqual([]);
    expect(t.server.db.raw.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 0 });
    expect((await t.view(threadId)).view).toEqual({ kind: 'ended', otherReplies: 1 });
    expect((await t.thread(threadId)).messages.map((m) => m.body)).toEqual(['The price is hard to find', 'A reply from Grace']);
    // Stopping again (a second press, another tab) is not an error.
    await t.ask({ type: 'share/stop', threadId });
  });

  it('a stop that cannot be confirmed leaves the link shown as active', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    const made = await t.create(threadId);
    t.net.down = true;
    expect(await failing(t.ask({ type: 'share/stop', threadId }))).toBe('uncertain');
    t.net.down = false;
    expect((await t.view(threadId)).view).toMatchObject({ kind: 'active', url: made.url });
    expect((await (await recipient(t.server)).open(made.url)).status).toBe(200);
    // The stop did happen but its answer was lost: the next look at the conversation finds out.
    t.net.dropAnswers = true;
    expect(await failing(t.ask({ type: 'share/stop', threadId }))).toBe('uncertain');
    t.net.dropAnswers = false;
    await t.refresh(threadId);
    expect((await t.view(threadId)).view).toEqual({ kind: 'ended', otherReplies: 0 });
  });
});

describe('sharing: Share again', () => {
  async function shared() {
    const t = setup();
    const threadId = await t.comment('The price is hard to find');
    await t.reply(threadId, 'My own follow-up');
    await t.signIn();
    const first = await t.create(threadId);
    const grace = await recipient(t.server);
    await grace.reply(first.url, 'A reply from Grace');
    await (await recipient(t.server, 'Alan Turing')).reply(first.url, 'And one from Alan');
    await t.refresh(threadId);
    await t.ask({ type: 'share/stop', threadId });
    return { t, threadId, first, grace };
  }

  it('makes a fresh link with only the owner’s words; the old link stays dead', async () => {
    const { t, threadId, first, grace } = await shared();
    const thread = await t.thread(threadId);
    // Counted by who wrote what, not by how many messages there are.
    expect([thread.messages.length, ownRepliesIn(thread), othersIn(thread)]).toEqual([4, 1, 2]);
    expect((await t.view(threadId)).view).toEqual({ kind: 'ended', otherReplies: 2 });

    const second = await t.create(threadId, 7, false);
    expect(second.url).not.toBe(first.url);
    expect((await grace.open(first.url)).status).toBe(410);
    const read = await grace.open(second.url);
    expect(read.body.messages.map((m: any) => m.body)).toEqual(['The price is hard to find', 'My own follow-up']);
    expect(t.uploads().at(-1)!.body.messages).toHaveLength(2);
    expect(JSON.stringify(t.uploads().at(-1))).not.toContain('Grace');
    // Their earlier replies are still on the owner's device after a refresh, and are not counted as replies to the new link.
    await t.refresh(threadId);
    expect((await t.thread(threadId)).messages).toHaveLength(4);
    expect((await t.view(threadId)).view).toEqual({ kind: 'active', url: second.url, expiresAt: START + 7 * DAY, otherReplies: 0 });
    // A reply to the new link is counted, and taking it back removes that one alone.
    const sent = await grace.reply(second.url, 'A reply to the new link');
    await t.refresh(threadId);
    expect((await t.view(threadId)).view).toMatchObject({ kind: 'active', otherReplies: 1 });
    expect((await t.thread(threadId)).messages).toHaveLength(5);
    await t.server.call('DELETE', `/shares/${codeOf(second.url)}/messages/${sent.body.message.id}`, { token: grace.token });
    await t.refresh(threadId);
    expect((await t.view(threadId)).view).toMatchObject({ kind: 'active', otherReplies: 0 });
    expect((await t.thread(threadId)).messages.map((m) => m.body).sort()).toEqual(['A reply from Grace', 'And one from Alan', 'My own follow-up', 'The price is hard to find']);
  });

  it('includes other people’s earlier replies only when the owner opts in, under their names', async () => {
    const { t, threadId, first, grace } = await shared();
    const second = await t.create(threadId, null, true);
    // Carried over, so they are in the new link from the start and stopping it would delete them there.
    expect((await t.view(threadId)).view).toEqual({ kind: 'active', url: second.url, expiresAt: null, otherReplies: 2 });
    expect((await grace.open(first.url)).status).toBe(410);
    const read = await grace.open(second.url);
    // (Compared without regard to order: this test's server clock is a fixed past instant, the device's is not.)
    expect(read.body.messages[0].body).toBe('The price is hard to find');
    expect(read.body.messages.map((m: any) => [m.body, m.author.name, m.carried]).sort()).toEqual([
      ['A reply from Grace', 'Grace Hopper', true],
      ['And one from Alan', 'Alan Turing', true],
      ['My own follow-up', 'Ada Lovelace', false],
      ['The price is hard to find', 'Ada Lovelace', false],
    ]);
    // Refreshing keeps them as other people's on the device: carried words are never taken for the owner's.
    await t.refresh(threadId);
    const thread = await t.thread(threadId);
    expect([thread.messages.length, ownRepliesIn(thread), othersIn(thread)]).toEqual([4, 1, 2]);
    expect(thread.messages.map((m) => [m.body, m.author]).sort()).toEqual([
      ['A reply from Grace', { name: 'Grace Hopper', carried: true }],
      ['And one from Alan', { name: 'Alan Turing', carried: true }],
      ['My own follow-up', undefined],
      ['The price is hard to find', undefined],
    ]);
  });

  it('a share-again attempt that is refused, or abandoned, goes back to "no longer shared"', async () => {
    const { t, threadId } = await shared();
    t.net.down = true;
    expect(await failing(t.create(threadId))).toBe('uncertain');
    expect((await t.view(threadId)).view).toEqual({ kind: 'ended', otherReplies: 2 }); // the opt-in is still offered
    t.net.down = false;
    t.server.clock.now += 30_000;
    await t.refresh(threadId);
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'ended' });
  });
});

describe('sharing: other people’s replies on the owner’s device', () => {
  it('brings replies in with their names, follows a rename, and drops a reply that was taken back', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    const made = await t.create(threadId);
    const grace = await recipient(t.server);
    const sent = await grace.reply(made.url, 'A reply from Grace');
    await t.reply(threadId, 'Written in the drawer after sharing');
    await t.refresh(threadId);
    let thread = await t.thread(threadId);
    expect(thread.messages.map((m) => [m.body, m.author?.name])).toEqual([
      ['The price is hard to find', undefined],
      ['A reply from Grace', 'Grace Hopper'],
      ['Written in the drawer after sharing', undefined],
    ]);

    await t.server.call('PATCH', '/me', { token: grace.token, body: { name: 'Rear Admiral Hopper' } });
    await t.refresh(threadId);
    expect((await t.thread(threadId)).messages[1]!.author).toEqual({ name: 'Rear Admiral Hopper' });

    await t.server.call('DELETE', `/shares/${codeOf(made.url)}/messages/${sent.body.message.id}`, { token: grace.token });
    await t.refresh(threadId);
    thread = await t.thread(threadId);
    // The owner's own words are never touched by a refresh, shared or not.
    expect(thread.messages.map((m) => m.body)).toEqual(['The price is hard to find', 'Written in the drawer after sharing']);
    expect(t.uploads()).toHaveLength(1); // refreshing uploads nothing, including the reply written afterwards
  });

  it('treats what the server sends back as untrusted', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    const made = await t.create(threadId);
    const real = t.server.env.DB;
    // A server answering nonsense for the conversation.
    t.net.drop = undefined;
    const bogus = { ok: true, share: { expiresAt: 'soon' }, messages: [{ id: '../../etc', body: 'x', author: { name: 'M' } }, { id: id(), body: '', author: { name: 'M' } }, 'nope', { id: id(), body: 'kept', author: { name: `  ${'N'.repeat(200)}  ` } }] };
    const service = createShareService({ store: t.store, apiUrl: API, now: () => t.server.clock.now, newId: id, fetch: async () => ({ status: 200, json: async () => bogus }) });
    await service.refresh(threadId);
    const thread = await t.thread(threadId);
    expect(thread.messages.map((m) => m.body)).toEqual(['The price is hard to find', 'kept']);
    expect(thread.messages[1]!.author!.name).toHaveLength(60);
    expect(thread.share).toMatchObject({ state: 'active', url: made.url, expiresAt: null });
    expect(real).toBe(t.server.env.DB);
  });
});

describe('sharing: Change name', () => {
  it('renames the account everywhere, including on what was shared earlier', async () => {
    const t = setup();
    const threadId = await t.comment();
    await t.signIn();
    const made = await t.create(threadId);
    const grace = await recipient(t.server);
    expect((await grace.open(made.url)).body.messages[0].author.name).toBe('Ada Lovelace');

    expect(await t.ask({ type: 'account/rename', name: '  Countess   Lovelace ' })).toEqual({ account: { name: 'Countess Lovelace' } });
    // On this device, at once…
    expect(parseAccount((await t.area.get(KEYS.account))[KEYS.account])!.name).toBe('Countess Lovelace');
    expect((await t.ask({ type: 'account/status' })).account).toEqual({ name: 'Countess Lovelace' });
    // …and beside the comment shared before the change.
    const read = await grace.open(made.url);
    expect(read.body.share.owner.name).toBe('Countess Lovelace');
    expect(read.body.messages[0].author.name).toBe('Countess Lovelace');
    // The sign-in itself is untouched.
    expect((await t.onServer())).toHaveLength(1);
  });

  it('keeps the old name when saving fails, and says it failed', async () => {
    const t = setup();
    await t.signIn();
    t.net.down = true;
    expect(await failing(t.ask({ type: 'account/rename', name: 'Countess Lovelace' }))).toBe('uncertain');
    t.net.down = false;
    expect((await t.store.readSession())!.name).toBe('Ada Lovelace');
    expect((await t.server.call('GET', '/me', { token: (await t.store.readSession())!.token })).body.account.name).toBe('Ada Lovelace');
    // Trying again works.
    await t.ask({ type: 'account/rename', name: 'Countess Lovelace' });
    expect((await t.store.readSession())!.name).toBe('Countess Lovelace');
  });

  it('a name changed on another device shows here when the drawer reopens', async () => {
    const t = setup();
    const threadId = await t.comment();
    const me = await t.signIn();
    await t.server.call('PATCH', '/me', { token: me.token, body: { name: 'Ada on her laptop' } });
    await t.refresh(threadId);
    expect((await t.store.readSession())).toMatchObject({ name: 'Ada on her laptop', ref: me.ref, token: me.token });
  });

  it('a guest cannot rename, and nothing is sent', async () => {
    const t = setup();
    expect(await failing(t.ask({ type: 'account/rename', name: 'Nobody' }))).toBe('uncertain');
    expect(t.net.calls).toEqual([]);
  });
});

describe('sharing: restarting, and other people on the same device', () => {
  it('restarting the extension restores the shared state, and an unsettled attempt', async () => {
    const t = setup();
    const shared = await t.comment('Shared before the restart');
    const unsettled = await t.comment('Its answer was lost before the restart');
    await t.signIn();
    const made = await t.create(shared, 14);
    t.net.dropAnswers = true;
    expect(await failing(t.create(unsettled))).toBe('uncertain');

    // The browser closes. A new background starts with nothing in memory, only what was saved.
    const after = setup({ area: t.area, server: t.server });
    expect(await after.view(shared)).toEqual({ view: { kind: 'active', url: made.url, expiresAt: START + 14 * DAY, otherReplies: 0 }, theirs: false });
    await after.refresh(unsettled);
    const [, second] = (await after.onServer()).sort((a, b) => (a.url === made.url ? -1 : b.url === made.url ? 1 : 0));
    expect((await after.view(unsettled)).view).toEqual({ kind: 'active', url: second!.url, expiresAt: null, otherReplies: 0 });
    expect(await after.onServer()).toHaveLength(2);
    // And it can still be stopped.
    await after.ask({ type: 'share/stop', threadId: shared });
    expect((await after.view(shared)).view).toEqual({ kind: 'ended', otherReplies: 0 });
  });

  it('another person signing in on the same device gets none of the owner’s controls', async () => {
    const t = setup();
    const threadId = await t.comment();
    const ada = await t.signIn('Ada Lovelace');
    const made = await t.create(threadId);

    // Signed out: a guest sees a local conversation, with no link.
    await t.ask({ type: 'account/sign-out' });
    expect(await t.view(threadId)).toEqual({ view: { kind: 'local' }, theirs: true });
    expect(JSON.stringify(await t.view(threadId))).not.toContain('/t/');

    // Someone else signs in on this device.
    const grace = await t.signIn('Grace Hopper');
    expect(grace.ref).not.toBe(ada.ref);
    expect(await t.view(threadId)).toEqual({ view: { kind: 'local' }, theirs: true });
    expect(await failing(t.ask({ type: 'share/stop', threadId }))).toBe('forbidden');
    expect(await failing(t.create(threadId))).toBe('forbidden');
    await t.refresh(threadId);
    expect((await t.thread(threadId)).share).toMatchObject({ state: 'active', owner: ada.ref, url: made.url });
    expect(await t.onServer()).toEqual([]); // Grace has shared nothing
    expect((await (await recipient(t.server, 'Alan Turing')).open(made.url)).status).toBe(200); // Ada's link still works

    // The owner signs back in, a new session for the same account: their controls return.
    await t.ask({ type: 'account/sign-out' });
    const back = await t.signIn('Ada Lovelace');
    expect(back.ref).toBe(ada.ref);
    expect(back.token).not.toBe(ada.token);
    expect((await t.view(threadId)).view).toMatchObject({ kind: 'active', url: made.url });
    await t.ask({ type: 'share/stop', threadId });
    expect((await t.view(threadId)).view).toEqual({ kind: 'ended', otherReplies: 0 });
  });

  it('the account reference is the same at every sign-in, different per person, and is not the account’s id', async () => {
    const server = createServer();
    const first = await server.call('POST', '/test/sign-in', { body: { name: 'Ada', subject: 'ada' } });
    const again = await server.call('POST', '/test/sign-in', { body: { name: 'Ada', subject: 'ada' } });
    const other = await server.call('POST', '/test/sign-in', { body: { name: 'Ada', subject: 'someone-else' } });
    expect(first.body.account.ref).toMatch(/^[0-9a-f]{24}$/);
    expect(again.body.account.ref).toBe(first.body.account.ref);
    expect(other.body.account.ref).not.toBe(first.body.account.ref);
    const ids = (server.db.raw.prepare('SELECT id FROM accounts').all() as { id: string }[]).map((row) => row.id);
    for (const accountId of ids) expect(first.body.account.ref).not.toContain(accountId.slice(0, 12));
    // GET /me and PATCH /me give it too; nobody else's is ever sent to anyone.
    expect((await server.call('GET', '/me', { token: first.body.token })).body.account).toEqual({ name: 'Ada', ref: first.body.account.ref });
    expect((await server.call('PATCH', '/me', { token: first.body.token, body: { name: 'Ada L.' } })).body.account).toEqual({ name: 'Ada L.', ref: first.body.account.ref });
    const made = await server.call('POST', '/shares', { token: first.body.token, body: newShare() });
    const read = await server.call('GET', `/shares/${codeOf(made.body.share.url)}`, { token: other.body.token });
    expect(JSON.stringify(read.body)).not.toContain(first.body.account.ref);
  });
});

describe('saved data', () => {
  it('conversations saved before sharing existed open unchanged', async () => {
    const area = new FakeArea();
    const old: Thread = { id: id(), number: 1, pageKey: 'https://example.com/pricing', origin: 'https://example.com', anchor: anchor(), status: 'open', messages: [{ id: id(), body: 'From version 3', createdAt: new Date(START).toISOString() }], createdAt: new Date(START).toISOString(), updatedAt: new Date(START).toISOString() };
    area.items[KEYS.data] = { version: 3, threads: { [old.id]: old }, pages: {} };
    const t = setup({ area });
    expect(await t.thread(old.id)).toEqual(old);
    await t.reply(old.id, 'Written after the update');
    expect((area.items[KEYS.data] as { version: number }).version).toBe(SCHEMA_VERSION);
    expect((await t.view(old.id)).view).toEqual({ kind: 'local' });
    expect([ownRepliesIn(await t.thread(old.id)), othersIn(await t.thread(old.id))]).toEqual([1, 0]);
  });
});
