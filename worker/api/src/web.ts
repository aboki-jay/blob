/**
 * What the web page for recipients needs from the server that the extension
 * does not: cookies, the check that a request came from Blob's own page, the
 * headers the page is served with, and the address Google sign-in starts at.
 *
 * The extension keeps its session secret in its own storage and sends it in a
 * header. A web page has nowhere as safe to keep one, so the page's session is
 * a cookie its scripts cannot read. A cookie is sent by the browser on its own,
 * which is why every request that relies on one is checked by `fromOwnPage`.
 */

/** How long someone may spend at Google before the sign-in they started is forgotten. */
export const GOOGLE_WAIT_MS = 10 * 60 * 1000;

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';

/**
 * Sent with the page. The page may load only its own files and talk only to
 * this server; it may not be put in a frame; and the address of a shared link
 * is never passed on to another website.
 */
export const PAGE_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-cache',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  // A shared link is for the people it was sent to, not for search results.
  'x-robots-tag': 'noindex, nofollow',
};

/**
 * Blob's two public pages and the built file each one is: the home page and
 * the privacy policy. They say what Blob is to anyone who asks, Google's and
 * the Chrome Web Store's reviewers included, so unlike a shared link they may
 * appear in search results. They are plain pages: no scripts run on them, they
 * ask the server nothing, and they set and read no cookie.
 */
export const PUBLIC_PAGES: ReadonlyMap<string, string> = new Map([
  ['/', '/home.html'],
  ['/privacy', '/privacy.html'],
]);

/** Sent with a public page: its own styles, pictures and typefaces, and nothing else at all. */
export const PUBLIC_PAGE_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-cache',
  'content-security-policy': "default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};

const secure = (url: URL) => url.protocol === 'https:';

/**
 * Cookie names. Over https they carry the `__Host-` prefix, which makes the
 * browser refuse a cookie of that name set by any other address, including
 * another site under the same domain. A developer's machine has no https, so
 * the plain names are used there.
 */
export function cookieNames(url: URL): { session: string; google: string; signedIn: string } {
  const prefix = secure(url) ? '__Host-' : '';
  return {
    /** The session's secret. Scripts cannot read it. */
    session: `${prefix}blob_session`,
    /** What Google's answer must match, while someone is at Google. Scripts cannot read it. */
    google: `${prefix}blob_google`,
    /** Says only "probably signed in", so the page knows whether to ask. Holds no secret; the page can read it. */
    signedIn: 'blob_in',
  };
}

/** `SameSite=Strict`: the browser sends it only with requests Blob's own page makes. */
export function setCookie(url: URL, name: string, value: string, lifeMs: number, hidden: boolean): string {
  return `${name}=${value}; Path=/; Max-Age=${Math.floor(lifeMs / 1000)}; SameSite=Strict${hidden ? '; HttpOnly' : ''}${secure(url) ? '; Secure' : ''}`;
}

export const clearCookie = (url: URL, name: string, hidden: boolean) => setCookie(url, name, '', 0, hidden);

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/**
 * True for a request Blob's own page made. Browsers say where a request came
 * from: a request that changes something always carries `Origin`, and current
 * browsers add `Sec-Fetch-Site` to every request. Anything another website
 * caused is refused before a cookie is looked at.
 */
export function fromOwnPage(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (origin !== null && origin !== url.origin) return false;
  if (site !== null && site !== 'same-origin') return false;
  if (request.method !== 'GET' && request.method !== 'HEAD' && origin === null) return false;
  return true;
}

/**
 * Where the browser is sent to sign in with Google. The same request the
 * extension makes: only "who is this" (`openid profile`), no email address and
 * no access to anything. `returnTo` carries nothing about the shared link.
 */
export function googleAddress(clientId: string, returnTo: string, nonce: string, state: string): string {
  const query = new URLSearchParams({
    client_id: clientId,
    response_type: 'id_token',
    scope: 'openid profile',
    redirect_uri: returnTo,
    nonce,
    state,
    // Always let the person choose which Google account, even if only one is signed in.
    prompt: 'select_account',
  });
  return `${GOOGLE_AUTH}?${query.toString()}`;
}
