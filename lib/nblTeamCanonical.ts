/**
 * Canonical NBL club mapping (current 10-team league).
 * Rosetta year = season START year (2025 = NBL26).
 */

export const NBL_CURRENT_SEASON_YEAR = 2026; // NBL27

/**
 * Shot-chart + play-type matrix season: NBL27 only.
 */
export const NBL_SHOT_CHART_SEASON_YEAR = 2026; // NBL27

/** Seasons warmed into shot-chart / defense disk caches. */
export const NBL_SHOT_CHART_CACHE_YEARS: readonly number[] = [NBL_SHOT_CHART_SEASON_YEAR];

/** Seasons loaded into the player chart (current → older). Rosetta start years. */
export const NBL_CHART_HISTORY_YEARS: readonly number[] = [2026, 2025, 2024, 2023];

export type NblClubCode =
  | 'ADL'
  | 'BRI'
  | 'CNS'
  | 'ILL'
  | 'MEL'
  | 'NZL'
  | 'PER'
  | 'SEM'
  | 'SYD'
  | 'TAS';

export const NBL_CLUBS: ReadonlyArray<{
  code: NblClubCode;
  name: string;
  shortName: string;
  id: string;
}> = [
  { code: 'ADL', name: 'Adelaide 36ers', shortName: '36ers', id: '3164912c-7e74-463b-8fc3-5f7d45edfcc6' },
  { code: 'BRI', name: 'Brisbane Bullets', shortName: 'Bullets', id: 'f8185bc5-2674-4293-a2a7-aeb8c7549b30' },
  { code: 'CNS', name: 'Cairns Taipans', shortName: 'Taipans', id: '6bf2a6e3-2626-491d-962b-48805205c06e' },
  { code: 'ILL', name: 'Illawarra Hawks', shortName: 'Hawks', id: '105249a3-251d-4a9d-94f4-f57b8e0854b3' },
  { code: 'MEL', name: 'Melbourne United', shortName: 'United', id: '41c8f340-4d0a-4d68-a3c7-1b31f643f803' },
  { code: 'NZL', name: 'New Zealand Breakers', shortName: 'Breakers', id: 'bbae77db-317d-4c17-aa04-75d53d20ad15' },
  { code: 'PER', name: 'Perth Wildcats', shortName: 'Wildcats', id: 'bc5327d5-322e-4796-b103-4c3b63869edb' },
  { code: 'SEM', name: 'South East Melbourne Phoenix', shortName: 'Phoenix', id: '3bdb8ad6-7cf0-464d-b62c-eaca9145d06e' },
  { code: 'SYD', name: 'Sydney Kings', shortName: 'Kings', id: '39fc4268-0cdf-455f-9ca1-12e344064000' },
  { code: 'TAS', name: 'Tasmania JackJumpers', shortName: 'JackJumpers', id: '0602b1bc-8dfb-488c-ac11-7895de1a7556' },
];

const CODE_TO_CLUB = new Map(NBL_CLUBS.map((c) => [c.code, c]));
const ID_TO_CLUB = new Map(NBL_CLUBS.map((c) => [c.id, c]));
/** Extra schedule / book spellings that do not collapse to name/shortName/code. */
const EXTRA_NAME_ALIASES: ReadonlyArray<[string, NblClubCode]> = [
  ['NZ Breakers', 'NZL'],
  ['New Zealand', 'NZL'],
  ['SE Melbourne Phoenix', 'SEM'],
  ['S.E. Melbourne Phoenix', 'SEM'],
  ['Southeast Melbourne Phoenix', 'SEM'],
  ['South East Melbourne', 'SEM'],
  ['South East Melb', 'SEM'],
  ['SE Melb', 'SEM'],
  ['SE Melbourne', 'SEM'],
  ['Melbourne', 'MEL'],
  ['Tasmania Jack Jumpers', 'TAS'],
  ['Brisbane', 'BRI'],
  ['Adelaide', 'ADL'],
  ['Perth', 'PER'],
  ['Sydney', 'SYD'],
  ['Cairns', 'CNS'],
  ['Illawarra', 'ILL'],
  ['Tasmania', 'TAS'],
];

