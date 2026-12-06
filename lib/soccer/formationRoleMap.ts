/**
 * Map API-Football lineup formation + grid ("row:col") → detailed role codes
 * (LB/CB/RB/LW/CAM/ST/…). AF only labels G/D/M/F; spatial order is in the grid.
 */

export type SoccerDetailedRoleCode =
  | 'GK'
  | 'LB'
  | 'RB'
  | 'CB'
  | 'LWB'
  | 'RWB'
  | 'CDM'
  | 'CM'
  | 'CAM'
  | 'LM'
  | 'RM'
  | 'LW'
  | 'RW'
  | 'ST'
  | 'CF';

type LineupSlot = {
  playerId: string;
  name?: string | null;
  pos?: string | null;
  grid?: string | null;
};

/** Known formation → role per outfield line (GK excluded), left → right. */
const FORMATION_LINES: Record<string, string[][]> = {
  '4-2-3-1': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CDM', 'CDM'],
    ['LW', 'CAM', 'RW'],
    ['ST'],
  ],
  '4-3-3': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CM', 'CM', 'CM'],
    ['LW', 'ST', 'RW'],
  ],
  '4-3-3-attack': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CM', 'CAM', 'CM'],
    ['LW', 'ST', 'RW'],
  ],
  '4-3-3-defend': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CM', 'CDM', 'CM'],
    ['LW', 'ST', 'RW'],
  ],
  '4-4-2': [
    ['LB', 'CB', 'CB', 'RB'],
    ['LM', 'CM', 'CM', 'RM'],
    ['ST', 'ST'],
  ],
  '4-4-1-1': [
    ['LB', 'CB', 'CB', 'RB'],
    ['LM', 'CM', 'CM', 'RM'],
    ['CAM'],
    ['ST'],
  ],
  '4-1-4-1': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CDM'],
    ['LM', 'CM', 'CM', 'RM'],
    ['ST'],
  ],
  '4-2-2-2': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CDM', 'CDM'],
    ['CAM', 'CAM'],
    ['ST', 'ST'],
  ],
  '4-5-1': [
    ['LB', 'CB', 'CB', 'RB'],
    ['LM', 'CM', 'CM', 'CM', 'RM'],
    ['ST'],
  ],
  '4-1-2-1-2': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CDM'],
    ['CM', 'CM'],
    ['CAM'],
    ['ST', 'ST'],
  ],
  '3-4-3': [
    ['CB', 'CB', 'CB'],
    ['LWB', 'CM', 'CM', 'RWB'],
    ['LW', 'ST', 'RW'],
  ],
  '3-4-1-2': [
    ['CB', 'CB', 'CB'],
    ['LWB', 'CM', 'CM', 'RWB'],
    ['CAM'],
    ['ST', 'ST'],
  ],
  '3-5-2': [
    ['CB', 'CB', 'CB'],
    ['LWB', 'CM', 'CDM', 'CM', 'RWB'],
    ['ST', 'ST'],
  ],
  '3-4-2-1': [
    ['CB', 'CB', 'CB'],
    ['LWB', 'CM', 'CM', 'RWB'],
    ['CAM', 'CAM'],
    ['ST'],
  ],
  '5-3-2': [
    ['LWB', 'CB', 'CB', 'CB', 'RWB'],
    ['CM', 'CM', 'CM'],
    ['ST', 'ST'],
  ],
  '5-4-1': [
    ['LWB', 'CB', 'CB', 'CB', 'RWB'],
    ['LM', 'CM', 'CM', 'RM'],
    ['ST'],
  ],
  '5-2-3': [
    ['LWB', 'CB', 'CB', 'CB', 'RWB'],
    ['CM', 'CM'],
    ['LW', 'ST', 'RW'],
  ],
  '4-2-4': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CM', 'CM'],
    ['LW', 'ST', 'ST', 'RW'],
  ],
  '4-3-1-2': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CM', 'CM', 'CM'],
    ['CAM'],
    ['ST', 'ST'],
  ],
  '4-3-2-1': [
    ['LB', 'CB', 'CB', 'RB'],
    ['CM', 'CM', 'CM'],
    ['CAM', 'CAM'],
    ['ST'],
  ],
};

const BROAD = new Set(['G', 'GK', 'D', 'DEF', 'M', 'MID', 'F', 'FW', 'FWD', 'A']);

export function normalizeFormationKey(formation: string | null | undefined): string {
  return String(formation || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/_/g, '-');
}

export function parseFormationLines(formation: string | null | undefined): number[] {
  const key = normalizeFormationKey(formation);
  if (!key) return [];
  const parts = key.split('-').map((p) => Number.parseInt(p, 10));
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n <= 0)) return [];
  return parts;
}

export function parseGrid(grid: string | null | undefined): { row: number; col: number } | null {
  const raw = String(grid || '').trim();
  const m = /^(\d+)\s*:\s*(\d+)$/.exec(raw);
  if (!m) return null;
  const row = Number.parseInt(m[1], 10);
  const col = Number.parseInt(m[2], 10);
  if (!Number.isFinite(row) || !Number.isFinite(col) || row <= 0 || col <= 0) return null;
  return { row, col };
}

