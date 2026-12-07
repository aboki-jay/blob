# Blob email templates

## Sign-in code

**Subject** — Your Blob sign-in code  
**Inbox preview** — Enter this code in Blob within 10 minutes.

The Worker fills the [HTML body](sign-in-code.html) with a six-digit string so leading zeros survive. Mail apps that support the dark-mode media query show the dark palette and [dark banner](assets/banner-dark.png). The inline styles provide the light design when the app strips the stylesheet. The instructions, code and expiry remain readable with pictures blocked.

Plain-text body:

```text
Verify your Blob sign-in

We received a request to sign in to Blob with the following code. Enter it in Blob where you started signing in.

{{{CODE}}}

If you didn’t try to sign in to Blob, you can ignore this email. The code stays active for 10 minutes.
```

## Feedback notification for the maintainer

**Subject** — Blob feedback: {{subjectRating}}

[Plain-text body](feedback-notification.txt) matching the current feedback relay. Use the selected rating for both rating fields. For a message alone, use `no rating` in the subject and `not given` in the body. For a rating alone, use `(no message)` in the body. An unavailable version appears as `unknown`. Preserve the sender's wording and line breaks.

## Feedback receipt for the sender

**Subject** — Thanks for your feedback on Blob  
**Inbox preview** — Your feedback reached the Blob team.

[HTML body](feedback-receipt.html) for a sender who wants an emailed confirmation. The current form confirms success inside Blob and collects no email address. Delivery of this template would need a separately agreed way for senders to request a receipt and supply a destination. Use the receipt only after the feedback submission succeeds.

Plain-text body:

```text
Your feedback reached the Blob team.

Something to add? Write to blob@davidokunlola.com.
```
