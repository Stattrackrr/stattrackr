'use client';

import { useEffect, useMemo, useState } from 'react';

type LineupPlayer = {
  playerId: string;
  name: string;
  number: number | null;
  position: string | null;
  grid: string | null;
  photo: string | null;
  minutes?: number | null;
  subbedOff?: boolean;
};

type LineupTeam = {
  teamId: number;
  teamName: string;
  teamLogo: string | null;
  formation: string | null;
  playedAt: string | null;
  kickoffUnix: number | null;
  fixtureId: number | null;
  side: 'home' | 'away' | null;
  starters: LineupPlayer[];
  substitutes?: LineupPlayer[];
};

type LastLineupsPayload = {
  success?: boolean;
  selectedTeamId?: number;
  opponentName?: string | null;
  opponentLogo?: string | null;
  opponentSource?: 'next' | 'last' | null;
  teams?: LineupTeam[];
};

type PitchSide = 'home' | 'away';

type PitchPlayer = {
  id: string;
  name: string;
  number: number | null;
  photo: string | null;
  position: string | null;
  minutes: number | null;
  subbedOff: boolean;
};

type FormationRow = { sortKey: number; players: PitchPlayer[] };

/** Skip network when durable cache is newer than this. */
const CACHE_TTL_MS = 15 * 60 * 1000;
/** Soft-paint across hard refresh (localStorage survives). */
const DURABLE_TTL_MS = 6 * 60 * 60 * 1000;
const CARD_CACHE_VERSION = 'pitch-v7-fast';
const DURABLE_PREFIX = `soccerLastLineupsCache:${CARD_CACHE_VERSION}:`;
const cardCache = new Map<string, { data: LastLineupsPayload | null; at: number; v?: string }>();

