import { beforeAll, describe, expect, it } from 'vitest';
import { GOOGLE_CLIENT_ID_SHAPE, productionSettings } from '../../scripts/production-settings.mjs';
import { GoogleKeys, type GoogleKey } from '../../worker/api/src/google';
import { START, createServer, share, type Server } from './api-helpers';

/**
 * Google sign-in on the sharing server, without Google.
 *
 * The tests make their own signing keys and play Google's part: they sign
 * notes exactly as Google does, and hand the server the matching public keys.
 * The server's own checking code is the real one.
 */

const CLIENT_ID = 'blob-test-client.apps.googleusercontent.com';
const NONCE = 'nonce-for-this-sign-in-0001';

interface Signer {
  kid: string;
  publicKey: GoogleKey;
  sign(claims: Record<string, unknown>, header?: Record<string, unknown>): Promise<string>;
}

const b64url = (data: string | ArrayBuffer) => Buffer.from(typeof data === 'string' ? data : new Uint8Array(data)).toString('base64url');

async function makeSigner(kid: string): Promise<Signer> {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    kid,
    publicKey: { kid, kty: 'RSA', n: jwk.n!, e: jwk.e! },
    async sign(claims, header = {}) {
      const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT', ...header }))}.${b64url(JSON.stringify(claims))}`;
      return `${unsigned}.${b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(unsigned)))}`;
    },
  };
}

let google: Signer;
let stranger: Signer;
beforeAll(async () => {
  [google, stranger] = await Promise.all([makeSigner('google-key-1'), makeSigner('google-key-1')]);
});

/** What Google would put in a note for Ada, signing in to Blob right now. */
const claims = (over: Record<string, unknown> = {}) => ({
  iss: 'https://accounts.google.com',
  aud: CLIENT_ID,
  sub: '112233445566778899000',
  name: 'Ada Lovelace',
  nonce: NONCE,
  iat: Math.floor(START / 1000) - 5,
  exp: Math.floor(START / 1000) + 3600,
  ...over,
});

function setup(published: GoogleKey[] = [google.publicKey]) {
  const server = createServer({ GOOGLE_CLIENT_ID: CLIENT_ID });
  const fetches = { count: 0, fail: false, keys: published };
  server.googleKeys = new GoogleKeys(async () => {
    fetches.count++;
    if (fetches.fail) throw new Error('google is unreachable');
    return { keys: fetches.keys, maxAgeMs: 3_600_000 };
  });
  return { server, fetches };
}

const signIn = (server: Server, idToken: unknown, nonce: unknown = NONCE) => server.call('POST', '/sign-in/google', { body: { idToken, nonce } });

describe('signing in with Google', () => {
  it('starts a session for a note Google signed for Blob', async () => {
    const { server } = setup();
    const reply = await signIn(server, await google.sign(claims()));
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ ok: true, account: { name: 'Ada Lovelace' }, expiresAt: START + 30 * 24 * 60 * 60 * 1000 });
    expect(reply.body.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    // The session works.
    expect((await server.call('GET', '/me', { token: reply.body.token })).body).toMatchObject({ ok: true, account: { name: 'Ada Lovelace' } });
  });

  it('recognises the same person next time, and keeps the name they chose', async () => {
    const { server } = setup();
    const first = (await signIn(server, await google.sign(claims()))).body.token as string;
    const { code } = await share(server, first);
    await server.call('PATCH', '/me', { token: first, body: { name: 'Ada L.' } });

    // Later, on another device. Google now has a different name for her.
    const again = await signIn(server, await google.sign(claims({ name: 'Augusta Ada King' })));
    expect(again.body.account).toEqual({ name: 'Ada L.', ref: expect.stringMatching(/^[0-9a-f]{24}$/) });
    const seen = await server.call('GET', `/shares/${code}`, { token: again.body.token });
    expect(seen.body.share).toMatchObject({ isOwner: true });
    expect(server.db.raw.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 1 });
  });

  it('gives a different Google account a different Blob account', async () => {
    const { server } = setup();
    const ada = (await signIn(server, await google.sign(claims()))).body.token as string;
    const { code } = await share(server, ada);
    const grace = await signIn(server, await google.sign(claims({ sub: '999', name: 'Grace Hopper' })));
    expect((await server.call('GET', `/shares/${code}`, { token: grace.body.token })).body.share).toMatchObject({ isOwner: false, owner: { name: 'Ada Lovelace' } });
  });

  it('stores a scramble of the Google account number, never the number, and no token', async () => {
    const { server } = setup();
    const idToken = await google.sign(claims());
    const reply = await signIn(server, idToken);
    const everything = JSON.stringify(
      ['accounts', 'identities', 'sessions', 'counters'].map((table) => server.db.raw.prepare(`SELECT * FROM ${table}`).all()),
    );
    expect(everything).not.toContain('112233445566778899000');
    expect(everything).not.toContain(idToken.split('.')[2]);
    expect(everything).not.toContain(reply.body.token);
    expect(server.db.raw.prepare('SELECT kind FROM identities').all()).toEqual([{ kind: 'google' }]);
  });

  it('uses a plain name when Google sends none or an unusable one', async () => {
    const { server } = setup();
    const none = await signIn(server, await google.sign(claims({ name: undefined })));
    expect(none.body.account).toEqual({ name: 'Blob user', ref: expect.stringMatching(/^[0-9a-f]{24}$/) });
    const long = await signIn(server, await google.sign(claims({ sub: '777', name: 'x'.repeat(200) })));
    expect(long.body.account).toEqual({ name: 'Blob user', ref: expect.stringMatching(/^[0-9a-f]{24}$/) });
  });
});

