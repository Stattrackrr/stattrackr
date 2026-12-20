import { NextResponse } from 'next/server';
import { generateOtpCode } from '@/lib/auth/otpCode';
import { checkRateLimitAsync } from '@/lib/rateLimit';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { sendVerificationCodeEmail } from '@/lib/sendVerificationEmail';
import { attachSurveyEmail } from '@/lib/surveyLeads';

const CODE_EXPIRY_MINUTES = 15;

export async function POST(req: Request) {
  try {
    const ipLimit = await checkRateLimitAsync(req, {
      keyPrefix: 'otp-signup-ip',
      maxRequests: 10,
      windowMs: 60 * 60 * 1000,
    });
    if (!ipLimit.allowed) return ipLimit.response!;

    const body = await req.json();
    const {
      email,
      password,
      username,
      firstName,
      lastName,
      phone,
      acceptedTerms,
      surveyVisitorId,
    } = body as {
      email?: string;
      password?: string;
      username?: string;
      firstName?: string;
      lastName?: string;
      phone?: string | null;
      acceptedTerms?: boolean;
      surveyVisitorId?: string;
    };

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
    }
    if (acceptedTerms !== true) {
      return NextResponse.json(
        { error: 'You must accept the Terms of Service and Privacy Policy to create an account.' },
        { status: 400 }
      );
    }

    const emailNorm = email.trim().toLowerCase();
    const emailLimit = await checkRateLimitAsync(req, {
      keyPrefix: 'otp-signup-email',
      identifier: emailNorm,
      maxRequests: 5,
      windowMs: 60 * 60 * 1000,
    });
    if (!emailLimit.allowed) return emailLimit.response!;

    const { data: createData, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email: emailNorm,
      password,
      email_confirm: false,
      user_metadata: {
        username: username ?? null,
        first_name: firstName ?? null,
        last_name: lastName ?? null,
        phone: phone ?? null,
        accepted_terms: true,
        accepted_terms_at: new Date().toISOString(),
      },
    });

    if (createError) {
      const msg = createError.message || '';
      if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('registered')) {
        return NextResponse.json(
          { error: 'Email already in use. Please sign in or use a different email.' },
          { status: 400 }
        );
      }
      return NextResponse.json({ error: createError.message }, { status: 400 });
    }

    const userId = createData.user?.id;
    if (!userId) {
      return NextResponse.json({ error: 'Failed to create user' }, { status: 500 });
    }

    // Survey dashboard: attach this email to the visitor's survey row, if it has none.
    await attachSurveyEmail(supabaseAdmin, surveyVisitorId, emailNorm);

    const code = generateOtpCode();
    const expiresAt = new Date(Date.now() + CODE_EXPIRY_MINUTES * 60 * 1000).toISOString();

    const { error: upsertError } = await supabaseAdmin.from('email_verification_codes').upsert(
      { email: emailNorm, code, expires_at: expiresAt, user_id: userId, attempts: 0 },
      { onConflict: 'email' }
    );

    if (upsertError) {
      const { error: retryErr } = await supabaseAdmin.from('email_verification_codes').upsert(
        { email: emailNorm, code, expires_at: expiresAt, user_id: userId },
        { onConflict: 'email' }
      );
      if (retryErr) {
        const msg = retryErr.message || 'Failed to store verification code';
        return NextResponse.json(
          {
            error:
              process.env.NODE_ENV === 'development'
                ? `Failed to store verification code: ${msg}`
                : 'Failed to store verification code',
          },
          { status: 500 }
        );
      }
    }

    const { ok, error: sendError } = await sendVerificationCodeEmail(emailNorm, code);
    if (!ok) {
      return NextResponse.json(
        {
          error:
            sendError ||
            'Failed to send verification email. Check RESEND_API_KEY and RESEND_FROM_EMAIL.',
        },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, email: emailNorm });
  } catch (e) {
    console.error('[signup-with-otp]', e);
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: process.env.NODE_ENV === 'development' ? msg : 'Something went wrong' },
      { status: 500 }
    );
  }
}
