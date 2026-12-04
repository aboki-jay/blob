/**
 * Signing in and out.
 *
 * Signing in is optional. A guest's comments stay on the device exactly as
 * before, and signing in uploads none of them: it only tells Blob's sharing
 * server who this is, so that later they can share a comment if they choose.
 *
 * There are two ways in. With Google (below). Or with a six-digit code that
 * Blob's server emails to an address: the popup asks for a code, the person
 * types it, and the server answers with a session. The digits pass through
 * here on their way to the server and are never stored or logged. The address
 * and the pending request are kept only in the browser's memory (see
 * `pending`), so that closing the popup to look at the email loses nothing.
 *
 * How Google goes: Blob opens Google's own sign-in window. Google hands back a
 * short signed note saying who signed in. Blob passes that note to its server,
 * which checks it and answers with a session. Blob never sees a password and
 * never gets permission to read anything in the Google account.
 *
 * This file has no browser APIs of its own, so it can be tested directly;
 * `entrypoints/background.ts` supplies the real ones.
 */

import { BlobError, parsePendingEmail, type BlobStore, type Session } from './storage/store';
import type { EmailChallenge, PendingEmail } from './types';

export type { EmailChallenge, PendingEmail };

/** What the server said about one try at a code. */
export type CodeResult = 'accepted' | 'incorrect' | 'expired' | 'locked';
const CODE_RESULTS: readonly CodeResult[] = ['accepted', 'incorrect', 'expired', 'locked'];

/** A finished or abandoned code request is forgotten this long after its deadline. Until then the popup can say it has expired. */
const PENDING_KEPT_MS = 60 * 60 * 1000;

/**
 * Blob's "Sign in with Google" client for this copy of Blob, or '' for none.
 * Public by design; there is no client secret.
 *
 * It comes from `WXT_GOOGLE_CLIENT_ID` at build time (see `.env.example`). The
 * test copy and the real service each have their own client, in separate Google
 * projects, and each sharing server believes only the notes Google made for its
 * own. So a copy of Blob must be built with the client of the server it uses;
 * with none, signing in is shown switched off.
 */
export function googleClientIdFrom(value: unknown): string {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[0-9]{6,}-[a-z0-9]{10,}\.apps\.googleusercontent\.com$/.test(id) ? id : '';
}

export const GOOGLE_CLIENT_ID = googleClientIdFrom((import.meta.env as Record<string, unknown>).WXT_GOOGLE_CLIENT_ID);

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';

/**
 * The sharing server this copy of Blob was built to use, or '' for none.
 * It comes from `WXT_API_URL` at build time (see `.env.example`). With none,
 * signing in is shown switched off and Blob makes no sign-in request at all.
 */
export function apiUrlFrom(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value.trim());
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    // Sessions travel to this address, so it must be encrypted unless it is this very machine.
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return '';
    return url.origin;
  } catch {
    return '';
  }
}

/**
 * The address for one build. The build made for automated browser tests
 * (`--mode e2e`) never gets one, whatever `.env.local` says: tests must not
 * reach a real server, and they expect signing in to be switched off.
 */
export function apiUrlForBuild(value: unknown, testBuild: boolean): string {
  return testBuild ? '' : apiUrlFrom(value);
}

/** Set to true by wxt.config.ts for the `--mode e2e` build only. Absent everywhere else. */
declare const __BLOB_TEST_BUILD__: boolean | undefined;

export const API_URL = apiUrlForBuild(
  (import.meta.env as Record<string, unknown>).WXT_API_URL,
  typeof __BLOB_TEST_BUILD__ !== 'undefined' && __BLOB_TEST_BUILD__ === true,
);

export interface AccountStatus {
  /** False where this copy of Blob has no sharing server to sign in to. */
  available: boolean;
  account: { name: string } | null;
  /**
   * True once, straight after a sign-in that did not work. The toolbar popup
   * closes while Google's window is open, so this is how it learns the outcome
   * when it is opened again.
   */
  failed: boolean;
  /**
   * For the popup only: a code that has been emailed and not yet entered, with
   * the address it went to, so that reopening the popup carries on where it
   * left off. Never given to the copy of Blob that runs inside web pages.
   */
  pendingEmail?: PendingEmail | null;
}

