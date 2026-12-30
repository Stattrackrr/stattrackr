import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { sendAccessEndingReminders } from '@/lib/billing/accessEndingReminder';
import { getStripe } from '@/lib/stripe';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

/** Hourly: email people whose cancelled Pro subscription has 3 days of access left. */
export async function GET(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;

  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !fromEmail) {
    return NextResponse.json(
      { success: false, error: 'RESEND_API_KEY and RESEND_FROM_EMAIL must be set' },
      { status: 500 }
    );
  }

  try {
    const result = await sendAccessEndingReminders({
      stripe: getStripe(),
      supabase: supabaseAdmin,
      resend: new Resend(apiKey),
      from: `StatTrackr <${fromEmail}>`,
      appUrl: (
        process.env.NEXT_PUBLIC_APP_URL ||
        process.env.NEXT_PUBLIC_SITE_URL ||
        'https://www.stattrackr.co'
      ).replace(/\/+$/, ''),
    });
    const success = result.failed.length === 0;
    return NextResponse.json({ success, ...result }, { status: success ? 200 : 500 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[access-ending] run failed:', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
