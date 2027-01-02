/** Enough for every club and squad name in the covered leagues. */
const MAX_NAMES = 20_000;

/**
 * Remember the result of a pure name normalizer. Matching a player against every squad
 * normalizes the same few thousand names over and over, which dominated the soccer warm cron.
 */
export function memoizeName(
  normalize: (value: string) => string,
  maxNames = MAX_NAMES
): (value: string | null | undefined) => string {
  const seen = new Map<string, string>();
  return (value) => {
    const name = String(value || '');
    const hit = seen.get(name);
    if (hit !== undefined) return hit;
    const result = normalize(name);
    if (seen.size >= maxNames) seen.clear();
    seen.set(name, result);
    return result;
  };
}
