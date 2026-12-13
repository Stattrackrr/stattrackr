/**
 * Club soccer leagues for the API-Football dashboard (not World Cup / international_*).
 * Warm default covers every domestic entry below (scope=all).
 * Cups / UEFA / UEFA feeder domestics live in parallel catalogs — never cup DVP matrices.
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
  /** Extra European domestics warmed so UCL/UEL/UECL opponents resolve to DVP/STE. */
  feeder?: boolean;
};

export type SoccerCupKind = 'uefa' | 'domestic-cup';

export type SoccerCupCompetition = {
  key: string;
  leagueId: number;
  name: string;
  country: string;
  kind: SoccerCupKind;
  /**
   * Product domestic keys this cup is associated with (empty = UEFA / all covered sides).
   * Used for docs + filtering; gating always uses warmed team coverage.
   */
  linkedDomesticKeys: string[];
  /** odds-api.net `/events?league=` name when the book covers it. */
  oddsNetName: string | null;
};

/** Product domestics shown in the soccer dashboard league picker. */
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

/**
 * Extra domestics warmed for UEFA opponent DVP/STE (not product picker leagues).
 * Trim only if AF quota forces it.
 */
export const SOCCER_FEEDER_LEAGUES: SoccerClubLeague[] = [
  { key: 'eredivisie', leagueId: 88, name: 'Eredivisie', country: 'Netherlands', big5: false, domestic: true, feeder: true },
  { key: 'austrian-bundesliga', leagueId: 218, name: 'Austrian Bundesliga', country: 'Austria', big5: false, domestic: true, feeder: true },
  { key: 'swiss-super-league', leagueId: 207, name: 'Swiss Super League', country: 'Switzerland', big5: false, domestic: true, feeder: true },
  { key: 'greek-super-league', leagueId: 197, name: 'Super League 1', country: 'Greece', big5: false, domestic: true, feeder: true },
  { key: 'danish-superliga', leagueId: 119, name: 'Superliga', country: 'Denmark', big5: false, domestic: true, feeder: true },
  { key: 'czech-first-league', leagueId: 345, name: 'Czech Liga', country: 'Czech-Republic', big5: false, domestic: true, feeder: true },
  { key: 'croatian-hnl', leagueId: 210, name: 'HNL', country: 'Croatia', big5: false, domestic: true, feeder: true },
  { key: 'serbian-superliga', leagueId: 286, name: 'Super Liga', country: 'Serbia', big5: false, domestic: true, feeder: true },
  { key: 'ekstraklasa', leagueId: 106, name: 'Ekstraklasa', country: 'Poland', big5: false, domestic: true, feeder: true },
  { key: 'liga-i', leagueId: 283, name: 'Liga I', country: 'Romania', big5: false, domestic: true, feeder: true },
];

/** UEFA club comps + domestic cups for the 12 product leagues (AF ids verified 2026-03). */
export const SOCCER_CUP_COMPETITIONS: SoccerCupCompetition[] = [
  {
    key: 'champions-league',
    leagueId: 2,
    name: 'UEFA Champions League',
    country: 'World',
    kind: 'uefa',
    linkedDomesticKeys: [],
    oddsNetName: 'UEFA Champions League',
  },
  {
    key: 'europa-league',
    leagueId: 3,
    name: 'UEFA Europa League',
    country: 'World',
    kind: 'uefa',
    linkedDomesticKeys: [],
    oddsNetName: 'UEFA Europa League',
  },
  {
    key: 'conference-league',
    leagueId: 848,
    name: 'UEFA Europa Conference League',
    country: 'World',
    kind: 'uefa',
    linkedDomesticKeys: [],
    oddsNetName: 'UEFA Conference League',
  },
  {
    key: 'fa-cup',
    leagueId: 45,
    name: 'FA Cup',
    country: 'England',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['epl', 'championship'],
    oddsNetName: 'English FA Cup',
  },
  {
    key: 'efl-cup',
    leagueId: 48,
    name: 'EFL Cup',
    country: 'England',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['epl', 'championship'],
    oddsNetName: 'EFL Cup',
  },
  {
    key: 'copa-del-rey',
    leagueId: 143,
    name: 'Copa del Rey',
    country: 'Spain',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['la-liga'],
    oddsNetName: 'Copa del Rey',
  },
  {
    key: 'coppa-italia',
    leagueId: 137,
    name: 'Coppa Italia',
    country: 'Italy',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['serie-a'],
    oddsNetName: 'Coppa Italia',
  },
  {
    key: 'dfb-pokal',
    leagueId: 81,
    name: 'DFB Pokal',
    country: 'Germany',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['bundesliga'],
    oddsNetName: 'DFB Pokal',
  },
  {
    key: 'coupe-de-france',
    leagueId: 66,
    name: 'Coupe de France',
    country: 'France',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['ligue-1'],
    // Not listed on odds-api.net as of 2026-03 — AF warm still feeds charts.
    oddsNetName: null,
  },
  {
    key: 'taca-de-portugal',
    leagueId: 96,
    name: 'Taça de Portugal',
    country: 'Portugal',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['liga-portugal'],
    oddsNetName: null,
  },
  {
    key: 'taca-da-liga',
    leagueId: 97,
    name: 'Taça da Liga',
    country: 'Portugal',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['liga-portugal'],
    oddsNetName: null,
  },
  {
    key: 'belgian-cup',
    leagueId: 147,
    name: 'Cup',
    country: 'Belgium',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['belgian-pro-league'],
    oddsNetName: null,
  },
  {
    key: 'turkish-cup',
    leagueId: 206,
    name: 'Türkiye Kupası',
    country: 'Turkey',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['super-lig'],
    oddsNetName: null,
  },
  {
    key: 'scottish-fa-cup',
    leagueId: 181,
    name: 'FA Cup',
    country: 'Scotland',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['scottish-prem'],
    oddsNetName: null,
  },
  {
    key: 'scottish-league-cup',
    leagueId: 185,
    name: 'League Cup',
    country: 'Scotland',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['scottish-prem'],
    oddsNetName: 'Scotland League Cup',
  },
  {
    key: 'us-open-cup',
    leagueId: 257,
    name: 'US Open Cup',
    country: 'USA',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['mls'],
    oddsNetName: null,
  },
  {
    key: 'australia-cup',
    leagueId: 874,
    name: 'Australia Cup',
    country: 'Australia',
    kind: 'domestic-cup',
    linkedDomesticKeys: ['a-league'],
    oddsNetName: 'Australia Cup',
  },
];

