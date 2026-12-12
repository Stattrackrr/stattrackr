import type { CombinedPropsSnapshot } from '@/lib/combinedPropsSnapshotTypes';

let earlyPayload: CombinedPropsSnapshot | null = null;
let earlyPromise: Promise<CombinedPropsSnapshot | null> | null = null;

type EarlySoccerListPayload = {
  success?: boolean;
  data?: unknown[];
  games?: unknown[];
  ingestMessage?: string | null;
  noSoccerOdds?: boolean;
  lastUpdated?: string | null;
  nextUpdate?: string | null;
};

let earlySoccerPayload: EarlySoccerListPayload | null = null;
let earlySoccerPromise: Promise<EarlySoccerListPayload | null> | null = null;

/** Start `/api/props/combined` as early as possible (layout or page module load). */
export function kickCombinedPropsEarlyFetch(): void {
  if (typeof window === 'undefined') return;
  if (!earlyPromise) {
    earlyPromise = fetch('/api/props/combined', { cache: 'default' })
      .then(async (response) => {
        if (!response.ok) return null;
        const payload = (await response.json().catch(() => null)) as CombinedPropsSnapshot | null;
        if (payload?.success) {
          earlyPayload = payload;
          return payload;
        }
        return null;
      })
      .catch(() => null);
  }
  // Soccer list in parallel — merged into the first combined apply so All doesn't
  // paint a thin soccer slice then reshuffle when the canonical list arrives.
  if (!earlySoccerPromise) {
    earlySoccerPromise = fetch('/api/soccer/player-props/list', { cache: 'default' })
      .then(async (response) => {
        if (!response.ok) return null;
        const payload = (await response.json().catch(() => null)) as EarlySoccerListPayload | null;
        if (payload && Array.isArray(payload.data) && payload.data.length > 0) {
          earlySoccerPayload = payload;
          return payload;
        }
        return null;
      })
      .catch(() => null);
  }
}

export function peekCombinedPropsEarlyPayload(): CombinedPropsSnapshot | null {
  return earlyPayload;
}

export function peekCombinedPropsEarlySoccerList(): EarlySoccerListPayload | null {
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
export async function takeCombinedPropsEarlyPayload(): Promise<CombinedPropsSnapshot | null> {
  if (earlyPayload) {
    const payload = earlyPayload;
    earlyPayload = null;
    earlyPromise = null;
    return payload;
  }
  if (earlyPromise) {
    await earlyPromise;
    const payload = earlyPayload;
    earlyPayload = null;
    earlyPromise = null;
    return payload;
  }
  return null;
}

/** Consume the early soccer list (or await the in-flight request once). */
export async function takeCombinedPropsEarlySoccerList(): Promise<EarlySoccerListPayload | null> {
  if (earlySoccerPayload) {
    const payload = earlySoccerPayload;
    earlySoccerPayload = null;
    earlySoccerPromise = null;
    return payload;
  }
  if (earlySoccerPromise) {
    await earlySoccerPromise;
    const payload = earlySoccerPayload;
    earlySoccerPayload = null;
    earlySoccerPromise = null;
    return payload;
  }
  return null;
}
