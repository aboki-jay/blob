/**
 * The sign-in email, word for word as approved in docs/email/.
 *
 * It is copied here because the server cannot read files when it runs. A test
 * (tests/unit/api-email.test.ts) fails if this copy and docs/email/ ever differ,
 * so change the approved files first and then this one to match.
 *
 * The HTML names three pictures at https://blob.davidokunlola.com/email/, which
 * worker/email-assets serves. It has no links.
 */

/** Where the six characters of the code go. */
export const CODE_SLOT = '{{{CODE}}}';

export const SIGN_IN_SUBJECT = "Your Blob sign-in code";

export const SIGN_IN_TEXT = `Verify your Blob sign-in

We received a request to sign in to Blob with the following code. Enter it in Blob where you started signing in.

{{{CODE}}}

If you didn’t try to sign in to Blob, you can ignore this email. The code stays active for 10 minutes.
`;

export const SIGN_IN_HTML = `<!doctype html>
<html lang="en" style="color-scheme:light dark;">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>Your Blob sign-in code</title>
  <style>
    @media (prefers-color-scheme: dark) {
      .email-surface { background-color:#090a0b !important; color:#f9fafa !important; }
      .banner-surface { background-color:#0e0e11 !important; color:#f9fafa !important; }
      .banner-light { display:none !important; max-height:0 !important; overflow:hidden !important; }
      .banner-dark { display:block !important; max-height:none !important; overflow:visible !important; }
      .code-panel { background-color:#131316 !important; color:#f9fafa !important; }
      .email-footer { border-top-color:#1d1e1f !important; }
    }
  </style>
</head>
<body class="email-surface" bgcolor="#ffffff" style="margin:0;padding:0;background-color:#ffffff;color:#26272c;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
  <div aria-hidden="true" style="display:none!important;visibility:hidden;opacity:0;overflow:hidden;max-height:0;max-width:0;font-size:1px;line-height:1px;mso-hide:all;">Enter this code in Blob within 10 minutes.</div>
  <table role="presentation" class="email-surface" width="100%" bgcolor="#ffffff" border="0" cellpadding="0" cellspacing="0" style="background-color:#ffffff;color:#26272c;">
    <tr>
      <td align="center" style="padding:10px 16px;">
        <!--[if mso]><table role="presentation" width="512" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="max-width:512px;margin:0 auto;">
          <tr>
            <td align="left" style="padding:24px 0;">
              <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                <tr>
                  <td width="24"><img src="https://blob.davidokunlola.com/email/logo.png" width="24" height="24" alt="Blob" style="display:block;border:0;font-size:0;line-height:0;"></td>
                  <td valign="middle" style="padding-left:6px;font-size:13px;line-height:20px;font-weight:500;">Blob</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="banner-surface" align="center" bgcolor="#f9fafa" style="background-color:#f9fafa;color:#26272c;border-radius:16px;">
              <img class="banner-light" src="https://blob.davidokunlola.com/email/banner.png" width="512" height="200" alt="Blob" style="display:block;width:100%;max-width:512px;height:auto;aspect-ratio:512/200;border:0;border-radius:16px;font-size:24px;font-weight:700;">
              <img class="banner-dark" src="https://blob.davidokunlola.com/email/banner-dark.png" width="512" height="200" alt="" style="display:none;max-height:0;overflow:hidden;mso-hide:all;width:100%;max-width:512px;height:auto;aspect-ratio:512/200;border:0;border-radius:16px;">
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:28px 0;">
              <h1 style="margin:0 0 16px;font-family:Geist,Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-0.24px;">Verify your Blob sign-in</h1>
              <p style="margin:0 10px;font-size:14px;line-height:24px;letter-spacing:-0.14px;">We received a request to sign in to Blob with the following code. Enter it in Blob where you started signing in.</p>
            </td>
          </tr>
          <tr>
            <td class="code-panel" align="center" valign="middle" height="100" bgcolor="#f4f4f6" style="background-color:#f4f4f6;color:#26272c;border-radius:24px;font-family:Geist,Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:24px;line-height:32px;font-weight:700;letter-spacing:-0.24px;font-variant-numeric:tabular-nums;">{{{CODE}}}</td>
          </tr>
          <tr>
            <td align="center" valign="top" style="padding:24px 10px 83px;font-size:14px;line-height:24px;letter-spacing:-0.14px;">If you didn’t try to sign in to Blob, you can ignore this email. The code stays active for 10 minutes.</td>
          </tr>
          <tr>
            <td class="email-footer" style="padding:0 10px 40px;border-top:1px solid #dedfe3;">
              <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
                <tr>
                  <td valign="top" style="padding-right:12px;font-family:Geist,Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:20px;line-height:28px;font-weight:600;">Blob</td>
                  <td align="right" valign="top" style="font-size:14px;line-height:24px;">Drop a thought. Start a conversation.</td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>
`;
