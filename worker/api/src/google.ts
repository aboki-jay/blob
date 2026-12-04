/**
 * Checks a "Sign in with Google" note.
 *
 * When someone signs in, Google hands their browser a short signed note (an
 * "ID token") saying which Google account they are and what name they go by.
 * The browser passes it here. Before believing it, this file checks that:
 *
 *   - Google really signed it (against Google's published public keys);
 *   - it was made for Blob, not for some other app (the client id);
 *   - it has not expired;
 *   - it answers the sign-in this browser just started (the nonce).
 *
 * Nothing here can read anything in the person's Google account. Blob asks
 * Google for no such permission, and the note carries none.
 */

/** One of Google's public keys, as Google publishes them. */
export interface GoogleKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
}

/** Fetches Google's current public keys, and how long they may be remembered. */
export type KeyFetcher = () => Promise<{ keys: GoogleKey[]; maxAgeMs: number }>;

const CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
/** Allowance for the clocks of Google and Cloudflare not agreeing exactly. */
const SKEW_MS = 60_000;
/** A real note is about 1,200 characters. Anything much larger is not one. */
const TOKEN_MAX = 4096;

export const fetchGoogleKeys: KeyFetcher = async () => {
  const response = await fetch(CERTS);
  if (!response.ok) throw new Error('google keys unavailable');
  const body = (await response.json()) as { keys?: GoogleKey[] };
  const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  return { keys: body.keys ?? [], maxAgeMs: Math.min(Math.max(maxAge, 60), 86_400) * 1000 };
};

/**
 * Google's keys, remembered between requests so that signing in does not
 * usually need a trip to Google. Google replaces its keys every few days; a
 * note signed with a key not seen before causes one fresh fetch.
 */
export class GoogleKeys {
  private keys: GoogleKey[] = [];
  private until = 0;
  private refreshedAt = 0;

  constructor(private readonly fetchKeys: KeyFetcher = fetchGoogleKeys) {}

  async find(kid: string, now: number): Promise<GoogleKey | null> {
    if (now >= this.until) await this.refresh(now);
    const known = this.keys.find((key) => key.kid === kid);
    if (known) return known;
    // Unknown key: perhaps Google has just changed them. Look again, but not
    // more than once a minute, so made-up notes cannot make Blob pester Google.
    if (now - this.refreshedAt < 60_000) return null;
    await this.refresh(now);
    return this.keys.find((key) => key.kid === kid) ?? null;
  }

  private async refresh(now: number): Promise<void> {
    const { keys, maxAgeMs } = await this.fetchKeys();
    this.keys = keys.filter((key) => key.kty === 'RSA' && typeof key.kid === 'string');
    this.until = now + maxAgeMs;
    this.refreshedAt = now;
  }
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function readPart(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(fromBase64Url(part)));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export interface GoogleIdentity {
  /** Google's number for the account. Scrambled before it is stored; never kept as it is. */
  subject: string;
  /** The name Google has for the person, if the note carries one. */
  name: string | null;
}

/**
 * Returns who the note is about, or null if it should not be believed.
 * Throws only if Google's keys could not be fetched.
 */
export async function verifyGoogleToken(
  idToken: unknown,
  expected: { clientId: string; nonce: string; now: number },
  keys: GoogleKeys,
): Promise<GoogleIdentity | null> {
  if (typeof idToken !== 'string' || idToken.length > TOKEN_MAX) return null;
  const parts = idToken.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = readPart(headerPart);
  const claims = readPart(payloadPart);
  if (!header || !claims) return null;
  // Only the one kind of signature Google uses. In particular never "none".
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

  // The cheap checks first, so a note that is plainly wrong costs nothing more.
  if (typeof claims.iss !== 'string' || !ISSUERS.includes(claims.iss)) return null;
  if (claims.aud !== expected.clientId) return null;
  if (typeof claims.exp !== 'number' || claims.exp * 1000 + SKEW_MS <= expected.now) return null;
  if (typeof claims.iat === 'number' && claims.iat * 1000 - SKEW_MS > expected.now) return null;
  if (typeof claims.nonce !== 'string' || claims.nonce !== expected.nonce) return null;
  if (typeof claims.sub !== 'string' || !/^[\w.-]{1,255}$/.test(claims.sub)) return null;

  const key = await keys.find(header.kid, expected.now);
  if (!key) return null;
  let genuine = false;
  try {
    const publicKey = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: key.n, e: key.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    genuine = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, fromBase64Url(signaturePart), new TextEncoder().encode(`${headerPart}.${payloadPart}`));
  } catch {
    genuine = false;
  }
  if (!genuine) return null;

  return { subject: claims.sub, name: typeof claims.name === 'string' ? claims.name : null };
}
