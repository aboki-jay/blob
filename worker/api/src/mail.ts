/**
 * Sending the sign-in code by email, through Resend.
 *
 * Resend is another company. It is given the address a code is sent to and the
 * email itself, and keeps both for 30 days (docs/PRIVACY.md says so). That is
 * why the email says nothing about any conversation, page or person.
 *
 * The sending key (RESEND_API_KEY) is a secret held by Cloudflare. It is read
 * here and nowhere else, and never logged. Neither is the code, nor the address.
 */

import { CODE_SLOT, SIGN_IN_HTML, SIGN_IN_SUBJECT, SIGN_IN_TEXT } from './email-template';

export interface OutgoingEmail {
  /** "Blob <no-reply@…>", from the OTP_FROM setting. */
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  /** The same key sent twice makes Resend send once, so a retry cannot deliver two emails. */
  idempotencyKey: string;
}

/** Sends one email. Throws if it could not be handed over. */
export type MailSender = (email: OutgoingEmail) => Promise<void>;

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/** A fresh six-digit code, every value from 000000 to 999999 equally likely. */
export function makeCode(): string {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const one = new Uint32Array(1);
  do crypto.getRandomValues(one);
  while (one[0]! >= limit);
  // Kept as text, padded: a code such as 004219 must arrive with its zeros.
  return String(one[0]! % 1_000_000).padStart(6, '0');
}

/** The approved email with the code filled in. */
export function signInEmail(code: string): { subject: string; html: string; text: string } {
  if (!/^[0-9]{6}$/.test(code)) throw new Error('a sign-in code is six digits');
  return { subject: SIGN_IN_SUBJECT, html: SIGN_IN_HTML.replaceAll(CODE_SLOT, code), text: SIGN_IN_TEXT.replaceAll(CODE_SLOT, code) };
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

export function resendSender(apiKey: string, endpoint: string = RESEND_ENDPOINT, fetchImpl: Fetch = (url, init) => fetch(url, init)): MailSender {
  return async (email) => {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        // Resend rejects requests that do not say what is calling. A Worker sends nothing by default.
        'user-agent': 'blob-sharing-server/1.0',
        'idempotency-key': email.idempotencyKey,
      },
      body: JSON.stringify({ from: email.from, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
      signal: AbortSignal.timeout(10_000),
    });
    // The status says enough (429: a limit was reached; 403: the sending address is not verified). Nothing else is kept.
    if (!response.ok) throw new Error(`resend answered ${response.status}`);
  };
}
