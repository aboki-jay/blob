// Tries signing in by emailed code against a sharing server running on this
// machine, with a local mail stand-in in place of Resend. No real email is sent.
//
//   In worker/api, once:   copy .dev.vars.example to .dev.vars
//                          npx wrangler d1 migrations apply blob-test --local --env test
//   In worker/api:         npx wrangler dev --env test --port 8787
//   In the repository:     npm run test:email -- --url http://127.0.0.1:8787
//
// This script is the mail stand-in: it listens on 127.0.0.1:8789, where
// .dev.vars tells the local server to hand its emails, keeps each one, and
// reads the code from it as a person would. The server only honours that
// setting when it is reached at localhost, so this cannot be pointed at a
// deployed copy: there the real Resend is used and this script sees no email.
//
// Why it exists: the unit tests run the server's code against a stand-in
// database. This runs it on Cloudflare's own runtime and database engine.
import { createServer } from 'node:http';

const args = process.argv.slice(2);
const base = args[args.indexOf('--url') + 1]?.replace(/\/+$/, '');
if (!args.includes('--url') || !base || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error('Give a server on this machine: --url http://127.0.0.1:8787');
  process.exit(2);
}

interface Kept {
  to: string;
  subject: string;
  text: string;
  html: string;
  from: string;
  headers: Record<string, string | string[] | undefined>;
}
const inbox: Kept[] = [];
let refuse = false;

const standIn = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    if (refuse) {
      response.writeHead(503, { 'content-type': 'application/json' }).end('{"name":"application_error"}');
      return;
    }
    const email = JSON.parse(body);
    inbox.push({ to: email.to[0], subject: email.subject, text: email.text, html: email.html, from: email.from, headers: request.headers });
    response.writeHead(200, { 'content-type': 'application/json' }).end('{"id":"stand-in"}');
  });
});
await new Promise<void>((resolve) => standIn.listen(8789, '127.0.0.1', resolve));

let failed = 0;
function check(what: string, passed: boolean, detail?: unknown) {
  console.log(`${passed ? '  ok  ' : '  FAIL'} ${what}${passed || detail === undefined ? '' : `  -> ${JSON.stringify(detail).slice(0, 220)}`}`);
  if (!passed) failed++;
}
async function call(method: string, path: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = { 'user-agent': 'blob-email-smoke' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${base}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return { status: response.status, body: { ok: false, error: `not JSON: ${text.slice(0, 80)}` } };
  }
}
const run = crypto.randomUUID().slice(0, 8);
const address = (name: string) => `${name}.${run}@example.com`;
const codeIn = (email: Kept | undefined) => /\n([0-9]{6})\n/.exec(email?.text ?? '')?.[1] ?? '';
const wrong = (code: string) => (code === '111111' ? '222222' : '111111');
const request = (email: string, previousId?: string) => call('POST', '/sign-in/email/request', { email, previousId });
const verify = (challengeId: string, code: string, attemptId: string = crypto.randomUUID()) => call('POST', '/sign-in/email/verify', { challengeId, code, attemptId });

console.log(`Signing in by emailed code at ${base}, with the mail stand-in on 127.0.0.1:8789`);

const up = await call('GET', '/health').catch(() => ({ status: 0, body: {} }));
if (up.status !== 200) {
  console.error('No server answered. Start it first: in worker/api, npx wrangler dev --env test --port 8787');
  process.exit(2);
}

