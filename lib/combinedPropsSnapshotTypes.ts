/** Shared combined-props snapshot types (client + server safe — no Node imports). */

export type CombinedPropsBookmakerLine = {
  bookmaker: string;
  line: number;
  overOdds: string;
  underOdds: string;
};

export type CombinedPlayerProp = {
  playerName: string;
  playerId: string;
  team: string;
  opponent: string;
  statType: string;
  line: number;
  overProb: number;
  underProb: number;
  overOdds: string;
  underOdds: string;
  impliedOverProb: number;
  impliedUnderProb: number;
  bestLine: number;
  bookmaker: string;
  confidence: 'High' | 'Medium' | 'Low';
  expectedValue?: number;
  gameDate: string;
  last5Avg?: number | null;
  last10Avg?: number | null;
  h2hAvg?: number | null;
  last5HitRate?: { hits: number; total: number } | null;
  last10HitRate?: { hits: number; total: number } | null;
  h2hHitRate?: { hits: number; total: number } | null;
  seasonAvg?: number | null;
  seasonHitRate?: { hits: number; total: number } | null;
  streak?: number | null;
  position?: 'PG' | 'SG' | 'SF' | 'PF' | 'C' | null;
  dvpRating?: number | null;
  dvpStatValue?: number | null;
  dvpFieldSize?: number | null;
  bookmakerLines?: CombinedPropsBookmakerLine[];
  gameId?: string;
  homeTeam?: string;
  awayTeam?: string;
  homeTeamCode?: string | null;
  awayTeamCode?: string | null;
  homeTeamLogo?: string | null;
  awayTeamLogo?: string | null;
  playerTeam?: string | null;
  playerIoc?: string | null;
  playerRank?: number | null;
  opponentId?: string | null;
  opponentIoc?: string | null;
  opponentRank?: number | null;
  playerSeed?: number | null;
  opponentSeed?: number | null;
  playerDrawRank?: number | null;
  opponentDrawRank?: number | null;
  tournamentName?: string | null;
  surface?: string | null;
  live?: boolean;
  headshotUrl?: string | null;
  /** AFL Fantasy bucket (DEF/MID/FWD/RUC) from /api/afl/player-props/list. */
  aflFantasyPosition?: 'DEF' | 'MID' | 'FWD' | 'RUC' | null;
  /** DFS role short label (e.g. INS MID). */
  aflDfsRole?: string | null;
  /** NBL roster slot (G / F / C / G/F / F/C). */
  nblPosition?: string | null;
  /** NBL play type id (primary_bh, three_shooter, …). */
  nblPlayType?: string | null;
  /** NBA roster slot (G / F / C / G-F / F-C). */
  nbaPosition?: string | null;
  /** NBA play type id (primary_bh, three_shooter, …). */
  nbaPlayType?: string | null;
  /** Soccer AF roster position code (M / FW / …). */
  soccerPosition?: string | null;
  /** Soccer Defense-tab role bucket (midfield / winger / …). */
  soccerRole?: string | null;
  /** Soccer domestic league key (epl, la-liga, …) for per-row SportMark. */
  soccerLeagueKey?: string | null;
  /** API-Football league id for crest URL. */
  soccerLeagueId?: number | null;
  /** League crest URL (API-Football CDN). */
  soccerLeagueLogo?: string | null;
  /** Short league label for SportMark title/fallback (e.g. Premier League). */
  soccerLeagueName?: string | null;
  /** Cup / UEFA competition when the fixture is not a domestic league game. */
  soccerCompetitionKey?: string | null;
  soccerCompetitionId?: number | null;
  soccerCompetitionName?: string | null;
  soccerCompetitionLogo?: string | null;
  /** AF club team id — props→dashboard prefetch / next-game warm. */
  teamId?: string | null;
  /** Synthetic AF team href (`/af/team/{id}`) for soccer dashboard hydrate. */
  teamHref?: string | null;
  /** Set on server-built lists whose stat keys overlap another sport (NBA vs NBL / soccer). */
  sportSource?: 'nba' | 'afl' | 'nbl' | 'soccer' | 'atp' | 'wta';
};

export type CombinedAflGame = {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  homeTeamLogo?: string | null;
  awayTeamLogo?: string | null;
  /** Soccer domestic league fields (props league filter / SportMark / DVP). */
  soccerLeagueKey?: string | null;
  soccerLeagueId?: number | null;
  soccerLeagueLogo?: string | null;
  soccerLeagueName?: string | null;
  /** Cup / UEFA competition when the fixture is not a domestic league game. */
  soccerCompetitionKey?: string | null;
  soccerCompetitionId?: number | null;
  soccerCompetitionName?: string | null;
  soccerCompetitionLogo?: string | null;
};

