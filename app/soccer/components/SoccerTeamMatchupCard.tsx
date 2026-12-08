'use client';

import { useEffect, useMemo, useState } from 'react';
import { currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';
import {
  SOCCER_STE_CARD_STAT_KEYS,
  SOCCER_STE_STAT_LABELS,
  resolveSoccerSteTeamCode,
  soccerSteMatchupSideLabels,
  type SoccerSteStatsPayload,
} from '@/lib/soccer/teamSteStatsShared';

const SEASON_WINDOW = 0;

export interface SoccerTeamMatchupCardProps {
  isDark?: boolean;
  teamName?: string | null;
  opponentName?: string | null;
  /** Selected team's domestic league (offense / "scores"). */
  leagueId?: number | null;
  /** Opponent's domestic league (defense / "concedes"). Defaults to leagueId. */
  opponentLeagueId?: number | null;
  seasonYear?: number | null;
  resolveTeamLogo?: (teamName: string) => string | null;
}

async function fetchStePayload(
  leagueId: number,
  year: number,
  windowN: number
): Promise<SoccerSteStatsPayload> {
  const res = await fetch(
    `/api/soccer/af/team-ste-stats?leagueId=${leagueId}&year=${year}&window=${windowN}`,
    { cache: 'default' }
  );
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error || 'Failed to load team matchup');
  return json as SoccerSteStatsPayload;
}

/**
 * Team Matchup — selected team offense vs opponent allowed (defense).
 * Works across domestics: Atletico (La Liga scores) vs PSV (Eredivisie concedes).
 */
