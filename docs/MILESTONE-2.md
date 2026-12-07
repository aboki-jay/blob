# Milestone 2: Shared threads

**In progress.** Step 1 of the order of work (the server, its rules and the load test) and step 2 (signing in and out in the extension, with Google) are built and tested. The emailed sign-in code, from step 7, is built for the extension's popup and tested with a mail stand-in; it is not deployed and no real email has been sent. Only a test copy of the server is deployed, and a copy of Blob signs in only if it was built with that server's address. Steps 3 to 7 are not built. See [STATUS.md](STATUS.md) for what was verified and how.

Use `grill-me` and its companion `grilling` for the remaining milestone decisions. For each flow, walk through the expected outcome and what happens when access changes, an operation fails or someone retries it. Discuss the trade-offs with the maintainer before recording a decision or implementing it.

## Done when

A person can sign in, choose one of their comments, and share it. Someone they send the link to can sign in, read the conversation and reply, with or without the extension. The owner can stop sharing, and the other person loses access straight away. Comments that were not shared never leave the device.

## Decisions made (27 November 2026)

| Question | Decision |
| --- | --- |
| When does a comment leave the device? | Only when its owner presses Share on that comment. Signing in uploads nothing. |
| Who can see a shared comment? | Someone who has its link **and** is signed in. Without signing in, nothing is shown. |
| Who can reply? | The same people who can see it. |
| How do people sign in? | Google sign-in first, handled by Blob's own server. An emailed one-time code is added as the last step, for people without a Google account. |
| What does the server keep? | The least that sharing can work with. See "What the server keeps". |
| What does "Stop sharing" do? | Switches the link off and deletes the server's copy, replies included. The owner's device keeps its own copy. |
| Where does the server live? | Cloudflare: Workers for the server, D1 for the database. Free at this scale. |

Why not Clerk for sign-in: its extension kit needs the `cookies` permission and host permissions, which Blob's manifest rules forbid, and its documentation says Google sign-in does not work inside an extension popup without a separate web app. Plain Google sign-in adds one permission (`identity`) and no extra service holding people's accounts.

A consequence worth knowing: "has the link and is signed in" means *any* signed-in person the link reaches, including someone it was forwarded to. Limiting a comment to named people is invitations, which is Milestone 3.

## What the server keeps

Sharing cannot work with nothing stored: a comment someone else can read has to be somewhere they can reach. The aim is to keep only that, and nothing Blob could use to learn about a person.

