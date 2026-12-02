/**
 * Serves the pictures in Blob's sign-in email, and nothing else.
 *
 * An email cannot reliably carry pictures inside itself; mail apps fetch them
 * from a web address. This is that address: https://blob.davidokunlola.com/email/.
 * The files are in docs/email/assets: logo.png, banner.png, and banner-dark.png
 * (the banner for mail apps in dark mode).
 *
 * It is deliberately dull. It answers those addresses and refuses everything
 * else. It sets no cookies, keeps no logs and counts nothing: Blob does not
 * learn who opened an email or when. (Cloudflare, which runs it, sees the
 * request as it sees any request; many mail apps fetch pictures through their
 * own servers, so not even that shows the reader's own internet address.)
 *
 * The pictures are the same for everyone and contain nothing about anyone.
 */

export interface Env {
  /** The files in docs/email/assets, uploaded with this Worker. */
  ASSETS: { fetch(request: Request): Promise<Response> };
}

/** The only files served. Anything else in the folder stays private. */
export const PICTURES = ['logo.png', 'banner.png', 'banner-dark.png'];

const HEADERS = {
  'content-type': 'image/png',
  // A day: long enough to be cheap, short enough that a corrected picture reaches people.
  'cache-control': 'public, max-age=86400',
  'x-content-type-options': 'nosniff',
  // These are furniture for an email, not pages to be found by search.
  'x-robots-tag': 'noindex',
  // Mail apps and their picture proxies load this from other sites.
  'cross-origin-resource-policy': 'cross-origin',
};

const refuse = (status: number, text: string) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const name = /^\/email\/([a-z0-9-]+\.png)$/.exec(url.pathname)?.[1];
  if (!name || !PICTURES.includes(name)) return refuse(404, 'Not found');
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405, 'Method not allowed');
  // Nothing from the request is passed on but the file's name: no query, no headers.
  const file = await env.ASSETS.fetch(new Request(`https://assets.invalid/${name}`));
  if (file.status !== 200) return refuse(404, 'Not found');
  return new Response(request.method === 'HEAD' ? null : file.body, { status: 200, headers: HEADERS });
}

export default { fetch: handle };
