'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

export type SoccerSearchPlayerHit = {
  playerKey: string;
  displayName: string;
  teamName: string;
  teamHref: string;
  teamId: number;
  position: string | null;
  number: number | null;
  photo: string | null;
  teamLogo: string | null;
  matchCount: number;
};

export type SoccerSearchTeamHit = {
  teamId: number;
  name: string;
  logo: string | null;
  href: string;
  leagueName: string;
  leagueId?: number | null;
};

interface SoccerDashboardSearchProps {
  propsMode: 'player' | 'team';
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  playerResults: SoccerSearchPlayerHit[];
  teamResults: SoccerSearchTeamHit[];
  searchBusy: boolean;
  searchError: string | null;
  onSelectPlayer: (player: SoccerSearchPlayerHit) => void;
  onSelectTeam: (team: SoccerSearchTeamHit) => void;
}

/** NBA DashboardSearch parity for soccer — client-filtered AF roster / teams. */
export function SoccerDashboardSearch({
  propsMode,
  searchQuery,
  setSearchQuery,
  playerResults,
  teamResults,
  searchBusy,
  searchError,
  onSelectPlayer,
  onSelectTeam,
}: SoccerDashboardSearchProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = searchQuery.trim();

  const count = propsMode === 'team' ? teamResults.length : playerResults.length;

  useEffect(() => {
    setActive(0);
  }, [q, propsMode]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = () => {
    setSearchQuery('');
    setOpen(false);
  };

  const pick = (index: number) => {
    if (propsMode === 'team') {
      const hit = teamResults[index];
      if (!hit) return;
      onSelectTeam(hit);
    } else {
      const hit = playerResults[index];
      if (!hit) return;
      onSelectPlayer(hit);
    }
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      close();
      (e.target as HTMLInputElement).blur();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, Math.max(count - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && count > 0) {
      e.preventDefault();
      pick(active);
    }
  };

  const showPanel = open && q.length > 0 && (propsMode === 'team' || q.length >= 2);

  const rowClass = (i: number) =>
    `w-full flex items-center gap-3 px-3 py-2 text-left text-sm transition-colors ${
      i === active ? 'bg-purple-50 dark:bg-purple-900/30' : 'hover:bg-gray-50 dark:hover:bg-gray-800'
    }`;

  const statusHint = useMemo(() => {
    if (searchBusy && count === 0) return 'Searching...';
    if (searchError && count === 0) return searchError;
    return null;
  }, [searchBusy, searchError, count]);

  return (
    <div ref={wrapRef} className="relative z-[70] w-full">
      <div className="relative">
        <svg
          className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M21 21l-4.35-4.35M11 18a7 7 0 100-14 7 7 0 000 14z"
          />
        </svg>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={propsMode === 'team' ? 'Search for a team...' : 'Search for a player...'}
          className="w-full pl-9 pr-9 py-2 rounded-lg border text-sm bg-white dark:bg-[#0d2238] border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
          aria-label={propsMode === 'team' ? 'Search soccer teams' : 'Search soccer players'}
          autoComplete="off"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={close}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        ) : null}
      </div>

      {showPanel ? (
        <div className="absolute left-0 right-0 mt-1 max-h-80 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#0a1929] shadow-xl">
          {propsMode === 'team' ? (
            statusHint ? (
              <div
                className={`px-3 py-2 text-sm ${
                  searchError ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'
                }`}
              >
                {statusHint}
              </div>
            ) : teamResults.length === 0 ? (
              <div className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                No teams found for &quot;{searchQuery}&quot;
              </div>
            ) : (
              teamResults.map((t, i) => (
                <button
                  key={`${t.teamId}-${t.href}`}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(i)}
                  onMouseEnter={() => setActive(i)}
                  className={rowClass(i)}
                >
                  {t.logo ? (
                    <img src={t.logo} alt="" className="w-6 h-6 object-contain" />
                  ) : (
                    <div className="w-6 h-6 rounded-full bg-gray-200 dark:bg-gray-700" />
                  )}
                  <span className="font-medium text-gray-900 dark:text-white truncate">{t.name}</span>
                  <span className="ml-auto text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                    {t.leagueName}
                  </span>
                </button>
              ))
            )
          ) : statusHint ? (
            <div
              className={`px-3 py-2 text-sm ${
                searchError ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {statusHint}
            </div>
          ) : playerResults.length === 0 ? (
            <div className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
              No players found for &quot;{searchQuery}&quot;
            </div>
          ) : (
            playerResults.map((r, i) => (
              <button
                key={`${r.playerKey}-${r.teamId}-${i}`}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(i)}
                onMouseEnter={() => setActive(i)}
                className={rowClass(i)}
              >
                {r.photo ? (
                  <img
                    src={r.photo}
                    alt=""
                    className="w-8 h-8 rounded-full object-cover bg-gray-100 dark:bg-gray-800"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-700" />
                )}
                <span className="font-medium text-gray-900 dark:text-white truncate">{r.displayName}</span>
                <span className="ml-auto text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                  {[r.teamName, r.position].filter(Boolean).join(' · ')}
                </span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
