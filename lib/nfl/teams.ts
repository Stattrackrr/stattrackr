/**
 * Canonical NFL franchises + ESPN logo URLs (client-safe).
 */

import espnTeams from './espnTeams.json';

export type NflClubCode =
  | 'ARI'
  | 'ATL'
  | 'BAL'
  | 'BUF'
  | 'CAR'
  | 'CHI'
  | 'CIN'
  | 'CLE'
  | 'DAL'
  | 'DEN'
  | 'DET'
  | 'GB'
  | 'HOU'
  | 'IND'
  | 'JAX'
  | 'KC'
  | 'LV'
  | 'LAC'
  | 'LAR'
  | 'MIA'
  | 'MIN'
  | 'NE'
  | 'NO'
  | 'NYG'
  | 'NYJ'
  | 'PHI'
  | 'PIT'
  | 'SF'
  | 'SEA'
  | 'TB'
  | 'TEN'
  | 'WSH';

export type NflClub = {
  code: NflClubCode;
  name: string;
  shortName: string;
  city: string;
  id: string;
};

export const NFL_CLUBS: ReadonlyArray<NflClub> = (espnTeams as Array<{
  id: string;
  abbr: string;
  name: string;
  shortName: string;
  city: string;
}>).map((t) => ({
  code: t.abbr.toUpperCase() as NflClubCode,
  name: t.name,
  shortName: t.shortName,
  city: t.city,
  id: t.id,
}));

/** Book / feed spellings that don't collapse to name, nickname or code. */
const EXTRA_NAME_ALIASES: ReadonlyArray<[string, NflClubCode]> = [
  ['Arizona', 'ARI'],
  ['Atlanta', 'ATL'],
  ['Baltimore', 'BAL'],
  ['Buffalo', 'BUF'],
  ['Carolina', 'CAR'],
  ['Chicago', 'CHI'],
  ['Cincinnati', 'CIN'],
  ['Cleveland', 'CLE'],
  ['Dallas', 'DAL'],
  ['Denver', 'DEN'],
  ['Detroit', 'DET'],
  ['Green Bay', 'GB'],
  ['Green Bay Packers', 'GB'],
  ['Houston', 'HOU'],
  ['Indianapolis', 'IND'],
  ['Jacksonville', 'JAX'],
  ['Jacksonville Jaguars', 'JAX'],
  ['JAC', 'JAX'],
  ['Kansas City', 'KC'],
  ['Kansas City Chiefs', 'KC'],
  ['Las Vegas', 'LV'],
  ['Las Vegas Raiders', 'LV'],
  ['Oakland Raiders', 'LV'],
  ['OAK', 'LV'],
  ['LA Chargers', 'LAC'],
  ['L.A. Chargers', 'LAC'],
  ['Los Angeles Chargers', 'LAC'],
  ['LA Rams', 'LAR'],
  ['L.A. Rams', 'LAR'],
  ['Los Angeles Rams', 'LAR'],
  ['STL', 'LAR'],
  ['St Louis Rams', 'LAR'],
  ['Miami', 'MIA'],
  ['Minnesota', 'MIN'],
  ['New England', 'NE'],
  ['New England Patriots', 'NE'],
  ['New Orleans', 'NO'],
  ['New Orleans Saints', 'NO'],
  ['NY Giants', 'NYG'],
  ['New York Giants', 'NYG'],
  ['NY Jets', 'NYJ'],
  ['New York Jets', 'NYJ'],
  ['Philadelphia', 'PHI'],
  ['Pittsburgh', 'PIT'],
  ['San Francisco', 'SF'],
  ['San Francisco 49ers', 'SF'],
  ['SF 49ers', 'SF'],
  ['Niners', 'SF'],
  ['Seattle', 'SEA'],
  ['Tampa Bay', 'TB'],
  ['Tampa Bay Buccaneers', 'TB'],
  ['Tampa', 'TB'],
  ['Tennessee', 'TEN'],
  ['Washington', 'WSH'],
  ['Washington Commanders', 'WSH'],
  ['Washington Football Team', 'WSH'],
  ['WAS', 'WSH'],
  ['WFT', 'WSH'],
];

export function normalizeNflTeamKey(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

const CODE_TO_CLUB = new Map(NFL_CLUBS.map((c) => [c.code, c]));
const ID_TO_CLUB = new Map(NFL_CLUBS.map((c) => [c.id, c]));

const NAME_TO_CLUB = new Map(
  NFL_CLUBS.flatMap((c) => [
    [normalizeNflTeamKey(c.name), c],
    [normalizeNflTeamKey(c.shortName), c],
    [normalizeNflTeamKey(c.code), c],
    [normalizeNflTeamKey(c.city), c],
    [normalizeNflTeamKey(`${c.city} ${c.shortName}`), c],
  ])
);

for (const [alias, code] of EXTRA_NAME_ALIASES) {
  const club = CODE_TO_CLUB.get(code);
  if (club) NAME_TO_CLUB.set(normalizeNflTeamKey(alias), club);
}

export function resolveNflClub(input: string | null | undefined): NflClub | null {
  if (!input) return null;
  const raw = String(input).trim();
  if (!raw) return null;
  const key = normalizeNflTeamKey(raw);
  const direct = NAME_TO_CLUB.get(key) || CODE_TO_CLUB.get(raw.toUpperCase() as NflClubCode);
  if (direct) return direct;
  // Odds feeds often use "KC Chiefs", "SF 49ers", "LAR Rams".
  for (const club of NFL_CLUBS) {
    const codeKey = normalizeNflTeamKey(club.code);
    const shortKey = normalizeNflTeamKey(club.shortName);
    if (key === codeKey + shortKey) return club;
    if (key.endsWith(shortKey) && key.length <= shortKey.length + 4) return club;
  }
  return null;
}

export function nflTeamLogoUrl(input: string | null | undefined): string | null {
  const club = resolveNflClub(input);
  if (!club) return null;
  return `https://a.espncdn.com/i/teamlogos/nfl/500/${club.code.toLowerCase()}.png`;
}

export function getNflClubByCode(code: string | null | undefined): NflClub | null {
  if (!code) return null;
  return CODE_TO_CLUB.get(code.toUpperCase() as NflClubCode) ?? resolveNflClub(code);
}

export function getNflClubById(id: string | number | null | undefined): NflClub | null {
  if (id == null || id === '') return null;
  return ID_TO_CLUB.get(String(id)) ?? null;
}
