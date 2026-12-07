# Blob email pictures

A very small Cloudflare Worker that serves the pictures in Blob's sign-in email:

- `https://blob.davidokunlola.com/email/logo.png`
- `https://blob.davidokunlola.com/email/banner.png`
- `https://blob.davidokunlola.com/email/banner-dark.png`, the banner shown by mail apps in dark mode

The files are in [docs/email/assets/](../../docs/email/assets/), exported from the email's light and dark Figma frames. The mascot in `logo.png` has a transparent background and serves both.

## Why it exists

An email cannot reliably carry pictures inside itself, so mail apps fetch them from a web address. The maintainer decided on 2 December 2026 to serve them from Blob's own address rather than from another company's.

It is not the sharing server (`worker/api`). It has no database, no secrets and no settings, and it answers nothing but those addresses.

## What it does and does not do

- Serves exactly the named files, read-only. Every other address on `blob.davidokunlola.com`, and any other file in the folder, gets "Not found".
- Sets no cookies. Passes nothing from the request on: not the query, not the headers.
- **Keeps no logs** (`observability` is off) and counts nothing. Blob does not learn who opened an email or when. Cloudflare, which runs it, sees the request as it sees any request. Gmail, Apple Mail and others fetch pictures through their own servers, so for those readers not even Cloudflare sees the reader's own internet address.
- The pictures are the same for everyone and contain nothing about anyone. Their addresses carry no code, no address and no identifier, and must never be given one: that would turn a picture into a tracker.

`npm run check:worker` fails if logging is switched on, if it is given a `workers.dev` address (which would carry the Cloudflare account's name), or if it is pointed at any other address.

## Deploying it (maintainer)

From anywhere in the repository:

```powershell
npx wrangler deploy --config C:\Users\david\Documents\antigravity\Blob\worker\email-assets\wrangler.jsonc
```

The first deploy also creates the address `blob.davidokunlola.com` on Cloudflare. Deploy again whenever a picture changes; mail apps may keep showing the old one for up to a day.

To check it afterwards:

- `https://blob.davidokunlola.com/email/banner.png` shows the banner.
- `https://blob.davidokunlola.com/` says "Not found".

## Later

When the real sharing service is built (Milestone 2, step 4) it takes over `blob.davidokunlola.com` for shared links and serves `/email/` itself. This Worker is then deleted.

**That happened on 4 December 2026. This Worker no longer exists on Cloudflare**: the sharing server serves the same three pictures at `/email/`, and the maintainer deleted this one after the real service's first deploy ([worker/api/README.md](../api/README.md), "Deploying the real service"). **Do not deploy it again**: its settings would take the address back from the real service. Everything above describes how it worked while it existed. This folder is kept for the moment as a way back and is due to be removed from the repository.

## Tests

[tests/unit/email-assets.test.ts](../../tests/unit/email-assets.test.ts): the two pictures are served; nothing else is; it is read-only; nothing about the reader is passed on.