| Kept | Why | Until |
| --- | --- | --- |
| The shared conversation: comments and replies, the page's address and title, the short description of the pinned element | It is the thing being shared | Until the owner stops sharing, deletes it or the link reaches its chosen expiry. |
| For each account: a random Blob id, a display name and the person's avatar choice (initials by default) | To identify authors consistently in the extension and on the web | The account is deleted |
| A scrambled fingerprint of the sign-in identity (Google's account number, or the email address) | To recognise the same person next time. The number or address itself is not stored. | The account is deleted |
| A scrambled fingerprint of each sign-in session | To keep someone signed in | Sign-out, or it expires |
| For an emailed sign-in code: scrambles of the address and of the code | To check the code that comes back | About an hour after the code's 10 minutes |
| A scramble of the internet address a code was requested from, in a counter | To cap how many codes one place can request | Two hours |

Sign-in alone does not save or publish a Google photo. Choosing **Use my Google photo** permits Blob to keep that specific version for the account and display it beside the person's shared comments. How Blob stores, serves and retires the chosen version is still open.

Not kept: passwords (there are none), email addresses in readable form, unshared comments, browsing, internet addresses beyond what the limits need for a short time, analytics of any kind.

Two honest limits. A fingerprint of an email address stops Blob holding a readable list of addresses, but someone who already knows an address could test whether it has an account. And for the emailed code, the email service has to be given the address to deliver to; what it logs is under its policy, not Blob's.

## 1. Accounts

- "Sign in with Google" in the drawer and the popup. Guest use stays exactly as it is, with no nagging.
- An account is Blob's own record with sign-in methods attached, so the emailed code can be added later without reworking accounts.
- The display name comes from Google at first sign-in and can be changed. No password ever reaches Blob.
- Someone who first signs in by email code can read immediately, under the plain name "Blob user". Before their first share they choose a display name **inside the share panel** (see "Changing the name in the share panel"). On the recipient web page they choose it inline when they first tap **Reply** (see "Reading the conversation"). Never derive a public name from their email address.
- Both Google and email accounts start with display-name initials. Email-only accounts use initials throughout Milestone 2, including at their first contribution. The six Blob characters are deferred beyond this milestone. Their artwork stays in Figma for future review.
- When a Google account has a photo, offer **Use my Google photo** and explain who will see it before the person selects it. Signing in leaves the current avatar choice in place. A new account starts with initials even when Google supplies a photo. Email-only accounts have no Google photo option.
- The saved choice follows the account across devices. Blob keeps the specific photo the person chose. A change at Google or a later sign-in leaves it in place until the person chooses a replacement or switches to initials. Earlier shared comments show the account's current choice when next displayed.
- If the chosen photo cannot load, show initials from the current display name for that view. Keep the saved photo and preference. Show the same photo again when it can load. Reading and posting remain available throughout.
- Resolve authors by their stable account ID. After a display name changes, earlier shared comments show the current name when reopened or refreshed. If the author uses initials, regenerate them from the current name.
- An avatar save failure is recoverable independently of the display name and reply. If the name is already saved, show **Couldn’t save your avatar. Try again.** Keep the last saved avatar or initials, preserve the draft and leave **Post reply** available. Retrying the avatar never submits the reply.
- Signing out keeps everything saved on the device.
- Delete account removes the account, its shared comments and its replies from the server. Comments on the device are untouched.
- Until the emailed code exists, the sign-in screen says that an existing email address can be used to create a Google account.

### Google sign-in decisions (28 November 2026)

Settled with the maintainer before step 2 was built.

- **How Blob learns who someone is.** Blob opens Google's own sign-in window. Google hands back a short signed note saying which account signed in and what name it goes by. Blob passes the note to its server, which checks Google's signature, that the note was made for Blob's client, that it has not expired, and that it answers the sign-in this browser just started. Then the server starts a Blob session. Blob asks Google only for "who is this" (`openid profile`): no email address, and no permission to read anything in the Google account. No client secret is used.
- **A fixed extension ID.** Google returns to an address made from the extension's ID, so the ID must be the same wherever Blob is loaded. A public key in the manifest fixes it at `afckmoackeidmenkdkpegmhfjcbnkdac`. The key's private half was never saved and is not needed. The Chrome Web Store assigns its own ID and does not accept this field: a build for the store leaves it out (`npm run build:store`).
- **A home page and a privacy policy on Blob's address (maintainer's decision, 4 December 2026).** Google will not publish the production sign-in project without a public home page and privacy policy, and the Chrome Web Store listing needs the policy too. Both are plain pages served by the sharing server at `/` and `/privacy`, with no scripts, cookies or database work. No further server and no cost.
- **Two Google projects (maintainer's decision, 4 December 2026).** The test copy keeps the project it has, with its short list of test accounts. The real service gets a separate project with its own client, whose two return addresses are `https://<store item ID>.chromiumapp.org/` (the extension) and `https://<live address>/auth/google` (the shared-link page). Each server believes only sign-ins Google made for its own client, so a staging sign-in is refused by the real service and the other way round. The real service's client lives in `worker/api/wrangler.jsonc` and the build for the store reads it from there; a developer's build names the test copy's in `.env.local`. `npm run check:worker` fails if the real service is given the test copy's client. This replaces the earlier plan to add the store's address to the one client.
- **Which server, while building.** The test copy on Cloudflare. Its address is read at build time from `.env.local`, which Git ignores, because the address contains the Cloudflare account's name. A build without it shows signing in switched off and makes no sign-in request. The real service is still deployed in step 4.
- **What step 2 includes.** The popup opens the sign-in chooser from its welcome screen or footer. The drawer offers **Continue with Google** directly. The signed-in state shows the name and initials. Signing out keeps comments on the device. Changing the name, the Google photo, and deleting the account come with the Profile work in step 6.

| What happens | What the person sees |
| --- | --- |
| They close Google's window | Back where they were, nothing changed, no message. |
| Google's page fails, or Blob's server cannot be reached or refuses | "Couldn’t sign in. Try again." They stay a guest. In the popup, which closes while Google's window is open, this is shown the next time it is opened. |
| The 30-day sign-in ends | Quietly signed out. Comments stay. |
| Their Google account is not on the test list while the consent screen is in Testing | Google's own "access blocked" page. Blob cannot change it. |
| Signing out with no connection | Signed out on this device at once. The server's copy of the session ends by itself within 30 days; the device no longer holds its secret. |

### Sign-in code decisions (28 November 2026)

These apply to step 7, the emailed one-time code.

The [sign-in email template](email/README.md#sign-in-code) includes the subject, inbox preview, HTML and plain-text copy.

- **Email service: Resend's free tier.** Read on 28 November 2026: 3,000 emails a month, 100 a day, and 30 days of log retention. Nothing is paid for. The cost is that Resend is given each address a code is sent to and keeps its logs for that long; PRIVACY.md must say so. The alternative considered was Cloudflare's paid plan (5 dollars a month, 3,000 emails included, log retention not published). Recheck the limits when step 7 starts.
- **When a code cannot be sent.** If the daily limit is reached or the service is down, Blob says "We couldn't send your code. Try again later, or sign in with Google." It never says a code was sent when it was not.
- **Rules for a code.** A code lasts 10 minutes and stops working after 5 wrong tries. A successful replacement send invalidates the old code. A failed send leaves the previous code valid for its remaining time and attempts. At most one request a minute per address.
- **What the email says.** The code, how long it lasts, and one friendly line inviting feedback at blob@davidokunlola.com. Nothing about any conversation, page or person, because the email passes through another company. (Maintainer's decision, 28 November 2026.) No "buy me a coffee" or other payment line: the maintainer raised one and decided against it for this email, because a sign-in email with a payment link reads like a scam and teaches people to click links in sign-in emails. If a donation page is ever made, it belongs in the About section and the README.
- The maintainer creates the Resend account and its sending key. The key is a Worker secret, typed in by the maintainer and never written into the repository.

### Sign-in code: as built (1 December 2026)

Built for the extension's popup, from the maintainer's brief of that day: send from `Blob <no-reply@auth.davidokunlola.com>` through the sharing server, with the approved template; the maintainer manages the domain and the key. The web page half of step 7 waits for step 4.

Resend's free plan, rechecked on 1 December 2026 as this section asked: still 3,000 emails a month and 100 a day. Two things read more precisely than before: the day is the UTC day, and what Resend keeps for 30 days is **each email with its content**, not only a log. So Resend holds the address and the code for 30 days. The code is useless after 10 minutes, but the address is the disclosure that matters, and [PRIVACY.md](PRIVACY.md) now says so.

Choices made while building, for the maintainer to know and overrule:

- **Two caps beyond the agreed rules.** 10 codes a day for one address, and 20 an hour from one internet address. Without them, anyone could have Blob email a stranger once a minute all day, or use up the day's 100 emails for everybody. The second needs the server to keep a scramble of the requester's internet address for two hours, which "What the server keeps" already allowed for.
- **A new account is named "Blob user".** The plan says never to make a name from the address and to ask for one before the first share or reply. That question belongs to steps 3 and 4, so until then the popup shows "Blob user".
- **An address and a Google account are separate accounts**, even for the same person, because Blob does not ask Google for an email address and so cannot know they match.
- **Asking again after a lost connection.** An accepted try that is asked about again is given a fresh session and the first, which nobody received, is ended. This is honoured until two minutes past the code's deadline, after which the answer is "expired" and a new code is needed.
- **Only plain Latin-alphabet addresses** are accepted for now. An address in another script is refused as incomplete.
- **Where the pending request lives.** In the browser's memory (`chrome.storage.session`), with the address: never on disk, never readable from web pages, gone when the browser closes. If the browser is closed mid sign-in, the person asks for a new code.
- **A code that was emailed but not confirmed.** If the email went out and the server then failed before switching the code on, that code will not work and the person is told the send failed. Rare, and it errs toward never accepting a code the server did not confirm.

### Sign-in email design decisions (2 December 2026)

Settled with the maintainer when the designed email replaced the plain one.

- **It says "sign in", never "sign up".** The same email is sent on every sign-in by code, not only the first, so the design's "Verify your Blob sign-up" became **Verify your Blob sign-in**, with: "We received a request to sign in to Blob with the following code. Enter it in Blob where you started signing in." and "If you didn’t try to sign in to Blob, you can ignore this email. The code stays active for 10 minutes." It says "in Blob", not "in the extension popup", because the same email will serve the recipients' web page.
- **Pictures served from Blob's own address.** The mascot and the banner (light and dark) are fetched by mail apps from `https://blob.davidokunlola.com/email/`, by a tiny Worker in `worker/email-assets/` that serves those files and nothing else, sets no cookies and keeps no logs. This is a second Worker beside the sharing server, agreed for this purpose only. It uses the address before the real service exists; when the real service takes the address over in step 4 it serves the pictures itself. *The server's side of that was built on 4 December 2026, on the maintainer's go-ahead: `/email/` in `worker/api`, under the same rules (nothing of the request used but the file's name; no cookie, database, log or stored logs). The takeover itself happened the same day, at the real service's first deploy, and the maintainer then deleted the small Worker on Cloudflare (`worker/api/README.md`, "Deploying the real service").*
- **No links at all.** The earlier feedback line ("Have feedback about Blob? Write to…") is dropped. A sign-in email with nothing to click is the safer habit to teach.
- **Light and dark.** The first decision was light only. The same day the maintainer added a dark version of the design, so that someone whose mail app is in dark mode is not shown a bright email: dark colours, and a dark banner (`banner-dark.png`) in place of the light one. Mail apps that do not support this show the light version. Either way it must still read properly with pictures blocked: the heading, the wording, the code and the note are real text.
- The picture addresses must never carry anything about the reader (no code, address or identifier). That would make them trackers.

Left as they are, and worth a look:

- The approved template has no hidden preview line, so most mail apps will show "Blob Your sign-in code Enter this code…" as the preview, not the documented "Enter this code in Blob within 10 minutes." The template was not altered.
- The welcome screen's line "You can use your existing email address to create a Google Account" was written for when Google was the only way in.

### Sign-in screens and recovery (28 November 2026)

1. **Choose a method.** Toolbar sign-in happens in the Blob popup. A recipient following a shared link signs in on the Blob web page. Once both methods are available, the first screen offers **Continue with Google**, an email address field and **Email me a code**. Show **Enter your code** only after the send succeeds.
2. **Return after sign-in.** From the toolbar, show the signed-in popup. From a shared link, return to the conversation after checking access. If the owner started from **Share**, reopen the Share dialog and wait for explicit confirmation before uploading anything.

| What happens | What the person sees |
| --- | --- |
| Close the popup to check email, then reopen it | Resume **Enter your code** with the masked address and an empty code field. Keep the original deadline. Reopening sends no email. After expiry, show **Your code has expired** and **Send a new code**. |
| Choose **Change email** | Prefill the address for editing. **Back** returns to the pending verification. If sending to the edited address fails, keep the edit and allow retry. The original code remains valid for the original address until it expires or is replaced. |
| Sending to a changed address succeeds | Switch this sign-in to the corrected address and invalidate its previous code. A code for one address can never verify a different address. |
| **Resend code** succeeds | Clear any entered digits and show **New code sent. Use the most recent code.** If the person enters the old code, keep the field available while attempts remain and show **That code didn’t work. Check that you’re using the most recent one.** An incorrect entry never sends another email automatically. |
| **Resend code** fails | Explain the send failure on the verification screen. The previously issued code retains its original deadline and remaining attempts. |
| Enter or paste all six digits | Verify automatically once. Partial input waits for the remaining digits. |
| Fifth incorrect attempt | Retire the code and show **Too many attempts. Request a new code to continue.** Keep the masked address and **Change email** available. Show the remaining resend cooldown, then enable **Send a new code**. |
| Connection drops during verification | Keep the digits in the open popup and offer **Retry**. Retry the same submission: an accepted attempt completes sign-in, and a rejected attempt returns the same result and counts only once. |
| Shared link expires during sign-in | Complete sign-in and keep the session. Recheck access before displaying any thread content. Show **This conversation is no longer shared.** Keep the title, comments and reply box private. |
| Switch methods while waiting for a code | **Use another sign-in method** returns to the chooser. The email code keeps its original deadline while the person tries Google. Cancelling Google returns them to the pending code screen with the masked address and original deadline. If the deadline passed, show the expired state. |
| Confirm who will contribute | In the extension's share panel, show **Sharing as [display name]** with **Change name** beside it (decided 3 December 2026, replacing "Switch account"; see "Changing the name in the share panel"). The extension is signed in as one person at a time, and someone who wants another account signs out from the popup or the profile menu. On the recipients' web page, where a browser may be signed in to the wrong account, show **Replying as [display name]**; what sits beside it is settled with step 4 (proposed: "Not you? Sign out"). |

## 2. Sharing a comment

- A Share control on a conversation the person owns. Before anything is sent, Blob says plainly what will be uploaded: the comments and replies, the page's address and title, and the short description of the element the pin is on.
- Sharing produces a link to copy. The conversation is marked "Shared" wherever it appears.
- Shared links use the permanent format `https://blob.davidokunlola.com/t/<random-code>`. The code is specific to the share. The URL contains no page title, website address or participant name.
- "Stop sharing" switches the link off and deletes the server's copy, replies included. Opening the link afterwards shows "no longer shared". Blob says this before it is done, because other people's replies go too.
- In the Share dialog, the owner chooses **Link expires** for this link. The default is **Until I stop sharing**. The other choices are **7 days**, **14 days** and **30 days**, counted from when sharing succeeds. (14 days was added by the maintainer on 28 November 2026, who also confirmed that this choice is the only thing that ends a share: there is no separate clean-up of links nobody opens.) Opening the link or replying does not reset the deadline.
- For a timed link, show the expiry date to the owner and recipients. Before the owner shares, explain that expiry works like **Stop sharing**. At the deadline, access ends and Blob deletes the server copy, including replies, even if nobody visits the link again. The owner keeps their local copy.
- After expiry or **Stop sharing**, sharing the same conversation again always creates a fresh link. The old link and any History entries saved from it permanently show **No longer shared**. To access the new share, recipients need its new link.
- Sharing again uploads only the owner's own comments and replies by default. The Share dialog offers a choice, off unless the owner turns it on, to also include replies that other people wrote under an earlier link, and says how many there are. (Maintainer's decision, 28 November 2026.) Turning it on shows those people's words and names to a new audience they did not reply to, and they are not asked; the dialog says this plainly before sharing.
- Once shared, the server holds the conversation. The device keeps a copy so it still shows offline, clearly marked if it could not be refreshed.
- Uploading, uploaded and failed states are shown honestly. A failed upload keeps the comment local and offers Try again, without creating duplicates.

### Changing the name in the share panel (3 December 2026)

Settled with the maintainer while reviewing the share-flow wireframes. The maintainer's point: someone already signed in has no reason to switch accounts unless Blob were heading toward several accounts per person, which it is not. The name, on the other hand, is the one thing about them recipients see, and the share panel is where they notice it.

- **"Change name", not "Switch account".** Beside **Sharing as [display name]**. Pressing it turns the row into a text field holding the current name, with Save and Cancel; Enter saves.
- **The name changes everywhere.** It is the account's one display name, so it changes on everything the person has shared, earlier conversations included, the next time those are opened. The panel says so in one line. A name for one share only was considered and rejected: one person could then appear as several people to the same recipients, and the server keeps one name per account.
- **Share waits for the name.** While the field is open, Share is switched off, so there is never doubt about which name goes out. If saving fails, the typed name stays and the panel says "Couldn't save your name. Try again."
- **A first share uses the same panel.** For an account that has never chosen a name (still "Blob user"), the panel opens with the field already open and Share switched off until a name is saved. This replaces the separate "What name should appear beside your comments?" screen.
- A name is one line of 1 to 60 characters, as the server already requires. Names are not unique and are not verified: anyone can type any name. The initials beside it are made from the name.

For building: the server already renames an account (`PATCH /me`). The extension needs a request for it, and the stored account name on the device must follow.

### Sharing from the drawer: as built (4 December 2026)

What the code does, for whoever builds step 4. Nothing here changes a decision above.

- **Whose share it is.** The server now gives each person an opaque, stable reference to their own account (`account.ref`, in every answer about their own account). The device saves it with each share. Someone else signing in on the same device, or a guest, sees that conversation as a local one: no link, no Stop sharing, and Share switched off while the owner's link is live.
- **One share, however the request goes.** The device writes down that it is about to share, with the id the share will have, before it uploads. If the answer is lost it asks the server which shares exist before doing anything else. "Nothing was uploaded" is shown only when the server refused; otherwise the panel says the result could not be confirmed.
- **What is uploaded:** the messages on the device that nobody else wrote, the cleaned page address and title, and the pin's description. Not reactions, not drafts.
- **Other people's replies** are fetched when the conversation is opened in the drawer and kept on the device with their names. They stay after sharing ends, are counted in the panel, and go into a new link only when the owner ticks the box.
- **The name.** Save and Enter rename the account on the server (`PATCH /me`); the device's stored name follows. The drawer also picks up a name changed on another device when it opens a conversation.

Not built, each waiting on the maintainer:

- **Replies the owner writes in the drawer after sharing** stay on the device. Recipients do not see them, and the panel does not say so.
- **Deleting a shared conversation** from the device, or clearing Blob's data, does not stop its link. A link set to "Until I stop sharing" would then stay live with no control left on the device.
- **"Clearly marked if it could not be refreshed"** (in the list above) has no screen. A conversation whose refresh failed looks the same as one that refreshed.
- **A share that belongs to someone else on the device** shows the line "Sharing is unavailable in this build.", which is not the real reason.
- **The Shared label in lists** (History, Activity) is step 6. Today it shows only inside the open conversation.

## 3. Receiving a shared comment

### Opening a link while signed out (3 December 2026)

- Active, expired, stopped and unrecognized share links all show the same sign-in screen. Its wording is still open. After sign-in, Blob checks access. A live link opens the conversation. An unavailable link shows **This conversation is no longer shared.** If the check fails because the connection drops, keep the session and offer **Try again**.
- Chat previews use the same title, **Blob · Shared conversation**, and description, **Sign in to read and reply.**, for every shared link. The preview reveals nothing about the author, website, comment or link status.

### The web page: as built (4 December 2026)

What the code does, for whoever builds replying. Nothing here changes a decision above. The first three points were recommended to the maintainer before building and are recorded as built, for the maintainer to overrule.

- **One server.** The sharing server serves the page: the same built page at every `/t/<code>`, with the page's own files under `/assets/`. No second backend. On the real address the email-pictures Worker must make room first (see STATUS.md).
- **Google by redirect.** The browser goes to Google and comes back to `/auth/google`. No Google script is loaded on Blob's page. The Google client needs that address listed as a redirect address, once per copy of the server.
- **The session is a cookie scripts cannot read**, for 30 days. It is honoured only under `/api/v1/web/`, only for requests Blob's own page made, and only to read a conversation, say who is signed in, and sign out. Replying will need that list widened deliberately.
- **Signed out, nothing is asked about the link.** The page shows the sign-in screen without contacting the server. After sign-in the server checks access before sending anything, and answers a stopped, expired, unknown or malformed link the same way.
- **An emailed code on the web** uses the popup's requests, rules and wording. What waits in the tab is the code's reference and the address, never the digits, and it is gone when the tab closes.
- **Not built:** replying and everything around it (below), the design for the code screen (the conversation was redrawn on 4 December from references and Blob's own comment card, not from a Figma design), and "Not you? Sign out" (a plain "Sign out" stands in).

### Reading the conversation

- When a recipient opens a shared link and access is confirmed, start at the original comment, even if the conversation has many replies.
- Show up to the first three replies beneath the original comment, in conversation order, oldest first. If more remain, show their count on the button (for example, **View 1 more reply** or **View 37 more replies**). With three or fewer replies, omit the button.
- One tap reveals all remaining replies inline, in the same order. Keep the reader’s place by showing reply 4 where the button was, directly after reply 3.
- **Reply** beneath the original comment opens an inline text field there. Recipients can start writing while the remaining replies are collapsed. Show **Replying as [display name]** and **Post reply** beside the field.
- If the recipient has never chosen a display name, show **Name shown with your reply** above the reply box. They can write while choosing a name. Once the name saves, keep the draft, show **Replying as [display name]**, and enable **Post reply** when the draft contains text. Only pressing **Post reply** publishes it. Later replies reuse the saved name.
- Once Blob confirms a reply was posted, close the field and show **Reply posted.** in its place. Keep the reader’s scroll position and the current reply expansion. If their reply is out of view, offer **View reply** beside the confirmation. Selecting it reveals the remaining replies if needed and takes the reader directly to their own reply.
- If the connection drops before Blob confirms a post, keep the full draft in the open field and show **We couldn’t confirm whether your reply was posted.** Offer **Try again**. Each retry uses the same submission ID and original text. If the first attempt succeeded, confirm that reply. Otherwise, post it once if access still allows it.
- If the link expires while someone is writing, replace the conversation and posting controls with **This conversation is no longer shared.** If they have an unfinished reply, keep only their draft selectable in the current tab, offer **Copy draft**, and show **You can copy your draft before leaving this page.** With an empty draft, show only the ended-link message.
- Every shared link opens the web conversation by default. After signing in, recipients can read the comments and reply in their browser. The page shows the original page's title and address and a description of the pinned element. It does not show the website itself and never a screenshot.
- People who already have Blob can choose **Open on the page** to see the pin on the original website. Blob uses the same anchoring and "Location unavailable" behaviour as local comments.
- Before the Chrome Web Store release, the unpacked extension ZIP is for testers. A public install prompt on the recipient page waits until Blob is available in the store.
- Blob never gives anyone access to the website a comment is on. If the recipient cannot open that website, they still have the conversation as text.
- Replies appear when the conversation is opened or refreshed. Live updates are Milestone 4.

### History decision (28 November 2026)

- The owner's shared conversations stay under their websites in History and carry a **Shared** label.
- A recipient chooses **Save to History** to add a conversation to **Saved shared threads**. Opening the link or replying leaves History unchanged.
- A saved entry follows the same access rules as the link. If the owner stops sharing or the link expires, the entry can no longer open the conversation.

## 4. Server rules

- Every request is checked on the server: who is signed in, whether the conversation is shared, whether the link is still on. The extension and web page are never trusted to decide.
- For a timed link, check the deadline on every read and reply, including replies submitted from a page opened before expiry.
- Only the owner can stop sharing or delete a conversation. People can delete their own replies.
- All input is validated again on the server and stored as plain text. Size limits on everything.
- Firm limits on sign-ins, shares and replies per person, counted in the database. Cloudflare's built-in limiter proved too loose to rely on (see the feedback relay notes in STATUS.md).
- Links are long random values that cannot be guessed, and are not the conversation's internal id.

## Capacity

**Requirement (maintainer, 28 November 2026): from the start, the server is stress-tested to show it can serve about 150 people at the same time without failing.** The load test is built in step 1, alongside the server, not added at the end.

What the test can and cannot show:

- **On a developer's machine and in CI**, the server runs locally. A test with 150 simulated people shows that Blob's own code is correct and frugal under load: no lost or doubled replies, no request that needs more work than the limits allow. It says nothing about Cloudflare's capacity.
- **Against a deployed copy on Cloudflare**, the same test shows real behaviour: response times and whether anything is refused. This needs the maintainer's database and a separate test deployment, never the real one with people's conversations in it.

Cloudflare's free-plan limits that matter, read from its documentation on 28 November 2026:

| Limit | Free plan | What it means for Blob |
| --- | --- | --- |
| Requests | 100,000 a day; no limit per second | 150 people at once is not a problem in itself. The daily total is the ceiling. |
| Work per request | 10 ms of processor time | Each request must stay light. Slow password-style scrambling is ruled out for fingerprints. |
| Database queries per request | 50 | Each request should need only a handful. |
| Database | Answers one query at a time; queues the rest, then refuses when the queue is full | Fast queries are what keep 150 people moving. A 1 ms query allows about 1,000 a second. |
| Rows written | 100,000 a day | A reply is a few rows. Fine at this scale, but it is a ceiling. |
| Rows read | 5 million a day | Lists must be read with indexes, not by scanning. |

When a daily limit is reached, Cloudflare refuses requests until midnight UTC. Blob must then say it is busy and lose nothing, as it does for a failed save today.

### Load test decisions (28 November 2026)

- **What "150 people at the same time" means.** First a rush: 150 signed-in people each open a shared conversation within the same ten seconds, and one in five replies. Then steady use: all 150 keep reading and replying, one action each every ten seconds, for two minutes. That is about 2,000 requests, a small part of a day's allowance.
- **Pass marks.** No request fails. No reply is lost or doubled. On Cloudflare, 95 in 100 responses arrive within one second. Local timings are reported but not judged, because a developer's machine is not Cloudflare.
- **Where it runs.** A small version on every change, locally and in CI. The full 150-person version against a separate test copy on Cloudflare before release, never against the real one. The full version is not run on every change, because it would use up the daily allowance.
- **The daily ceiling.** Accepted for now, to keep to free infrastructure. The plan records how many active people a day the free allowance supports once the server's real cost per action is measured. When the ceiling is reached, Blob says it is busy and to try again later, and loses nothing. Cloudflare's paid plan (5 dollars a month) removes the request ceiling if it is ever needed; that would be a new decision.
- Signing in for the test uses test accounts through a sign-in that exists only on the local server and the test copy. It must be impossible to switch on in the real deployment.

### Load test results so far (28 November 2026)

The agreed scenario: 150 people, about 2,200 requests, about 620 replies of which one in ten is deliberately sent twice.

| Where it ran | Result |
| --- | --- |
| In the unit tests, against the server's code with a stand-in database | Passed. No request failed; no reply lost or doubled. |
| On the development machine, against the server running on Cloudflare's own runtime and database engine (`wrangler dev`), every wave of 150 fired at the same instant | Passed, the same. Responses took 1.5 to 2.3 seconds, which is that machine working through 150 requests at once, not a measure of Cloudflare. |
| The same, with actions spread over two real minutes as people's would be | Passed, the same. Half of reads within 19 ms and 95 in 100 within 91 ms; replies 26 ms and 66 ms. A few took over two seconds while the machine was also running other tests. |
| Against the test copy on Cloudflare, actions spread over two real minutes as people's would be (the agreed test), run twice | **Passed both times.** 2,232 and 2,382 requests, 627 replies, 72 sent twice: none failed, none lost, none doubled. Reads: half within 233 ms, 95 in 100 within 392 and 446 ms. Replies: half within 246 ms, 95 in 100 within 446 and 494 ms. The pass mark is one second. The slowest single read took 1.7 seconds and the slowest reply 2.0. |
| Against the test copy on Cloudflare, every wave of 150 fired at the same instant (harsher than agreed; times not judged) | Passed on correctness: 2,367 requests, none failed, none lost, none doubled. Responses queue: half within about 940 ms, 95 in 100 within about 1.36 seconds. |

What the Cloudflare runs showed, beyond the pass:

- **The database takes requests one at a time, and it shows.** At the agreed pace (about 15 requests a second) there is plenty of room. When 150 arrive in the same instant they queue and the last waits about 1.4 seconds. Nobody is refused; they wait.
- **Signing in and deleting an account are the slow actions**: about 1.5 seconds each when all 150 do it in the same instant, which is how the test sets up and tidies. They are not part of the pass mark, and 150 people do not sign in in the same instant, but this is the first place a real rush would be felt.
- **The first deploy found a fault the other tests could not.** Deleting an account failed on Cloudflare, because Cloudflare's database refuses a text pattern longer than 50 characters and plain SQLite does not. The statement was rewritten without a pattern, the stand-in database now refuses patterns outright, and `npm run test:smoke` walks through every kind of request against a deployed copy so the next difference of this kind is found in a minute.
- The measurements are from one afternoon, one place (the maintainer's connection, to a database in western Europe) and an empty database. They are not a promise about other places or a full database.
- **The pass mark is measured from the tester's connection, and the connection is most of it.** The agreed test was run twice more that evening, after Google sign-in was added to the server. Both passed with nothing failed, lost or doubled, but slower: 95 in 100 reads within 966 and 870 ms, replies within 929 and 834 ms, against a one-second mark. Straight afterwards, 300 requests that touch no database and none of Blob's rules (`/health`) took half within 242 ms and 95 in 100 within 632 ms, about what a full read had taken that afternoon. So the evening's extra time was the connection to Cloudflare, not the server or the change. The first of those two runs also shared the machine with the browser tests. What this means: on a poor connection the one-second mark has little room, and a failure of the timing part alone should be checked against `/health` before the server is blamed.

What one action costs, measured in the unit tests:

| Action | Database statements (free plan allows 50) | Rows written |
| --- | --- | --- |
| Opening a conversation | 3 | 0 |
| Replying | 6 | up to 3 (the reply and two counters) |

What the free plan's daily allowance supports, from those figures:

- 100,000 requests a day is the first ceiling. At 100 requests per person per day, that is about 1,000 active people a day. The whole 150-person scenario uses about 2% of a day.
- 100,000 rows written a day allows about 33,000 replies a day.

These are arithmetic from measured costs, not a test of Cloudflare.

## Chrome and privacy requirements

- One new permission: `identity`, for Google sign-in. Still no `host_permissions`, `content_scripts` or `web_accessible_resources`. The manifest check is updated on purpose, not loosened.
- One new manifest line, decided 4 December 2026: `externally_connectable`, naming only Blob's own web page on the build's sharing server, so that page can hand a reader over to the extension for "Open on the page" (step 5). It is not a permission and shows no install warning. Added ahead of step 5 at the maintainer's request; nothing listens to it until step 5 is built. The manifest check allows exactly that one address.
- The web page stays, alongside the hand-off (decided the same day): a reader on a phone, or without Blob, has nowhere else to read the conversation.
- The overlay still never calls the network. Requests go through the background, as now.
- The sign-in session is kept in the extension's own storage, never where a website can read it.
- The stored data gains a "shared" marker on conversations, so the schema version goes up with a migration.
- Nothing about unshared comments, browsing, or the page's content beyond the pin's description is sent.
- PRIVACY.md is rewritten to say what is stored on the server, for how long, and how to delete it. AGENTS.md's scope section is updated when building starts.

## Out of scope

Private rooms, invitations and named recipients; live updates and presence; email or push notifications (Blob holds no readable address to send them to); an Inbox; reactions; editing a comment after posting; billing; Chrome Web Store publishing.

## What the maintainer needs to set up

All are free and done once; step-by-step instructions will be written when they are needed.

1. A Google Cloud project with a "Sign in with Google" client. **Done 28 November 2026.** The project belongs to a Google account made for Blob, not the maintainer's personal one. The client is of the "Web application" type and its Client ID is `89981324590-rij6cnetp3e76gg8lt4ggft2345mjkhv.apps.googleusercontent.com`. A Client ID is public by design; the client secret is not used and is never written here. The consent screen is in Testing, so only the listed test users can sign in. Under **Authorised redirect URIs** the client needs exactly `https://afckmoackeidmenkdkpegmhfjcbnkdac.chromiumapp.org/` (the trailing slash matters); until the maintainer adds it, Google refuses the sign-in with "redirect_uri_mismatch".
2. A D1 database on the existing Cloudflare account. The test copy's database exists; the real service's does not yet.
3. For step 7 only: a Resend account with a sending address on the project's domain.

## Order of work

Small steps, each reviewable on its own:

1. Server and database with the access rules and their tests, and the 150-person load test (see "Capacity"). No interface yet. **Built 28 November 2026**, in `worker/api/`. Not deployed.
2. Sign in and sign out in the extension. **Built 28 November 2026.** See "Google sign-in decisions". Not yet tried with a real Google account.
3. Share a comment, choose its expiry, copy the link and stop sharing. **Built 4 December 2026** (drawer screens by Codex, 3 December; connection to the server, 4 December). See "Sharing from the drawer: as built". The maintainer deployed the test copy and reported on 4 December that it works there.
4. The web page for recipients: sign in, read, reply. **Built as far as reading, 4 December 2026** (sign-in screen by Codex; serving, sign-in and reading connected the same day). See "The web page: as built". Not deployed; replying is not built.
5. "Open on the page" for recipients with the extension.
6. The owner's Shared label, Save to History for recipients, account deletion and privacy documentation.
7. **Built for the popup, 1 December 2026; not deployed.** Sign in with an emailed one-time code, for people without a Google account. A six-digit code typed into the popup or the web page; no password. See "Sign-in code decisions".

## Still to confirm

Decide where Blob keeps the chosen photo, who can retrieve it, and when to discard the old copy after replacement, a switch to initials or account deletion. The [revised picker](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=391-3370), [changed Google photo](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=393-3439) and [temporary initials fallback](https://www.figma.com/design/Fcy1Fpb2zNZALUhRbNjkUC/Blob?node-id=393-3371) show the agreed user-facing behavior.

## Verification

Sign in with Google and choose photo A. Change it to B at Google, sign in again, and reopen an older comment on another device. Expect A until the author explicitly chooses B. Block loading B and verify that current initials appear, reading and replying still work, and the stored choice survives. Restore loading and expect B to reappear. Switch back to initials and reopen the comment. Check that a new Google account starts with initials and an email-only account can contribute with initials and no picker.

Check that renaming preserves authorship and updates the name and initials on an older shared comment. Fail an avatar save after the name has been saved, then confirm that the previous avatar and draft survive, retry only saves the avatar, and the author can explicitly post once. Check that neither sign-in path offers character presets.

Start email verification, switch to Google and cancel before and after the original deadline. With two test accounts, check whose name appears before sharing or replying and that switching alone never posts. A first-time email user can read with no display name; their first contribution asks for one and a later contribution reuses it.

Exercise the fifth wrong attempt both during and after the resend cooldown. Interrupt the verification response after the server accepts or rejects an attempt and retry it. Check that the result survives the retry and a wrong attempt counts once. Expire a shared link while signing in and verify that the session succeeds while the thread stays inaccessible.

For email sign-in, close and reopen the popup before and after expiry. Exercise Back, failed and successful sends for both address changes and resends, and verification with a replaced code. Check the address binding, deadline and number of emails sent. Verify each post-sign-in destination, including that returning to Share leaves the thread local until the owner confirms.

Use a controlled clock to check all four expiry choices. For timed links, check access just before and at the deadline, including a saved entry and a reply submitted from an already-open tab. Verify that visits leave the deadline unchanged and that expiry removes the server copy and replies while preserving the owner's local copy.

Share the same conversation again after each way of ending access. Verify that the new link opens and that the previous link and its saved History entry still show **No longer shared**.

Server rules get unit tests that try the forbidden cases: not signed in, link switched off, someone else's conversation, oversized input. Browser tests run against a local stand-in server with a test sign-in, never real Google accounts, and nothing in them is presented as the real service. Before the milestone is called done, the whole journey is run by hand in real Chrome with two real accounts.
