'use client';

import { useEffect, useMemo, useState } from 'react';
import { fetchJsonDeduped } from '@/lib/clientFetchDedupe';

const TABLE_VIEWS = ['League', 'Home', 'Away'] as const;
type TableView = (typeof TABLE_VIEWS)[number];

type SideStats = {
  played: number;
  win: number;
  draw: number;
  loss: number;
  goals_for: number;
  goals_against: number;
};

type TableRow = {
  pos: number | null;
  team: string;
  teamId?: number;
  teamLogo?: string | null;
  played: number;
  win: number;
  draw: number;
  loss: number;
  goals_for: number;
  goals_against: number;
  goal_diff: number;
  points: number;
  home?: SideStats;
  away?: SideStats;
};

type TableData = {
  year: number;
  seasonLabel?: string;
  leagueName?: string;
  teams: TableRow[];
};

function fmtInt(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return String(Math.round(v));
}

function shortTeamName(name: string): string {
  const n = String(name || '').trim();
  if (n.length <= 18) return n;
  const words = n.split(/\s+/);
  return words[words.length - 1] || n;
}

function projectRow(row: TableRow, view: TableView): TableRow {
  if (view === 'League') return row;
  const side = view === 'Home' ? row.home : row.away;
  if (!side) return row;
  const gf = side.goals_for ?? 0;
  const ga = side.goals_against ?? 0;
  return {
    ...row,
    played: side.played,
    win: side.win,
    draw: side.draw,
    loss: side.loss,
    goals_for: gf,
    goals_against: ga,
    goal_diff: gf - ga,
    points: side.win * 3 + side.draw,
  };
}