describe('notes that must not be believed', () => {
  const refused = async (idToken: unknown, nonce: unknown = NONCE) => {
    const { server } = setup();
    const reply = await signIn(server, idToken, nonce);
    expect(server.db.raw.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 0 });
    return reply.status;
  };

  it('refuses a note made for another app', async () => {
    expect(await refused(await google.sign(claims({ aud: 'someone-else.apps.googleusercontent.com' })))).toBe(401);
    expect(await refused(await google.sign(claims({ aud: [CLIENT_ID, 'someone-else'] })))).toBe(401);
  });

  it('refuses a note that was not signed by Google, even with the right key name', async () => {
    expect(await refused(await stranger.sign(claims()))).toBe(401);
  });

  it('refuses a note whose contents were changed after signing', async () => {
    const [header, , signature] = (await google.sign(claims())).split('.');
    const forged = `${header}.${b64url(JSON.stringify(claims({ sub: '1', name: 'Mallory' })))}.${signature}`;
    expect(await refused(forged)).toBe(401);
  });

  it('refuses an unsigned note, and other kinds of signature', async () => {
    const unsigned = `${b64url(JSON.stringify({ alg: 'none', kid: 'google-key-1' }))}.${b64url(JSON.stringify(claims()))}.`;
    expect(await refused(unsigned)).toBe(401);
    expect(await refused(await google.sign(claims(), { alg: 'HS256' }))).toBe(401);
  });

  it('refuses an expired note, and one dated in the future', async () => {
    expect(await refused(await google.sign(claims({ exp: Math.floor(START / 1000) - 120 })))).toBe(401);
    expect(await refused(await google.sign(claims({ iat: Math.floor(START / 1000) + 600 })))).toBe(401);
  });

  it('refuses a note from anyone but Google', async () => {
    expect(await refused(await google.sign(claims({ iss: 'https://accounts.example.com' })))).toBe(401);
  });

  it('refuses a note that answers a different sign-in', async () => {
    expect(await refused(await google.sign(claims({ nonce: 'nonce-from-another-sign-in' })))).toBe(401);
    expect(await refused(await google.sign(claims({ nonce: undefined })))).toBe(401);
    expect(await refused(await google.sign(claims()), 'short')).toBe(400);
  });

  it('refuses things that are not notes at all', async () => {
    expect(await refused('not.a.note')).toBe(401);
    expect(await refused('x'.repeat(5000))).toBe(401);
    expect(await refused(undefined)).toBe(401);
    expect(await refused({ nested: true })).toBe(401);
  });
});

