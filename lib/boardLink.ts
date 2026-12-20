/**
 * The survey answers a board is built from, and the link that reopens a board.
 * Safe on client and server. The link carries answers only, never an email.
 */

export const BOARD_SPORT_IDS = ['nba', 'nbl', 'afl', 'soccer', 'atp', 'wta'] as const;
export const BOARD_STAT_IDS = ['opponent', 'advanced', 'form', 'ai'] as const;
const GOAL_IDS = ['sites', 'find', 'start'] as const;

export type BoardAnswers = {
  sports: string[];
  stats: string[];
  goal?: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isVisitorId(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function pickList(raw: string | null, allowed: readonly string[]): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(',').filter((id) => allowed.includes(id)))];
}

/** Path back to the plan page with this board, e.g. /home?board=1&sports=nba&stats=form,ai&v=… */
export function boardPath(answers: BoardAnswers, visitorId?: string | null): string {
  const params = new URLSearchParams({ board: '1' });
  const sports = answers.sports.filter((id) => (BOARD_SPORT_IDS as readonly string[]).includes(id));
  const stats = answers.stats.filter((id) => (BOARD_STAT_IDS as readonly string[]).includes(id));
  if (sports.length) params.set('sports', sports.join(','));
  if (stats.length) params.set('stats', stats.join(','));
  if (answers.goal && (GOAL_IDS as readonly string[]).includes(answers.goal)) params.set('goal', answers.goal);
  if (isVisitorId(visitorId)) params.set('v', visitorId);
  return `/home?${params.toString().replace(/%2C/g, ',')}`;
}

/** Read a board link. Returns null unless it is one. Unknown ids are dropped. */
export function parseBoardParams(
  params: URLSearchParams
): { answers: BoardAnswers; visitorId: string | null } | null {
  if (params.get('board') !== '1') return null;
  const goal = params.get('goal');
  return {
    answers: {
      sports: pickList(params.get('sports'), BOARD_SPORT_IDS),
      stats: pickList(params.get('stats'), BOARD_STAT_IDS),
      ...(goal && (GOAL_IDS as readonly string[]).includes(goal) ? { goal } : {}),
    },
    visitorId: isVisitorId(params.get('v')) ? params.get('v') : null,
  };
}
