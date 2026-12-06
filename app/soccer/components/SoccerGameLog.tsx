'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import type { PlayerMatchStats } from '@/lib/soccerPlayerStatsScrape';
import { readPlayerMatchStatNumber } from '@/lib/soccerStatKeyAliases';

const GAMES_PER_PAGE = 10;

function toNum(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = parseFloat(v.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function formatDate(kickoffUnix: number | null | undefined): string {
  if (kickoffUnix == null || !Number.isFinite(kickoffUnix)) return '—';
  const d = new Date(kickoffUnix * 1000);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

function formatStat(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return digits > 0 ? v.toFixed(digits) : String(Math.round(v));
}

function teamAbbrev(teamName: string | null | undefined): string {
  const name = String(teamName || '').trim();
  if (!name) return '—';
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const initials = parts
      .filter((p) => !/^(fc|cf|sc|afc|united|city|town)$/i.test(p))
      .slice(0, 3)
      .map((p) => p[0])
      .join('')
      .toUpperCase();
    if (initials.length >= 2) return initials.slice(0, 3);
  }
  return name.slice(0, 3).toUpperCase();
}

function readStat(match: PlayerMatchStats, key: string): number | null {
  return toNum(readPlayerMatchStatNumber(match.categories, key));
}

function TeamCell({
  name,
  logoUrl,
}: {
  name: string;
  logoUrl: string | null;
}) {
  const abbr = teamAbbrev(name);
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoUrl} alt="" className="w-4 h-4 object-contain flex-shrink-0" />
      ) : null}
      <span className="truncate">{abbr}</span>
    </span>
  );
}

function resultTone(result: PlayerMatchStats['result'], isDark: boolean): string {
  if (result === 'W') return isDark ? 'text-emerald-300' : 'text-emerald-700';
  if (result === 'L') return isDark ? 'text-red-300' : 'text-red-700';
  return isDark ? 'text-gray-300' : 'text-gray-600';
}

const COLUMNS: Array<{ key: string; label: string; align: 'left' | 'center' }> = [
  { key: 'date', label: 'DATE', align: 'left' },
  { key: 'tm', label: 'TM', align: 'left' },
  { key: 'opp', label: 'OPP', align: 'left' },
  { key: 'res', label: 'RES', align: 'center' },
  { key: 'min', label: 'MIN', align: 'center' },
  { key: 'g', label: 'G', align: 'center' },
  { key: 'a', label: 'A', align: 'center' },
  { key: 'sh', label: 'SH', align: 'center' },
  { key: 'sot', label: 'SOT', align: 'center' },
  { key: 'key', label: 'KEY', align: 'center' },
  { key: 'pas', label: 'PAS', align: 'center' },
  { key: 'tkl', label: 'TKL', align: 'center' },
  { key: 'int', label: 'INT', align: 'center' },
  { key: 'drb', label: 'DRB', align: 'center' },
  { key: 'fc', label: 'FC', align: 'center' },
  { key: 'fs', label: 'FS', align: 'center' },
  { key: 'yc', label: 'YC', align: 'center' },
  { key: 'rtg', label: 'RTG', align: 'center' },
];

