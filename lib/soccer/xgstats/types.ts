export type XgstatsShotOutcome = 'goal' | 'saved' | 'blocked' | 'missed' | 'post' | string;

export type XgstatsShot = {
  x: number;
  y: number;
  outcome: XgstatsShotOutcome;
  situation: string | null;
  body: string | null;
  season: string | null;
  club: string | null;
  league: string | null;
  box: 'inside' | 'outside' | string | null;
  xg: number | null;
  title: string | null;
  /** Parsed from title ("vs Arsenal"). */
  opponent: string | null;
};

export type SoccerShotZoneId = 'sixYard' | 'penalty' | 'outside';

export type SoccerShotZoneStat = {
  zone: SoccerShotZoneId;
  label: string;
  attempts: number;
  sot: number;
  goals: number;
  xgSum: number;
  share: number;
};

export type SoccerShotOutcomeFilter = 'all' | 'sot' | 'goals';

export type SoccerShotChartPoint = {
  x: number;
  y: number;
  outcome: XgstatsShotOutcome;
  xg: number | null;
  box: string | null;
  situation: string | null;
  body: string | null;
  season: string | null;
  opponent: string | null;
  zone: SoccerShotZoneId;
};

export type SoccerShotChartPlayerPayload = {
  success: true;
  mode: 'player';
  playerName: string;
  teamName: string | null;
  leagueSlug: string | null;
  xgstatsPlayerId: string | null;
  xgstatsUrl: string | null;
  shotCount: number;
  points: SoccerShotChartPoint[];
  zones: SoccerShotZoneStat[];
  seasons: string[];
  empty?: boolean;
  message?: string;
};

export type SoccerShotZoneRank = SoccerShotZoneStat & {
  /** 1 = toughest in league for this zone (fewest shots allowed). */
  rank: number | null;
  teamsCompared: number;
  goalsPct: number;
};

export type SoccerShotSituationRank = {
  type: string;
  label: string;
  attempts: number;
  rank: number | null;
  teamsCompared: number;
  leagueAvg?: number | null;
};

export type SoccerShotChartDefensePayload = {
  success: true;
  mode: 'defense';
  team: string;
  leagueSlug: string | null;
  shotCount: number;
  shooterCount: number;
  /** Clubs ranked in this league corpus (e.g. ~20 for PL). */
  teamsCompared: number;
  points: SoccerShotChartPoint[];
  zones: SoccerShotZoneStat[];
  /** League ranks by zone — same idea as NBA Opp Def (#1 = toughest). */
  ranks: SoccerShotZoneRank[];
  /** League ranks by shot situation (open play, fast break, …). */
  situationRanks?: SoccerShotSituationRank[];
  seasons: string[];
  empty?: boolean;
  message?: string;
};
