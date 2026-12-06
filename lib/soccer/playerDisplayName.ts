/**
 * Prefer full soccer player display names over AF/odds abbreviations like "D. Huijsen".
 */

const INITIAL_LAST_RE = /^[A-Za-zÀ-ÖØ-öø-ÿ]\.?\s+\S/;

export function soccerPlayerNameLooksAbbreviated(name: string | null | undefined): boolean {
  const value = String(name || '').trim();
  if (!value) return true;
  // "D. Huijsen", "D Huijsen", "A. Osorio", "M. Ødegaard"
  if (INITIAL_LAST_RE.test(value)) {
    const first = value.split(/\s+/)[0] || '';
    // Only treat as abbreviated when the first token is a bare initial (1 letter, optional '.')
    if (/^[A-Za-zÀ-ÖØ-öø-ÿ]\.?$/.test(first)) return true;
  }
  // Single token that's just an initial
  if (/^[A-Za-zÀ-ÖØ-öø-ÿ]\.?$/.test(value)) return true;
  return false;
}

function nameTokenCount(name: string): number {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

/** Pick the fuller human display name when candidates disagree. */
export function preferFullSoccerPlayerName(
  ...candidates: Array<string | null | undefined>
): string {
  const names = candidates
    .map((n) => String(n || '').trim())
    .filter(Boolean);
  if (!names.length) return '';
  let best = names[0];
  for (const next of names.slice(1)) {
    const bestAbbr = soccerPlayerNameLooksAbbreviated(best);
    const nextAbbr = soccerPlayerNameLooksAbbreviated(next);
    if (bestAbbr && !nextAbbr) {
      best = next;
      continue;
    }
    if (!bestAbbr && nextAbbr) continue;
    // Both full or both abbreviated — prefer longer / more tokens.
    const bestScore = nameTokenCount(best) * 100 + best.length;
    const nextScore = nameTokenCount(next) * 100 + next.length;
    if (nextScore > bestScore) best = next;
  }
  return best;
}
