'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { BOARD_SPORT_IDS, BOARD_STAT_IDS } from '@/lib/boardLink';
import type { BoardPreviewPayload, BoardTopProp } from '@/lib/boardPreview/types';
import { formatPrice, ordinal } from '@/components/PlayerDashboardPreview';

/**
 * The props board built from the survey answers: the sports they picked, with a column
 * for each stat type they care about. Readable rows are today's real top prop for each
 * sport (the row a free account sees); the rest are blurred behind "Unlock with Pro".
 * Until the live props load (or if none are available) it shows illustrative rows.
 */

/** Today's top prop per picked sport, from /api/home-survey/board-preview. */
export function useBoardPreview(sports: string[] | undefined, enabled: boolean) {
  const key = BOARD_SPORT_IDS.filter((id) => sports?.includes(id)).join(',');
  const [state, setState] = useState<{ key: string; props: BoardTopProp[]; loading: boolean }>({
    key: '',
    props: [],
    loading: false,
  });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState({ key, props: [], loading: true });
    fetch(`/api/home-survey/board-preview?sports=${encodeURIComponent(key || 'nba')}`)
      .then((res) => (res.ok ? (res.json() as Promise<BoardPreviewPayload>) : null))
      .then((data) => {
        if (!cancelled) setState({ key, props: Array.isArray(data?.props) ? data.props : [], loading: false });
      })
      .catch(() => {
        if (!cancelled) setState({ key, props: [], loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [key, enabled]);
  return { props: state.props, loading: enabled && (state.loading || state.key !== key) };
}

type SampleRow = {
  sport: string;
  player: string;
  team?: string;
  market: string;
  odds: string;
  form: string;
  opponent: string;
  advanced: string;
  ai: string;
};

const ADVANCED_LABEL: Record<string, string> = {
  nba: 'Usage',
  nbl: 'Usage',
  afl: 'CBA %',
  soccer: 'xG/90',
  atp: 'Hold %',
  wta: 'Hold %',
};

const SAMPLE_ROWS: Record<string, SampleRow[]> = {
  nba: [
    { sport: 'NBA', player: 'Jalen Brunson', team: 'NYK', market: 'Points O 26.5', odds: '1.87', form: '8/10', opponent: '26th', advanced: '31.4%', ai: '+7.9%' },
    { sport: 'NBA', player: 'Nikola Jokić', team: 'DEN', market: 'Rebounds O 12.5', odds: '1.91', form: '7/10', opponent: '24th', advanced: '29.8%', ai: '+6.2%' },
    { sport: 'NBA', player: 'Anthony Edwards', team: 'MIN', market: '3PM O 3.5', odds: '2.05', form: '6/10', opponent: '28th', advanced: '30.1%', ai: '+5.4%' },
    { sport: 'NBA', player: 'Shai Gilgeous-Alexander', team: 'OKC', market: 'Points O 30.5', odds: '1.83', form: '7/10', opponent: '22nd', advanced: '33.0%', ai: '+4.8%' },
    { sport: 'NBA', player: 'Cade Cunningham', team: 'DET', market: 'Assists O 8.5', odds: '1.95', form: '8/10', opponent: '27th', advanced: '30.6%', ai: '+6.9%' },
  ],
  nbl: [
    { sport: 'NBL', player: 'Bryce Cotton', market: 'Points O 21.5', odds: '1.87', form: '7/10', opponent: '9th', advanced: '29.2%', ai: '+6.4%' },
    { sport: 'NBL', player: 'Jaylin Galloway', market: 'Rebounds O 6.5', odds: '1.90', form: '8/10', opponent: '10th', advanced: '21.5%', ai: '+5.1%' },
    { sport: 'NBL', player: 'Matthew Dellavedova', market: 'Assists O 5.5', odds: '1.95', form: '6/10', opponent: '8th', advanced: '19.8%', ai: '+4.3%' },
    { sport: 'NBL', player: 'Jack McVeigh', market: 'Points O 15.5', odds: '1.83', form: '7/10', opponent: '9th', advanced: '22.7%', ai: '+5.8%' },
  ],
  afl: [
    { sport: 'AFL', player: 'Marcus Bontempelli', team: 'WB', market: 'Disposals O 27.5', odds: '1.85', form: '8/10', opponent: '17th', advanced: '71%', ai: '+7.2%' },
    { sport: 'AFL', player: 'Nick Daicos', team: 'COLL', market: 'Disposals O 31.5', odds: '1.90', form: '7/10', opponent: '15th', advanced: '12%', ai: '+5.6%' },
    { sport: 'AFL', player: 'Lachie Neale', team: 'BRIS', market: 'Tackles O 5.5', odds: '1.95', form: '6/10', opponent: '16th', advanced: '78%', ai: '+4.9%' },
    { sport: 'AFL', player: 'Jeremy Cameron', team: 'GEEL', market: 'Goals O 2.5', odds: '2.10', form: '6/10', opponent: '18th', advanced: '0%', ai: '+6.1%' },
    { sport: 'AFL', player: 'Errol Gulden', team: 'SYD', market: 'Disposals O 26.5', odds: '1.87', form: '7/10', opponent: '14th', advanced: '45%', ai: '+5.0%' },
  ],
  soccer: [
    { sport: 'Soccer', player: 'Erling Haaland', team: 'MCI', market: 'Shots O 3.5', odds: '1.83', form: '8/10', opponent: '18th', advanced: '0.92', ai: '+6.8%' },
    { sport: 'Soccer', player: 'Mohamed Salah', team: 'LIV', market: 'Shots on target O 1.5', odds: '1.95', form: '7/10', opponent: '17th', advanced: '0.61', ai: '+5.5%' },
    { sport: 'Soccer', player: 'Bukayo Saka', team: 'ARS', market: 'Shots O 2.5', odds: '1.90', form: '7/10', opponent: '19th', advanced: '0.48', ai: '+4.7%' },
    { sport: 'Soccer', player: 'Cole Palmer', team: 'CHE', market: 'Shots O 2.5', odds: '1.87', form: '6/10', opponent: '16th', advanced: '0.51', ai: '+5.2%' },
  ],
  atp: [
    { sport: 'ATP', player: 'Jannik Sinner', market: 'Aces O 7.5', odds: '1.87', form: '8/10', opponent: '64th', advanced: '89%', ai: '+6.6%' },
    { sport: 'ATP', player: 'Carlos Alcaraz', market: 'Games won O 13.5', odds: '1.90', form: '7/10', opponent: '41st', advanced: '87%', ai: '+5.3%' },
    { sport: 'ATP', player: 'Alex de Minaur', market: 'Aces O 4.5', odds: '1.95', form: '6/10', opponent: '52nd', advanced: '82%', ai: '+4.4%' },
    { sport: 'ATP', player: 'Alexander Zverev', market: 'Aces O 9.5', odds: '1.85', form: '7/10', opponent: '38th', advanced: '86%', ai: '+5.0%' },
  ],
  wta: [
    { sport: 'WTA', player: 'Aryna Sabalenka', market: 'Aces O 4.5', odds: '1.87', form: '8/10', opponent: '47th', advanced: '80%', ai: '+6.1%' },
    { sport: 'WTA', player: 'Iga Świątek', market: 'Games won O 12.5', odds: '1.90', form: '7/10', opponent: '55th', advanced: '76%', ai: '+5.7%' },
    { sport: 'WTA', player: 'Coco Gauff', market: 'Double faults O 4.5', odds: '1.95', form: '6/10', opponent: '33rd', advanced: '71%', ai: '+4.6%' },
    { sport: 'WTA', player: 'Elena Rybakina', market: 'Aces O 6.5', odds: '1.85', form: '7/10', opponent: '40th', advanced: '79%', ai: '+5.4%' },
  ],
};

type StatColumn = { id: (typeof BOARD_STAT_IDS)[number]; label: (sport: string) => string };

const STAT_COLUMNS: StatColumn[] = [
  { id: 'form', label: () => 'L10' },
  { id: 'opponent', label: () => 'Opp rank' },
  { id: 'advanced', label: (sport) => ADVANCED_LABEL[sport] ?? 'Adv' },
  { id: 'ai', label: () => 'Model' },
];

/** Rows for the picked sports, taking turns so a multi-sport board shows each sport early. */
export function boardRows(sports: string[] | undefined, count: number): SampleRow[] {
  const picked = BOARD_SPORT_IDS.filter((id) => sports?.includes(id));
  const ids = picked.length ? picked : (['nba', 'afl', 'soccer'] as const);
  const lists = ids.map((id) => SAMPLE_ROWS[id] ?? []);
  const rows: SampleRow[] = [];
  for (let i = 0; rows.length < count && lists.some((list) => i < list.length); i++) {
    for (const list of lists) if (i < list.length && rows.length < count) rows.push(list[i]);
  }
  return rows;
}

/** The stat columns to show, in a fixed order. None or all picked = all four. */
export function boardColumns(stats: string[] | undefined): StatColumn[] {
  const picked = STAT_COLUMNS.filter((col) => stats?.includes(col.id));
  return picked.length ? picked : STAT_COLUMNS;
}

const VISIBLE_ROWS = 2;
const LOCKED_ROWS = 3;
/** Live rows shown readable: phones 2, larger screens 3. */
const LIVE_ROWS = 3;

type BoardRow = {
  key: string;
  sport: string;
  player: string;
  team?: string;
  market: string;
  odds: string;
  cells: Record<string, ReactNode>;
  badge?: string;
};

function sampleBoardRow(row: SampleRow): BoardRow {
  return {
    key: `${row.sport}-${row.player}`,
    sport: row.sport,
    player: row.player,
    team: row.team,
    market: row.market,
    odds: `$${row.odds}`,
    cells: { form: row.form, opponent: row.opponent, advanced: row.advanced, ai: row.ai },
  };
}

const SPORT_NAME: Record<string, string> = { nba: 'NBA', nbl: 'NBL', afl: 'AFL', soccer: 'Soccer', atp: 'ATP', wta: 'WTA' };

export function liveBoardRow(prop: BoardTopProp): BoardRow {
  return {
    key: `live-${prop.sport}`,
    sport: SPORT_NAME[prop.sport] ?? prop.sport,
    player: prop.playerName,
    team: prop.team && prop.team.length <= 4 ? prop.team : undefined,
    market: `${prop.market} O ${prop.line}`,
    odds: formatPrice(prop.overPrice),
    badge: prop.upcoming ? 'Top today' : 'Top prop',
    cells: {
      form: prop.last10 ? `${prop.last10.hits}/${prop.last10.total}` : '—',
      opponent: prop.opponentRank ? ordinal(prop.opponentRank) : '—',
      advanced: prop.last10Avg != null ? (Math.round(prop.last10Avg * 10) / 10).toString() : '—',
      ai: <Lock className="ml-auto h-3 w-3 text-purple-300" aria-label="Pro" />,
    },
  };
}

export default function BoardPreview({
  sports,
  stats,
  onUnlock,
  live,
  loading,
}: {
  sports?: string[];
  stats?: string[];
  onUnlock: () => void;
  /** Today's real top props; when present they replace the readable example rows. */
  live?: BoardTopProp[];
  loading?: boolean;
}) {
  const liveRows = (live ?? []).slice(0, LIVE_ROWS).map(liveBoardRow);
  const isLive = liveRows.length > 0;
  const samples = boardRows(sports, VISIBLE_ROWS + LOCKED_ROWS).map(sampleBoardRow);
  const visibleRows = isLive ? liveRows : samples.slice(0, VISIBLE_ROWS);
  const lockedRows = isLive ? samples.slice(0, LOCKED_ROWS) : samples.slice(VISIBLE_ROWS);
  const columns = boardColumns(stats);
  const singleSport = BOARD_SPORT_IDS.filter((id) => sports?.includes(id));
  const advancedSport = singleSport.length === 1 ? singleSport[0] : '';
  // Phones show at most two stat columns; the rest appear from the sm breakpoint.
  const PHONE_STAT_COLUMNS = 2;
  const template = (count: number) => `minmax(0,1fr) 3.1rem ${Array(count).fill('3.4rem').join(' ')}`;
  const gridStyle = {
    '--cols': template(columns.length),
    '--cols-phone': template(Math.min(columns.length, PHONE_STAT_COLUMNS)),
  } as CSSProperties;
  const gridClass = '[grid-template-columns:var(--cols-phone)] sm:[grid-template-columns:var(--cols)]';
  const hideOnPhone = (index: number) => (index >= PHONE_STAT_COLUMNS ? 'hidden sm:block' : '');

  const renderRow = (row: BoardRow, locked: boolean, phoneHidden = false) => (
    <div
      key={row.key}
      className={`${phoneHidden ? 'hidden sm:grid' : 'grid'} ${gridClass} items-center gap-x-2 border-t border-white/[0.06] px-3 py-2 text-[13px] sm:py-2.5 ${
        locked ? 'select-none blur-[5px]' : ''
      }`}
      style={gridStyle}
      aria-hidden={locked || undefined}
    >
      <div className="min-w-0">
        <p className="truncate font-medium text-white">
          {row.badge ? (
            <span className="mr-1.5 rounded bg-emerald-500/15 px-1 py-px align-[1px] text-[9px] font-semibold uppercase tracking-wide text-emerald-300">
              {row.badge}
            </span>
          ) : null}
          {row.player}
          {row.team ? <span className="ml-1.5 text-[11px] font-normal text-gray-500">{row.team}</span> : null}
        </p>
        <p className="truncate text-[12px] text-gray-400">
          {singleSport.length === 1 ? '' : `${row.sport} · `}
          {row.market}
        </p>
      </div>
      <p className="text-right font-medium tabular-nums text-gray-200">{row.odds}</p>
      {columns.map((col, index) => (
        <p
          key={col.id}
          className={`text-right tabular-nums ${col.id === 'ai' ? 'text-emerald-400' : 'text-gray-200'} ${hideOnPhone(index)}`}
        >
          {row.cells[col.id]}
        </p>
      ))}
    </div>
  );

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#071422]">
      <div
        className={`grid ${gridClass} gap-x-2 px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-500`}
        style={gridStyle}
      >
        <span className="truncate">Player · prop</span>
        <span className="text-right">Best</span>
        {columns.map((col, index) => (
          <span key={col.id} className={`text-right ${hideOnPhone(index)}`}>
            {isLive && col.id === 'advanced' ? 'L10 avg' : col.label(advancedSport)}
          </span>
        ))}
      </div>
      {loading && !isLive ? (
        <p className="sr-only" role="status">
          Loading today&apos;s top props
        </p>
      ) : null}
      {visibleRows.map((row, index) => renderRow(row, false, index >= 2))}
      <div className="relative">
        {/* Phones get fewer rows than larger screens, to keep Start Pro on screen. */}
        {lockedRows.map((row, index) => renderRow(row, true, index >= (isLive ? 1 : 2)))}
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-[#071422]/30 via-[#071422]/70 to-[#071422]/90">
          <button
            type="button"
            onClick={onUnlock}
            className="inline-flex items-center gap-2 rounded-full border border-purple-400/40 bg-purple-600/90 px-4 py-2 text-sm font-semibold text-white shadow-[0_10px_30px_-12px_rgba(147,51,234,0.9)] transition-colors hover:bg-purple-500"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden />
            Unlock with Pro
          </button>
        </div>
      </div>
      <p className="border-t border-white/[0.06] px-3 py-2 text-[11px] text-gray-500">
        {isLive
          ? "Today's top prop for each sport you picked. Pro shows the full board, updated live."
          : 'Example rows. Pro shows today\'s full board, updated live.'}
      </p>
    </div>
  );
}
