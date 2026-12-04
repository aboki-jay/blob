/**
 * Blob's sharing server: a Cloudflare Worker with a D1 database.
 *
 * This file turns web requests into calls on the store (store.ts) and store
 * results into answers. It decides nothing about access itself beyond "is this
 * person signed in": the rules live in the store, in the same step as the
 * reads and writes they guard.
 *
 * Everything is JSON under /api/v1. The extension sends its session secret as
 * `Authorization: Bearer <secret>`. Those requests never read a cookie, which
 * is what makes it safe to accept them from any origin (the extension has no
 * fixed one).
 *
 * Signing in is by Google (google.ts checks Google's signed note) or by a
 * six-digit code sent by email (mail.ts sends it; the rules for it are in
 * store.ts).
 *
 * The web page for recipients is served from here too: the same page at every
 * /t/<code>, whatever the code, so that a signed-out visitor learns nothing
 * about a link. The page talks to /api/v1/web/..., the one place a cookie is
 * read, and only for requests the page itself made (see web.ts).
 *
 * So are the pictures in the sign-in email, at /email/ (see pictures.ts).
 */

import { fingerprint, randomToken, sha256 } from './crypto';
import type { Db } from './db';
import { GoogleKeys, verifyGoogleToken } from './google';
import { RESEND_ENDPOINT, makeCode, resendSender, signInEmail, type MailSender } from './mail';
import { EMAIL_PICTURE_FOLDER, EMAIL_PICTURE_HEADERS, emailPictureAt } from './pictures';
import { ApiStore, RULES, type Account, type Failure, type SharedConversation } from './store';
import { GOOGLE_WAIT_MS, PAGE_HEADERS, PUBLIC_PAGES, PUBLIC_PAGE_HEADERS, clearCookie, cookieNames, fromOwnPage, googleAddress, readCookie, setCookie } from './web';
import { cleanName, isChallengeId, isCode, isToken, maskEmail, parseEmail, parseNewShare, parseReply } from './validate';
import { isId } from '../../../lib/input';

export interface Env {
  DB: Db;
  /** The key identities are scrambled with. A secret, never in the repository. */
  FINGERPRINT_KEY?: string;
  /** "on" only on a developer's machine and on the test copy. See `testSignInAllowed`. */
  TEST_SIGN_IN?: string;
  /** Where shared links point, e.g. https://blob.davidokunlola.com. Defaults to wherever the request came in. */
  PUBLIC_ORIGIN?: string;
  /** Blob's "Sign in with Google" client id. Public. Without it there is no Google sign-in. */
  GOOGLE_CLIENT_ID?: string;
  /** The key for sending email through Resend. A secret, never in the repository. Read in this file only. */
  RESEND_API_KEY?: string;
  /** Who sign-in emails come from, e.g. "Blob <no-reply@auth.davidokunlola.com>". Not a secret. */
  OTP_FROM?: string;
  /**
   * For trying the server on a developer's own machine: where to hand emails
   * instead of Resend. Ignored unless the request arrived at localhost, so it
   * can do nothing on a deployed copy. See `mailSender`.
   */
  MAIL_STAND_IN_URL?: string;
  /**
   * The built web page for recipients (`npm run build:recipient`), as
   * Cloudflare's static files. Without it there is no page, only the API.
   */
  ASSETS?: { fetch(input: Request | URL | string): Promise<Response> };
}

export interface Deps {
  now(): number;
  /** Google's public keys. Tests supply their own. */
  googleKeys?: GoogleKeys;
  /** Sends an email. Tests supply a stand-in that keeps what it is given. */
  sendEmail?: MailSender;
  /** Makes a six-digit code. Tests supply known ones. */
  makeCode?: () => string;
}

/** Remembered for as long as Cloudflare keeps this copy of the server running. */
const googleKeys = new GoogleKeys();

