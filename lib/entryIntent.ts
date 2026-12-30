import { trackMetaEvent } from '@/lib/metaPixel';
import { readReferralCode } from '@/lib/referral/storage';
import { profileStepHref } from '@/lib/profileStep';

const INTENT_KEY = 'stattrackr_entry_intent';
const CYCLE_KEY = 'stattrackr_entry_cycle';
const LOGIN_REDIRECT_KEY = 'stattrackr_login_redirect';

const SIGNUP_EMAIL_KEY = 'stattrackr_signup_email';
/** Same key the homepage survey uses for its anonymous visitor id. */
export const SURVEY_VISITOR_KEY = 'stattrackr_survey_visitor';

/** The survey's visitor id, so checkout/signup can attach an email to the survey row. */
export function readSurveyVisitorId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return sessionStorage.getItem(SURVEY_VISITOR_KEY);
  } catch {
    return null;
  }
}
const QUIZ_RESUME_KEY = 'stattrackr_quiz_resume';

export type EntryIntent = 'pro' | 'free';
export type EntryBillingCycle = 'monthly' | 'semiannual' | 'annual';

/**
 * Hand the survey email to the signup form without putting it in the URL.
 * sessionStorage is per-tab and never sent to the server or logged in access logs.
 */
export function setSignupEmail(email: string | null | undefined) {
  if (typeof window === 'undefined') return;
  try {
    if (email && email.trim()) sessionStorage.setItem(SIGNUP_EMAIL_KEY, email.trim());
    else sessionStorage.removeItem(SIGNUP_EMAIL_KEY);
  } catch {
    /* ignore */
  }
}

export function readSignupEmail(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return sessionStorage.getItem(SIGNUP_EMAIL_KEY);
  } catch {
    return null;
  }
}

/** Survey state kept so Stripe's cancel link can reopen the plan page as it was. */
export type QuizResumeState = { email?: string | null; answers: Record<string, unknown>; cycle: EntryBillingCycle };

export function saveQuizResume(state: QuizResumeState) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(QUIZ_RESUME_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function readQuizResume(): QuizResumeState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(QUIZ_RESUME_KEY);
    return raw ? (JSON.parse(raw) as QuizResumeState) : null;
  } catch {
    return null;
  }
}

export function clearQuizResume() {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(QUIZ_RESUME_KEY);
  } catch {
    /* ignore */
  }
}

/** Display prices used for Meta InitiateCheckout value (AUD listing on site). */
const PRO_CHECKOUT_VALUES: Record<EntryBillingCycle, number> = {
  monthly: 20,
  semiannual: 100,
  annual: 180,
};

/** Callers show a loading state while this runs, so it must always settle. */
const CHECKOUT_TIMEOUT_MS = 15_000;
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
  | { loginRequired: true; message: string }
  | { alreadySubscribed?: false; loginRequired?: false; url: string };

/**
 * Create a Stripe Checkout session without redirecting. Safe to prefetch.
 * accessToken null = no account yet (guest checkout); the email goes in the POST body.
 */
export async function createProCheckoutSession(
  accessToken: string | null,
  billingCycle: EntryBillingCycle,
  referralCode?: string | null,
  guestEmail?: string | null
): Promise<ProCheckoutResult> {
  const code = accessToken ? referralCode?.trim() || readReferralCode() : null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECKOUT_TIMEOUT_MS);
  const response = await fetch('/api/checkout', {
    signal: controller.signal,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({
      billingCycle,
      ...(code ? { referralCode: code } : {}),
      ...(!accessToken && guestEmail ? { email: guestEmail } : {}),
      ...(readSurveyVisitorId() ? { surveyVisitorId: readSurveyVisitorId() } : {}),
    }),
  }).catch((error) => {
    clearTimeout(timer);
    if (controller.signal.aborted) throw new Error('Checkout is taking too long. Please try again.');
    throw error;
  });

  const data = await response.json().catch(() => ({}));
  clearTimeout(timer);

  if (response.status === 409 && data.alreadySubscribed) {
    return { alreadySubscribed: true };
  }

  if (response.status === 409 && data.loginRequired) {
    return { loginRequired: true, message: String(data.error || 'Please log in to continue.') };
  }

  if (!response.ok || typeof data.url !== 'string' || !data.url) {
    throw new Error(data.error || 'Failed to start checkout. Please try again.');
  }

  return { url: data.url };
}

export async function startProCheckout(
  accessToken: string | null,
  billingCycle: EntryBillingCycle,
  referralCode?: string | null,
  guestEmail?: string | null
) {
  const result = await createProCheckoutSession(accessToken, billingCycle, referralCode, guestEmail);

  if ('alreadySubscribed' in result && result.alreadySubscribed) {
    clearEntryIntent();
    window.location.replace(PROPS_HREF);
    return;
  }

  if ('loginRequired' in result && result.loginRequired) {
    clearEntryIntent();
    window.alert(result.message);
    window.location.href = '/login';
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

/** No account needed: straight to Stripe. The webhook creates the account after payment. */
export async function startGuestProCheckout(billingCycle: EntryBillingCycle, email?: string | null) {
  await startProCheckout(null, billingCycle, null, email ?? null);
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
      // Goes straight on to the props board if they already have a username.
      window.location.replace(profileStepHref(PROPS_HREF));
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
