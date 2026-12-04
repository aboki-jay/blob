import { describe, expect, it } from 'vitest';
import { createAccountService, type AccountDeps, type PendingEmail } from '@/lib/account';
import { handleRequest, type HandlerDeps } from '@/lib/handler';
import { parseRequest } from '@/lib/messages';
import { createShareService } from '@/lib/share';
import { getPageInfo } from '@/lib/page';
import { BlobStore, KEYS, PENDING_EMAIL_KEY, SESSION_KEY, parsePendingEmail, parseSettings, readData } from '@/lib/storage/store';
import { handle } from '../../worker/api/src/index';
import { RULES } from '../../worker/api/src/store';
import { createServer, type Server } from './api-helpers';
import { FakeArea, anchor, id } from './helpers';

/**
 * Signing in by emailed code, end to end without a browser: the extension's
 * real sign-in logic (lib/account.ts) and request handling (lib/handler.ts)
 * talking to the real sharing server (worker/api), with a local mail stand-in
 * in place of Resend. Only Chrome's own plumbing and the network are replaced.
 */

const MINUTE = 60_000;
const ADA = 'ada@example.com';
const popup = { fromExtensionPage: true };
const page = { fromExtensionPage: false, pageOrigin: 'https://example.com' };

function setup() {
  const server: Server = createServer({ RESEND_API_KEY: 're_not_a_real_key', OTP_FROM: 'Blob <no-reply@auth.davidokunlola.com>' });
  const area = new FakeArea(); // chrome.storage.local: what is saved to disk
  const memory: { value: PendingEmail | null; writes: unknown[] } = { value: null, writes: [] }; // chrome.storage.session
  const net = { down: false, dropAnswers: false, calls: [] as { url: string; body: string }[] };
  const store = new BlobStore(area);
  const deps: AccountDeps = {
    store,
    apiUrl: 'https://sharing.example',
    clientId: 'client.apps.googleusercontent.com',
    redirectUrl: () => 'https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/',
    launch: async () => undefined,
    nonce: () => 'nonce-0123456789abcdef',
    now: () => server.clock.now,
    pending: {
      read: async () => structuredClone(memory.value),
      write: async (value) => {
        memory.writes.push(structuredClone(value));
        memory.value = structuredClone(value);
      },
    },
    // The network: straight into the server's real request handler.
    fetch: async (url, init) => {
      net.calls.push({ url, body: init.body ?? '' });
      if (net.down) throw new TypeError('Failed to fetch');
      const response = await handle(new Request(url, { method: init.method, headers: init.headers, body: init.body }), server.env, { now: () => server.clock.now, sendEmail: server.mail.send });
      // The server has acted; then the answer is lost on its way back.
      if (net.dropAnswers) throw new TypeError('Failed to fetch');
      return { status: response.status, json: () => response.json() };
    },
  };
  const account = createAccountService(deps);
  const share = createShareService({ store, apiUrl: deps.apiUrl, fetch: deps.fetch, now: deps.now, newId: () => crypto.randomUUID() });
  const handlerDeps: HandlerDeps = { store, account, share, activateTab: async () => undefined, disableSite: async () => undefined, feedback: { enabled: false, send: async () => undefined } };
  /** What the popup does: a message to the background. Throws as the popup's service does when the answer is not ok. */
  const ask = async <T = any>(message: Record<string, unknown>, sender = popup): Promise<T> => {
    const reply = await handleRequest(message, sender, handlerDeps);
    if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.error });
    return reply.data as T;
  };
  const inbox = () => server.mail.sent;
  const codeIn = (index = -1) => /\n([0-9]{6})\n/.exec(inbox().at(index)!.text)![1]!;
  const status = (sender = popup) => ask<{ available: boolean; account: { name: string } | null; failed: boolean; pendingEmail?: PendingEmail | null }>({ type: 'account/status' }, sender);
  return { server, area, memory, net, store, account, ask, inbox, codeIn, status };
}

const wrong = (code: string) => (code === '111111' ? '222222' : '111111');

