/**
 * Stable merge keys for secondary props sports (tennis / AFL / soccer / NBL).
 * Prefer stable ids over raw display names so the same player cannot paint twice.
 */

import { tennisPaintRowKey } from '@/lib/tennis/aggregatePropsForPaint';

export type SecondaryPropMergeRow = {
  playerId?: string | number | null;
  playerName?: string | null;
  gameId?: string | null;
  homeTeam?: string | null;
  awayTeam?: string | null;
  opponent?: string | null;
  statType?: string | null;
  line?: number | null;
  sportSource?: string | null;
};

function normalizePersonName(name: string | null | undefined): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isTennisSport(sport: string | null | undefined): boolean {
  const s = String(sport || '').toLowerCase();
  return s === 'tennis' || s === 'atp' || s === 'wta' || s === 'challenger';
}

/**
 * Key used when folding per-book rows into one paint row.
 * Tennis uses identity keys; other sports prefer playerId then normalized name.
 */
export function secondaryPropMergeKey(
  row: SecondaryPropMergeRow,
  sport?: string | null
): string {
  const inferred = sport || row.sportSource || '';
  if (isTennisSport(inferred)) {
    return tennisPaintRowKey(row);
  }
  const id = String(row.playerId ?? '').trim();
  const who = id || normalizePersonName(row.playerName);
  const game =
    String(row.gameId || '').trim() ||
    `${normalizePersonName(row.homeTeam)}|${normalizePersonName(row.awayTeam)}|${normalizePersonName(row.opponent)}`;
  return `${who}|${game}|${String(row.statType || '').trim().toLowerCase()}|${row.line ?? ''}`;
}
