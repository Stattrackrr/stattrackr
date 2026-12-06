import { currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';

/**
 * xgstats `data-season` year for the current campaign.
 * European leagues: 2026 → 2026/27. Calendar leagues (Allsvenskan): same year.
 */
export function currentXgstatsSeasonYear(now = new Date()): number {
  return currentSoccerClubSeasonYear(now);
}

export function xgstatsSeasonLabel(seasonYear: number = currentXgstatsSeasonYear()): string {
  // Swedish leagues use calendar years on the site; still fine as "2026".
  return `${seasonYear}-${String(seasonYear + 1).slice(-2)}`;
}

/** AF leagueId → xgstats league slug (only leagues xgstats covers). */
export const AF_TO_XGSTATS_LEAGUE: Record<number, string> = {
  39: 'premier-league',
  40: 'championship',
  140: 'la-liga',
  141: 'segunda-division',
  135: 'serie-a',
  78: 'bundesliga',
  61: 'ligue-1',
  62: 'ligue-2',
  113: 'allsvenskan',
  114: 'superettan',
};

export const XGSTATS_LEAGUE_SLUGS = [
  'premier-league',
  'championship',
  'la-liga',
  'segunda-division',
  'serie-a',
  'bundesliga',
  'ligue-1',
  'ligue-2',
  'allsvenskan',
  'superettan',
] as const;

export type XgstatsLeagueSlug = (typeof XGSTATS_LEAGUE_SLUGS)[number];

export function xgstatsLeagueFromAfId(leagueId: number | null | undefined): string | null {
  if (leagueId == null || !Number.isFinite(leagueId)) return null;
  return AF_TO_XGSTATS_LEAGUE[Number(leagueId)] || null;
}

/** True when this AF domestic league has xgstats shot maps we can scrape. */
export function soccerLeagueSupportsXgstats(leagueId: number | null | undefined): boolean {
  return Boolean(xgstatsLeagueFromAfId(leagueId));
}

export function isXgstatsLeagueSlug(slug: string | null | undefined): slug is XgstatsLeagueSlug {
  return Boolean(slug && (XGSTATS_LEAGUE_SLUGS as readonly string[]).includes(slug));
}

export function guessXgstatsLeagueSlug(name: string | null | undefined): string | null {
  const n = String(name || '')
    .trim()
    .toLowerCase();
  if (!n) return null;
  if (n.includes('premier league') || n === 'epl' || n === 'pl') return 'premier-league';
  if (n.includes('championship')) return 'championship';
  if (n.includes('la liga') || n.includes('laliga')) return 'la-liga';
  if (n.includes('segunda')) return 'segunda-division';
  if (n.includes('serie a')) return 'serie-a';
  if (n.includes('bundesliga')) return 'bundesliga';
  if (n.includes('ligue 1') || n.includes('ligue1')) return 'ligue-1';
  if (n.includes('ligue 2') || n.includes('ligue2')) return 'ligue-2';
  if (n.includes('allsvenskan')) return 'allsvenskan';
  if (n.includes('superettan')) return 'superettan';
  return null;
}
