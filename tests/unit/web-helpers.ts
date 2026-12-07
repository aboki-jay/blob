/**
 * Helpers for testing the recipients' web page and the server routes behind
 * it, without Cloudflare and without Google. Used by the unit tests and by the
 * browser tests in tests/web/.
 */

import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import type { GoogleKey } from '../../worker/api/src/google';
import { handle, type Env } from '../../worker/api/src/index';
import type { Server } from './api-helpers';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** Stand-in for Cloudflare's static files: serves a folder, exactly by path, as the server's settings ask Cloudflare to. */
export function filesFrom(folder: string): NonNullable<Env['ASSETS']> {
  return {
    async fetch(input) {
      const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
      const file = normalize(join(folder, path));
      if (!file.startsWith(normalize(folder)) || !existsSync(file) || !extname(file)) return new Response('Not found', { status: 404 });
      return new Response(readFileSync(file), { status: 200, headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' } });
    },
  };
}

/** Stand-in for Cloudflare's static files holding one made-up page, and any other made-up files given by their paths. */
export const onePage = (html: string, others: Record<string, string> = {}): NonNullable<Env['ASSETS']> => ({
  fetch: async (input) => {
    const files: Record<string, string> = { '/index.html': html, ...others };
    const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
    return Object.hasOwn(files, path) ? new Response(files[path], { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('Not found', { status: 404 });
  },
});

/** Passes a request to the server's real handler, with the test server's clock, mail stand-in and Google keys. */
export const pass = (server: Server, request: Request) =>
  handle(request, server.env, {
    now: () => server.clock.now,
    googleKeys: server.googleKeys,
    sendEmail: server.mail.send,
    makeCode: server.codes.length ? () => server.codes.shift() ?? '000000' : undefined,
  });

export interface Signer {
  publicKey: GoogleKey;
  /** Signs a note exactly as Google does. */
  sign(claims: Record<string, unknown>): Promise<string>;
}

const b64url = (data: string | ArrayBuffer) => Buffer.from(typeof data === 'string' ? data : new Uint8Array(data)).toString('base64url');

/** Plays Google's part: makes a signing key, and signs notes with it. */
export async function makeSigner(kid = 'google-key-1'): Promise<Signer> {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    publicKey: { kid, kty: 'RSA', n: jwk.n!, e: jwk.e! },
    async sign(claims) {
      const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
      return `${unsigned}.${b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(unsigned)))}`;
    },
  };
}
