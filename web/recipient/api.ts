/**
 * How the recipients' page talks to the sharing server, and the little it
 * keeps in the browser.
 *
 * Every request goes to this page's own address (/api/v1/web/...). The session
 * is a cookie the server sets and this code cannot read. What is kept here, in
 * the tab's own memory (`sessionStorage`, gone when the tab closes): an emailed
 * code that is waiting to be typed in (its reference and the address, never the
 * digits), and which shared link to come back to after Google.
 */

const API = '/api/v1/web';
const PENDING_KEY = 'blob:pending-code';
const RETURN_KEY = 'blob:return';
const NOTICE_KEY = 'blob:notice';

/** `status` 0 means no answer arrived: the connection dropped or the wait ran out. */
export interface Reply {
  status: number;
  body: Record<string, unknown> | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export async function call(method: 'GET' | 'POST', path: string, body?: unknown, waitMs = 20_000): Promise<Reply> {
  try {
    const response = await fetch(`${API}${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(waitMs),
    });
    const parsed: unknown = await response.json().catch(() => null);
    return { status: response.status, body: isRecord(parsed) ? parsed : null };
  } catch {
    return { status: 0, body: null };
  }
}

/** The server sets this beside the session cookie. It only saves a wasted question when nobody is signed in. */
export const maybeSignedIn = () => document.cookie.split(';').some((part) => part.trim() === 'blob_in=1');

// ---- An emailed code that is waiting to be typed in ----

export interface Challenge {
  id: string;
  maskedEmail: string;
  expiresAt: number;
  resendAt: number;
  locked?: boolean;
}

export interface Pending {
  challenge: Challenge;
  /** The address the code went to, for "Resend code" and for going back to change it. */
  email: string;
}

function parseChallenge(value: unknown): Challenge | null {
  if (!isRecord(value)) return null;
  const { id, maskedEmail, expiresAt, resendAt, locked } = value;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) return null;
  if (typeof maskedEmail !== 'string' || maskedEmail.length > 320) return null;
  if (typeof expiresAt !== 'number' || typeof resendAt !== 'number' || !Number.isFinite(expiresAt) || !Number.isFinite(resendAt)) return null;
  return { id, maskedEmail, expiresAt, resendAt, ...(locked === true ? { locked: true } : {}) };
}

/** How long after its deadline a waiting code is still shown, so the page can say it expired. */
const PENDING_KEPT_MS = 60 * 60 * 1000;

export function readPending(): Pending | null {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null');
    if (!isRecord(stored) || typeof stored.email !== 'string' || stored.email.length > 320) return null;
    const challenge = parseChallenge(stored.challenge);
    if (!challenge || challenge.expiresAt + PENDING_KEPT_MS <= Date.now()) return null;
    return { challenge, email: stored.email };
  } catch {
    return null;
  }
}

export function writePending(pending: Pending | null): void {
  try {
    if (pending) sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // A browser that refuses storage: the code screen still works until the tab reloads.
  }
}

/** Emails a code. Throws if none was sent: the page must never say one was. */
export async function requestCode(email: string, previousId?: string): Promise<Challenge> {
  // Half a minute: the server hands the email to the email service before it answers.
  const reply = await call('POST', '/sign-in/email/request', previousId ? { email, previousId } : { email }, 30_000);
  const challenge = reply.status === 200 && reply.body?.ok === true ? parseChallenge(reply.body.challenge) : null;
  if (!challenge) throw new Error('send-failed');
  return challenge;
}

export type CodeResult = 'accepted' | 'incorrect' | 'expired' | 'locked';

/** Checks a code. `attemptId` names this try: send the same one again after a lost connection. Throws when the result is unknown. */
export async function verifyCode(challengeId: string, code: string, attemptId: string): Promise<CodeResult> {
  const reply = await call('POST', '/sign-in/email/verify', { challengeId, code, attemptId });
  const result = reply.status === 200 && reply.body?.ok === true ? reply.body.result : null;
  if (result === 'accepted' || result === 'incorrect' || result === 'expired' || result === 'locked') return result;
  throw new Error('unconfirmed');
}

// ---- Coming back to the same link after Google ----

const LINK = /^\/t\/[^/]+$/;
/** True for the address of a shared link on this page. */
export const isLink = (path: string) => LINK.test(path);

export function rememberLink(path: string): void {
  try {
    sessionStorage.setItem(RETURN_KEY, path);
  } catch {
    // Without it, the return page asks the person to open their link again.
  }
}

/** The shared link this tab was on before Google, or null. Only ever one of this page's own /t/ addresses. */
export function rememberedLink(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_KEY);
    return path && LINK.test(path) ? path : null;
  } catch {
    return null;
  }
}

/** Leaves a one-time note for the link's page: Google sign-in did not work. */
export function leaveNotice(): void {
  try {
    sessionStorage.setItem(NOTICE_KEY, 'google-failed');
  } catch {
    // The person lands back on the sign-in screen either way.
  }
}

export function takeNotice(): boolean {
  try {
    const waiting = sessionStorage.getItem(NOTICE_KEY) === 'google-failed';
    sessionStorage.removeItem(NOTICE_KEY);
    return waiting;
  } catch {
    return false;
  }
}

// ---- The conversation ----

export interface SharedMessage {
  id: string;
  body: string;
  createdAt: number;
  author: string;
  isYou: boolean;
  carried: boolean;
}

export interface Shared {
  pageTitle: string;
  pageUrl: string;
  /** Short description of the element the comment is pinned to. */
  pin: string;
  owner: string;
  expiresAt: number | null;
  original: SharedMessage;
  /** Oldest first. */
  replies: SharedMessage[];
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

/** Reads the server's answer, taking only what the page shows. Everything in it is shown as plain text. */
export function parseShared(body: Record<string, unknown> | null): Shared | null {
  if (!body || body.ok !== true || !isRecord(body.share) || !Array.isArray(body.messages)) return null;
  const share = body.share;
  const messages: (SharedMessage & { replyTo: unknown })[] = [];
  for (const raw of body.messages) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.body !== 'string' || typeof raw.createdAt !== 'number') continue;
    const author = isRecord(raw.author) ? raw.author : {};
    messages.push({
      id: raw.id,
      body: raw.body,
      createdAt: raw.createdAt,
      author: text(author.name, 60) || 'Someone',
      isYou: author.isYou === true,
      carried: raw.carried === true,
      replyTo: raw.replyTo,
    });
  }
  const first = messages.find((message) => message.replyTo === null || message.replyTo === undefined) ?? messages[0];
  if (!first) return null;
  const strip = ({ replyTo: _replyTo, ...message }: SharedMessage & { replyTo: unknown }): SharedMessage => message;
  return {
    pageTitle: text(share.pageTitle, 300),
    pageUrl: text(share.pageUrl, 2000),
    pin: isRecord(share.anchor) ? text(share.anchor.label, 200) : '',
    owner: isRecord(share.owner) ? text(share.owner.name, 60) : '',
    expiresAt: typeof share.expiresAt === 'number' ? share.expiresAt : null,
    original: strip(first),
    replies: messages.filter((message) => message !== first).sort((a, b) => a.createdAt - b.createdAt).map(strip),
  };
}
