/**
 * A stand-in for the extension, for machines where the browser tests cannot
 * load a real extension.
 *
 * It gives an ordinary web page a fake `chrome` object so the real, built
 * overlay script can run there. Requests go to the real request handler and
 * the real storage layer; only Chrome's own plumbing (injection, permissions,
 * chrome.storage) is replaced. It is never part of the shipped extension.
 */

import { createAccountService, type AccountService } from '@/lib/account';
import { handleRequest } from '@/lib/handler';
import { createShareService, type ShareService } from '@/lib/share';
import { BlobError, BlobStore, PENDING_EMAIL_KEY, type StorageArea } from '@/lib/storage/store';

type Listener = (...args: any[]) => void;

const STORE_KEY = 'blob-harness-storage';
const changeListeners = new Set<Listener>();
const messageListeners = new Set<Listener>();

/**
 * Chrome's storage hands objects back with their keys in alphabetical order,
 * not the order they were saved in. Do the same, so code that quietly relies
 * on saving order fails here too.
 */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== 'object' || value === null) return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) sorted[key] = sortKeys((value as Record<string, unknown>)[key]);
  return sorted;
}

const readAll = (): Record<string, unknown> =>
  sortKeys(JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')) as Record<string, unknown>;

const harness = {
  failWrites: false,
  /** For the popup: the tab it believes it was opened on. */
  tab: { id: 1, url: 'https://www.wise.com/pricing', title: 'Wise: The International account' } as { id: number; url: string; title: string; favIconUrl?: string },
  /** For the popup: websites with lasting access, and whether Chrome's prompt will be accepted. */
  granted: [] as string[],
  acceptPrompt: true,
  /** For the popup: what it asked the background to do. */
  requests: [] as unknown[],
  /** The feedback relay: whether one exists, whether it is failing, and what it was sent. */
  feedback: { enabled: true, fail: false, sent: [] as unknown[], beforeSend: undefined as (() => Promise<void>) | undefined },
  /**
   * Signing in. Off unless a test switches it on, as it is in a copy of Blob
   * built without a sharing server. Google's window and the server are stand-ins
   * here; the code between them (lib/account.ts) is the real one.
   */
  signIn: {
    available: false,
    /** How the next attempt goes: it works, the person closes Google's window, Google's page fails, or the server cannot be reached. */
    outcome: 'ok' as 'ok' | 'cancel' | 'google-fails' | 'server-down',
    name: 'Ada Lovelace',
    /** Addresses the stand-in Google window was opened at. */
    windows: [] as string[],
    /** What the stand-in server was sent. */
    serverCalls: [] as { url: string; method: string; body?: unknown; authorization?: string }[],
    /**
     * With this on, requests to the sharing server really leave the page, and
     * the test answers them with the sharing server's real code (see "sharing"
     * in blob.spec.ts). Only Google is still stood in for: its sign-in becomes
     * the server's test-only sign-in, under `name`.
     */
    worker: false,
  },
  /**
   * Signing in by emailed code. A local mail stand-in: `inbox` holds every
   * email "sent", newest last, so a test can read the code as a person would.
   * The server here is a small imitation that follows the same rules as the
   * real one (which has its own tests); what is under test is the popup and
   * the background's handling between them.
   */
  mail: {
    /** How the next send goes. */
    delivery: 'ok' as 'ok' | 'fails',
    /** How the next check of a code goes: answered, or the connection drops after the server has decided. */
    connection: 'ok' as 'ok' | 'drops',
    inbox: [] as { to: string; code: string }[],
    /** How many times the server decided a try (a retried try is decided once). */
    decided: 0,
  },
  /** Sends a command to the overlay, as the popup or background would. */
  command(message: unknown) {
    messageListeners.forEach((listener) => listener(message, { id: 'blob-harness' }, () => undefined));
  },
};

const local: StorageArea & { get(keys?: string | string[] | null): Promise<Record<string, unknown>> } = {
  async get(keys) {
    const all = readAll();
    if (keys === null || keys === undefined) return all;
    const out: Record<string, unknown> = {};
    for (const key of [keys].flat()) if (key in all) out[key] = all[key];
    return out;
  },
  async set(items) {
    if (harness.failWrites) throw new Error('QUOTA_BYTES quota exceeded');
    const before = readAll();
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...before, ...items }));
    const changes: Record<string, unknown> = {};
    for (const key of Object.keys(items)) changes[key] = { oldValue: before[key], newValue: items[key] };
    queueMicrotask(() => changeListeners.forEach((listener) => listener(changes, 'local')));
  },
};

