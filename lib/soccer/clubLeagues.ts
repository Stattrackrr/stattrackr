/**
 * Club soccer leagues for the API-Football dashboard (not World Cup / international_*).
 * Warm default covers every domestic entry below (scope=all).
 */

export type SoccerClubLeague = {
  key: string;
  leagueId: number;
  name: string;
  country: string;
  /** Core European first-ship set. */
  big5: boolean;
  /** Domestic league (excludes cups / UEFA club comps). */
  domestic: boolean;
};

export const SOCCER_CLUB_LEAGUES: SoccerClubLeague[] = [
  { key: 'epl', leagueId: 39, name: 'Premier League', country: 'England', big5: true, domestic: true },
  { key: 'la-liga', leagueId: 140, name: 'La Liga', country: 'Spain', big5: true, domestic: true },
  { key: 'serie-a', leagueId: 135, name: 'Serie A', country: 'Italy', big5: true, domestic: true },
  { key: 'bundesliga', leagueId: 78, name: 'Bundesliga', country: 'Germany', big5: true, domestic: true },
  { key: 'ligue-1', leagueId: 61, name: 'Ligue 1', country: 'France', big5: true, domestic: true },
  { key: 'championship', leagueId: 40, name: 'Championship', country: 'England', big5: false, domestic: true },
  { key: 'liga-portugal', leagueId: 94, name: 'Liga Portugal', country: 'Portugal', big5: false, domestic: true },
  { key: 'belgian-pro-league', leagueId: 144, name: 'Belgian Pro League', country: 'Belgium', big5: false, domestic: true },
  { key: 'super-lig', leagueId: 203, name: 'Süper Lig', country: 'Turkey', big5: false, domestic: true },
  { key: 'mls', leagueId: 253, name: 'Major League Soccer', country: 'USA', big5: false, domestic: true },
  { key: 'a-league', leagueId: 188, name: 'A-League', country: 'Australia', big5: false, domestic: true },
  { key: 'scottish-prem', leagueId: 179, name: 'Scottish Premiership', country: 'Scotland', big5: false, domestic: true },
];

export function soccerClubLeagueById(leagueId: number): SoccerClubLeague | undefined {
  return SOCCER_CLUB_LEAGUES.find((l) => l.leagueId === leagueId);
}

/** API-Football CDN crest for a domestic league (props SportMark, etc.). */
export function soccerLeagueLogoUrl(leagueId: number | null | undefined): string | null {
  const id = Number(leagueId);
  if (!Number.isFinite(id) || id <= 0) return null;
  return `https://media.api-sports.io/football/leagues/${Math.trunc(id)}.png`;
}

export function soccerClubLeagueByKey(key: string): SoccerClubLeague | undefined {
  const k = String(key || '')
    .trim()
    .toLowerCase();
  return SOCCER_CLUB_LEAGUES.find((l) => l.key === k);
}

export function resolveSoccerClubWarmLeagues(scope: string | null | undefined): SoccerClubLeague[] {
  const s = String(scope || 'all')
    .trim()
    .toLowerCase();
  if (s === 'all' || s === 'domestics' || s === 'domestic') {
    return SOCCER_CLUB_LEAGUES.filter((l) => l.domestic);
  }
  if (s === 'big5' || s === 'big-5') {
    return SOCCER_CLUB_LEAGUES.filter((l) => l.big5);
  }
  const byKey = soccerClubLeagueByKey(s);
  if (byKey) return [byKey];
  const asId = Number.parseInt(s, 10);
  if (Number.isFinite(asId)) {
    const byId = soccerClubLeagueById(asId);
    if (byId) return [byId];
  }
  return SOCCER_CLUB_LEAGUES.filter((l) => l.domestic);
}

/** Season start year for API-Football (2025/26 → 2025). */
export function currentSoccerClubSeasonYear(now = new Date()): number {
  // European seasons flip ~July; calendar leagues (MLS) still use calendar year in AF.
  const month = now.getUTCMonth(); // 0-11
  const year = now.getUTCFullYear();
  return month >= 6 ? year : year - 1;
}

/** Chart / game-log history depth (current + prior seasons). NBA-style multi-year window. */
export const SOCCER_CHART_HISTORY_YEARS_COUNT = 3;

/** Newest-first season years used by the soccer dashboard chart (e.g. [2025, 2024, 2023]). */
export function soccerClubChartHistoryYears(now = new Date()): number[] {
  const current = currentSoccerClubSeasonYear(now);
  return Array.from({ length: SOCCER_CHART_HISTORY_YEARS_COUNT }, (_, i) => current - i);
}