describe('the test copy and the real service, each with its own Google client', () => {
  // The two clients as they are configured: the test copy's is the staging
  // project's, and the real service's is whatever worker/api/wrangler.jsonc
  // holds (a made-up one here, should that ever be emptied).
  const settings = productionSettings();
  const STAGING = settings.testGoogleClientId;
  const REAL = settings.googleClientId || '123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com';

  function serverFor(clientId: string) {
    const server = createServer({ GOOGLE_CLIENT_ID: clientId });
    server.googleKeys = new GoogleKeys(async () => ({ keys: [google.publicKey], maxAgeMs: 3_600_000 }));
    return server;
  }
  const accounts = (server: Server) => server.db.raw.prepare('SELECT COUNT(*) AS n FROM accounts').get();

  it('are configured with two different clients', () => {
    expect(STAGING).toMatch(GOOGLE_CLIENT_ID_SHAPE);
    expect(REAL).toMatch(GOOGLE_CLIENT_ID_SHAPE);
    expect(REAL).not.toBe(STAGING);
  });

  it('the real service refuses a genuine Google sign-in made for the test copy', async () => {
    const real = serverFor(REAL);
    // Signed by Google, in date, answering this very sign-in: everything is right except who it was made for.
    const reply = await signIn(real, await google.sign(claims({ aud: STAGING })));
    expect(reply.status).toBe(401);
    expect(reply.body).toEqual({ ok: false, error: 'unauthorized' });
    expect(accounts(real)).toEqual({ n: 0 });
    // The same person, signing in through the real service's own client, gets in.
    expect((await signIn(real, await google.sign(claims({ aud: REAL })))).status).toBe(200);
  });

  it('the test copy refuses a sign-in made for the real service', async () => {
    const staging = serverFor(STAGING);
    expect((await signIn(staging, await google.sign(claims({ aud: REAL })))).status).toBe(401);
    expect(accounts(staging)).toEqual({ n: 0 });
    expect((await signIn(staging, await google.sign(claims({ aud: STAGING })))).status).toBe(200);
  });

  it('a note made for both at once is refused by both', async () => {
    const both = await google.sign(claims({ aud: [REAL, STAGING] }));
    expect((await signIn(serverFor(REAL), both)).status).toBe(401);
    expect((await signIn(serverFor(STAGING), both)).status).toBe(401);
  });
});

describe('when something around Google sign-in is missing or failing', () => {
  it('does not exist where no client id is set', async () => {
    const server = createServer();
    expect((await signIn(server, await google.sign(claims()))).status).toBe(404);
  });

  it('does not exist where the client id is empty, as the real service’s is until its own is made', async () => {
    const server = createServer({ GOOGLE_CLIENT_ID: '' });
    // Not even a note with no audience, or an empty one, is looked at.
    for (const aud of [CLIENT_ID, '', undefined]) expect((await signIn(server, await google.sign(claims({ aud })))).status).toBe(404);
    expect(server.db.raw.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 0 });
  });

  it('refuses everyone if the scrambling key is missing, rather than use a stand-in', async () => {
    const { server } = setup();
    delete server.env.FINGERPRINT_KEY;
    expect((await signIn(server, await google.sign(claims()))).status).toBe(503);
    expect(server.db.raw.prepare('SELECT COUNT(*) AS n FROM identities').get()).toEqual({ n: 0 });
  });

  it('says "busy" when Google’s keys cannot be fetched, and recovers', async () => {
    const { server, fetches } = setup();
    fetches.fail = true;
    expect((await signIn(server, await google.sign(claims()))).body).toEqual({ ok: false, error: 'busy' });
    fetches.fail = false;
    expect((await signIn(server, await google.sign(claims()))).status).toBe(200);
  });

  it('fetches Google’s keys once, not on every sign-in', async () => {
    const { server, fetches } = setup();
    for (const sub of ['1', '2', '3']) expect((await signIn(server, await google.sign(claims({ sub })))).status).toBe(200);
    expect(fetches.count).toBe(1);
  });

  it('looks again when Google has changed its keys, but not for every made-up note', async () => {
    const { server, fetches } = setup();
    expect((await signIn(server, await google.sign(claims()))).status).toBe(200);

    // Made-up notes naming an unknown key: at most one extra fetch a minute.
    server.clock.now += 2 * 60_000;
    const unknown = await (await makeSigner('never-published')).sign(claims({ exp: Math.floor(server.clock.now / 1000) + 600 }));
    for (let attempt = 0; attempt < 5; attempt++) expect((await signIn(server, unknown)).status).toBe(401);
    expect(fetches.count).toBe(2);

    // Google really does publish a new key.
    const next = await makeSigner('google-key-2');
    fetches.keys = [google.publicKey, next.publicKey];
    server.clock.now += 2 * 60_000;
    const fresh = await next.sign(claims({ sub: '42', iat: Math.floor(server.clock.now / 1000), exp: Math.floor(server.clock.now / 1000) + 600 }));
    expect((await signIn(server, fresh)).status).toBe(200);
    expect(fetches.count).toBe(3);
  });

  it('limits how often one identity can sign in', async () => {
    const { server } = setup();
    const idToken = await google.sign(claims());
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 22; attempt++) statuses.push((await signIn(server, idToken)).status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(20);
    expect(statuses.slice(20)).toEqual([429, 429]);
  });

  it('only accepts POST', async () => {
    const { server } = setup();
    expect((await server.call('GET', '/sign-in/google')).status).toBe(405);
  });
});
