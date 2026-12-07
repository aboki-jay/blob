import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIGN_IN_HTML } from '../../worker/api/src/email-template';
import { handle, type Env } from '../../worker/api/src/index';
import { EMAIL_PICTURES } from '../../worker/api/src/pictures';
import { PICTURES } from '../../worker/email-assets/src/index';

/**
 * The pictures in Blob's sign-in email, as the sharing server hands them out at
 * /email/. It must serve those and nothing else, and learn nothing from who
 * asks: no cookie, no database, no log, nothing of the request passed on.
 */

const FILES = { '/email/logo.png': 'LOGO', '/email/banner.png': 'BANNER', '/email/banner-dark.png': 'DARK BANNER', '/email/draft.png': 'NOT FOR PUBLIC', '/email/notes.txt': 'private', '/logo.png': 'WRONG PLACE' };

function setup(files: Record<string, string> = FILES) {
  const asked: Request[] = [];
  /** A database that fails the test the moment anything touches it. */
  const untouchable = new Proxy({}, { get: (_target, property) => { throw new Error(`the database was used (${String(property)})`); } }) as Env['DB'];
  const env: Env = {
    DB: untouchable,
    ASSETS: {
      fetch: async (input) => {
        const request = input instanceof Request ? input : new Request(input);
        asked.push(request);
        const path = new URL(request.url).pathname;
        return Object.hasOwn(files, path) ? new Response(files[path], { status: 200, headers: { 'content-type': 'application/octet-stream', etag: '"abc"' } }) : new Response('nope', { status: 404 });
      },
    },
  };
  const get = (path: string, init: RequestInit = {}) => handle(new Request(`https://blob.davidokunlola.com${path}`, init), env);
  return { env, asked, get };
}

afterEach(() => vi.restoreAllMocks());

describe('the email and the server agree about its pictures', () => {
  it('every picture the email names is one the server serves, and the file exists', () => {
    const named = [...new Set(SIGN_IN_HTML.match(/https?:\/\/[^"' )>]+/g))];
    expect(named.length).toBeGreaterThan(0);
    for (const address of named) {
      const name = /^https:\/\/blob\.davidokunlola\.com\/email\/([a-z0-9-]+\.png)$/.exec(address)?.[1];
      expect(name, address).toBeDefined();
      expect(EMAIL_PICTURES).toContain(name);
      const file = readFileSync(fileURLToPath(new URL(`../../docs/email/assets/${name}`, import.meta.url)));
      expect(file.subarray(1, 4).toString('latin1')).toBe('PNG');
      expect(file.length).toBeGreaterThan(500);
      expect(file.length).toBeLessThan(200_000);
    }
  });

  it('every picture the server serves is used by the email', () => {
    for (const name of EMAIL_PICTURES) expect(SIGN_IN_HTML).toContain(`https://blob.davidokunlola.com/email/${name}`);
  });

  it('they are the ones the small Worker served before the server took the address over', () => {
    expect([...EMAIL_PICTURES]).toEqual(PICTURES);
  });
});

describe('the sharing server hands out the pictures in the sign-in email', () => {
  it('serves each one as an image that mail apps may load from anywhere', async () => {
    const { get } = setup();
    for (const [name, body] of [['logo.png', 'LOGO'], ['banner.png', 'BANNER'], ['banner-dark.png', 'DARK BANNER']] as const) {
      const response = await get(`/email/${name}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(body);
      // Exactly these headers: the stored file's own (its type, its etag) are not passed through.
      expect(Object.fromEntries(response.headers)).toEqual({
        'content-type': 'image/png',
        'cache-control': 'public, max-age=86400',
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex',
        'cross-origin-resource-policy': 'cross-origin',
      });
    }
  });

  it('answers HEAD without a body', async () => {
    const { get } = setup();
    const response = await get('/email/logo.png', { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
    expect(response.headers.get('content-type')).toBe('image/png');
  });

  it('serves nothing else: not other files in the folder, not other paths', async () => {
    const { get, asked } = setup();
    const paths = ['/email', '/email/', '/email/draft.png', '/email/notes.txt', '/logo.png', '/email/../logo.png', '/email/LOGO.PNG', '/email/banner-light.png', '/email/logo-dark.png', '/email/logo.png/extra', '/email//logo.png', '/email/logo.png%2F', '/Email/logo.png', '/t/email/logo.png/x'];
    for (const path of paths) expect((await get(path)).status, path).toBe(404);
    // The folder was not even looked in for those.
    expect(asked).toEqual([]);
  });

  it('is read-only', async () => {
    const { get, asked } = setup();
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) expect((await get('/email/logo.png', { method })).status, method).toBe(405);
    expect(asked).toEqual([]);
  });

  it('says not found, rather than failing, when the pictures were not built in', async () => {
    const { get } = setup({});
    expect((await get('/email/banner.png')).status).toBe(404);
    const noFiles = await handle(new Request('https://blob.davidokunlola.com/email/banner.png'), { DB: setup().env.DB });
    expect(noFiles.status).toBe(404);
  });

  it('sets no cookie, logs nothing, leaves the database alone and passes on nothing about who asked', async () => {
    const { get, asked } = setup();
    const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const response = await get('/email/banner.png?recipient=ada@example.com&campaign=7', {
      headers: { cookie: '__Host-blob_session=abc; blob_signed_in=1', authorization: 'Bearer abc', 'user-agent': 'SomeMail/1.0', referer: 'https://mail.example/inbox', 'cf-connecting-ip': '203.0.113.7' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
    // What reaches the file store: the file's place, and nothing else. (The database stand-in throws if touched.)
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe('https://assets.invalid/email/banner.png');
    expect([...asked[0]!.headers.keys()]).toEqual([]);
    for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  });
});
