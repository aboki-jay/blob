# Instructions for coding agents

Blob is an open-source Chrome extension (Manifest V3, WXT, React, TypeScript) for persistent, Figma-style comments on website elements. The maintainer is a product designer and a nontechnical builder: explain important decisions in plain language and work in small, reviewable milestones.

Read [docs/STATUS.md](docs/STATUS.md) first. It says what works, what was verified and how, and the exact next task. Do not describe anything as working unless you ran it, and say which way you ran it.

## Commands

```bash
npm install                 # also runs `wxt prepare`
npm run check               # typecheck + unit tests + build + manifest check + worker config check
npm run check:store         # build the copy for the Chrome Web Store (.output/chrome-mv3-store) and check nothing of the test copy is in it
npm run zip:store           # that check, then the zip the maintainer uploads to the store
npm run test:load -- --url http://127.0.0.1:8787   # 150-person load test against a running sharing server (see worker/api/README.md)
npm run test:smoke -- --url http://127.0.0.1:8787  # every kind of request once, against a running sharing server; run after deploying the test copy
npm run test:email -- --url http://127.0.0.1:8787  # email sign-in against a local server, with a local mail stand-in (see worker/api/README.md)
npm run test:share -- --url http://127.0.0.1:8787  # the extension's sharing code against a local server (see worker/api/README.md)
npm run test:auth-ui        # the popup's sign-in screens against their visual preview
npm run test:share-ui       # the drawer's share panel against its visual preview
npm run build:recipient     # the web page for recipients, into .output/recipient (needed before wrangler dev or deploy)
npm run test:recipient      # that page in Chromium against the sharing server's code, with stand-ins for mail and Google
npm run test:e2e            # browser tests, real extension (needs: npx playwright install chromium)
npm run test:e2e:harness    # same tests, stand-in extension APIs; use if the real run cannot start
npm run dev                 # WXT live-reload mode; not yet tried here
```

Run `npm run check` and one of the browser test commands before finishing any change. Load `.output/chrome-mv3` in `chrome://extensions` to try it by hand.

## Scope

