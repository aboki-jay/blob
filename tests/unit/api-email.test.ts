import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SIGN_IN_HTML, SIGN_IN_SUBJECT, SIGN_IN_TEXT } from '../../worker/api/src/email-template';
import { handle } from '../../worker/api/src/index';
import { makeCode, resendSender, signInEmail } from '../../worker/api/src/mail';
import { RULES } from '../../worker/api/src/store';
import { maskEmail, parseEmail } from '../../worker/api/src/validate';
import { START, createServer, share, type Server } from './api-helpers';
import { id } from './helpers';

/**
 * Signing in with a code sent by email, on the sharing server.
 *
 * Email goes to a local stand-in (`server.mail`) that keeps what it is handed
 * and can be told to fail. No test sends real email. Everything else is the
 * real request handler and the real database statements.
 */

const FROM = 'Blob <no-reply@auth.davidokunlola.com>';
const MINUTE = 60_000;
const ADA = 'ada@example.com';

const setup = () => createServer({ RESEND_API_KEY: 're_not_a_real_key', OTP_FROM: FROM });

const request = (server: Server, email: unknown, previousId?: string, from?: string) => server.call('POST', '/sign-in/email/request', { body: { email, previousId }, from });
const verify = (server: Server, challengeId: string, code: string, attemptId = id()) =>
  server.call('POST', '/sign-in/email/verify', { body: { challengeId, code, attemptId } });