const store = new BlobStore(local);

/** The browser's memory (chrome.storage.session): kept per tab here, so it survives a reload as it survives the popup closing. */
const MEMORY_KEY = 'blob-harness-session';
const memory = {
  get: async (key: string) => (JSON.parse(sessionStorage.getItem(MEMORY_KEY) ?? '{}') as Record<string, unknown>)[key],
  set: async (key: string, value: unknown) => {
    const all = JSON.parse(sessionStorage.getItem(MEMORY_KEY) ?? '{}') as Record<string, unknown>;
    if (value === null) delete all[key];
    else all[key] = value;
    sessionStorage.setItem(MEMORY_KEY, JSON.stringify(all));
  },
};

/** The imitation server's codes. Kept with the tab too, so a reload of the popup does not reset the server. */
interface StandInCode { id: string; to: string; code: string; expiresAt: number; wrong: number; state: 'active' | 'retired' | 'used'; attempts: Record<string, string> }
const CODES_KEY = 'blob-harness-codes';
const readCodes = (): StandInCode[] => JSON.parse(sessionStorage.getItem(CODES_KEY) ?? '[]');
const writeCodes = (codes: StandInCode[]) => sessionStorage.setItem(CODES_KEY, JSON.stringify(codes));
const INBOX_KEY = 'blob-harness-inbox';

function standInEmailServer(url: string, body: Record<string, any>): { status: number; body: unknown } {
  const now = Date.now();
  const codes = readCodes();
  if (url.endsWith('/sign-in/email/request')) {
    if (harness.mail.delivery === 'fails') return { status: 502, body: { ok: false, error: 'mail-failed' } };
    const to = String(body.email);
    const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
    const id = `stand-in-code-${crypto.randomUUID()}`.slice(0, 40);
    for (const earlier of codes) if (earlier.state === 'active' && (earlier.to.toLowerCase() === to.toLowerCase() || earlier.id === body.previousId)) earlier.state = 'retired';
    codes.push({ id, to, code, expiresAt: now + 600_000, wrong: 0, state: 'active', attempts: {} });
    writeCodes(codes);
    harness.mail.inbox.push({ to, code });
    sessionStorage.setItem(INBOX_KEY, JSON.stringify(harness.mail.inbox));
    return { status: 200, body: { ok: true, challenge: { id, maskedEmail: `${to[0]}•••@${to.split('@')[1]}`, expiresAt: now + 600_000, resendAt: now + 60_000 } } };
  }
  const entry = codes.find((each) => each.id === body.challengeId);
  if (!entry) return { status: 200, body: { ok: true, result: 'expired' } };
  let result = entry.attempts[body.attemptId];
  if (!result) {
    harness.mail.decided++;
    if (entry.expiresAt <= now || entry.state !== 'active') result = 'expired';
    else if (entry.wrong >= 5) result = 'locked';
    else if (entry.code === body.code) result = 'accepted';
    else result = ++entry.wrong >= 5 ? 'locked' : 'incorrect';
    if (result === 'accepted') entry.state = 'used';
    entry.attempts[body.attemptId] = result;
    writeCodes(codes);
  }
  if (result !== 'accepted') return { status: 200, body: { ok: true, result } };
  return { status: 200, body: { ok: true, result, token: 'stand-in-session-secret-0123456789', account: { name: 'Blob user' }, expiresAt: now + 30 * 24 * 60 * 60 * 1000 } };
}

type Init = { method: string; headers: Record<string, string>; body?: string };
/** A request that really leaves the page, for the test to answer with the sharing server's own code. */
async function viaWorker(url: string, init: Init) {
  const google = url.endsWith('/sign-in/google');
  const name = harness.signIn.name;
  const response = await fetch(google ? url.replace('/sign-in/google', '/test/sign-in') : url, {
    method: init.method,
    headers: init.headers,
    body: google ? JSON.stringify({ name, subject: name.toLowerCase().replace(/\W+/g, '-') }) : init.body,
  });
  return { status: response.status, json: () => response.json() };
}
const noteCall = (url: string, init: Init) =>
  harness.signIn.serverCalls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, authorization: init.headers.authorization });

