export const SOCCER_NEXT_GAME_PREFETCH_KEY = 'soccer_next_game_prefetch';
/** Survive hard refresh; props→dash still feels instant after a few minutes. */
const PREFETCH_TTL_MS = 6 * 60 * 60 * 1000;

export type SoccerNextGamePrefetch = {
  /** AF team id when known; otherwise team display name. */
  teamId: number | null;
  team: string;
  next_opponent: string | null;
  next_game_tipoff: string | null;
  next_game_id: string | null;
  opponent_logo: string | null;
  fetchedAt: number;
};

function normTeam(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function teamsMatch(a: string, b: string): boolean {
  const aKey = normTeam(a);
  const bKey = normTeam(b);
  return Boolean(aKey && bKey && (aKey === bKey || aKey.includes(bKey) || bKey.includes(aKey)));
}

export function writeSoccerNextGamePrefetch(
  payload: Omit<SoccerNextGamePrefetch, 'fetchedAt'>
): void {
  if (typeof window === 'undefined') return;
  try {
    const next: SoccerNextGamePrefetch = { ...payload, fetchedAt: Date.now() };
    sessionStorage.setItem(SOCCER_NEXT_GAME_PREFETCH_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota */
  }
}

export function readSoccerNextGamePrefetch(opts?: {
  teamId?: number | null;
  team?: string | null;
}): SoccerNextGamePrefetch | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(SOCCER_NEXT_GAME_PREFETCH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SoccerNextGamePrefetch;
    const age = parsed?.fetchedAt != null ? Date.now() - Number(parsed.fetchedAt) : Infinity;
    if (!Number.isFinite(age) || age > PREFETCH_TTL_MS) return null;
    const wantId = opts?.teamId != null && Number.isFinite(opts.teamId) ? Number(opts.teamId) : null;
    if (wantId != null && parsed.teamId != null && parsed.teamId !== wantId) return null;
    const wantTeam = String(opts?.team || '').trim();
    if (wantTeam && parsed.team && !teamsMatch(wantTeam, parsed.team)) return null;
    return parsed;
  } catch {
    return null;
  }
}