export type CombinedPropsSnapshot = {
  success: boolean;
  snapshotVersion: 1;
  generatedAt: string;
  staleAt: string;
  nba: {
    ok: boolean;
    status: number;
    cached: boolean;
    lastUpdated: string | null;
    gameDate: string | null;
    props: CombinedPlayerProp[];
    nextUpdate?: string | null;
    ingestMessage?: string | null;
    noNbaOdds?: boolean;
    games?: CombinedAflGame[];
  };
  afl: {
    ok: boolean;
    status: number;
    lastUpdated: string | null;
    nextUpdate: string | null;
    ingestMessage: string | null;
    noAflOdds: boolean;
    games: CombinedAflGame[];
    props: CombinedPlayerProp[];
    debugMeta?: Record<string, unknown> | null;
  };
  tennis?: {
    ok: boolean;
    status: number;
    lastUpdated: string | null;
    nextUpdate: string | null;
    ingestMessage: string | null;
    noTennisOdds: boolean;
    games: CombinedAflGame[];
    props: CombinedPlayerProp[];
  };
  nbl?: {
    ok: boolean;
    status: number;
    lastUpdated: string | null;
    nextUpdate: string | null;
    ingestMessage: string | null;
    noNblOdds: boolean;
    games: CombinedAflGame[];
    props: CombinedPlayerProp[];
  };
  soccer?: {
    ok: boolean;
    status: number;
    lastUpdated: string | null;
    nextUpdate: string | null;
    ingestMessage: string | null;
    noSoccerOdds: boolean;
    games: CombinedAflGame[];
    props: CombinedPlayerProp[];
  };
};

/** Grace after scheduled kickoff while AFL props remain visible (includes LIVE window). */
export const AFL_PROPS_LIVE_GRACE_MS = 60 * 60 * 1000;

/** Shown on the props page when there are no player lines left to display. */
export const AFL_USER_NO_ODDS = 'No odds available. Come back later.';

export type AflPropsGameRef = {
  gameId?: string;
  commenceTime?: string | null;
};

export type AflPropsRowRef = {
  commenceTime?: string | null;
  gameDate?: string | null;
  gameId?: string | null;
};

export function isAflCommenceTimePropsEligible(
  commenceTime: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!commenceTime) return true;
  const t = Date.parse(commenceTime);
  if (!Number.isFinite(t)) return true;
  return t >= nowMs - AFL_PROPS_LIVE_GRACE_MS;
}

export function filterAflPropsEligibleGames<T extends AflPropsGameRef>(
  games: T[],
  nowMs = Date.now()
): T[] {
  return (games ?? []).filter((g) => isAflCommenceTimePropsEligible(g.commenceTime, nowMs));
}

export function filterAflPropRowsByCommenceTime<T extends AflPropsRowRef>(
  rows: T[],
  eligibleGameIds: Set<string>,
  nowMs = Date.now()
): T[] {
  return (rows ?? []).filter((row) => {
    if (row.gameId && eligibleGameIds.has(row.gameId)) return true;
    const commenceTime = row.commenceTime ?? row.gameDate;
    return isAflCommenceTimePropsEligible(commenceTime, nowMs);
  });
}

export function applyLiveAflPropsCutoff<
  T extends AflPropsRowRef,
  G extends AflPropsGameRef,
>(props: T[], games: G[], nowMs = Date.now()) {
  const gamesFiltered = filterAflPropsEligibleGames(games, nowMs);
  const gameIds = new Set(
    gamesFiltered
      .map((g) => g.gameId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  );
  const propsFiltered = filterAflPropRowsByCommenceTime(props, gameIds, nowMs);
  return {
    props: propsFiltered,
    games: gamesFiltered,
    noAflOdds: propsFiltered.length === 0,
    ingestMessage: propsFiltered.length === 0 ? AFL_USER_NO_ODDS : null,
  };
}

export function filterAflEnrichedListPayload(
  payload: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object') return null;

  const gamesRaw = Array.isArray(payload.games) ? payload.games : [];
  const eligibleGames = filterAflPropsEligibleGames(
    gamesRaw.filter((g): g is AflPropsGameRef => g != null && typeof g === 'object'),
    nowMs
  );
  const eligibleGameIds = new Set(
    eligibleGames
      .map((g) => g.gameId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  );

  const dataRaw = Array.isArray(payload.data) ? payload.data : [];
  const filteredData = filterAflPropRowsByCommenceTime(
    dataRaw.filter((r): r is AflPropsRowRef => r != null && typeof r === 'object'),
    eligibleGameIds,
    nowMs
  );

  if (filteredData.length === dataRaw.length && eligibleGames.length === gamesRaw.length) {
    return payload;
  }

  const result: Record<string, unknown> = {
    ...payload,
    data: filteredData,
    games: eligibleGames,
    propsCount: filteredData.length,
    gamesCount: eligibleGames.length,
  };

  if (filteredData.length === 0) {
    result.noAflOdds = true;
    result.ingestMessage = AFL_USER_NO_ODDS;
    result.message = AFL_USER_NO_ODDS;
  }

  return result;
}

/** False when cached enriched payload only contains past games (live cutoff removes all rows). */
export function aflEnrichedPayloadHasEligibleLiveRows(
  payload: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): boolean {
  const filtered = filterAflEnrichedListPayload(payload, nowMs);
  const data = Array.isArray(filtered?.data) ? filtered.data : [];
  return data.length > 0;
}