/** The code in the latest email, read the way a person would: from the plain text. */
const codeIn = (server: Server, index = -1) => /\n([0-9]{6})\n/.exec(server.mail.sent.at(index)!.text)![1]!;
const wrong = (code: string) => (code === '111111' ? '222222' : '111111');
const count = (server: Server, table: string, where = '1=1') => (server.db.raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n;

/** Asks for a code and returns what the screen is given, with the code from the stand-in inbox. */
async function ask(server: Server, email = ADA, previousId?: string) {
  const reply = await request(server, email, previousId);
  if (!reply.body.ok) throw new Error(`request failed: ${reply.body.error}`);
  return { challenge: reply.body.challenge as { id: string; maskedEmail: string; expiresAt: number; resendAt: number }, code: codeIn(server) };
}

describe('asking for a code', () => {
  it('sends the approved email, and tells the screen what it needs', async () => {
    const server = setup();
    const reply = await request(server, ' Ada@Example.com ');
    expect(reply.status).toBe(200);
    expect(reply.body.challenge).toEqual({ id: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/), maskedEmail: 'A•••@example.com', expiresAt: START + 10 * MINUTE, resendAt: START + MINUTE });

    expect(server.mail.sent).toHaveLength(1);
    const email = server.mail.sent[0]!;
    const code = codeIn(server);
    expect(email).toMatchObject({ from: FROM, to: 'Ada@Example.com', subject: 'Your Blob sign-in code' });
    expect(email.text).toBe(
      `Verify your Blob sign-in\n\nWe received a request to sign in to Blob with the following code. Enter it in Blob where you started signing in.\n\n${code}\n\nIf you didn’t try to sign in to Blob, you can ignore this email. The code stays active for 10 minutes.\n`,
    );
    // The code appears once in the HTML, as text that can be selected and copied.
    expect(email.html.split(code)).toHaveLength(2);
    expect(email.html).not.toContain('{{{');
    // What an inbox shows as the preview, and what the email says: signing in, never signing up.
    expect(email.html).toContain('Enter this code in Blob within 10 minutes.');
    expect(email.html).toContain('Verify your Blob sign-in');
    expect(`${email.html} ${email.text}`).not.toMatch(/sign[- ]?up|signing up/i);
    // Nothing about any conversation, page or person, and nothing at all to click.
    expect(email.html).not.toMatch(/href|<a[\s>]|<form|<script|<button/i);
    // The only things it fetches are Blob's own three pictures, whose addresses say nothing about the reader.
    expect([...new Set(email.html.match(/https?:\/\/[^"' )>]+/g))].sort()).toEqual([
      'https://blob.davidokunlola.com/email/banner-dark.png',
      'https://blob.davidokunlola.com/email/banner.png',
      'https://blob.davidokunlola.com/email/logo.png',
    ]);
    expect(email.html).not.toMatch(/[?&#][^"']*(ada|example|code=|id=)/i);
    // A retry by the server cannot deliver twice: the email carries a key Resend remembers.
    expect(email.idempotencyKey).toBe(`blob-code-${reply.body.challenge.id}`);
  });

  it('keeps leading zeros: the code is six characters, not a number', async () => {
    const server = setup();
    server.codes = ['000042'];
    const { challenge } = await ask(server);
    expect(server.mail.sent[0]!.text).toContain('\n000042\n');
    expect(server.mail.sent[0]!.html).toContain('>000042<');
    expect((await verify(server, challenge.id, '000042')).body.result).toBe('accepted');
  });

  it('makes codes that are always six digits, zeros included', () => {
    const codes = Array.from({ length: 3000 }, makeCode);
    expect(codes.every((code) => /^[0-9]{6}$/.test(code))).toBe(true);
    expect(codes.some((code) => code.startsWith('0'))).toBe(true);
    expect(new Set(codes).size).toBeGreaterThan(2900);
    expect(() => signInEmail('42')).toThrow();
  });

  it('stores neither the address nor the code in a form that can be read', async () => {
    const server = setup();
    const { challenge, code } = await ask(server, 'ada.private@example.com');
    const everything = JSON.stringify(['email_challenges', 'email_attempts', 'counters', 'identities', 'accounts'].map((table) => server.db.raw.prepare(`SELECT * FROM ${table}`).all()));
    expect(everything).not.toContain('ada.private');
    expect(everything).not.toContain('example.com');
    expect(everything).not.toContain(code);
    expect(everything).toContain(challenge.id);
  });

  it('refuses anything that is not one plain address, and sends nothing', async () => {
    const server = setup();
    const bad = ['', 'ada', 'ada@', '@example.com', 'ada@example', 'ada@@example.com', 'a b@example.com', 'ada@example.com, eve@example.com', 'Ada <ada@example.com>', 'ada@example.com\nBcc: eve@example.com', 'ada@exa mple.com', `${'a'.repeat(250)}@example.com`, 42, null, { email: ADA }];
    for (const email of bad) expect((await request(server, email)).status, String(email)).toBe(400);
    expect(server.mail.sent).toEqual([]);
    expect(count(server, 'email_challenges')).toBe(0);
    expect(parseEmail('first.last+tag@sub.example.co.uk')).toEqual({ address: 'first.last+tag@sub.example.co.uk', key: 'first.last+tag@sub.example.co.uk' });
    expect(maskEmail('Jo@Example.com')).toBe('J•••@example.com');
  });

  it('does not exist where no sending key or sender is set', async () => {
    for (const env of [{ OTP_FROM: FROM }, { RESEND_API_KEY: 're_not_a_real_key' }, {}]) {
      const server = createServer(env);
      expect((await request(server, ADA)).status).toBe(404);
      expect((await verify(server, 'a'.repeat(32), '123456')).status).toBe(404);
      expect(server.mail.sent).toEqual([]);
    }
  });

  it('refuses everyone if the scrambling key is missing', async () => {
    const server = setup();
    delete server.env.FINGERPRINT_KEY;
    expect((await request(server, ADA)).status).toBe(503);
    expect(server.mail.sent).toEqual([]);
  });
});

describe('entering the code', () => {
  it('signs in with the right code, and the session works', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    const reply = await verify(server, challenge.id, code);
    expect(reply.body).toEqual({ ok: true, result: 'accepted', token: expect.stringMatching(/^[A-Za-z0-9_-]{40,}$/), account: { name: 'Blob user', ref: expect.stringMatching(/^[0-9a-f]{24}$/) }, expiresAt: START + RULES.sessionMs });
    expect((await server.call('GET', '/me', { token: reply.body.token })).body).toMatchObject({ ok: true, account: { name: 'Blob user' } });
    // The display name is never made from the address.
    expect(JSON.stringify(server.db.raw.prepare('SELECT * FROM accounts').all())).not.toMatch(/ada/i);
    expect(server.db.raw.prepare('SELECT kind FROM identities').all()).toEqual([{ kind: 'email' }]);
  });

  it('recognises the same address next time, whatever its capitals, and keeps the name they chose', async () => {
    const server = setup();
    const first = await ask(server, 'Ada@Example.com');
    const token = (await verify(server, first.challenge.id, first.code)).body.token as string;
    const { code: shareCode } = await share(server, token);
    await server.call('PATCH', '/me', { token, body: { name: 'Ada L.' } });

    server.clock.now += 2 * MINUTE;
    const again = await ask(server, 'ada@example.COM');
    const second = await verify(server, again.challenge.id, again.code);
    expect(second.body.account).toEqual({ name: 'Ada L.', ref: (await server.call('GET', '/me', { token })).body.account.ref }); // the same account, so the same reference
    expect((await server.call('GET', `/shares/${shareCode}`, { token: second.body.token })).body.share).toMatchObject({ isOwner: true });
    expect(count(server, 'accounts')).toBe(1);
  });

  it('gives a different address a different account', async () => {
    const server = setup();
    const ada = await ask(server, ADA);
    const grace = await ask(server, 'grace@example.com');
    await verify(server, ada.challenge.id, ada.code);
    await verify(server, grace.challenge.id, grace.code);
    expect(count(server, 'accounts')).toBe(2);
  });

  it('a wrong code is refused and can be tried again; a used code cannot be used twice', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    expect((await verify(server, challenge.id, wrong(code))).body).toEqual({ ok: true, result: 'incorrect' });
    expect((await verify(server, challenge.id, code)).body.result).toBe('accepted');
    // Typed again, as a new try: it has been used.
    const again = await verify(server, challenge.id, code);
    expect(again.body).toEqual({ ok: true, result: 'expired' });
    expect(count(server, 'sessions')).toBe(1);
  });

  it('a code for one address can never sign in another', async () => {
    const server = setup();
    const ada = await ask(server, ADA);
    const grace = await ask(server, 'grace@example.com');
    expect((await verify(server, grace.challenge.id, ada.code)).body.result).toBe(ada.code === grace.code ? 'accepted' : 'incorrect');
    const accepted = await verify(server, ada.challenge.id, ada.code);
    expect(accepted.body.result).toBe('accepted');
    // Ada's session is Ada's account, not Grace's.
    expect(count(server, 'identities')).toBe(ada.code === grace.code ? 2 : 1);
  });

  it('a code that was never issued looks like one that has run out, and creates nothing', async () => {
    const server = setup();
    expect((await verify(server, 'x'.repeat(32), '123456')).body).toEqual({ ok: true, result: 'expired' });
    expect(count(server, 'email_attempts')).toBe(0);
    expect(count(server, 'accounts')).toBe(0);
  });

  it('refuses malformed tries outright', async () => {
    const server = setup();
    const { challenge } = await ask(server);
    for (const body of [{ challengeId: challenge.id, code: '12345', attemptId: id() }, { challengeId: challenge.id, code: 123456, attemptId: id() }, { challengeId: challenge.id, code: '12345a', attemptId: id() }, { challengeId: 'short', code: '123456', attemptId: id() }, { challengeId: challenge.id, code: '123456' }]) {
      expect((await server.call('POST', '/sign-in/email/verify', { body })).status).toBe(400);
    }
    // None of those used up a try.
    expect(server.db.raw.prepare('SELECT wrong FROM email_challenges').get()).toEqual({ wrong: 0 });
  });
});

describe('the ten-minute lifetime', () => {
  it('works until the deadline and not from it', async () => {
    const server = setup();
    const early = await ask(server);
    server.clock.now = early.challenge.expiresAt - 1;
    expect((await verify(server, early.challenge.id, early.code)).body.result).toBe('accepted');

    const late = await ask(server);
    server.clock.now = late.challenge.expiresAt;
    expect((await verify(server, late.challenge.id, late.code)).body).toEqual({ ok: true, result: 'expired' });
    // Still expired afterwards; a new code is the way on.
    const fresh = await ask(server);
    expect((await verify(server, fresh.challenge.id, fresh.code)).body.result).toBe('accepted');
  });

  it('the timer clears codes an hour after their deadline, and nothing sooner', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    await verify(server, challenge.id, wrong(code));
    const sweep = async () => {
      const { ApiStore } = await import('../../worker/api/src/store');
      await new ApiStore(server.db).sweep(server.clock.now);
    };
    server.clock.now = challenge.expiresAt + 59 * MINUTE;
    await sweep();
    expect(count(server, 'email_challenges')).toBe(1);
    server.clock.now = challenge.expiresAt + 60 * MINUTE;
    await sweep();
    expect(count(server, 'email_challenges')).toBe(0);
    expect(count(server, 'email_attempts')).toBe(0);
  });
});

describe('five wrong tries', () => {
  it('the fifth wrong code retires it, and then even the right code is refused', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    const results: string[] = [];
    for (let attempt = 0; attempt < 5; attempt++) results.push((await verify(server, challenge.id, wrong(code))).body.result);
    expect(results).toEqual(['incorrect', 'incorrect', 'incorrect', 'incorrect', 'locked']);
    expect((await verify(server, challenge.id, code)).body).toEqual({ ok: true, result: 'locked' });
    expect(count(server, 'sessions')).toBe(0);

    // A new code, after the minute is up, works and starts with five tries again.
    server.clock.now += MINUTE;
    const fresh = await ask(server);
    expect((await verify(server, fresh.challenge.id, wrong(fresh.code))).body.result).toBe('incorrect');
    expect((await verify(server, fresh.challenge.id, fresh.code)).body.result).toBe('accepted');
  });

  it('the right code on the fifth try still signs in', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    for (let attempt = 0; attempt < 4; attempt++) await verify(server, challenge.id, wrong(code));
    expect((await verify(server, challenge.id, code)).body.result).toBe('accepted');
  });

  it('holds when wrong codes arrive at the same moment', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    const results = await Promise.all(Array.from({ length: 12 }, () => verify(server, challenge.id, wrong(code))));
    const outcomes = results.map((reply) => reply.body.result);
    expect(outcomes.filter((outcome) => outcome === 'incorrect')).toHaveLength(4);
    expect(outcomes.filter((outcome) => outcome === 'locked')).toHaveLength(8);
    expect(server.db.raw.prepare('SELECT wrong FROM email_challenges').get()).toEqual({ wrong: 5 });
    expect((await verify(server, challenge.id, code)).body.result).toBe('locked');
  });
});

