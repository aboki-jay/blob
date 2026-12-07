# Privacy

**There are two copies of this, and they change together.** This file is the project's working record. The policy the public reads is `web/recipient/privacy.html`, served at `https://blob.davidokunlola.com/privacy` (live since 4 December 2026): the same facts, without the notes about what is not built or deployed yet. A change to what Blob stores or sends is written in both before it ships.

This describes what Blob actually does today: Milestone 1, plus optional signing in and sharing from Milestone 2. A comment leaves your device only when you share that conversation yourself (see "Sharing a conversation"). The public service has been running at `blob.davidokunlola.com` since 4 December 2026, but Blob is not in the Chrome Web Store yet: until it is, sharing works only in a copy of Blob built with a sharing server's address, and nobody has used the public service.

## What Blob stores

- Your comments and replies, with ids, timestamps and open/resolved status.
- For each page you commented on: its address with secrets removed (see below), its title, and a short path label.
- For each comment, a small description of the element it is pinned to, or of each element when it is pinned to several: a CSS path, the tag, up to 80 characters of the element's text, the nearest heading, a few attributes, up to three class names, and the pin's position inside the element.
- Text you have typed into Blob but not yet posted (drafts).
- Where you left the Blob button, whether you dismissed the welcome screen, and which websites you chose "Always show" for.

## Where

In the extension's own `chrome.storage.local`, on this device. Not in the website's storage. Not on a server: your comments never leave this device.

**Feedback is the one thing Blob sends.** If you fill in the feedback form and press Submit, Blob sends your rating, what you wrote and Blob's version number to the Blob project's feedback service (`blob-feedback.davidokunlola.com`, run on Cloudflare), which emails them to the maintainer and keeps no copy. It does not include the page you are on, your comments, or anything that identifies you; as with any website, the service's host can see the internet address the request came from. Nothing is sent unless you press Submit. Where no feedback service is set up, Submit is switched off and the form offers to start an email in your own mail app instead.

The one thing Blob loads from the web is a website's own icon, to show beside its name. In the toolbar popup it uses the icon address Chrome supplies for the tab you are on; on the page it uses the icon the page declares. Showing it can make one request to that website (or wherever it hosts its icon) for the image, with no referrer. The icon and its address are not saved.

## Signing in (optional)

You can use Blob without ever signing in. Signing in exists so that you can share a comment if you choose to. **Signing in sends none of your comments anywhere.** A copy of Blob that was built without a sharing server shows signing in switched off and sends nothing at all.

If you choose "Continue with Google":

- Blob opens Google's own sign-in window. Blob never sees your password.
- Blob asks Google for one thing: who you are. That is Google's number for your account and the name on it. Blob does not ask for your email address, and gets no permission to read anything in your Google account.
- Google's signed answer is sent to Blob's sharing server (run on Cloudflare), which checks it. The server then keeps: a Blob account with your display name; a scramble of Google's account number, so it recognises you next time without holding the number itself; and a scramble of your sign-in session. It does not keep Google's answer.
- On this device Blob saves your display name, when the sign-in ends (30 days later), and the session's secret. The secret stays in the extension's own storage and is not given to the part of Blob that is drawn on web pages.

If you choose "Email me a code" instead:

- You type an email address. Blob's server emails a six-digit code to it, and you type the code into Blob. There is no password.
- **The email is delivered by another company, Resend.** To deliver it, Resend is given your address and the email itself, which contains the code and nothing else about you: no page, no comment, no name. Resend keeps both for 30 days under its own policy, not Blob's. The code stops working after 10 minutes, or as soon as it is used or replaced.
- Blob's server does not keep your address. It keeps a scramble of it, so it recognises you next time, and for about an hour a scramble of the code. To limit how many codes can be requested from one place, it also keeps a scramble of the internet address the request came from, for two hours. None of these can be turned back into the original.
- One honest limit: because the same address always scrambles the same way, someone who already knows your address and had the server's database and its key could check whether that address has an account.
- On this device, the address and the request are held in the browser's memory until you finish signing in, so that you can close Blob to read the email and carry on. They are not written to disk and are gone when the browser closes. The digits you type are sent to the server and are not stored anywhere on the device.
- The email has pictures (the Blob mascot and a banner, with a second banner for dark mode). Your mail app fetches them from Blob's own address, `blob.davidokunlola.com`. Blob keeps no record of those fetches and the addresses contain nothing about you, so Blob does not learn whether or when you opened the email. Cloudflare, which serves them, handles the request like any other; many mail apps fetch pictures through their own servers. The email has no links.
- An account made this way is called "Blob user" until you choose a name. Blob never makes a name out of your address. It is a separate Blob account from one made with Google, even with the same address.

Signing out removes those from this device and ends the session on the server. Your comments stay where they are. Deleting the server's record of your account from inside Blob is not built yet; until it is, write to the address in the README and it will be deleted by hand.

This is not an account backup. Everything is deleted if you remove Blob or clear its data. Deleting a conversation in Blob removes it, its replies and its draft.