/** The real service's address. The test-only sign-in can never work here. */
export const PRODUCTION_HOSTS = ['blob.davidokunlola.com'];

const BASE = '/api/v1';
/** The most a request may carry. Sharing uploads a whole conversation; nothing else needs much. */
const MAX_BODY = { share: 400_000, other: 16_000 };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '86400',
};

const STATUS: Record<string, number> = {
  unauthorized: 401,
  forbidden: 403,
  'not-found': 404,
  'method-not-allowed': 405,
  gone: 410,
  'too-large': 413,
  invalid: 400,
  full: 409,
  'too-many': 429,
  /** The sign-in email could not be handed to the email service. */
  'mail-failed': 502,
  busy: 503,
};

class Refusal extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
const ok = (data: Record<string, unknown> = {}) => json(200, { ok: true, ...data });
const refuse = (code: string) => json(STATUS[code] ?? 400, { ok: false, error: code });

/** Turns a store failure into a refusal; passes a success through. */
function unless<T>(result: T | Failure): T {
  if (typeof result === 'string' && result in STATUS) throw new Refusal(result);
  return result as T;
}

async function readJson(request: Request, max: number): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? 0) > max) throw new Refusal('too-large');
  const text = await request.text();
  if (text.length > max) throw new Refusal('too-large');
  try {
    return JSON.parse(text);
  } catch {
    throw new Refusal('invalid');
  }
}

/**
 * The test-only sign-in lets the load test and browser tests have accounts
 * without Google. It needs three things at once: the switch set to "on", a
 * request that did not arrive at the real service's address, and an address
 * that is a developer's machine or the test copy. `npm run check:worker`
 * separately refuses a configuration that sets the switch for the real service.
 */
export function testSignInAllowed(env: Env, url: URL): boolean {
  if (env.TEST_SIGN_IN !== 'on') return false;
  if (PRODUCTION_HOSTS.includes(url.hostname)) return false;
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.startsWith('blob-api-test.');
}

/**
 * A stable, opaque reference to an account, given only to that account's own
 * owner. A device uses it to tell which signed-in person a share belongs to,
 * so that a second person using the same browser is never shown the first
 * one's controls. It is a scramble of the account's id, not the id, and is no
 * use for signing in or for finding anyone.
 */
const accountRef = async (id: string) => (await sha256(`blob-account-ref:${id}`)).slice(0, 24);
const mine = async (account: Account) => ({ name: account.name, ref: await accountRef(account.id) });

const isLocal = (url: URL) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

/**
 * How this request's emails are sent: through Resend, with the secret key.
 * The one exception is a developer's own machine, where a stand-in address may
 * be named so the whole journey can be tried without sending real email.
 */
function mailSender(env: Env, url: URL, deps: Deps): MailSender {
  if (deps.sendEmail) return deps.sendEmail;
  const endpoint = env.MAIL_STAND_IN_URL && isLocal(url) ? env.MAIL_STAND_IN_URL : RESEND_ENDPOINT;
  return resendSender(env.RESEND_API_KEY ?? '', endpoint);
}

/** What a signed-in reader is shown. Account ids stay on the server; names and "is this you" are enough. */
function present(share: SharedConversation, me: Account, origin: string) {
  const isOwner = share.ownerId === me.id;
  return {
    share: {
      // The owner's device knows its own share by this id; nobody else needs it.
      ...(isOwner ? { id: share.id } : {}),
      url: `${origin}/t/${share.code}`,
      pageUrl: share.pageUrl,
      pageTitle: share.pageTitle,
      anchor: share.anchor,
      expiresAt: share.expiresAt,
      createdAt: share.createdAt,
      owner: { name: share.ownerName },
      isOwner,
    },
    messages: share.messages.map((message) => ({
      id: message.id,
      body: message.body,
      replyTo: message.replyTo,
      createdAt: message.createdAt,
      // A carried-over reply is shown under the name it came with; it is nobody's "you".
      author: { name: message.authorName, isYou: !message.carried && message.authorId === me.id, isOwner: !message.carried && message.authorId === share.ownerId },
      carried: message.carried,
      canDelete: message.authorId === me.id && message.id !== share.rootId,
    })),
  };
}

