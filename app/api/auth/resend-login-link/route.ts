export const dynamic = 'force-dynamic';

import { after, NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { cleanEmail } from '@/lib/billing/checkoutSession';
import { findProfileByEmail, sendLoginLink, sendLoginLinkWithResend } from '@/lib/billing/guestFulfillment';
import { isEntitlingStatus } from '@/lib/stripeCustomer';
import { checkRateLimitAsync } from '@/lib/rateLimit';
import { RESEND_LOGIN_LINK_REPLY } from '@/lib/billing/messages';

/**
 * "Resend my login email" from /welcome. Only Pro accounts get a link (that is who
 * this page is for); the answer is identical either way, and it is rate-limited by IP
 * and by email.
 */
export async function POST(request: NextRequest) {
  const ipLimit = await checkRateLimitAsync(request, {
    keyPrefix: 'resend-login-link-ip',
    maxRequests: 10,
    windowMs: 60 * 60 * 1000,
  });
  if (!ipLimit.allowed) return ipLimit.response!;

  const body = await request.json().catch(() => ({}));
  const email = cleanEmail(body?.email);
  if (!email) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }

  const emailLimit = await checkRateLimitAsync(request, {
    keyPrefix: 'resend-login-link-email',
    identifier: email,
    maxRequests: 3,
    windowMs: 60 * 60 * 1000,
  });
  if (!emailLimit.allowed) return emailLimit.response!;

  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Supabase service credentials missing');
    const supabase = createClient(url, key);

    const profile = await findProfileByEmail(supabase, email);
    if (
      profile &&
      profile.subscription_tier === 'pro' &&
      isEntitlingStatus(profile.subscription_status)
    ) {
      const appUrl = (
        process.env.NEXT_PUBLIC_APP_URL ||
        process.env.PROD_URL ||
        request.nextUrl.origin
      ).replace(/\/+$/, '');
      // No username yet means they never finished setup after paying: send them to the
      // set-up step (username, name, password). Otherwise the link signs them straight in.
      const newAccount = !String(profile.username ?? '').trim();
      const task = () =>
        sendLoginLink(supabase, {
          email,
          newAccount,
          appUrl,
          send: sendLoginLinkWithResend,
        }).catch((err: any) => console.error('[resend-login-link] send failed:', err?.message || err));
      // Send after the response so a Pro email doesn't answer noticeably slower than others.
      try {
        after(task);
      } catch {
        await task(); // outside a request scope (e.g. tests)
      }
    }
  } catch (error: any) {
    // Log only; the reply must look the same as success.
    console.error('[resend-login-link] failed:', error?.message || error);
  }

  return NextResponse.json({ ok: true, message: RESEND_LOGIN_LINK_REPLY });
}