/* ----- Asking for a code ----- */
const ada = address('Ada');
const asked = await request(ada);
check('asking for a code is accepted', asked.status === 200 && typeof asked.body.challenge?.id === 'string', asked);
if (asked.status === 404) {
  console.log('The server has no email sign-in. Is worker/api/.dev.vars in place (see .dev.vars.example)?');
  process.exit(1);
}
const first = asked.body.challenge;
check('the screen is told the masked address and the deadlines', first?.maskedEmail === `A•••@example.com` && first.expiresAt - first.resendAt === 9 * 60_000, first);
check('one email reached the stand-in', inbox.length === 1, inbox.length);
const email = inbox[0];
check('it went to the address asked for, from the configured sender', email?.to === ada && /^Blob <no-reply@/.test(email?.from ?? ''), { to: email?.to, from: email?.from });
check('subject and plain text are the approved ones', email?.subject === 'Your Blob sign-in code' && /^Verify your Blob sign-in\n\nWe received a request to sign in to Blob with the following code\. Enter it in Blob where you started signing in\.\n\n[0-9]{6}\n\nIf you didn’t try to sign in to Blob, you can ignore this email\. The code stays active for 10 minutes\.\n$/.test(email?.text ?? ''), email?.text);
check('the HTML has no links, and fetches only Blob’s own three pictures', !/href/i.test(email?.html ?? '') && [...new Set((email?.html ?? '').match(/https?:\/\/[^"' )>]+/g))].every((address) => /^https:\/\/blob\.davidokunlola\.com\/email\/(logo|banner|banner-dark)\.png$/.test(address)));
const code = codeIn(email);
check('the HTML carries the same six characters, once', code.length === 6 && email!.html.split(code).length === 2 && !email!.html.includes('{{{'));
check('the request to the email service is well formed', email?.headers.authorization?.toString().startsWith('Bearer ') === true && Boolean(email?.headers['user-agent']) && email?.headers['idempotency-key'] === `blob-code-${first.id}`, {
  agent: email?.headers['user-agent'],
  key: email?.headers['idempotency-key'],
});
check('a second request inside the minute is refused, and sends nothing', (await request(ada)).status === 429 && inbox.length === 1);

/* ----- Entering it ----- */
check('a wrong code is refused', (await verify(first.id, wrong(code))).body.result === 'incorrect');
const lost = crypto.randomUUID();
const once = await verify(first.id, wrong(code), lost);
const twice = await verify(first.id, wrong(code), lost);
check('the same wrong try, sent again, gets the same answer', once.body.result === 'incorrect' && twice.body.result === 'incorrect');
const attempt = crypto.randomUUID();
const accepted = await verify(first.id, code, attempt);
check('the right code signs in', accepted.body.result === 'accepted' && typeof accepted.body.token === 'string', accepted);
check('the session works', (await call('GET', '/me', undefined, accepted.body.token)).body.account?.name === 'Blob user');
const again = await verify(first.id, code, attempt);
check('the same accepted try, sent again, signs in again', again.body.result === 'accepted' && again.body.token !== accepted.body.token, again);
check('and the earlier session, which nobody would have received, is ended', (await call('GET', '/me', undefined, accepted.body.token)).status === 401);
check('a new try with the used code is refused', (await verify(first.id, code)).body.result === 'expired');
const session = again.body.token as string;

/* ----- Five wrong tries ----- */
const graceAsked = await request(address('grace'));
const graceCode = codeIn(inbox.at(-1));
const results: string[] = [];
for (let tries = 0; tries < 5; tries++) results.push((await verify(graceAsked.body.challenge.id, wrong(graceCode))).body.result);
check('the fifth wrong code locks it', results.join() === 'incorrect,incorrect,incorrect,incorrect,locked', results);
check('after that even the right code is refused', (await verify(graceAsked.body.challenge.id, graceCode)).body.result === 'locked');

/* ----- When the email cannot be sent ----- */
refuse = true;
const sentBefore = inbox.length;
const down = await request(address('heidi'));
check('a delivery failure is reported as one', down.status === 502 && down.body.error === 'mail-failed', down);
refuse = false;
const retried = await request(address('heidi'));
check('and can be retried at once, because nothing was sent', retried.status === 200 && inbox.length === sentBefore + 1, retried);

/* ----- A corrected address ----- */
const typo = await request(address('ivan.typo'));
const typoCode = codeIn(inbox.at(-1));
const fixed = await request(address('ivan'), typo.body.challenge.id);
check('correcting the address sends to the new one', fixed.status === 200 && inbox.at(-1)?.to === address('ivan'));
check('and the code sent to the old one stops working', (await verify(typo.body.challenge.id, typoCode)).body.result === 'expired');
check('the new one works', (await verify(fixed.body.challenge.id, codeIn(inbox.at(-1)))).body.result === 'accepted');

/* ----- Things that are not addresses or codes ----- */
check('a list of addresses is refused', (await request(`${ada}, eve@example.com`)).status === 400);
check('a malformed code is refused outright', (await verify(first.id, '12345')).status === 400);
check('a made-up request looks like one that ran out', (await verify('x'.repeat(32), '123456')).body.result === 'expired');

// Leave nothing behind but the short-lived code rows, which the timer clears.
check('clean up: the account made here is deleted', (await call('DELETE', '/me', undefined, session)).status === 200);

standIn.close();
console.log(failed ? `FAILED: ${failed} step${failed === 1 ? '' : 's'} went wrong.` : 'PASSED: signing in by emailed code works on this server.');
process.exit(failed ? 1 : 0);