describe('signing in with an emailed code', () => {
  it('asks for a code, reads it from the inbox, and is signed in', async () => {
    const t = setup();
    const challenge = await t.ask({ type: 'auth/email-request', email: ' Ada@Example.com ' });
    expect(challenge).toEqual({ id: expect.any(String), maskedEmail: 'A•••@example.com', expiresAt: t.server.clock.now + 10 * MINUTE, resendAt: t.server.clock.now + MINUTE });
    expect(t.inbox()).toHaveLength(1);
    expect(t.inbox()[0]!.to).toBe('Ada@Example.com');

    const reply = await t.ask({ type: 'auth/email-verify', id: challenge.id, code: t.codeIn(), attemptId: id() });
    // The popup is told the outcome and nothing else: no session secret.
    expect(reply).toEqual({ result: 'accepted' });

    // The background holds the session; the welcome screen is answered; the request is cleared.
    expect(await t.status()).toEqual({ available: true, account: { name: 'Blob user' }, failed: false, pendingEmail: null });
    expect(parseSettings(t.area.items[KEYS.settings]).onboarded).toBe(true);
    expect(t.area.items[KEYS.account]).toEqual({ name: 'Blob user', expiresAt: t.server.clock.now + RULES.sessionMs, ref: expect.stringMatching(/^[0-9a-f]{24}$/) });
    expect(typeof t.area.items[SESSION_KEY]).toBe('string');
    expect(t.memory.value).toBeNull();
    // And the session is real: the server knows it.
    const me = await handle(new Request('https://sharing.example/api/v1/me', { headers: { authorization: `Bearer ${String(t.area.items[SESSION_KEY])}` } }), t.server.env, { now: () => t.server.clock.now });
    expect(await me.json()).toMatchObject({ ok: true, account: { name: 'Blob user' } });
  });

  it('writes neither the address nor the digits to saved storage, and never stores the digits at all', async () => {
    const t = setup();
    const challenge = await t.ask({ type: 'auth/email-request', email: 'ada.private@example.com' });
    const code = t.codeIn();
    await t.ask({ type: 'auth/email-verify', id: challenge.id, code: wrong(code), attemptId: id() });
    // Saved storage (the disk): nothing about this sign-in yet.
    expect(JSON.stringify(t.area.items)).not.toMatch(/ada\.private|example\.com/);
    // The browser's memory: the address and the request, but no digits, right or wrong.
    expect(t.memory.value).toMatchObject({ email: 'ada.private@example.com', challenge: { id: challenge.id } });
    await t.ask({ type: 'auth/email-verify', id: challenge.id, code, attemptId: id() });
    const everythingKept = JSON.stringify([t.area.items, t.memory.writes]);
    expect(everythingKept).not.toContain(code);
    expect(everythingKept).not.toContain(wrong(code));
    // After signing in, the address is gone from memory too, and was never on disk.
    expect(t.memory.value).toBeNull();
    expect(JSON.stringify(t.area.items)).not.toMatch(/ada\.private/);
    expect(Object.values(KEYS)).not.toContain(PENDING_EMAIL_KEY);
  });

  it('leaves guest comments exactly as they were, and sends none of them', async () => {
    const t = setup();
    await t.store.createThread({ id: id(), messageId: id(), page: getPageInfo('https://example.com/')!, title: 'Home', anchor: anchor(), body: 'A private thought' });
    const before = structuredClone(await readData(t.area));
    const challenge = await t.ask({ type: 'auth/email-request', email: ADA });
    await t.ask({ type: 'auth/email-verify', id: challenge.id, code: t.codeIn(), attemptId: id() });
    expect(await readData(t.area)).toEqual(before);
    expect(JSON.stringify(t.net.calls)).not.toContain('A private thought');
    expect(JSON.stringify(t.inbox())).not.toContain('A private thought');
  });
});

