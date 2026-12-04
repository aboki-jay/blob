# Status

Last updated: 4 December 2026

## 4 December 2026 — the Chrome Web Store draft

**The real service is live at `https://blob.davidokunlola.com`** (deployed by the maintainer on 4 December 2026, version `c5df93f1-1336-4880-9b44-a817c7f49c86`; the notes below that call it "not deployed" describe earlier that day). Asked from this machine with plain requests right after the deploy:

- `/` is the home page and `/privacy` the privacy policy (200, their own titles, the strict headers with no script allowed); `/t/<anything>` and `/auth/google` are the page for recipients (200, its headers, `noindex`).
- The three email pictures answer 200 as `image/png`, **byte for byte the files in `docs/email/assets/`**, with their headers and no cookie. `/email/`, `/email/draft.png` and `/home.html` are 404.
- `/api/v1/health` says `{"ok":true}`; `/api/v1/me` without a session is 401; **`/api/v1/test/sign-in` is 404**, so the test-only sign-in does not exist there; the Google and email sign-in addresses answer 405 to a `GET`, which means both are switched on (client, sender and sending key present).
- The portfolio website at `davidokunlola.com` still answers as itself.

**Not tested on the real service: any sign-in, any share, any email actually sent.** Nothing was posted to it. That is the maintainer's live test. `blob-email-assets` no longer exists on Cloudflare (the maintainer deleted it); its folder is still in the repository and **must not be deployed again**: its settings would take the address back. Removing the folder, its test and its part of `scripts/check-worker.mjs` is the next tidy-up. Still to do before release: upload the new store zip, verify the Google branding (the home page and privacy policy it needs are now live), the live test, and the commit of all this (the deployed code is this machine's working copy, not yet a commit).

The maintainer uploaded the draft; its Item ID, which is the released extension's ID, is `dfianbjppajkhplpodmafkdpgghmnpfj`. So the extension's Google return address is `https://dfianbjppajkhplpodmafkdpgghmnpfj.chromiumapp.org/`. The Google production project is created and External, and its **Publish app** button became clickable once Branding was filled in (the maintainer has not yet confirmed that Audience reads "In production"); its branding is not verified (that waits for the home page and privacy policy to be live).

**The production Google client exists and is in the project.** The maintainer made it on 4 December 2026 (a Web application client, with the two return addresses `https://dfianbjppajkhplpodmafkdpgghmnpfj.chromiumapp.org/` and `https://blob.davidokunlola.com/auth/google`) and sent its Client ID; no client secret was sent or saved. It is the real service's `GOOGLE_CLIENT_ID` in `worker/api/wrangler.jsonc`, so the notes further down that call it empty describe earlier that day. Run after the change: `npm run check` passed, and its unit tests about the two clients now use the real one (the real service refuses a sign-in made for the staging client, and the reverse); the Worker check reports that the real service has its own client, not the test copy's; `npm run zip:store` passed and reports that the build signs in at the real service with the real service's own client. In the built files the production client is in `background.js` only, and the staging client and any `workers.dev` address are nowhere. The store build was then loaded as a real extension in Chromium and its popup opened: it offers "Sign in", and behind it "Email me a code" and "Continue with Google", with no console errors and no web request made by opening them. `npm run test:recipient` (the web page in Chromium against the server's code, with a stand-in for Google) ran 22 passed. **Neither sign-in was pressed in the store build, and nothing was tested against the real service, which is not deployed.** Still the maintainer's: deploy the real service (`FINGERPRINT_KEY` and `RESEND_API_KEY` secrets, the database), upload `.output/blob-0.1.0-chrome-store.zip` to the draft, verify the branding, then the live test of both sign-in paths with an account that is not one of the staging test accounts. The return address only works for the extension installed from the store, whose ID is the Item ID.

**A fault in the takeover, 4 December 2026, since fixed: for some minutes the address answered with the portfolio website's "Page not found", email pictures included.** Claude's mistake. The small Worker had two settings for the address, a custom domain and a rule for everything under it, and its own comment said why: the maintainer's portfolio website has a catch-all rule for every address under `davidokunlola.com`. The real service was given only the custom domain. When the maintainer deleted `blob-email-assets` (as asked), the catch-all began answering `blob.davidokunlola.com`: every path there, `/email/*.png` and `/api/v1/health` included, returned the portfolio's 404 page (its `/` returned the portfolio's own home page). **Fixed in `worker/api/wrangler.jsonc`** by adding `{ "pattern": "blob.davidokunlola.com/*", "zone_name": "davidokunlola.com" }`, and `npm run check:worker` now requires both entries. The maintainer deployed again and Wrangler listed both; the live checks at the top of this section were made after that. In between, any sign-in email opened (only the test copy's, since nobody used the real service yet) showed without its pictures.

**How the deploy went, in order.** The maintainer deployed `blob-api` on 4 December 2026 (version `925f5b25-e52a-4910-a7ce-46d863f0ff54`): 13 files uploaded, the three email pictures among them, and Wrangler asked, as expected, to move the custom domain `blob.davidokunlola.com` from `blob-email-assets`, which the maintainer accepted. Asked straight after, the live address still gave the small Worker's answers (the three pictures 200, everything else its plain-text "Not found"): **its own rule for the address does keep answering in front of the real service**, which was the unverified point below. So nothing of the real service is reachable until `blob-email-assets` is deleted, which is the maintainer's next step (`npx wrangler delete --config worker/email-assets/wrangler.jsonc`). The steps, in order, are in `worker/api/README.md` ("Deploying the real service"). After that, in the repository: remove `worker/email-assets/`, its test and its part of `scripts/check-worker.mjs`. Asked on 4 December 2026, the live address answered 404 for `/`, `/privacy` and `/api/v1/health`: `blob.davidokunlola.com` is still held by `blob-email-assets`, which refuses everything but the email's pictures. Three things stood between the real service and a deploy:

1. *A database.* Done the same day: the maintainer ran `npx wrangler d1 create blob` (region WEUR) and its id is in `worker/api/wrangler.jsonc`; `npm run check` passed after. The maintainer then applied its two migrations (`npx wrangler d1 migrations apply blob --remote`); their terminal showed both applied.
2. *Two secrets*, `FINGERPRINT_KEY` and `RESEND_API_KEY`: the maintainer set both on `blob-api` on 4 December 2026 (Wrangler answered "Success! Uploaded secret" for each; setting the first created the Worker, with no code and no address yet). Neither value was seen by Claude or written anywhere in the project.
3. *An address.* The real service's settings give it none, and nothing in `worker/api` serves `/email/`. The plan in MILESTONE-2 ("Pictures served from Blob's own address") is that the real service takes the address over and serves the three pictures itself, after which `worker/email-assets` is deleted. The maintainer chose the plan ("build it", 4 December 2026), and it is built:
   - `worker/api/src/pictures.ts` names the three pictures and their headers; `page()` in `src/index.ts` serves `GET`/`HEAD /email/<name>` from the built files, passing on nothing of the request but the file's name. No cookie, no database, no log. Everything else under `/email/` is 404.
   - `npm run build:recipient` copies the three files from `docs/email/assets/` into `.output/recipient/email/` (a small plugin in `web/recipient/vite.config.ts`).
   - `worker/api/wrangler.jsonc`: the real service's one address (`"routes"` with `blob.davidokunlola.com` as a custom domain) and `"observability": { "enabled": false }`. **Wrangler hands `routes` down to environments** (read in Wrangler 4.171's own code), so the test copy now sets `"routes": []`; without it, deploying the test copy would have taken the real address.
   - `npm run check:worker` now fails if the real service has any address but that one, if any environment lacks its own empty `routes`, if stored logs are switched on, or if the picture code reads the request, a cookie, the database or logs. Tried: it failed on each of three wrong settings (test copy without `routes`, logs on, a different address) and passed again once restored.
   - Tests: `tests/unit/api-pictures.test.ts` (9, with a database stand-in that throws if touched), and one more browser test in `tests/web/recipient.spec.ts` (the built files are byte for byte the approved ones and a browser draws them).
   - Run: `npm run check` passed (324 unit tests); `npm run test:recipient` 23 passed; and the server was run in Cloudflare's local runtime (`wrangler dev`) with the real service's settings: `/`, `/privacy`, `/t/abc`, the three pictures (same bytes as the files) and `/api/v1/health` answered 200, `/email/draft.png`, `/email/` and `/home.html` 404. **Not run against Cloudflare itself: the takeover of the address has not been tried, and what Wrangler asks at that moment ("Custom Domains already exist … Update them to point to this script instead?") is read from Wrangler 4.171's own code, not seen happen. Whether the small Worker's own rule for the address keeps answering in front of the real service until it is deleted is not verified either; the order of steps works both ways.** `worker/email-assets/` is left in the repository until the real service has been checked live, so the small Worker can be put back if the first deploy goes wrong.