function readDurableLineups(teamId: number): { data: LastLineupsPayload | null; at: number } | null {
  const cacheKey = String(teamId);
  const mem = cardCache.get(cacheKey);
  if (mem && mem.v === CARD_CACHE_VERSION && Date.now() - mem.at < DURABLE_TTL_MS) {
    return { data: mem.data, at: mem.at };
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      localStorage.getItem(`${DURABLE_PREFIX}${cacheKey}`) ||
      sessionStorage.getItem(`${DURABLE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: LastLineupsPayload | null; at?: number; v?: string };
    if (parsed?.v !== CARD_CACHE_VERSION || parsed.at == null) return null;
    if (Date.now() - Number(parsed.at) >= DURABLE_TTL_MS) return null;
    const entry = { data: parsed.data ?? null, at: Number(parsed.at), v: CARD_CACHE_VERSION };
    cardCache.set(cacheKey, entry);
    return { data: entry.data, at: entry.at };
  } catch {
    return null;
  }
}

function writeDurableLineups(teamId: number, data: LastLineupsPayload | null): void {
  if (!data?.teams?.length) return; // never persist empty over a good board
  const cacheKey = String(teamId);
  const at = Date.now();
  cardCache.set(cacheKey, { data, at, v: CARD_CACHE_VERSION });
  if (typeof window === 'undefined') return;
  const payload = JSON.stringify({ data, at, v: CARD_CACHE_VERSION });
  try {
    localStorage.setItem(`${DURABLE_PREFIX}${cacheKey}`, payload);
  } catch {
    /* quota */
  }
  try {
    sessionStorage.setItem(`${DURABLE_PREFIX}${cacheKey}`, payload);
  } catch {
    /* quota */
  }
}

function toPitchPlayer(p: LineupPlayer): PitchPlayer {
  return {
    id: p.playerId,
    name: p.name,
    number: p.number,
    photo: p.photo,
    position: p.position,
    minutes: p.minutes ?? null,
    subbedOff: !!p.subbedOff,
  };
}

function normName(name: string | null | undefined): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSelectedPlayer(
  player: { id?: string; playerId?: string; name: string },
  selected: { id: string; name: string }
): boolean {
  const pid = String(player.id || player.playerId || '').trim();
  if (selected.id && pid && selected.id === pid) return true;
  if (selected.name && normName(player.name) === selected.name) return true;
  return false;
}

function formatMinutes(minutes: number | null | undefined): string | null {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return null;
  return `${Math.round(minutes)}'`;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function shortName(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return name;
  return `${parts[0]![0]}. ${parts[parts.length - 1]}`;
}

function parseGrid(grid: string | null | undefined): { row: number; col: number } | null {
  const m = String(grid || '')
    .trim()
    .match(/^(\d+)\s*:\s*(\d+)$/);
  if (!m) return null;
  const row = Number(m[1]);
  const col = Number(m[2]);
  if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
  return { row, col };
}

function posRank(pos: string | null | undefined): number {
  const p = String(pos || '').toUpperCase();
  if (p === 'G' || p === 'GK') return 0;
  if (p === 'D') return 1;
  if (p === 'M') return 2;
  if (p === 'F' || p === 'A') return 3;
  return 2;
}

/** Build GK + outfield rows from AF grid, else formation string, else position buckets. */
function buildFormationRows(team: LineupTeam): FormationRow[] {
  const starters = team.starters.filter((p) => p.name);
  if (!starters.length) return [];

  const withGrid = starters
    .map((p) => ({ player: p, grid: parseGrid(p.grid) }))
    .filter((x): x is { player: LineupPlayer; grid: { row: number; col: number } } => !!x.grid);

  if (withGrid.length >= Math.min(8, starters.length)) {
    const byRow = new Map<number, typeof withGrid>();
    for (const item of withGrid) {
      const list = byRow.get(item.grid.row) ?? [];
      list.push(item);
      byRow.set(item.grid.row, list);
    }
    const sortedRows = [...byRow.entries()].sort((a, b) => a[0] - b[0]);
    // If AF put the keeper in a multi-player row, peel them onto their own line first.
    const normalized: FormationRow[] = [];
    for (const [row, list] of sortedRows) {
      const sorted = [...list].sort((a, b) => a.grid.col - b.grid.col);
      const gkSlots = sorted.filter((x) => posRank(x.player.position) === 0);
      const others = sorted.filter((x) => posRank(x.player.position) !== 0);
      if (gkSlots.length && others.length) {
        if (!normalized.some((r) => r.players.some((p) => posRank(p.position) === 0))) {
          normalized.push({
            sortKey: 0,
            players: gkSlots.map((x) => toPitchPlayer(x.player)),
          });
        }
        normalized.push({
          sortKey: normalized.length,
          players: others.map((x) => toPitchPlayer(x.player)),
        });
        continue;
      }
      normalized.push({
        sortKey: row,
        players: sorted.map((x) => toPitchPlayer(x.player)),
      });
    }
    return normalized.map((r, i) => ({ ...r, sortKey: i }));
  }

  const formationParts = String(team.formation || '')
    .split(/[-–—]/)
    .map((n) => Number.parseInt(n.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);

  const ordered = [...starters].sort((a, b) => {
    const pr = posRank(a.position) - posRank(b.position);
    if (pr !== 0) return pr;
    return (a.number ?? 99) - (b.number ?? 99);
  });

  const rows: FormationRow[] = [];
  let cursor = 0;
  const gk = ordered.filter((p) => posRank(p.position) === 0);
  const outfield = ordered.filter((p) => posRank(p.position) !== 0);
  const gkPlayers = (gk.length ? gk : ordered.slice(0, 1)).map(toPitchPlayer);
  rows.push({ sortKey: 0, players: gkPlayers });
  cursor = gk.length ? ordered.findIndex((p) => p.playerId === gkPlayers[0]?.id) + gk.length : 1;
  const rest = ordered.slice(Math.max(cursor, gkPlayers.length));

  if (formationParts.length) {
    let i = 0;
    formationParts.forEach((count, idx) => {
      const chunk = rest.slice(i, i + count);
      i += count;
      if (chunk.length) {
        rows.push({
          sortKey: idx + 1,
          players: chunk.map(toPitchPlayer),
        });
      }
    });
    if (i < rest.length) {
      rows.push({
        sortKey: rows.length,
        players: rest.slice(i).map(toPitchPlayer),
      });
    }
    return rows;
  }

  // Fallback buckets: D / M / F
  const buckets: LineupPlayer[][] = [[], [], []];
  for (const p of outfield.length ? outfield : rest) {
    const r = posRank(p.position);
    const idx = r <= 1 ? 0 : r === 2 ? 1 : 2;
    buckets[idx]!.push(p);
  }
  buckets.forEach((chunk, idx) => {
    if (!chunk.length) return;
    rows.push({
      sortKey: idx + 1,
      players: chunk.map(toPitchPlayer),
    });
  });
  return rows;
}

function getPlayerPosition(
  side: PitchSide,
  rowIndex: number,
  playerIndex: number,
  playersInRow: number,
  totalRows: number
): { xPercent: number; yPercent: number } {
  // Depth from OWN goal toward midfield (0 = goal line, 100 = halfway of this half).
  // Home maps depth → x; away mirrors so GK stays on the right goal, not on the back four.
  const keeperDepth = 10;
  const outfieldStart = 28;
  const outfieldEnd = 90;
  const outfieldRows = Math.max(totalRows - 1, 1);
  const outfieldStep = outfieldRows <= 1 ? 0 : (outfieldEnd - outfieldStart) / (outfieldRows - 1);
  const outfieldIndex = Math.max(rowIndex - 1, 0);
  const depthFromOwnGoal =
    rowIndex === 0 ? keeperDepth : outfieldStart + outfieldIndex * outfieldStep;
  const xPercent = side === 'home' ? depthFromOwnGoal : 100 - depthFromOwnGoal;

  // Use most of the vertical pitch so lines aren’t stacked mid-box.
  const rowBands: Record<number, [number, number]> = {
    1: [50, 50],
    2: [28, 72],
    3: [18, 82],
    4: [10, 90],
    5: [8, 92],
  };
  const [yTop, yBottom] = rowBands[Math.min(playersInRow, 5)] ?? [8, 92];
  const yStep = playersInRow <= 1 ? 0 : (yBottom - yTop) / (playersInRow - 1);
  const yPercent = yTop + playerIndex * yStep;
  return { xPercent, yPercent };
}

/** Portrait pitch: GK near bottom, attack near top — full width for each row (mobile). */
function getVerticalPlayerPosition(
  rowIndex: number,
  playerIndex: number,
  playersInRow: number,
  totalRows: number
): { xPercent: number; yPercent: number } {
  const keeperDepth = 90;
  const outfieldStart = 74;
  const outfieldEnd = 12;
  const outfieldRows = Math.max(totalRows - 1, 1);
  const outfieldStep = outfieldRows <= 1 ? 0 : (outfieldStart - outfieldEnd) / (outfieldRows - 1);
  const outfieldIndex = Math.max(rowIndex - 1, 0);
  const yPercent =
    rowIndex === 0 ? keeperDepth : outfieldStart - outfieldIndex * outfieldStep;

  const rowBands: Record<number, [number, number]> = {
    1: [50, 50],
    2: [28, 72],
    3: [16, 84],
    4: [10, 90],
    5: [7, 93],
  };
  const [xLeft, xRight] = rowBands[Math.min(playersInRow, 5)] ?? [7, 93];
  const xStep = playersInRow <= 1 ? 0 : (xRight - xLeft) / (playersInRow - 1);
  const xPercent = xLeft + playerIndex * xStep;
  return { xPercent, yPercent };
}

function playerPhotoUrl(playerId: string, photo: string | null | undefined): string | null {
  if (photo && String(photo).trim()) return String(photo).trim();
  if (/^\d{2,10}$/.test(String(playerId || '').trim())) {
    return `https://media.api-sports.io/football/players/${String(playerId).trim()}.png`;
  }
  return null;
}

/** Classic football sub mark: red ↓ (off) + green ↑ (on). */
function SubbedOffIcon({ compact = false }: { compact?: boolean }) {
  return (
    <span
      title="Subbed off"
      aria-label="Subbed off"
      className={`absolute -left-1.5 -top-1.5 z-20 flex items-center justify-center rounded-md bg-black/90 px-0.5 shadow-[0_2px_8px_rgba(0,0,0,0.5)] ring-1 ring-white/40 ${
        compact ? 'h-4 min-w-4' : 'h-5 min-w-5'
      }`}
    >
      <svg
        viewBox="0 0 14 14"
        className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'}
        aria-hidden
      >
        {/* Out (subbed off) */}
        <path
          d="M4.2 2.2v7.2M4.2 9.4 2.4 7.5M4.2 9.4l1.8-1.9"
          fill="none"
          stroke="#f87171"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* In */}
        <path
          d="M9.8 11.8V4.6M9.8 4.6 8 6.5M9.8 4.6l1.8 1.9"
          fill="none"
          stroke="#4ade80"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function PlayerMarker({
  player,
  isDark,
  highlight,
  compact = false,
}: {
  player: PitchPlayer;
  isDark: boolean;
  highlight: boolean;
  /** Tighter avatar + label for mobile stacked pitches. */
  compact?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const photo = playerPhotoUrl(player.id, player.photo);
  const label = shortName(player.name);
  const mins = formatMinutes(player.minutes);
  return (
    <div className={`flex flex-col items-center ${compact ? 'gap-0.5' : 'gap-1'}`}>
      <div className="relative">
        {player.subbedOff ? <SubbedOffIcon compact={compact} /> : null}
        <div
          className={`relative overflow-hidden rounded-full border-2 shadow-[0_8px_18px_rgba(0,0,0,0.3)] ${
            compact ? 'h-8 w-8 sm:h-9 sm:w-9' : 'h-10 w-10 sm:h-11 sm:w-11'
          } ${
            highlight
              ? 'border-purple-400 ring-2 ring-purple-400/80'
              : player.subbedOff
                ? 'border-amber-300/90'
                : isDark
                  ? 'border-white/25 bg-slate-800'
                  : 'border-white/80 bg-slate-700'
          }`}
        >
          {photo && !broken ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photo}
              alt=""
              onError={() => setBroken(true)}
              className={`h-full w-full object-cover object-top ${player.subbedOff ? 'opacity-85' : ''}`}
              loading="lazy"
            />
          ) : (
            <div
              className={`flex h-full w-full items-center justify-center font-semibold uppercase text-white ${
                compact ? 'text-[9px]' : 'text-[10px] sm:text-xs'
              }`}
            >
              {initials(player.name)}
            </div>
          )}
        </div>
        {mins ? (
          <span
            className={`absolute -right-1 -top-1 z-20 flex items-center justify-center rounded-full bg-emerald-500 px-1 font-bold tabular-nums text-white shadow-[0_2px_8px_rgba(0,0,0,0.4)] ring-1 ring-black/30 ${
              compact ? 'h-3.5 min-w-3.5 text-[8px]' : 'h-4 min-w-4 text-[9px]'
            }`}
          >
            {mins}
          </span>
        ) : null}
        {player.number != null ? (
          <span
            className={`absolute -bottom-0.5 -right-0.5 z-10 flex items-center justify-center rounded-full bg-black/85 px-1 font-bold tabular-nums text-white ring-1 ring-white/30 ${
              compact ? 'h-3.5 min-w-3.5 text-[8px]' : 'h-4 min-w-4 text-[9px]'
            }`}
          >
            {player.number}
          </span>
        ) : null}
      </div>
      <div
        className={`rounded-md px-1 py-0.5 text-center text-white shadow-[0_6px_14px_rgba(0,0,0,0.25)] ${
          compact ? 'max-w-[64px] sm:max-w-[76px]' : 'max-w-[88px] sm:max-w-[104px] px-1.5'
        } ${highlight ? 'bg-purple-700/95' : player.subbedOff ? 'bg-amber-800/90' : 'bg-black/75'}`}
      >
        <div
          className={`truncate font-semibold leading-tight ${
            compact ? 'text-[9px]' : 'text-[10px] sm:text-[11px]'
          }`}
        >
          {label}
        </div>
      </div>
    </div>
  );
}

function PositionedTeam({
  side,
  rows,
  isDark,
  selected,
}: {
  side: PitchSide;
  rows: FormationRow[];
  isDark: boolean;
  selected: { id: string; name: string };
}) {
  if (!rows.length) return null;
  return (
    <>
      {rows.map((row, rowIndex) =>
        row.players.map((player, playerIndex) => {
          const { xPercent, yPercent } = getPlayerPosition(
            side,
            rowIndex,
            playerIndex,
            row.players.length,
            rows.length
          );
          // Each side owns nearly half the pitch so formations can breathe.
          const sideBase = side === 'home' ? 1.5 : 51.5;
          const sideWidth = 47;
          const leftPercent = sideBase + (xPercent / 100) * sideWidth;
          const highlight = isSelectedPlayer(player, selected);
          return (
            <div
              key={`${side}-${player.id}-${playerIndex}`}
              className="absolute z-10"
              style={{
                left: `${leftPercent}%`,
                top: `${yPercent}%`,
                transform: 'translate(-50%, -50%)',
              }}
            >
              <PlayerMarker player={player} isDark={isDark} highlight={highlight} />
            </div>
          );
        })
      )}
    </>
  );
}

function BenchStrip({
  team,
  isDark,
  selected,
}: {
  team: LineupTeam;
  isDark: boolean;
  selected: { id: string; name: string };
}) {
  const bench = (team.substitutes ?? []).filter((p) => p.name);
  if (!bench.length) return null;

  return (
    <div className="w-full min-w-0 pt-2.5">
      <div
        className={`mb-1.5 text-[10px] font-semibold uppercase tracking-wide ${
          isDark ? 'text-gray-400' : 'text-gray-500'
        }`}
      >
        Bench
      </div>
      <div className="flex flex-wrap gap-1.5 sm:gap-2">
        {bench.map((player) => {
          const highlight = isSelectedPlayer(player, selected);
          const mins = formatMinutes(player.minutes);
          const photo = playerPhotoUrl(player.playerId, player.photo);
          return (
            <div
              key={`bench-${player.playerId}`}
              className={`flex max-w-[118px] items-center gap-1.5 rounded-lg border px-1.5 py-1 ${
                highlight
                  ? isDark
                    ? 'border-purple-400/70 bg-purple-500/20'
                    : 'border-purple-400 bg-purple-50'
                  : isDark
                    ? 'border-white/10 bg-white/5'
                    : 'border-gray-200 bg-white'
              }`}
            >
              <div
                className={`relative h-6 w-6 shrink-0 overflow-hidden rounded-full border ${
                  highlight
                    ? 'border-purple-400'
                    : isDark
                      ? 'border-white/20 bg-slate-800'
                      : 'border-gray-300 bg-slate-200'
                }`}
              >
                {photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photo} alt="" className="h-full w-full object-cover object-top" loading="lazy" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[8px] font-semibold text-white bg-slate-700">
                    {initials(player.name)}
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div
                  className={`truncate text-[10px] font-semibold leading-tight ${
                    highlight
                      ? isDark
                        ? 'text-purple-200'
                        : 'text-purple-800'
                      : isDark
                        ? 'text-gray-200'
                        : 'text-gray-800'
                  }`}
                >
                  {shortName(player.name)}
                </div>
                {mins ? (
                  <div
                    className={`text-[9px] tabular-nums leading-tight ${
                      isDark ? 'text-emerald-300/90' : 'text-emerald-700'
                    }`}
                  >
                    {mins}
                  </div>
                ) : (
                  <div className={`text-[9px] leading-tight ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
                    —
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PitchMarkings({ orientation = 'landscape' }: { orientation?: 'landscape' | 'portrait' }) {
  if (orientation === 'portrait') {
    return (
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-x-[4%] top-[2.5%] bottom-[2.5%] border border-white/25" />
        <div className="absolute inset-x-[4%] top-1/2 border-t border-white/30" />
        <div className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/20" />
        <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/30" />
        <div className="absolute inset-x-[28%] top-[2.5%] h-[10%] border border-t-0 border-white/20" />
        <div className="absolute inset-x-[28%] bottom-[2.5%] h-[10%] border border-b-0 border-white/20" />
        <div className="absolute inset-x-[38%] top-[2.5%] h-[4%] border border-t-0 border-white/20" />
        <div className="absolute inset-x-[38%] bottom-[2.5%] h-[4%] border border-b-0 border-white/20" />
      </div>
    );
  }
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute inset-x-[2.5%] top-[3%] bottom-[5%] border border-white/25" />
      <div className="absolute left-1/2 top-[3%] bottom-[5%] border-l border-white/30" />
      <div className="absolute left-1/2 top-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/20" />
      <div className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/30" />
      <div className="absolute left-[2.5%] top-[32%] h-[28%] w-[8%] border border-l-0 border-white/20" />
      <div className="absolute right-[2.5%] top-[32%] h-[28%] w-[8%] border border-r-0 border-white/20" />
      <div className="absolute left-[2.5%] top-[40%] h-[12%] w-[2%] border border-l-0 border-white/20" />
      <div className="absolute right-[2.5%] top-[40%] h-[12%] w-[2%] border border-r-0 border-white/20" />
    </div>
  );
}

function TeamHeader({
  team,
  isDark,
  align = 'left',
}: {
  team: LineupTeam;
  isDark: boolean;
  align?: 'left' | 'right';
}) {
  return (
    <div
      className={`min-w-0 flex items-center gap-2 ${align === 'right' ? 'justify-end text-right' : ''}`}
    >
      {align === 'left' && team.teamLogo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={team.teamLogo} alt="" className="h-6 w-6 shrink-0 object-contain" />
      ) : null}
      <div className="min-w-0">
        <div className={`truncate font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>
          {team.teamName}
        </div>
        <div className={isDark ? 'text-gray-400' : 'text-gray-500'}>
          {team.formation ?? `${team.starters.length} starters`}
        </div>
      </div>
      {align === 'right' && team.teamLogo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={team.teamLogo} alt="" className="h-6 w-6 shrink-0 object-contain" />
      ) : null}
    </div>
  );
}

function VerticalTeamPitch({
  team,
  isDark,
  selected,
}: {
  team: LineupTeam;
  isDark: boolean;
  selected: { id: string; name: string };
}) {
  const rows = useMemo(() => buildFormationRows(team), [team]);
  return (
    <div className="w-full min-w-0">
      <div className="mb-2 flex items-center gap-2 text-xs sm:text-sm">
        <TeamHeader team={team} isDark={isDark} />
      </div>
      <div
        className={`relative w-full min-w-0 overflow-hidden rounded-2xl border ${
          isDark ? 'border-white/10 bg-[#1f5f36]' : 'border-gray-300 bg-[#2f7d46]'
        }`}
      >
        <PitchMarkings orientation="portrait" />
        <div className="relative h-[420px] w-full sm:h-[460px]">
          {rows.map((row, rowIndex) =>
            row.players.map((player, playerIndex) => {
              const { xPercent, yPercent } = getVerticalPlayerPosition(
                rowIndex,
                playerIndex,
                row.players.length,
                rows.length
              );
              return (
                <div
                  key={`${player.id}-${playerIndex}`}
                  className="absolute z-10"
                  style={{
                    left: `${xPercent}%`,
                    top: `${yPercent}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                >
                  <PlayerMarker
                    player={player}
                    isDark={isDark}
                    highlight={isSelectedPlayer(player, selected)}
                    compact
                  />
                </div>
              );
            })
          )}
        </div>
      </div>
      <BenchStrip team={team} isDark={isDark} selected={selected} />
    </div>
  );
}

function CombinedPitch({
  home,
  away,
  isDark,
  selected,
}: {
  home: LineupTeam;
  away: LineupTeam;
  isDark: boolean;
  selected: { id: string; name: string };
}) {
  const homeRows = useMemo(() => buildFormationRows(home), [home]);
  const awayRows = useMemo(() => buildFormationRows(away), [away]);

  return (
    <div className="w-full min-w-0">
      {/* Mobile: stacked full-width portrait pitches */}
      <div className="flex w-full min-w-0 flex-col gap-3 lg:hidden">
        <div
          className={`w-full min-w-0 rounded-xl border p-2 sm:p-3 ${
            isDark ? 'border-white/10 bg-[#07131f]' : 'border-gray-200 bg-gray-50/80'
          }`}
        >
          <VerticalTeamPitch team={home} isDark={isDark} selected={selected} />
        </div>
        <div
          className={`w-full min-w-0 rounded-xl border p-2 sm:p-3 ${
            isDark ? 'border-white/10 bg-[#07131f]' : 'border-gray-200 bg-gray-50/80'
          }`}
        >
          <VerticalTeamPitch team={away} isDark={isDark} selected={selected} />
        </div>
      </div>

      {/* Desktop: side-by-side landscape pitch */}
      <div
        className={`hidden w-full min-w-0 rounded-xl border p-3 sm:p-4 lg:block ${
          isDark ? 'border-white/10 bg-[#07131f]' : 'border-gray-200 bg-gray-50/80'
        }`}
      >
        <div className="mb-3 flex items-center justify-between gap-3 text-xs sm:text-sm">
          <TeamHeader team={home} isDark={isDark} />
          <div
            className={`shrink-0 text-[10px] uppercase tracking-wide sm:text-xs ${
              isDark ? 'text-gray-500' : 'text-gray-400'
            }`}
          >
            Last lineups
          </div>
          <TeamHeader team={away} isDark={isDark} align="right" />
        </div>

        <div
          className={`relative w-full min-w-0 overflow-hidden rounded-2xl border ${
            isDark ? 'border-white/10 bg-[#1f5f36]' : 'border-gray-300 bg-[#2f7d46]'
          }`}
        >
          <PitchMarkings />
          <div className="relative h-[520px] w-full">
            <PositionedTeam side="home" rows={homeRows} isDark={isDark} selected={selected} />
            <PositionedTeam side="away" rows={awayRows} isDark={isDark} selected={selected} />
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-4">
          <BenchStrip team={home} isDark={isDark} selected={selected} />
          <BenchStrip team={away} isDark={isDark} selected={selected} />
        </div>
      </div>
    </div>
  );
}

function SinglePitch({
  team,
  isDark,
  selected,
}: {
  team: LineupTeam;
  isDark: boolean;
  selected: { id: string; name: string };
}) {
  return (
    <div
      className={`w-full min-w-0 rounded-xl border p-2 sm:p-3 lg:p-4 ${
        isDark ? 'border-white/10 bg-[#07131f]' : 'border-gray-200 bg-gray-50/80'
      }`}
    >
      <VerticalTeamPitch team={team} isDark={isDark} selected={selected} />
    </div>
  );
}

function PitchSkeleton({ isDark }: { isDark: boolean }) {
  return (
    <div
      className={`w-full min-w-0 rounded-xl border p-2 sm:p-3 ${
        isDark ? 'border-white/10 bg-[#07131f]' : 'border-gray-200 bg-gray-50/80'
      }`}
    >
      <div className={`mb-3 h-8 w-full animate-pulse rounded ${isDark ? 'bg-white/10' : 'bg-gray-200'}`} />
      <div
        className={`h-[420px] w-full animate-pulse rounded-2xl sm:h-[460px] ${
          isDark ? 'bg-[#1a4d2c]' : 'bg-[#2a6b3c]'
        }`}
      />
    </div>
  );
}

export function SoccerLastLineupsCard({
  teamId,
  selectedPlayerName,
  selectedPlayerId,
  isDark = false,
  onOpponentResolved,
}: {
  isDark?: boolean;
  teamId?: number | null;
  selectedPlayerName?: string | null;
  selectedPlayerId?: string | null;
  onOpponentResolved?: (info: {
    name: string | null;
    logo: string | null;
    source: 'next' | 'last' | null;
  }) => void;
}) {
  const tid = teamId != null && Number.isFinite(teamId) ? Number(teamId) : null;
  const boot = tid != null ? readDurableLineups(tid) : null;
  const [data, setData] = useState<LastLineupsPayload | null>(() => boot?.data ?? null);
  const [loading, setLoading] = useState(() => !boot?.data?.teams?.length);

  useEffect(() => {
    if (tid == null) {
      setData(null);
      setLoading(false);
      onOpponentResolved?.({ name: null, logo: null, source: null });
      return;
    }
    const durable = readDurableLineups(tid);
    const hasSoftPaint = Boolean(durable?.data?.teams?.length);
    if (hasSoftPaint && durable) {
      setData(durable.data);
      setLoading(false);
      onOpponentResolved?.({
        name: durable.data?.opponentName ?? null,
        logo: durable.data?.opponentLogo ?? null,
        source: durable.data?.opponentSource ?? null,
      });
      if (Date.now() - durable.at < CACHE_TTL_MS) return;
    }

    let cancelled = false;
    if (!hasSoftPaint) setLoading(true);
    fetch(`/api/soccer/af/last-lineups?teamId=${tid}`, { cache: 'default' })
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as LastLineupsPayload | null;
        if (!res.ok || json?.success === false) throw new Error('lineups');
        return json;
      })
      .then((json) => {
        if (cancelled) return;
        // Never wipe a good soft-paint with an empty/slow failure payload.
        if (!json?.teams?.length) {
          if (!hasSoftPaint) {
            setData(json);
            onOpponentResolved?.({
              name: json?.opponentName ?? null,
              logo: json?.opponentLogo ?? null,
              source: json?.opponentSource ?? null,
            });
          }
          return;
        }
        writeDurableLineups(tid, json);
        setData(json);
        onOpponentResolved?.({
          name: json?.opponentName ?? null,
          logo: json?.opponentLogo ?? null,
          source: json?.opponentSource ?? null,
        });
      })
      .catch(() => {
        if (cancelled || hasSoftPaint) return;
        setData(null);
        onOpponentResolved?.({ name: null, logo: null, source: null });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tid]);

  const selected = useMemo(
    () => ({
      id: String(selectedPlayerId || '').trim(),
      name: normName(selectedPlayerName),
    }),
    [selectedPlayerId, selectedPlayerName]
  );
  const teams = data?.teams ?? [];
  const selectedTeam =
    teams.find((t) => t.teamId === data?.selectedTeamId) ?? teams[0] ?? null;
  const opponentTeam =
    teams.find((t) => selectedTeam && t.teamId !== selectedTeam.teamId) ?? teams[1] ?? null;

  return (
    <div className="w-full min-w-0 px-1.5 sm:px-3 md:px-4">
      <div className="mb-3 flex w-full items-center justify-center">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white sm:text-base">Last lineups</h3>
      </div>

      {tid == null ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">Select a player or team to see last lineups.</p>
      ) : loading && !teams.length ? (
        <PitchSkeleton isDark={isDark} />
      ) : !teams.length ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">No lineup available yet.</p>
      ) : selectedTeam && opponentTeam ? (
        <CombinedPitch home={selectedTeam} away={opponentTeam} isDark={isDark} selected={selected} />
      ) : selectedTeam ? (
        <SinglePitch team={selectedTeam} isDark={isDark} selected={selected} />
      ) : null}
    </div>
  );
}

export default SoccerLastLineupsCard;
