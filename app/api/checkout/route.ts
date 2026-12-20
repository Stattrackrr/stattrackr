export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import {
  cycleForPriceId,
  getStripe,
  isBillingCycle,
  PriceConfigError,
  priceIdForCycle,
  type BillingCycle,
} from '@/lib/stripe';
import { buildGuestCheckoutParams, cleanEmail } from '@/lib/billing/checkoutSession';
import { findProfileByEmail } from '@/lib/billing/guestFulfillment';
import { checkRateLimitAsync } from '@/lib/rateLimit';
import { GUEST_LOGIN_REQUIRED_MESSAGE } from '@/lib/billing/messages';
import { isVisitorId } from '@/lib/boardLink';
import {
  ensureStripeCustomerForCheckout,
  findEntitlingSubscriptionForCustomer,
  isEntitlingStatus,
} from '@/lib/stripeCustomer';
import { REFERRAL_COUPON_IDS } from '@/lib/referral/constants';
import { findReferrerByCode, normalizeReferralCode } from '@/lib/referral/codes';
import {
  checkFriendReferralEligibility,
  isSelfReferral,
} from '@/lib/referral/eligibility';

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Supabase service credentials are required for checkout');
  }
  return createServiceClient(url, key);
}

/** Our own origin for Stripe redirects. Never the client-supplied Origin header. */
function appUrlFor(request: NextRequest): string {
  return (process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin).replace(/\/+$/, '');
}

/** Accepts { billingCycle } (preferred) or a legacy { priceId } from older clients. */
function resolveCycle(body: any): BillingCycle | null {
  if (isBillingCycle(body?.billingCycle)) return body.billingCycle;
  return cycleForPriceId(typeof body?.priceId === 'string' ? body.priceId : null);
}

/**
 * No account: go straight to Stripe. The webhook (checkout.session.completed) finds or
 * creates the account for the paid email and grants Pro.
 */
