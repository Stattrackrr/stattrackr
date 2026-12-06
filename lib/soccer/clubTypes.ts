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

export type SoccerAfStandingTeamRow = {
  pos: number;
  teamId: number;
  team: string;
  teamLogo: string | null;
  played: number;
  win: number;
  draw: number;
  loss: number;
  goals_for: number;
  goals_against: number;
  goal_diff: number;
  points: number;
  form: string | null;
  group: string | null;
  home?: {
    played: number;
    win: number;
    draw: number;
    loss: number;
    goals_for: number;
    goals_against: number;
  };
  away?: {
    played: number;
    win: number;
    draw: number;
    loss: number;
    goals_for: number;
    goals_against: number;
  };
};

export type SoccerAfStandingsCache = {
  fetchedAt: string;
  leagueId: number;
  leagueName: string;
  season: number;
  seasonLabel: string;
  teams: SoccerAfStandingTeamRow[];
};

/** One finished fixture from a club’s point of view (Team Form / H-A / Compare). */
export type SoccerAfTeamResultMatch = {
  fixtureId: number;
  date: string;
  kickoffUnix: number;
  leagueId: number;
  leagueName: string;
  season: number;
  round: string | null;
  home: { id: number; name: string; logo: string | null; score: number | null };
  away: { id: number; name: string; logo: string | null; score: number | null };
  /** Flat AF team-stat catalog keys for home / away (shots_total, possession_pct, …). */
  homeStats: Record<string, number | null>;
  awayStats: Record<string, number | null>;
};

export type SoccerAfTeamResultsCache = {
  fetchedAt: string;
  teamId: number;
  matches: SoccerAfTeamResultMatch[];
};

export type SoccerAfLineupPlayer = {
  playerId: string;
  name: string;
  number: number | null;
  position: string | null;
  grid: string | null;
  photo: string | null;
};

export type SoccerAfTeamLineup = {
  teamId: number;
  teamName: string;
  teamLogo: string | null;
  formation: string | null;
  starters: SoccerAfLineupPlayer[];
  substitutes: SoccerAfLineupPlayer[];
};

export type SoccerAfFixtureLineupsCache = {
  fetchedAt: string;
  fixtureId: number;
  date: string | null;
  kickoffUnix: number | null;
  home: SoccerAfTeamLineup | null;
  away: SoccerAfTeamLineup | null;
};