/**
 * One of the pictures in the sign-in email (see pictures.ts). Nothing from the
 * request is passed on but the file's name: no query, no headers, no cookie.
 * The database is not touched and nothing is logged, so who fetched a picture,
 * and when, is not recorded.
 */
async function emailPicture(request: Request, files: NonNullable<Env['ASSETS']>, name: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse('method-not-allowed');
  const file = await files.fetch(new Request(`https://assets.invalid/${EMAIL_PICTURE_FOLDER}/${name}`));
  if (file.status !== 200) return refuse('not-found');
  return new Response(request.method === 'HEAD' ? null : file.body, { status: 200, headers: EMAIL_PICTURE_HEADERS });
}

/**
 * The web page for recipients. Every /t/<anything> gets the same bytes: a live
 * link, an ended one and one that never existed cannot be told apart here, and
 * nothing about the conversation is in the page. The database is not touched.
 *
 * Two more addresses are pages: Blob's home page at / and its privacy policy
 * at /privacy. They are plain, public and the same for everyone, and they too
 * touch neither the database nor a cookie.
 */
async function page(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.ASSETS) return refuse('not-found');
  const picture = emailPictureAt(url.pathname);
  if (picture) return emailPicture(request, env.ASSETS, picture);
  const publicPage = PUBLIC_PAGES.get(url.pathname);
  const isPage = /^\/t\/[^/]+$/.test(url.pathname) || url.pathname === '/auth/google';
  if (!isPage && !publicPage && !url.pathname.startsWith('/assets/')) return refuse('not-found');
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse('method-not-allowed');
  // Cloudflare serves /assets/ itself, without running this; this line is for tests and local runs.
  if (!isPage && !publicPage) return env.ASSETS.fetch(new Request(new URL(url.pathname, url.origin)));
  const built = await env.ASSETS.fetch(new Request(new URL(publicPage ?? '/index.html', url.origin)));
  if (!built.ok) return refuse('not-found');
  return new Response(request.method === 'HEAD' ? null : built.body, { status: 200, headers: publicPage ? PUBLIC_PAGE_HEADERS : PAGE_HEADERS });
}

export async function handle(request: Request, env: Env, deps: Deps = { now: Date.now }): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  if (!url.pathname.startsWith(`${BASE}/`)) return page(request, env, url);
  const parts = url.pathname.slice(BASE.length + 1).split('/');
  // /api/v1/web/... is what the recipients' page uses: a cookie instead of a
  // secret the page could read, and only for requests that page made.
  if (parts[0] !== 'web') return route(request, env, deps, url, parts, null);
  if (!fromOwnPage(request, url)) return refuse('forbidden');
  const cookies: string[] = [];
  const answer = await route(request, env, deps, url, parts.slice(1), cookies);
  // No other website may read these answers, so they carry no cross-origin permission.
  const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(answer.body, { status: answer.status, headers });
}

/**
 * `cookies` is null for the extension's requests. For the web page's it is
 * the list of cookies to set with the answer.
 */
