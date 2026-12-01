/**
 * Signing in and out.
 *
 * Signing in is optional. A guest's comments stay on the device exactly as
 * before, and signing in uploads none of them: it only tells Blob's sharing
 * server who this is, so that later they can share a comment if they choose.
 *
 * How it goes: Blob opens Google's own sign-in window. Google hands back a
 * short signed note saying who signed in. Blob passes that note to its server,
 * which checks it and answers with a session. Blob never sees a password and
 * never gets permission to read anything in the Google account.
 *
 * This file has no browser APIs of its own, so it can be tested directly;
 * `entrypoints/background.ts` supplies the real ones.
 */

import { BlobError, type BlobStore } from './storage/store';

/** Blob's "Sign in with Google" client. Public by design; there is no client secret. */
export const GOOGLE_CLIENT_ID = '89981324590-rij6cnetp3e76gg8lt4ggft2345mjkhv.apps.googleusercontent.com';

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
}

export interface AccountService {
  /** `consumeFailure`: the caller will tell the person about a failed sign-in, so it need not be reported again. */
  status(consumeFailure?: boolean): Promise<AccountStatus>;
  signIn(): Promise<{ name: string }>;
  signOut(): Promise<void>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Chrome reports a closed sign-in window as an error with wording like this. */
const looksCancelled = (error: unknown) => /did not approve|cancel|closed|denied/i.test(String(error instanceof Error ? error.message : error));

export function createAccountService(deps: AccountDeps): AccountService {
  const available = Boolean(deps.apiUrl && deps.clientId);
  let failed = false;
  let inFlight: Promise<{ name: string }> | null = null;

  const timeout = (ms: number) => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined);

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

    let body: unknown;
    try {
      const response = await deps.fetch(`${deps.apiUrl}/api/v1/sign-in/google`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken, nonce }),
        signal: timeout(15_000),
      });
      body = response.status === 200 ? await response.json() : null;
    } catch {
      body = null;
    }
    const account = isRecord(body) && isRecord(body.account) ? body.account : null;
    if (!isRecord(body) || body.ok !== true || typeof body.token !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(body.token)) throw new BlobError('sign-in-failed');
    if (!account || typeof account.name !== 'string' || !account.name || typeof body.expiresAt !== 'number') throw new BlobError('sign-in-failed');

    const name = account.name.slice(0, 60);
    await deps.store.setSession({ token: body.token, name, expiresAt: body.expiresAt });
    return { name };
  }

  return {
    async status(consumeFailure = false) {
      let session = await deps.store.readSession();
      if (session && session.expiresAt <= deps.now()) {
        // The sign-in has run its course. Forget it quietly; comments stay.
        await deps.store.setSession(null).catch(() => undefined);
        session = null;
      }
      const result: AccountStatus = { available, account: session ? { name: session.name } : null, failed };
      if (consumeFailure) failed = false;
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

    async signOut() {
      const session = await deps.store.readSession();
      // Forget the sign-in on this device first: that part must not depend on the network.
      await deps.store.setSession(null);
      if (!session || !available) return;
      // Then tell the server to end the session. If it cannot be reached, the
      // session simply runs out by itself; this device no longer holds its secret.
      await deps
        .fetch(`${deps.apiUrl}/api/v1/sign-out`, { method: 'POST', headers: { authorization: `Bearer ${session.token}` }, signal: timeout(8_000) })
        .catch(() => undefined);
    },
  };
}
