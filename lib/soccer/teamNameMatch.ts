/**
 * Shared soccer club-name matching for props H2H, DVP, and warm prioritization.
 * Odds boards ("Athletic Bilbao") often differ from API-Football ("Athletic Club").
 */

function normalizeToken(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Collapse "s c braga" → "sc braga" so odds punctuation matches AF codes. */
function collapseClubInitials(text: string): string {
  return text
    .replace(/\b(?:[a-z](?:\s+[a-z]){1,3})\b/g, (chunk) => chunk.replace(/\s+/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Canonical opponent / club key for equality checks.
 * Keep aliases aligned with Defense-tab DVP + props logo lookup.
 */
export function normalizeSoccerOpponentKey(value: string | null | undefined): string {
  let text = collapseClubInitials(normalizeToken(value))
    .replace(/\b(fc|afc|cf|sc|sk|cfc|ac|as|ss|ud|cd|rc)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const aliases: Array<[RegExp, string]> = [
    [/\bathletic club\b|\bathletic bilbao\b|\bbilbao\b/, 'athletic club'],
    [/\batletico madrid\b|\batleti\b/, 'atletico madrid'],
    [/\bsaint louis city\b|\bst louis city\b/, 'st louis city'],
    [/\bheart of midlothian\b|\bhearts\b/, 'hearts'],
    [/\b(?:sporting\s+)?braga\b/, 'braga'],
    [/\bgenclerbirligi\b/, 'genclerbirligi'],
    [/\bcorum(?:\s+belediyespor|\s+fk)?\b/, 'corum'],
    [/\bvitoria(?:\s+guimaraes)?\b/, 'vitoria guimaraes'],
    [/\bcelta de vigo\b|\bcelta vigo\b|\brc celta\b|\bcelta\b/, 'celta vigo'],
    [/\bmanchester united\b|\bman utd\b|\bman united\b/, 'manchester united'],
    [/\bmanchester city\b|\bman city\b/, 'manchester city'],
    [/\btottenham hotspur\b|\btottenham\b|\bspurs\b/, 'tottenham'],
    [/\bwolverhampton wanderers\b|\bwolves\b|\bwolverhampton\b/, 'wolves'],
    [/\bnottingham forest\b|\bnottingham\b/, 'nottingham'],
    [/\bbrighton hove albion\b|\bbrighton\b/, 'brighton'],
    [/\binter milan\b|\binternazionale\b|\binter\b/, 'inter'],
    [/\breal madrid\b/, 'real madrid'],
    [/\bbarcelona\b|\bbarca\b/, 'barcelona'],
    [/\bfc dallas\b|\bdallas\b/, 'dallas'],
    [/\bsporting lisbon\b|\bsporting cp\b|\bsporting\b/, 'sporting'],
    [/\bparis saint germain\b|\bpsg\b/, 'psg'],
  ];
  for (const [pattern, canonical] of aliases) {
    if (pattern.test(text)) return canonical;
  }
  return text;
}

/** True when two club strings refer to the same side (odds name vs AF name). */
export function soccerTeamsMatch(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const ka = normalizeSoccerOpponentKey(a);
  const kb = normalizeSoccerOpponentKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  // Avoid ultra-short false positives ("united", "city") via includes alone.
  if (ka.length >= 4 && kb.length >= 4 && (ka.includes(kb) || kb.includes(ka))) return true;
  return false;
}

export function resolveSoccerTeamIdByName(
  teams: Array<{ teamId: number; name: string }>,
  name: string | null | undefined
): number | null {
  const want = normalizeSoccerOpponentKey(name);
  if (!want || !teams.length) return null;
  const exact = teams.find((t) => normalizeSoccerOpponentKey(t.name) === want);
  if (exact) return exact.teamId;
  const fuzzy = teams.find((t) => {
    const n = normalizeSoccerOpponentKey(t.name);
    if (!n || n.length < 4 || want.length < 4) return false;
    return n.includes(want) || want.includes(n);
  });
  return fuzzy?.teamId ?? null;
}