export function soccerProductDomestics(): SoccerClubLeague[] {
  return SOCCER_CLUB_LEAGUES.filter((l) => l.domestic && !l.feeder);
}

export function soccerFeederDomestics(): SoccerClubLeague[] {
  return SOCCER_FEEDER_LEAGUES.slice();
}

/** Product + feeder domestics (DVP/STE/roster coverage set). */
export function soccerAllWarmDomestics(): SoccerClubLeague[] {
  return [...soccerProductDomestics(), ...soccerFeederDomestics()];
}

export function soccerClubLeagueById(leagueId: number): SoccerClubLeague | undefined {
  return soccerAllWarmDomestics().find((l) => l.leagueId === leagueId);
}

export function soccerCupById(leagueId: number): SoccerCupCompetition | undefined {
  return SOCCER_CUP_COMPETITIONS.find((c) => c.leagueId === leagueId);
}

export function soccerCupByKey(key: string): SoccerCupCompetition | undefined {
  const k = String(key || '')
    .trim()
    .toLowerCase();
  return SOCCER_CUP_COMPETITIONS.find((c) => c.key === k);
}

/** True when this AF competition id is a cup / UEFA club comp (not a domestic league). */
export function isSoccerCupCompetitionId(leagueId: number | null | undefined): boolean {
  const id = Number(leagueId);
  if (!Number.isFinite(id) || id <= 0) return false;
  return Boolean(soccerCupById(id));
}

/** API-Football CDN crest for a league or cup (props SportMark, etc.). */
export function soccerLeagueLogoUrl(leagueId: number | null | undefined): string | null {
  const id = Number(leagueId);
  if (!Number.isFinite(id) || id <= 0) return null;
  return `https://media.api-sports.io/football/leagues/${Math.trunc(id)}.png`;
}

export function soccerClubLeagueByKey(key: string): SoccerClubLeague | undefined {
  const k = String(key || '')
    .trim()
    .toLowerCase();
  return soccerAllWarmDomestics().find((l) => l.key === k);
}

/**
 * Resolve which domestic leagues to warm.
 * - all / domestics → product 12
 * - feeders → UEFA feeder domestics only
 * - with-feeders → product 12 + feeders (DVP/STE scope)
 * - big5 → five European tops
 * - cups → empty (use SOCCER_CUP_COMPETITIONS separately)
 */
export function resolveSoccerClubWarmLeagues(scope: string | null | undefined): SoccerClubLeague[] {
  const s = String(scope || 'all')
    .trim()
    .toLowerCase();
  if (s === 'all' || s === 'domestics' || s === 'domestic') {
    return soccerProductDomestics();
  }
  if (s === 'feeders' || s === 'feeder') {
    return soccerFeederDomestics();
  }
  if (s === 'with-feeders' || s === 'domestics-and-feeders' || s === 'dvp') {
    return soccerAllWarmDomestics();
  }
  if (s === 'big5' || s === 'big-5') {
    return soccerProductDomestics().filter((l) => l.big5);
  }
  if (s === 'batch1' || s === 'soccer-shadow-batch1') {
    return ['epl', 'la-liga']
      .map((k) => soccerClubLeagueByKey(k))
      .filter((l): l is SoccerClubLeague => Boolean(l));
  }
  if (s === 'cups' || s === 'cup') {
    return [];
  }
  if (s.includes(',')) {
    const keys = s.split(',').map((k) => k.trim()).filter(Boolean);
    const leagues = keys
      .map((k) => soccerClubLeagueByKey(k))
      .filter((l): l is SoccerClubLeague => Boolean(l));
    if (leagues.length) return leagues;
  }
  const byKey = soccerClubLeagueByKey(s);
  if (byKey) return [byKey];
  const asId = Number.parseInt(s, 10);
  if (Number.isFinite(asId)) {
    const byId = soccerClubLeagueById(asId);
    if (byId) return [byId];
  }
  return soccerProductDomestics();
}

export function resolveSoccerCupWarmCompetitions(scope: string | null | undefined): SoccerCupCompetition[] {
  const s = String(scope || 'all')
    .trim()
    .toLowerCase();
  if (s === 'uefa') return SOCCER_CUP_COMPETITIONS.filter((c) => c.kind === 'uefa');
  if (s === 'domestic-cups' || s === 'domestic-cup') {
    return SOCCER_CUP_COMPETITIONS.filter((c) => c.kind === 'domestic-cup');
  }
  if (s === 'none' || s === 'skip') return [];
  const byKey = soccerCupByKey(s);
  if (byKey) return [byKey];
  const asId = Number.parseInt(s, 10);
  if (Number.isFinite(asId)) {
    const byId = soccerCupById(asId);
    if (byId) return [byId];
  }
  return SOCCER_CUP_COMPETITIONS.slice();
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
