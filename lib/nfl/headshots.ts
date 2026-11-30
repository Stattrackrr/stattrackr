/**
 * ESPN NFL player headshots for Tools (and other boards).
 * Index is a committed roster snapshot; refresh via scripts/_fetch-nfl-espn-athletes.ts.
 */

import espnAthletes from './espnAthletes.json';

type AthleteRow = { id: string; name: string; team?: string };

function normPerson(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const ATHLETES = espnAthletes as AthleteRow[];

const BY_NORM = new Map<string, AthleteRow>();
const BY_LAST = new Map<string, AthleteRow[]>();

for (const a of ATHLETES) {
  const n = normPerson(a.name);
  if (!n) continue;
  if (!BY_NORM.has(n)) BY_NORM.set(n, a);
  // Also index without periods/spaces in initials: "a j brown" → already from norm.
  const compact = n.replace(/\s+/g, '');
  if (compact && !BY_NORM.has(compact)) BY_NORM.set(compact, a);
  const parts = n.split(' ');
  const last = parts[parts.length - 1]!;
  const list = BY_LAST.get(last) || [];
  list.push(a);
  BY_LAST.set(last, list);
}

export function nflHeadshotUrl(espnAthleteId: number | string | null | undefined): string | null {
  if (espnAthleteId == null || espnAthleteId === '') return null;
  return `https://a.espncdn.com/i/headshots/nfl/players/full/${espnAthleteId}.png`;
}

/** Resolve ESPN athlete id from a board / book player name. */
export function resolveNflEspnAthleteId(name: string | null | undefined): string | null {
  const want = normPerson(String(name || ''));
  if (!want) return null;

  const exact = BY_NORM.get(want) || BY_NORM.get(want.replace(/\s+/g, ''));
  if (exact?.id) return exact.id;

  const parts = want.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1]!;
    const first = parts[0]!;
    const candidates = BY_LAST.get(last) || [];
    const initialHit = candidates.find((a) => {
      const mp = normPerson(a.name).split(/\s+/);
      return mp[0]?.[0] === first[0];
    });
    if (initialHit?.id) return initialHit.id;

    // "A J Brown" vs "AJ Brown"
    if (first.length === 1 && parts.length >= 3) {
      const glued = normPerson(`${first}${parts[1]} ${last}`);
      const hit = BY_NORM.get(glued);
      if (hit?.id) return hit.id;
    }
  }

  // Soft contains only for multi-token names when the match is unique.
  if (parts.length < 2 || want.length < 8) return null;
  let soft: AthleteRow | null = null;
  for (const a of ATHLETES) {
    const n = normPerson(a.name);
    if (n.includes(want) || want.includes(n)) {
      if (soft && soft.id !== a.id) return null;
      soft = a;
    }
  }
  return soft?.id ?? null;
}

export function nflPlayerHeadshotUrl(name: string | null | undefined): string | null {
  const id = resolveNflEspnAthleteId(name);
  return id ? nflHeadshotUrl(id) : null;
}