describe('a retry after a lost connection', () => {
  it('a wrong try asked about again gets the same answer and is counted once', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    const attemptId = id();
    for (let repeat = 0; repeat < 4; repeat++) expect((await verify(server, challenge.id, wrong(code), attemptId)).body.result).toBe('incorrect');
    expect(server.db.raw.prepare('SELECT wrong FROM email_challenges').get()).toEqual({ wrong: 1 });
    // The answer does not change even if the retry carries different digits: it is the same try.
    expect((await verify(server, challenge.id, code, attemptId)).body.result).toBe('incorrect');
    expect(count(server, 'sessions')).toBe(0);
  });

  it('an accepted try asked about again signs in, with one working session and no stray one', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    const attemptId = id();
    const first = await verify(server, challenge.id, code, attemptId); // imagine this answer never arrived
    const second = await verify(server, challenge.id, code, attemptId);
    expect(second.body.result).toBe('accepted');
    expect(second.body.token).not.toBe(first.body.token);
    expect((await server.call('GET', '/me', { token: second.body.token })).status).toBe(200);
    // The session nobody received has been ended.
    expect((await server.call('GET', '/me', { token: first.body.token })).status).toBe(401);
    expect(count(server, 'sessions')).toBe(1);
    expect(count(server, 'accounts')).toBe(1);
  });

  it('the same try sent twice at once still signs in once', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    const attemptId = id();
    const replies = await Promise.all([verify(server, challenge.id, code, attemptId), verify(server, challenge.id, code, attemptId)]);
    expect(replies.map((reply) => reply.body.result)).toEqual(['accepted', 'accepted']);
    expect(count(server, 'accounts')).toBe(1);
    expect(count(server, 'email_attempts')).toBe(1);
  });

  it('is honoured only for a short while after the code’s deadline', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    const attemptId = id();
    await verify(server, challenge.id, code, attemptId);
    server.clock.now = challenge.expiresAt + RULES.emailRetryGraceMs - 1;
    expect((await verify(server, challenge.id, code, attemptId)).body.result).toBe('accepted');
    server.clock.now = challenge.expiresAt + RULES.emailRetryGraceMs;
    expect((await verify(server, challenge.id, code, attemptId)).body).toEqual({ ok: true, result: 'expired' });
  });

  it('a different try with the same right code, after it was used, is refused', async () => {
    const server = setup();
    const { challenge, code } = await ask(server);
    await verify(server, challenge.id, code, id());
    expect((await verify(server, challenge.id, code, id())).body.result).toBe('expired');
  });
});

