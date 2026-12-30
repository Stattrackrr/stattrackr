/**
 * Gets someone who opened /subscription (e.g. from an email) while logged out back there
 * after they log in, instead of dropping them on the home or props page.
 */
export const SUBSCRIPTION_PATH = '/subscription';
export const LOGIN_FOR_SUBSCRIPTION = `/login?redirect=${SUBSCRIPTION_PATH}`;

/** Written by the login page and otherwise never cleared. */
const LOGIN_REDIRECT_KEY = 'stattrackr_login_redirect';
/** Google sign-in always returns to /home, so this tab remembers where it was headed. */
const GOOGLE_RETURN_KEY = 'stattrackr_google_return_subscription';

export function rememberSubscriptionForGoogle(pathAfterLogin: string): void {
  try {
    if (pathAfterLogin === SUBSCRIPTION_PATH) sessionStorage.setItem(GOOGLE_RETURN_KEY, '1');
    else sessionStorage.removeItem(GOOGLE_RETURN_KEY);
  } catch {
    // Storage blocked: they land on the usual page instead.
  }
}

/** True once, if this tab's Google sign-in was started on the way to /subscription. */
export function takeGoogleSubscriptionReturn(): boolean {
  try {
    const pending = sessionStorage.getItem(GOOGLE_RETURN_KEY) === '1';
    sessionStorage.removeItem(GOOGLE_RETURN_KEY);
    return pending;
  } catch {
    return false;
  }
}

/** They made it, so later logins must not be sent to billing again. */
export function clearSubscriptionReturn(): void {
  try {
    sessionStorage.removeItem(GOOGLE_RETURN_KEY);
    if (localStorage.getItem(LOGIN_REDIRECT_KEY) === SUBSCRIPTION_PATH) {
      localStorage.removeItem(LOGIN_REDIRECT_KEY);
    }
  } catch {
    // Storage blocked: nothing was remembered.
  }
}
