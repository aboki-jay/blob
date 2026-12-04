# Blob sharing server

A Cloudflare Worker with a D1 database. It is what lets someone share a comment and someone else read it and reply. It is Milestone 2's server; the plan and its decisions are in [docs/MILESTONE-2.md](../../docs/MILESTONE-2.md).

**Two copies are deployed:** the real service at `https://blob.davidokunlola.com` (since 4 December 2026; see "Deploying the real service" below) and a test copy. A developer's build of the extension talks to the test copy (its address comes from `.env.local`); the build for the Chrome Web Store talks to the real service. Nobody has signed in to or shared through the real service yet.

## What it does today

Everything the extension uses is JSON under `/api/v1`. Someone signed in sends their session secret as `Authorization: Bearer <secret>`. These requests never read a cookie. The web page for recipients has its own addresses, described under "The web page" below.

| Request | What it does | Who may |
| --- | --- | --- |
| `GET /health` | Says it is up. Touches no data. | Anyone |
| `GET /me`, `PATCH /me`, `DELETE /me` | Your display name and your account's reference; change the name; delete your account and everything of yours on the server | Signed in |
| `POST /sign-in/google` | Signs in with a note from Google (`{ idToken, nonce }`) and returns a session secret, the account's name and when the session ends | Anyone Google vouches for |
| `POST /sign-in/email/request` | Emails a six-digit sign-in code to an address (`{ email, previousId? }`) and returns what the code screen needs: an id for the request, the masked address, when the code expires and when another may be asked for | Anyone |
| `POST /sign-in/email/verify` | Checks a code (`{ challengeId, code, attemptId }`). Answers `accepted` (with a session), `incorrect`, `expired` or `locked` | Anyone holding the request's id |
| `POST /sign-out` | Ends this session | Signed in |
| `POST /shares` | Shares a conversation and returns its link | Signed in |
| `GET /shares` | What you are sharing now | Signed in |
| `GET /shares/<code>` | The conversation behind a link | Signed in, with the link |
| `POST /shares/<code>/messages` | Adds a comment or reply | Signed in, with the link |
| `DELETE /shares/<code>/messages/<id>` | Removes one of your own comments (not the first comment) | Its author |
| `DELETE /shares/<code>` | Stops sharing: the link dies and the server's copy is deleted | The owner |
| `POST /test/sign-in` | A sign-in for tests. Does not exist on the real service. | See below |

Not here yet: replying from the web page (step 4), and Save to History (step 6).

## The web page

The page someone sees when they open a shared link. Its source is `web/recipient/`; `npm run build:recipient` builds it into `.output/recipient/`, which `wrangler.jsonc` names as the server's static files. **Build it before `wrangler dev` or `wrangler deploy`**: the folder does not exist until then, and what is in it is what gets uploaded.

| Request | What it does |
| --- | --- |
| `GET /t/<code>` | The page. The same for every code, with no database work, so it says nothing about a link. Sent with headers that limit it to its own files, keep it out of frames and keep the link's address from other websites. |
| `GET /auth/google` | The same page, for the return from Google. |
| `GET /`, `GET /privacy` | Blob's home page and privacy policy. Plain public pages, the same for everyone: no scripts, no cookies, no database work. Their headers allow no script and no connection at all. |
| `GET /assets/…` | The page's own files. Cloudflare serves these without running the server. |
| `GET /email/logo.png`, `banner.png`, `banner-dark.png` | The pictures in the sign-in email, which mail apps fetch from here. The files are `docs/email/assets/`, copied into `.output/recipient/email/` by the same build. Nothing of the request is used but the file's name: no cookie, no database work, no log (`src/pictures.ts`). Nothing else under `/email/` exists. |
| `POST /api/v1/web/sign-in/email/request`, `…/verify` | As for the extension, except that a successful sign-in sets a cookie and the answer carries no secret. |
| `POST /api/v1/web/sign-in/google/start` | Returns Google's address to send the browser to, and sets a ten-minute cookie holding what Google's answer must match. |
| `POST /api/v1/web/sign-in/google` | Takes Google's note (`{ idToken, state }`), checks it against that cookie, which is then used up, and signs in. |
| `GET /api/v1/web/shares/<code>` | The conversation behind a link, for whoever the cookie signs in. |
| `GET /api/v1/web/me`, `POST /api/v1/web/sign-out` | Who is signed in; sign out and remove the cookies. |

Nothing else is reachable under `/api/v1/web/`. Every request there must have come from the page itself (`fromOwnPage` in `src/web.ts`); a request another website caused is answered `403` before the cookie is looked at. The cookie is `HttpOnly` and `SameSite=Strict`, and over https it is named with the `__Host-` prefix.

