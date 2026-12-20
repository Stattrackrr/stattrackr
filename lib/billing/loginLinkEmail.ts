/**
 * The "You're Pro" email sent after a guest checkout, and when someone asks for it again.
 * Table layout and inline styles only, so it renders the same in Gmail, Outlook and Apple Mail.
 */

const SITE = 'https://www.stattrackr.co';
const LOGO = `${SITE}/images/apple-touch-icon.png`;

const UNLOCKED = [
  ['Full props board', 'Every prop for NBA, AFL, NBL, Soccer, ATP and WTA, updated live.'],
  ['Advanced stats', 'Usage, CBA %, match ratings, hold % and more for every sport.'],
  ['Tools board', 'Arbs, EV, middles and bonus bets in one place.'],
] as const;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildLoginLinkEmail(opts: { to: string; link: string; newAccount: boolean }) {
  const { to, link, newAccount } = opts;
  const subject = newAccount
    ? "You're Pro! Finish setting up your StatTrackr account"
    : "You're Pro! Log in to StatTrackr";
  const action = newAccount ? 'Set up my account' : 'Log in to StatTrackr';
  const intro = newAccount
    ? 'Your payment went through and Pro is active. One last step: pick a username and password so you can log in any time.'
    : 'Your payment went through and Pro is active on your account. Log in to start using it.';

  const href = escapeHtml(link);
  const email = escapeHtml(to);

  const unlockedRows = UNLOCKED.map(
    ([title, body]) => `
              <tr>
                <td width="28" valign="top" style="padding:0 0 14px 0;font-size:16px;line-height:22px;color:#a78bfa;">&#10003;</td>
                <td valign="top" style="padding:0 0 14px 0;">
                  <div style="font-size:15px;line-height:22px;font-weight:600;color:#ffffff;">${title}</div>
                  <div style="font-size:14px;line-height:20px;color:#9ca3af;">${body}</div>
                </td>
              </tr>`
  ).join('');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#050d1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#050d1a;">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
        <tr>
          <td align="center" style="padding:0 0 24px 0;">
            <a href="${SITE}" style="text-decoration:none;">
              <img src="${LOGO}" width="44" height="44" alt="StatTrackr" style="display:block;border:0;border-radius:12px;">
            </a>
          </td>
        </tr>
        <tr>
          <td style="background-color:#0a1929;border:1px solid #1f2937;border-radius:20px;padding:36px 32px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background-color:#2e1065;border-radius:999px;padding:5px 12px;font-size:12px;line-height:16px;font-weight:700;letter-spacing:1px;color:#c4b5fd;">PRO ACTIVE</td>
              </tr>
            </table>
            <h1 style="margin:18px 0 0 0;font-size:28px;line-height:34px;font-weight:700;color:#ffffff;">Welcome to StatTrackr Pro</h1>
            <p style="margin:12px 0 0 0;font-size:16px;line-height:24px;color:#d1d5db;">${escapeHtml(intro)}</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0 0;">
              <tr>
                <td align="center" style="border-radius:999px;background-color:#7c3aed;">
                  <a href="${href}" style="display:block;padding:15px 24px;font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">${action}</a>
                </td>
              </tr>
            </table>
            <p style="margin:12px 0 0 0;font-size:13px;line-height:19px;color:#6b7280;text-align:center;">This button works once and expires soon.</p>
            <div style="height:1px;background-color:#1f2937;margin:28px 0 24px 0;line-height:1px;font-size:1px;">&nbsp;</div>
            <div style="font-size:13px;line-height:18px;font-weight:700;letter-spacing:1px;color:#6b7280;padding:0 0 14px 0;">WHAT YOU'VE UNLOCKED</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${unlockedRows}
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 8px 0 8px;font-size:13px;line-height:19px;color:#6b7280;text-align:center;">
            Button expired? Go to <a href="${SITE}/login" style="color:#a78bfa;text-decoration:underline;">stattrackr.co/login</a> and use "Forgot password" with ${email}.
          </td>
        </tr>
        <tr>
          <td style="padding:16px 8px 0 8px;font-size:12px;line-height:18px;color:#4b5563;text-align:center;">
            You're getting this because you subscribed to StatTrackr Pro with ${email}.<br>
            Manage or cancel your plan any time from your account.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  const text = [
    'Welcome to StatTrackr Pro',
    '',
    intro,
    '',
    `${action}: ${link}`,
    '(This link works once and expires soon.)',
    '',
    "What you've unlocked:",
    ...UNLOCKED.map(([title, body]) => `- ${title}: ${body}`),
    '',
    `Link expired? Go to ${SITE}/login and use "Forgot password" with ${to}.`,
  ].join('\n');

  return { subject, html, text };
}
