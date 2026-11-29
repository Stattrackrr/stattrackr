/**
 * odds-api.net usage snapshot + runway projection.
 * Used to throttle non-critical jobs before monthly quota risk gets too high.
 */

const ODDS_NET_USAGE_URL = 'https://api.odds-api.net/v1/usage';

export type OddsNetUsageSnapshot = {
  plan: string | null;
  used: number;
  limit: number;
  remaining: number;
  pctUsed: number;
  projectedUsed: number;
  projectedPct: number;
  periodStartUtc: string | null;
  periodEndUtc: string | null;
  daysElapsed: number;
  daysLeft: number;
  perDayUsed: number;
  exceeded: boolean;
  lastRequestAt: string | null;
};

function apiKey(): string {
  return String(process.env.ODDS_API_NET_KEY || process.env.ODDS_API_NET || '').trim();
}

export async function getOddsNetUsageSnapshot(): Promise<OddsNetUsageSnapshot | null> {
  const key = apiKey();
  if (!key) return null;

  const res = await fetch(ODDS_NET_USAGE_URL, {
    headers: { 'X-API-Key': key, Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res || !res.ok) return null;

  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return null;

  const used = Number(body.used ?? body.api_credits_used ?? 0);
  const limit = Number(body.limit ?? body.api_credits_limit ?? 0);
  if (!(Number.isFinite(used) && Number.isFinite(limit) && limit > 0)) return null;

  const now = Date.now();
  const startMs = Date.parse(String(body.period_start_utc ?? ''));
  const endMs = Date.parse(String(body.period_end_utc ?? ''));
  const daysElapsed = Number.isFinite(startMs) ? Math.max((now - startMs) / 86_400_000, 0) : 0;
  const daysLeft = Number.isFinite(endMs) ? Math.max((endMs - now) / 86_400_000, 0) : 0;
  const totalDays =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
      ? (endMs - startMs) / 86_400_000
      : null;
  const perDayUsed = daysElapsed > 0 ? used / daysElapsed : used;
  const projectedUsed = totalDays != null ? Math.round(perDayUsed * totalDays) : used;
  const pctUsed = (used / limit) * 100;
  const projectedPct = (projectedUsed / limit) * 100;

  return {
    plan: typeof body.plan === 'string' ? body.plan : null,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    pctUsed,
    projectedUsed,
    projectedPct,
    periodStartUtc: typeof body.period_start_utc === 'string' ? body.period_start_utc : null,
    periodEndUtc: typeof body.period_end_utc === 'string' ? body.period_end_utc : null,
    daysElapsed,
    daysLeft,
    perDayUsed,
    exceeded: body.exceeded === true,
    lastRequestAt: typeof body.last_request_at === 'string' ? body.last_request_at : null,
  };
}