describe('asking again', () => {
  it('allows one code a minute for an address', async () => {
    const server = setup();
    await ask(server);
    expect((await request(server, ADA)).status).toBe(429);
    expect((await request(server, 'ADA@example.com')).status).toBe(429); // the same address
    server.clock.now += MINUTE - 1;
    expect((await request(server, ADA)).status).toBe(429);
    server.clock.now += 1;
    expect((await request(server, ADA)).status).toBe(200);
    expect(server.mail.sent).toHaveLength(2);
  });

  it('two requests at the same moment send one email', async () => {
    const server = setup();
    const replies = await Promise.all([request(server, ADA), request(server, ADA), request(server, ADA)]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 429, 429]);
    expect(server.mail.sent).toHaveLength(1);
  });

  it('a new code retires the old one, and only the newest works', async () => {
    const server = setup();
    server.codes = ['111111', '222222'];
    const first = await ask(server);
    server.clock.now += MINUTE;
    const second = await ask(server, ADA, first.challenge.id);
    expect(second.challenge.id).not.toBe(first.challenge.id);
    expect(second.challenge.expiresAt).toBe(server.clock.now + 10 * MINUTE);

    // The old code, entered against the new request (what the screen does): wrong, and the field stays usable.
    expect((await verify(server, second.challenge.id, first.code)).body.result).toBe('incorrect');
    // The old request itself is finished.
    expect((await verify(server, first.challenge.id, first.code)).body.result).toBe('expired');
    expect((await verify(server, second.challenge.id, second.code)).body.result).toBe('accepted');
  });

  it('a new code from another device retires the old one too', async () => {
    const server = setup();
    const first = await ask(server);
    server.clock.now += MINUTE;
    await ask(server); // no previousId: a different popup, a different device
    expect((await verify(server, first.challenge.id, first.code)).body.result).toBe('expired');
  });
});

