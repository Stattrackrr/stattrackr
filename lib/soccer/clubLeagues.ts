/**
 * Club soccer leagues for the API-Football dashboard (not World Cup / international_*).
 * Phase 1 warm defaults to Big 5; Phase 2 includes the rest of the domestic set.
 */

export type SoccerClubLeague = {
  key: string;
  leagueId: number;
  name: string;
  country: string;
  /** Big-5 first ship set. */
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
  { key: 'eredivisie', leagueId: 88, name: 'Eredivisie', country: 'Netherlands', big5: false, domestic: true },
  { key: 'mls', leagueId: 253, name: 'Major League Soccer', country: 'USA', big5: false, domestic: true },
  { key: 'brasileirao', leagueId: 71, name: 'Brasileirão', country: 'Brazil', big5: false, domestic: true },
  { key: 'liga-portugal', leagueId: 94, name: 'Liga Portugal', country: 'Portugal', big5: false, domestic: true },
  { key: 'belgian-pro-league', leagueId: 144, name: 'Belgian Pro League', country: 'Belgium', big5: false, domestic: true },
  { key: 'saudi-pro-league', leagueId: 307, name: 'Saudi Pro League', country: 'Saudi-Arabia', big5: false, domestic: true },
  { key: 'argentine-primera', leagueId: 128, name: 'Argentine Primera División', country: 'Argentina', big5: false, domestic: true },
  { key: 'liga-mx', leagueId: 262, name: 'Liga MX', country: 'Mexico', big5: false, domestic: true },
  { key: 'super-lig', leagueId: 203, name: 'Süper Lig', country: 'Turkey', big5: false, domestic: true },
  { key: 'j1-league', leagueId: 98, name: 'J1 League', country: 'Japan', big5: false, domestic: true },
  { key: 'k-league', leagueId: 292, name: 'K League 1', country: 'South Korea', big5: false, domestic: true },
  { key: 'a-league', leagueId: 188, name: 'A-League', country: 'Australia', big5: false, domestic: true },
  { key: 'scottish-prem', leagueId: 179, name: 'Scottish Premiership', country: 'Scotland', big5: false, domestic: true },
  { key: 'south-african-psl', leagueId: 288, name: 'South African PSL', country: 'South-Africa', big5: false, domestic: true },
];

export function soccerClubLeagueById(leagueId: number): SoccerClubLeague | undefined {
  return SOCCER_CLUB_LEAGUES.find((l) => l.leagueId === leagueId);
}

export function soccerClubLeagueByKey(key: string): SoccerClubLeague | undefined {
  const k = String(key || '')
    .trim()
    .toLowerCase();
  return SOCCER_CLUB_LEAGUES.find((l) => l.key === k);
}

export function resolveSoccerClubWarmLeagues(scope: string | null | undefined): SoccerClubLeague[] {
  const s = String(scope || 'big5')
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
  return SOCCER_CLUB_LEAGUES.filter((l) => l.big5);
}

/** Season start year for API-Football (2025/26 → 2025). */
export function currentSoccerClubSeasonYear(now = new Date()): number {
  // European seasons flip ~July; calendar leagues (MLS) still use calendar year in AF.
  const month = now.getUTCMonth(); // 0-11
  const year = now.getUTCFullYear();
  return month >= 6 ? year : year - 1;
}