const REDIRECT = 'https://blob-harness.chromiumapp.org/';
let accountService: AccountService | undefined;
/** Made on first use, so a test can set `harness.signIn` before the page asks. */
const account = (): AccountService =>
  (accountService ??= createAccountService({
    store,
    apiUrl: harness.signIn.available ? 'https://sharing.blob.test' : '',
    clientId: 'stand-in-client.apps.googleusercontent.com',
    redirectUrl: () => REDIRECT,
    nonce: () => 'stand-in-nonce-0123456789',
    now: Date.now,
    launch: async (url) => {
      harness.signIn.windows.push(url);
      if (harness.signIn.outcome === 'cancel') throw new Error('The user did not approve access.');
      if (harness.signIn.outcome === 'google-fails') throw new Error('Authorization page could not be loaded.');
      return `${REDIRECT}#id_token=stand-in.google.note&authuser=0`;
    },
    pending: { read: () => memory.get(PENDING_EMAIL_KEY), write: (value) => memory.set(PENDING_EMAIL_KEY, value) },
    fetch: async (url, init) => {
      noteCall(url, init);
      if (harness.signIn.worker) return viaWorker(url, init);
      if (url.includes('/sign-in/email/')) {
        const answer = standInEmailServer(url, JSON.parse(init.body ?? '{}'));
        // The server has decided; then the answer is lost on its way back.
        if (url.endsWith('/verify') && harness.mail.connection === 'drops') throw new TypeError('Failed to fetch');
        return { status: answer.status, json: async () => answer.body };
      }
      if (harness.signIn.outcome === 'server-down') throw new TypeError('Failed to fetch');
      const body = url.endsWith('/sign-in/google')
        ? { ok: true, token: 'stand-in-session-secret-0123456789', account: { name: harness.signIn.name }, expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000 }
        : { ok: true };
      return { status: 200, json: async () => body };
    },
  }));

let shareService: ShareService | undefined;
/** Sharing: Blob's real code. It reaches a server only where a test has put the real one behind it. */
const share = (): ShareService =>
  (shareService ??= createShareService({
    store,
    apiUrl: harness.signIn.available ? 'https://sharing.blob.test' : '',
    now: Date.now,
    newId: () => crypto.randomUUID(),
    fetch: async (url, init) => {
      noteCall(url, init);
      if (!harness.signIn.worker) throw new TypeError('Failed to fetch');
      return viaWorker(url, init);
    },
  }));

const event = (listeners: Set<Listener>) => ({
  addListener: (listener: Listener) => listeners.add(listener),
  removeListener: (listener: Listener) => listeners.delete(listener),
});

const fake = {
  runtime: {
    id: 'blob-harness',
    getURL: (path: string) => `chrome-extension://blob-harness/${path}`,
    sendMessage: (message: unknown) => {
      harness.requests.push(message);
      return handleRequest(
        // Messages cross a process boundary in the real extension; copy them here too.
        JSON.parse(JSON.stringify(message)),
        // Extension pages (the popup) are not web pages with an http origin.
        { pageOrigin: location.origin, fromExtensionPage: location.pathname === '/popup.html' },
        {
          store,
          account: account(),
          share: share(),
          activateTab: async () => undefined,
          disableSite: async (pattern) => {
            harness.granted = harness.granted.filter((p) => p !== pattern);
          },
          feedback: {
            enabled: harness.feedback.enabled,
            send: async (input) => {
              await harness.feedback.beforeSend?.();
              if (harness.feedback.fail) throw new BlobError('send-failed');
              harness.feedback.sent.push(input);
            },
          },
        },
      );
    },
    onMessage: event(messageListeners),
  },
  storage: { local, onChanged: event(changeListeners) },
  // Enough of chrome.tabs and chrome.permissions for the popup to run.
  tabs: {
    query: async () => [harness.tab],
    sendMessage: async () => {
      throw new Error('Could not establish connection. Receiving end does not exist.');
    },
  },
  permissions: {
    contains: async ({ origins = [] }: { origins?: string[] }) => origins.every((o) => harness.granted.includes(o)),
    request: async ({ origins = [] }: { origins?: string[] }) => {
      if (harness.acceptPrompt) harness.granted.push(...origins);
      return harness.acceptPrompt;
    },
  },
};

Object.assign(globalThis, { chrome: fake, __blobHarness: harness });
// Emails "sent" before a reload are still in the inbox afterwards.
try {
  harness.mail.inbox = JSON.parse(sessionStorage.getItem(INBOX_KEY) ?? '[]');
} catch {
  /* a blank page has no storage */
}
// The stored list of enabled sites starts with this one, as it would after "Always show".
try {
  if (!('blob:sites' in readAll())) {
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...readAll(), 'blob:sites': [`${location.protocol}//${location.hostname}/*`] }));
  }
} catch {
  /* a blank page has no storage; nothing to seed */
}
