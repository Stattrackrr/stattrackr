import { rankPropsBookmakerLines } from '@/lib/bookmakers';

export type TennisPaintBookmakerLine = {
  bookmaker: string;
  line: number;
  overOdds: string;
  underOdds: string;
};

type TennisPaintRow = {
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
  bookmakerLines?: Array<{
    bookmaker?: string | null;
    line?: number | null;
    overOdds?: string | null;
    underOdds?: string | null;
  }> | null;
};

function tennisPaintTipoff(value?: string | null): string {
  const raw = String(value || '').trim();
  if (!raw || raw === 'N/A') return '';
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return '';
  const date = new Date(parsed);
  const dateOnly =
    !raw.includes('T') && date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0;
  return dateOnly ? '' : raw;
}

/**
 * One key per person across name formats: API-Tennis "A. Davidovich Fokina", Odds API
 * "Alejandro Davidovich Fokina" and stored rows from either all give "a d fokina".
 */
export function tennisPlayerIdentityKey(name: string | null | undefined): string {
  const tokens = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length < 2) return tokens.join(' ');
  const last = tokens[tokens.length - 1]!;
  return [...tokens.slice(0, -1).map((token) => token[0]), last].join(' ');
}

/**
 * Stable match bucket: prefer opponent identity so empty vs filled gameId
 * for the same match cannot paint as two markets. Fall back to gameId.
 */
export function tennisPaintMatchKey(row: {
  gameId?: string | null;
  opponent?: string | null;
}): string {
  const opp = tennisPlayerIdentityKey(row.opponent);
  if (opp) return `o:${opp}`;
  const game = String(row.gameId || '').trim();
  return game ? `g:${game}` : 'o:';
}

/** Same player, match and market regardless of line. */
export function tennisPaintMarketKey(row: {
  playerName?: string | null;
  gameId?: string | null;
  opponent?: string | null;
  statType?: string | null;
}): string {
  return `${tennisPlayerIdentityKey(row.playerName)}|${tennisPaintMatchKey(row)}|${row.statType || ''}`;
}

export function tennisPaintRowKey(row: {
  playerName?: string | null;
  gameId?: string | null;
  opponent?: string | null;
  statType?: string | null;
  line?: number | null;
}): string {
  return `${tennisPaintMarketKey(row)}|${row.line ?? ''}`;
}

function normalizeBookmakerLine(
  line: {
    bookmaker?: string | null;
    line?: number | null;
    overOdds?: string | null;
    underOdds?: string | null;
  },
  fallback: { bookmaker?: string | null; line?: number | null; overOdds?: string | null; underOdds?: string | null }
): TennisPaintBookmakerLine | null {
  const bookmaker = String(line.bookmaker || fallback.bookmaker || '').trim();
  const n = Number(line.line ?? fallback.line);
  if (!bookmaker && !Number.isFinite(n)) return null;
  return {
    bookmaker,
    line: Number.isFinite(n) ? n : Number(fallback.line) || 0,
    overOdds: String(line.overOdds || fallback.overOdds || 'N/A'),
    underOdds: String(line.underOdds || fallback.underOdds || 'N/A'),
  };
}

export function bookmakerLinesFromTennisRow(row: TennisPaintRow): TennisPaintBookmakerLine[] {
  const fallback = {
    bookmaker: row.bookmaker,
    line: row.line,
    overOdds: row.overOdds,
    underOdds: row.underOdds,
  };
  const winASet = row.statType === 'setsWon' || row.statType === 'setsLost';
  if (Array.isArray(row.bookmakerLines) && row.bookmakerLines.length > 0) {
    const lines = row.bookmakerLines
      .map((line) => normalizeBookmakerLine(line, fallback))
      .filter((line): line is TennisPaintBookmakerLine => Boolean(line))
      .filter((line) => !winASet || hasPrice(line.overOdds));
    return rankPropsBookmakerLines(lines);
  }
  const single = normalizeBookmakerLine(fallback, fallback);
  if (!single || (winASet && !hasPrice(single.overOdds))) return [];
  return single.bookmaker || (single.overOdds && single.overOdds !== 'N/A') ? [single] : [];
}

function mergeBookmakerLines(
  current: TennisPaintBookmakerLine[],
  incoming: TennisPaintBookmakerLine[]
): TennisPaintBookmakerLine[] {
  const out = [...current];
  for (const line of incoming) {
    const duplicate = out.some((row) => row.bookmaker === line.bookmaker && row.line === line.line);
    if (!duplicate) out.push(line);
  }
  return out;
}

/**
 * Tennis list cache is one row per bookmaker. The props page paints one row per
 * market with `bookmakerLines`. Always run this before attach/hydrate so a raw
 * list slice cannot render as American Over/Under with a missing tipoff.
 */
