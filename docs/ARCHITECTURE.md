# Architecture

How Blob is put together. The extension is one project: Chrome Manifest V3, built with WXT, React and TypeScript. As released it has no backend: everything below up to "Sharing server" describes the local guest experience from Milestone 1.

Milestone 2 adds a sharing server. Its first step is built and described under "Sharing server" at the end; the extension does not use it yet.

## The parts

| Part | Files | What it does |
| --- | --- | --- |
| Toolbar popup | `entrypoints/popup/` | Turns Blob on for the current tab, asks for or gives up lasting access to a website, and explains pages Chrome will not let Blob run on. |
| Background service worker | `entrypoints/background.ts`, `lib/handler.ts`, `lib/sites.ts` | The only part that writes storage. Validates every request. Registers or removes the overlay script as site access changes. |
| Overlay | `entrypoints/overlay.ts`, `overlay/` | The Blob button, pins, composer and drawer drawn on the page. |
| Storage layer | `lib/storage/store.ts` | Typed access to `chrome.storage.local`. |
| Page identity | `lib/page.ts` | Decides which page a conversation belongs to and produces a safe URL. |
| Anchoring | `lib/anchor/` | Describes the chosen element and finds it again. |

Chrome can stop the background worker at any moment, so it keeps nothing in memory. Every request reads storage afresh.

## How Blob reaches a page

The overlay script is deliberately **not** a manifest content script. It gets onto a page in one of two ways, both started by the person:

1. **This tab, for now.** Clicking the toolbar button gives Chrome's `activeTab` access to that tab. The popup's "Use Blob on this page" asks the background to inject the overlay. Access ends when the tab reloads or navigates.
2. **Always on this website.** "Always show on example.com" requests the optional host permission for that one website. When Chrome reports it was granted, the background registers the overlay script for that website (`chrome.scripting.registerContentScripts`) so it loads on later visits.

Chrome's permission list is the source of truth. `syncSites` copies it to the registered script and to a stored list; it runs on install, on browser start, and whenever a permission is added or removed, whether from the popup or from Chrome's own settings. An overlay that sees its website leave the stored list removes itself from the page straight away. Saved comments are never touched by any of this.

If Chrome refuses the permission, the popup says so and Blob stays usable on the current tab only. If Chrome refuses injection, the popup shows the reason; nothing is drawn on the page.

The generated manifest asks for `activeTab`, `scripting`, `storage` and `identity` (which opens Google's sign-in window and nothing else), plus optional host permissions. It also carries a public `key`, which fixes the extension's ID. `npm run check:manifest` fails the build if anything broader appears or the ID changes.

One line lets a web page send the extension a message: `externally_connectable`, listing exactly one address, Blob's own page for recipients on the sharing server the copy was built for (`lib/connect.ts`, from `WXT_API_URL`). It is there for "Open on the page" (Milestone 2, step 5). **Nothing listens yet**: the extension has no `onMessageExternal` handler, so a message from that page goes nowhere. The line is left out entirely when there is no sharing server, when its address is not `https` (a developer's own machine), and in the browser-test build. It is not a permission, shows no warning when installing, and gives that page no access to comments or to any website; what it does allow is for that one page to tell whether Blob is installed. The manifest check accepts the line only when it names that one address and nothing else, and fails if a build for a sharing server lacks it.

## Storage model

Everything is in extension-owned `chrome.storage.local`, under these keys:

| Key | Contents |
| --- | --- |
| `blob:data` | `{ version, threads, pages }`. A thread is one conversation: its page, pin number, status, anchor (and, when it is pinned to several elements, the other anchors) and messages (the first message is the comment, the rest are replies). A message can carry the guest's reactions, from a fixed list of six, and, if someone else wrote it, their name. A thread that has been shared carries where that stands (see "Sharing a conversation"). |
| `blob:drafts` | Unsent text, keyed by `new:<page>` or `reply:<thread>`. |
| `blob:settings` | Welcome screen dismissal, Blob position and drawer appearance (Light, Dark or System). |
| `blob:sites` | Websites with lasting access, mirrored from Chrome. |
| `blob:account` | Only when signed in: the display name, when the sign-in ends, and the server's opaque reference for the account. |
| `blob:pending-email` | Not in saved storage at all: in `chrome.storage.session` (the browser's memory), while an emailed sign-in code is waiting to be typed. The request and the address; never the digits. |
| `blob:session` | Only when signed in: the session's secret. Read by the background alone; the page's copy of Blob reads every key above and never this one. |

- **Versioned.** `blob:data` carries schema version 5. Version 2 added reactions. Version 3 adds appearance to the separate settings record, with Light as the default for existing installs. Version 4 lets a thread carry its sharing state and a message its author; older conversations need no change. Version 5 lets a thread be pinned to several elements (`more`, beside `anchor`); older conversations are pinned to one and need no change. `migrate()` upgrades older data step by step. Data written by a *newer* Blob is never overwritten: the store refuses and the UI explains.
- **One writer.** The overlay and popup never write. They send a request; the background validates it and performs it.
- **No lost updates.** The store runs writes one after another, each as read, change, write. Two tabs saving at once both succeed.
- **Honest failures.** If a write fails, the request fails, and the UI keeps the text and offers Try again.
- **Safe retries.** The UI creates the conversation id and message id before the first attempt and reuses them on retry. Creating or replying with an id that already exists changes nothing, so a retry cannot duplicate.
- **Live views.** Every open overlay listens for storage changes and re-renders.

Timestamps are ISO 8601 strings. `updatedAt` is the time of the latest comment, reply, resolve or reopen. A reaction does not change it. Every list sorts by `updatedAt`, newest first, then creation time, then id.

## Page identity

A conversation belongs to a page, identified by a key built from the address. The address is kept as it is, with only these removed:

- `user:password@` credentials.
- Query parameters that carry secrets or sessions (`token`, `access_token`, `api_key`, `session`, `sid`, `jsessionid`, signed-URL parameters and similar), in the query and in hash routes.
- `code` and `state` when both are present (a sign-in redirect). `code` alone is kept.
- Tracking parameters (`utm_*`, `fbclid`, `gclid` and similar).
- `;jsessionid=...` path parameters.
- A hash that is a plain anchor (`#pricing`) or carries key=value pairs. A hash route (`#/inbox`) is kept, because many apps use it to identify the page.

For the key only, parameter order and a trailing slash are ignored. The saved URL is the same sanitised address, kept in its original parameter order so it opens correctly. Different ports are different websites.

The full list is in `lib/page.ts` and is covered by `tests/unit/page.test.ts`.

## Anchoring

When an element is chosen, Blob records: a CSS path (a stable `id` where there is one, otherwise tag and position), the tag, up to 80 characters of its text, the nearest heading above it, a few attributes (`role`, `type`, `name`, `alt`, `aria-label`, test id, and a link's path without its query), up to three class names, and where inside the element the pin sits as fractions of its width and height. Ids and class names that look machine-generated are ignored.

For form controls and editable regions, no text is recorded at all.

To find it again:

1. Try the CSS path. Accept the result only if the recorded details still agree, including the heading. This stops a pin landing on a look-alike after a list is reordered.
2. Otherwise search the page for an element of the same tag that matches almost perfectly. One clear winner is accepted. Among identical candidates, the recorded heading decides.
3. If nothing matches, or several match and nothing tells them apart, the anchor is **unavailable**.

Unavailable is a normal state: the conversation stays, the drawer says "Location unavailable", and **Choose a new location** lets the person pick a replacement element. Reattaching updates the same conversation; it never creates a second one.

### Several elements at once

Pressing and dragging while choosing draws a box. `elementsInBox` (in `lib/anchor/`) returns what the box holds, reading positions only:

- Only elements wholly inside the box count; one the box merely touches is left out.
- The outermost wins: a card inside the box is taken as the card, not as the card plus its title and button.
- A box that holds exactly one plain container (a row of cards, a list) takes what is inside the container instead, because that is what was dragged over. A button, a link or a container with words of its own stays whole.
- Blob's own UI, hidden elements and elements with no size never count. At most 12 are taken (`LIMITS.anchors`), in page order.

Each chosen element is described exactly as a single one is. The conversation saves the first as `anchor` and the rest as `more`, and each is found again on its own, by the same rules. The pin is drawn on the first element that can be found. If only some are found, the conversation is still on the page and the drawer says how many are missing ("1 of 3 locations unavailable"); if none are, it is "Location unavailable" as for a single element. **Choose a new location** replaces the whole set, with a click or a new box. Every element of the set is outlined while the comment is open.

A click still chooses one element, as before. The keyboard route (Tab, then Enter) chooses one element; dragging has no keyboard equivalent. A drag needs a mouse or pen: with a finger the page scrolls.

Pins are drawn from the element's current box on every scroll, resize and layout change (once per animation frame). Elements are searched for again when the page's structure changes (at most a few times a second).

## The overlay on the page

- One custom element, `<blob-overlay>`, appended to `<html>`, with a Shadow Root for style isolation. Styles are attached as a constructed stylesheet. Sizes are in px because `rem` would follow the website.
- This is styling isolation, not a security boundary. Scripts on the page can reach into the Shadow Root.
- Inter and Geist are bundled in the script and given to the browser as bytes under private family names, so no font files are exposed to websites and no request is made.
- While choosing an element, a transparent layer covers the page and takes every click, so nothing on the page is activated. A press on it never starts a text selection on the page, and a drag is followed to its end even over Blob's own controls. After a drag the layer stays until the browser has finished with the press, so no part of it lands on the page.
- Typing inside Blob does not reach the website's keyboard shortcuts.
- Single-page apps: the page layer is keyed by page identity, so moving to another route discards pins, composer and selection and starts clean.
- Injecting twice does nothing. A copy left by an older version of the extension removes itself when a new one arrives.
- On unmount the element, all listeners and observers, and the fonts are removed.

## Feedback relay

The only server-side piece, and the only request Blob makes with someone's words in it. It is optional and separate from commenting.

- The feedback form sends `feedback/send` (rating and text) to the background, like any other request. The background posts it, with Blob's version number, to `FEEDBACK_ENDPOINT` (`lib/feedback.ts`). The overlay never calls the network itself.
- The endpoint is the Worker in `worker/feedback/`, served at `blob-feedback.davidokunlola.com`. It validates the input again, limits each sender to a few messages a minute, and emails the feedback to the maintainer through Cloudflare Email Sending. The recipient is a Worker secret. It stores nothing.
- No host permission is needed: the Worker allows requests from any origin, and no cookies or credentials are sent.
- With `FEEDBACK_ENDPOINT` empty, the background reports feedback as unavailable, Submit stays off, and the form offers an email link.
- Browser tests use a stand-in relay on the fixture server, so no test sends real feedback.

## Signing in

Milestone 2, step 2. Optional; a guest's comments are untouched by it, and signing in uploads nothing.

- **Where it runs.** In the background (`lib/account.ts`, wired up in `entrypoints/background.ts`). The popup and the overlay only ask for it with `account/sign-in`, `account/sign-out` and `account/status`. It cannot run in the popup, which closes as soon as Google's window takes focus.
- **What happens.** `chrome.identity.launchWebAuthFlow` opens Google's sign-in window asking for `openid profile`: who this is, and nothing else. Google returns a signed note to `https://<extension id>.chromiumapp.org/`, an address only this extension receives. The background posts the note to the sharing server, which checks it (`worker/api/src/google.ts`) and answers with a session secret, the account's name and an expiry. No client secret exists anywhere.
- **The fixed ID.** That return address contains the extension's ID, so `wxt.config.ts` puts a public key in the manifest to keep the ID the same wherever Blob is loaded.
- **Which server, and which Google client.** `WXT_API_URL` and `WXT_GOOGLE_CLIENT_ID`, read at build time (see `.env.example`). With either missing, signing in reports itself unavailable, the buttons are shown switched off, and no request is made. The test copy and the real service each have their own Google client, in separate Google projects, and each server believes only sign-ins made for its own; a build must name the client of the server it uses.
- **The build for the Chrome Web Store** (`npm run build:store`) leaves the manifest `key` out, since the store assigns the ID, and takes both settings from the real service's own configuration in `worker/api/wrangler.jsonc` rather than from `.env` files, so nothing of the test copy can reach a public download. `npm run check:store` checks the built files for exactly that.
- **Failure.** Closing Google's window is not an error. Anything else is "Couldn’t sign in. Try again." and the person stays a guest. A sign-in past its expiry is dropped quietly the next time anything asks.
- **Signing out** forgets the session on the device first, then tells the server. If the server cannot be reached the device is still signed out.

### By emailed code

For people without a Google account, in the popup only.

- **The screens** are `entrypoints/popup/auth/EmailAuth.tsx`. `Popup.tsx` gives them an `EmailService` whose three calls are requests to the background: `auth/email-request`, `auth/email-resend` and `auth/email-verify`. The handler refuses all three from anywhere but the popup, so the copy of Blob inside a web page can neither send emails nor learn an address.
- **The background** (`lib/account.ts`) passes them to the sharing server. On an accepted code it saves the session exactly as Google sign-in does and answers the popup with the outcome alone; the popup then asks who is signed in rather than assuming.
- **What is remembered while waiting**: the request (its id, the masked address, the two deadlines, whether it is locked) and the address, in `chrome.storage.session`. That is the browser's memory: it outlives the popup and the background being stopped, is never written to disk, cannot be read from web pages, and is emptied when the browser closes. `account/status` hands it to the popup, and only to the popup, so reopening carries on where it left off.
- **The digits** go from the popup through the background to the server. They are not stored on the device and not logged anywhere.
- **Retries.** The popup names each try. If the connection drops it sends the same name again and the server answers as it did the first time.

## Sharing a conversation

Milestone 2, step 3. The share panel in the drawer (`overlay/share.tsx`) is connected to the sharing server through the background.

- **Where it runs.** In the background (`lib/share.ts`). The drawer asks with four validated requests: `share/create`, `share/stop`, `share/refresh` and `account/rename`. `overlay/sharing.ts` turns what is saved into the panel's `ShareRecord` and supplies its `ShareActions`. The session's secret never leaves the background.
- **What is uploaded,** and only by `share/create`: the messages nobody else wrote, the page's sanitised address and title, and the anchor. For a conversation pinned to several elements that is the first element's description only, under a label that says there are more (`Button “Explore” and 2 more`); the others stay on the device, and the server and the recipients' page are unchanged. Other people's earlier replies go only when the owner opts in, marked as carried over under their names.
- **What is saved.** `thread.share` is `pending` (an upload was started; holds the id it will have), `active` (the server's link and deadline) or `ended`. Each names its owner by the account's reference, an opaque value the server gives each person for their own account, the same at every sign-in.
- **Never a second share by accident.** `pending` is written before the upload is sent. If the answer is lost, the next attempt or the next refresh asks the server which shares exist and carries on from that: found means shared, not found means not. A second press while one is in flight joins it. The server treats a repeated id as the same share.
- **Rejected or uncertain.** "Nothing was uploaded" is said only when the server refused or the request was never sent. No answer, or a "busy", is "could not be confirmed", and the `pending` note stays until the server has been asked.
- **Ending.** The deadline is the server's. The drawer treats a link past its deadline as ended at once, and a refresh confirms it. Stop sharing is `DELETE` on the link; only a confirmed stop is shown as stopped.
- **Refresh** runs when a conversation is opened in the drawer, when the drawer reopens, and after sharing or renaming. It asks who is signed in (name and reference), settles any `pending` note, and for an active share brings in other people's replies, follows their name changes and removes replies they took back. It never changes the owner's own messages and uploads nothing. What the server sends is checked like any other outside input.
- **Other people on the device.** A share belonging to a different account, or looked at while signed out, shows as a local conversation with no link and no controls, and cannot be shared over while it is active.
- **Not built.** Replies written in the drawer after sharing stay on the device. Deleting a shared conversation locally does not stop its link. Both are waiting on a decision (see docs/STATUS.md).

How it is tested: `tests/unit/share-flow.test.ts` runs this code against the server's real request handler on a controlled clock; the "sharing:" browser tests drive the real panel against the same handler; `npm run test:share` runs it over HTTP against a Worker on the developer's machine.

## Sharing server

Milestone 2, step 1. In `worker/api/`: a Cloudflare Worker with a D1 database (which is SQLite). **Built and tested. Only a test copy is deployed; the extension uses it for signing in and for sharing from the drawer.** Its requests are listed in [worker/api/README.md](../worker/api/README.md); the decisions behind it are in [MILESTONE-2.md](MILESTONE-2.md).

- **Who someone is.** A session secret sent with each request. The database holds only a scramble of it, and a keyed scramble of the sign-in identity (Google's account number, later an email address), never the identity itself. People sign in with Google (see "Signing in"). Tests have a test-only sign-in that the real service cannot have.
- **Where the rules are.** In the database statements themselves (`src/store.ts`). Each action is one batch, which D1 runs as a single all-or-nothing step with nothing else in between. A reply is checked and written in the same step: is the conversation still shared, is it before the deadline, is this person within their limits, is there room. So the rules hold however many people act at the same moment, and there is no gap between checking and writing for anything to slip through.
- **Retries.** As on the device, ids for conversations and comments are made by the client and reused on retry, so repeating a request cannot repeat its effect.
- **Links.** A long random code, not the conversation's id. An ended, expired, mistyped or invented link all get the same answer.
- **Deadlines.** Checked on every read and reply. A timer then deletes what has run out, replies included.
- **Limits.** Per person, counted in the database, because Cloudflare's built-in limiter proved too loose (see the feedback relay).
- **Input.** Checked again on arrival with the code the extension uses (`lib/input.ts`, `lib/page.ts`), so a page address is sanitised on the server even if a client skipped it. Stored as plain text.
- **Failure.** If the database cannot answer, the server says "busy" and nothing more.

How it is tested:

- The rules run against the real request handler and the real statements, with a stand-in database built on the SQLite in Node (`tests/unit/d1.ts`), which copies D1's all-or-nothing batches.
- The 150-person load test (`tests/load/scenario.ts`) runs the scenario the maintainer agreed. In the unit tests it checks nothing is lost or doubled and that no request needs more database work than the free plan allows. The same scenario can be pointed at a running server. A separate test breaks the server on purpose to prove the load test notices.

## The web page for recipients

`web/recipient/` is a small React page, built by `npm run build:recipient` into `.output/recipient/` and uploaded with the sharing server as static files. It is not part of the extension.

- **Serving.** The server answers `/t/<code>` and `/auth/google` with the built page and its safety headers (`worker/api/src/web.ts`); Cloudflare hands out `/assets/` directly. The page is the same for every code and the database is not touched.
- **Two public pages** are built beside it and served by the same code: Blob's home page at `/` and its privacy policy at `/privacy` (`web/recipient/home.html`, `privacy.html`, `pages.css`; `PUBLIC_PAGES` in `worker/api/src/web.ts`). They exist because Google's sign-in project and the Chrome Web Store listing each need a public home page and privacy policy. They are plain: no scripts, no cookies, no database, and headers that allow no script or connection at all. Unlike a shared link they may appear in search results.
- **Talking to the server.** Only `/api/v1/web/…` on its own address (`web/recipient/api.ts`). The session is a cookie the page cannot read. The server honours it only for requests the page itself made, and only to read a conversation, say who is signed in and sign out. The extension's routes never read a cookie.
- **Screens.** `RecipientLanding.tsx` (the sign-in screen, Codex's), `CodeEntry.tsx`, `Conversation.tsx`, and `App.tsx`, which decides between them and handles the return from Google. What people wrote is rendered as text.
- **No inline styles or scripts.** The page's headers forbid them, so styling lives in the CSS files.

## Email pictures

`worker/email-assets/`: a Worker with no database, secrets or settings, which serves `docs/email/assets/logo.png`, `banner.png` and `banner-dark.png` at `https://blob.davidokunlola.com/email/` for the sign-in email, and answers "Not found" to everything else. Mail apps fetch pictures from a web address, so the email names these three; the dark banner is shown by mail apps in dark mode. It sets no cookies, passes nothing from the request on, and keeps no logs. See [worker/email-assets/README.md](../worker/email-assets/README.md).

**The sharing server serves the same pictures itself** (built 4 December 2026): `GET /email/<name>` in `worker/api`, for the three names in `src/pictures.ts` and nothing else. `npm run build:recipient` copies the files from `docs/email/assets/` into `.output/recipient/email/`, and the handler asks Cloudflare's file store for the file by name, passing on nothing of the request: no query, no headers, no cookie. It does not touch the database or log, and the Worker stores no logs (`observability` is off in `wrangler.jsonc`). The real service's settings name `blob.davidokunlola.com` as its one address, written twice: as a custom domain, which makes the address exist, and as a rule for `blob.davidokunlola.com/*`, which makes this Worker answer it rather than the portfolio website's catch-all rule for the whole of `davidokunlola.com`. At its first deploy (4 December 2026) it took the address over from the Worker above, which was then deleted on Cloudflare. Because Wrangler hands `routes` down to environments, the test copy sets `"routes": []`, and `npm run check:worker` fails if any environment could inherit the real address.

## Not supported

Content inside embedded frames, closed shadow roots, canvas-drawn interfaces, PDFs, local files, and browser pages (`chrome://`, the Chrome Web Store). Elements inside an open shadow root are anchored to the component that contains them.

## Tradeoffs made

- **Runtime injection instead of a manifest content script.** Costs a little code in the background; avoids asking for access to every website.
- **A letter tile instead of a favicon.** Fetching favicons reliably needs another permission.
- **The whole data set under one key.** Simple and atomic to write. It will need splitting if someone keeps thousands of conversations.
- **A strict anchor matcher.** Small text changes can make an anchor unavailable when a looser matcher would have found it. That is the intended direction of error.
- **Open Shadow Root.** Needed for automated browser tests; it adds no real exposure because the boundary is not a security one either way.
- **A test harness alongside the real-extension tests.** `tests/e2e/harness.ts` stands in for Chrome's extension APIs so the browser tests can run where an extension cannot be loaded. It is never part of the shipped extension.