describe('reopening the popup', () => {
  it('carries on with the same request, its original deadlines, and no digits', async () => {
    const t = setup();
    const challenge = await t.ask({ type: 'auth/email-request', email: ADA });
    t.server.clock.now += 3 * MINUTE; // the person goes to read their email
    const reopened = await t.status();
    expect(reopened.pendingEmail).toEqual({ email: ADA, challenge });
    expect(reopened.account).toBeNull();
    // Reopening sends no email.
    expect(t.inbox()).toHaveLength(1);
    // The code still works within its original ten minutes.
    expect(await t.ask({ type: 'auth/email-verify', id: challenge.id, code: t.codeIn(), attemptId: id() })).toEqual({ result: 'accepted' });
  });

  it('shows it as expired after the deadline, then forgets it an hour later', async () => {
    const t = setup();
    const challenge = await t.ask({ type: 'auth/email-request', email: ADA });
    t.server.clock.now = challenge.expiresAt + 5 * MINUTE;
    expect((await t.status()).pendingEmail?.challenge.expiresAt).toBe(challenge.expiresAt);
    t.server.clock.now = challenge.expiresAt + 60 * MINUTE;
    expect((await t.status()).pendingEmail).toBeNull();
    expect(t.memory.value).toBeNull();
  });

  it('remembers that a code was locked or found expired', async () => {
    const t = setup();
    const challenge = await t.ask({ type: 'auth/email-request', email: ADA });
    const code = t.codeIn();
    const results: string[] = [];
    for (let attempt = 0; attempt < 5; attempt++) results.push((await t.ask({ type: 'auth/email-verify', id: challenge.id, code: wrong(code), attemptId: id() })).result);
    expect(results).toEqual(['incorrect', 'incorrect', 'incorrect', 'incorrect', 'locked']);
    expect((await t.status()).pendingEmail?.challenge).toEqual({ ...challenge, locked: true });

    t.server.clock.now += MINUTE;
    const fresh = await t.ask({ type: 'auth/email-resend', id: challenge.id });
    expect((await t.status()).pendingEmail?.challenge).toEqual(fresh); // a new code: not locked
    t.server.clock.now = fresh.expiresAt + 1;
    expect(await t.ask({ type: 'auth/email-verify', id: fresh.id, code: t.codeIn(), attemptId: id() })).toEqual({ result: 'expired' });
    expect((await t.status()).pendingEmail?.challenge.expiresAt).toBeLessThanOrEqual(t.server.clock.now);
  });

  it('never hands the pending request, or the address, to the copy of Blob inside a web page', async () => {
    const t = setup();
    await t.ask({ type: 'auth/email-request', email: ADA });
    const seenByPage = await t.status(page);
    expect(seenByPage).toEqual({ available: true, account: null, failed: false });
    expect(JSON.stringify(seenByPage)).not.toContain('example.com');
  });
});

describe('resending and correcting the address', () => {
  it('resend goes to the same address, replaces the code, and only the newest works', async () => {
    const t = setup();
    const first = await t.ask({ type: 'auth/email-request', email: ADA });
    const oldCode = t.codeIn();
    t.server.clock.now += MINUTE;
    const second = await t.ask({ type: 'auth/email-resend', id: first.id });
    expect(t.inbox().map((email) => email.to)).toEqual([ADA, ADA]);
    expect(second.id).not.toBe(first.id);
    expect((await t.status()).pendingEmail?.challenge).toEqual(second);
    if (oldCode !== t.codeIn()) expect(await t.ask({ type: 'auth/email-verify', id: second.id, code: oldCode, attemptId: id() })).toEqual({ result: 'incorrect' });
    expect(await t.ask({ type: 'auth/email-verify', id: second.id, code: t.codeIn(), attemptId: id() })).toEqual({ result: 'accepted' });
  });

  it('a resend inside the minute is refused, and the first code carries on', async () => {
    const t = setup();
    const first = await t.ask({ type: 'auth/email-request', email: ADA });
    await expect(t.ask({ type: 'auth/email-resend', id: first.id })).rejects.toMatchObject({ code: 'send-failed' });
    expect((await t.status()).pendingEmail?.challenge).toEqual(first);
    expect(t.inbox()).toHaveLength(1);
    expect(await t.ask({ type: 'auth/email-verify', id: first.id, code: t.codeIn(), attemptId: id() })).toEqual({ result: 'accepted' });
  });

  it('a failed resend keeps the earlier code, its deadline and its remaining tries', async () => {
    const t = setup();
    const first = await t.ask({ type: 'auth/email-request', email: ADA });
    const code = t.codeIn();
    await t.ask({ type: 'auth/email-verify', id: first.id, code: wrong(code), attemptId: id() });
    t.server.clock.now += 2 * MINUTE;
    t.server.mail.failing = true;
    await expect(t.ask({ type: 'auth/email-resend', id: first.id })).rejects.toMatchObject({ code: 'send-failed' });
    expect((await t.status()).pendingEmail).toEqual({ email: ADA, challenge: first });
    // Three more wrong tries, then the right one on the fifth: the count carried on from one.
    for (let attempt = 0; attempt < 3; attempt++) expect((await t.ask({ type: 'auth/email-verify', id: first.id, code: wrong(code), attemptId: id() })).result).toBe('incorrect');
    expect(await t.ask({ type: 'auth/email-verify', id: first.id, code, attemptId: id() })).toEqual({ result: 'accepted' });
  });

  it('a corrected address replaces the request; the first code no longer works', async () => {
    const t = setup();
    const typo = await t.ask({ type: 'auth/email-request', email: 'ada@exmaple.com' });
    const typoCode = t.codeIn();
    const fixed = await t.ask({ type: 'auth/email-request', email: ADA, previousId: typo.id });
    expect((await t.status()).pendingEmail).toEqual({ email: ADA, challenge: fixed });
    expect(await t.ask({ type: 'auth/email-verify', id: typo.id, code: typoCode, attemptId: id() })).toEqual({ result: 'expired' });
    expect(await t.ask({ type: 'auth/email-verify', id: fixed.id, code: t.codeIn(), attemptId: id() })).toEqual({ result: 'accepted' });
  });

  it('if sending to the corrected address fails, the first request stays as it was', async () => {
    const t = setup();
    const first = await t.ask({ type: 'auth/email-request', email: ADA });
    t.server.mail.failing = true;
    await expect(t.ask({ type: 'auth/email-request', email: 'ada@other.example', previousId: first.id })).rejects.toMatchObject({ code: 'send-failed' });
    expect((await t.status()).pendingEmail).toEqual({ email: ADA, challenge: first });
    expect(await t.ask({ type: 'auth/email-verify', id: first.id, code: t.codeIn(), attemptId: id() })).toEqual({ result: 'accepted' });
  });

  it('resend with nothing pending, or for another request, sends nothing', async () => {
    const t = setup();
    await expect(t.ask({ type: 'auth/email-resend', id: 'x'.repeat(32) })).rejects.toMatchObject({ code: 'send-failed' });
    const first = await t.ask({ type: 'auth/email-request', email: ADA });
    t.server.clock.now += MINUTE;
    await expect(t.ask({ type: 'auth/email-resend', id: 'y'.repeat(32) })).rejects.toMatchObject({ code: 'send-failed' });
    expect(t.inbox()).toHaveLength(1);
    expect((await t.status()).pendingEmail?.challenge).toEqual(first);
  });
});