export function aggregateTennisPropsForPaint<T extends TennisPaintRow>(rows: T[]): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const grouped = new Map<string, T & { bookmakerLines: TennisPaintBookmakerLine[] }>();
  for (const row of rows) {
    const key = tennisPaintRowKey(row);
    const incoming = bookmakerLinesFromTennisRow(row);
    const tipoff =
      tennisPaintTipoff(String(row.gameDate || '')) || tennisPaintTipoff(String(row.commenceTime || ''));
    const team = String(row.team || row.playerTeam || row.homeTeamCode || '').trim();
    const opponent = String(row.opponent || '').trim();
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        ...row,
        team: team || row.team,
        opponent: opponent || row.opponent,
        playerId: row.playerId != null ? String(row.playerId) : row.playerId,
        gameDate: tipoff || row.gameDate || row.commenceTime || '',
        bookmakerLines: incoming,
        bookmaker: incoming[0]?.bookmaker || row.bookmaker || '',
        overOdds: incoming[0]?.overOdds || row.overOdds || 'N/A',
        underOdds: incoming[0]?.underOdds || row.underOdds || 'N/A',
        line: incoming[0]?.line ?? row.line ?? 0,
      } as T & { bookmakerLines: TennisPaintBookmakerLine[] });
      continue;
    }
    existing.bookmakerLines = rankPropsBookmakerLines(
      mergeBookmakerLines(existing.bookmakerLines, incoming)
    );
    const existingTip = tennisPaintTipoff(String(existing.gameDate || ''));
    if (!existingTip && tipoff) existing.gameDate = tipoff;
    if (!existing.team && team) existing.team = team;
    if (!existing.opponent && opponent) existing.opponent = opponent;
    const best = existing.bookmakerLines[0];
    if (best) {
      existing.bookmaker = best.bookmaker;
      existing.overOdds = best.overOdds;
      existing.underOdds = best.underOdds;
      existing.line = best.line;
    }
  }
  return Array.from(grouped.values()).map((row) => {
    const lines = rankPropsBookmakerLines(row.bookmakerLines || []);
    const best = lines[0];
    if (!best) return { ...row, bookmakerLines: lines };
    return {
      ...row,
      bookmakerLines: lines,
      bookmaker: best.bookmaker || row.bookmaker,
      overOdds: best.overOdds || row.overOdds,
      underOdds: best.underOdds || row.underOdds,
      line: best.line ?? row.line,
    };
  });
}

function hasPrice(value: string | null | undefined): boolean {
  const raw = String(value ?? '').trim();
  return raw !== '' && raw !== 'N/A' && raw !== '—' && raw !== '-';
}

/**
 * Sets won/lost rows read as "to win a set". A row (or book) without that price would only show the
 * straight-sets side, so it is removed — this also cleans rows stored before the build-time rule.
 */
export function dropTennisWinASetRowsWithoutPrice<T extends TennisPaintRow>(rows: T[]): T[] {
  if (!Array.isArray(rows)) return [];
  const out: T[] = [];
  for (const row of rows) {
    if (row.statType !== 'setsWon' && row.statType !== 'setsLost') {
      out.push(row);
      continue;
    }
    if (!Array.isArray(row.bookmakerLines) || !row.bookmakerLines.length) {
      if (hasPrice(row.overOdds)) out.push(row);
      continue;
    }
    const lines = row.bookmakerLines.filter((line) => hasPrice(line.overOdds));
    if (!lines.length) continue;
    if (lines.length === row.bookmakerLines.length) {
      out.push(row);
      continue;
    }
    const first = lines[0]!;
    out.push({
      ...row,
      bookmakerLines: lines,
      bookmaker: first.bookmaker || row.bookmaker,
      line: first.line ?? row.line,
      overOdds: first.overOdds,
      underOdds: first.underOdds,
    });
  }
  return out;
}

/**
 * True when paint finalize must run: missing book lines/tipoff, OR the same
 * identity+match+market appears more than once (raw-name / per-book duplicates).
 */
export function tennisPropsNeedPaintAggregation(rows: TennisPaintRow[] | null | undefined): boolean {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const marketCounts = new Map<string, number>();
  for (const row of rows) {
    const hasLines = Array.isArray(row.bookmakerLines) && row.bookmakerLines.length > 0;
    const hasTipoff = Boolean(
      tennisPaintTipoff(String(row.gameDate || '')) || tennisPaintTipoff(String(row.commenceTime || ''))
    );
    if (!hasLines || !hasTipoff) return true;
    const key = tennisPaintMarketKey(row);
    marketCounts.set(key, (marketCounts.get(key) ?? 0) + 1);
  }
  for (const n of marketCounts.values()) {
    if (n > 1) return true;
  }
  return false;
}
