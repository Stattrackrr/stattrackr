import { trackMetaEvent } from '@/lib/metaPixel';

/**
 * Google sends people straight back to /home, so unlike email sign-up there is no step of our
 * own that knows an account was just made. The account itself says so: made with Google, just now.
 */
const NEW_ACCOUNT_MS = 60 * 60 * 1000;
/** A visitor's clock can run a little behind the server's. */
const CLOCK_SLACK_MS = 10 * 60 * 1000;
const PIXEL_CHECK_MS = 250;
const PIXEL_WAIT_MS = 30 * 1000;

type SignupUser = { id: string; created_at?: string; app_metadata?: { provider?: string } | null };

const sentKey = (userId: string) => `meta_google_signup_${userId}`;

function alreadySent(userId: string): boolean {
  try {
    return localStorage.getItem(sentKey(userId)) === '1';
  } catch {
    return false;
  }
}

/** `provider` is how the account was first made, so linking Google to an email account is not counted. */
export function isNewGoogleAccount(user: SignupUser | null | undefined, now = Date.now()): boolean {
  if (user?.app_metadata?.provider !== 'google') return false;
  const age = now - Date.parse(user.created_at ?? '');
  return age >= -CLOCK_SLACK_MS && age <= NEW_ACCOUNT_MS;
}

/** Until Meta's own script has loaded, events only queue on this page and are lost if it is left. */
function pixelLoaded(): boolean {
  return typeof (window.fbq as { callMethod?: unknown } | undefined)?.callMethod === 'function';
}

/** Tells Meta about a new Google account, once. Returns a function that stops waiting. */
export function reportGoogleSignup(user: SignupUser | null | undefined): () => void {
  if (!user || !isNewGoogleAccount(user) || alreadySent(user.id)) return () => {};
  const giveUpAt = Date.now() + PIXEL_WAIT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = () => {
    if (alreadySent(user.id)) return; // another tab got there first
    if (!pixelLoaded()) {
      if (Date.now() < giveUpAt) timer = setTimeout(attempt, PIXEL_CHECK_MS);
      return;
    }
    try {
      localStorage.setItem(sentKey(user.id), '1');
    } catch {
      /* ignore */
    }
    trackMetaEvent('CompleteRegistration', { registration_method: 'google' });
  };
  attempt();
  return () => clearTimeout(timer);
}
