'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { SoccerDvpApiResponse } from '@/app/api/soccer/dvp/route';
import type { SoccerDvpMetricRow, SoccerDvpRoleId, SoccerDvpTimeframe } from '@/lib/soccerDvp';

type SoccerDvpPanelProps = {
  isDark: boolean;
  nextCompetitionName: string | null;
  nextCompetitionCountry: string | null;
  leagueId?: number | null;
  opponentName: string | null;
  opponentHref: string | null;
  opponentLogoUrl?: string | null;
  playerPosition?: string | null;
  /** Soft-paint last DVP for this player across refresh (before opponent/league resolve). */
  playerId?: string | null;
  emptyTextClass: string;
  showSkeleton?: boolean;
  hideTitle?: boolean;
};

type DvpBundle = {
  at: number;
  playerId: string | null;
  leagueId: number | null;
  opponentName: string;
  cacheKeyBase: string;
  season: SoccerDvpApiResponse;
  last10: SoccerDvpApiResponse;
  last5: SoccerDvpApiResponse;
};

type StrengthLabel = 'SOFT' | 'NEUTRAL' | 'SOLID';

type MergedStatRow = {
  statKey: string;
  statLabel: string;
  perGame: number | null;
  leagueAverage: number | null;
  seasonRank: number | null;
  last10Rank: number | null;
  last5Rank: number | null;
  rankedSize: number;
  strength: StrengthLabel | null;
};

// v9: coarse AF D/F dual-attribute Fullback+CB / Winger+Striker; shared team-name match.
const SOCCER_DVP_SESSION_PREFIX = 'soccer-dvp:v9:';
const SOCCER_DVP_PLAYER_PREFIX = 'soccer-dvp-player:v9:';
const DVP_BUNDLE_TTL_MS = 6 * 60 * 60 * 1000;
const dvpInflight = new Map<string, Promise<SoccerDvpApiResponse>>();
const FALLBACK_ROLES: Array<{ id: SoccerDvpRoleId; label: string }> = [
  { id: 'fullback', label: 'Fullbacks' },
  { id: 'cb', label: 'Centre Backs' },
  { id: 'midfield', label: 'Midfielders' },
  { id: 'winger', label: 'Wingers' },
  { id: 'striker', label: 'Strikers' },
  { id: 'goalkeeper', label: 'Goalkeepers' },
];

const ROLE_PLURAL: Record<SoccerDvpRoleId, string> = {
  fullback: 'fullbacks',
  cb: 'centre backs',
  midfield: 'midfielders',
  winger: 'wingers',
  striker: 'strikers',
  goalkeeper: 'goalkeepers',
};

/** Outfield Defence VS Position metrics (+ tackles). */
const OUTFIELD_STAT_ORDER = [
  'total_shots',
  'shots_on_target',
  'goals',
  'goals_assists',
  'fouls_committed',
  'fouls_suffered',
  'dribbles_attempted',
  'passes_total',
  'tackles_won',
] as const;

/** GK-only board: what opposing keepers post vs each club. */
const GK_STAT_ORDER = ['goalkeeper_saves', 'passes_total', 'goals_conceded'] as const;

const DVP_STAT_LABELS: Record<string, string> = {
  total_shots: 'Shots',
  shots_on_target: 'Shots On Target',
  goals: 'Goals',
  goals_assists: 'Goals + Assists',
  fouls_committed: 'Fouls',
  fouls_suffered: 'Fouls Drawn',
  dribbles_attempted: 'Attempted Dribbles',
  passes_total: 'Pass Attempts',
  tackles_won: 'Tackles',
  goalkeeper_saves: 'Saves',
  goals_conceded: 'Goals Conceded',
};

function statOrderForRole(role: SoccerDvpRoleId): readonly string[] {
  return role === 'goalkeeper' ? GK_STAT_ORDER : OUTFIELD_STAT_ORDER;
}

function getDvpSessionKey(key: string): string {
  return `${SOCCER_DVP_SESSION_PREFIX}${key}`;
}