export interface AccountDeps {
  store: BlobStore;
  apiUrl: string;
  clientId: string;
  /** The address Google sends the person back to: https://<extension id>.chromiumapp.org/ */
  redirectUrl(): string;
  /** Opens Google's sign-in window and resolves with the address it finished on. */
  launch(url: string): Promise<string | undefined>;
  fetch(url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<{ status: number; json(): Promise<unknown> }>;
  now(): number;
  /** A fresh random value for each sign-in. */
  nonce(): string;
  /**
   * Where the pending email-code request is kept: the browser's memory
   * (chrome.storage.session), which is never written to disk and is emptied
   * when the browser closes. Without one, it lives in this service's own memory.
   */
  pending?: { read(): Promise<unknown>; write(value: PendingEmail | null): Promise<void> };
}

export interface AccountService {
  /**
   * `forPopup`: the caller is the toolbar popup. It will tell the person about a
   * failed sign-in, so that need not be reported again, and it is given any
   * pending email-code request.
   */
  status(forPopup?: boolean): Promise<AccountStatus>;
  /** Emails a code to `email`. `previousId` is the request this one replaces, when the address was corrected or the code resent. */
  requestEmailCode(email: string, previousId?: string): Promise<EmailChallenge>;
  /** Emails a fresh code to the address the pending request went to. */
  resendEmailCode(id: string): Promise<EmailChallenge>;
  /** Checks a code. `attemptId` names this try; send the same one again after a lost connection. */
  verifyEmailCode(id: string, code: string, attemptId: string): Promise<CodeResult>;
  signIn(): Promise<{ name: string }>;
  signOut(): Promise<void>;
  /**
   * Changes the account's display name, everywhere: on this device and beside
   * everything this person has shared. Throws if it could not be saved.
   */
  rename(name: string): Promise<{ name: string }>;
  /**
   * Asks the server who this is and saves the answer: the name (it may have
   * been changed on another device) and the account's reference. If the
   * server no longer knows the session, the person is signed out here.
   */
  refresh(): Promise<void>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Chrome reports a closed sign-in window as an error with wording like this. */
const looksCancelled = (error: unknown) => /did not approve|cancel|closed|denied/i.test(String(error instanceof Error ? error.message : error));

export function createAccountService(deps: AccountDeps): AccountService {
  const available = Boolean(deps.apiUrl && deps.clientId);
  let failed = false;
  let inFlight: Promise<{ name: string }> | null = null;

  const timeout = (ms: number) => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined);

  let remembered: PendingEmail | null = null;
  const pending = deps.pending ?? { read: async () => remembered, write: async (value: PendingEmail | null) => void (remembered = value) };
  const readPending = async () => parsePendingEmail(await pending.read().catch(() => null));

