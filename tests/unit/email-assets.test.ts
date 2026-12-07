import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SIGN_IN_HTML } from '../../worker/api/src/email-template';
import { PICTURES, handle, type Env } from '../../worker/email-assets/src/index';

/**
 * The Worker that serves the two pictures in Blob's sign-in email. It must
 * serve those two and nothing else, and pass nothing about the reader on.
 */

function setup(files: Record<string, string> = { 'logo.png': 'LOGO', 'banner.png': 'BANNER', 'banner-dark.png': 'DARK BANNER', 'draft.png': 'NOT FOR PUBLIC', 'notes.txt': 'private' }) {
  const asked: Request[] = [];
  const env: Env = {
    ASSETS: {
      fetch: async (request) => {
        asked.push(request);
        const name = new URL(request.url).pathname.slice(1);
        return name in files ? new Response(files[name], { status: 200 }) : new Response('nope', { status: 404 });
      },
    },
  };
  const get = (path: string, init: RequestInit = {}) => handle(new Request(`https://blob.davidokunlola.com${path}`, init), env);
  return { env, asked, get };
}

describe('the email and the picture address agree', () => {
  it('every picture the email names is one this Worker serves, and the file exists', () => {
    const named = [...new Set(SIGN_IN_HTML.match(/https?:\/\/[^"' )>]+/g))];
    expect(named.length).toBeGreaterThan(0);
    for (const address of named) {
      const name = /^https:\/\/blob\.davidokunlola\.com\/email\/([a-z0-9-]+\.png)$/.exec(address)?.[1];
      expect(name, address).toBeDefined();
      expect(PICTURES).toContain(name);
      // A real PNG of a sensible size: big enough to be a picture, small enough for an email.
      const file = readFileSync(fileURLToPath(new URL(`../../docs/email/assets/${name}`, import.meta.url)));
      expect(file.subarray(1, 4).toString('latin1')).toBe('PNG');
      expect(file.length).toBeGreaterThan(500);
      expect(file.length).toBeLessThan(200_000);
    }
  });

  it('every picture this Worker serves is used by the email', () => {
    for (const name of PICTURES) expect(SIGN_IN_HTML).toContain(`https://blob.davidokunlola.com/email/${name}`);
  });
});

describe('the pictures in the sign-in email', () => {
  it('serves the pictures, as images that mail apps may load from anywhere', async () => {
    const { get } = setup();
    for (const [name, body] of [['logo.png', 'LOGO'], ['banner.png', 'BANNER'], ['banner-dark.png', 'DARK BANNER']] as const) {
      const response = await get(`/email/${name}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(body);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
    }
    expect(PICTURES).toEqual(['logo.png', 'banner.png', 'banner-dark.png']);
  });

  it('answers HEAD without a body', async () => {
    const { get } = setup();
    const response = await get('/email/logo.png', { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
  });

  it('serves nothing else: not other files in the folder, not other paths', async () => {
    const { get, asked } = setup();
    for (const path of ['/', '/email', '/email/', '/email/draft.png', '/email/notes.txt', '/logo.png', '/email/../logo.png', '/email/LOGO.PNG', '/email/banner-light.png', '/email/logo-dark.png', '/email/logo.png/extra', '/api/v1/health', '/t/abc']) {
      const response = await get(path);
      expect(response.status, path).toBe(404);
      expect(await response.text()).toBe('Not found');
    }
    // The folder was not even looked in for those.
    expect(asked).toEqual([]);
  });

  it('is read-only', async () => {
    const { get } = setup();
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) expect((await get('/email/logo.png', { method })).status).toBe(405);
  });

  it('says not found, rather than failing, before the pictures have been added', async () => {
    const { get } = setup({});
    expect((await get('/email/banner.png')).status).toBe(404);
  });

  it('sets no cookie and passes on nothing about who asked', async () => {
    const { get, asked } = setup();
    const response = await get('/email/banner.png?recipient=ada@example.com&campaign=7', {
      headers: { cookie: 'session=abc', 'user-agent': 'SomeMail/1.0', referer: 'https://mail.example/inbox', 'cf-connecting-ip': '203.0.113.7' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
    // What reaches the file store: the file's name, and nothing else.
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe('https://assets.invalid/banner.png');
    expect([...asked[0]!.headers.keys()]).toEqual([]);
  });
});