## What Blob does not store or read

- Passwords, form values, or anything typed into a text field or editable area on a page. You can pin a comment to a field, but Blob records only the field's own attributes, never its contents.
- Whole pages, page HTML or screenshots.
- Your browsing history. History in Blob lists only pages where you left a comment.
- Telemetry or analytics of any kind.
- Sign-in details in addresses. Before a page's address is saved, Blob removes `user:password@`, session and token parameters, sign-in redirect codes and tracking parameters. The rules are listed in [ARCHITECTURE.md](ARCHITECTURE.md#page-identity).

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Temporary access to the tab you are on, only after you click Blob's toolbar button. |
| `scripting` | Lets Blob place its on-page interface into that tab, or into websites you allowed. |
| `storage` | Saves your comments on this device. |
| `identity` | Opens Google's sign-in window when you choose to sign in. It gives Blob no access to your Google account. |
| Optional access to one website | Only if you choose "Always show on …". Chrome asks you to confirm. Blob then appears on that website automatically. |

One web page is allowed to send Blob a message: Blob's own page for opening a shared link, and no other website. This is for a later step, "Open on the page", and Blob does not act on any such message yet. It gives that page no access to your comments or to any website. It does let that one page tell whether Blob is installed in the browser you opened it with. A copy of Blob built without a sharing server allows no page at all.

Blob never asks for access to all websites. You can turn a website off again from the popup ("Turn off for …") or in Chrome's extension settings. Turning it off removes Blob from open pages of that website and keeps your comments.

## Sharing a conversation (optional)

Nothing is uploaded when you sign in, open a conversation or open the Share panel. A conversation is uploaded when you press **Share and copy link** in its panel, and only that conversation.

- **What is sent** is what the panel lists: your comment and your own replies with their times, the page's address with secrets removed (the same cleaned address Blob saves) and its title, and the saved description of the element the pin is on. Reactions, drafts, other conversations, the page's contents and screenshots are never sent.
- **Who can read it.** Anyone who has the link and signs in to Blob. Your display name is shown beside your words.
- **How long.** Until you press Stop sharing, or for 7, 14 or 30 days if you choose. The time counts from when the link is made; opening it or replying does not extend it. When it ends, the link stops working and the server's copy is deleted, other people's replies included. Your own conversation stays on your device.
- **Replies from other people** are fetched when you open the conversation and kept on your device with the name they were written under. After sharing ends they stay on your device. If you share again they are left out unless you tick the box that includes them, and then they are shown under their writers' names without those people being asked.
- **Replies you write in the drawer after sharing** stay on your device; they are not added to the shared copy.
- **Changing your name** in the panel changes your display name on Blob's server, and so beside everything you have shared.
- **On this device** Blob also saves, with the conversation, the link, when it ends, and an opaque reference to your Blob account, so that someone else who signs in to Blob in the same browser is not shown your link or its controls. They can still read the conversation itself, as any guest on this device can.
- One limit to know: deleting a shared conversation from your device does not stop its link. Press Stop sharing first.

## Opening a shared link in a browser

Someone who is sent a shared link opens Blob's web page, with or without the extension. Built and deployed on 4 December 2026.

- **Before signing in, the page asks the server nothing about the link.** Every link shows the same sign-in screen. The page and its chat preview say nothing about the conversation, its author, the website or whether the link still works.
- **Signing in** is the same as in the extension: Google (Blob learns an account number, which it scrambles, and a name; no email address) or a code sent by email (Resend is given the address, as described above).
- **A cookie keeps the reader signed in**, for 30 days or until they sign out. Scripts on the page cannot read it, it is sent only to Blob's own address, and it is used for nothing but signing in. A second cookie says only that someone is probably signed in. There are no analytics or advertising cookies, so there is no cookie banner.
- **In the tab, until it closes:** the reference of an emailed code that has not been typed in yet and the address it went to (never the code), and which link to return to after Google.
- **The page loads only its own files** from Blob's address: no fonts, scripts or pictures from anywhere else, and it does not pass the link's address to other websites.
- The server sends the conversation only after checking who is signed in and that the link is still shared.

Blob's home page (`/`) and privacy policy (`/privacy`) on the same address are plain pages. They run no scripts, set and read no cookie, ask the server nothing and load only their own files. As with any website, Cloudflare, which serves them, handles the request and can see the internet address it came from.

## Known limitations

- Blob's interface is drawn inside the page you are viewing. A Shadow Root keeps the styles apart, but it is not a security boundary: scripts running on that page could read what Blob shows there, including your comments on that page.
- The saved description of an element includes a short piece of the page's visible text and a heading. On a page showing sensitive information, that snippet is stored on your device with the comment.
- The list of removed address parameters covers common names. An unusual, site-specific secret parameter would not be recognised.
- Blob adds two fonts to the page under private names while it is showing. A page could detect that Blob is present.

## Later milestones

Rooms will mean sending chosen content to the sharing server, as sharing a conversation does now. That will always be an explicit action, and this document will change before any such feature ships.