export default function SoccerTeamMatchupCard({
  isDark = false,
  teamName = null,
  opponentName = null,
  leagueId = null,
  opponentLeagueId = null,
  seasonYear = null,
  resolveTeamLogo,
}: SoccerTeamMatchupCardProps) {
  const matchupSeasonYear = seasonYear ?? currentSoccerClubSeasonYear();
  const teamLeagueId = leagueId != null && leagueId > 0 ? leagueId : null;
  const oppLeagueId =
    opponentLeagueId != null && opponentLeagueId > 0 ? opponentLeagueId : teamLeagueId;
  const crossLeague =
    teamLeagueId != null && oppLeagueId != null && teamLeagueId !== oppLeagueId;

  const windows = useMemo(
    () =>
      [
        { id: 5, label: 'L5' },
        { id: 10, label: 'L10' },
        { id: SEASON_WINDOW, label: String(matchupSeasonYear) },
      ] as const,
    [matchupSeasonYear]
  );

  const [windowN, setWindowN] = useState<number>(SEASON_WINDOW);
  const [teamPayload, setTeamPayload] = useState<SoccerSteStatsPayload | null>(null);
  const [oppPayload, setOppPayload] = useState<SoccerSteStatsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!teamLeagueId || !oppLeagueId) {
      setTeamPayload(null);
      setOppPayload(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        if (teamLeagueId === oppLeagueId) {
          const payload = await fetchStePayload(teamLeagueId, matchupSeasonYear, windowN);
          if (cancelled) return;
          setTeamPayload(payload);
          setOppPayload(payload);
          return;
        }
        const [teamSte, oppSte] = await Promise.all([
          fetchStePayload(teamLeagueId, matchupSeasonYear, windowN),
          fetchStePayload(oppLeagueId, matchupSeasonYear, windowN),
        ]);
        if (cancelled) return;
        setTeamPayload(teamSte);
        setOppPayload(oppSte);
      } catch (err) {
        if (cancelled) return;
        setTeamPayload(null);
        setOppPayload(null);
        setError(err instanceof Error ? err.message : 'Failed to load team matchup');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [windowN, teamLeagueId, oppLeagueId, matchupSeasonYear]);

  const teamCode = useMemo(
    () => resolveSoccerSteTeamCode(teamName, teamPayload),
    [teamName, teamPayload]
  );
  const oppCode = useMemo(
    () => resolveSoccerSteTeamCode(opponentName, oppPayload),
    [opponentName, oppPayload]
  );

  const teamLabel =
    (teamCode && teamPayload?.names?.[teamCode]) || teamName || 'Selected team';
  const opponentLabel =
    (oppCode && oppPayload?.names?.[oppCode]) || opponentName || 'Opponent';
  const teamAbbr = (teamLabel || '').slice(0, 3).toUpperCase();
  const oppAbbr = (opponentLabel || '').slice(0, 3).toUpperCase();

  const teamLogo = teamName ? resolveTeamLogo?.(teamName) ?? null : null;
  const oppLogo = opponentName ? resolveTeamLogo?.(opponentName) ?? null : null;

  const attackRankedSize = teamPayload
    ? Math.max(teamPayload.teamCount || 0, 10)
    : 10;
  const defenseRankedSize = oppPayload
    ? Math.max(oppPayload.teamCount || 0, 10)
    : 10;

  const rows = useMemo(() => {
    if (!teamPayload?.forMetrics || !oppPayload?.metrics) return [];
    return SOCCER_STE_CARD_STAT_KEYS.map((key) => {
      const forEntry = teamPayload.forMetrics[key];
      const allowedEntry = oppPayload.metrics[key];
      const sideLabels = soccerSteMatchupSideLabels(key);
      return {
        key,
        label: SOCCER_STE_STAT_LABELS[key],
        teamSideLabel: sideLabels.team,
        opponentSideLabel: sideLabels.opponent,
        attackValue: teamCode ? forEntry?.values[teamCode] ?? null : null,
        attackRank: teamCode ? forEntry?.ranks[teamCode] ?? null : null,
        defenseValue: oppCode ? allowedEntry?.values[oppCode] ?? null : null,
        defenseRank: oppCode ? allowedEntry?.ranks[oppCode] ?? null : null,
      };
    });
  }, [teamPayload, oppPayload, teamCode, oppCode]);

  const teamGames = teamCode ? teamPayload?.games?.[teamCode] ?? 0 : 0;
  const oppGames = oppCode ? oppPayload?.games?.[oppCode] ?? 0 : 0;
  const teamTotal = teamCode ? teamPayload?.totalGames?.[teamCode] ?? 0 : 0;
  const oppTotal = oppCode ? oppPayload?.totalGames?.[oppCode] ?? 0 : 0;

  const formatValue = (key: (typeof SOCCER_STE_CARD_STAT_KEYS)[number], value: number | null) => {
    if (value == null || !Number.isFinite(value)) return '—';
    if (key === 'possession_pct') return value.toFixed(1);
    if (key === 'goals') return value.toFixed(2);
    return value.toFixed(1);
  };

  const attackRankPillClass = (rank: number | null) => {
    if (!rank || !Number.isFinite(rank)) {
      return isDark ? 'bg-gray-800 text-gray-500' : 'bg-gray-200 text-gray-500';
    }
    const third = attackRankedSize / 3;
    if (rank <= third) return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
    if (rank <= third * 2) return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    return 'bg-rose-500/15 text-rose-600 dark:text-rose-400';
  };

  const defenseRankPillClass = (rank: number | null) => {
    if (!rank || !Number.isFinite(rank)) {
      return isDark ? 'bg-gray-800 text-gray-500' : 'bg-gray-200 text-gray-500';
    }
    const third = defenseRankedSize / 3;
    if (rank <= third) return 'bg-rose-500/15 text-rose-600 dark:text-rose-400';
    if (rank <= third * 2) return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
  };

  const attackRankBarColor = (rank: number | null) => {
    if (!rank || !Number.isFinite(rank)) return isDark ? '#4b5563' : '#9ca3af';
    const third = attackRankedSize / 3;
    if (rank <= third) return '#16a34a';
    if (rank <= third * 2) return '#f59e0b';
    return '#e11d48';
  };

  const defenseRankBarColor = (rank: number | null) => {
    if (!rank || !Number.isFinite(rank)) return isDark ? '#4b5563' : '#9ca3af';
    const third = defenseRankedSize / 3;
    if (rank <= third) return '#e11d48';
    if (rank <= third * 2) return '#f59e0b';
    return '#16a34a';
  };

  const attackBarPct = (rank: number | null) => {
    if (!rank || !Number.isFinite(rank)) return 0;
    return Math.max(6, ((attackRankedSize + 1 - rank) / attackRankedSize) * 100);
  };

  const defenseBarPct = (rank: number | null) => {
    if (!rank || !Number.isFinite(rank)) return 0;
    return Math.max(6, (rank / defenseRankedSize) * 100);
  };

  const hasTeams = Boolean(teamCode && oppCode);
  const noData =
    Boolean(teamPayload && oppPayload) &&
    hasTeams &&
    rows.every((r) => r.attackValue == null && r.defenseValue == null);

  const crossLeagueNote =
    crossLeague && teamPayload && oppPayload
      ? `${teamPayload.leagueName || 'Team'} offense · ${oppPayload.leagueName || 'Opponent'} defense`
      : null;

  return (
    <div className="w-full min-w-0 flex flex-col px-1.5 py-1">
      <div className="flex items-center justify-between gap-2 mb-2 flex-shrink-0">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Team Matchup</h3>
        <div
          className={`flex rounded-lg border overflow-hidden ${
            isDark ? 'border-gray-600' : 'border-gray-300'
          }`}
        >
          {windows.map((option) => {
            const isSeasonOption = option.id === SEASON_WINDOW;
            const minTotal = Math.min(teamTotal || 0, oppTotal || 0);
            const disabled = !isSeasonOption && minTotal > 0 && minTotal < option.id;
            const active = windowN === option.id;
            return (
              <button
                key={option.id}
                type="button"
                disabled={disabled}
                onClick={() => setWindowN(option.id)}
                className={`px-2.5 py-1 text-xs font-medium transition-colors touch-manipulation ${
                  active
                    ? 'bg-purple-600 text-white'
                    : disabled
                      ? isDark
                        ? 'bg-[#0a1929] text-gray-700 cursor-not-allowed'
                        : 'bg-gray-100 text-gray-300 cursor-not-allowed'
                      : isDark
                        ? 'bg-[#0a1929] text-gray-400 hover:text-gray-200'
                        : 'bg-gray-100 text-gray-600 hover:text-gray-900'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mb-2 flex flex-shrink-0 flex-col gap-1">
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 flex-shrink-0 rounded-full ${
              isDark ? 'bg-cyan-400' : 'bg-cyan-500'
            } animate-pulse`}
          />
          <h4
            className={`truncate text-sm font-bold uppercase tracking-wider ${
              isDark ? 'text-white' : 'text-slate-900'
            }`}
          >
            {teamLabel}{' '}
            <span className={isDark ? 'text-gray-500' : 'text-gray-400'}>vs</span> {opponentLabel}
          </h4>
        </div>
        {crossLeagueNote ? (
          <p className={`pl-4 text-[10px] font-medium ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
            {crossLeagueNote}
          </p>
        ) : null}
      </div>

      <div className="pr-0.5">
        {!teamName ? (
          <div className={`text-sm py-4 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            Select a team to see the matchup.
          </div>
        ) : !teamLeagueId || !oppLeagueId ? (
          <div className={`text-sm py-4 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            League not available for this club yet.
          </div>
        ) : loading && !teamPayload ? (
          <div className="space-y-2">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className={`h-12 w-full rounded-lg animate-pulse ${
                  isDark ? 'bg-gray-800' : 'bg-gray-200'
                }`}
              />
            ))}
          </div>
        ) : error ? (
          <div className="text-sm text-red-600 dark:text-red-400 py-4">{error}</div>
        ) : !hasTeams ? (
          <div className={`text-sm py-4 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            Pick an opponent to compare.
          </div>
        ) : noData ? (
          <div className={`text-sm py-4 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            No data available yet.
          </div>
        ) : (
          <div className="space-y-2">
            <div
              className={`flex items-center justify-center gap-2 text-[10px] font-medium ${
                isDark ? 'text-gray-500' : 'text-gray-400'
              }`}
            >
              <span className="tabular-nums">
                <span className="font-bold uppercase">{teamAbbr}</span> {teamGames || teamTotal}{' '}
                games
              </span>
              <span className="opacity-40">·</span>
              <span className="tabular-nums">
                <span className="font-bold uppercase">{oppAbbr}</span> {oppGames || oppTotal} games
              </span>
            </div>

            {rows.map((row) => {
              const teamPct = attackBarPct(row.attackRank);
              const oppPct = defenseBarPct(row.defenseRank);
              return (
                <div
                  key={row.key}
                  className={`rounded-xl border px-2.5 py-2 transition-colors ${
                    isDark
                      ? 'border-gray-700/60 bg-white/[0.02] hover:border-gray-600'
                      : 'border-gray-200 bg-gray-50/70 hover:border-gray-300'
                  }`}
                >
                  <div
                    className={`mb-1.5 text-center text-[10px] font-bold uppercase tracking-wider ${
                      isDark ? 'text-gray-300' : 'text-gray-600'
                    }`}
                  >
                    {row.label}
                  </div>

                  <div className="mb-1 flex items-center gap-1.5">
                    {teamLogo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={teamLogo}
                        alt={teamLabel}
                        className="h-3.5 w-3.5 flex-shrink-0 rounded-full object-contain ring-1 ring-black/10"
                      />
                    ) : (
                      <span
                        className={`flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-full text-[6px] font-bold ${
                          isDark ? 'bg-gray-700 text-gray-300' : 'bg-gray-300 text-gray-700'
                        }`}
                      >
                        {teamAbbr.slice(0, 1)}
                      </span>
                    )}
                    <div className="w-[52px] flex-shrink-0 leading-tight">
                      <div
                        className={`text-[10px] font-bold uppercase ${
                          isDark ? 'text-gray-200' : 'text-gray-700'
                        }`}
                      >
                        {teamAbbr}
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          isDark ? 'text-gray-300' : 'text-gray-600'
                        }`}
                      >
                        {row.teamSideLabel}
                      </div>
                    </div>
                    <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-gray-200/70 dark:bg-gray-800">
                      <div
                        className="absolute inset-y-0 left-0 rounded-full"
                        style={{
                          width: `${teamPct}%`,
                          backgroundColor: attackRankBarColor(row.attackRank),
                        }}
                      />
                    </div>
                    <span className="w-10 flex-shrink-0 text-right text-xs font-bold tabular-nums text-gray-900 dark:text-white">
                      {formatValue(row.key, row.attackValue)}
                    </span>
                    {row.attackRank ? (
                      <span
                        className={`w-7 flex-shrink-0 rounded-md px-1 py-0.5 text-center text-[9px] font-bold tabular-nums ${attackRankPillClass(row.attackRank)}`}
                      >
                        #{row.attackRank}
                      </span>
                    ) : (
                      <span className="w-7 flex-shrink-0" />
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {oppLogo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={oppLogo}
                        alt={opponentLabel}
                        className="h-3.5 w-3.5 flex-shrink-0 rounded-full object-contain ring-1 ring-black/10"
                      />
                    ) : (
                      <span
                        className={`flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-full text-[6px] font-bold ${
                          isDark ? 'bg-gray-700 text-gray-300' : 'bg-gray-300 text-gray-700'
                        }`}
                      >
                        {oppAbbr.slice(0, 1)}
                      </span>
                    )}
                    <div className="w-[52px] flex-shrink-0 leading-tight">
                      <div
                        className={`text-[10px] font-bold uppercase ${
                          isDark ? 'text-gray-200' : 'text-gray-700'
                        }`}
                      >
                        {oppAbbr}
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          isDark ? 'text-gray-300' : 'text-gray-600'
                        }`}
                      >
                        {row.opponentSideLabel}
                      </div>
                    </div>
                    <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-gray-200/70 dark:bg-gray-800">
                      <div
                        className="absolute inset-y-0 left-0 rounded-full"
                        style={{
                          width: `${oppPct}%`,
                          backgroundColor: defenseRankBarColor(row.defenseRank),
                        }}
                      />
                    </div>
                    <span className="w-10 flex-shrink-0 text-right text-xs font-bold tabular-nums text-gray-900 dark:text-white">
                      {formatValue(row.key, row.defenseValue)}
                    </span>
                    {row.defenseRank ? (
                      <span
                        className={`w-7 flex-shrink-0 rounded-md px-1 py-0.5 text-center text-[9px] font-bold tabular-nums ${defenseRankPillClass(row.defenseRank)}`}
                      >
                        #{row.defenseRank}
                      </span>
                    ) : (
                      <span className="w-7 flex-shrink-0" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
