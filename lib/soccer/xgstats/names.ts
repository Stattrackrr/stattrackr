import { memoizeName } from '@/lib/soccer/memoizeName';
import { soccerTeamsMatch } from '@/lib/soccer/teamNameMatch';

/** Generic tokens that must not alone decide a loose name match. */
const GENERIC_NAME_TOKENS = new Set([
  'fc',
  'afc',
  'cf',
  'sc',
  'ac',
  'as',
  'ssc',
  'ud',
  'cd',
  'sd',
  'rcd',
  'calcio',
  'united',
  'city',
  'town',
  'hotspur',
  'club',
  'deportivo',
  'real',
  'sporting',
]);

export const normSoccerName = memoizeName((value) =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(
      /\b(fc|afc|cf|sc|ac|as|ssc|ud|cd|sd|rcd|calcio|united|city|town|hotspur|club)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim()
);

export function slugifySoccerName(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Loose match: exact, contains, or shared distinctive last token. */
export function namesLooselyMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (soccerTeamsMatch(a, b)) return true;
  const na = normSoccerName(a);
  const nb = normSoccerName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;
  const ta = na.split(' ').filter(Boolean);
  const tb = nb.split(' ').filter(Boolean);
  const lastA = ta[ta.length - 1] || '';
  const lastB = tb[tb.length - 1] || '';
  // "Athletic Club" must not match "Racing Club" via shared "club".
  if (
    lastA.length >= 4 &&
    lastA === lastB &&
    !GENERIC_NAME_TOKENS.has(lastA)
  ) {
    return true;
  }
  return false;
}

/** Match an AF/odds/display team name to an xgstats `/teams/{slug}` entry. */
export function matchXgstatsTeamSlug(
  teams: Array<{ slug: string }>,
  teamName: string | null | undefined
): string | null {
  const raw = String(teamName || '').trim();
  if (!raw || !teams.length) return null;
  const wantSlug = slugifySoccerName(raw);
  if (!wantSlug) return null;

  const exact =
    teams.find((t) => t.slug === wantSlug) ||
    teams.find((t) => t.slug === `${wantSlug}-cf`) ||
    teams.find((t) => t.slug === `${wantSlug}-fc`) ||
    teams.find((t) => t.slug === `${wantSlug}-ud`) ||
    teams.find((t) => t.slug === `${wantSlug}-cd`) ||
    teams.find((t) => t.slug.startsWith(`${wantSlug}-`)) ||
    teams.find((t) => t.slug.endsWith(`-${wantSlug}`));
  if (exact) return exact.slug;

  // AF/odds aliases (Man Utd, Spurs, Bayern Munich, PSG, …) vs xgstats slugs.
  const viaAlias = teams.find((t) => soccerTeamsMatch(raw, t.slug.replace(/-/g, ' ')));
  if (viaAlias) return viaAlias.slug;

  const wantNorm = normSoccerName(raw);
  const loose = teams.find((t) => {
    const slugNorm = normSoccerName(t.slug.replace(/-/g, ' '));
    return Boolean(wantNorm && slugNorm && (slugNorm === wantNorm || namesLooselyMatch(slugNorm, raw)));
  });
  return loose?.slug || null;
}
