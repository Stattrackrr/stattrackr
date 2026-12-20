/** Shared shapes for the plan page's "top prop today" and mini player dashboard. Client + server safe. */

export const BOARD_PREVIEW_SPORTS = ['nba', 'nbl', 'afl', 'soccer', 'atp', 'wta'] as const;
export type BoardPreviewSport = (typeof BOARD_PREVIEW_SPORTS)[number];

/** One game in a player's recent form, oldest first. */
export type RecentGame = { date: string | null; opponent: string; value: number; /** Usage % (0-100) that game, basketball only. */ usage?: number | null };

export type BoardTopProp = {
  sport: BoardPreviewSport;
  playerName: string;
  team: string;
  opponent: string;
  /** Market label, e.g. "Points", "Shots on target". */
  market: string;
  line: number;
  /** Decimal over price, e.g. 1.87. */
  overPrice: number | null;
  bookmaker: string | null;
  gameDate: string | null;
  headshotUrl: string | null;
  last10: { hits: number; total: number } | null;
  last5: { hits: number; total: number } | null;
  seasonAvg: number | null;
  last10Avg: number | null;
  /** Opponent rank vs this stat (1 = toughest … fieldSize = softest), when known. */
  opponentRank: number | null;
  opponentFieldSize: number | null;
  /** Average usage % over the charted games (NBA / NBL); null where the sport has none. */
  usage: number | null;
  /** True when the prop is for an upcoming game; false = the most recent slate (no games today). */
  upcoming: boolean;
  /** Last up-to-10 games for the stat, oldest first. Empty when logs are unavailable. */
  games: RecentGame[];
};

export type BoardPreviewPayload = { generatedAt: string; props: BoardTopProp[] };
