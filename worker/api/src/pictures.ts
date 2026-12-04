/**
 * The pictures in Blob's sign-in email.
 *
 * An email cannot reliably carry pictures inside itself; mail apps fetch them
 * from a web address. That address is https://blob.davidokunlola.com/email/,
 * which the sharing server answers itself. The files are in docs/email/assets
 * and are copied into the built page's folder by `npm run build:recipient`.
 *
 * Serving them is deliberately dull. The pictures are the same for everyone
 * and contain nothing about anyone. Nothing from the request is used but the
 * file's name: no cookie is read or set, the database is not touched, nothing
 * is logged and nothing is counted, so Blob does not learn who opened an email
 * or when. (Cloudflare, which runs the server, sees the request as it sees any
 * request; many mail apps fetch pictures through their own servers, so not even
 * that shows the reader's own internet address.) Their addresses must never be
 * given a code, an address or an identifier: that would turn a picture into a
 * tracker.
 *
 * This file imports nothing, so the page's build can read the list too.
 */

/** The only files served under /email/. */
export const EMAIL_PICTURES: readonly string[] = ['logo.png', 'banner.png', 'banner-dark.png'];

/** Where they sit among the built page's files. */
export const EMAIL_PICTURE_FOLDER = 'email';

export const EMAIL_PICTURE_HEADERS: Record<string, string> = {
  'content-type': 'image/png',
  // A day: long enough to be cheap, short enough that a corrected picture reaches people.
  'cache-control': 'public, max-age=86400',
  'x-content-type-options': 'nosniff',
  // These are furniture for an email, not pages to be found by search.
  'x-robots-tag': 'noindex',
  // Mail apps and their picture proxies load this from other sites.
  'cross-origin-resource-policy': 'cross-origin',
};

/** The picture an address names, or null: exactly /email/<one of the files>, nothing looser. */
export function emailPictureAt(pathname: string): string | null {
  const name = /^\/email\/([a-z0-9-]+\.png)$/.exec(pathname)?.[1];
  return name && EMAIL_PICTURES.includes(name) ? name : null;
}
