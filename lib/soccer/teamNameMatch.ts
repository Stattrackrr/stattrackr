/**
 * Shared soccer club-name matching for props H2H, DVP, and warm prioritization.
 * Odds boards ("Athletic Bilbao") often differ from API-Football ("Athletic Club").
 */

import { memoizeName } from '@/lib/soccer/memoizeName';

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

function computeSoccerOpponentKey(value: string): string {
  let text = collapseClubInitials(normalizeToken(value))
    .replace(/\b(fc|afc|cf|sc|sk|cfc|ac|as|ss|ud|cd|rc)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const aliases: Array<[RegExp, string]> = [
    // Spain
    [/\bathletic club\b|\bathletic bilbao\b|\bbilbao\b/, 'athletic club'],
    [/\batletico madrid\b|\batleti\b/, 'atletico madrid'],
    [/\bcelta de vigo\b|\bcelta vigo\b|\brc celta\b|\bcelta\b/, 'celta vigo'],
    [/\breal madrid\b/, 'real madrid'],
    [/\bbarcelona\b|\bfc barcelona\b|\bbarca\b/, 'barcelona'],
    [/\bmalaga(?:\s+cf)?\b/, 'malaga'],
    [/\bracing(?:\s+santander|\s+de santander)?\b|\breal racing(?:\s+club)?\b/, 'racing santander'],
    [/\bdeportivo(?:\s+de)?(?:\s+la)?\s+coru[nñ]a\b|\bdepor\b/, 'deportivo coruna'],
    [/\balaves\b|\bdeportivo alaves\b/, 'alaves'],
    [/\blevante(?:\s+ud)?\b/, 'levante'],
    [/\bespanyol\b|\brcd espanyol\b/, 'espanyol'],
    // England
    [/\bmanchester united\b|\bman utd\b|\bman united\b/, 'manchester united'],
    [/\bmanchester city\b|\bman city\b/, 'manchester city'],
    [/\btottenham hotspur\b|\btottenham\b|\bspurs\b/, 'tottenham'],
    [/\bwolverhampton wanderers\b|\bwolves\b|\bwolverhampton\b/, 'wolves'],
    [/\bnottingham forest\b|\bnott'?m forest\b|\bnottingham\b/, 'nottingham'],
    [/\bbrighton(?:\s+(?:and\s+)?hove albion)?\b/, 'brighton'],
    [/\bwest ham(?:\s+united)?\b/, 'west ham'],
    [/\bleicester(?:\s+city)?\b/, 'leicester'],
    [/\bsheffield united\b|\bsheffield utd\b/, 'sheffield united'],
    [/\bsheffield wednesday\b|\bsheffield wed\b/, 'sheffield wednesday'],
    [/\bwest brom(?:wich albion)?\b/, 'west brom'],
    [/\bqueens park rangers\b|\bqpr\b/, 'qpr'],
    [/\bcoventry(?:\s+city)?\b/, 'coventry'],
    [/\bhull(?:\s+city)?\b/, 'hull'],
    [/\boxford(?:\s+united)?\b/, 'oxford'],
    [/\bnewcastle(?:\s+united)?\b/, 'newcastle'],
    [/\bipswich(?:\s+town)?\b/, 'ipswich'],
    [/\bbournemouth\b|\bafc bournemouth\b/, 'bournemouth'],
    [/\bliverpool(?:\s+fc)?\b/, 'liverpool'],
    // Italy
    [/\binter milan\b|\binternazionale\b|\binter\b/, 'inter'],
    [/\bac milan\b|\bmilan\b/, 'milan'],
    [/\bas roma\b|\broma\b/, 'roma'],
    [/\bssc napoli\b|\bnapoli\b/, 'napoli'],
    [/\bhellas verona\b|\bverona\b/, 'verona'],
    // Germany
    [/\bbayern(?:\s+munich|\s+munchen|\s+m[uü]nchen)?\b|\bfc bayern(?:\s+munich|\s+munchen|\s+m[uü]nchen)?\b/, 'bayern'],
    [/\bcomo(?:\s+1907)?\b/, 'como'],
    [/\bclub brugge(?:\s+kv)?\b|\bbrugge\b/, 'club brugge'],
    [/\bgalatasaray(?:\s+sk)?\b/, 'galatasaray'],
    [/\bfenerbahce(?:\s+sk)?\b|\bfenerbahçe\b/, 'fenerbahce'],
    [/\baek athens\b|\baek\b/, 'aek athens'],
    [/\bslavia prague\b|\bsk slavia praha\b|\bslavia praha\b/, 'slavia prague'],
    [/\bvfb stuttgart\b|\bstuttgart\b/, 'stuttgart'],
    [/\breal betis(?:\s+balompie)?\b|\bbetis\b/, 'real betis'],
    [/\blask(?:\s+linz)?\b/, 'lask'],
    [/\bbodo\/?glimt\b|\bbodø\/?glimt\b/, 'bodo glimt'],
    [/\bborussia dortmund\b|\bdortmund\b/, 'dortmund'],
    [/\bbayer(?:\s+04)?\s+leverkusen\b|\bleverkusen\b/, 'leverkusen'],
    [/\bborussia m[oö]?nchengladbach\b|\bm['’]?gladbach\b|\bmonchengladbach\b|\bgladbach\b/, 'gladbach'],
    [/\beintracht frankfurt\b|\bfrankfurt\b/, 'frankfurt'],
    [/\b(?:1\s*)?fc koln\b|\bk[oö]ln\b|\bcologne\b/, 'koln'],
    [/\b(?:1\s*)?fsv mainz(?:\s+05)?\b|\bmainz(?:\s+05)?\b/, 'mainz'],
    [/\btsg(?:\s+)?hoffenheim\b|\bhoffenheim\b/, 'hoffenheim'],
    [/\b(?:fc\s+)?st\.?\s*pauli\b|\bst pauli\b/, 'st pauli'],
    [/\b(?:1\s*)?fc heidenheim\b|\bheidenheim\b/, 'heidenheim'],
    [/\brb leipzig\b|\bleipzig\b/, 'leipzig'],
    [/\bunion berlin\b|\b1 fc union berlin\b/, 'union berlin'],
    // Netherlands
    [/\bpsv(?:\s+eindhoven)?\b/, 'psv'],
    [/\bajax(?:\s+amsterdam)?\b/, 'ajax'],
    [/\bfeyenoord(?:\s+rotterdam)?\b/, 'feyenoord'],
    [/\baz(?:\s+alkmaar)?\b/, 'az'],
    // France
    [/\bparis saint[-\s]?germain\b|\bpsg\b/, 'psg'],
    [/\bparis fc\b/, 'paris fc'],
    [/\bolympique(?:\s+de)?\s+marseille\b|\bmarseille\b/, 'marseille'],
    [/\bolympique lyonnais\b|\blyon\b/, 'lyon'],
    [/\bas monaco\b|\bmonaco\b/, 'monaco'],
    [/\blosc lille\b|\blille\b/, 'lille'],
    [/\bstade rennais?\b|\brennes\b/, 'rennes'],
    [/\brc lens\b|\blens\b/, 'lens'],
    [/\bstade brestois\b|\bbrest\b/, 'brest'],
    [/\bstade de reims\b|\breims\b/, 'reims'],
    [/\bnantes\b|\bfc nantes\b/, 'nantes'],
    [/\bmontpellier\b/, 'montpellier'],
    [/\blorient\b|\bfc lorient\b/, 'lorient'],
    [/\b(?:sm\s+)?caen\b/, 'caen'],
    [/\bmetz\b|\bfc metz\b/, 'metz'],
    // Other
    [/\bsaint louis city\b|\bst louis city\b/, 'st louis city'],
    [/\bheart of midlothian\b|\bhearts\b/, 'hearts'],
    [/\b(?:sporting\s+)?braga\b/, 'braga'],
    [/\bgenclerbirligi\b/, 'genclerbirligi'],
    [/\bcorum(?:\s+belediyespor|\s+fk)?\b/, 'corum'],
    [/\bvitoria(?:\s+guimaraes)?\b/, 'vitoria guimaraes'],
    [/\bfc dallas\b|\bdallas\b/, 'dallas'],
    [/\bsporting lisbon\b|\bsporting cp\b|\bsporting\b/, 'sporting'],
    [/\bgais\b/, 'gais'],
  ];
  for (const [pattern, canonical] of aliases) {
    if (pattern.test(text)) return canonical;
  }
  return text;
}

/**
 * Canonical opponent / club key for equality checks.
 * Keep aliases aligned with Defense-tab DVP + props logo lookup.
 */
export const normalizeSoccerOpponentKey = memoizeName(computeSoccerOpponentKey);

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
  // Require the shorter key to be meaningful (>= 6) so "city" never matches
  // Melbourne City / Manchester City / Norwich City by substring.
  const shorter = ka.length <= kb.length ? ka : kb;
  const longer = ka.length <= kb.length ? kb : ka;
  if (shorter.length >= 6 && longer.includes(shorter)) return true;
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