Google must be told the return address: in the Google client, **Authorised redirect URIs** needs `https://<this server's address>/auth/google` for each copy of the server.

`npm run test:recipient` builds the page and runs it in Chromium against this server's request handler, with stand-ins for the database, the mail service and Google (`tests/web/recipient.spec.ts`).

Every answer that describes the signed-in person's own account (`/me` and the three sign-ins) is `account: { name, ref }`. `ref` is a stable, opaque reference to that account: a scramble of its id, the same at every sign-in, given to nobody else. The extension saves it beside each share so that a second person signing in on the same device is not shown the first one's link or controls. It is no use for signing in.

## Signing in with Google

[src/google.ts](src/google.ts). The extension opens Google's sign-in window and sends back the signed note Google gives it. The server believes the note only if all of these hold:

- Google signed it, checked against the public keys Google publishes. The keys are remembered between requests; a note naming a key not seen before causes one fresh look, at most once a minute.
- It was made for this copy of the server: its audience is `GOOGLE_CLIENT_ID`, set in `wrangler.jsonc`. The test copy and the real service each have their own, from separate Google projects, so a sign-in made for one is refused by the other. `npm run check:worker` fails if the real service is given the test copy's. The real service's is `""` until the maintainer has made it, which switches Google sign-in off there. A client id is public. There is no client secret.
- It has not expired, and it carries the one-time value (`nonce`) the extension made for this sign-in.

Then Google's account number is scrambled with `FINGERPRINT_KEY` and looked up; the first time, an account is made with the name Google gave. The note itself is not stored. Without `GOOGLE_CLIENT_ID`, or with it empty, the request does not exist (404). Without `FINGERPRINT_KEY` it refuses everyone, rather than scramble real identities with a stand-in key.

## Signing in with an emailed code

