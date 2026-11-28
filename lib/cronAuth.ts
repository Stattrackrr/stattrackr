import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';

type CronAuthResult =
  | { authorized: true }
  | { authorized: false; response: NextResponse };

function normalizeSecret(s: string): string {
  return (s ?? '').replace(/\r\n|\r|\n/g, '').trim();
}

function secretsEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function getProvidedCronSecret(request: Request): string {
  const headerSecret = normalizeSecret(request.headers.get('x-cron-secret') ?? '');
  const authHeader = request.headers.get('authorization');
  const bearerSecret = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
  const authSecret = normalizeSecret(bearerSecret ?? '');
  // Prefer headers — query ?secret= ends up in logs/referrers. Still accepted for legacy scripts.
  let querySecret = '';
  try {
    querySecret = normalizeSecret(new URL(request.url).searchParams.get('secret') ?? '');
  } catch {
    // ignore
  }
  return normalizeSecret(headerSecret || authSecret || querySecret);
}

/** Silent check for cache-only vs cron refresh paths (no 401 logging). */
export function isCronRequestAuthorized(request: Request): boolean {
  const cronSecret = normalizeSecret(process.env.CRON_SECRET ?? '');
  if (!cronSecret) return false;
  const provided = getProvidedCronSecret(request);
  return !!provided && secretsEqual(provided, cronSecret);
}

/**
 * Validate that a request is authorized to trigger cron endpoints.
 * Checks: Authorization: Bearer <CRON_SECRET>, X-Cron-Secret, or ?secret=
 * Fails closed when CRON_SECRET is unset.
 */
export function authorizeCronRequest(request: Request): CronAuthResult {
  const cronSecret = normalizeSecret(process.env.CRON_SECRET ?? '');

  if (!cronSecret) {
    console.warn('[Cron auth] 401: CRON_SECRET is not configured');
    return {
      authorized: false,
      response: NextResponse.json({ error: 'Unauthorized cron access' }, { status: 401 }),
    };
  }

  const provided = getProvidedCronSecret(request);
  if (!provided || !secretsEqual(provided, cronSecret)) {
    console.warn('[Cron auth] 401: missing or invalid secret');
    return {
      authorized: false,
      response: NextResponse.json({ error: 'Unauthorized cron access' }, { status: 401 }),
    };
  }

  return { authorized: true };
}