async function createGuestCheckout(request: NextRequest, body: any, cycle: BillingCycle) {
  // Throttle guest checkouts: they are unauthenticated and the Pro check below is a lookup.
  const ipLimit = await checkRateLimitAsync(request, {
    keyPrefix: 'guest-checkout-ip',
    maxRequests: 20,
    windowMs: 60 * 60 * 1000,
  });
  if (!ipLimit.allowed) return ipLimit.response!;

  const email = cleanEmail(body?.email);
  if (email) {
    const emailLimit = await checkRateLimitAsync(request, {
      keyPrefix: 'guest-checkout-email',
      identifier: email,
      maxRequests: 10,
      windowMs: 60 * 60 * 1000,
    });
    if (!emailLimit.allowed) return emailLimit.response!;

    // Don't take a second payment from someone who is already Pro.
    const existing = await findProfileByEmail(getServiceSupabase(), email);
    if (existing && existing.subscription_tier === 'pro' && isEntitlingStatus(existing.subscription_status)) {
      return NextResponse.json(
        { error: GUEST_LOGIN_REQUIRED_MESSAGE, loginRequired: true },
        { status: 409 }
      );
    }
  }

  const stripe = getStripe();
  const params = buildGuestCheckoutParams({
    cycle,
    email,
    appUrl: appUrlFor(request),
    surveyVisitorId: isVisitorId(body?.surveyVisitorId) ? body.surveyVisitorId : null,
  });
  const session = await stripe.checkout.sessions.create(params);
  return NextResponse.json({ sessionId: session.id, url: session.url, referralApplied: false });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const cycle = resolveCycle(body);
    if (!cycle) {
      return NextResponse.json({ error: 'Invalid plan' }, { status: 400 });
    }

    const authHeader = request.headers.get('authorization');
    if (!authHeader) {
      return await createGuestCheckout(request, body, cycle);
    }
    if (!authHeader.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Unauthorized - Invalid token' },
        { status: 401 }
      );
    }

    const token = authHeader.substring(7);
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Unauthorized - Invalid token' },
        { status: 401 }
      );
    }

    const { referralCode: rawReferralCode } = body;
    const billingCycle = cycle;
    const priceId = priceIdForCycle(cycle);

    const stripe = getStripe();
    const serviceSupabase = getServiceSupabase();

    // Load profile once — avoid the old full Stripe reconcile before redirect.
    const { data: profile, error: profileError } = await serviceSupabase
      .from('profiles')
      .select('stripe_customer_id, subscription_status, subscription_tier')
      .eq('id', user.id)
      .single();

    if (profileError && profileError.code !== 'PGRST116') {
      console.error('[Checkout] Error fetching profile:', profileError);
    }

    if (
      isEntitlingStatus(profile?.subscription_status) &&
      profile?.subscription_tier === 'pro'
    ) {
      console.log(
        `[Checkout] User ${user.id} already entitling in profile (status=${profile.subscription_status}); blocking duplicate checkout`
      );
      return NextResponse.json(
        {
          error:
            'You already have an active subscription. Access has been restored on your account.',
          alreadySubscribed: true,
          subscription: {
            status: profile.subscription_status,
            customerId: profile.stripe_customer_id,
          },
        },
        { status: 409 }
      );
    }

    const customerId = await ensureStripeCustomerForCheckout(stripe, serviceSupabase, {
      userId: user.id,
      email: user.email,
      knownCustomerId: profile?.stripe_customer_id,
    });

    // One Stripe list call — catches stale profiles without the multi-second reconcile.
    const liveEntitling = await findEntitlingSubscriptionForCustomer(stripe, customerId);
    if (liveEntitling) {
      console.log(
        `[Checkout] User ${user.id} already has entitling subscription ${liveEntitling.id}; blocking duplicate checkout`
      );
      await serviceSupabase
        .from('profiles')
        .update({
          stripe_customer_id: customerId,
          stripe_subscription_id: liveEntitling.id,
          subscription_status: liveEntitling.status,
          subscription_tier: 'pro',
        })
        .eq('id', user.id);
      return NextResponse.json(
        {
          error:
            'You already have an active subscription. Access has been restored on your account.',
          alreadySubscribed: true,
          subscription: {
            status: liveEntitling.status,
            customerId,
            subscriptionId: liveEntitling.id,
          },
        },
        { status: 409 }
      );
    }

    const referralCode = normalizeReferralCode(rawReferralCode);
    let referrerUserId: string | null = null;
    let appliedReferralCode: string | null = null;

    if (referralCode) {
      const referrer = await findReferrerByCode(serviceSupabase, referralCode);
      if (!referrer) {
        return NextResponse.json({ error: 'Invalid referral code' }, { status: 400 });
      }

      const self = isSelfReferral({
        referrerUserId: referrer.id,
        referredUserId: user.id,
        referrerEmail: referrer.email,
        referredEmail: user.email,
      });
      if (!self.ok) {
        return NextResponse.json({ error: self.reason }, { status: 400 });
      }

      // Referrer pending cancel / not active: still allow friend 20%, but we'll freeze referrer tier later.
      const eligibility = await checkFriendReferralEligibility(serviceSupabase, {
        userId: user.id,
        stripe,
        stripeCustomerId: customerId,
      });
      if (!eligibility.ok) {
        return NextResponse.json({ error: eligibility.reason }, { status: 400 });
      }

      referrerUserId = referrer.id;
      appliedReferralCode = referrer.referral_code;
    }

    const sessionParams: Record<string, unknown> = {
      customer: customerId,
      payment_method_types: ['card'],
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      mode: 'subscription',
      success_url: `${appUrlFor(request)}/props?sport=all&success=true&billing=${billingCycle}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrlFor(request)}/props?sport=all`,
      metadata: {
        user_id: user.id,
        billing_cycle: billingCycle,
        has_trial: 'false',
        ...(isVisitorId(body?.surveyVisitorId) ? { survey_visitor_id: body.surveyVisitorId } : {}),
        ...(referrerUserId
          ? {
              referrer_user_id: referrerUserId,
              referral_code: appliedReferralCode,
            }
          : {}),
      },
      subscription_data: {
        metadata: {
          user_id: user.id,
          ...(referrerUserId
            ? {
                referrer_user_id: referrerUserId,
                referral_code: appliedReferralCode,
              }
            : {}),
        },
      },
    };

    if (referrerUserId) {
      // Stripe forbids allow_promotion_codes together with discounts — omit it entirely.
      sessionParams.discounts = [{ coupon: REFERRAL_COUPON_IDS[20] }];
    } else {
      sessionParams.allow_promotion_codes = true;
    }

    const session = await stripe.checkout.sessions.create(sessionParams as any);

    return NextResponse.json({
      sessionId: session.id,
      url: session.url,
      referralApplied: Boolean(referrerUserId),
    });
  } catch (error: any) {
    if (error instanceof PriceConfigError) {
      // Already logged with the missing variable name; don't expose config details.
      return NextResponse.json(
        { error: 'Checkout is not available right now. Please try again later.' },
        { status: 500 }
      );
    }
    console.error('Checkout error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