For people without a Google account. [src/mail.ts](src/mail.ts) sends the email through [Resend](https://resend.com); the rules are in [src/store.ts](src/store.ts), each decided and recorded in one indivisible step.

- **The email** is the approved one in [docs/email/](../../docs/email/README.md): its subject, its HTML and its plain text, with the code filled in as six characters so a leading zero survives. The server's copy is in `src/email-template.ts`; a test fails if the two ever differ.
- **A code** lasts 10 minutes and is retired by the fifth wrong try. One code a minute for an address. A new code that is sent successfully retires the one before it; if the email cannot be sent, nothing changes and the earlier code keeps the time and tries it had left. A code for one address can never sign in another.
- **A try is named by the browser** (`attemptId`). Asking again with the same name, after a lost connection, gets the answer decided the first time and is counted once. For an accepted try that means a session is issued again, and the earlier one, which nobody received, is ended; this is honoured until two minutes past the code's deadline.
- **Never "sent" when it was not.** If Resend refuses or cannot be reached the answer is `502 mail-failed`, the half-made code is removed, and the try does not count against the address.
- **Two caps beyond the agreed rules**, so that nobody's inbox can be flooded through Blob and one place cannot use up the day's emails for everyone: 10 codes a day for an address, and 20 an hour from one internet address.
- **What is stored**: a keyed scramble of the address, a keyed scramble of the code tied to that one request, and a keyed scramble of the internet address in a counter. None can be read back. Code rows are deleted an hour after their deadline, the counter after two hours.
- **The account** made on first sign-in is named "Blob user", never anything taken from the address. An address and a Google account are separate Blob accounts even if they belong to the same person.

Settings:

| Name | Where | What |
| --- | --- | --- |
| `OTP_FROM` | `wrangler.jsonc` (not secret) | Who the email is from: `Blob <no-reply@auth.davidokunlola.com>`. The domain must be verified in Resend. |
| `RESEND_API_KEY` | A secret: `npx wrangler secret put RESEND_API_KEY --env test` | Resend's sending key. Read only inside the Worker, in `src/index.ts`, and never logged. `npm run check:worker` fails if it is written in the configuration. |
| `MAIL_STAND_IN_URL` | `.dev.vars` on a developer's machine only | Hands emails to a local stand-in instead of Resend. The server ignores it unless it was reached at localhost. |

Without `RESEND_API_KEY` or `OTP_FROM` the two requests do not exist (404) and the extension reports that it could not send a code.

Resend's free plan, read on 1 December 2026: 3,000 emails a month, 100 a day (counted by the UTC day), and it keeps each email, content included, for 30 days. When a limit is reached Resend answers 429 and Blob reports a failed send. Resend rejects requests with no `User-Agent`, which a Worker does not send by itself, so `src/mail.ts` sets one.

To try it on your own machine, with no real email:

```bash
cd worker/api
cp .dev.vars.example .dev.vars
npm run build:recipient        # the web page; wrangler needs its folder to exist
npx wrangler d1 migrations apply blob-test --local --env test
npx wrangler dev --env test --port 8787
# in another terminal, from the repository root:
npm run test:email -- --url http://127.0.0.1:8787
```

`npm run test:share -- --url http://127.0.0.1:8787` runs the extension's own sharing code against the same local server: share, a lost answer, Stop sharing, Share again, Change name, and a second person on the device (`tests/local/share-local.test.ts`). It deletes the accounts it makes. It cannot move the clock, so the moment of expiry is covered by the unit tests instead.

`npm run test:email` is the mail stand-in and the test in one: it receives the emails the local server sends, reads the code from each, and walks through asking, entering, retrying, locking out, a failed delivery and a corrected address.

## The rules, and where they live

- **Rules are in the database statements** ([src/store.ts](src/store.ts)), in the same step as the reads and writes they guard. A reply is checked (still shared? before the deadline? within your limits? room left?) and written as one indivisible step, so it cannot land in a conversation that stopped being shared a moment earlier, however many people are acting at once.
- **A retry never repeats.** Ids for conversations and comments are made on the device and sent with the request. Sending the same one again succeeds without doing it twice.
- **A dead link looks like no link.** An ended, expired, mistyped or made-up link all get the same answer, `410 gone`.
- **Firm limits** per person, counted in the database: 30 replies a minute, 1,000 a day, 30 new shares a day, 20 sign-ins an hour.
- **Deadlines** are checked on every read and reply. A timer every 15 minutes then deletes what has run out.
- **Everything is checked again** on arrival ([src/validate.ts](src/validate.ts)), with the same code the extension uses, and stored as plain text.
- **When the database cannot answer**, the server says `503 busy` and nothing else.

What is kept, and what is not, is in [the plan](../../docs/MILESTONE-2.md#what-the-server-keeps). In short: shared conversations, a random id and a display name per account, and scrambled fingerprints for sign-ins and sessions.

## The test-only sign-in

Tests need accounts without Google. `POST /api/v1/test/sign-in` provides them, and is fenced three ways:

1. It only works when the setting `TEST_SIGN_IN` is exactly `on`.
2. The server refuses it at the real service's address whatever that setting says, and anywhere that is not a developer's machine or the test copy (`blob-api-test.…`).
3. `npm run check:worker` fails if the configuration sets it for the real service.

Otherwise it answers `404`, as if it were not there.

## Running it on your own machine

No Cloudflare account is needed for this.

```bash
npm run build:recipient        # the web page; wrangler needs its folder to exist
cd worker/api
npx wrangler d1 migrations apply blob-test --local --env test
npx wrangler dev --env test --port 8787
```

Then, from the repository root, the 150-person load test:

```bash
npm run test:load -- --url http://127.0.0.1:8787
```

## The load test

The scenario is the one agreed in the plan: 150 people open a shared conversation within ten seconds and one in five replies; then all 150 read and reply, one action every ten seconds, for two minutes. It passes only if no request fails and no reply is lost or doubled. One reply in ten is deliberately sent twice.

| Where | Command | What it shows |
| --- | --- | --- |
| In the unit tests, on every change | `npm test` | Blob's own code is correct under load, and no request needs more database work than Cloudflare's free plan allows |
| Against a local server | `npm run test:load -- --url http://127.0.0.1:8787` | The same, on Cloudflare's real runtime and database engine |
| Against the test copy on Cloudflare | `npm run test:load -- --url https://blob-api-test.<you>.workers.dev --real-time --judge-time` | Real response times; also requires 95 in 100 responses within one second |

Only the last one says anything about Cloudflare's capacity. Never point the load test at the real service; it would stop at the sign-in anyway.

When it is over, the 150 people it made delete their accounts, so the server it ran against is left empty. Results so far are in [docs/MILESTONE-2.md](../../docs/MILESTONE-2.md), "Load test results so far".

## The walk-through of every request

```bash
npm run test:smoke -- --url https://blob-api-test.<you>.workers.dev
```

Two test people share, read, reply, retry, delete, stop sharing, sign out and delete their accounts, once each, and every answer is checked. It takes under a minute and leaves nothing behind.

It exists because Cloudflare's database is not quite plain SQLite. The first deploy of the test copy failed at deleting an account: **D1 refuses a `LIKE` or `GLOB` pattern longer than 50 bytes**, and neither the stand-in database in the unit tests nor `wrangler dev` does. The server's statements now use neither (match a prefix with a range, as `keysOf` in `src/store.ts` does), and the stand-in refuses both. Run the walk-through after every deploy of the test copy, before the load test.

## Deploying the test copy (maintainer)

Done once, on 28 November 2026: the test database `blob-test` exists (its id is in `wrangler.jsonc`, under `env` > `test`) and the test copy `blob-api-test` is deployed at its own `workers.dev` address. That address includes the Cloudflare account's name, so it is not written in this repository; `npx wrangler deploy --env test` prints it.

After a change to the server, from `worker/api`, signed in with `npx wrangler login`:

```bash
npm run build:recipient                                           # the web page is uploaded with the server
npx wrangler d1 migrations apply blob-test --remote --env test   # only if a migration was added
npx wrangler deploy --env test
```

Then the walk-through and the load test above. Wrangler warns that `PUBLIC_ORIGIN` is not copied to the test copy; that is intended, so the test copy makes links at its own address.

For email sign-in the test copy also needs the second migration and Resend's key. In this order:

```bash
npx wrangler d1 migrations apply blob-test --remote --env test   # adds the two tables for emailed codes
npx wrangler secret put RESEND_API_KEY --env test                # paste the key when asked; it is not shown or stored here
npx wrangler deploy --env test
```

The test copy has a `FINGERPRINT_KEY`, made at random on 28 November 2026 and sent straight to Cloudflare; nobody has seen it and it is written nowhere. Replacing it would make the test copy forget who everyone is, which for a test copy is harmless. The real service needs its own before anyone can sign in:

```bash
npx wrangler secret put FINGERPRINT_KEY
```

For the key, type any long random text. It is what sign-in identities are scrambled with, and it must never be written into the repository.

## Deploying the real service (maintainer)

**First done on 4 December 2026**; [docs/STATUS.md](../../docs/STATUS.md) says what was checked. The real service is the settings at the top of `wrangler.jsonc`: the Worker `blob-api`, the database `blob`, the address `blob.davidokunlola.com`, the production Google client, and no stored logs. **Steps 1, 2 and 5 below were once only and are done; a later deploy is steps 3 and 4.**

Before the first deploy that address belonged to the small Worker in `worker/email-assets/`, which served the sign-in email's pictures and answered "Not found" to everything else. The real service serves those pictures itself (`/email/`, above), so it took the address over and the small Worker was deleted.

The address is written twice in `wrangler.jsonc`, and both are needed: the custom domain makes it exist, and the rule for `blob.davidokunlola.com/*` makes this Worker answer it rather than the maintainer's portfolio website, which has a catch-all rule for every address under `davidokunlola.com`. With the second one missing, the portfolio's "Page not found" answered here; `npm run check:worker` now requires both.

In this order, each from the top folder of the repository, waiting for one to finish before starting the next:

```powershell
# 1. Once: the database and its tables. Done on 4 December 2026.
npx wrangler d1 create blob
npx wrangler d1 migrations apply blob --remote --config worker/api/wrangler.jsonc

# 2. Once: the two secrets. Each asks for the value; paste it and press Enter. Neither is shown or stored here.
npx wrangler secret put FINGERPRINT_KEY --config worker/api/wrangler.jsonc
npx wrangler secret put RESEND_API_KEY --config worker/api/wrangler.jsonc

# 3. Every deploy: the checks, then the page and the pictures.
npm run check
npm run build:recipient

# 4. Deploy. The first time, Wrangler says the address is already used by
#    "blob-email-assets" and asks whether to point it at this Worker: answer y.
npx wrangler deploy --config worker/api/wrangler.jsonc

# 5. Once, after step 4: delete the small Worker, whose own rule for the address
#    kept answering in front of the real service. Done on 4 December 2026.
npx wrangler delete --config worker/email-assets/wrangler.jsonc
```

- **`FINGERPRINT_KEY`** is any long random text, made once and never changed: it is what sign-in identities are scrambled with, and replacing it makes the service forget who everyone is. Putting a secret on a Worker that has never been deployed makes Wrangler offer to create the Worker first; answer yes.
- **Never pass `--env test` in steps 2 to 5**, and never deploy `worker/email-assets` again: its settings would take the address back.
- Wrangler warns that several environments are defined and none was named. With none named it uses the real service, which is what these steps mean.
- **Afterwards, check:** `https://blob.davidokunlola.com/` shows the home page, `/privacy` the policy, `/email/banner.png` the banner, and `/api/v1/health` says `{"ok":true}`. `npm run test:smoke` and `npm run test:load` are for a developer's machine and the test copy only; do not point them at the real service.
- The store build of the extension (`npm run zip:store`) already names this address and this service's Google client.

## Tests

`npm test` covers the rules ([tests/unit/api.test.ts](../../tests/unit/api.test.ts)) and the load test ([tests/unit/api-load.test.ts](../../tests/unit/api-load.test.ts)) against the real request handler and the real statements, with a stand-in database built on SQLite, which is what D1 is. A further test breaks the server on purpose and checks the load test notices.