export function SoccerLeagueTableCard({
  isDark = false,
  leagueId = null,
  season,
  logoByTeam = {},
}: {
  isDark?: boolean;
  leagueId?: number | null;
  season?: number;
  logoByTeam?: Record<string, string>;
}) {
  const [data, setData] = useState<TableData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<TableView>('League');

  useEffect(() => {
    if (leagueId == null) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams({ leagueId: String(leagueId) });
    if (season != null) params.set('season', String(season));
    fetchJsonDeduped<{
      error?: string;
      year?: number;
      seasonLabel?: string;
      leagueName?: string;
      teams?: TableRow[];
    }>(`/api/soccer/af/standings?${params.toString()}`)
      .then((json) => {
        if (cancelled) return;
        if (json?.error && !json.teams?.length) {
          setError(json.error);
          setData(null);
          return;
        }
        setData({
          year: json.year ?? 0,
          seasonLabel: json.seasonLabel,
          leagueName: json.leagueName,
          teams: json.teams ?? [],
        });
        setError(null);
      })
      .catch(() => {
        if (!cancelled) {
          setError('Failed to load league table');
          setData(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [leagueId, season]);

  const teams = useMemo(() => {
    const rows = (data?.teams ?? []).map((row) => projectRow(row, view));
    if (view === 'League') return rows;
    return [...rows]
      .sort(
        (a, b) =>
          b.points - a.points ||
          b.goal_diff - a.goal_diff ||
          b.goals_for - a.goals_for ||
          a.team.localeCompare(b.team)
      )
      .map((row, idx) => ({ ...row, pos: idx + 1 }));
  }, [data?.teams, view]);

  if (leagueId == null) {
    return (
      <div className="flex items-center justify-center min-h-[160px] text-sm text-gray-500 dark:text-gray-400">
        Select a player or team to view the table
      </div>
    );
  }

  if (loading && teams.length === 0) {
    const pulse = isDark ? 'bg-gray-700' : 'bg-gray-200';
    return (
      <div className="w-full min-w-0">
        <div className="flex items-center justify-between mb-2 gap-2">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">League Table</h3>
          <div className={`h-6 w-28 rounded-lg animate-pulse ${pulse}`} />
        </div>
        <div
          className={`rounded-lg border overflow-hidden min-h-[320px] ${
            isDark ? 'border-gray-700 bg-[#0a1929]' : 'border-gray-200 bg-white'
          }`}
        >
          <div className={`h-10 ${isDark ? 'bg-[#0f172a]' : 'bg-gray-100'}`} />
          <div className="p-2 space-y-1.5">
            {Array.from({ length: 10 }, (_, idx) => (
              <div key={idx} className="flex items-center gap-2 px-1 py-1.5">
                <div className={`h-3.5 w-4 rounded animate-pulse ${pulse}`} />
                <div className={`h-3.5 flex-1 rounded animate-pulse ${pulse}`} />
                <div className={`h-3.5 w-6 rounded animate-pulse ${pulse}`} />
                <div className={`h-3.5 w-6 rounded animate-pulse ${pulse}`} />
                <div className={`h-3.5 w-8 rounded animate-pulse ${pulse}`} />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex items-center justify-center min-h-[160px] text-sm text-amber-600 dark:text-amber-400">
        {error ?? 'No data'}
      </div>
    );
  }

  if (!teams.length) {
    return (
      <div className="flex items-center justify-center min-h-[160px] text-sm text-gray-500 dark:text-gray-400">
        No league table data
      </div>
    );
  }

  return (
    <div className="w-full min-w-0">
      <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
          {data.leagueName || 'League Table'}
        </h3>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-gray-300 dark:border-gray-600 overflow-hidden">
            {TABLE_VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  view === v
                    ? 'bg-purple-600 text-white'
                    : isDark
                      ? 'bg-[#0a1929] text-gray-400 hover:text-gray-200'
                      : 'bg-gray-100 text-gray-600 hover:text-gray-900'
                }`}
              >
                {v}
              </button>
            ))}
          </div>
          {data.seasonLabel ? (
            <span className={`text-xs font-medium ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
              {data.seasonLabel}
            </span>
          ) : null}
        </div>
      </div>
      <div
        className={`rounded-lg border overflow-x-hidden overflow-y-auto max-h-[520px] min-h-[320px] pb-3 custom-scrollbar ${
          isDark ? 'border-gray-700 bg-[#0a1929]' : 'border-gray-200 bg-white'
        }`}
      >
        <table className="w-full text-xs min-w-[420px] table-fixed">
          <thead className="sticky top-0 z-10">
            <tr className={`min-h-[40px] ${isDark ? 'bg-[#0f172a] text-gray-300' : 'bg-gray-100 text-gray-700'}`}>
              <th className="px-1.5 py-2.5 text-center align-middle font-semibold w-7">#</th>
              <th className="px-2 py-2.5 text-left align-middle font-semibold">Team</th>
              <th className="px-1 py-2.5 text-center align-middle font-semibold w-7" title="Played">
                P
              </th>
              <th className="px-1 py-2.5 text-center align-middle font-semibold w-7" title="Wins">
                W
              </th>
              <th className="px-1 py-2.5 text-center align-middle font-semibold w-7" title="Draws">
                D
              </th>
              <th className="px-1 py-2.5 text-center align-middle font-semibold w-7" title="Losses">
                L
              </th>
              <th className="px-1 py-2.5 text-center align-middle font-semibold w-8" title="Goals For">
                GF
              </th>
              <th className="px-1 py-2.5 text-center align-middle font-semibold w-8" title="Goals Against">
                GA
              </th>
              <th className="px-1 py-2.5 text-center align-middle font-semibold w-8" title="Goal Difference">
                GD
              </th>
              <th className="px-1.5 py-2.5 text-center align-middle font-semibold w-8" title="Points">
                Pts
              </th>
            </tr>
          </thead>
          <tbody>
            {teams.map((row, idx) => {
              const logo =
                row.teamLogo ||
                logoByTeam[row.team] ||
                (row.teamId != null ? logoByTeam[String(row.teamId)] : undefined) ||
                null;
              return (
                <tr
                  key={`${row.team}-${row.pos}`}
                  className={`h-9 ${
                    idx % 2 === 0
                      ? isDark
                        ? 'bg-[#0a1929]'
                        : 'bg-white'
                      : isDark
                        ? 'bg-[#0f172a]/50'
                        : 'bg-gray-50'
                  }`}
                >
                  <td className="px-1.5 py-0 text-center align-middle text-gray-500 dark:text-gray-400 font-medium h-9">
                    {row.pos ?? idx + 1}
                  </td>
                  <td className="px-2 py-0 align-middle font-medium text-gray-900 dark:text-white whitespace-nowrap h-9">
                    <div className="flex items-center gap-1.5 h-7 overflow-hidden">
                      <span className="leading-none truncate" title={row.team}>
                        {shortTeamName(row.team)}
                      </span>
                      {logo ? (
                        <span className="inline-flex h-5 w-5 flex-shrink-0 overflow-hidden rounded-sm">
                          <img
                            src={logo}
                            alt=""
                            className="h-5 w-5 object-contain object-center"
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-1 py-0 text-center align-middle text-gray-700 dark:text-gray-300 h-9">
                    {fmtInt(row.played)}
                  </td>
                  <td className="px-1 py-0 text-center align-middle text-gray-700 dark:text-gray-300 h-9">
                    {fmtInt(row.win)}
                  </td>
                  <td className="px-1 py-0 text-center align-middle text-gray-700 dark:text-gray-300 h-9">
                    {fmtInt(row.draw)}
                  </td>
                  <td className="px-1 py-0 text-center align-middle text-gray-700 dark:text-gray-300 h-9">
                    {fmtInt(row.loss)}
                  </td>
                  <td className="px-1 py-0 text-center align-middle text-gray-700 dark:text-gray-300 h-9">
                    {fmtInt(row.goals_for)}
                  </td>
                  <td className="px-1 py-0 text-center align-middle text-gray-700 dark:text-gray-300 h-9">
                    {fmtInt(row.goals_against)}
                  </td>
                  <td className="px-1 py-0 text-center align-middle text-gray-700 dark:text-gray-300 h-9">
                    {fmtInt(row.goal_diff)}
                  </td>
                  <td className="px-1.5 py-0 text-center align-middle font-semibold text-gray-900 dark:text-white h-9">
                    {fmtInt(row.points)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default SoccerLeagueTableCard;
