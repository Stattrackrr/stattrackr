import { NextResponse } from 'next/server';
import { checkRateLimitAsync } from '@/lib/rateLimit';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const MAX_ATTEMPTS = 5;

export async function POST(req: Request) {
  try {
    const ipLimit = await checkRateLimitAsync(req, {
      keyPrefix: 'otp-verify-ip',
      maxRequests: 30,
      windowMs: 15 * 60 * 1000,
    });
    if (!ipLimit.allowed) return ipLimit.response!;

    const body = await req.json();
    const { email, code } = body as { email?: string; code?: string; origin?: string };

    if (!email || !code || typeof email !== 'string' || typeof code !== 'string') {
      return NextResponse.json({ error: 'Email and code are required' }, { status: 400 });
    }

    const cleanCode = code.trim().replace(/\s/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      return NextResponse.json({ error: 'Please enter the 6-digit code from your email' }, { status: 400 });
    }

    const emailNorm = email.trim().toLowerCase();
    const emailLimit = await checkRateLimitAsync(req, {
      keyPrefix: 'otp-verify-email',
      identifier: emailNorm,
      maxRequests: 15,
      windowMs: 15 * 60 * 1000,
    });
    if (!emailLimit.allowed) return emailLimit.response!;

    const { data: row, error: selectError } = await supabaseAdmin
      .from('email_verification_codes')
      .select('user_id, code, expires_at, attempts')
      .eq('email', emailNorm)
      .maybeSingle();

    if (selectError || !row) {
      return NextResponse.json({ error: 'Invalid or expired code. Request a new one.' }, { status: 400 });
    }

    const attempts = typeof row.attempts === 'number' ? row.attempts : 0;
    if (attempts >= MAX_ATTEMPTS) {
      await supabaseAdmin.from('email_verification_codes').delete().eq('email', emailNorm);
      return NextResponse.json(
        { error: 'Too many incorrect attempts. Request a new code.' },
        { status: 429 }
      );
    }

    if (row.code !== cleanCode) {
      await supabaseAdmin
        .from('email_verification_codes')
        .update({ attempts: attempts + 1 })
        .eq('email', emailNorm);
      return NextResponse.json({ error: 'Invalid code. Check the 6-digit number and try again.' }, { status: 400 });
    }

    if (new Date(row.expires_at) <= new Date()) {
      await supabaseAdmin.from('email_verification_codes').delete().eq('email', emailNorm);
      return NextResponse.json({ error: 'Code has expired. Request a new one.' }, { status: 400 });
    }

    let userId = row.user_id as string | null;
    if (!userId) {
      const { data: id } = await supabaseAdmin.rpc('get_auth_user_id_by_email', { p_email: emailNorm });
      userId = id as string | null;
    }
    if (!userId) {
      return NextResponse.json({ error: 'User not found. Please sign up again.' }, { status: 400 });
    }

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      email_confirm: true,
    });
    if (updateError) {
      return NextResponse.json({ error: 'Failed to verify email' }, { status: 500 });
    }

    await supabaseAdmin.from('email_verification_codes').delete().eq('email', emailNorm);

    // Never return a magic-link action_link — that was a pre-auth account takeover vector
    // after OTP brute force. Verified users sign in with their password.
    return NextResponse.json({
      signInRequired: true,
      message: 'Email verified. Please sign in with your password.',
    });
  } catch (e) {
    console.error('[verify-email-otp]', e);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}
