/**
 * "Your Pro access is ending soon" email: the template only, no sending.
 * Built from tables with inline styles because Outlook and Gmail ignore most other CSS.
 */

/** Used for the expiry date. The zone is printed in the email, so it is exact for everyone. */
export const EXPIRY_TIME_ZONE = 'Australia/Sydney';

const SUPPORT_EMAIL = 'support@stattrackr.co';
const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export type AccessEndingEmailInput = {
  firstName: string | null;
  accessEndsAt: Date;
  daysRemaining: number;
  /** Site origin, no trailing slash. */
  appUrl: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatExpiry(accessEndsAt: Date): { date: string; time: string } {
  const date = new Intl.DateTimeFormat('en-AU', {
    timeZone: EXPIRY_TIME_ZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(accessEndsAt);
  const time = new Intl.DateTimeFormat('en-AU', {
    timeZone: EXPIRY_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).format(accessEndsAt);
  return { date, time };
}

export function buildAccessEndingEmail(input: AccessEndingEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const { date, time } = formatExpiry(input.accessEndsAt);
  const days = `${input.daysRemaining} ${input.daysRemaining === 1 ? 'day' : 'days'}`;
  const name = input.firstName?.trim() || 'there';
  const manageUrl = `${input.appUrl}/subscription`;
  const unsubscribeUrl = `mailto:${SUPPORT_EMAIL}?subject=Unsubscribe`;
  const year = input.accessEndsAt.getUTCFullYear();
  const subject = `Your StatTrackr Pro access ends in ${days}`;

  const p = `margin:0 0 16px;font-family:${FONT};font-size:16px;line-height:26px;color:#3f3f46;`;
  const label = `font-family:${FONT};font-size:11px;line-height:16px;font-weight:600;letter-spacing:0.08em;color:#71717a;`;
  const small = `font-family:${FONT};font-size:12px;line-height:19px;color:#71717a;`;

  const html = `<!doctype html>
<html lang="en" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${subject}</title>
<!--[if mso]>
<xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml>
<style>table{border-collapse:collapse;}td,p,h1,a,span{font-family:Arial,sans-serif !important;}</style>
<![endif]-->
<style>
@media only screen and (max-width:600px){
  .outer{padding:16px 10px !important;}
  .px{padding-left:24px !important;padding-right:24px !important;}
  .h1{font-size:25px !important;line-height:32px !important;}
  .stack{display:block !important;width:100% !important;box-sizing:border-box !important;}
  .stack-end{border-left:0 !important;border-top:1px solid #e4e4e7 !important;}
  .btn{width:100% !important;}
  .btn a{display:block !important;text-align:center !important;}
}
</style>
</head>
<body style="margin:0;padding:0;background-color:#f7f8fa;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f7f8fa;">Your Pro access expires on ${date}. Reactivate any time before then.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f7f8fa" style="background-color:#f7f8fa;">
<tr><td class="outer" align="center" style="padding:48px 16px;">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td bgcolor="#ffffff" style="background-color:#ffffff;border:1px solid #e4e4e7;border-radius:12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">

<tr><td class="px" style="padding:24px 40px;border-bottom:1px solid #ececef;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="32" valign="middle"><img src="${input.appUrl}/images/stattrackr-email-logo.png" width="32" height="32" alt="" style="display:block;width:32px;height:32px;border:0;"></td>
<td valign="middle" style="padding-left:10px;font-family:${FONT};font-size:17px;line-height:24px;font-weight:700;letter-spacing:-0.01em;color:#09090b;">StatTrackr</td>
<td align="right" valign="middle" style="${label}font-size:10px;white-space:nowrap;">PRO SUBSCRIPTION</td>
</tr></table>
</td></tr>

<tr><td class="px" style="padding:40px 40px 0;">
<h1 class="h1" style="margin:0 0 24px;font-family:${FONT};font-size:30px;line-height:38px;font-weight:700;letter-spacing:-0.025em;color:#09090b;">Your Pro access is ending soon.</h1>
<p style="${p}">Hi ${escapeHtml(name)},</p>
<p style="${p}">Thanks for being part of StatTrackr Pro.</p>
<p style="${p}">Your subscription has been cancelled, but you&#39;ll continue to enjoy your Pro benefits for another ${days}.</p>
</td></tr>

<tr><td class="px" style="padding:12px 40px 28px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e4e4e7;border-radius:10px;border-collapse:separate;"><tr>
<td class="stack" width="46%" valign="top" style="padding:22px 24px;">
<div style="font-family:${FONT};font-size:44px;line-height:46px;font-weight:700;letter-spacing:-0.04em;color:#09090b;">${input.daysRemaining}</div>
<div style="${label}padding-top:6px;color:#09090b;">${input.daysRemaining === 1 ? 'DAY' : 'DAYS'} REMAINING</div>
</td>
<td class="stack stack-end" width="54%" valign="top" style="padding:22px 24px;border-left:1px solid #e4e4e7;">
<div style="${label}">PRO ACCESS EXPIRES</div>
<div style="padding-top:8px;font-family:${FONT};font-size:18px;line-height:24px;font-weight:600;letter-spacing:-0.01em;color:#09090b;">${date}</div>
<div style="padding-top:2px;font-family:${FONT};font-size:14px;line-height:20px;color:#71717a;">${time}</div>
</td>
</tr></table>
</td></tr>

<tr><td class="px" style="padding:0 40px 40px;">
<p style="${p}">Your Pro access will expire on <strong style="font-weight:600;color:#09090b;white-space:nowrap;">${date}</strong>.</p>
<p style="${p}margin-bottom:28px;">We&#39;d love to have you stay with us. You can reactivate your subscription at any time before your access expires.</p>
<table role="presentation" class="btn" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="btn" align="center" bgcolor="#09090b" style="background-color:#09090b;border-radius:8px;mso-padding-alt:14px 28px;"><a href="${manageUrl}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">Reactivate Pro</a></td>
</tr></table>
</td></tr>

<tr><td class="px" style="padding:28px 40px 32px;border-top:1px solid #ececef;">
<p style="${p}font-size:14px;line-height:22px;">If you have any questions, our team is always happy to help. <a href="mailto:${SUPPORT_EMAIL}" style="color:#09090b;text-decoration:underline;">${SUPPORT_EMAIL}</a></p>
<p style="${p}margin-bottom:0;font-size:14px;line-height:22px;">Thanks for being with us,<br><strong style="font-weight:600;color:#09090b;">The StatTrackr Team</strong></p>
</td></tr>

</table>
</td></tr>
<tr><td class="px" align="center" style="padding:24px 40px 0;${small}">
You received this email because you cancelled your StatTrackr Pro subscription and your paid access is about to end. <a href="${unsubscribeUrl}" style="color:#71717a;text-decoration:underline;">Unsubscribe</a><br><br>
18+ only. Gambling Help Online: 1800 858 858<br>
&copy; ${year} StatTrackr. All rights reserved.
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;

  const text = `Your Pro access is ending soon.

Hi ${name},

Thanks for being part of StatTrackr Pro.

Your subscription has been cancelled, but you'll continue to enjoy your Pro benefits for another ${days}.

${days.toUpperCase()} REMAINING
Your Pro access will expire on ${date}, ${time}.

We'd love to have you stay with us. You can reactivate your subscription at any time before your access expires.

Reactivate Pro: ${manageUrl}

If you have any questions, our team is always happy to help: ${SUPPORT_EMAIL}

Thanks for being with us,
The StatTrackr Team

You received this email because you cancelled your StatTrackr Pro subscription and your paid access is about to end. To unsubscribe, email ${SUPPORT_EMAIL} with the subject "Unsubscribe".
18+ only. Gambling Help Online: 1800 858 858
(c) ${year} StatTrackr. All rights reserved.`;

  return { subject, html, text };
}
