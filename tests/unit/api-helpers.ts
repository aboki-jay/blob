/**
 * Helpers for testing the sharing server (worker/api) without Cloudflare: the
 * real request handler, the real statements, a stand-in database (d1.ts), and
 * a clock the test controls.
 */

import type { GoogleKeys } from '../../worker/api/src/google';
import { handle, type Env } from '../../worker/api/src/index';
import type { MailSender, OutgoingEmail } from '../../worker/api/src/mail';
import { createTestDb, type TestDb } from './d1';
import { anchor, id } from './helpers';

export const DAY = 24 * 60 * 60 * 1000;
/** A fixed starting instant, so nothing depends on when the tests run. */
export const START = Date.UTC(2026, 10, 28, 12, 0, 0);

export interface Reply<T = Record<string, any>> {
  status: number;
  body: T & { ok: boolean; error?: string };
}

export interface Server {
  db: TestDb;
  env: Env;
  /** The server's idea of the time. Move it forward to test deadlines. */
  clock: { now: number };
  /** Stand-in for Google's public keys, for tests of Google sign-in. */
  googleKeys?: GoogleKeys;
  /** The local mail stand-in: every email the server sent, and a switch to make sending fail. */
  mail: { sent: OutgoingEmail[]; failing: boolean; send: MailSender };
  /** If set, the six-digit codes the server will hand out next, in order. */
  codes: string[];
  call(method: string, path: string, options?: { token?: string; body?: unknown; host?: string; rawBody?: string; from?: string }): Promise<Reply>;
  /** Signs a test person in and returns their session secret. */
  signIn(name: string): Promise<string>;
}

export function createServer(overrides: Partial<Env> = {}): Server {
  const db = createTestDb();
  const env: Env = { DB: db, FINGERPRINT_KEY: 'unit-test-key', TEST_SIGN_IN: 'on', ...overrides };
  const clock = { now: START };
  const mail: Server['mail'] = {
    sent: [],
    failing: false,
    send: async (email) => {
      if (mail.failing) throw new Error('resend answered 503');
      mail.sent.push(email);
    },
  };
  const server: Server = {
    db,
    env,
    clock,
    mail,
    codes: [],
    async call(method, path, options = {}) {
      const headers: Record<string, string> = {};
      if (options.token) headers.authorization = `Bearer ${options.token}`;
      const body = options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (options.from) headers['cf-connecting-ip'] = options.from;
      const request = new Request(`http://${options.host ?? 'localhost'}/api/v1${path}`, { method, headers, body });
      const response = await handle(request, env, { now: () => clock.now, googleKeys: server.googleKeys, sendEmail: mail.send, makeCode: server.codes.length ? () => server.codes.shift() ?? '000000' : undefined });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : { ok: response.ok } };
    },
    async signIn(name) {
      const reply = await server.call('POST', '/test/sign-in', { body: { name, subject: name.toLowerCase().replace(/\W+/g, '-') } });
      if (!reply.body.ok) throw new Error(`test sign-in failed: ${reply.body.error}`);
      return reply.body.token as string;
    },
  };
  return server;
}

/** A conversation as the owner's device would upload it. */
export const newShare = (over: Record<string, unknown> = {}) => ({
  id: id(),
  page: { url: 'https://example.com/pricing?token=SECRET&plan=team', title: 'Pricing' },
  anchor: anchor(),
  expires: 'never',
  messages: [{ id: id(), body: 'Is this price right?', createdAt: START - 60_000 }],
  ...over,
});

/** The link code from a share's address. */
export const codeOf = (url: string) => url.split('/t/')[1]!;

/** Shares a conversation as `token` and returns its code and the upload that made it. */
export async function share(server: Server, token: string, over: Record<string, unknown> = {}) {
  const upload = newShare(over);
  const reply = await server.call('POST', '/shares', { token, body: upload });
  if (!reply.body.ok) throw new Error(`sharing failed: ${reply.body.error}`);
  return { code: codeOf(reply.body.share.url), upload, share: reply.body.share as { id: string; url: string; expiresAt: number | null } };
}