describe('when things go wrong', () => {
  it('a delivery failure is reported as one, and nothing is pending', async () => {
    const t = setup();
    t.server.mail.failing = true;
    await expect(t.ask({ type: 'auth/email-request', email: ADA })).rejects.toMatchObject({ code: 'send-failed' });
    expect((await t.status()).pendingEmail).toBeNull();
    t.server.mail.failing = false;
    const challenge = await t.ask({ type: 'auth/email-request', email: ADA }); // at once: nothing was sent before
    expect(await t.ask({ type: 'auth/email-verify', id: challenge.id, code: t.codeIn(), attemptId: id() })).toEqual({ result: 'accepted' });
  });

  it('an unreachable server is a failed send, not a sent code', async () => {
    const t = setup();
    t.net.down = true;
    await expect(t.ask({ type: 'auth/email-request', email: ADA })).rejects.toMatchObject({ code: 'send-failed' });
    expect(t.inbox()).toEqual([]);
    expect((await t.status()).pendingEmail).toBeNull();
  });

  it('an interrupted check that was accepted completes on Retry, with one session', async () => {
    const t = setup();
    const challenge = await t.ask({ type: 'auth/email-request', email: ADA });
    const attemptId = id();
    t.net.dropAnswers = true;
    await expect(t.ask({ type: 'auth/email-verify', id: challenge.id, code: t.codeIn(), attemptId })).rejects.toMatchObject({ code: 'sign-in-failed' });
    // Nobody is signed in on the device yet, and the request is still pending.
    expect((await t.status()).account).toBeNull();
    expect((await t.status()).pendingEmail?.challenge).toEqual(challenge);

    t.net.dropAnswers = false;
    expect(await t.ask({ type: 'auth/email-verify', id: challenge.id, code: t.codeIn(), attemptId })).toEqual({ result: 'accepted' });
    expect((await t.status()).account).toEqual({ name: 'Blob user' });
    // The server holds exactly one session: the one this device has.
    expect(t.server.db.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 1 });
  });

  it('an interrupted check that was wrong returns the same answer on Retry and counts once', async () => {
    const t = setup();
    const challenge = await t.ask({ type: 'auth/email-request', email: ADA });
    const code = t.codeIn();
    const attemptId = id();
    t.net.dropAnswers = true;
    await expect(t.ask({ type: 'auth/email-verify', id: challenge.id, code: wrong(code), attemptId })).rejects.toMatchObject({ code: 'sign-in-failed' });
    t.net.dropAnswers = false;
    for (let retry = 0; retry < 3; retry++) expect(await t.ask({ type: 'auth/email-verify', id: challenge.id, code: wrong(code), attemptId })).toEqual({ result: 'incorrect' });
    expect(t.server.db.raw.prepare('SELECT wrong FROM email_challenges').get()).toEqual({ wrong: 1 });
  });

  it('a check that never reached the server can simply be retried', async () => {
    const t = setup();
    const challenge = await t.ask({ type: 'auth/email-request', email: ADA });
    const attemptId = id();
    t.net.down = true;
    await expect(t.ask({ type: 'auth/email-verify', id: challenge.id, code: t.codeIn(), attemptId })).rejects.toMatchObject({ code: 'sign-in-failed' });
    t.net.down = false;
    expect(await t.ask({ type: 'auth/email-verify', id: challenge.id, code: t.codeIn(), attemptId })).toEqual({ result: 'accepted' });
  });

  it('signing out clears a waiting request too', async () => {
    const t = setup();
    await t.ask({ type: 'auth/email-request', email: ADA });
    await t.ask({ type: 'account/sign-out' });
    expect(t.memory.value).toBeNull();
  });
});