function readCachedDvp(key: string): SoccerDvpApiResponse | null {
  if (typeof window === 'undefined' || !key) return null;
  try {
    const raw = window.sessionStorage.getItem(getDvpSessionKey(key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: SoccerDvpApiResponse; cachedAt?: number } | null;
    if (!parsed?.data) return null;
    if (parsed.cachedAt != null && Date.now() - Number(parsed.cachedAt) > DVP_BUNDLE_TTL_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedDvp(key: string, data: SoccerDvpApiResponse): void {
  if (typeof window === 'undefined' || !key) return;
  try {
    window.sessionStorage.setItem(
      getDvpSessionKey(key),
      JSON.stringify({ data, cachedAt: Date.now() })
    );
  } catch {
    /* ignore */
  }
}

function playerBundleKey(playerId: string | null | undefined): string | null {
  const id = String(playerId || '').trim();
  return id ? `${SOCCER_DVP_PLAYER_PREFIX}${id}` : null;
}

function readPlayerDvpBundle(playerId: string | null | undefined): DvpBundle | null {
  if (typeof window === 'undefined') return null;
  const key = playerBundleKey(playerId);
  if (!key) return null;
  try {
    const raw = window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DvpBundle;
    if (!parsed?.season || parsed.at == null) return null;
    if (Date.now() - Number(parsed.at) > DVP_BUNDLE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePlayerDvpBundle(playerId: string | null | undefined, bundle: DvpBundle): void {
  if (typeof window === 'undefined') return;
  const key = playerBundleKey(playerId);
  if (!key) return;
  try {
    const payload = JSON.stringify(bundle);
    window.localStorage.setItem(key, payload);
    window.sessionStorage.setItem(key, payload);
  } catch {
    try {
      window.sessionStorage.setItem(key, JSON.stringify(bundle));
    } catch {
      /* ignore */
    }
  }
}

function formatNumber(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (Number.isInteger(value)) return String(value);
  return value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

function teamAbbrev(name: string | null | undefined): string {
  const text = String(name || '').trim();
  if (!text) return '—';
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const initials = parts
      .filter((p) => !/^(fc|cf|sc|afc|united|city|town)$/i.test(p))
      .slice(0, 3)
      .map((p) => p[0])
      .join('')
      .toUpperCase();
    if (initials.length >= 2) return initials.slice(0, 3);
  }
  return text.slice(0, 3).toUpperCase();
}

function roleFromPosition(value: string | null | undefined): SoccerDvpRoleId | null {
  const code = String(value || '').trim().toUpperCase();
  if (!code) return null;
  if (code === 'G' || code === 'GK' || code.includes('GOAL')) return 'goalkeeper';
  if (code === 'LW' || code === 'RW' || code === 'W' || code.includes('WING')) return 'winger';
  if (code === 'ST' || code === 'FWD' || code === 'FW' || code === 'CF' || code.includes('ATTACK') || code.includes('FORWARD') || code.includes('STRIKER'))
    return 'striker';
  if (
    code === 'CAM' ||
    code === 'AM' ||
    code === 'CDM' ||
    code === 'DM' ||
    code === 'CM' ||
    code === 'LM' ||
    code === 'RM' ||
    code === 'MID' ||
    code === 'M' ||
    code.includes('MID')
  )
    return 'midfield';
  if (code === 'LB' || code === 'LWB' || code === 'RB' || code === 'RWB' || code === 'FB' || code === 'WB' || code.includes('BACK'))
    return 'fullback';
  if (code === 'CB' || code === 'DEF' || code === 'D' || code.includes('DEFEN')) return 'cb';
  return null;
}

function strengthFromRank(rank: number | null, rankedSize: number): StrengthLabel | null {
  if (rank == null || rank <= 0 || rankedSize <= 0) return null;
  const pct = rank / rankedSize;
  // Higher rank # = more allowed = easier (SOFT); low rank # = stingy (SOLID)
  if (pct >= 0.65) return 'SOFT';
  if (pct >= 0.35) return 'NEUTRAL';
  return 'SOLID';
}

function formatOrdinal(rank: number | null): string {
  if (rank == null || rank <= 0) return '—';
  const mod100 = rank % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${rank}th`;
  switch (rank % 10) {
    case 1:
      return `${rank}st`;
    case 2:
      return `${rank}nd`;
    case 3:
      return `${rank}rd`;
    default:
      return `${rank}th`;
  }
}

function rankTone(rank: number | null, rankedSize: number, isDark: boolean): string {
  if (rank == null || rank <= 0 || rankedSize <= 0) return isDark ? 'text-slate-500' : 'text-slate-400';
  const pct = rank / rankedSize;
  if (pct >= 0.65) return isDark ? 'text-emerald-300' : 'text-emerald-700';
  if (pct >= 0.35) return isDark ? 'text-amber-300' : 'text-amber-700';
  return isDark ? 'text-red-300' : 'text-red-700';
}

function strengthTone(strength: StrengthLabel | null, isDark: boolean): string {
  if (strength === 'SOFT') return isDark ? 'text-emerald-300' : 'text-emerald-700';
  if (strength === 'SOLID') return isDark ? 'text-red-300' : 'text-red-700';
  if (strength === 'NEUTRAL') return isDark ? 'text-amber-300' : 'text-amber-700';
  return isDark ? 'text-slate-500' : 'text-slate-400';
}

function barFill(perGame: number | null, leagueAverage: number | null, rankedSize: number, rank: number | null): number {
  if (perGame == null || !Number.isFinite(perGame)) return 0.08;
  if (leagueAverage != null && Number.isFinite(leagueAverage) && leagueAverage > 0) {
    return Math.max(0.08, Math.min(1, perGame / (leagueAverage * 1.6)));
  }
  if (rank != null && rankedSize > 0) {
    // Higher rank # (easier) → longer bar
    return Math.max(0.08, Math.min(1, rank / Math.max(1, rankedSize)));
  }
  return 0.35;
}

function rowsByStat(rows: SoccerDvpMetricRow[] | undefined): Map<string, SoccerDvpMetricRow> {
  const map = new Map<string, SoccerDvpMetricRow>();
  for (const row of rows || []) map.set(row.statKey, row);
  return map;
}

function mergeTimeframeRows(
  seasonRows: SoccerDvpMetricRow[] | undefined,
  last10Rows: SoccerDvpMetricRow[] | undefined,
  last5Rows: SoccerDvpMetricRow[] | undefined,
  role: SoccerDvpRoleId
): MergedStatRow[] {
  const season = rowsByStat(seasonRows);
  const last10 = rowsByStat(last10Rows);
  const last5 = rowsByStat(last5Rows);

  return statOrderForRole(role).map((statKey) => {
    const s = season.get(statKey);
    const l10 = last10.get(statKey);
    const l5 = last5.get(statKey);
    const rankedSize = s?.rankedSize || l10?.rankedSize || l5?.rankedSize || 0;
    const seasonRank = s?.rank ?? null;
    return {
      statKey,
      statLabel:
        s?.statLabel ||
        l10?.statLabel ||
        l5?.statLabel ||
        DVP_STAT_LABELS[statKey] ||
        statKey,
      perGame: s?.perGame ?? null,
      leagueAverage: s?.leagueAverage ?? null,
      seasonRank,
      last10Rank: l10?.rank ?? null,
      last5Rank: l5?.rank ?? null,
      rankedSize,
      strength: strengthFromRank(seasonRank, rankedSize),
    };
  });
}

/** Shared in-flight dedupe — rapid refresh must not abort/restart cold DVP builds. */
async function fetchDvp(params: URLSearchParams): Promise<SoccerDvpApiResponse> {
  const url = `/api/soccer/dvp?${params.toString()}`;
  const existing = dvpInflight.get(url);
  if (existing) return existing;

  const pending = fetch(url, { cache: 'default' })
    .then(async (res) => {
      const json = (await res.json().catch(() => null)) as
        | SoccerDvpApiResponse
        | { error?: string }
        | null;
      if (!res.ok) {
        const msg = json && 'error' in json ? String(json.error) : 'Request failed';
        throw new Error(msg);
      }
      return json as SoccerDvpApiResponse;
    })
    .finally(() => {
      dvpInflight.delete(url);
    });

  dvpInflight.set(url, pending);
  return pending;
}

export function SoccerDvpPanel({
  isDark,
  nextCompetitionName,
  nextCompetitionCountry,
  leagueId = null,
  opponentName,
  opponentHref,
  opponentLogoUrl = null,
  playerPosition = null,
  playerId = null,
  emptyTextClass,
  showSkeleton = false,
  hideTitle = false,
}: SoccerDvpPanelProps) {
  const bootBundle = useMemo(() => readPlayerDvpBundle(playerId), [playerId]);
  const [selectedRole, setSelectedRole] = useState<SoccerDvpRoleId>('striker');
  const [selectedOpponent, setSelectedOpponent] = useState(
    () => opponentName || bootBundle?.opponentName || ''
  );
  const [posOpen, setPosOpen] = useState(false);
  const [oppOpen, setOppOpen] = useState(false);
  const [loading, setLoading] = useState(() => !bootBundle?.season);
  const [error, setError] = useState<string | null>(null);
  const [seasonData, setSeasonData] = useState<SoccerDvpApiResponse | null>(
    () => bootBundle?.season ?? null
  );
  const [last10Data, setLast10Data] = useState<SoccerDvpApiResponse | null>(
    () => bootBundle?.last10 ?? null
  );
  const [last5Data, setLast5Data] = useState<SoccerDvpApiResponse | null>(
    () => bootBundle?.last5 ?? null
  );
  const userChangedRoleRef = useRef(false);
  const userChangedOpponentRef = useRef(false);
  const softPaintedRef = useRef(Boolean(bootBundle?.season));

  // When playerId changes, re-soft-paint that player's last DVP bundle.
  useEffect(() => {
    const bundle = readPlayerDvpBundle(playerId);
    if (!bundle?.season) return;
    softPaintedRef.current = true;
    setSeasonData(bundle.season);
    setLast10Data(bundle.last10);
    setLast5Data(bundle.last5);
    setLoading(false);
    setError(null);
    if (!userChangedOpponentRef.current && bundle.opponentName) {
      setSelectedOpponent(bundle.opponentName);
    }
  }, [playerId]);

  useEffect(() => {
    if (userChangedOpponentRef.current) return;
    if (opponentName) setSelectedOpponent(opponentName);
  }, [opponentName]);

  useEffect(() => {
    if (userChangedRoleRef.current) return;
    const mapped = roleFromPosition(playerPosition);
    if (mapped) setSelectedRole(mapped);
  }, [playerPosition]);

  const canFetch = Boolean(
    (nextCompetitionName || (leagueId != null && leagueId > 0)) &&
      ((selectedOpponent || opponentName)?.trim() || opponentHref)
  );
  const requestedOpponentName = selectedOpponent || opponentName || '';

  const cacheKeyBase = useMemo(
    () =>
      [
        String(leagueId ?? ''),
        String(nextCompetitionName || '').trim().toLowerCase(),
        String(nextCompetitionCountry || '').trim().toLowerCase(),
        String(requestedOpponentName || '').trim().toLowerCase(),
        String(opponentHref || '').trim().toLowerCase(),
      ].join('|'),
    [leagueId, nextCompetitionCountry, nextCompetitionName, opponentHref, requestedOpponentName]
  );

  useEffect(() => {
    if (!canFetch || !(nextCompetitionName || (leagueId != null && leagueId > 0))) {
      setError(null);
      // Keep soft-painted rows while opponent/league catch up after refresh.
      if (!softPaintedRef.current) setLoading(false);
      return;
    }

    let cancelled = false;

    const buildParams = (timeframe: SoccerDvpTimeframe) => {
      const params = new URLSearchParams();
      if (nextCompetitionName?.trim()) params.set('competitionName', nextCompetitionName.trim());
      params.set('timeframe', timeframe);
      if (leagueId != null && leagueId > 0) params.set('leagueId', String(leagueId));
      if (nextCompetitionCountry?.trim()) params.set('competitionCountry', nextCompetitionCountry.trim());
      if (requestedOpponentName.trim()) params.set('opponentName', requestedOpponentName.trim());
      if (opponentHref?.trim()) {
        params.set(
          'opponentHref',
          opponentHref.trim().startsWith('/') ? opponentHref.trim() : `/${opponentHref.trim()}`
        );
      }
      return params;
    };

    const seasonCached = readCachedDvp(`${cacheKeyBase}|season`);
    const last10Cached = readCachedDvp(`${cacheKeyBase}|last10`);
    const last5Cached = readCachedDvp(`${cacheKeyBase}|last5`);
    const hasExactCache = Boolean(seasonCached && last10Cached && last5Cached);
    if (seasonCached) setSeasonData(seasonCached);
    if (last10Cached) setLast10Data(last10Cached);
    if (last5Cached) setLast5Data(last5Cached);
    const hasSoft = hasExactCache || softPaintedRef.current;
    setLoading(!hasSoft);
    setError(null);

    void Promise.all([
      fetchDvp(buildParams('season')),
      fetchDvp(buildParams('last10')),
      fetchDvp(buildParams('last5')),
    ])
      .then(([season, last10, last5]) => {
        // Always write cache even if this instance unmounted (rapid refresh).
        writeCachedDvp(`${cacheKeyBase}|season`, season);
        writeCachedDvp(`${cacheKeyBase}|last10`, last10);
        writeCachedDvp(`${cacheKeyBase}|last5`, last5);
        writePlayerDvpBundle(playerId, {
          at: Date.now(),
          playerId: playerId ? String(playerId) : null,
          leagueId: leagueId ?? null,
          opponentName: requestedOpponentName,
          cacheKeyBase,
          season,
          last10,
          last5,
        });
        if (cancelled) return;
        setSeasonData(season);
        setLast10Data(last10);
        setLast5Data(last5);
        softPaintedRef.current = true;
        setError(null);
      })
      .catch((err) => {
        if (cancelled || hasSoft) return;
        setError(err instanceof Error ? err.message : 'Failed to load');
        setSeasonData(null);
        setLast10Data(null);
        setLast5Data(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    cacheKeyBase,
    canFetch,
    leagueId,
    nextCompetitionCountry,
    nextCompetitionName,
    opponentHref,
    playerId,
    requestedOpponentName,
  ]);

  const roleOptions = seasonData?.roles?.length
    ? seasonData.roles.map((role) => ({
        id: role.id,
        label: FALLBACK_ROLES.find((r) => r.id === role.id)?.label ?? role.label,
      }))
    : FALLBACK_ROLES;
  const selectedRoleLabel = roleOptions.find((role) => role.id === selectedRole)?.label ?? 'Strikers';
  const opponentOptions = useMemo(() => seasonData?.opponents ?? [], [seasonData?.opponents]);
  const displayOpponent = seasonData?.opponent?.name || requestedOpponentName || 'Opponent';
  const displayAbbrev = teamAbbrev(displayOpponent);
  const competitionShort =
    String(seasonData?.competitionLabel || nextCompetitionName || '')
      .split('·')
      .pop()
      ?.trim() || 'League';

  const mergedRows = useMemo(
    () =>
      mergeTimeframeRows(
        seasonData?.opponent?.rowsByRole?.[selectedRole],
        last10Data?.opponent?.rowsByRole?.[selectedRole],
        last5Data?.opponent?.rowsByRole?.[selectedRole],
        selectedRole
      ),
    [last10Data?.opponent?.rowsByRole, last5Data?.opponent?.rowsByRole, seasonData?.opponent?.rowsByRole, selectedRole]
  );

  const shell =
    'w-full min-w-0 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#0a1929]';

  const header = !hideTitle ? (
    <div className="mb-2 flex flex-shrink-0 items-center justify-between gap-2 px-1 sm:px-0">
      <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white">Defense VS Position</h3>
      <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{competitionShort}</span>
    </div>
  ) : null;

  if ((showSkeleton || loading) && !seasonData) {
    return (
      <div className="w-full min-w-0 h-full flex flex-col">
        {header}
        <div className={`${shell} p-3 animate-pulse`}>
          <div className="flex gap-2 mb-3">
            <div className={`h-9 w-28 rounded-md ${isDark ? 'bg-gray-700' : 'bg-gray-200'}`} />
            <div className={`h-9 w-24 rounded-md ${isDark ? 'bg-gray-700' : 'bg-gray-200'}`} />
          </div>
          {Array.from({ length: selectedRole === 'goalkeeper' ? 3 : 8 }).map((_, idx) => (
            <div key={idx} className={`h-10 mb-2 rounded ${isDark ? 'bg-gray-800' : 'bg-gray-100'}`} />
          ))}
        </div>
      </div>
    );
  }

  if (!canFetch && !seasonData) {
    return (
      <div className="w-full min-w-0 h-full flex flex-col">
        {header}
        <div className={`${shell} flex items-center px-3 py-6`}>
          <p className={`text-sm ${emptyTextClass}`}>Select a player with an upcoming opponent to load defense data</p>
        </div>
      </div>
    );
  }

  if (error && !seasonData) {
    return (
      <div className="w-full min-w-0 h-full flex flex-col">
        {header}
        <div className={`${shell} flex items-center px-3 py-6`}>
          <div className="text-sm text-red-600 dark:text-red-400">{error}</div>
        </div>
      </div>
    );
  }

  if (!seasonData || seasonData.mode !== 'league' || !seasonData.opponent) {
    return (
      <div className="w-full min-w-0 h-full flex flex-col">
        {header}
        <div className={`${shell} flex items-center px-3 py-6`}>
          <div className={`text-sm ${emptyTextClass}`}>{seasonData?.note || 'No defense data available yet'}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 h-full flex flex-col">
      {header}
      <div className={`${shell} overflow-hidden`}>
        <div className="px-3 pt-3 pb-2 flex flex-wrap items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setPosOpen((open) => !open);
                setOppOpen(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm font-semibold ${
                isDark ? 'border-gray-600 bg-[#0d2137] text-white' : 'border-gray-300 bg-white text-gray-900'
              }`}
            >
              <span>{selectedRoleLabel}</span>
              <svg className="w-3.5 h-3.5 opacity-70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {posOpen ? (
              <>
                <div
                  className={`absolute z-20 mt-1 min-w-full rounded-md border shadow-lg overflow-hidden ${
                    isDark ? 'bg-[#0a1929] border-gray-600' : 'bg-white border-gray-300'
                  }`}
                >
                  {roleOptions.map((role) => (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() => {
                        userChangedRoleRef.current = true;
                        setSelectedRole(role.id);
                        setPosOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-sm font-semibold text-left whitespace-nowrap ${
                        selectedRole === role.id
                          ? 'bg-purple-600 text-white'
                          : isDark
                            ? 'hover:bg-gray-700 text-white'
                            : 'hover:bg-gray-100 text-gray-900'
                      }`}
                    >
                      {role.label}
                    </button>
                  ))}
                </div>
                <div className="fixed inset-0 z-10" onClick={() => setPosOpen(false)} />
              </>
            ) : null}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setOppOpen((open) => !open);
                setPosOpen(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm font-semibold ${
                isDark ? 'border-gray-600 bg-[#0d2137] text-white' : 'border-gray-300 bg-white text-gray-900'
              }`}
            >
              {opponentLogoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={opponentLogoUrl} alt="" className="w-4 h-4 object-contain" />
              ) : null}
              <span>{displayAbbrev}</span>
              <svg className="w-3.5 h-3.5 opacity-70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {oppOpen ? (
              <>
                <div
                  className={`absolute z-20 mt-1 min-w-[12rem] rounded-md border shadow-lg overflow-hidden ${
                    isDark ? 'bg-slate-800 border-gray-600' : 'bg-white border-gray-300'
                  }`}
                >
                  <div className="max-h-56 overflow-y-auto custom-scrollbar" onWheel={(e) => e.stopPropagation()}>
                    {opponentOptions.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => {
                          userChangedOpponentRef.current = true;
                          setSelectedOpponent(name);
                          setOppOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-sm font-medium text-left ${
                          isDark ? 'hover:bg-gray-700 text-white' : 'hover:bg-gray-100 text-gray-900'
                        }`}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="fixed inset-0 z-10" onClick={() => setOppOpen(false)} />
              </>
            ) : null}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className={isDark ? 'text-slate-400' : 'text-slate-500'}>
                <th className="py-2 px-3 text-left font-semibold tracking-wide">STAT, PER 90</th>
                <th className="py-2 px-2 w-[28%] font-semibold" />
                <th className="py-2 px-2 text-center font-semibold">L5</th>
                <th className="py-2 px-2 text-center font-semibold">L10</th>
                <th className="py-2 px-2 text-center font-semibold">SZN</th>
                <th className="py-2 px-3 text-right font-semibold">STRENGTH</th>
              </tr>
            </thead>
            <tbody>
              {mergedRows.map((row) => {
                const fill = barFill(row.perGame, row.leagueAverage, row.rankedSize, row.seasonRank);
                const vsText =
                  row.perGame != null
                    ? `${formatNumber(row.perGame)} vs ${formatNumber(row.leagueAverage)} league avg`
                    : 'No sample yet';
                return (
                  <tr key={row.statKey} className={`border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                    <td className="py-2.5 px-3 align-middle">
                      <div className={`font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>{row.statLabel}</div>
                      <div className={`text-[11px] truncate max-w-[11rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                        {vsText}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 align-middle">
                      <div className={`h-2 rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
                        <div
                          className={`h-full rounded-full ${
                            row.strength === 'SOFT'
                              ? 'bg-emerald-500'
                              : row.strength === 'SOLID'
                                ? 'bg-red-500'
                                : 'bg-amber-400'
                          }`}
                          style={{ width: `${Math.round(fill * 100)}%` }}
                        />
                      </div>
                    </td>
                    <td className={`py-2.5 px-2 text-center font-semibold ${rankTone(row.last5Rank, row.rankedSize, isDark)}`}>
                      {formatOrdinal(row.last5Rank)}
                    </td>
                    <td className={`py-2.5 px-2 text-center font-semibold ${rankTone(row.last10Rank, row.rankedSize, isDark)}`}>
                      {formatOrdinal(row.last10Rank)}
                    </td>
                    <td className={`py-2.5 px-2 text-center font-semibold ${rankTone(row.seasonRank, row.rankedSize, isDark)}`}>
                      {formatOrdinal(row.seasonRank)}
                    </td>
                    <td className={`py-2.5 px-3 text-right font-bold tracking-wide ${strengthTone(row.strength, isDark)}`}>
                      {row.strength ?? '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className={`px-3 py-3 text-[11px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
          {selectedRole === 'goalkeeper'
            ? `What opposing keepers post vs ${displayAbbrev} (saves, passes, goals conceded), ranked vs keepers league-wide`
            : `What ${ROLE_PLURAL[selectedRole]} get against ${displayAbbrev}, next to ${ROLE_PLURAL[selectedRole]} across the league`}
        </div>
      </div>
    </div>
  );
}

export default SoccerDvpPanel;
