import { trackMetaEvent } from '@/lib/metaPixel';
import { readReferralCode } from '@/lib/referral/storage';

const INTENT_KEY = 'stattrackr_entry_intent';
const CYCLE_KEY = 'stattrackr_entry_cycle';
const LOGIN_REDIRECT_KEY = 'stattrackr_login_redirect';

const PRO_PRICE_IDS = {
  monthly: 'price_1TlWpPF0aO6V0EHjEZcvzlEE',
  semiannual: 'price_1TlWpoF0aO6V0EHjO81pOBgV',
  annual: 'price_1TlWq3F0aO6V0EHji75auKmP',
} as const;

export type EntryIntent = 'pro' | 'free';
export type EntryBillingCycle = keyof typeof PRO_PRICE_IDS;

/** Display prices used for Meta InitiateCheckout value (AUD listing on site). */
const PRO_CHECKOUT_VALUES: Record<EntryBillingCycle, number> = {
  monthly: 20,
  semiannual: 100,
  annual: 180,
};

const PROPS_HREF = '/props?sport=all';
const HOME_HREF = '/home';

let entryRedirectStarted = false;

export function readEntryIntent(): EntryIntent | null {
  if (typeof window === 'undefined') return null;
  const intent = sessionStorage.getItem(INTENT_KEY);
  return intent === 'pro' || intent === 'free' ? intent : null;
}

export function readEntryBillingCycle(): EntryBillingCycle {
  if (typeof window === 'undefined') return 'monthly';
  const cycle = sessionStorage.getItem(CYCLE_KEY);
  if (cycle === 'semiannual' || cycle === 'annual') return cycle;
  return 'monthly';
}

export function clearEntryIntent() {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(INTENT_KEY);
  sessionStorage.removeItem(CYCLE_KEY);
}

/** Reset the one-shot guard whenever the user picks a new plan path. */
export function setEntryIntent(intent: EntryIntent, billingCycle?: EntryBillingCycle) {
  if (typeof window === 'undefined') return;
  entryRedirectStarted = false;
  sessionStorage.setItem(INTENT_KEY, intent);
  if (intent === 'pro') {
    sessionStorage.setItem(CYCLE_KEY, billingCycle ?? 'monthly');
    // Subscribe flows must return to home/checkout, not a stale /props redirect.
    try {
      localStorage.setItem(LOGIN_REDIRECT_KEY, HOME_HREF);
    } catch {
      /* ignore */
    }
  } else {
    sessionStorage.removeItem(CYCLE_KEY);
  }
}

export type ProCheckoutResult =
  | { alreadySubscribed: true }
  | { alreadySubscribed?: false; url: string };

/** Create a Stripe Checkout session without redirecting. Safe to prefetch. */
export async function createProCheckoutSession(
  accessToken: string,
  billingCycle: EntryBillingCycle,
  referralCode?: string | null
): Promise<ProCheckoutResult> {
  const code = referralCode?.trim() || readReferralCode();

  const response = await fetch('/api/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      priceId: PRO_PRICE_IDS[billingCycle],
      billingCycle,
      ...(code ? { referralCode: code } : {}),
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (response.status === 409 && data.alreadySubscribed) {
    return { alreadySubscribed: true };
  }

  if (!response.ok || typeof data.url !== 'string' || !data.url) {
    throw new Error(data.error || 'Failed to start checkout. Please try again.');
  }

  return { url: data.url };
}

export async function startProCheckout(
  accessToken: string,
  billingCycle: EntryBillingCycle,
  referralCode?: string | null
) {
  const result = await createProCheckoutSession(accessToken, billingCycle, referralCode);

  if (result.alreadySubscribed) {
    clearEntryIntent();
    window.location.replace(PROPS_HREF);
    return;
  }

  // "Clicked through to Stripe" — fires on our domain before the redirect so Meta can see it.
  trackMetaEvent('InitiateCheckout', {
    currency: 'AUD',
    value: PRO_CHECKOUT_VALUES[billingCycle],
    content_name: 'Pro',
    billing_cycle: billingCycle,
  });

  clearEntryIntent();
  window.location.href = result.url;
}

/**
 * After an account exists, honor the plan picked on the home survey.
 * Pro goes to Stripe. Free goes into the app. Returns true when that
 * redirect has started so callers do not also send the user elsewhere.
 */
export async function redirectForEntryIntent(accessToken: string): Promise<boolean> {
  if (entryRedirectStarted) return true;
  const intent = readEntryIntent();
  if (!intent) return false;

  entryRedirectStarted = true;
  try {
    if (intent === 'free') {
      clearEntryIntent();
      window.location.replace(PROPS_HREF);
      return true;
    }

    const billingCycle = readEntryBillingCycle();
    await startProCheckout(accessToken, billingCycle);
    return true;
  } catch (error) {
    entryRedirectStarted = false;
    // Keep pro intent so /home can retry checkout; never dump subscribe users on /props.
    try {
      localStorage.setItem(LOGIN_REDIRECT_KEY, HOME_HREF);
    } catch {
      /* ignore */
    }
    throw error;
  }
}
