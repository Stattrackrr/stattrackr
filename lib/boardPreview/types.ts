/** Shared shapes for the plan page's "top prop today" and mini player dashboard. Client + server safe. */

export const BOARD_PREVIEW_SPORTS = ['nba', 'nbl', 'afl', 'soccer', 'atp', 'wta'] as const;
export type BoardPreviewSport = (typeof BOARD_PREVIEW_SPORTS)[number];

/** One game in a player's recent form, oldest first. */
export type RecentGame = {
  date: string | null;
  opponent: string;
  value: number;
  /** The sport's key stat that game (usage %, CBA %, match rating, hold %). */
  advanced?: number | null;
  /** Weight for averaging `advanced` (tennis: service games played). Default 1. */
  advancedWeight?: number | null;
};

/** The sport's own key stat, averaged over the charted games. */
export type BoardKeyStat = { label: string; value: number; suffix: '%' | '' };

/** Which key stat each sport shows. */
export const KEY_STAT_LABEL: Record<BoardPreviewSport, { label: string; suffix: '%' | '' }> = {
  nba: { label: 'Usage', suffix: '%' },
  nbl: { label: 'Usage', suffix: '%' },
  afl: { label: 'CBA %', suffix: '%' },
  soccer: { label: 'Rating', suffix: '' },
  atp: { label: 'Hold %', suffix: '%' },
  wta: { label: 'Hold %', suffix: '%' },
};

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
  /** The sport's key stat over the charted games; null when the logs don't have it. */
  keyStat: BoardKeyStat | null;
  /** True when the prop is for an upcoming game; false = the most recent slate (no games today). */
  upcoming: boolean;
  /** Last up-to-10 games for the stat, oldest first. Empty when logs are unavailable. */
  games: RecentGame[];
};

export type BoardPreviewPayload = { generatedAt: string; props: BoardTopProp[] };