describe('when the email cannot be sent', () => {
  it('says so, issues nothing, and can be retried at once', async () => {
    const server = setup();
    server.mail.failing = true;
    const reply = await request(server, ADA);
    expect(reply.status).toBe(502);
    expect(reply.body).toEqual({ ok: false, error: 'mail-failed' });
    expect(count(server, 'email_challenges')).toBe(0);

    // The service recovers: no minute's wait, because no code was sent.
    server.mail.failing = false;
    const { challenge, code } = await ask(server);
    expect((await verify(server, challenge.id, code)).body.result).toBe('accepted');
  });

  it('a failed resend leaves the earlier code with its time and its tries', async () => {
    const server = setup();
    const first = await ask(server);
    await verify(server, first.challenge.id, wrong(first.code)); // one try used
    server.clock.now += 3 * MINUTE;

    server.mail.failing = true;
    expect((await request(server, ADA, first.challenge.id)).status).toBe(502);
    expect(server.db.raw.prepare('SELECT state, wrong, expires_at FROM email_challenges').all()).toEqual([{ state: 'active', wrong: 1, expires_at: first.challenge.expiresAt }]);

    // Three more wrong tries are allowed (four in all), not five fresh ones.
    for (let attempt = 0; attempt < 3; attempt++) expect((await verify(server, first.challenge.id, wrong(first.code))).body.result).toBe('incorrect');
    // And the original code still signs in, before its original deadline.
    server.clock.now = first.challenge.expiresAt - 1;
    expect((await verify(server, first.challenge.id, first.code)).body.result).toBe('accepted');
  });

  it('failures do not use up the address’s daily allowance', async () => {
    const server = setup();
    server.mail.failing = true;
    for (let attempt = 0; attempt < RULES.emailCodesPerAddressPerDay + 5; attempt++) expect((await request(server, ADA, undefined, `10.0.0.${attempt}`)).status).toBe(502);
    server.mail.failing = false;
    expect((await request(server, ADA, undefined, '10.0.1.1')).status).toBe(200);
  });
});

