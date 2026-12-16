/**
 * Single tennis props paint exit: strip junk → merge books by identity → one row per market.
 * Call at every API / combined / client boundary so duplicates cannot survive a skip path.
 */

import { aggregateTennisPropsForPaint, type TennisPaintBookmakerLine } from '@/lib/tennis/aggregatePropsForPaint';
import { stripJunkTennisPlayerGameRows } from '@/lib/tennis/playerPropsListCache';
import { collapseTennisRowsToPrimaryMarketLine } from '@/lib/tennis/propsMarketCollapse';

type TennisFinalizeRow = {
  playerName?: string | null;
  playerId?: string | null;
  gameId?: string | null;
  statType?: string | null;
  line?: number | null;
  opponent?: string | null;
  team?: string | null;
  playerTeam?: string | null;
  homeTeamCode?: string | null;
  bookmaker?: string | null;
  overOdds?: string | null;
  underOdds?: string | null;
  gameDate?: string | null;
  commenceTime?: string | null;
  bookmakerLines?: TennisPaintBookmakerLine[] | Array<{
    bookmaker?: string | null;
    line?: number | null;
    overOdds?: string | null;
    underOdds?: string | null;
  }> | null;
};

export function finalizeTennisPropsForPaint<T extends TennisFinalizeRow>(rows: T[]): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  return collapseTennisRowsToPrimaryMarketLine(
    aggregateTennisPropsForPaint(stripJunkTennisPlayerGameRows(rows))
  ) as T[];
}
