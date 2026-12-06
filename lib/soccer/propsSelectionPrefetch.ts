/** Instant props→soccer dashboard hydrate for headshot + both team logos (NBA parity). */

export const SOCCER_PROPS_SELECTION_PREFETCH_KEY = 'soccer_props_selection_prefetch';
/** Survive hard refresh (headshot / crests / position). */
const PREFETCH_TTL_MS = 6 * 60 * 60 * 1000;

export type SoccerPropsSelectionPrefetch = {
  playerId: string | null;
  playerName: string;
  team: string;
  teamId: number | null;
  opponent: string | null;
  headshotUrl: string | null;
  teamLogo: string | null;
  opponentLogo: string | null;
  /** AF roster position (D / M / F / GK) for instant header paint. */
  position?: string | null;
  fetchedAt: number;
};

function norm(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function namesMatch(a: string, b: string): boolean {
  const aKey = norm(a);
  const bKey = norm(b);
  return Boolean(aKey && bKey && (aKey === bKey || aKey.includes(bKey) || bKey.includes(aKey)));
}

export function afSoccerPlayerPhotoUrl(playerId: string | number | null | undefined): string | null {
  const id = String(playerId || '').trim();
  if (!/^\d{2,10}$/.test(id)) return null;
  return `https://media.api-sports.io/football/players/${id}.png`;
}

export function afSoccerTeamLogoUrl(teamId: string | number | null | undefined): string | null {
  const id = String(teamId || '').trim();
  if (!/^\d+$/.test(id) || Number(id) <= 0) return null;
  return `https://media.api-sports.io/football/teams/${id}.png`;
}

export function writeSoccerPropsSelectionPrefetch(
  payload: Omit<SoccerPropsSelectionPrefetch, 'fetchedAt'>
): void {
  if (typeof window === 'undefined') return;
  try {
    const next: SoccerPropsSelectionPrefetch = { ...payload, fetchedAt: Date.now() };
    sessionStorage.setItem(SOCCER_PROPS_SELECTION_PREFETCH_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota */
  }
}

export function readSoccerPropsSelectionPrefetch(opts?: {
  playerId?: string | null;
  playerName?: string | null;
}): SoccerPropsSelectionPrefetch | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(SOCCER_PROPS_SELECTION_PREFETCH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SoccerPropsSelectionPrefetch;
    const age = parsed?.fetchedAt != null ? Date.now() - Number(parsed.fetchedAt) : Infinity;
    if (!Number.isFinite(age) || age > PREFETCH_TTL_MS) return null;
    const wantId = String(opts?.playerId || '').trim();
    if (wantId && parsed.playerId && wantId !== String(parsed.playerId)) return null;
    const wantName = String(opts?.playerName || '').trim();
    if (wantName && parsed.playerName && !namesMatch(wantName, parsed.playerName)) return null;
    return parsed;
  } catch {
    return null;
  }
}