describe('correcting the address', () => {
  it('sending to the new address retires the code sent to the old one', async () => {
    const server = setup();
    const typo = await ask(server, 'ada@exmaple.com');
    const fixed = await ask(server, ADA, typo.challenge.id); // a different address: no minute's wait
    expect(fixed.challenge.maskedEmail).toBe('a•••@example.com');
    expect(server.mail.sent.map((email) => email.to)).toEqual(['ada@exmaple.com', ADA]);
    expect((await verify(server, typo.challenge.id, typo.code)).body.result).toBe('expired');
    expect((await verify(server, fixed.challenge.id, fixed.code)).body.result).toBe('accepted');
    // The account belongs to the corrected address only.
    expect(count(server, 'identities')).toBe(1);
  });

  it('if sending to the new address fails, the first code still works for the first address', async () => {
    const server = setup();
    const first = await ask(server, ADA);
    server.mail.failing = true;
    expect((await request(server, 'ada@other.example', first.challenge.id)).status).toBe(502);
    server.mail.failing = false;
    expect((await verify(server, first.challenge.id, first.code)).body.result).toBe('accepted');
  });

  it('naming someone else’s request retires nothing unless its id is known', async () => {
    const server = setup();
    const ada = await ask(server, ADA);
    await ask(server, 'eve@example.com', 'x'.repeat(32)); // a guessed id
    expect((await verify(server, ada.challenge.id, ada.code)).body.result).toBe('accepted');
  });
});

describe('limits that protect inboxes and the daily allowance', () => {
  it('caps the codes one address can be sent in a day', async () => {
    const server = setup();
    for (let sent = 0; sent < RULES.emailCodesPerAddressPerDay; sent++) {
      expect((await request(server, ADA, undefined, `10.0.0.${sent}`)).status).toBe(200);
      server.clock.now += MINUTE;
    }
    expect((await request(server, ADA, undefined, '10.0.9.9')).status).toBe(429);
    expect(server.mail.sent).toHaveLength(RULES.emailCodesPerAddressPerDay);
    // Tomorrow is a new day.
    server.clock.now += 24 * 60 * MINUTE;
    expect((await request(server, ADA, undefined, '10.0.9.9')).status).toBe(200);
  });

  it('caps the codes one place can ask for in an hour, across addresses', async () => {
    const server = setup();
    for (let sent = 0; sent < RULES.emailCodesPerPlacePerHour; sent++) expect((await request(server, `person${sent}@example.com`, undefined, '203.0.113.7')).status).toBe(200);
    expect((await request(server, 'one.more@example.com', undefined, '203.0.113.7')).status).toBe(429);
    // Somewhere else is unaffected, and the place is stored only as a scramble.
    expect((await request(server, 'elsewhere@example.com', undefined, '203.0.113.8')).status).toBe(200);
    expect(JSON.stringify(server.db.raw.prepare('SELECT * FROM counters').all())).not.toContain('203.0.113');
  });

  it('deleting the account removes its waiting codes and its counts', async () => {
    const server = setup();
    const first = await ask(server);
    const token = (await verify(server, first.challenge.id, first.code)).body.token as string;
    server.clock.now += MINUTE;
    await ask(server); // a second code, still waiting
    await ask(server, 'grace@example.com'); // someone else's
    await server.call('DELETE', '/me', { token });
    expect(count(server, 'email_challenges')).toBe(1);
    expect(count(server, 'counters', "key LIKE 'i:%'")).toBe(1); // Grace's daily count only
    expect(count(server, 'accounts')).toBe(0);
  });

  it('only accepts POST', async () => {
    const server = setup();
    expect((await server.call('GET', '/sign-in/email/request')).status).toBe(405);
    expect((await server.call('GET', '/sign-in/email/verify')).status).toBe(405);
  });
});

