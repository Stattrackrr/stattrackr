/**
 * Parse the NBL.com.au roster-tracker article.
 * The live page is a Next.js shell: roster lists used to live in the HTML,
 * then moved into the article `html` payload, and can disappear entirely.
 */

export type TrackerPlayerStatus = 'contracted' | 'incoming';

export type TrackerPlayer = {
  name: string;
  status: TrackerPlayerStatus;
  note: string | null;
};

export type TrackerTeam = {
  team: string;
  headCoach: string;
  players: TrackerPlayer[];
};

export const NBL27_TRACKER_URL =
  'https://nbl.com.au/news/nbl27-roster-tracker-every-signing-extension-and-departure';

export const NBL27_COACH_TO_TEAM: Record<string, string> = {
  'trevor gleeson': 'Adelaide 36ers',
  'will weaver': 'Brisbane Bullets',
  'adam forde': 'Cairns Taipans',
  'justin tatum': 'Illawarra Hawks',
  'jacob chance': 'Melbourne United',
  'gordon herbert': 'New Zealand Breakers',
  'john rillie': 'Perth Wildcats',
  'josh king': 'South East Melbourne Phoenix',
  'brian goorjian': 'Sydney Kings',
  'scott roth': 'Tasmania JackJumpers',
};

export const NBL27_TEAM_TO_COACH: Record<string, string> = Object.fromEntries(
  Object.entries(NBL27_COACH_TO_TEAM).map(([coach, team]) => [
    team,
    coach.replace(/\b\w/g, (ch) => ch.toUpperCase()),
  ])
);

export const MIN_TRACKER_TEAMS = 8;

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\u2019/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ');
}

export function cleanText(value: string): string {
  return String(value || '')
    .replace(/[\u200b-\u200d\ufeff\u00a0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeJsonString(raw: string): string | null {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return null;
  }
}

/** Pull CMS article HTML out of a Next.js page or flight payload. */
export function extractTrackerArticleHtml(page: string): string[] {
  const chunks: string[] = [];
  const re = /"html"\s*:\s*"((?:\\.|[^"\\])*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(page))) {
    const decoded = decodeJsonString(match[1]);
    if (decoded) chunks.push(decoded);
  }
  return chunks;
}

export function trackerPageToText(page: string): string {
  const articleHtml = extractTrackerArticleHtml(page);
  return stripHtml(articleHtml.length ? articleHtml.join('\n') : page);
}

function normalizeTeamKey(value: string): string {
  return cleanText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

export function parsePlayerList(raw: string, status: TrackerPlayerStatus): TrackerPlayer[] {
  const cleaned = cleanText(raw.replace(/\n+/g, ' '));
  return cleaned
    .split(',')
    .map((part) => cleanText(part))
    .filter(Boolean)
    .map((part) => {
      const noteMatch = part.match(/\(([^)]+)\)\s*$/);
      const note = noteMatch ? cleanText(noteMatch[1]) : null;
      let name = part.replace(/\([^)]*\)\s*$/, '').replace(/\*+$/g, '');
      name = cleanText(name.replace(/,+/g, ''));
      return { name, status, note };
    })
    .filter((p) => {
      if (!p.name) return false;
      if (/^head coach$/i.test(p.name)) return false;
      if (p.note && /head coach/i.test(p.note)) return false;
      return true;
    });
}

export function parseTracker(text: string): TrackerTeam[] {
  const teams: TrackerTeam[] = [];
  const parts = text.split(/Head coach:\s*/i).slice(1);
  for (const part of parts) {
    const coachLine = part.split('\n')[0]?.trim() || '';
    const coach = coachLine.replace(/\s+/g, ' ').trim();
    const team = NBL27_COACH_TO_TEAM[coach.toLowerCase()];
    if (!team) continue;

    const contractedMatch = part.match(
      /Contracted:\s*([\s\S]*?)(?:Incoming:|Departed:|Free Agents:|Potential depth chart:|$)/i
    );
    const incomingMatch = part.match(
      /Incoming:\s*([\s\S]*?)(?:Departed:|Free Agents:|Potential depth chart:|$)/i
    );

    const contracted = contractedMatch ? parsePlayerList(contractedMatch[1], 'contracted') : [];
    const incoming = incomingMatch ? parsePlayerList(incomingMatch[1], 'incoming') : [];

    const byName = new Map<string, TrackerPlayer>();
    for (const p of [...incoming, ...contracted]) {
      const key = normalizeTeamKey(p.name);
      if (!key) continue;
      byName.set(key, p);
    }

    teams.push({
      team,
      headCoach: coach,
      players: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)),
    });
  }

  const byTeam = new Map<string, TrackerTeam>();
  for (const team of teams) byTeam.set(team.team, team);
  return [...byTeam.values()];
}

export function parseTrackerPage(page: string): TrackerTeam[] {
  return parseTracker(trackerPageToText(page));
}