export const SoccerGameLog = memo(function SoccerGameLog({
  matches,
  isDark,
  selectedPlayer = null,
  isLoading = false,
  teamName = null,
  teamLogo = null,
}: {
  matches: PlayerMatchStats[];
  isDark: boolean;
  selectedPlayer?: { name?: string } | null;
  isLoading?: boolean;
  teamName?: string | null;
  teamLogo?: string | null;
}) {
  const [currentPage, setCurrentPage] = useState(0);

  useEffect(() => {
    setCurrentPage(0);
  }, [selectedPlayer?.name, matches]);

  const displayGames = useMemo(() => {
    const rows = [...(matches || [])].filter((g) => (readStat(g, 'minutes_played') ?? 0) > 0);
    rows.sort((a, b) => (b.kickoffUnix ?? 0) - (a.kickoffUnix ?? 0));
    return rows.slice(0, 50);
  }, [matches]);

  const totalGames = displayGames.length;
  const totalPages = Math.max(1, Math.ceil(totalGames / GAMES_PER_PAGE));
  const startIndex = currentPage * GAMES_PER_PAGE;
  const endIndex = Math.min(startIndex + GAMES_PER_PAGE, totalGames);
  const currentGames = displayGames.slice(startIndex, endIndex);
  const canGoPrevious = currentPage > 0;
  const canGoNext = currentPage < totalPages - 1 && totalGames > 0;
  const rangeStart = totalGames ? startIndex + 1 : 0;
  const rangeEnd = totalGames ? endIndex : 0;

  const shellClass =
    'bg-white dark:bg-[#0a1929] rounded-lg shadow-sm p-2 xl:p-3 pb-4 xl:pb-5 border border-gray-200 dark:border-gray-700';

  if (!selectedPlayer) {
    return (
      <div className={shellClass}>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Game Log</h3>
        <div className="flex items-center justify-center py-6">
          <div className="text-center text-gray-500 dark:text-gray-400 text-sm">
            Select a player to view their recent game logs
          </div>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className={shellClass}>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Game Log</h3>
        <div className="overflow-x-auto">
          <div className="min-w-full animate-pulse">
            <div className={`${isDark ? 'bg-[#0a1929]' : 'bg-slate-100'} h-10 mb-2 rounded`} />
            {[...Array(5)].map((_, idx) => (
              <div
                key={idx}
                className={`${isDark ? 'border-slate-700' : 'border-slate-200'} border-b h-12 mb-1`}
              >
                <div className="flex gap-2 h-full items-center px-2">
                  <div className={`h-4 ${isDark ? 'bg-gray-700' : 'bg-gray-200'} rounded flex-1`} />
                  <div className={`h-4 ${isDark ? 'bg-gray-700' : 'bg-gray-200'} rounded w-12`} />
                  <div className={`h-4 ${isDark ? 'bg-gray-700' : 'bg-gray-200'} rounded w-12`} />
                  <div className={`h-4 ${isDark ? 'bg-gray-700' : 'bg-gray-200'} rounded w-12`} />
                  <div className={`h-4 ${isDark ? 'bg-gray-700' : 'bg-gray-200'} rounded w-12`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!displayGames.length) {
    return (
      <div className={shellClass}>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Game Log</h3>
        <div className="flex items-center justify-center py-6">
          <div className="text-center text-gray-500 dark:text-gray-400 text-sm">
            No game logs found for this player
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={shellClass}>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Game Log</h3>
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray-600 dark:text-gray-400">
            Games {rangeStart}-{rangeEnd} of {totalGames}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => p - 1)}
              disabled={!canGoPrevious}
              className={`p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors ${
                !canGoPrevious ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              }`}
              aria-label="Previous page"
            >
              <svg className="w-4 h-4 text-gray-600 dark:text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => setCurrentPage((p) => p + 1)}
              disabled={!canGoNext}
              className={`p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors ${
                !canGoNext ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              }`}
              aria-label="Next page"
            >
              <svg className="w-4 h-4 text-gray-600 dark:text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead>
            <tr className={isDark ? 'bg-[#0a1929]' : 'bg-slate-100'}>
              {COLUMNS.map((col) => (
                <th
                  key={col.key}
                  className={`py-2 px-2 font-semibold text-gray-700 dark:text-gray-300 ${
                    col.align === 'left' ? 'text-left' : 'text-center'
                  }`}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {currentGames.map((game, index) => {
              const ha = game.venue === 'HOME' ? 'vs' : '@';
              const minutes = readStat(game, 'minutes_played');
              const goals = readStat(game, 'goals');
              const assists = readStat(game, 'assists');
              const shots = readStat(game, 'total_shots');
              const sot = readStat(game, 'shots_on_target');
              const keyPasses = readStat(game, 'key_passes');
              const passes = readStat(game, 'accurate_passes');
              const tackles = readStat(game, 'tackles_won');
              const ints = readStat(game, 'interceptions');
              const dribbles = readStat(game, 'successful_dribbles');
              const fc = readStat(game, 'fouls_committed');
              const fs = readStat(game, 'fouls_suffered');
              const yc = readStat(game, 'yellow_cards');
              const rating = readStat(game, 'rating');
              return (
                <tr
                  key={`${game.matchId}-${game.kickoffUnix ?? index}`}
                  className={`border-b ${isDark ? 'border-slate-700' : 'border-slate-200'}`}
                >
                  <td className="py-2 px-2 text-gray-900 dark:text-gray-100 whitespace-nowrap">
                    {formatDate(game.kickoffUnix)}
                  </td>
                  <td className="py-2 px-2 text-gray-900 dark:text-gray-100">
                    <TeamCell name={teamName || '—'} logoUrl={teamLogo} />
                  </td>
                  <td className="py-2 px-2 text-gray-900 dark:text-gray-100">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="text-gray-500 dark:text-gray-400">{ha}</span>
                      <TeamCell name={game.opponent} logoUrl={game.opponentLogoUrl ?? null} />
                    </span>
                  </td>
                  <td className={`py-2 px-2 text-center font-semibold ${resultTone(game.result, isDark)}`}>
                    <span title={game.scoreline}>{game.result}</span>
                  </td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(minutes)}</td>
                  <td className="py-2 px-2 text-center font-semibold text-gray-900 dark:text-white">
                    {formatStat(goals)}
                  </td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(assists)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(shots)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(sot)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(keyPasses)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(passes)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(tackles)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(ints)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(dribbles)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(fc)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(fs)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(yc)}</td>
                  <td className="py-2 px-2 text-center text-gray-900 dark:text-gray-100">{formatStat(rating, 1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
});

export default SoccerGameLog;