**Screenshots for the listing.** `node scripts/store-screenshots.mjs` (after `npm run build`) writes seven pictures to `docs/store/` at exactly 1280×800 with no transparency, which is what the store accepts: five numbered in the order to upload, two spare. Each picture is a plain browser window drawn on a soft purple background (maintainer's request, 4 December 2026): grey dots, an address bar reading the made-up `studio.example`, and inside it the demo page with its words turned into grey placeholder bars, so the eye goes to Blob. Blob itself is the real interface running on that page with stand-in extension APIs, like the README's; only the page behind it and the window around it are drawn. The button being commented on keeps its own (unseen) words, so the pin and the "Pinned to Button…" label are what Blob really produces. Run here and all five numbered pictures looked at. None shows sharing or signing in to share, because the script has no signed-in state; that would be worth adding before release. **Do not press Submit for review yet:** the zip in the draft is an older one, and the real service is not deployed.

**The store's Privacy tab.** Answers were given to the maintainer on 4 December 2026, checked against the store build's manifest and `docs/PRIVACY.md`: single purpose; a justification each for `activeTab`, `identity`, `scripting`, `storage` and the optional per-website access; no remote code (the store build was scanned for scripts loaded from an address, `eval` and `new Function`: none); privacy policy at `https://blob.davidokunlola.com/privacy`, which must be live before review. Data proposed as declared: personally identifiable information (display name, email address for a code), authentication information (the code, Google's signed answer, the session), personal communications (shared comments and replies, feedback), website content (a shared page's title, address and the pinned element's short text) and location (only because Google lists internet addresses there, and the server keeps a scramble of one for two hours). Not declared: health, financial, web history, user activity. Whether the maintainer entered them as proposed is not confirmed. **The short description** in the manifest, which the store shows under the name, now ends "Comments stay on this device unless you share them." (maintainer's decision, 4 December 2026; it used to stop at "device", which a build that can share no longer fully honours). After the change: `npm run check` passed and `npm run test:e2e` (real extension) ran 26 passed, 24 skipped.

**A fault in the store build, found and fixed the same day.** Since `--mode store` was added (commit `30aea19`), the store build had been packaging React's development code: larger (the zip was 525 kB instead of 398 kB), slower, and able to print developer warnings. The cause is that WXT names `NODE_ENV` after the mode, and React ships its production code only when that name is `production`. `wxt.config.ts` now sets it to `production` for the store build (in the process and, through a small plugin, in the built code), and `npm run check:store` fails if the build contains `jsxDEV`, which only development code has. Verified: the new check failed on the old build; after the fix `npm run zip:store` passed, the on-page script and the popup's script are the same size as the ordinary build's (487 kB and 371 kB), and the store build's on-page script was run on the demo page in Chromium with stand-in extension APIs (opened, posted a comment, no errors or warnings in the console). The popup of the store build was opened later that day (see above). The test build (`--mode e2e`) still uses React's development code, as it always has; that was left alone. **The draft in the store holds an older zip: upload `.output/blob-0.1.0-chrome-store.zip` again before release (it is needed anyway once the Google client exists).**

## 4 December 2026 — a home page and a privacy policy on Blob's own address

**Why.** Google will not let the production sign-in project be published ("In production") until its Branding page names a public home page and a privacy policy. Its **Publish app** button stays greyed out with "you must complete your configuration on the Branding page"; removing the logo did not change that. Google's help pages do not state the rule, but its developer forum has the same report from several people. The Chrome Web Store listing asks for a privacy policy link too. The maintainer chose to put both pages on `blob.davidokunlola.com`, served by the sharing server. **Not deployed: the pages are public only once the real service is.**

**What was built.**

- `web/recipient/home.html` (served at `/`) and `web/recipient/privacy.html` (served at `/privacy`), styled by `web/recipient/pages.css`. Plain pages: no scripts at all. `web/recipient/vite.config.ts` is new and builds them beside the recipients' page (`npm run build:recipient`).
- The sharing server (`worker/api/src/index.ts`, `PUBLIC_PAGES` and `PUBLIC_PAGE_HEADERS` in `src/web.ts`) serves the two files at exactly those two addresses. They touch neither the database nor a cookie, and are the same for everyone. Their headers allow no script and no request to anything, and keep them out of frames. Unlike a shared link, they are **not** marked "keep out of search results": they are meant to be found.
- **The home page** says what Blob is, how it works, that signing in is optional, and what "Continue with Google" gives Blob and why (Google asks for that on the home page itself). It links to the policy, the source code and the contact address.
- **The privacy policy** is `docs/PRIVACY.md` rewritten for the public: the same facts, without the project's working notes, plus the sections Google asks for (what Blob gets from Google, what it does with it, what it keeps, who it shares it with) and how to have data deleted. It is a public statement in the maintainer's name; **the maintainer read it and approved the wording on 4 December 2026.** From now on the two change together; PRIVACY.md and AGENTS.md say so.

**Deliberately left out, so the pages say nothing untrue.** No "Add to Chrome" link, because Blob is not in the store yet; add one on release. Nothing about replying on the web, because that is not built; the third card says "Open it anywhere". The landing page's "Reply in context" is Codex's and was not changed.

**The look is a placeholder for Codex.** No design exists for these pages, so they reuse the sign-in screen's page, header, typefaces and purple (`landing.css`, unchanged) and the conversation view's colours, width and type sizes. New here, with nothing earlier to follow: a page footer, section headings (Geist 600, 20/28) and the name in the header being a link home.

**Verified, all on this machine.**

- `npm run check` passed: 315 unit tests, build, manifest check, Worker check. Four of the tests are new (`tests/unit/api-web.test.ts`): each page is served at its address and only there (`/home.html`, `/privacy/` and the like are 404); the same bytes and headers for a signed-in reader, a visitor from another site and a direct visit, with no database trip and no cookie set; headers that name no script or connection source; only GET and HEAD; a server built without the pages has none and still opens shared links.
- `npm run test:recipient`: 22 passed, two of them new, in Chromium against the built pages and the server's own handler. Each page leads to the other; no script element, no inline style, every picture loads, both typefaces load from Blob's address; every request went to Blob's address and none to its API; no cookie; nothing blocked by the page's safety rules. With scripts switched off the pages read the same, and at 320, 390 and 768 px wide nothing runs off the side.
- Looked at by eye in screenshots at 1280 and 390 px. The first look showed the three cards indented and uneven; that was a mistake in the stylesheet, fixed, and looked at again.
- `npm run check:store` passed. `npm run test:e2e:harness` was not repeated: the extension did not change after its last run today (49 passed).

**Not verified.** Nothing was tried on Cloudflare or against Google. Whether Google's Branding page and its reviewers accept these pages is only known once they are live.

**What the maintainer does next.** Deploy the real service so the pages are public. Then in the Google Cloud Console, on Branding: home page `https://blob.davidokunlola.com/`, privacy policy `https://blob.davidokunlola.com/privacy`, authorized domain `davidokunlola.com`; save, and **Publish app** on the Audience page should become available. The same privacy address goes in the Chrome Web Store listing.

## 4 December 2026 — Google sign-in made ready for the Chrome Web Store release

Asked for by the maintainer. **Nothing is deployed, nothing is published, and the real Google client does not exist yet**: making it is the maintainer's step in the Google Cloud Console, and the release cannot sign anyone in until it is filled in (see "What the maintainer does" below).

**Decided by the maintainer.** The test copy keeps the Google project it has (the staging project, with its two test accounts). The real service gets a **separate Google project** with its own client. This replaces the 28 November note that the store's address would be added to the one client as a second return address.

**What changed.**

- **The extension no longer has a Google client written into it.** `lib/account.ts` reads it at build time from `WXT_GOOGLE_CLIENT_ID`, beside `WXT_API_URL` (see `.env.example`). Anything that is not shaped like a Google client id counts as none, and with none signing in is shown switched off and no request is made. **A developer's `.env.local` now needs that second line** to keep signing in against the test copy; it was added on this machine.
- **Each server has its own client.** In `worker/api/wrangler.jsonc` the test copy keeps the staging client, and the real service's `GOOGLE_CLIENT_ID` is now `""`. While it is empty the real service refuses Google sign-in altogether (404), in the extension's route and both halves of the web page's. The server's checking code did not change: it already believed only a note made for the one client it is configured with.
- **A build for the store: `npm run build:store`** (`wxt build --mode store`, into `.output/chrome-mv3-store`). It leaves the manifest `key` out, because the store assigns the ID. It takes the address and the Google client from the real service's own settings in `worker/api/wrangler.jsonc` (read by `scripts/production-settings.mjs`), **never from `.env.local`**, so the test copy's address cannot reach a public download. A setting that is still empty switches signing in off in that build rather than borrowing the test copy's.
- **`npm run check:store`** builds it and then checks the result (`scripts/check-manifest.mjs store`): the same four permissions; no `key`; only the real service's page may message the extension; no `workers.dev` address and no staging client anywhere in the built files; the real address, and the real client once there is one, are in them. It says in capitals when signing in is switched off. **`npm run zip:store`** runs that check and then writes `.output/blob-0.1.0-chrome-store.zip`.
- **`npm run check:worker`** now also fails if the real service is given the test copy's client, if either client is not shaped like one, if a client secret appears in the configuration, or if the server stops refusing Google sign-in without a client.
- The scopes are unchanged (`openid profile`), and there is still no client secret anywhere.

**Verified, all on this machine, 4 December.**

- `npm run check` passed: typecheck, 311 unit tests, build, manifest check, Worker check.
- New unit tests. Server (`tests/unit/api-google.test.ts`, `tests/unit/api-web.test.ts`), with the tests playing Google's part: a server set up with the real service's client refuses a genuine, in-date Google note made for the staging client (401, no account made) and accepts one made for its own; the test copy refuses one made for the real client; a note made for both is refused by both; the web page's route sends the browser to Google with the server's own client and refuses a note made for another; with an empty client neither route exists. Extension (`tests/unit/account.test.ts`): what counts as a client id; with none, no Google window opens and no request is made; the return address follows whatever ID the extension has, and no secret is sent.
- **These tests fail when the check is removed**: with the server's "made for my client" line switched off, 5 tests failed (the 4 new server ones and the older "made for another app"); it was then put back.
- `npm run check:store` passed, reporting signing in switched off (correct while the real client is empty). `npm run zip:store` made the zip; unzipped, it has no `key`, no `workers.dev` address and no staging client.
- **The new checks fail when they should**, tried by temporarily changing the settings and putting them back: the real service given the staging client → Worker check fails; given text that is not a client id → fails; given a made-up client of its own → passes, and the store build then contains that client and neither the staging one nor a `workers.dev` address; the ordinary build put where the store build goes → store check fails on six counts.
- The ordinary build from this machine's `.env.local` still contains the staging client, so the test copy keeps working as before.
- `npm run test:e2e:harness` (stand-in extension APIs): 49 passed, 1 skipped. `npm run test:recipient`: 20 passed. The real-extension run was not repeated.

**Not verified, and cannot be here.** Nothing was tried against Google, the Chrome Web Store, or a deployed server. Whether the store accepts the zip, and whether a real person can sign in with the real client, are the maintainer's live test.

**What the maintainer does** (Claude gives the Google Cloud Console steps one at a time in the conversation):

1. Upload the draft zip (`npm run zip:store`) to the Chrome Web Store as a draft, unpublished, and note the **Item ID** it is given. That ID is the released extension's ID.
2. Make the production Google project and its client (type "Web application"), with two return addresses: `https://<Item ID>.chromiumapp.org/` for the extension, and `https://blob.davidokunlola.com/auth/google` for the shared-link page (the live address, to be confirmed). Audience External; publish it to "In production"; complete brand verification if Google asks.
3. Give Claude the new client id (it is public). It goes in `worker/api/wrangler.jsonc` as the real service's `GOOGLE_CLIENT_ID`; `npm run check` and `npm run check:store` are run again, and the zip is rebuilt. **The draft zip made today must be replaced by that one before release**: today's has signing in switched off.
4. Deploy the real service (it also still needs its database, `FINGERPRINT_KEY` and `RESEND_API_KEY`, as the test copy did), upload the rebuilt zip, and do the live test: sign in from the popup and from a shared link with a Google account that is not on the staging list.

**Also in `.output/`:** `blob-0.1.0-store-draft.zip`, made at 11:46 today by someone other than Claude, before this work. It has no `key` and no server address (so no signing in), and it contains the staging client id (public, and harmless without an address). It is fine for getting an Item ID; it is not the release.

## 4 December 2026 — handoff to Claude for the conversation drawer commit

The maintainer chose option B. The checkmark beside the pinned title resolves or reopens a thread in one click. **Share** reads **Shared** for an active link and opens the existing share panel. **Show on page** or **Open page** sits beside the website details. **More actions → Delete conversation** keeps the confirmation step. The reply arrow stays disabled until the draft contains text.

Resolve and More use Blob’s shared 32 px icon-button styling. Resolve uses the bundled Figma check through `Icon`, and Share uses the shared outline `Button`. Removing the title’s bottom margin corrected a 2 px vertical offset. Right-aligning the controls when the header wraps keeps the delete menu visible at 320 px.

**Verified locally.** The three sharing flows passed in the Chromium extension harness after the actions moved. After the alignment fix, `npm run check` passed (301 unit tests), and the guest journey and deletion browser tests passed again. Those tests cover checkmark centering, one-click resolve/reopen, keyboard access, Escape and focus return, narrow-width menu visibility, and delete confirmation.

**Commit scope.** The drawer changes are in `overlay/views.tsx`, `overlay/share.css`, `tests/e2e/blob.spec.ts`, and this handoff section of `docs/STATUS.md`. The same status file also contains pending recipient-page work. Suggested commit message: `Refine conversation drawer actions and align the resolve checkmark`.

**Committed by Claude, 4 December**, under that message, as its own commit after the recipient-page one. Run first on the two together, on this machine: `npm run check` passed (301 unit tests, build, manifest check, Worker check); `npm run test:recipient`, 20 passed; `npm run test:e2e:harness` (stand-in extension APIs), 49 passed and 1 skipped. The real-extension run was not repeated. Pushed the same day.

**CI then failed on the push (run 17), and why.** "Types, unit tests, build" passed. "Browser tests" stopped at `npm run test:e2e:harness`: 48 passed, 1 failed (twice, with CI's one retry), so the real-extension run and `npm run test:recipient` never started there. The failure was this section's new check that "Delete conversation…" is wholly visible at 320 px: on GitHub's Linux machine it was 94% visible. Cause: the test page forces its own font on everything, and a rule like that reaches Blob's ordinary text (headings set their own font; the rest inherits). The forced font does not exist on Linux, whose fallback is wider, so the menu, as wide as its words, ran past the drawer's left edge. On Windows the same font is narrower, which is why it passed here.

**Fix (Claude, uncommitted until the maintainer says).** In `overlay/share.css` the menu now hangs from the heading row instead of from its own button, and can be no wider than that row; words wrap if a font is that wide. With Blob's own font the menu should sit where it did (a little lower when a long title wraps beside the buttons); that was not looked at by eye. The test now forces a font wider than Linux's fallback before opening the menu, so this machine catches it too: it failed here before the fix (81% visible) and passes after. After the fix, on this machine: `npm run check` passed (301 unit tests) and `npm run test:e2e:harness` passed (49 passed, 1 skipped). Whether CI's Linux machine agrees is known only once this is pushed.

**CI after that fix (run 18): the drawer is fixed there; two recipient-page tests then failed.** On GitHub's machine `npm run test:e2e:harness` passed (49) and `npm run test:e2e`, the real extension, passed (26). `npm run test:recipient` ran in CI for the first time and 2 of 20 failed. Both were mistakes in Claude's tests, not in the page:

- *Signed out: every link shows the same sign-in page.* The test's own stand-in server waited for the browser's open connections to close before dropping them, which on CI outlasted the 30-second limit. It now drops them first.
- *Google cancelled.* The sign-in screen is on show both before and after the trip to Google, so "the sign-in screen is visible" did not prove the trip was over, and on CI the test looked at the cookies mid-trip. It now waits for the page to tell the server the answer and for the link's address to return.

Run here after correcting them: `npm run test:recipient` three times over, 60 of 60 passed; `npm run check` passed. Nothing in the page or the server changed. **Not fixed, for a decision:** a website's `* { font-family: … }` rule still changes the font of Blob's ordinary text in the drawer. That is older than this work and is its own change to make and test.

**Milestone 2, step 4 — a shared link now opens to the conversation (4 December 2026). Not deployed.** The sign-in screen Codex built in `web/recipient/` is connected. The sharing server serves it at `/t/<code>`; Google and the emailed code sign people in on the web; a signed-in reader is shown the conversation, or "This conversation is no longer shared." It passed its automated tests with stand-ins and a run by hand against the server on this machine. **It has not been tried with real Google, a real email or the test copy**, and replying on the web page is not built. Details in the step 4 section. Since then, also on 4 December: the manifest line that will let Blob's own web page hand a reader over to the extension is in (it does nothing until step 5), and the conversation view was redrawn from Mobbin references and Blob's own comment card; see the first section below.

## 4 December 2026 — after step 4: the manifest line for "Open on the page", and the conversation view redrawn

What the maintainer asked for after reading step 4. None of it is deployed. The manifest line changes nothing a reader sees yet; the redrawn conversation does.

**Decided.** The web page stays: a reader on a phone, or without Blob, has nowhere else to read. Readers who do have Blob will be handed over to the pin on the original website by "Open on the page" (step 5).

**1. The manifest line (built).** A web page cannot normally send a message to an extension. One line in the manifest, `externally_connectable`, now lets exactly one page do so: Blob's own page for recipients, on the sharing server the copy was built for.

- `lib/connect.ts` works out the address from `WXT_API_URL`; `wxt.config.ts` puts it in the manifest. No address, an address that is not `https` (this machine), or the browser-test build: the line is left out altogether.
- **Nothing listens yet.** The extension has no handler for such messages, so the line does nothing until step 5 adds one. Step 5 must treat what arrives as untrusted input, like every other request.
- It is not a permission and Chrome shows no warning for it. It gives the page no access to comments or to any website. What it does allow: that one page can tell whether Blob is installed. PRIVACY.md says so.
- `scripts/check-manifest.mjs` used to refuse the line outright. It now accepts it only as one exact `https` address with nothing else beside it, requires it to be the build's own sharing server, and fails if a build for a sharing server lacks it. It never prints the address.
- The test copy's address is in the built manifest (build output, not committed), as it already was inside the built code. It is still in no committed file.

Verified on this machine, 4 December: 5 new unit tests (`tests/unit/connect.test.ts`); the built manifest read back, with the line present for the test copy's address and absent for a local address and in the browser-test build; the manifest check tried by hand in five cases (right address passes, wrong address fails, missing line fails, no-address build passes, and a build for another address passes only when checked against that address); `npm run check` (301 unit tests in 16 files, build, manifest check, Worker check). Browser tests: `npm run test:e2e:harness` (stand-in extension APIs), 49 passed and 1 skipped. `npm run test:e2e` (the real extension) was started and then stopped after about 17 minutes: 6 tests had failed with "Tearing down context exceeded the test timeout", the slow-teardown problem this machine has had before, and 1 with a 5-second wait running out; it gave no clean result either way. The browser-test build's manifest does not contain the new line and the extension's own code did not change. `npm run test:recipient` was not re-run: the web page was not touched. **Not verified:** a page actually sending the extension a message, because nothing receives one yet; that belongs to step 5. CI builds with no address, so in CI the line is absent and only the "no page may message the extension" path is checked there.

**2. References for the conversation view (research).** Searched on Mobbin, 4 December, for how others show one comment and its replies, on desktop and on a phone. Recommended to design from; the maintainer then asked Claude to build it (see 3):

- **Main flow: ElevenLabs, "Replying to a comment"** — <https://mobbin.com/flows/dfcde6dd-937b-4c53-b0a7-3eb4bdade4f9>. One quiet card holds the comment and its replies; a small chip on the comment says where it is anchored (Blob's "Pinned to …"); the reply box sits inside the same card and the new reply lands directly under the last one. It is the closest to Blob's own on-page comment card, so the web page and the pin would feel like one product.
- **Structure: Slack's thread** — <https://mobbin.com/screens/84dfe56c-4571-4248-a067-1432727bc5d6>. The original on top, an "N replies" divider, flat replies, the reply box last. Blob's conversations are flat too.
- **"View N more replies": Meetup** — <https://mobbin.com/screens/9860e68b-ade9-4d04-8662-f5a9bf32a45f>. Replies indented under the original, with the same "Show 2 more replies" row Blob already has.
- **Phone: NYT Cooking** — <https://mobbin.com/screens/db55820b-e804-4387-9d1e-4868717590a2>, and Glassdoor for a reply box that stays at the bottom of the screen — <https://mobbin.com/screens/5fdb3a5e-176d-42d4-8745-23f4484fa9fe>.
- **What the conversation is about: Substack** — <https://mobbin.com/screens/c0576fa4-750d-482f-815c-a923c57bd344>. A compact header with the title, a line of details and one link out, above the comments: the place for the page's title and address, who shared it, the expiry, and later "Open on the page".
- **Who can see this: Airtasker** — <https://mobbin.com/screens/e178aa7b-0354-49ea-b771-fc8c1fa5743d>. One muted line above the messages; Blob's "Shared by … · Link expires …" fits there.

Looked at and set aside: Reddit, Threads and Digg (voting, nesting and feeds Blob does not have), ClickUp, Airtable and Notion (comments squeezed beside a document), Fireflies (close, but busier than ElevenLabs).

**3. The conversation view, redrawn (built; the maintainer chose "You build it").** `web/recipient/Conversation.tsx` and the conversation part of `screens.css`. Reading only, as before: the same words, the same information, the same rules.

- **Above the card:** "Shared conversation", the page's title, its address beside the globe icon, and "Shared by … · Link expires …".
- **One card**, drawn after Blob's own on-page comment card (`overlay/tag.css`): the same fills, border, 24px corner and round initial tile. A top strip says "Pinned to: …" beside the pin icon; then the original comment in larger type; then "N replies" with a line running to the edge; then the replies in the card's inner block, under the comment's words; "View N more replies" is the last row of that block.
- **On a phone** the replies use the card's full width. Long words wrap; nothing runs off the side at 360 or 320 pixels wide.
- **Keyboard and screen readers:** pressing "View N more replies" moves to the first reply it revealed, instead of leaving them nowhere when the button disappears. The initial tiles are decoration and are not read out.
- **No reply box.** Replying is not built, and a box that could not send would be a pretend one. The references all end in a reply box; that is where it goes when replying is built.
- **Reused, not new:** the globe and pin icons are the share panel's (`assets/icons/`); the colours repeat the overlay's design tokens, named at the top of the conversation's styles. No new dependency or asset.
- **New words a reader sees**, for the maintainer to read: "Shared conversation" above the title, "N replies" / "1 reply", and "From an earlier link" as a small label (it was "· from an earlier link"). Times drop the year when it is this year.
- **Not from a Figma design.** It follows the references above and Blob's own card; Codex or the maintainer may want to adjust it. The code screen and the short messages ("no longer shared", "Couldn't open") are still plain.

Verified on this machine, 4 December: looked at in Chromium at 1280, 360 and 320 pixels wide, from screenshots taken by the page's browser test (three replies shown, all replies shown, a long unbroken word, a line break); `npm run test:recipient`, 20 passed, including one new test for the reply count, the initial tiles, the keyboard reveal and the phone widths; `npm run check` and `npm run test:e2e:harness`, see below. **Not verified:** a real phone, any browser other than Chromium, a screen reader, and a message "from an earlier link" on screen (no test makes one on the web page).

After the redraw: `npm run check` passed (301 unit tests in 16 files, build, manifest check, Worker check) and `npm run test:e2e:harness` passed (49 passed, 1 skipped). The real-extension run was not repeated; the redraw touches only the web page, which those tests do not load.

## 4 December 2026 — Milestone 2, step 4: from a shared link to reading the conversation

From the maintainer's brief of this day. Codex's sign-in screen keeps its design, wording and phone layout: `RecipientLanding.tsx` gained two optional starting values (an address, a message) and nothing else, and `landing.css` is untouched.

**What now works** (see "How it was verified" for which kind of test):

- **The page at `/t/<code>`.** The sharing server answers every `/t/…` address with the same built page, whatever the code: a live link, a stopped one and one that never existed are byte-for-byte the same, the database is not asked, and nothing about a conversation is in the page. No more raw `not-found`. A signed-out visitor's browser asks the server nothing about the link at all. The page is sent with rules that stop it loading anything but its own files, being put in a frame, or passing the link's address on to another website, and it asks search engines not to list it. The chat preview is Codex's fixed title and description.
- **Email code on the web.** "Email me a code" uses the same server requests and the same Resend email as the popup. The code screen is new and plain; its rules and wording are the popup's: wrong code, expired code, too many tries, Resend with the one-minute wait, a lost answer retried as the same try, Change email, Use another sign-in method.
- **Google on the web.** "Continue with Google" sends the browser to Google and Google sends it back to `/auth/google`, which hands Google's signed note to the server and returns to the link the reader started on. Blob asks Google for the same as the extension does (who this is, and a name): no email address, no access to anything, no client secret. Cancelling returns to the same link with no message; a failure returns to it with "Couldn’t sign in. Try again."
- **The same link throughout.** The address never changes while signing in by email. Around Google, the tab remembers which link it was on. Every retry is a retry of the same link.
- **Already signed in.** The link opens straight to the conversation. Only the server decides: it checks who is signed in and whether the link is live before sending any of the conversation.
- **Reading.** The original comment, the first three replies, and "View N more replies" revealing the rest in place. The page's title and cleaned address, the pin's description, who shared it, and the expiry date of a timed link. Everything is shown as plain text.
- **Unavailable links.** Stopped, expired and unknown links all show a signed-in reader "This conversation is no longer shared." and none of the content. If the connection drops while opening, the reader stays signed in and gets "Try again".
- **Sign out** in the page's header returns to the sign-in screen on the same link.
- **Animation, as asked ("like send.flutterwave.com").** That page has small shapes turning slowly and illustrations rocking gently beside pill-shaped headings. Here the flower turns slowly and Pip, Sprout and Sunny rock beside their tags, each at its own pace (`web/recipient/motion.css`). Nothing the reader uses moves, and nothing moves for someone whose device asks for reduced motion.

**How the web page stays signed in (for the maintainer to know and overrule).** The earlier recommendations were built: the existing server serves the page, Google returns by redirect, and the session is a cookie.

- The extension keeps its session secret in its own storage. A web page has nowhere that safe, so the page's session is a cookie that scripts on the page cannot read. It lasts 30 days, like the extension's, and on Blob's real address it is a kind no other website (including another site under davidokunlola.com) can set.
- A cookie is sent by the browser on its own, so every request that relies on it is checked to have come from Blob's own page; anything another website caused is refused first. The cookie is read only under `/api/v1/web/`, and there it can do exactly three things: read a conversation by its link, say who is signed in, and sign out. The extension's requests are unchanged and never read a cookie.
- A second cookie, `blob_in`, holds no secret and says only "probably signed in", so the page knows whether to ask the server.
- In the tab's own memory (`sessionStorage`, gone when the tab closes): the emailed code's reference and the address it went to, until the code is used; and which link to return to after Google. Never the digits.

**Files.**

- Server: `worker/api/src/index.ts` (the page route, `/api/v1/web/…`), new `worker/api/src/web.ts` (cookies, the "came from Blob's own page" check, the page's headers, Google's address), `worker/api/wrangler.jsonc` (`assets`: the built page), `scripts/check-worker.mjs` (fails if Cloudflare could serve the page without the server's headers, or if the own-page check is removed). No database change, no migration.
- Page: `web/recipient/main.tsx`, new `App.tsx`, `api.ts`, `CodeEntry.tsx`, `Conversation.tsx`, `screens.css`, `motion.css`.
- Tests: new `tests/unit/api-web.test.ts`, `tests/unit/web-helpers.ts`, `tests/web/recipient.spec.ts`, `tests/web/playwright.config.ts`; `npm run test:recipient`; CI runs it.
- `package.json`: `build:recipient` now empties its folder first (old files were piling up and would have been deployed), and `test:recipient` is new.

**How it was verified, 4 December, on this machine.** Three kinds, kept apart:

| Kind | What is real | Result |
| --- | --- | --- |
| Server rules, no browser: `tests/unit/api-web.test.ts` (in `npm run check`) | The server's request handler and database statements. Stood in for: the database engine (SQLite in Node), the mail service, Google (the test signs notes with its own key), the built page (a made-up one). The test sets the clock. | 20 passed. The same page for live, ended and unknown links with no database work; the page's headers; the session cookie and what it can reach; the cookie and the extension's secret never accepted in each other's place; requests another website caused refused; Google's note accepted once, and refused when it answers a different sign-in; a link readable one millisecond before its deadline and gone at it; sign-out; the extension's answers unchanged. |
| Browser: `npm run test:recipient` | The built page in Chromium with the browser's real cookies, navigation and history, talking over HTTP to the server's real handler on this machine. Stood in for: Cloudflare, the database engine, the mail service (the code is read from what the server tried to send), and Google (a made-up page at Google's address that answers as Google does). | 19 passed. **Active link** by email and by Google. **Stopped link** (stopped while the reader looked for their code) and **expired link** (server clock moved). **Cancelled Google**, three ways: Cancel at Google, the browser's Back button, and cancel while an emailed code is waiting. **Incorrect code** and **expired code**, plus a lost answer, a failed send and a changed address. **Retrying keeps the reader on the same link** in every one of those. Also: already signed in (same tab and a new one), connection dropped while opening, three replies then the rest, sign out, the animation and reduced motion, a 390 px phone without sideways scrolling, and no script error or blocked file in the main flows. |
| By hand, Cloudflare's local runtime (`wrangler dev --env test`) with a local mail stand-in | The same Worker code and settings Cloudflare would run, its real static-files handling and database engine, the built page in the app's browser pane. Stood in for: the mail service. | Seen: `/t/<code>` returns the page with its headers; the page's files load; the sign-in screen with its pictures moving; a code requested, a wrong code refused, the right code opening a conversation with five replies (three shown, "View 2 more replies"); a stopped link showing "no longer shared"; Sign out. `npm run test:smoke` passed against the same server. Google could not be tried here: Google only returns to addresses listed on the client. |

- `npm run check` passed: TypeScript, 296 unit tests in 15 files, production build, manifest check (permissions unchanged), Worker check.
- `npm run test:e2e:harness`: 49 passed, 1 skipped. `npm run test:e2e` (real extension) was not run: no extension code changed.
- No Vitest timeouts this time.

**Not verified.**

- **Real Google on the web, a real email on the web, and the deployed test copy.** Nothing here ran against Cloudflare itself.
- Any browser but Chromium. Safari and Firefox treat cookies after a return from Google in their own ways; the design avoids the known problems but they were not tried. Nor were the browsers built into chat apps, where shared links are often opened.
- A real phone. The phone check is a narrow window in desktop Chromium.
- The look of the code screen against a design: there is none yet. The conversation was redrawn later the same day from references, not from a Figma design (see the first section).

**Not built, or left for a decision.**

1. **Replying on the web page**, with "Replying as", the first-reply name, "Reply posted." and Copy draft. The brief was up to reading. The cookie cannot post yet, on purpose.
2. **The code screen and the short messages are plain**, made from the sign-in screen's card, colours and type. They need Codex's design. The conversation was redrawn later the same day (see the first section). "Sign out" in the header is mine too; the plan proposed "Not you? Sign out" beside "Replying as".
3. **One message for every email failure.** Codex's screen says "Couldn’t start sign-in. Please try again." whatever went wrong. The plan asks for "We couldn't send your code. Try again later, or sign in with Google." when a code cannot be sent. Changing it is a wording change to Codex's screen.
4. **No way back to a waiting code from the sign-in screen**, other than entering the same address again (which returns to the code without sending another email) or reloading.
5. **The real address.** The email-pictures Worker currently answers all of `blob.davidokunlola.com`. Before the real service is deployed it must be narrowed to `/email/*`, or the sharing server must serve the pictures. Not touched: that Worker changes only by the maintainer's decision.
6. **No favicon**, so every visit asks the server for one and gets "not found".
7. Open on the page, and Save to History, are steps 5 and 6.

**What to verify on the test copy (maintainer).** Deploying is yours. In order:

1. In the Google client, under **Authorised redirect URIs**, add the test copy's address followed by `/auth/google` (for example `https://<the test copy's address>/auth/google`, no trailing slash). Keep the extension's address that is already there. Without this, Google shows "redirect_uri_mismatch".
2. From the repository root: `npm run build:recipient`. Then from `worker/api`: `npx wrangler deploy --env test` (no migration this time). The page must be built first: it is what gets uploaded.
3. `npm run test:smoke -- --url <the test copy's address>`, as after any deploy.
4. Share a comment from the extension and open its link in a private window. Expect the sign-in screen, with the pictures moving, not `not-found`.
5. Paste the link into a chat app. Expect the preview "Blob · Shared conversation" / "Sign in to read and reply." and nothing about the comment.
6. Sign in with a real emailed code: a wrong code first, then the right one. Expect the conversation, at the same address.
7. In another private window, Continue with Google with an account on the test list. Expect to land back on the same link, reading the conversation. Try again and press Cancel at Google: expect the sign-in screen on the same link.
8. In the extension, Stop sharing. Reload the reader's page. Expect "This conversation is no longer shared."
9. Open the link on a phone.

Record here what happened, including which of these were not tried.

**Milestone 2, step 4 — recipient landing UI, handoff to Claude (4 December).** The signed-out web screen lives in `web/recipient/`. It follows the [revised desktop frame](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=493-10463). On phones the sign-in card comes first, with the three illustrated tags below. Run `npm run preview:recipient` to review locally or `npm run build:recipient` to generate the standalone page and its assets in `.output/recipient/`.

- **Integration.** Serve the built page at `/t/<code>` and its bundled assets at `/assets/`. The HTML includes the generic shared-link title and description. In `web/recipient/main.tsx`, pass `onGoogle()` and `onEmail(address)` to `RecipientLanding`. Both return promises. The form validates the address, prevents repeat submissions while a request is pending and keeps the typed address on failure. Claude owns Google sign-in, the email challenge and verification screen, session handling, and opening the correct thread after sign-in. Until wired, both actions display a preview notice and make no authentication requests. (Wired the same day: see the section above. `npm run preview:recipient` still shows the screen alone with the preview notice.)
- **Verified locally.** Compared the Chrome render with the 1440 × 1024 Figma frame. Checked 390 px and 320 px phone layouts, image loading, overflow, keyboard order, required email validation and both preview actions. The recipient production build and `npm run check` passed (276 unit tests). All three existing sharing tests passed in the Chromium extension harness. This UI has not been deployed or exercised with live sign-in.

**History filter, 4 December.** The drawer opens a floating filter menu over History. **All** shows every website, **Resolved** shows resolved conversations across websites, and **Website** shows conversations from the current site, including its other pages. Opening a conversation and going back restores the selected filter. [Filter design](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=468-4265)

Compared the rendered menu with the Figma frame at 600 × 800. Two focused Chromium harness tests passed, covering History grouping, filtering data from two sites, keyboard selection, dismissal, and fit at 320 px. The first full check lost the generated manifest between build and validation. A fresh `npm run check` passed, including all 276 unit tests.

Milestone 1 implements local guest comments. On 28 November 2026 the maintainer reported that Milestone 1 had been checked in Chrome and accepted it. Which steps of the manual walkthrough were covered was not written down, so the "Not verified" list below is left as it was. Its pull request was merged into `main` on 28 November 2026.

Milestone 2 (shared threads) is in progress on the branch `milestone-2-shared-threads`. Step 1 is built: the sharing server in `worker/api/`, its access rules, and the 150-person load test, which passed against a test copy on Cloudflare on 28 November 2026. Step 2 is built too: signing in and out with Google, in the popup and the drawer. It has passed its automated tests with stand-ins for Google and has **not yet been tried with a real Google account**; that needs one address added to the Google client (see "Milestone 2, step 2" below). The real service is not deployed. A copy of Blob built without a sharing server's address, which is every copy except the maintainer's own, behaves exactly as before with signing in shown switched off.

**Signing in by emailed code works on the test copy (2 December 2026).** The popup's email screens are connected to the background and the sharing server. The test copy was migrated and deployed, the maintainer set Resend's key, and the maintainer then received a real code by email and signed in with it. The real service is still not deployed. See "Milestone 2, step 7" below for what ran.

**Step 4 design discussion, 4 December.** The signed-out screen and chat preview are generic. After sign-in, recipients see the original comment and up to three replies. They can reveal the rest inline or reply directly beneath the original comment. A confirmed post keeps the reader in place and shows **Reply posted.** with **View reply** if their reply is out of view. If confirmation is lost, the draft stays in place and **Try again** retries the same reply without duplicating it. If the link expires while someone is writing, the shared content disappears and **Copy draft** lets the reader keep their own words before leaving. [Recipient flow decisions](MILESTONE-2.md#opening-a-link-while-signed-out-3-december-2026)

**Sharing from the drawer works on the test copy (4 December 2026).** Milestone 2, step 3: the Share panel Codex built now talks to the sharing server through the background. It passed its automated tests against the server's real code and against a Worker running on this machine. The maintainer then deployed the test copy, shared a comment from the drawer in Chrome, and reported "Step 3 works" (see "Tried by hand" in the next section for what that does and does not cover). Opening a shared link in a browser shows the server's bare "not-found" answer: the page for recipients is step 4. The real service is still not deployed.

## 4 December 2026 — Milestone 2, step 3: the Share panel connected to the sharing server

Codex built the eight drawer screens (next section). This connects them: create a link, choose its expiry, stop sharing, share again, change name. The screens' copy, layout, buttons, animation, focus and Escape handling are as Codex left them; `npm run preview:share` and its sample data are untouched.

**What now works end to end** (in automated tests; see "How it was verified" for which kind):

- **Share and copy link.** Nothing is uploaded by signing in, opening a conversation or opening the panel. Pressing the button uploads the owner's own comment and replies, the cleaned page address and title, and the pin's description, and nothing else (no reactions, drafts or page content). The link shown is the one the server returned. "Copied" appears only after the browser confirms the copy; if the browser refuses, the link stays on screen to copy by hand.
- **Safe retries.** A double click, a lost answer, or closing and reopening the drawer cannot make a second share. Before uploading, the device writes down the id the share will have; if the answer is lost it asks the server which shares exist before doing anything else. "Nothing was uploaded" is shown only when the server refused. Anything unknown shows "could not be confirmed" instead, and is settled the next time Share is pressed or the conversation is opened.
- **Expiry and Stop sharing.** Default "Until I stop sharing"; 7, 14 and 30 days. The deadline is the server's, counted from when it made the link; reading and replying do not move it. At the deadline, or on a confirmed Stop, the link is dead for everyone and the conversation shows "No longer shared". The owner's conversation stays on the device, with any replies that had come in. "Keep sharing" sends nothing and changes nothing. A Stop that could not be confirmed leaves the link shown as live.
- **Share again.** A fresh link every time; the old one stays dead. Only the owner's words go unless the box is ticked. The count of other people's replies comes from who wrote each message, not from how many messages there are. Carried-over replies appear under their writers' names, marked as carried.
- **Change name.** Save and Enter rename the account on the server; the drawer and popup follow at once, and the new name shows beside comments shared earlier. Cancel discards. A failed save keeps the typed name and says so. Share is off while editing, and someone still called "Blob user" must save a name first.
- **Refreshing.** Opening a conversation in the drawer, reopening the drawer, and finishing a share or a rename each ask the server how things stand: the account's name, whether an unsettled upload happened, new replies, renamed repliers, replies taken back, and whether the link has ended. It uploads nothing and never changes the owner's own messages.
- **Restarting and other people.** The shared state is saved with the conversation, so it survives a reload or a browser restart. A guest, or a different person who signs in on the same device, sees that conversation as a local one: no link, no Stop sharing, and Share switched off while the owner's link is live.
- **Guests and builds without a server** are unchanged: comments stay local, and the panel says sharing is unavailable.

**Files.**

- New: `lib/share.ts` (sharing, in the background), `overlay/sharing.ts` (gives the panel its record and actions), `tests/unit/share-flow.test.ts`, `tests/local/share-local.test.ts`, `scripts/share-local.mjs`, `vitest.local.config.ts`.
- Server: `worker/api/src/index.ts` now includes `ref`, an opaque reference to the person's own account, in every answer about their account. No new route, no database change, no migration.
- Extension: `lib/types.ts` and `lib/storage/store.ts` (schema version 4: a conversation's sharing state, a message's author; older data needs no change), `lib/messages.ts` and `lib/handler.ts` (four new checked requests: `share/create`, `share/stop`, `share/refresh`, `account/rename`), `lib/account.ts` (rename, refresh), `entrypoints/background.ts`.
- Codex's files, smallest possible edits: `overlay/App.tsx` (passes the record and actions to the conversation), `overlay/views.tsx` and `overlay/tag.tsx` (a reply someone else wrote shows their name instead of "You"; the panel's "your replies" count uses authorship). `overlay/share.tsx`, `overlay/share.css` and `tests/visual/share/` are not changed.
- Tests and docs: `tests/e2e/blob.spec.ts` and `tests/e2e/harness.ts` (three "sharing:" browser tests), eight older expectations updated for `ref`, `docs/PRIVACY.md`, `docs/ARCHITECTURE.md`, `docs/MILESTONE-2.md`, `worker/api/README.md`, `AGENTS.md`.

**How it was verified, 4 December, on this machine.** Three kinds of test, kept apart on purpose:

| Kind | What is real | Result |
| --- | --- | --- |
| Integration, no browser: `tests/unit/share-flow.test.ts` (in `npm run check`) | The extension's request handling, sharing, account and storage code, and the server's request handler and database statements. Stood in for: Chrome's storage, the network, Google, and the database engine (SQLite in Node). The test sets the clock. | 32 passed. Covers: nothing uploaded before Share; exact upload contents; double click; lost answer then retry; lost answer then reopen; request that never arrived; changed choices after a lost answer; refusal (daily limit, ended session); server "busy"; **expiry at the exact millisecond**, with a read and a reply one millisecond before; Stop, and a Stop whose answer is lost; a conversation deleted mid-upload; a refresh from another tab mid-upload; Share again with and without other people's replies; rename seen by a recipient on an earlier comment; restart; a second and third person on the device; untrusted answers from the server; data saved before this version. |
| Integration over HTTP against a local Worker: `npm run test:share` | The same extension code sending real requests to the real Worker under `wrangler dev` (Cloudflare's runtime and database engine). Stood in for: Chrome's storage and Google. Real clock. | 6 passed. Share with a double press, deadline equals the Worker's creation time plus 7 days, lost create answer (retry, and reopen), Stop, two fresh links after re-sharing, rename seen on an earlier comment, a failed rename, a second person. **Not covered here: the moment of expiry**, because a local Worker's clock cannot be moved. |
| Browser, the real share panel: three "sharing:" tests in `npm run test:e2e:harness` | The built overlay with Codex's real panel, driven by clicks and keys in Chromium, Blob's real background code, and the server's real request handler answering each request. Stood in for: Chrome's extension APIs (the harness), Google, the database engine. | 3 passed. Share and copy with the clipboard read back; Keep sharing; reload; Stop; Share again; lost answer then retry; **the browser refusing to copy after a successful share** (link stays for manual copy, no "Copied"); lost answer then reopening the drawer; a refusal; first name required; failed and successful rename; Cancel; rename seen on an earlier share; expiry at the server's deadline (server clock moved by the test); opt-in carry-over; another person signing in. The clipboard refusal is forced by the test, not by a real permission setting. |
| Preview only: `npm run test:share-ui` | Codex's panel with sample data in memory. No Blob background, no server. | 4 passed. Says the screens behave; says nothing about sharing. |

- `npm run check` passed on the final code: TypeScript, 276 unit tests in 14 files, production build, manifest check (permissions unchanged: `activeTab`, `identity`, `scripting`, `storage`), Worker configuration check.
- **The Vitest timeouts Codex recorded happened twice on this run, both times while something else heavy was running on this machine.** (1) The first full `npm run check` failed for two reasons: eight older tests expected the account answer without `ref` (updated), and Vitest could not start the worker for `tests/unit/anchor.test.ts` ("Timeout waiting for worker to respond"; the run took 133 seconds). A local Worker and a Chromium run were going at the time. (2) A later run failed one new sharing test at Vitest's 5-second limit while a local Worker was starting. That test makes dozens of round trips through stand-ins that each wait a tick, so `tests/unit/share-flow.test.ts` now allows 30 seconds per test. Four other full runs, with nothing else going, passed in 25 to 29 seconds. So the timeouts look like a busy machine rather than a failing test. That is a reading of six runs, not a proof, and the anchor suite's slow start was not investigated.
- `npm run test:e2e:harness`, whole suite: 48 passed, 1 skipped, in 4.2 minutes. That run was before some late fixes to `lib/share.ts`; the three sharing tests were re-run on the final code and passed.
- `npm run test:e2e`, real extension in Chromium: 26 passed, 23 skipped, no failures, in 11 minutes. (Its build was made before the last small fixes to `lib/share.ts`, which that build cannot reach anyway: it has no sharing server.). The sharing tests are skipped there by design: they need the stand-in page to put the server's code behind Blob, and a test cannot sign in to Google.

**Tried by hand, 4 December (maintainer's report).** After the automated runs above, the maintainer deployed the test copy and shared a comment from the drawer in Chrome with a real sign-in. A link was made and copied: pasted into the browser's address bar it showed `{"ok":false,"error":"not-found"}`, which is the server having no page for recipients yet (step 4), not a failed share. Asked to check the drawer instead (the "Shared" label and link, Stop sharing, Share again giving a different link, Change name), the maintainer answered "Step 3 works". Which of those four were tried was not itemised, so only making and copying a link is recorded as seen for certain. This is the first run of sharing on the real extension, the real `chrome.storage`, Chrome's real clipboard and the deployed test copy.

**Not verified.**

- By hand: a lost connection during sharing, a browser restart while shared, a timed link reaching its deadline, a second person signing in on the same device, and the service worker being put to sleep mid-upload. All but the last are covered by the automated tests above, with stand-ins.
- Whether `npm run test:smoke` was run against the test copy after this deploy.
- A design comparison of the connected panel against Figma (475-5024). The panel is Codex's and was not changed, but it has not been looked at with real data.
- The recipient's side. Recipients in these tests are requests made by the test; the web page is step 4.

**What needed the test copy (done by the maintainer, 4 December).** Before this deploy the test copy did not send `ref`, so the extension could not tell whose a share was and kept sharing switched off. The steps, for the record:

1. Deploy the test copy (no migration this time). From the repository's folder: `npx wrangler deploy --env test --config worker/api/wrangler.jsonc`
2. `npm run test:smoke -- --url <the test copy's address>`, as after any deploy.
3. `npm run build`, reload `.output/chrome-mv3` in `chrome://extensions`. You do not need to sign in again: opening a conversation in the drawer picks up the reference.
4. Make a comment, open it in the drawer, press Share, then Share and copy link. Paste the link somewhere to check it was copied. (Opening it shows nothing useful yet: the page for recipients is step 4.) Then try Stop sharing, Share again and Change name, and record here what happened.

**Decisions needed before step 3 is called finished.** Each is a gap this work found, not something built:

1. **Replies you write in the drawer after sharing** stay on your device; recipients never see them and nothing says so.
2. **Deleting a shared conversation** (or clearing Blob's data) does not stop its link. With "Until I stop sharing" the link would stay live with no control left.
3. **A share that could not be refreshed** looks the same as one that was. MILESTONE-2 asks for it to be "clearly marked"; there is no screen for it.
4. **Someone else's share on the same device** shows "Sharing is unavailable in this build.", which is not the reason.
5. **Two timing rules I chose**, both to avoid a second share: after an upload whose answer was lost, "the server has no such share" is not believed for 30 seconds; and during those 30 seconds, pressing Share with different expiry choices says "could not be confirmed" rather than risk two links.

**First reply.** The agreed recipient flow asks for a missing display name inline above the reply box. Readers can draft while choosing a name. Saving it keeps the draft and a separate **Post reply** action publishes it. [Reading the conversation](MILESTONE-2.md#reading-the-conversation)

## 3 December 2026 — Milestone 2, step 3 drawer screens and handoff to Claude

The conversation drawer now opens the corrected Share flow. The eight states are conversation, share panel, failed share, active link, stop confirmation, share again, guest sign-in and change name. To review them locally, run `npm run preview:share`, select a scenario and click **Share**. The preview uses sample data in memory. In the extension, link creation and account renaming stay disabled until the integration is supplied. [Corrected Figma section](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=475-5024) · [Local preview](http://127.0.0.1:43119/)

- **Connection points.** Supply the current thread’s `ShareRecord` and `ShareActions` to `ThreadView` in `overlay/views.tsx`. Their types and drawer screens live in `overlay/share.tsx`, with styles in `overlay/share.css`. Claude owns the validated background messages, Worker calls and persisted state. Refresh the record and account after successful operations and when reopening a thread. Count the owner’s replies separately when bringing in other authors’ messages.
- **Creating a link.** The default is **Until I stop sharing**, with 7, 14 and 30 days available. Create returns a confirmed URL, returns `'rejected'` only when nothing was uploaded, or throws when the result is uncertain. Reconcile uncertain attempts before retrying. The UI preserves the expiry choice on failure and reports a copy only after the clipboard succeeds. A blocked clipboard leaves a selectable URL.
- **Ending and renewing access.** The confirmation shows how many other replies would be deleted. Claude must connect revocation and expiry, preserve the local conversation, and generate a fresh URL after sharing ends. Including other people’s earlier replies requires a fresh opt-in. The active-link Figma frame has two **Done** labels. The drawer calls its red action **Stop sharing** and keeps **Done** for dismissal.
- **Identity.** Google uses the existing sign-in control. The email option directs guests to the toolbar popup. Signing in returns the guest to the conversation and uploading requires an explicit Share action. Share is disabled during name editing. Connect Save to the account-wide rename and refresh the displayed name.
- **Interaction review.** Pointer opening uses a 200 ms slide from the bottom. Keyboard opening, reduced-motion opening and Escape dismissal are immediate. Focus stays in the panel while it is open and returns to Share on dismissal. The sheet scrolls within the drawer on narrow screens.
- **Visual and browser checks.** Rendered all eight states in Chromium at the design size and checked the sheet at a 320 px viewport for horizontal overflow. All four `npm run test:share-ui` tests passed against the local preview. They cover keyboard and reduced-motion entry, focus return, retry, confirmation, re-sharing, name editing and guest sign-in. The existing page-details disclosure, reply controls and Delete action remain available in the conversation behind the sheet.

- **Repository checks.** TypeScript, the production extension build, the generated manifest check, the Worker configuration check and two existing Chromium harness tests (History grouping and keyboard comment actions) passed. The standard `npm run check` stopped in Vitest. Its first run timed out in the Google and load-detection suites and while starting the anchor test worker. Both API suites passed all 25 tests when rerun with a longer per-test timeout. A second full run with two workers also hit timing limits in the API/load suites. Running the anchor suite alone still exceeded Vitest’s 60-second worker startup limit before any assertions ran.

## 3 December 2026 — share-flow wireframes ready for visual design

[Milestone 2 · Share flow wireframes](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=469-2) contains all eight source states in order: conversation before sharing, share panel, failed share, link copied, stop sharing, share again, guest sign-in and change name. Each frame is 600 × 800 with an 80 px gap. Compared all eight Figma renders with the [reference PNGs](wireframes/share-flow/png/) and checked all 253 source text layers and 300 flex containers against the HTML. The measured layer bounds agreed within 1.1 px.

Mapped the file’s text/secondary, base/fill, border/soft border, primary key/text/accent, white and error-text colours, plus the 12, 13, 14, 16 and 18 px body-size variables. The 10 px initials use a literal size. Warning amber (`#fff4e0`, `#6b4200`) and the error background (`#fdeeee`) are marked as placeholders in the layer names. The source’s dark-red error detail (`#8f1414`) also has no matching semantic token.

Visible differences across the frames are the requested Blob mascot, History, Single and Private room rail icons, Close, File, Check and the unchecked checkbox in frame 6. Link, globe, pin and warning retain the source vectors. Inter glyph rendering and fitted single-line tracking differ slightly from the browser PNGs. The sheet positions, wording and source order were preserved.

## Approved design review

**3 December — share flow wireframes, handoff to Codex for Figma.** Eight wireframes of sharing a comment (Milestone 2, step 3), each the drawer at its real 600 × 800, are in [docs/wireframes/share-flow/](wireframes/share-flow/README.md): a plain `.html` per frame (no script, inline styles, real text) and a `.png` of each at twice the size. They are wireframes for the maintainer to design from, not approved designs, and nothing in them is built. The README lists the frames, the measurements and tokens used, which behaviours are decisions and which are open, what is not drawn, and how to bring them into Figma: a new page, editable layers, no changes to wording or layout, and nothing on the Approved for Implementation page.

- **What Claude checked.** Each page was rendered in headless Chromium at 600 × 800: Inter loaded, nothing is clipped, no button text is squeezed, and every sheet fits inside the drawer. Frames 1, 2, 4 and 8 were looked at.
- **Decided the same day and recorded in MILESTONE-2.md:** "Change name" replaces "Switch account" in the share panel; the name changes everywhere; Share is off while the name field is open; a first share uses the same panel.

**1 December — authentication screens, frontend handoff to Claude.** In a configured extension, **Sign in** on the popup welcome or **Login** in its footer opens the method chooser. **Continue with Google** uses the existing background sign-in. Email entry and sending are disabled in the shipped popup until an email service is connected. The drawer retains direct Google sign-in. [Approved authentication section](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=399-5176)

- **Visual QA.** Run `npm run preview:auth` and open [the local preview](http://127.0.0.1:43118/). Choose a starting screen and request outcome. Use a sample address and any six digits. The preview exercises validation, sending, changing the address, six-digit auto-verification including paste, retry, resend cooldowns, expiry, both attempt-limit states and the signed-in popup. Its in-memory service is under `tests/visual/auth/` and is excluded from the extension. The character picker remains deferred.
- **Endpoint integration.** The service contract is `EmailService` in `entrypoints/popup/auth/EmailAuth.tsx`. Connect it in `entrypoints/popup/Popup.tsx` through validated background messages. A successful send or resend returns a challenge ID, masked address, expiry and next resend time in epoch milliseconds. A failed replacement leaves the previous challenge valid. Verification returns accepted, incorrect, expired or locked. An interrupted verification retries with the same attempt ID. Claude owns code delivery, server-side limits, idempotency and session creation.
- **Reopening the popup.** Have the background supply the active challenge through `resume` and the editable address through `initialEmail` where available. The UI starts with an empty code and uses the original deadlines. After email verification succeeds, refresh the actual account and onboarding state before showing the signed-in popup. Keep typed digits out of persistent storage.
- **Verified locally.** `npm run check` passed with 166 unit tests. `npm run test:auth-ui` passed all three Chromium flows against the visual preview. `npm run test:e2e:harness -- --grep "signing in:" --timeout 180000` passed all five existing sign-in flows with stand-ins. Visually inspected the 450 × 500 chooser and code-entry screen. Live email delivery and cross-popup challenge restoration await the background and server integration.

**1 December — icon tooltips.** Hovering over History or reaching it with the keyboard shows **Your history** to the left of the icon. The drawer rail, avatar and icon-only close and reply controls use the same themed label. Opening the avatar menu hides its tooltip. The comment card also labels its close, send and add-reaction icons. The decorative mascot has no action. [Figma History tooltip](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=136-2618)

- **Handoff for Claude.** Include `overlay/components.tsx`, `overlay/views.tsx`, `overlay/feedback.tsx` and `overlay/tag.tsx` alongside the stylesheet, browser tests and status file listed below. The tooltip and menu-ring changes share those files.
- **Verification.** `npm run check` passed with 165 unit tests. Three focused real-extension Chromium tests passed for drawer tooltips, avatar dismissal and keyboard access to comment actions. The 360 px guest test initially ran with sign-in enabled and passed when rerun with the sharing server disabled as the test expects. A separate Chromium capture with stand-in extension APIs confirmed the History label and pointer fit at 360 px.

**1 December — drawer avatar menu, ready for Claude to commit and push.** Opening the avatar menu gives the whole card a crisp 2 px inner ring and a 4 px outer ring. The rings use the active theme and stay visible when keyboard focus moves into Settings. [Light Figma frame](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=32-3418) · [Dark Figma frame](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=39-6958)

- **Files to commit together** on `milestone-2-shared-threads` are `overlay/style.css`, `tests/e2e/blob.spec.ts` and `docs/STATUS.md`. The menu change is in the working tree on top of Google sign-in commit `6b6d631`.
- **Verified locally.** `npm run check` passed with 165 unit tests. Both focused tests passed with the real extension in Chromium using `npm run test:e2e -- --grep "clicking outside the avatar menu|drawer remembers appearance" --timeout 180000`. They cover the light and dark rings, keyboard focus inside the open menu, outside-click dismissal and appearance after reopening or reloading.

The [email templates](email/README.md) cover the planned sign-in code, the maintainer's existing plain-text feedback notification and a proposed receipt for the person who submitted feedback. The current form confirms delivery inside Blob and collects no email address.

Bottom navigation, 28 November. The compact guest bar measures 319 × 48 px. Its three tool slots are each 40 × 32 px. Activating the gray guest avatar reveals the disabled Sign in control in a 395 × 48 px bar. Escape closes that control and returns focus to the avatar. The expanded tools show the Inbox label. The two guest frames show the visual states. Opening the second state by click or keyboard is an implementation choice. [Approved guest frames](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=271-6442)

Compared the production overlay in Chromium with the approved [compact](screenshots/22-guest-navigation.png) and [avatar-open](screenshots/23-guest-navigation-profile.png) appearances. Two focused real-extension browser tests passed, covering both frame sizes, keyboard use, hover labels and the 360 px layout. `npm run check` passed with 79 unit tests, the production build and the manifest check. The next section in page order is Comment tags.

Drawer appearance, 28 November. Blob saves Light, Dark or System in extension storage on this device. The avatar menu shows a sun, moon or monitor icon beside each option. Three focused real-extension tests passed in Chromium, covering Dark after closing and reloading, System following a device appearance change, avatar menu dismissal and the guest drawer at narrow width. `npm run check` passed with 79 unit tests, the production build and the manifest check.

Avatar menu, 28 November: clicking elsewhere in the drawer or on the website dismisses the profile menu. A focused real-extension test in Chromium verified both paths, that selecting an appearance keeps the menu open, and that the website receives the dismissing click. `npm run check` passed (78 unit tests, production build and manifest check).

The [Approved for Implementation page](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=297-6696) is the visual reference for all six sections. Review Welcome and Empty state, Bottom navigation, Comment tags, Feedback, History and Activity using the production build. New demo captures in `docs/screenshots/` show the guest flows, profile appearance menu, feedback hover state and expanded History. Captures use the production overlay in headless Chromium with stand-in extension APIs.

Account examples use local guest data. The on-page comment card supports local reactions. Feedback supports rating and text entry; Submit sends through the feedback relay (see "Known problems and limitations" for what is still to finish). Signed-in examples remain outside the implemented guest flows. Manual Chrome visual sign-off is pending.

Keyboard and feedback review, 27 November: Tab to a comment, then to its reaction and reply actions. Escape in the emoji picker closes it and returns focus to the smiley; another Escape closes the card. During a feedback send the rating, text and Submit controls are locked. Closing and reopening the drawer on the same loaded page retains the pending request and draft. Success clears the draft; failure keeps it for retry. The draft is held in memory.

Verification for these changes: `npm run check` passed (78 unit tests, production build and manifest check). Six focused browser tests passed with `test:e2e:harness`, including a delayed, failing stand-in relay and keyboard-only dismissal. The keyboard regression also passed against the real extension in Chromium with `npm run test:e2e -- --grep "keyboard can reach" --timeout 90000`. No live feedback was sent.

## What works

- First-time welcome in the toolbar popup, from the Figma frame "Main/welcome" (node 27:319). On a fresh install the first click on the Blob toolbar button shows the picture, "Leave a thought right where it belongs.", **Sign in** (shown switched off, because signing in is Milestone 2) and **Continue as a Guest**. It shows on any page, including Chrome's own pages where Blob cannot run. Continuing is remembered, the popup becomes the usual one, and the drawer on the page no longer asks. Differences from the frame: the frame is the 600 x 800 drawer, so only its centre content is used, in the 450 x 500 popup; the line under the heading keeps the drawer's wording ("Start as a guest to save your comments on this device") because the frame's wording promises sign-in. The drawer keeps its own copy of the welcome for anyone who reaches it without having answered.
- Closing the drawer: pointing at the close button, or reaching it with the keyboard, turns its corner red (`#FF5252`) and the cross white, from the Figma frame "Main/welcome/close" (node 352:2041). The change fades in over about a tenth of a second. Checked by a browser test with stand-ins and a screenshot compared with the frame (`docs/screenshots/19-close-hover.png`); not seen in real Chrome.
- Motion, first pass after a review against Emil Kowalski's design-engineering guide (27 November 2026). The shared rules are in `overlay/motion.css`.
  - **Leaving.** The drawer, the comment card and the reaction choices now fade back the way they came when closed (160, 120 and 100 thousandths of a second), instead of vanishing. `overlay/presence.tsx` keeps a closed element on screen for that moment, out of reach of the pointer, the keyboard and screen readers. The navigation label now fades out as well as in.
  - **Pressing.** Buttons, pins, pills and icons shrink slightly while held. The tab's mascot and the close cross do the same.
  - **One greeting.** The tab comes fully out to say hello once per page load, not every time the drawer closes.
  - **Less motion.** For people who ask their system for reduced motion, colour and opacity fades stay and movement goes. Before, everything was switched off, including the close corner's red fade.
  - Closing the drawer now returns keyboard focus to the tab when the tab appears, instead of one frame later. The frame-later version stopped working once Escape was handled from inside Blob's own shadow tree.
  - Checked by a browser test with stand-ins, and the maintainer tried it in real Chrome on 28 November 2026 and said it feels right. Not watched in slow motion.
- Motion, second pass from the same review (28 November 2026).
  - **Arrivals can be interrupted.** The drawer, comment card, reaction choices and tab now arrive by transition from a starting look (`@starting-style` in `overlay/motion.css`) instead of fixed animations, so closing something part-way through opening turns it around smoothly.
  - **They grow from where they belong.** The card grows, barely, out of the element it is pinned to, whichever side it ended up on; the reaction choices grow out of the smiley even when they had to be shifted to fit. Both start at 95 to 97% size, not 85%.
  - **The tab.** Reached with the keyboard it is simply there, with no slide. It tucks away quicker (170) than it comes out (240).
  - **The highlight pulse** is a halo that fades and grows slightly, which the browser can do without redrawing; before, it animated a shadow.
  - **Hover.** The Activity preview waits 300 thousandths of a second and fades in, so it does not flash while the pointer passes down the list. The first navigation label waits the same; once one has shown, the rest are immediate. Hover looks on the tab, pins, close corner and emoji apply only where there is a pointer that can hover, so a tap on a touch screen does not leave them stuck.
  - **Consistency.** One easing curve (`--ease-out`) everywhere; every chevron turns the same way.
  - **Popup.** "Open" fades in on a recent website; the card eases up once when the welcome screen is answered. Opening the popup normally has no animation.
  - Checked by browser tests with stand-ins, and the maintainer tried it in real Chrome on 28 November 2026 and said it feels right. Not watched in slow motion.
  - Not done: the old round-button rules still in `style.css` and the unused `BlobButton` in `components.tsx` were left alone, because the tab still inherits from them and another change was in progress in that file. The Activity preview waits every time; only the navigation labels have the "rest are immediate" behaviour.
- Toolbar popup, rebuilt from the Figma "Chrome popup" guest frame, at 450 x 500. Layout follows the 450 x 500 Figma frame (node 341:1937): margins, card padding and corners, gaps between blocks, the centred message, the picture's size, and "Recent websites" 18px above the card's edge. Text, buttons, the website card and the tick box keep their sizes from the 800 x 600 frame, because the smaller frame is a 62.5% scale of it and its 8-10px text would be hard to read (the maintainer's choice). "Recent websites" shows four: the current website, a Guest chip, "Use Blob on this page", an "Always show on ..." tick box that asks Chrome for access to that one website and gives it up again when unticked, and "Recent websites" with a count each. Pointing at a recent website widens it and shows "Open". Pages Chrome blocks get an explanation and nothing to press. "Login" is shown switched off, because signing in is not built.
- Blob tab (48 × 96) docked to the left or right edge: tucked at rest, slides out when the pointer comes near or it has focus, tells a click from a drag, and remembers its edge and height. It keeps clear of scrollbars: it sits inside a scrollbar that belongs to the page's own scrolling area or floats over the content, and its tucked part is cut off rather than drawn over the scrollbar.
- Comment tag on the page, from the Figma "Comment tags" section: clicking a pin opens a card beside the element with "Pinned to …", the comments (name, time, text), replies grouped under the comment they answer with an "N replies" bar that expands and collapses, and an "Add a comment" bar. The same card is used to write the first comment, and it stays open after posting. Resolve is in the card's header.
- Reactions on a comment, from the Figma frame "Comment with emoji hover" (node 271:7602). Pointing at a comment shows a smiley, the reactions already given, a divider and Reply. The smiley opens six reactions to choose from (👍 ❤️ 😂 😮 😢 🙏) in a pill that floats just above it, following a chat-app reference the maintainer supplied; it drops below the smiley when there is no room above, and goes away on a choice, a click elsewhere, or any scrolling. A chosen reaction stays under the comment as a grey pill with its count, and pressing that pill takes it back. Reactions are the guest's own and are saved on the device, so a count is always 1. A comment with reactions keeps them in view when not pointed at; only Reply steps back. Replies can be reacted to as well. The floating pill and its six emoji come from the maintainer's reference, not from a Figma frame. The reference also has a "+" for choosing any emoji; that is left for a later update. Reactions appear only in the on-page card, not in the drawer's conversation view. Checked by unit tests, a browser test with stand-ins and screenshots compared with the frame (`docs/screenshots/20-reaction-choices.png`, `21-reaction.png`); not seen in real Chrome.
- Injected drawer with Welcome ("Continue as a Guest"), Activity for the current website, History (Websites and Resolved) and a conversation view.
- Add a Blob: choose an element (mouse, or Tab then Enter), write a comment, see a numbered pin. Escape cancels. The page can be scrolled while choosing, including pages that scroll inside their own panel, as many web apps do. (Fixed 27 November 2026: the layer that stops clicks reaching the page also stopped the wheel reaching such panels. Blob now passes the wheel on to the panel under the pointer. Covered by a browser test with stand-ins, and the maintainer confirmed it in real Chrome on the website where it had been stuck. A panel scrolled this way moves in steps, without the browser's smooth glide, and touch-screen dragging inside a panel is not handled.)
- Replies, resolve, reopen, delete with confirmation.
- Saving, saved and failed states. A failed save keeps the text and offers Try again without duplicating.
- Drafts are kept in the browser until posted.
- Pins follow their element; a missing or ambiguous element shows "Location unavailable" and can be reattached.
- Single-page app navigation, and removal from the page when site access is taken away.

## Milestone 2, step 1: the sharing server

Built 28 November 2026 in `worker/api/`. **Only a test copy is deployed (`blob-api-test`, with its own database `blob-test`); the real service is not. The extension does not call either. Google sign-in is not built**, so the only way to have an account is a test-only sign-in that the real service cannot have.

What exists:

- A database layout for accounts, sign-in fingerprints, sessions, shared conversations, comments and limit counters.
- Requests to share a conversation, read one by its link, reply, delete your own reply, stop sharing, list what you share, change your name, sign out, and delete your account.
- The four link-expiry choices, checked on every read and reply, with a timer that deletes what has run out.
- Firm per-person limits counted in the database.
- A check, part of `npm run check`, that fails if the test-only sign-in could be switched on for the real service.

How it was verified:

| Check | Result |
| --- | --- |
| Access rules (`tests/unit/api.test.ts`, 28 tests) | Pass. Run against the real request handler and the real database statements, with a stand-in database built on SQLite, which is what Cloudflare's database is. Covers: nothing shown without signing in; reading and replying with a link; retries never repeating; only the owner stopping; all four expiry choices at their exact deadline with a controlled clock; a fresh link on sharing again; deleting your own reply only; account deletion removing everything of yours and nothing of anyone else's; limits holding against a burst; bad input refused; "busy" when the database fails. |
| 150-person load test in the unit tests | Pass. About 2,200 requests and 620 replies, one in ten sent twice on purpose: none failed, none lost, none doubled. The heaviest request needed 6 database statements, against 50 allowed. |
| CI on the pull request ([aboki-jay/blob#2](https://github.com/aboki-jay/blob/pull/2), run 13 on `03095c2`, 28 November 2026) | Pass, read from the logs. The server's tests and the 150-person load test passed on CI's Linux machine as they do on the development machine (2,217 requests, 616 replies, 57 sent twice, heaviest request 6 statements). The worker configuration check passed. Browser tests: stand-in run 30 passed and 1 skipped; real-extension run 25 passed and 6 skipped. |
| The load test noticing faults (5 tests) | Pass. A dropped reply, a doubled reply, an invented comment and a single refused request each make it fail. |
| The same load test against the server on Cloudflare's own runtime and database engine, run locally with `wrangler dev` | Pass, twice: once with every wave of 150 fired at the same instant, once spread over two real minutes. This also confirmed the database statements work on the real engine, not only the stand-in. |

| Every kind of request, once each, against the test copy on Cloudflare (`npm run test:smoke`, 41 steps) | Pass, after one fix. The first deploy failed at deleting an account: Cloudflare's database refuses a text pattern longer than 50 characters, which neither the stand-in nor `wrangler dev` does. The statement no longer uses a pattern, and the stand-in now refuses them. |
| **The 150-person load test against the test copy on Cloudflare**, spread over two real minutes, with the one-second pass mark (`--real-time --judge-time`), run twice | **Pass, both times.** No request failed, no reply lost or doubled. 95 in 100 reads arrived within 392 and 446 ms; 95 in 100 replies within 446 and 494 ms. Figures are in [MILESTONE-2.md](MILESTONE-2.md), "Load test results so far". |
| The same with every wave of 150 fired at the same instant (harsher; times not judged) | Pass on correctness. Responses queue to about 1.4 seconds. |
| The agreed load test again, twice, the same evening after Google sign-in was added to the server | Pass both times: nothing failed, lost or doubled. Slower than the afternoon: 95 in 100 reads within 966 and 870 ms, replies within 929 and 834 ms. A request that touches no database took 632 ms at the same mark straight afterwards, so the extra time was the connection, not the server. Details in MILESTONE-2.md. |

The load test now ends with all 150 people deleting their accounts, so the test copy is left empty; the database was counted afterwards and held nothing.

Not verified:

- The timer that deletes expired conversations has only been run by calling it directly, and its three statements by hand on Cloudflare's database (accepted). Cloudflare's scheduler is set to run it every 15 minutes on the test copy, but no run of it was watched.
- The Cloudflare timings are from one afternoon, one connection and an empty database. Nothing is known about other regions or a database holding months of conversations.
- The real service has no `FINGERPRINT_KEY` secret yet, and must have its own before anyone can sign in to it. (The test copy was given a random one on 28 November 2026.)
- The local timings in MILESTONE-2.md come from one development machine and say nothing about production.

Decisions made while building, for the maintainer to know:

- A sign-in lasts 30 days. It is fixed, not extended by use, so that reading costs no database write.
- Limits: 30 replies a minute and 1,000 a day per person; 30 new shares a day; 20 sign-ins an hour; 500 comments in a conversation; 200 comments uploaded when sharing.
- A reply that the owner carries over from an earlier link is stored under the owner's account, shown under the name it came with, and flagged as carried over. The server deleted the earlier copy, so it cannot check who really wrote it, and does not pretend to.
- The first comment of a shared conversation cannot be deleted on its own. Stopping sharing is how a conversation is taken down.
- Requests live under `/api/v1`, leaving `/t/<code>` free for the recipient's page.

## Milestone 2, step 2: signing in

Built 28 November 2026. The four decisions behind it are in [MILESTONE-2.md](MILESTONE-2.md), "Google sign-in decisions".

What exists:

- The popup welcome and footer open the sign-in chooser. The drawer welcome and profile menu open Google directly. A guest-only build keeps sign-in switched off.
- Signed in: the popup shows the name and its initials where "Guest" was, and **Sign out** where "Login" was. The drawer's profile shows the initials, the name, and "Signed in · comments stay on this device", with **Sign out** in its menu.
- Signing in uploads nothing. Comments stay on the device, signed in or not, until sharing is built.
- A fixed extension ID, `afckmoackeidmenkdkpegmhfjcbnkdac`, and one new permission, `identity`. Chrome shows no install warning for it.
- On the server: `POST /api/v1/sign-in/google`, which checks Google's signed note before starting a session.
- The test copy on Cloudflare has this, and its own random `FINGERPRINT_KEY`.
- The maintainer's local build points at the test copy through `.env.local`, which Git ignores. CI and anyone else's build have no server address, so signing in is switched off there. The build made for the real-extension browser tests (`--mode e2e`, written to `.output/chrome-mv3-e2e`) is marked so that it ignores the address even on the maintainer's machine: tests expect signing in switched off and must never reach a real server. Before 1 December 2026 it did pick the address up, which is why one guest test ran with sign-in enabled.

How it was verified:

| Check | Result |
| --- | --- |
| Server: Google sign-in (`tests/unit/api-google.test.ts`, 20 tests) | Pass. The tests play Google's part with their own signing keys; the server's checking code is the real one. Accepted: a note signed for Blob; the same person recognised again with the name they chose kept. Refused: a note for another app, a note signed by someone else, a note altered after signing, an unsigned note, an expired or future-dated one, one from another issuer, one answering a different sign-in. Also: only a scramble of the Google account number is stored; no client id means no such request; no scrambling key means everyone is refused; Google's keys are fetched once and looked up again when Google changes them. |
| Extension: signing in and out (`tests/unit/account.test.ts`, 30 tests) | Pass. With stand-ins for Google's window and the server. Covers: Google is asked for `openid profile` only; comments are neither changed nor sent; closing the window changes nothing; every kind of failure leaves the person a guest; the secret is stored apart from the name and never returned to a screen; expiry signs out quietly; signing out works with no connection. |
| Browser tests with stand-ins (4 new, in `npm run test:e2e:harness`) | Pass. The popup's welcome, the signed-in popup, staying signed in after reopening, a very long name, signing out; closing Google's window; a failure and a retry; the drawer's welcome and profile menu; expiry; and a copy with no server staying switched off. |
| The test copy on Cloudflare | The new request is deployed. A well-formed forged note, a note for another app, an unsigned note and nonsense were each refused with 401, which also shows the server can fetch Google's real keys from Cloudflare. `npm run test:smoke` passed again afterwards (41 steps). |
| `npm run check` | Pass: 165 unit tests, the build, the manifest check (now `activeTab`, `identity`, `scripting`, `storage` and the fixed ID) and the worker check. |
| Screens looked at | Screenshots 24 to 28 in `docs/screenshots/`, made with `node scripts/sign-in-screenshots.mjs` using the stand-ins. |

Not verified:

- **A real sign-in: reported working, 28 November 2026.** The maintainer loaded the build in Chrome, signed in with Google and said it worked. Which of the six hand steps were covered (reopening the popup, the drawer's profile menu, signing out) was not written down. The test copy's database agrees as far as it can: one Google identity, one account, one live session, and no shared conversations or comments, so nothing but the sign-in reached the server. A live session remaining means either sign-out was not tried, or they signed in again afterwards; the count cannot tell which. Before that: the maintainer added `https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/` to the Google client's **Authorised redirect URIs** on 28 November 2026, and Google accepts it: asked for Blob's sign-in page with that address, Google showed its sign-in page; asked with a made-up address, it showed its error page (checked from the command line, without signing in). No agent has watched a real sign-in; this rests on the maintainer's report and the database count.
- **CI has now run all of the sign-in work and passed** ([aboki-jay/blob#2](https://github.com/aboki-jay/blob/pull/2), run 15 on `2e5e8ac`, 2 December 2026, read from the logs): 244 unit tests in 13 files, the manifest check with the `identity` permission and the fixed ID, the worker check; browser tests with stand-ins 45 passed and 1 skipped; **the real extension in Chromium 26 passed and 20 skipped**, the skipped ones being those that need stand-ins, which includes every sign-in test. So CI shows nothing in the real extension broke; it does not exercise signing in. Earlier note, kept for the record: the real-extension browser tests had not run on CI since sign-in was added (the commits were not pushed). They were run on the development machine on 1 December 2026, with the tooltip and avatar-menu changes also in place: **25 passed, 11 skipped, 1 failed** in a 13-minute run in which single tests took up to 45 seconds. The failure was "nothing typed into the page is stored", at a 5-second wait, not at its privacy checks; run alone straight afterwards it passed in 18 seconds. So no clean full real-extension pass has been seen locally, and CI is still the run to trust. The stand-in run the same evening: 36 passed, 1 skipped (two tests whose browser crashed at start-up in the full run passed when re-run).
- Whether Chrome keeps the background alive for someone who leaves Google's window open for many minutes.
- The signed-in looks were built from Blob's existing pieces, not from a Figma frame. The Approved for Implementation page was not consulted for signed-in states in this step, so a design review is still owed.

Known gaps, on purpose:

- **The bottom navigation works with sign-in but is not yet drawn to the design.** The maintainer split the work on 28 November 2026: the interface is a separate pass (Codex), from the Figma frames [Expanded view/Active user](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=271-7154) and [Collapsed view/Guest](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=271-7183); the function is done here. What works now, covered by a browser test with stand-ins: a guest's **Sign in** control signs in (it stays switched off where Blob has no server); a failure says "Couldn’t sign in. Try again."; once signed in the avatar shows the person's initials and Sign in goes; expanded and signed in, **Resolved** shows the real number of resolved conversations on the device. `GuestNav` in `overlay/components.tsx` is given `account` and `resolvedCount`, described in its comment. Left for the interface pass:
  - The guest's Sign in control appearing when the avatar is **pointed at** (it appears on click and keyboard today), and the frames' exact sizes, spacing and colours. The initials, the count and the failure message use plain placeholder styles (`.nav-initials`, `.nav-count`, `.nav-note`).
  - **The frame shows a count beside Inbox. There is no Inbox**: it is outside Milestone 2, so there is no number to show and none must be invented. Inbox stays switched off, without a count, until it is built.
  - What the signed-in avatar does when pressed is not in the frame; today it does nothing, and signing out is in the drawer's profile menu and the popup.
- Comments still show the guest "G" beside them when signed in, because they are still local guest comments.
- Changing the display name, the Google photo and deleting the account are step 6. Until then PRIVACY.md says to write to the project to have a server account deleted.
- A build for the Chrome Web Store must leave the manifest `key` out. `npm run build:store` does that since 4 December 2026 (see the top of this file). Publishing is still the maintainer's step.

## Milestone 2, step 7: signing in by emailed code (popup)

### 2 December 2026 — sign-in email design handoff to Claude

Updated [the HTML email](email/sign-in-code.html), [its README](email/README.md), [artwork credits](../THIRD_PARTY.md), this entry and eight local previews. The subject is **Your Blob sign-in code** and the hidden inbox preview is **Enter this code in Blob within 10 minutes.**

Serve the [transparent logo](email/assets/logo.png) (48 × 48, 4,467 bytes), [light banner](email/assets/banner.png) (1,024 × 400, 122,595 bytes) and [dark banner](email/assets/banner-dark.png) (1,024 × 400, 122,954 bytes) under their filenames at `https://blob.davidokunlola.com/email/`. The dark banner is a losslessly optimized 2× PNG export from the [dark frame’s Header](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=450-4362). Both themes use the same wording and the footer tagline **Drop a thought. Start a conversation.**

Exact replacement plain-text body:

```text
Verify your Blob sign-in

We received a request to sign in to Blob with the following code. Enter it in Blob where you started signing in.

{{{CODE}}}

If you didn’t try to sign in to Blob, you can ignore this email. The code stays active for 10 minutes.
```

Local Chromium previews at [320px with images](screenshots/sign-in-code-320-images-shown.png), [320px blocked](screenshots/sign-in-code-320-images-blocked.png), [640px with images](screenshots/sign-in-code-640-images-shown.png) and [640px blocked](screenshots/sign-in-code-640-images-blocked.png) cover both `004219` and `918273`. The image requests resolve from local PNGs or are blocked for these captures. Hosted delivery and mail-client rendering await Claude’s deployment.

Dark previews at [320px with pictures](screenshots/sign-in-code-320-dark-images-shown.png), [320px blocked](screenshots/sign-in-code-320-dark-images-blocked.png), [640px with pictures](screenshots/sign-in-code-640-dark-images-shown.png) and [640px blocked](screenshots/sign-in-code-640-dark-images-blocked.png) use the same layout. Chromium displayed exactly one banner in each theme. Removing the style block restored the light palette and light banner even with a dark preference. The code remained a single selectable text run in all eight cases. The 5,129-byte HTML contains only the three approved asset addresses and no links.

All nine email-code browser flows passed with `npm run test:e2e:harness -- --grep "email code:"`. `npm run check` passed typechecking and 240 of 242 unit tests. The expected differences in `tests/unit/api-email.test.ts` were “uses docs/email/sign-in-code.html exactly” and “uses the documented subject and plain-text body”. Claude should sync the Worker template, include the transparent logo and dark banner in the image deployment, then check both themes in a real inbox.

Built 1 December 2026, from the maintainer's brief and the frontend handoff above. The decisions and the choices made while building are in [MILESTONE-2.md](MILESTONE-2.md), "Sign-in code: as built".

What exists:

- **Server** (`worker/api`): `POST /sign-in/email/request` and `POST /sign-in/email/verify`; a second migration, `0002_email_codes.sql`; the email sent through Resend from `OTP_FROM` using the approved template; the rules (10 minutes, five wrong tries, one a minute per address, replacement, failed sends changing nothing, a retried try answered once).
- **Extension**: the `EmailService` contract in `EmailAuth.tsx` is connected in `Popup.tsx` through three checked background messages. The background starts the session; the popup is told only the outcome and then asks who is signed in and whether the welcome is answered. Reopening the popup restores the pending code with its original deadlines and an empty field.
- The approved popup layout, copy, auto-verification on the sixth digit and paste handling are unchanged: `EmailAuth.tsx` and its styles were not edited. The drawer still offers Google only, and the Blob tab is as designed.
- **Not built**: the recipients' web page half of step 7 (it waits for step 4), and asking an email account for its display name before a first share or reply (steps 3 and 4). Until then such an account shows as "Blob user".

What ran, all on the development machine on 1 December 2026:

| Check | Result |
| --- | --- |
| Server rules with a mail stand-in (`tests/unit/api-email.test.ts`, 47 tests) | Pass. Success; a code with leading zeros; delivery failure; resend; a changed address; the exact 10-minute deadline; lockout on the fifth wrong code, also when wrong codes arrive together; an interrupted check answered once, for both wrong and accepted tries; one request a minute, also when requests arrive together; the daily and hourly caps; nothing readable stored; the email matching `docs/email/` word for word; the request to Resend (address, key in the header only, User-Agent, idempotency key). |
| Extension and server together, no browser (`tests/unit/email-flow.test.ts`, 23 tests) | Pass. The extension's real sign-in code talking to the server's real request handler, with the mail stand-in. Covers the same journeys plus: the popup reopening; the digits never stored and the address never on disk; guest comments untouched and unsent; the page's copy of Blob refused and told nothing. |
| `npm run check` | Pass: 236 unit tests in 12 files, the build, the manifest check and the worker check (which now also fails if Resend's key or the stand-in address is written in the configuration). |
| `npm run test:auth-ui` | Pass: all 3 flows of the visual preview. |
| `npm run test:e2e:harness` | Pass: 45 passed, 1 skipped. Nine are new and drive the real popup: typing a code, pasting one, reopening, delivery failure and failed resend, a successful resend, a corrected address, a dropped connection and Retry, lockout and expiry across reopening, and switching to Google while a code is pending. Their server is a small imitation with a local inbox. |
| `npm run test:e2e` (the real extension in Chromium) | Pass: 26 passed, 20 skipped, none failed, in 6.9 minutes. This is the first clean full real-extension run seen on this machine. The 20 skipped are the tests that need stand-ins, which includes every sign-in test: against the real extension, signing in is switched off in the test build on purpose. So this run shows the changes broke nothing in the real extension; it does not exercise email sign-in. |
| On Cloudflare's own runtime and database engine, locally (`wrangler dev --env test`, both migrations applied to the local database) | `npm run test:email` passed all 26 steps, with this machine as the mail stand-in: the email's sender, subject, text and HTML; the request to the email service; one a minute; wrong, retried and accepted tries; lockout; a failed delivery; a corrected address. `npm run test:smoke` (41 steps) and the 150-person load test, fired all at once, still pass there. |

Not verified, and what it takes:

- **How the real email looks and how fast it comes.** It arrived and worked (see below), but nothing was written down about how long it took, whether it went to the inbox or to spam, how the template renders in the maintainer's mail app, or what the inbox preview reads.
- **Journeys beyond the first one, with real email**: a resend, a corrected address, a wrong code, expiry and lockout have only been run with the mail stand-in.
- **The real extension, by hand.** Chrome's own `chrome.storage.session` holding the pending request across a real popup closing and reopening is covered only by stand-ins.

On the deployed test copy, 1 and 2 December 2026:

| Check | Result |
| --- | --- |
| The sending domain's public records | Present: the signing key at `resend._domainkey.auth…`, and the bounce (MX) and sender-policy (SPF) records on `send.auth…`. No DMARC record, which is optional. Whether Resend's dashboard says Verified cannot be seen from here; a real email being delivered implies it does. |
| Migration `0002_email_codes.sql` applied to `blob-test`, and the new version deployed (by Claude, at the maintainer's request) | Done. Both new tables exist; nothing left to apply. `npm run test:smoke` passed against the deployed copy before and after the key was set (41 steps). |
| `RESEND_API_KEY` set on `blob-api-test` (by the maintainer) | Present, by name. Before it, a code request answered "not found"; after it, a deliberately invalid address is refused as "invalid" and a made-up code answers "expired". Neither check sends an email. |
| **A real code, received and entered by the maintainer in Chrome** | **Reported working, 2 December 2026.** The test database agrees as far as counts can: one email identity, one code issued and used, no wrong tries, no code left waiting, one live session, and still no shared conversations or comments. |

One thing this settles from step 2: the Google session that was live on 28 November is gone and one session remains, so signing out does reach the server.

The designed email (2 December 2026). The maintainer designed a new sign-in email, light and dark, with a mascot and a banner. Three decisions are recorded in MILESTONE-2.md under "Sign-in email design decisions": it says "sign in" not "sign up"; its pictures are served from `https://blob.davidokunlola.com/email/`; and it has a dark version for mail apps in dark mode. The interface pass (Codex) built the template; its handoff is the entry above dated 2 December.

What Claude did with it, and what ran:

| Step | Result |
| --- | --- |
| The finished template checked against the agreed rules | One code slot; no links, forms or scripts; the only addresses are the three pictures; "sign in" wording with no "sign up"; the hidden preview line; light by default with one dark-mode rule. Looked at Codex's captures at 640px dark and 320px with pictures blocked. |
| Copied into the server (`worker/api/src/email-template.ts`), tests updated | `npm run check` passes: 244 unit tests in 13 files, the build, the manifest check and the worker check. The tests that pin the server's copy to `docs/email/` pass again, and now also require no links and no address but Blob's three pictures. |
| `worker/email-assets/`, the picture address | 8 unit tests pass, including two that tie it to the template: every picture the email names is one it serves and exists as a PNG of sensible size, and it serves nothing the email does not use. `npm run check:worker` guards it against logging, a `workers.dev` address or any other address. |
| The picture address, live | Deployed first by the maintainer (light banner and mascot), then by Claude at the maintainer's request to add the dark banner. All three addresses answer with files identical to the project's; `/`, `/email/`, another file name, `/api/v1/health` and `/t/abc` answer "Not found"; no cookie is set. |
| On Cloudflare's runtime locally | `npm run test:email` passes with the new wording, including a new step that the HTML has no links and fetches only Blob's pictures. |
| `npm run test:e2e:harness` | 45 passed, 1 skipped. |
| The test copy redeployed with the new email | Done. `npm run test:smoke` passed against it (41 steps), and email sign-in still answers there. |

**The designed email in a real inbox: reported right, 2 December 2026.** After the redeploy the maintainer requested a code, received the new email and said it looks right. The test database agrees as far as counts can: one code on record, used, with no wrong tries; one live session; no shared conversations. It also shows two email identities, so this sign-in used a different address from the first one, and each address is its own account as designed. Not written down: which mail app it was, whether it was in dark mode, whether the pictures loaded without being allowed, and what the inbox preview line read. Gmail is known to ignore a design's own dark version, so Gmail readers see the light design or Gmail's adjustment of it.

The steps the maintainer followed, kept for the next deploy:

1. In Resend: confirm `auth.davidokunlola.com` shows as verified, and create an API key with sending access only.
2. In `worker/api`: `npx wrangler d1 migrations apply blob-test --remote --env test`, then `npx wrangler secret put RESEND_API_KEY --env test` (paste the key when asked), then `npx wrangler deploy --env test`.
3. From the repository: `npm run test:smoke -- --url <the test copy's address>`, to see the rest still works.
4. `npm run build`, reload Blob at `chrome://extensions`, sign out if signed in, open the popup, choose **Login**, enter an address, **Email me a code**, and type the code that arrives. Record here what happened.

## What was verified, and how

| Check | Result |
| --- | --- |
| Local real-extension run during the approved design pass | Chromium loaded the extension. Six tests passed. Seven were marked failed because closing the browser context exceeded Playwright's 45-second teardown timeout. This run did not establish a clean real-extension pass. |
| `npm run typecheck` | Passes. |
| `npm test` | 114 unit tests pass (28 November 2026). 35 of them are the sharing server: its access rules, the 150-person load test, and a test that breaks the server on purpose to prove the load test notices. The rest: page identity and URL sanitising, storage (reload persistence, failed writes, duplicate-safe retry, concurrent updates, schema versions and the upgrade from version 1, reactions), request validation and permissions, anchoring (repeated text, moved target, removed target, private fields), and the feedback relay's logic with a stand-in for Cloudflare's email service. |
| `npm run build` | Production build succeeds. |
| `npm run check:manifest` | Generated manifest asks only for `activeTab`, `identity`, `scripting`, `storage`, with optional per-site access, and has the fixed ID. No `host_permissions`, `content_scripts` or `web_accessible_resources`. |
| `npm run test:e2e:harness` | 30 browser tests pass, 1 skipped (a popup test that needs the real extension); last run 28 November 2026, including the first-time welcome in the popup, the drawer's close button, scrolling while choosing, reactions, keyboard use of the card, and motion (fading out, pressing, the single greeting, reduced motion). These run the real built overlay script in headless Chromium on the fixture pages, with stand-in extension APIs. Covered: the guest journey through reload, reply, resolve and reopen; separate pages on one website; History grouping; repeated text, moved and removed targets, reattach; Escape; failed save and retry; nothing typed into the page being stored; single-page app navigation; docked tab movement and keyboard use; guest profile, feedback and navigation at 360px; host-page style conflicts; delete confirmation; removal when site access is lost. |
| `npm run test:e2e` on CI | First run (pull request 1): the real built extension in Chromium, 11 of 12 passed, including the popup test. The one failure was a pin-order assumption: Chrome's storage returns saved items in alphabetical key order, not saving order. Pins are now ordered by number, and the harness mimics Chrome's ordering so this class of mistake fails locally too. Later runs passed. The latest, run 4 on commit `a231d7a` (27 November 2026: popup rebuild, 450 x 500 popup, feedback relay), reported success for both jobs, "Types, unit tests, build" and "Browser tests". Only the pass or fail result was read; the logs need a GitHub sign-in, so the test count and whether any test passed only on its retry were not checked. **Run 5, on commit `11fc4cb` (popup welcome, reactions, close effect, scroll fix), failed** in the first browser-test step, the stand-in run that passes on the development machine, so the real-extension step never ran. Runs 6 and 7 failed the same way. The cause, read from the log once the maintainer signed in: the new reactions test pressed a pill to remove it and then checked the remaining pill's text. On CI's faster machine the check ran a few milliseconds before Blob redrew, found two pills, and that kind of check fails at once on two matches instead of waiting. Blob itself was behaving correctly: the reaction was removed from storage and the card redrew a moment later. The test now waits for the pill count first. Two things tried before the log was read turned out not to be the cause: waiting for animations before measuring (kept, it is still sound) and the test page's fonts. Browser tests now also print what Blob was showing whenever a test fails (focus, error messages, positions, requests sent, reactions stored), which is how this was found. **Run 8, on `74030a1`, passed both steps**: stand-in run 24 passed and 1 skipped; real-extension run 20 passed and 5 skipped; no retries. |
| Visual comparison with Figma | Screenshots in `docs/screenshots/` were compared by eye with the welcome, empty, composer, conversation and History frames. |

## Not verified

- Loading the unpacked extension in Chrome and using it by hand.
- The toolbar popup against a real tab, including injection through `activeTab`.
- Chrome's permission prompt: granting, refusing, and revoking from Chrome's settings.
- Persistence across a full browser restart (unit-tested against a fake storage area only).
- Fonts and styles when the overlay runs in Chrome's isolated extension world rather than the page's own.
- `npm run dev`.
- Screen readers. Labels, focus order and focus rings were built in and partly exercised by the tests, but no assistive technology was used.

## Manual walkthrough (about ten minutes)

The maintainer chose to do this before merging Milestone 1 (27 November 2026), and reported on 28 November that Milestone 1 had been checked and was good to go. The steps were rewritten on the 27th to match the design as it was then. They do not yet mention reactions, the saved appearance or the rebuilt bottom navigation.

1. `npm install`, then `npm run build`.
2. In Chrome open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, choose `.output/chrome-mv3`. Pin Blob to the toolbar.
3. Open an ordinary website and click the Blob toolbar button. On a fresh install the popup shows the welcome screen: **Sign in** is switched off; click **Continue as a Guest**. The popup then shows the website's name and icon. (If Blob has been used in this browser before there is no welcome screen. To see it, remove Blob in `chrome://extensions` and load it again; this deletes its saved comments.) Click **Use Blob on this page**; on a website already set to "Always show" the button reads **Open Blob**. The Blob tab should appear docked to the right edge and the drawer should open on Activity.
4. Click **Add a Blob**. Move over the page: elements highlight. Click one. The page's own link or button must not activate.
5. Type a comment in the card that appears and press Enter. A numbered pin appears and the card stays open showing the comment.
6. Reload. Blob is gone (access was for that tab visit only). Click the toolbar button, tick **Always show on …**, and accept Chrome's prompt. Reload again: the pin is back without clicking anything.
7. Click the pin: the comment card opens beside it, not the drawer. Reply, then **Resolve** from the card's header. Open the drawer, go to History then Resolved, and **Reopen**.
8. Move the pointer away: the Blob tab tucks into the edge, and it must not sit on top of the page's scrollbar. Drag the tab up or down, or across to the other edge; reload; it stays where you left it.
9. Click the toolbar button and untick **Always show on …**. Reload: Blob no longer appears by itself. Tick it again: the comment is still there.
10. Open `chrome://extensions` and click the toolbar button: the popup should say Blob can't run on this page, with nothing to press.
11. Quit and reopen Chrome, return to the website: the comment is still there.
12. Open the feedback form in the drawer, pick a rating, write a line and press **Submit**. It should say the feedback was sent, and an email should arrive in the project inbox.

Also worth trying: refuse the permission prompt in step 6 (the popup should say access wasn't granted), a second page on the same website (its comments should be listed separately), and the popup's "Recent websites" after commenting on two websites.

## Known problems and limitations

- The project's contact address is blob@davidokunlola.com (Cloudflare Email Routing, forwarding to the maintainer's inbox; receive-only).
- Feedback: the form's Submit button sends the rating and text to the Blob project through the relay in `worker/feedback/` (see its README). The relay was deployed to Cloudflare on 27 November 2026 at `https://blob-feedback.davidokunlola.com/`, and `FEEDBACK_ENDPOINT` in `lib/feedback.ts` points to it, so Submit is switched on in the real build.
  - Checked against the live relay from a terminal: it answers on that address, answers the browser's pre-check with the headers an extension needs, refuses anything that is not a `POST`, and the per-sender limit was accepted by Cloudflare's free plan. Cloudflare's default `workers.dev` address is switched off and answers 404.
  - The inbox secret (`FEEDBACK_TO`) was set by the maintainer in the Cloudflare dashboard. One real test message was then posted to the live relay from a terminal and it answered `{"ok":true}`. Invalid input is refused with `400`. The maintainer confirmed the email arrived in the inbox.
  - **The per-sender limit is loose.** It is set to 5 a minute, but Cloudflare's limiter counts approximately: 33 invalid requests sent one after another over about two minutes were all let through, and it only started refusing (`429`) during a burst of 60 at once, and then only some of them. It will blunt a flood, not stop a patient sender. A firm limit would need the relay to keep a counter somewhere, which it does not do today.
  - Not checked: Submit pressed in real Chrome against the live relay. The form and the Worker's logic are covered by unit and browser tests with stand-ins only.
  - The domain's own website has a catch-all route that answered for the relay's address at first; the relay has a second, exact route to take priority (explained in the relay's README).

- Bottom navigation (shown while choosing where to comment): collapsed, pointing at or keyboard-focusing an item shows its name in a pill 5px under the bar, from the Figma "Bottom navigation" section (the pill is "Frame 47"). The bar now sits 45px above the bottom of the window to leave the pill room. Expanded, the names are written out and there are no pills. The guest bar shows no count badges, matching the "Collapsed view/Guest" frame; the badges in "Collapsed view/Active" belong to the signed-in bar, which is not built.

- Website cards (popup and drawer) show the website's own icon, falling back to its initial when there is none or it fails to load. In the popup the address comes from Chrome's tab information; on the page it is the icon the page declares. Tested against local fixture icons only. History and "Recent websites" still have no icons, because fetching icons for websites you are not on would contact those websites.

- The first-time welcome in the popup was checked the same way as the rest of the popup (stand-ins, and a screenshot compared with the Figma frame: `docs/screenshots/18-popup-welcome.png`). It has not been seen in real Chrome, and the real-extension test that now covers it has not run on CI yet.
- The popup was checked by opening the built popup page with stand-ins for `chrome.tabs` and `chrome.permissions`, and comparing screenshots with Figma. It has not been opened from the toolbar in real Chrome since the redesign.
- The Figma prototype could not be played (the link needs a Figma sign-in). Interactions were taken from the component variants instead: the recent-website item has "Initial" and "Hover" variants. Anything in the prototype beyond that is not reflected.
- Popup differences from the frame: the ticked state of the tick box uses a standard check mark, because only the unticked state was in the frame; when the website already has comments the heading reads "N Blobs on this website", a state the frame does not show; "Hide Blob on this tab" was dropped because the frame has no place for it.

- The comment tag's header says "New comment" when writing the first comment and "Comment" for an existing conversation; the Figma frames say "New comment" in both. The header's Resolve control is not in the Figma frames.
- Scrollbar clearance is tested only where scrollbars float over the content (the test browser hides them). The classic-scrollbar case inside a page's own scrolling area is handled in code but not covered by a test, and has not been checked in real Chrome.
- Browser tests serve their fixture pages on port 43117. If something else is using that port the tests stop with a clear error.

- `npm run test:e2e` cannot run on the original development machine: Playwright's full Chromium build fails to start there with a Windows "side-by-side configuration" error. It runs on CI. Use `npm run test:e2e:harness` locally on machines like that.
- One browser test failed once locally in harness mode and passed in the next 55 runs; which test and why is unknown. CI retries a failed test once and reports it as flaky if the retry passes.

- See "Not verified" above. Treat anything involving Chrome's own extension plumbing as untested.
- A pin on an element inside a scrolling panel is still drawn if the element is scrolled out of the panel's visible area.
- An anchor can become unavailable after a small text change on the element. This is deliberate caution, and Reattach recovers it.
- Saved data uses version 3. Existing guest profiles default to Light until they choose an appearance. The next conversation write upgrades the version and preserves comments and reactions. Older builds refuse to read a newer version.
- All data is stored under one key, which will not suit thousands of conversations.
- The header title and some labels follow the Figma frame linked as the starting point; other frames use different wording ("Blob · Comment together on the web").
- Sign in, Inbox and private rooms from the design are hidden or marked unavailable, as planned for this milestone.

## Decisions pending

Milestone 2 sign-in design includes switching from a pending code to Google, confirming the active account and choosing a display name at the first email-account contribution. Email-only accounts use initials. The [Google picker](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=391-3370) defaults to initials and offers **Use my Google photo**. A [later change at Google](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=393-3439) leaves the chosen photo in place until the author changes it. A [temporary load failure](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=393-3371) displays initials and preserves the choice. The [six Blob characters](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=383-3366) are deferred beyond Milestone 2. The revision also covers an [earlier comment after a rename](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=386-3366) and [posting after an avatar save fails](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=386-3436). These are design states for implementation.

Milestone 2 sign-in design now covers the fifth wrong code, retrying the same verification after a lost response, and a link expiring during sign-in. These are approved design outcomes. [Sign-in recovery](MILESTONE-2.md#sign-in-screens-and-recovery-28-november-2026)

The maintainer approved the [Milestone 2 sign-in screens and recovery rules](MILESTONE-2.md#sign-in-screens-and-recovery-28-november-2026), including reopening the popup, changing the email address and replacing a code after a successful resend.

On 28 November the maintainer approved per-link expiry for Milestone 2. The default is **Until I stop sharing**, with **7 days**, **14 days** and **30 days** as options (14 days was added later the same day). Expiry has the same effect as Stop sharing. Sharing again always creates a fresh link. Previous links and their saved entries stay closed.

Milestone 2 History, distribution and the shared-link address were settled on 28 November. Owners see a Shared label under the website. Recipients can explicitly save a conversation to Saved shared threads. Links use `https://blob.davidokunlola.com/t/<random-code>` and open the web conversation by default. The extension ZIP is for testers ahead of the store release. [Milestone 2 draft](MILESTONE-2.md)

- **Copyright line.** LICENSE says "Blob contributors". A named holder may be preferable.
- **Mascot licence.** The mascot artwork is in the repository as part of the extension. Whether it is covered by MIT or reserved should be stated in THIRD_PARTY.md.
- The drawer header follows the Approved for Implementation page.
- **Milestone 2.** The maintainer confirmed the sharing rule (sign-in needed to view and to reply), Google sign-in, and Cloudflare for the server on 27 November 2026. A draft specification is in [MILESTONE-2.md](MILESTONE-2.md); its "Still to confirm" list needs answers. Nothing in it is built. The maintainer accepted Milestone 1 on 28 November 2026; building now waits only for the merge of the Milestone 1 pull request and the open items in that list.

## Exact next task

Milestone 1 is accepted by the maintainer. Close it out, then begin Milestone 2. Do not write Milestone 2 code before step 2 is settled.

1. Merge the Milestone 1 pull request. CI is green on `c452833` (run 10, 28 November 2026), read from the log: stand-in run 30 passed and 1 skipped, real-extension run 25 passed and 6 skipped, no retries. Merging is the maintainer's decision; do not merge without being asked.
2. The initial sharing decisions were settled with the maintainer on 28 November 2026. The [remaining avatar questions](MILESTONE-2.md#still-to-confirm) concern the sign-in design. What remains before step 3 is for the maintainer to create the Google sign-in client and the D1 database it lists. (The Resend account is only needed for the last step.)
3. Step 1 of Milestone 2 is built on the branch `milestone-2-shared-threads`, and the load test passed against the test copy on Cloudflare on 28 November 2026 (see "Milestone 2, step 1" above). Next:
   - **Step 2 (sign in and sign out) is built** (see "Milestone 2, step 2" above). To finish it:
     1. The maintainer adds `https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/` to the Google client's Authorised redirect URIs.
     2. Reload `.output/chrome-mv3` in `chrome://extensions` (its ID should read `afckmoackeidmenkdkpegmhfjcbnkdac`), sign in with a Google account on the test list, close and reopen the popup, sign out. Record what happened here.
     3. A design review of the signed-in popup and profile menu against Figma.
   - **Signing in by emailed code** (the popup half of step 7) is built too. To finish it, the maintainer follows the four steps under "Milestone 2, step 7" above and records the result of a real email.
   - **Step 3 (share a comment) is built and passes its automated tests** (see "4 December 2026 — Milestone 2, step 3" at the top). The maintainer deployed the test copy and reported on 4 December that it works by hand. Next, in order: the five decisions listed there are settled; Codex reviews the connected panel against Figma. Then step 4, the web page for recipients, which is also what makes a shared link open to something.
   - **Step 4 is built as far as reading** (see "4 December 2026 — Milestone 2, step 4" at the top). Next, in order: the maintainer follows "What to verify on the test copy" there and records the result; Codex designs the code screen and the conversation; then replying on the web page.
   - After any change to the server: `npm run check`, redeploy the test copy, `npm run test:smoke` against it, then the load test with `--real-time --judge-time`. Commands are in [worker/api/README.md](../worker/api/README.md).

Earlier notes, kept for the record:

1. Reload the unpacked production build and compare all six guest sections against the Approved for Implementation page. Check the 600 × 800 drawer, the 450 px comment tag, the feedback hover label and page disclosures at 100% zoom, then repeat at a narrow width. Record differences before changing launcher interactions.
2. CI is green again on `74030a1` (run 8, 27 November 2026), read from the log: the stand-in run passed 24 with 1 skipped, and the real-extension run passed 20 with 5 skipped (tests that need the stand-ins). No test needed a retry. This is the first real-extension pass that includes the popup welcome, reactions, the close effect and scrolling while choosing. Run 9 on `dbf3728` (28 November 2026: motion, keyboard use of the card, feedback drafts) is also green, read from the log: stand-in run 27 passed and 1 skipped, real-extension run 22 passed and 6 skipped, no retries.
3. Review the code against [MILESTONE-1.md](MILESTONE-1.md): guest journey, persistence, page identity, anchoring, permissions, draft recovery, host-page interference, and consistency with the Figma references.
4. Fix concrete defects with focused regression tests, then update this file.
