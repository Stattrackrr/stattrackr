import { NextResponse } from 'next/server';
import { generateOtpCode } from '@/lib/auth/otpCode';
import { checkRateLimitAsync, getRequestIdentifier } from '@/lib/rateLimit';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { sendVerificationCodeEmail } from '@/lib/sendVerificationEmail';

const CODE_EXPIRY_MINUTES = 15;

export async function POST(req: Request) {
  try {
    const ipLimit = await checkRateLimitAsync(req, {
      keyPrefix: 'otp-resend-ip',
      maxRequests: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!ipLimit.allowed) return ipLimit.response!;

    const body = await req.json();
    const { email } = body as { email?: string };

    if (!email || typeof email !== 'string') {
      return NextResponse.json({ error: 'Email is required' }, { status: 400 });
    }

    const emailNorm = email.trim().toLowerCase();
    const emailLimit = await checkRateLimitAsync(req, {
      keyPrefix: 'otp-resend-email',
      identifier: emailNorm,
      maxRequests: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!emailLimit.allowed) return emailLimit.response!;

    // Always return the same shape — do not reveal whether the account exists.
    const okResponse = NextResponse.json({ ok: true });

    const { data: userId } = await supabaseAdmin.rpc('get_auth_user_id_by_email', {
      p_email: emailNorm,
    });
    if (!userId) return okResponse;

    const { data: userData, error: userError } = await supabaseAdmin.auth.admin.getUserById(userId as string);
    if (userError || !userData?.user) return okResponse;
    // Only for unverified emails — never re-issue codes that mint a login for confirmed accounts.
    if (userData.user.email_confirmed_at) return okResponse;

    const code = generateOtpCode();
    const expiresAt = new Date(Date.now() + CODE_EXPIRY_MINUTES * 60 * 1000).toISOString();

    const { error: upsertError } = await supabaseAdmin.from('email_verification_codes').upsert(
      { email: emailNorm, code, expires_at: expiresAt, user_id: userId as string, attempts: 0 },
      { onConflict: 'email' }
    );

    if (upsertError) {
      // Older schemas may lack `attempts` — retry without it.
      const { error: retryErr } = await supabaseAdmin.from('email_verification_codes').upsert(
        { email: emailNorm, code, expires_at: expiresAt, user_id: userId as string },
        { onConflict: 'email' }
      );
      if (retryErr) {
        console.error('[resend-email-otp] store failed', retryErr.message);
        return NextResponse.json({ error: 'Failed to store verification code' }, { status: 500 });
      }
    }

    const { ok, error: sendError } = await sendVerificationCodeEmail(emailNorm, code);
    if (!ok) {
      console.error('[resend-email-otp] send failed', sendError);
      return NextResponse.json({ error: 'Failed to send verification email' }, { status: 500 });
    }

    void getRequestIdentifier(req);
    return okResponse;
  } catch (e) {
    console.error('[resend-email-otp]', e);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}