/** Prefer LB/RW/… over broad G/D/M/F. */
export function soccerPositionLooksDetailed(code: string | null | undefined): boolean {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return false;
  if (BROAD.has(c)) return false;
  return true;
}

export function preferDetailedSoccerPosition(
  ...candidates: Array<string | null | undefined>
): string | null {
  const names = candidates.map((c) => String(c || '').trim()).filter(Boolean);
  if (!names.length) return null;
  const detailed = names.find((n) => soccerPositionLooksDetailed(n));
  return detailed || names[0] || null;
}

function fallbackLineRoles(count: number, lineIndex: number, lineCount: number): string[] {
  const isBack = lineIndex === 0;
  const isFront = lineIndex === lineCount - 1;
  if (isBack) {
    if (count === 5) return ['LWB', 'CB', 'CB', 'CB', 'RWB'];
    if (count === 4) return ['LB', 'CB', 'CB', 'RB'];
    if (count === 3) return ['CB', 'CB', 'CB'];
    if (count === 2) return ['CB', 'CB'];
    return Array.from({ length: count }, () => 'CB');
  }
  if (isFront) {
    if (count === 3) return ['LW', 'ST', 'RW'];
    if (count === 2) return ['ST', 'ST'];
    if (count === 1) return ['ST'];
    if (count === 4) return ['LW', 'ST', 'ST', 'RW'];
    return Array.from({ length: count }, (_, i) =>
      i === 0 ? 'LW' : i === count - 1 ? 'RW' : 'ST'
    );
  }
  // Mid bands
  if (count === 5) return ['LM', 'CM', 'CDM', 'CM', 'RM'];
  if (count === 4) return ['LWB', 'CM', 'CM', 'RWB'];
  if (count === 3) {
    // Attacking mid band often sits just behind the front.
    if (lineIndex === lineCount - 2) return ['LW', 'CAM', 'RW'];
    return ['CM', 'CM', 'CM'];
  }
  if (count === 2) return ['CDM', 'CDM'];
  if (count === 1) return lineIndex === lineCount - 2 ? ['CAM'] : ['CDM'];
  return Array.from({ length: count }, () => 'CM');
}

function rolesForFormationLine(
  formation: string | null | undefined,
  lineIndex: number,
  count: number
): string[] {
  const key = normalizeFormationKey(formation);
  const preset = FORMATION_LINES[key];
  if (preset && preset[lineIndex] && preset[lineIndex].length === count) {
    return preset[lineIndex];
  }
  // Try matching by formation digit shape even if variant suffix differs.
  const digits = parseFormationLines(formation);
  if (digits.length && digits[lineIndex] === count) {
    const exactKey = digits.join('-');
    const exact = FORMATION_LINES[exactKey];
    if (exact?.[lineIndex]?.length === count) return exact[lineIndex];
  }
  return fallbackLineRoles(count, lineIndex, Math.max(digits.length, lineIndex + 1));
}

/**
 * Assign detailed role codes to starters from formation + grid.
 * Returns map playerId → role code.
 */
export function mapLineupSlotsToDetailedRoles(opts: {
  formation: string | null | undefined;
  starters: LineupSlot[];
}): Map<string, string> {
  const out = new Map<string, string>();
  const slots = (opts.starters || [])
    .map((s) => {
      const playerId = String(s.playerId || '').trim();
      const parsed = parseGrid(s.grid);
      return playerId && parsed
        ? {
            playerId,
            pos: String(s.pos || '').trim().toUpperCase() || null,
            row: parsed.row,
            col: parsed.col,
          }
        : null;
    })
    .filter((s): s is NonNullable<typeof s> => s != null);

  if (!slots.length) return out;

  // GK row (usually row 1)
  for (const s of slots) {
    if (s.pos === 'G' || s.pos === 'GK' || s.row === 1) {
      out.set(s.playerId, 'GK');
    }
  }

  const outfield = slots
    .filter((s) => out.get(s.playerId) !== 'GK')
    .sort((a, b) => a.row - b.row || a.col - b.col);

  const rows = new Map<number, typeof outfield>();
  for (const s of outfield) {
    const list = rows.get(s.row) ?? [];
    list.push(s);
    rows.set(s.row, list);
  }

  const orderedRows = [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, players]) => players.sort((a, b) => a.col - b.col));

  const formationDigits = parseFormationLines(opts.formation);
  // If formation digits match row sizes, align 1:1; else use row order as lines.
  const lineCount =
    formationDigits.length &&
    formationDigits.length === orderedRows.length &&
    formationDigits.every((n, i) => n === orderedRows[i].length)
      ? formationDigits.length
      : orderedRows.length;

  for (let lineIndex = 0; lineIndex < orderedRows.length; lineIndex += 1) {
    const players = orderedRows[lineIndex];
    const roles = rolesForFormationLine(opts.formation, lineIndex, players.length);
    // If formation line count disagrees, still use fallback sized to this row.
    const resolved =
      roles.length === players.length
        ? roles
        : fallbackLineRoles(players.length, lineIndex, lineCount);
    for (let i = 0; i < players.length; i += 1) {
      out.set(players[i].playerId, resolved[i] || players[i].pos || 'CM');
    }
  }

  return out;
}