describe('who may ask', () => {
  it('only the popup can send codes or check them', async () => {
    const t = setup();
    for (const message of [{ type: 'auth/email-request', email: ADA }, { type: 'auth/email-resend', id: 'x'.repeat(32) }, { type: 'auth/email-verify', id: 'x'.repeat(32), code: '123456', attemptId: id() }]) {
      await expect(t.ask(message, page)).rejects.toMatchObject({ code: 'forbidden' });
    }
    expect(t.inbox()).toEqual([]);
    expect(t.net.calls).toEqual([]);
  });

  it('checks every request before acting on it', () => {
    expect(parseRequest({ type: 'auth/email-request', email: '  ada@example.com  ', extra: 1 })).toEqual({ type: 'auth/email-request', email: 'ada@example.com' });
    expect(parseRequest({ type: 'auth/email-request', email: ADA, previousId: 'p'.repeat(32) })).toEqual({ type: 'auth/email-request', email: ADA, previousId: 'p'.repeat(32) });
    expect(parseRequest({ type: 'auth/email-request', email: '' })).toBeNull();
    expect(parseRequest({ type: 'auth/email-request', email: 'a'.repeat(300) })).toBeNull();
    expect(parseRequest({ type: 'auth/email-request', email: ADA, previousId: 'no' })).toBeNull();
    expect(parseRequest({ type: 'auth/email-resend', id: 'short' })).toBeNull();
    expect(parseRequest({ type: 'auth/email-verify', id: 'x'.repeat(32), code: '000042', attemptId: 'attempt-12345678' })).toEqual({ type: 'auth/email-verify', id: 'x'.repeat(32), code: '000042', attemptId: 'attempt-12345678' });
    for (const code of ['12345', '1234567', '12345a', 123456, ' 123456']) expect(parseRequest({ type: 'auth/email-verify', id: 'x'.repeat(32), code, attemptId: 'attempt-12345678' })).toBeNull();
    expect(parseRequest({ type: 'auth/email-verify', id: 'x'.repeat(32), code: '123456' })).toBeNull();
  });

  it('ignores anything in memory that is not a pending request', () => {
    const good = { email: ADA, challenge: { id: 'x'.repeat(32), maskedEmail: 'a•••@example.com', expiresAt: 2, resendAt: 1 } };
    expect(parsePendingEmail(good)).toEqual(good);
    expect(parsePendingEmail({ ...good, challenge: { ...good.challenge, locked: true, code: '123456' } })).toEqual({ ...good, challenge: { ...good.challenge, locked: true } });
    for (const bad of [null, 'x', {}, { email: ADA }, { ...good, email: '' }, { ...good, challenge: { ...good.challenge, id: 'no' } }, { ...good, challenge: { ...good.challenge, expiresAt: 'soon' } }]) expect(parsePendingEmail(bad)).toBeNull();
  });

  it('is switched off where this copy of Blob has no server', async () => {
    const t = setup();
    const offline = createAccountService({ store: t.store, apiUrl: '', clientId: 'c', redirectUrl: () => '', launch: async () => undefined, fetch: async () => ({ status: 500, json: async () => null }), now: Date.now, nonce: () => 'n' });
    await expect(offline.requestEmailCode(ADA)).rejects.toMatchObject({ code: 'unavailable' });
    await expect(offline.verifyEmailCode('x'.repeat(32), '123456', id())).rejects.toMatchObject({ code: 'unavailable' });
  });
});
