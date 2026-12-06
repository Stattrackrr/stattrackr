export function normSoccerName(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(fc|afc|cf|sc|ac|as|ssc|calcio|united|city|town|hotspur)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugifySoccerName(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Loose match: exact, contains, or shared last token. */
export function namesLooselyMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normSoccerName(a);
  const nb = normSoccerName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;
  const ta = na.split(' ');
  const tb = nb.split(' ');
  const lastA = ta[ta.length - 1] || '';
  const lastB = tb[tb.length - 1] || '';
  if (lastA.length >= 4 && lastA === lastB) return true;
  return false;
}
