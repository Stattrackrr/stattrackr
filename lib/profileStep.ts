/**
 * "One last thing": sign-up only asks for an email and password (or Google), so a new
 * account picks its username and names on /auth/profile right after it is created.
 */
export const PROFILE_STEP_PATH = '/auth/profile';

/** Accounts made before this step existed are never sent to it. Start of 30 Dec 2026, Sydney. */
const STEP_STARTS_AT = Date.parse('2026-12-29T13:00:00Z');
const SKIP_KEY = 'stattrackr_profile_step_skipped';
const DEFAULT_NEXT = '/props?sport=all';

/** Paths that must stay reachable first: signing in, paying, resetting a password, legal pages. */
const EXEMPT = ['/auth', '/login', '/checkout', '/welcome', '/terms', '/privacy'];

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
export const USERNAME_RULE = 'Use 3 to 20 letters, numbers or underscores for your username.';

export function isValidUsername(value: string): boolean {
  return USERNAME_RE.test(value);
}

type StepUser = { created_at?: string; user_metadata?: Record<string, unknown> | null };

export function needsProfileStep(user: StepUser | null | undefined): boolean {
  if (!user) return false;
  if (String(user.user_metadata?.username ?? '').trim()) return false;
  return Date.parse(user.created_at ?? '') >= STEP_STARTS_AT;
}

export function isProfileStepExempt(pathname: string): boolean {
  return pathname === '/' || EXEMPT.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export function profileStepHref(next: string): string {
  return `${PROFILE_STEP_PATH}?next=${encodeURIComponent(next)}`;
}

/** Where to go afterwards: only ever a page on this site. */
export function readProfileStepNext(search: string): string {
  const next = new URLSearchParams(search).get('next');
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || next.startsWith('/auth')) {
    return DEFAULT_NEXT;
  }
  return next;
}

/** If saving fails they can carry on for this visit, so the step can never lock anyone out. */
export function skipProfileStep() {
  try {
    sessionStorage.setItem(SKIP_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function profileStepSkipped(): boolean {
  try {
    return sessionStorage.getItem(SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

/** Google gives a full name, sometimes already split. */
export function namesFromMetadata(meta: Record<string, unknown> | null | undefined): { first: string; last: string } {
  const text = (key: string) => String(meta?.[key] ?? '').trim();
  const words = (text('full_name') || text('name')).split(/\s+/).filter(Boolean);
  return {
    first: text('first_name') || text('given_name') || words[0] || '',
    last: text('last_name') || text('family_name') || words.slice(1).join(' '),
  };
}
