import type { CombinedPropsSnapshot } from '@/lib/combinedPropsSnapshotTypes';

let earlyPayload: CombinedPropsSnapshot | null = null;
let earlyPromise: Promise<CombinedPropsSnapshot | null> | null = null;

type PropsListPayload = {
  success?: boolean;
  data: unknown[];
  cached?: boolean;
  gameDate?: string | null;
  games?: unknown[];
  ingestMessage?: string | null;
  noSoccerOdds?: boolean;
  lastUpdated?: string | null;
  nextUpdate?: string | null;
};

let earlySoccerPayload: PropsListPayload | null = null;
let earlySoccerPromise: Promise<PropsListPayload | null> | null = null;

/** Bound both the connection and the JSON body. One stalled feed must not block All. */
export async function fetchPropsJson<T>(url: string, cache: RequestCache = 'no-store'): Promise<T | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, { cache, signal: controller.signal });
    return response.ok ? await response.json() as T : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Distinguish an unavailable list from a successful empty list. */
export async function fetchPropsList(url: string, cache?: RequestCache): Promise<PropsListPayload | null> {
  const payload = await fetchPropsJson<PropsListPayload>(url, cache);
  return payload?.success !== false && Array.isArray(payload?.data) ? payload : null;
}

/** Start `/api/props/combined` as early as possible (layout or page module load). */
export function kickCombinedPropsEarlyFetch(): void {
  if (typeof window === 'undefined') return;
  if (!earlyPromise) {
    earlyPromise = fetchPropsJson<CombinedPropsSnapshot>('/api/props/combined', 'default')
      .then((payload) => {
        earlyPayload = payload?.success ? payload : null;
        return earlyPayload;
      });
  }
  // Soccer list in parallel — merged into the first combined apply so All doesn't
  // paint a thin soccer slice then reshuffle when the canonical list arrives.
  if (!earlySoccerPromise) {
    earlySoccerPromise = fetchPropsList('/api/soccer/player-props/list', 'default')
      .then((payload) => {
        earlySoccerPayload = payload;
        return payload;
      });
  }
}

export function peekCombinedPropsEarlyPayload(): CombinedPropsSnapshot | null {
  return earlyPayload;
}

export function peekCombinedPropsEarlySoccerList(): PropsListPayload | null {
  return earlySoccerPayload;
}

/**
 * Wait for the early combined (+ soccer list) warm without consuming them.
 * Resolves when both in-flight warms settle, or `timeoutMs` elapses.
 */
export async function awaitCombinedPropsEarlyPayload(
  timeoutMs = 2500
): Promise<CombinedPropsSnapshot | null> {
  if (typeof window === 'undefined') return null;
  kickCombinedPropsEarlyFetch();

  const combinedWait = earlyPromise ?? Promise.resolve(earlyPayload);
  const soccerWait = earlySoccerPromise ?? Promise.resolve(earlySoccerPayload);
  const both = Promise.all([combinedWait, soccerWait]).then(() => earlyPayload);

  if (!(timeoutMs > 0)) {
    await both.catch(() => null);
    return earlyPayload;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      both,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    return earlyPayload;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Consume the early fetch result (or await the in-flight request once). */
export function takeCombinedPropsEarlyPayload(): Promise<CombinedPropsSnapshot | null> | null {
  if (!earlyPromise) return null;
  return earlyPromise.then((payload) => {
    earlyPayload = null;
    earlyPromise = null;
    return payload;
  });
}

/** Consume the early soccer list (or await the in-flight request once). */
export function takeCombinedPropsEarlySoccerList(): Promise<PropsListPayload | null> | null {
  if (!earlySoccerPromise) return null;
  return earlySoccerPromise.then((payload) => {
    earlySoccerPayload = null;
    earlySoccerPromise = null;
    return payload;
  });
}