const NAME_TO_CLUB = new Map(
  NBL_CLUBS.flatMap((c) => [
    [normalizeTeamKey(c.name), c],
    [normalizeTeamKey(c.shortName), c],
    [normalizeTeamKey(c.code), c],
  ])
);

for (const [alias, code] of EXTRA_NAME_ALIASES) {
  const club = CODE_TO_CLUB.get(code);
  if (club) NAME_TO_CLUB.set(normalizeTeamKey(alias), club);
}

export function normalizeTeamKey(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

export function getNblClubByCode(code: string | null | undefined) {
  if (!code) return null;
  return CODE_TO_CLUB.get(code.toUpperCase() as NblClubCode) ?? null;
}

export function getNblClubById(id: string | null | undefined) {
  if (!id) return null;
  return ID_TO_CLUB.get(id) ?? null;
}

export function resolveNblClub(input: string | null | undefined): (typeof NBL_CLUBS)[number] | null {
  if (!input) return null;
  // Books and odds feeds sometimes prefix the nickname ("The Hawks").
  const key = normalizeTeamKey(input.trim().replace(/^the\s+/i, ''));
  const direct = NAME_TO_CLUB.get(key);
  if (direct) return direct;
  const byCode = getNblClubByCode(input);
  if (byCode) return byCode;
  if (key.includes('southeast') || (key.includes('phoenix') && key.includes('melb'))) {
    return CODE_TO_CLUB.get('SEM') ?? null;
  }
  if (key === 'melbourne' || key === 'united' || key === 'melbourneunited') {
    return CODE_TO_CLUB.get('MEL') ?? null;
  }
  return null;
}

export function resolveNblClubName(input: string | null | undefined): string | null {
  const club = resolveNblClub(input);
  if (club) return club.name;
  return String(input || '').trim() || null;
}

/**
 * Official crest URLs (NBL27 ladder). Not always `{code}.png` on cdn.nbl.com.au —
 * Breakers / United / Bullets / Wildcats use different hosts or filenames.
 */
const NBL_LOGO_BY_CODE: Record<NblClubCode, string> = {
  ADL: 'https://cdn.nbl.com.au/app_assets/ADL.png',
  BRI: 'https://cdn.nbl.com.au/app_assets/BNE.png',
  CNS: 'https://cdn.nbl.com.au/app_assets/CNS.png',
  ILL: 'https://cdn.nbl.com.au/app_assets/ILL.png',
  MEL: 'https://cdn.nbl.com.au/app_assets/MEL_white.png',
  NZL: 'https://images.dc.prod.cloud.atriumsports.com/b1sjj/9c43694837504a4d8ec00f739bcfff0d?size=200&format=webp',
  PER: 'https://nxs.nbl.com.au/assets/b6393791-e4fa-4e34-a861-1c6096ab168e.png',
  SEM: 'https://cdn.nbl.com.au/app_assets/SEM.png',
  SYD: 'https://cdn.nbl.com.au/app_assets/SYD.png',
  TAS: 'https://cdn.nbl.com.au/app_assets/TAS.png',
};

/** Official NBL crest for a club name / code / nickname. */
export function nblTeamLogoUrl(input: string | null | undefined): string | null {
  const club = resolveNblClub(input);
  return club ? NBL_LOGO_BY_CODE[club.code] ?? null : null;
}

/** Official current-league club only. `resolveNblClubName` still returns unmatched raw labels. */
export function officialNblClubName(input: string | null | undefined): string | null {
  const resolved = resolveNblClubName(input);
  if (!resolved) return null;
  return NBL_CLUBS.some((club) => club.name === resolved) ? resolved : null;
}

export function isCurrentNblClubId(teamId: string | null | undefined): boolean {
  return Boolean(teamId && ID_TO_CLUB.has(teamId));
}

/** Display label for Rosetta season year (2025 → NBL26). */
export function nblSeasonLabel(year: number | string): string {
  const y = Number(year);
  if (!Number.isFinite(y)) return `NBL${year}`;
  return `NBL${String(y + 1).slice(-2)}`;
}