- Build only the milestone named in docs/STATUS.md, and within it only the step STATUS.md names. Milestone 2 (shared threads) is in progress; its plan, decisions and order of work are in [docs/MILESTONE-2.md](docs/MILESTONE-2.md).
- Private rooms, invitations, real-time features, AI integrations and billing are roadmap items. Do not build them early, and never present a mock network operation as a real feature.
- The guest experience from Milestone 1 keeps working with no account and no server. Signing in and sharing are additions: nothing leaves the device unless its owner shares it.
- Milestone 2 has one server, the sharing server in `worker/api/` (a Cloudflare Worker with a D1 database), on free infrastructure only. Do not add another backend, an authentication service, a paid plan or an AI API without the maintainer deciding it. Milestone 2 decisions are discussed with the maintainer before they are recorded or built (see the note at the top of MILESTONE-2.md).
- `worker/email-assets/` is not a second backend: it serves the pictures in the sign-in email (a mascot, and a light and a dark banner) from `blob.davidokunlola.com/email/` and nothing else, with no data, no secrets and no logs (maintainer's decision, 2 December 2026). Do not add anything to it, and never put anything about the reader in a picture's address. It no longer exists on Cloudflare: since 4 December 2026 the sharing server serves the same pictures itself at `/email/` (`worker/api/src/pictures.ts`; maintainer's decision), it holds `blob.davidokunlola.com`, and the maintainer deleted this Worker. Never deploy it again (its settings would take the address back); its folder is due to be removed. The same rules hold for the server's `/email/`: nothing of the request is used but the file's name, with no cookie, no database, no log and no stored logs for the Worker (`npm run check:worker` enforces it).
- The feedback relay in `worker/feedback/` is separate and optional: with `FEEDBACK_ENDPOINT` in `lib/feedback.ts` set to `''`, Blob sends no feedback. Do not route anything else through it.
- Do not publish to the Chrome Web Store, create paid infrastructure, or use production credentials. Deploying is the maintainer's step.

## Architecture boundaries

Details in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Keep these separate:

| Area | Files | Rule |
| --- | --- | --- |
| Storage | `lib/storage/store.ts` | Only the background writes. One change at a time. Schema is versioned: bump `SCHEMA_VERSION` and add a migration when the shape changes. |
| Requests | `lib/messages.ts`, `lib/handler.ts` | Every request is validated as untrusted input. No browser APIs in `handler.ts`. |
| Page identity | `lib/page.ts` | Never save URL credentials or session tokens. Do not merge pages or drop query strings wholesale. |
| Anchoring | `lib/anchor/` | No storage or rendering code. Never read form values or editable content. Prefer "unavailable" to a wrong pin. |
| Site access | `lib/sites.ts`, `entrypoints/background.ts`, `entrypoints/popup/` | `activeTab` is temporary; lasting access is an optional per-site permission. |
| Overlay UI | `overlay/`, `entrypoints/overlay.ts` | Lives in a Shadow Root. Sizes in px, not rem. Everything added to a page is removed on unmount. |
| Signing in | `lib/account.ts`, wired in `entrypoints/background.ts`; screens in `entrypoints/popup/auth/` | Email codes: popup only; the digits are never stored or logged; the pending request and address live in `chrome.storage.session`, never on disk. The email is the approved template in `docs/email/`, sent by the Worker through Resend; `RESEND_API_KEY` is a Worker secret, never in the repository. Runs in the background only. Asks Google for `openid profile` and nothing more. The session's secret lives under `SESSION_KEY`, outside `KEYS`, and is never sent to the popup or the overlay. No client secret anywhere. With no `WXT_API_URL` or no `WXT_GOOGLE_CLIENT_ID` at build time it is unavailable and makes no request. The Google client is never written in the code: the test copy and the real service each have their own (separate Google projects), a developer's build names the test copy's in `.env.local`, and the build for the Chrome Web Store (`--mode store`) takes the real service's address and client from `worker/api/wrangler.jsonc` and nothing from `.env` files. Never give the real service the test copy's client, and never let the test copy's address or client into the store build; `npm run check:worker` and `npm run check:store` enforce both. |
| Sharing | `lib/share.ts`, wired in `entrypoints/background.ts`; panel in `overlay/share.tsx`, connected by `overlay/sharing.ts` | Uploads only on `share/create`, and only what the panel lists. Write the `pending` note before uploading and settle it by asking the server; say "rejected" only when nothing was uploaded. A share belongs to the account reference saved with it: never show its link or controls to anyone else. Refreshing never changes the owner's own messages. |
| Recipients' web page | `web/recipient/`, served by `worker/api/` at `/t/<code>`; server side in `worker/api/src/web.ts` | The page is the same for every link and asks the server nothing until someone is signed in. Its session is a cookie scripts cannot read, honoured only under `/api/v1/web/`, only for requests the page itself made, and only for what that route list allows: widen it deliberately. The extension's routes never read a cookie. No inline styles or scripts, and nothing loaded from another address. The sign-in screen (`RecipientLanding.tsx`, `landing.css`) is Codex's design. |
| Public pages | `web/recipient/home.html`, `privacy.html`, `pages.css`; served at `/` and `/privacy` by `worker/api/` (`PUBLIC_PAGES` in `src/web.ts`) | Plain pages: no scripts, no cookies, no database, nothing asked of the server, nothing loaded from another address. Say only what is true of the released Blob: no store link before Blob is in the store, no feature that is not built. `privacy.html` is the public copy of `docs/PRIVACY.md`: change both together. Their look is a placeholder until Codex designs them. |
| Shared input checks | `lib/input.ts` | Used by both the extension and the sharing server. No browser, storage or network code. |
| Sharing server | `worker/api/` | Access rules live in the database statements in `src/store.ts`, each action one batch. Every input is checked again in `src/validate.ts`. The test-only sign-in must stay impossible on the real service; `npm run check:worker` enforces the configuration. Keep the 150-person load test passing (`npm test`). No `LIKE` or `GLOB` in statements: Cloudflare's database refuses long patterns. |

The overlay script is not a manifest content script. It is injected on a toolbar click or registered at runtime for granted sites. Do not add `content_scripts`, `host_permissions`, `web_accessible_resources` or an `oauth2` section; `npm run check:manifest` fails if they appear, or if the manifest `key` that fixes the extension's ID changes (the build for the Chrome Web Store is the one place the `key` is left out, because the store assigns the ID). `externally_connectable` is allowed for one address only: Blob's own page for recipients on the build's sharing server (`lib/connect.ts`; maintainer's decision, 4 December 2026). Never widen it to a pattern or a second site, and treat any message that arrives through it as untrusted input, validated like every other request.

Prefer small, readable modules over speculative abstractions. One extension project until a later milestone needs more.

## Design references

The on-page comment card (first comment, and reading or continuing a conversation from a pin) is in `overlay/tag.tsx`, styled by `overlay/tag.css`, from the Figma [Comment tags](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=271-7345) section. Pins open this card, not the drawer.

The docked Blob tab is `EdgeTab` in `overlay/launcher.tsx`, styled by `overlay/launcher.css`. Keep `overlay/App.tsx` wired to this launcher. It replaces the old round `BlobButton`.

Use the [Approved for Implementation page](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=297-6696) as the design source. Review its Welcome and Empty state, Bottom navigation, Comment tags, Feedback, History and Activity sections against the corresponding rendered screens. Inspect Figma read-only. If access fails, say which frames could not be inspected. Keep signed-in examples within the milestone's account and privacy boundaries.

Design tokens live at the top of `overlay/style.css` and mirror the Figma variables (primary `#623DF5`, Inter for body, Geist for headings). Keep the compact navigation rail, draggable Blob, pinned comments and drawer. No glass effect. Keep it usable at narrow widths and browser zoom.

## Privacy rules

- Guest data stays on the device, in extension-owned storage, never the website's `localStorage`.
- Never read or store password fields, form values or editable-field contents.
- No whole-page HTML, screenshots, unrelated browsing activity or telemetry.
- Never persist, log or commit URL credentials or known authentication/session tokens.
- Render comments as text. Treat page content and messages as untrusted input.
- Request the minimum permissions and check the generated manifest, not only source configuration.

## Repository hygiene

- Never commit secrets, build output, browser profiles or personal test data. The test copy's address goes in `.env.local` (ignored), never in a committed file: it contains the Cloudflare account's name.
- Only add assets and dependencies that can be redistributed; record them in [THIRD_PARTY.md](THIRD_PARTY.md).
- Keep documentation concise and consistent with the code. Update docs/STATUS.md at the end of each piece of work.