describe('handing the email to Resend', () => {
  const email = { from: FROM, to: ADA, ...signInEmail('004219'), idempotencyKey: 'blob-code-abc' };

  it('sends what Resend expects, with the key in the header and nowhere else', async () => {
    const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
    const send = resendSender('re_secret_key', undefined, async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    });
    await send(email);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.headers).toEqual({ authorization: 'Bearer re_secret_key', 'content-type': 'application/json', 'user-agent': 'blob-sharing-server/1.0', 'idempotency-key': 'blob-code-abc' });
    const body = JSON.parse(calls[0]!.init.body);
    expect(body).toEqual({ from: FROM, to: [ADA], subject: 'Your Blob sign-in code', html: email.html, text: email.text });
    expect(calls[0]!.init.body).not.toContain('re_secret_key');
    expect(body.text).toContain('\n004219\n');
  });

  it.each([429, 403, 401, 500])('treats a %i answer as not sent', async (status) => {
    const send = resendSender('re_secret_key', undefined, async () => ({ ok: false, status }));
    await expect(send(email)).rejects.toThrow(String(status));
  });

  it('treats an unreachable service as not sent', async () => {
    const send = resendSender('re_secret_key', undefined, async () => {
      throw new TypeError('fetch failed');
    });
    await expect(send(email)).rejects.toThrow();
  });

  it('a stand-in address is used only on a developer’s own machine', async () => {
    const server = setup();
    server.env.MAIL_STAND_IN_URL = 'http://127.0.0.1:9/never-listening';
    const send = (host: string) =>
      handle(new Request(`http://${host}/api/v1/sign-in/email/request`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ADA }) }), server.env, { now: () => server.clock.now, sendEmail: server.mail.send });
    // With the test's own stand-in injected, the setting is irrelevant either way; what matters is the rule below.
    expect((await send('blob-api-test.example.workers.dev')).status).toBe(200);
    const source = readFileSync(fileURLToPath(new URL('../../worker/api/src/index.ts', import.meta.url)), 'utf8');
    expect(source).toContain('env.MAIL_STAND_IN_URL && isLocal(url) ? env.MAIL_STAND_IN_URL : RESEND_ENDPOINT');
  });
});

describe('the email matches the approved template', () => {
  const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../docs/email/${name}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

  it('uses docs/email/sign-in-code.html exactly', () => {
    expect(SIGN_IN_HTML).toBe(read('sign-in-code.html'));
  });

  it('uses the documented subject and plain-text body', () => {
    const readme = read('README.md');
    const section = readme.slice(readme.indexOf('## Sign-in code'), readme.indexOf('## Feedback notification'));
    expect(section).toContain(`**Subject** — ${SIGN_IN_SUBJECT}`);
    const text = /```text\n([\s\S]*?)```/.exec(section)![1]!;
    expect(SIGN_IN_TEXT).toBe(text);
  });
});
