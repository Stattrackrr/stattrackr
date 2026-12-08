/**
 * Prebuilt soccer props-page list. User paths read this only.
 * Oddsnet cron refresh writes it (Redis-only, same as NBL/NBA).
 */

import sharedCache from '@/lib/sharedCache';
import type { CombinedAflGame, CombinedPlayerProp } from '@/lib/combinedPropsSnapshotTypes';

/** Bump when list row shape changes (logos, position fields, …). */
export const SOCCER_LIST_SCHEMA = 10;
export const SOCCER_LIST_CACHE_KEY = 'soccer_player_props_list_v7';
export const SOCCER_LIST_CACHE_TTL_SECONDS = 8 * 60 * 60;
const SOCCER_LIST_LAST_GOOD_KEY = 'soccer_player_props_list_last_good_v7';
const SOCCER_LIST_LAST_GOOD_TTL_SECONDS = 7 * 24 * 60 * 60;
const SOCCER_LIST_CACHE_READ_KEYS = [SOCCER_LIST_CACHE_KEY, SOCCER_LIST_LAST_GOOD_KEY] as const;

export type SoccerListCachePayload = {
  success?: boolean;
  listSchema?: number;
  data?: CombinedPlayerProp[];
  games?: CombinedAflGame[];
  propsCount?: number;
  gamesCount?: number;
  lastUpdated?: string | null;
  nextUpdate?: string | null;
  ingestMessage?: string | null;
  noSoccerOdds?: boolean;
};

export async function readSoccerPlayerPropsListCache(): Promise<SoccerListCachePayload | null> {
  for (const key of SOCCER_LIST_CACHE_READ_KEYS) {
    const cached = await sharedCache.getJSON<SoccerListCachePayload>(key);
    if (cached && Array.isArray(cached.data) && cached.data.length > 0) return cached;
  }
  return null;
}

export async function writeSoccerPlayerPropsListCache(payload: {
  data: unknown[];
  [key: string]: unknown;
}): Promise<void> {
  if (!Array.isArray(payload.data) || payload.data.length === 0) return;
  await sharedCache.setJSONMany([
    { key: SOCCER_LIST_CACHE_KEY, value: payload, ttlSeconds: SOCCER_LIST_CACHE_TTL_SECONDS },
    { key: SOCCER_LIST_LAST_GOOD_KEY, value: payload, ttlSeconds: SOCCER_LIST_LAST_GOOD_TTL_SECONDS },
  ]);
}