async function route(request: Request, env: Env, deps: Deps, url: URL, path: string[], cookies: string[] | null): Promise<Response> {
  const method = request.method;
  const now = deps.now();
  const origin = env.PUBLIC_ORIGIN ?? url.origin;
  const names = cookieNames(url);
  /** The answer to a successful sign-in. The web page is never handed the secret: it goes in a cookie scripts cannot read. */
  const signedIn = async (session: { token: string; account: Account }, more: Record<string, unknown> = {}) => {
    const answer = { ...more, account: await mine(session.account), expiresAt: now + RULES.sessionMs };
    if (!cookies) return ok({ ...more, token: session.token, account: answer.account, expiresAt: answer.expiresAt });
    cookies.push(setCookie(url, names.session, session.token, RULES.sessionMs, true), setCookie(url, names.signedIn, '1', RULES.sessionMs, false));
    return ok(answer);
  };

  try {
    // Answers without touching the database, so "is it up?" costs nothing.
    if (path.length === 1 && path[0] === 'health') return method === 'GET' ? ok() : refuse('method-not-allowed');

    const store = new ApiStore(env.DB);

    if (path.length === 2 && path[0] === 'test' && path[1] === 'sign-in') {
      // Looks like it does not exist unless all three conditions hold.
      if (!testSignInAllowed(env, url)) return refuse('not-found');
      if (method !== 'POST') return refuse('method-not-allowed');
      const body = await readJson(request, MAX_BODY.other);
      const name = cleanName((body as { name?: unknown })?.name);
      const subject = (body as { subject?: unknown })?.subject;
      if (!name || typeof subject !== 'string' || !/^[\w.-]{1,80}$/.test(subject)) return refuse('invalid');
      const identity = { fingerprint: await fingerprint(env.FINGERPRINT_KEY ?? 'test-only-key', 'test', subject), kind: 'test', name };
      return signedIn(unless(await store.signIn(identity, now)));
    }

    // The web page's Google sign-in, first half: where to send the browser.
    // What Google's answer must match is kept in a short-lived cookie.
    if (cookies && path.length === 3 && path[0] === 'sign-in' && path[1] === 'google' && path[2] === 'start') {
      if (!env.GOOGLE_CLIENT_ID) return refuse('not-found');
      if (method !== 'POST') return refuse('method-not-allowed');
      const [nonce, state] = [randomToken(24), randomToken(16)];
      cookies.push(setCookie(url, names.google, `${nonce}.${state}`, GOOGLE_WAIT_MS, true));
      return ok({ url: googleAddress(env.GOOGLE_CLIENT_ID, `${url.origin}/auth/google`, nonce, state) });
    }

    if (path.length === 2 && path[0] === 'sign-in' && path[1] === 'google') {
      if (!env.GOOGLE_CLIENT_ID) return refuse('not-found');
      if (method !== 'POST') return refuse('method-not-allowed');
      // Real identities are only ever scrambled with the real key. Without one,
      // refuse rather than fall back to the stand-in the test sign-in uses.
      if (!env.FINGERPRINT_KEY) {
        console.error('blob api: FINGERPRINT_KEY is not set, so nobody can sign in');
        return refuse('busy');
      }
      const body = await readJson(request, MAX_BODY.other);
      let nonce = (body as { nonce?: unknown })?.nonce;
      if (cookies) {
        // Second half: the page hands over what Google sent back. It must answer
        // the sign-in this browser started, and that can be used once only.
        const [expected, state] = (readCookie(request, names.google) ?? '').split('.');
        cookies.push(clearCookie(url, names.google, true));
        if (!expected || !state || (body as { state?: unknown })?.state !== state) return refuse('unauthorized');
        nonce = expected;
      }
      if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) return refuse('invalid');
      const who = await verifyGoogleToken((body as { idToken?: unknown })?.idToken, { clientId: env.GOOGLE_CLIENT_ID, nonce, now }, deps.googleKeys ?? googleKeys);
      if (!who) return refuse('unauthorized');
      // The name is used the first time only; after that the account keeps its own.
      const identity = { fingerprint: await fingerprint(env.FINGERPRINT_KEY, 'google', who.subject), kind: 'google', name: cleanName(who.name) ?? 'Blob user' };
      return signedIn(unless(await store.signIn(identity, now)));
    }

    if (path.length === 3 && path[0] === 'sign-in' && path[1] === 'email' && (path[2] === 'request' || path[2] === 'verify')) {
      // Without a sending key and a sender, there is no email sign-in at all.
      if (!env.RESEND_API_KEY || !env.OTP_FROM) return refuse('not-found');
      if (method !== 'POST') return refuse('method-not-allowed');
      if (!env.FINGERPRINT_KEY) {
        console.error('blob api: FINGERPRINT_KEY is not set, so nobody can sign in');
        return refuse('busy');
      }
      const key = env.FINGERPRINT_KEY;
      const body = (await readJson(request, MAX_BODY.other)) as Record<string, unknown> | null;

      if (path[2] === 'request') {
        const email = parseEmail(body?.email);
        const previousId = body?.previousId;
        if (!email || (previousId !== undefined && previousId !== null && !isChallengeId(previousId))) return refuse('invalid');
        const id = randomToken(24);
        const code = (deps.makeCode ?? makeCode)();
        const who = await fingerprint(key, 'email', email.key);
        // Where the request came from, scrambled and kept for two hours, only to cap how many codes one place can ask for.
        const place = await fingerprint(key, 'place', request.headers.get('cf-connecting-ip') ?? 'unknown');
        const claimed = unless(
          await store.claimEmailCode({ id, fingerprint: who, codeHash: await fingerprint(key, 'code', `${id}:${code}`), placeKey: `p:${place}:${Math.floor(now / 3_600_000)}`, now }),
        );
        try {
          await mailSender(env, url, deps)({ from: env.OTP_FROM, to: email.address, ...signInEmail(code), idempotencyKey: `blob-code-${id}` });
        } catch (error) {
          // Never say a code was sent when it was not. Whatever code they had before still works.
          await store.discardEmailCode(id, who, now);
          console.error('blob api: sign-in email not sent:', error instanceof Error ? error.message.slice(0, 40) : 'unknown');
          return refuse('mail-failed');
        }
        if (!(await store.activateEmailCode(id, who, typeof previousId === 'string' ? previousId : null))) return refuse('busy');
        return ok({ challenge: { id, maskedEmail: maskEmail(email.address), expiresAt: claimed.expiresAt, resendAt: claimed.resendAt } });
      }

      const { challengeId, code, attemptId } = body ?? {};
      if (!isChallengeId(challengeId) || !isCode(code) || !isId(attemptId)) return refuse('invalid');
      const tried = await store.tryEmailCode({ id: challengeId, attemptId, codeHash: await fingerprint(key, 'code', `${challengeId}:${code}`), run: randomToken(12), now });
      // A code that was never issued looks like one that has run out.
      if (!tried) return ok({ result: 'expired' });
      if (tried.outcome !== 'accepted') return ok({ result: tried.outcome });
      // Accepted earlier, and asked about again: the answer was lost on the way back. Honour it for a short while.
      if (!tried.mine && now >= tried.expiresAt + RULES.emailRetryGraceMs) return ok({ result: 'expired' });
      // The name is a plain one, never made from the address. They choose their own before first sharing or replying.
      const session = unless(await store.signIn({ fingerprint: tried.fingerprint, kind: 'email', name: 'Blob user' }, now));
      await store.recordCodeSession(challengeId, attemptId, await sha256(session.token), tried.sessionHash);
      return signedIn(session, { result: 'accepted' });
    }

    // Everything below needs someone signed in. The extension sends its secret
    // in a header; the web page's is in its cookie. Neither is accepted in the
    // other's place.
    const header = request.headers.get('authorization') ?? '';
    const token = cookies ? (readCookie(request, names.session) ?? '') : header.startsWith('Bearer ') ? header.slice(7) : '';
    const me = isToken(token) ? await store.authenticate(token, now) : null;
    if (!me) {
      // A cookie that no longer signs anyone in is taken away, so the page stops offering it.
      if (cookies) cookies.push(clearCookie(url, names.session, true), clearCookie(url, names.signedIn, false));
      return refuse('unauthorized');
    }

    if (cookies) {
      // The web page reads a conversation and signs out. Nothing else is
      // reachable with a cookie until a later step needs it.
      if (path.length === 1 && path[0] === 'sign-out' && method === 'POST') {
        await store.signOut(token);
        cookies.push(clearCookie(url, names.session, true), clearCookie(url, names.signedIn, false));
        return ok();
      }
      if (path.length === 1 && path[0] === 'me' && method === 'GET') return ok({ account: await mine(me) });
      if (path.length === 2 && path[0] === 'shares' && method === 'GET') {
        // A malformed code is answered like one that has ended, as below.
        if (!isToken(path[1])) return refuse('gone');
        return ok(present(unless(await store.readShare(path[1], now)), me, origin));
      }
      return refuse('not-found');
    }

    if (path.length === 1 && path[0] === 'me') {
      if (method === 'GET') return ok({ account: await mine(me) });
      if (method === 'PATCH') {
        const name = cleanName(((await readJson(request, MAX_BODY.other)) as { name?: unknown })?.name);
        if (!name) return refuse('invalid');
        await store.rename(me.id, name);
        return ok({ account: await mine({ ...me, name }) });
      }
      if (method === 'DELETE') {
        await store.deleteAccount(me.id);
        return ok();
      }
      return refuse('method-not-allowed');
    }

    if (path.length === 1 && path[0] === 'sign-out') {
      if (method !== 'POST') return refuse('method-not-allowed');
      await store.signOut(token);
      return ok();
    }

    if (path[0] === 'shares') {
      if (path.length === 1) {
        if (method === 'GET') {
          const shares = await store.listShares(me.id, now);
          return ok({ shares: shares.map((share) => ({ id: share.id, url: `${origin}/t/${share.code}`, expiresAt: share.expiresAt, createdAt: share.createdAt })) });
        }
        if (method === 'POST') {
          const input = parseNewShare(await readJson(request, MAX_BODY.share), now);
          if (!input) return refuse('invalid');
          const share = unless(await store.createShare(me.id, input, now));
          return ok({ share: { id: share.id, url: `${origin}/t/${share.code}`, expiresAt: share.expiresAt, createdAt: share.createdAt } });
        }
        return refuse('method-not-allowed');
      }

      const code = path[1];
      // A malformed code is answered like one that has ended: nothing to learn from the difference.
      if (!isToken(code)) return refuse('gone');

      if (path.length === 2) {
        if (method === 'GET') return ok(present(unless(await store.readShare(code, now)), me, origin));
        if (method === 'DELETE') {
          unless(await store.stopSharing(code, me.id));
          return ok();
        }
        return refuse('method-not-allowed');
      }

      if (path.length === 3 && path[2] === 'messages') {
        if (method !== 'POST') return refuse('method-not-allowed');
        const reply = parseReply(await readJson(request, MAX_BODY.other));
        if (!reply) return refuse('invalid');
        const saved = unless(await store.addMessage(code, me.id, reply, now));
        return ok({ message: saved });
      }

      if (path.length === 4 && path[2] === 'messages') {
        if (method !== 'DELETE') return refuse('method-not-allowed');
        const messageId = path[3];
        if (!messageId || !/^[A-Za-z0-9_-]{8,64}$/.test(messageId)) return refuse('invalid');
        unless(await store.deleteMessage(code, messageId, me.id, now));
        return ok();
      }
    }

    return refuse('not-found');
  } catch (error) {
    if (error instanceof Refusal) return refuse(error.code);
    // The database refused or is overloaded, or something unforeseen. Say "busy"
    // and nothing else: details stay in the log, and never include what anyone wrote.
    console.error('blob api failed:', error instanceof Error ? error.name : 'unknown');
    return refuse('busy');
  }
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
  /** On a timer: delete conversations past their deadline, ended sessions and old counters. */
  scheduled: async (_event: unknown, env: Env) => {
    await new ApiStore(env.DB).sweep(Date.now());
  },
};
