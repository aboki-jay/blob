/**
 * The sign-in email, word for word as approved in docs/email/.
 *
 * It is copied here because the server cannot read files when it runs. A test
 * (tests/unit/api-email.test.ts) fails if this copy and docs/email/ ever differ,
 * so change the approved files first and then this one to match.
 */

/** Where the six characters of the code go. */
export const CODE_SLOT = '{{{CODE}}}';

export const SIGN_IN_SUBJECT = 'Your Blob sign-in code';

export const SIGN_IN_TEXT = `Enter this code in Blob within 10 minutes.

{{{CODE}}}

Have feedback about Blob? Write to blob@davidokunlola.com.
`;

export const SIGN_IN_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Your Blob sign-in code</title>
</head>
<body style="margin:0;background:#ffffff;color:#26272c;font-family:Inter,Arial,sans-serif;">
  <table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;">
    <tr>
      <td style="padding:32px 24px;">
        <p style="margin:0 0 28px;color:#623df5;font-size:20px;font-weight:bold;">Blob</p>
        <h1 style="margin:0 0 12px;font-size:24px;line-height:32px;">Your sign-in code</h1>
        <p style="margin:0;font-size:16px;line-height:24px;">Enter this code in Blob within 10 minutes.</p>
        <p style="margin:20px 0 28px;padding:16px 20px;background:#f4f4f6;border-radius:8px;font: bold 32px/40px 'Courier New',monospace;letter-spacing:4px;">{{{CODE}}}</p>
        <p style="margin:0;padding-top:16px;border-top:1px solid #dedfe3;font-size:14px;line-height:22px;">
          Have feedback about Blob? Write to <a href="mailto:blob@davidokunlola.com" style="color:#5532e0;">blob@davidokunlola.com</a>.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
`;
