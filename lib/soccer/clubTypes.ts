/** Cached shapes for API-Football club soccer dashboard (soccer:af:v1:*). */

export type SoccerAfPlayerGameLog = {
  fixtureId: number;
  date: string;
  kickoffUnix: number;
  leagueId: number;
  leagueName: string;
  season: number;
  round: string | null;
  teamId: number;
  teamName: string;
  opponentId: number;
  opponentName: string;
  opponentLogoUrl: string | null;
  venue: 'HOME' | 'AWAY';
  goalsFor: number | null;
  goalsAgainst: number | null;
  scoreline: string;
  result: 'W' | 'D' | 'L';
  position: string | null;
  minutes: number;
  /** Flat catalog keys → numbers (goals, assists, total_shots, …). */
  stats: Record<string, number>;
  rating: number | null;
};

export type SoccerAfPlayerLogsCache = {
  fetchedAt: string;
  playerId: string;
  playerName: string;
  photo: string | null;
  games: SoccerAfPlayerGameLog[];
};

export type SoccerAfRosterPlayer = {
  playerId: string;
  name: string;
  teamId: number;
  teamName: string;
  teamLogo: string | null;
  number: number | null;
  position: string | null;
  photo: string | null;
  matchCount: number;
};

export type SoccerAfRosterCache = {
  fetchedAt: string;
  leagueId: number;
  season: number;
  players: SoccerAfRosterPlayer[];
};

export type SoccerAfTeamRow = {
  teamId: number;
  name: string;
  logo: string | null;
  country: string | null;
};

export type SoccerAfTeamsCache = {
  fetchedAt: string;
  leagueId: number;
  season: number;
  teams: SoccerAfTeamRow[];
};

export type SoccerAfFixtureTeamStats = {
  fixtureId: number;
  leagueId: number;
  season: number;
  teamId: number;
  stats: Record<string, number | null>;
  fetchedAt: string;
};

export type SoccerAfWarmedFixturesCache = {
  fetchedAt: string;
  leagueId: number;
  season: number;
  /** Finished fixture ids that already have player stats ingested. */
  fixtureIds: number[];
};

export type SoccerAfNextGameCache = {
  fetchedAt: string;
  teamId: number;
  fixture: {
    fixtureId: number;
    date: string;
    kickoffUnix: number;
    leagueId: number;
    leagueName: string;
    home: { id: number; name: string; logo: string };
    away: { id: number; name: string; logo: string };
    status: string;
  } | null;
};

export type SoccerAfInjuriesCache = {
  fetchedAt: string;
  leagueId: number;
  season: number;
  teamId?: number;
  injuries: Array<{
    playerId: string;
    playerName: string;
    teamId: number;
    teamName: string;
    type: string | null;
    reason: string | null;
  }>;
};
