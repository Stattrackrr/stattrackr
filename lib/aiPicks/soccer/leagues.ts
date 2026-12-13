/** Batch-gated leagues for soccer shots/SOT shadow. */

export const SOCCER_SHADOW_LEAGUE_KEYS = [
  'epl',
  'la-liga',
  'serie-a',
  'bundesliga',
  'ligue-1',
  'championship',
] as const;

export type SoccerShadowLeagueKey = (typeof SOCCER_SHADOW_LEAGUE_KEYS)[number];

/** Batch 1 — enable only after Step 1 greens history/odds/match/grade. */
export const SOCCER_SHADOW_BATCH1: readonly SoccerShadowLeagueKey[] = ['epl', 'la-liga'];

export const SOCCER_SHADOW_BATCH2: readonly SoccerShadowLeagueKey[] = ['serie-a', 'bundesliga', 'ligue-1'];

export const SOCCER_SHADOW_BATCH3: readonly SoccerShadowLeagueKey[] = ['championship'];

export const SOCCER_SHOT_MARKETS = ['total_shots', 'shots_on_target'] as const;
export type SoccerShotMarket = (typeof SOCCER_SHOT_MARKETS)[number];

export function isSoccerShotMarket(market: string): market is SoccerShotMarket {
  return (SOCCER_SHOT_MARKETS as readonly string[]).includes(market);
}

export function isSoccerShadowLeagueKey(key: string): key is SoccerShadowLeagueKey {
  return (SOCCER_SHADOW_LEAGUE_KEYS as readonly string[]).includes(key as SoccerShadowLeagueKey);
}