  /** Posts JSON to the sharing server. Null if it could not be reached or did not answer with JSON. */
  async function post(path: string, body: unknown, ms: number): Promise<{ status: number; body: unknown } | null> {
    try {
      const response = await deps.fetch(`${deps.apiUrl}/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: timeout(ms) });
      return { status: response.status, body: await response.json().catch(() => null) };
    } catch {
      return null;
    }
  }

  /** Saves the session a successful sign-in was given. Throws if the answer is not what a sign-in looks like. */
  async function startSession(body: unknown): Promise<{ name: string }> {
    const account = isRecord(body) && isRecord(body.account) ? body.account : null;
    if (!isRecord(body) || body.ok !== true || typeof body.token !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(body.token)) throw new BlobError('sign-in-failed');
    if (!account || typeof account.name !== 'string' || !account.name || typeof body.expiresAt !== 'number') throw new BlobError('sign-in-failed');
    const name = account.name.slice(0, 60);
    const ref = typeof account.ref === 'string' ? account.ref : undefined;
    await deps.store.setSession({ token: body.token, name, expiresAt: body.expiresAt, ...(ref ? { ref } : {}) });
    return { name };
  }

  /** A request made as the signed-in person. Null if there is nobody, or the server could not be reached. */
  async function asMe(method: string, body?: unknown): Promise<{ session: Session; status: number; body: unknown } | null> {
    const session = await deps.store.readSession();
    if (!available || !session || session.expiresAt <= deps.now()) return null;
    try {
      const headers: Record<string, string> = { authorization: `Bearer ${session.token}` };
      if (body !== undefined) headers['content-type'] = 'application/json';
      const response = await deps.fetch(`${deps.apiUrl}/api/v1/me`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: timeout(15_000) });
      return { session, status: response.status, body: await response.json().catch(() => null) };
    } catch {
      return null;
    }
  }

  /** Saves what the server says about the account: its name and its reference. */
  async function remember(session: Session, body: unknown): Promise<string | null> {
    const account = isRecord(body) && body.ok === true && isRecord(body.account) ? body.account : null;
    if (!account || typeof account.name !== 'string' || !account.name) return null;
    const name = account.name.slice(0, 60);
    const ref = typeof account.ref === 'string' ? account.ref : session.ref;
    if (name !== session.name || ref !== session.ref) await deps.store.setSession({ ...session, name, ...(ref ? { ref } : {}) });
    return name;
  }

  async function requestEmailCode(email: string, previousId?: string): Promise<EmailChallenge> {
    if (!available) throw new BlobError('unavailable');
    const address = email.trim();
    // Half a minute: the server has to hand the email to the email service before it answers.
    const reply = await post('/sign-in/email/request', previousId ? { email: address, previousId } : { email: address }, 30_000);
    const challenge = reply?.status === 200 && isRecord(reply.body) && reply.body.ok === true ? parsePendingEmail({ challenge: reply.body.challenge, email: address })?.challenge : undefined;
    // Not sent: whatever request was pending before is left exactly as it was.
    if (!challenge) throw new BlobError('send-failed');
    await pending.write({ challenge, email: address });
    return challenge;
  }

  async function signIn(): Promise<{ name: string }> {
    if (!available) throw new BlobError('unavailable');
    const nonce = deps.nonce();
    const redirect = deps.redirectUrl();
    const query = new URLSearchParams({
      client_id: deps.clientId,
      // Only "who is this": an account number and a display name. No email, no access to anything.
      response_type: 'id_token',
      scope: 'openid profile',
      redirect_uri: redirect,
      nonce,
      // Always let the person choose which Google account, even if only one is signed in.
      prompt: 'select_account',
    });

    let finishedAt: string | undefined;
    try {
      finishedAt = await deps.launch(`${GOOGLE_AUTH}?${query.toString()}`);
    } catch (error) {
      throw new BlobError(looksCancelled(error) ? 'cancelled' : 'sign-in-failed');
    }
    if (!finishedAt || !finishedAt.startsWith(redirect)) throw new BlobError('sign-in-failed');
    const returned = new URLSearchParams(new URL(finishedAt).hash.slice(1));
    if (returned.get('error')) throw new BlobError(returned.get('error') === 'access_denied' ? 'cancelled' : 'sign-in-failed');
    const idToken = returned.get('id_token');
    if (!idToken) throw new BlobError('sign-in-failed');

    const reply = await post('/sign-in/google', { idToken, nonce }, 15_000);
    const signedIn = await startSession(reply?.status === 200 ? reply.body : null);
    // Signed in another way: an emailed code that was waiting is no longer needed.
    await pending.write(null).catch(() => undefined);
    return signedIn;
  }

  return {
    async status(forPopup = false) {
      let session = await deps.store.readSession();
      if (session && session.expiresAt <= deps.now()) {
        // The sign-in has run its course. Forget it quietly; comments stay.
        await deps.store.setSession(null).catch(() => undefined);
        session = null;
      }
      const result: AccountStatus = { available, account: session ? { name: session.name } : null, failed };
      if (forPopup) {
        failed = false;
        let waiting = session ? null : await readPending();
        // Long past its deadline: nothing to carry on with.
        if (waiting && waiting.challenge.expiresAt + PENDING_KEPT_MS <= deps.now()) waiting = null;
        if (!waiting) await pending.write(null).catch(() => undefined);
        result.pendingEmail = waiting;
      }
      return result;
    },

    requestEmailCode,

    async resendEmailCode(id) {
      const waiting = await readPending();
      // The address is only known here. If the browser was closed in between, they start again.
      if (!waiting || waiting.challenge.id !== id) throw new BlobError('send-failed');
      return requestEmailCode(waiting.email, id);
    },

    async verifyEmailCode(id, code, attemptId) {
      if (!available) throw new BlobError('unavailable');
      const reply = await post('/sign-in/email/verify', { challengeId: id, code, attemptId }, 20_000);
      const result = reply?.status === 200 && isRecord(reply.body) && reply.body.ok === true ? CODE_RESULTS.find((known) => known === (reply.body as Record<string, unknown>).result) : undefined;
      // No answer, or not one that makes sense: the popup offers Retry, with the same try.
      if (!result) throw new BlobError('sign-in-failed');
      if (result === 'accepted') {
        await startSession(reply!.body);
        await pending.write(null).catch(() => undefined);
        failed = false;
        return result;
      }
      // Remember how it stands, so that reopening the popup shows the same thing.
      const waiting = await readPending();
      if (waiting && waiting.challenge.id === id && result !== 'incorrect') {
        const challenge = result === 'locked' ? { ...waiting.challenge, locked: true } : { ...waiting.challenge, expiresAt: Math.min(waiting.challenge.expiresAt, deps.now()) };
        await pending.write({ ...waiting, challenge }).catch(() => undefined);
      }
      return result;
    },

    signIn() {
      // A second press while Google's window is open joins the first attempt.
      inFlight ??= signIn()
        .then(
          (account) => {
            failed = false;
            return account;
          },
          (error: unknown) => {
            // Closing the window is a choice, not a failure worth reporting later.
            failed = !(error instanceof BlobError && error.code === 'cancelled');
            throw error;
          },
        )
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },

    async rename(name) {
      if (!available) throw new BlobError('unavailable');
      const wanted = name.replace(/\s+/g, ' ').trim();
      if (!wanted || wanted.length > 60) throw new BlobError('invalid');
      const reply = await asMe('PATCH', { name: wanted });
      if (!reply) throw new BlobError('uncertain');
      if (reply.status === 401) await deps.store.setSession(null).catch(() => undefined);
      const saved = reply.status === 200 ? await remember(reply.session, reply.body) : null;
      // Not saved, or not known to be: the name here stays as it was.
      if (!saved) throw new BlobError(reply.status >= 400 && reply.status < 500 ? 'rejected' : 'uncertain');
      return { name: saved };
    },

    async refresh() {
      const reply = await asMe('GET');
      if (!reply) return;
      if (reply.status === 401) return void (await deps.store.setSession(null).catch(() => undefined));
      if (reply.status === 200) await remember(reply.session, reply.body);
    },

    async signOut() {
      const session = await deps.store.readSession();
      // Forget the sign-in on this device first: that part must not depend on the network.
      await deps.store.setSession(null);
      await pending.write(null).catch(() => undefined);
      if (!session || !available) return;
      // Then tell the server to end the session. If it cannot be reached, the
      // session simply runs out by itself; this device no longer holds its secret.
      await deps
        .fetch(`${deps.apiUrl}/api/v1/sign-out`, { method: 'POST', headers: { authorization: `Bearer ${session.token}` }, signal: timeout(8_000) })
        .catch(() => undefined);
    },
  };
}
