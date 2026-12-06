import type { MouseEvent as ReactMouseEvent } from 'react';

export type PropsDashboardSport = 'nba' | 'afl' | 'nbl' | 'atp' | 'wta' | 'soccer';

function normalizeTennisStat(stat: string): string {
  const value = String(stat || '').trim();
  if (
    value === 'moneyline' ||
    value === 'spread' ||
    value === 'totalGames' ||
    value === 'gamesWon' ||
    value === 'gamesLost' ||
    value === 'totalSets' ||
    value === 'setsWon' ||
    value === 'setsLost'
  ) {
    return value;
  }
  const n = value.toLowerCase().replace(/\s+/g, '');
  if (n === 'totalgames') return 'totalGames';
  if (n === 'gameswon') return 'gamesWon';
  if (n === 'gameslost' || n === 'oppgameswon') return 'gamesLost';
  if (n === 'totalsets') return 'totalSets';
  if (n === 'setswon') return 'setsWon';
  if (n === 'setslost') return 'setsLost';
  return 'moneyline';
}

function normalizeAflStat(stat: string): string {
  const value = String(stat || '').trim().toLowerCase();
  if (!value) return 'disposals';
  if (value === 'disposals' || value === 'disposals_over') return 'disposals';
  if (value === 'goals_over' || value === 'anytime_goal_scorer') return 'goals';
  if (value === 'marks') return 'marks';
  if (value === 'tackles') return 'tackles';
  if (value === 'kicks') return 'kicks';
  if (value === 'handballs') return 'handballs';
  if (value === 'tog') return 'tog';
  if (value === 'inside_50s') return 'inside_50s';
  if (value === 'uncontested' || value === 'uncontested_possessions') return 'uncontested_possessions';
  if (value === 'meters_gained') return 'meters_gained';
  if (value === 'free_kicks_against') return 'free_kicks_against';
  return 'disposals';
}

function normalizeNbaStat(stat: string): string {
  const upper = String(stat || '').toUpperCase().trim();
  if (upper === 'THREES' || upper === '3PM' || upper === '3PM/A' || upper === 'FG3M') return 'fg3m';
  if (upper === 'PTS' || upper === 'POINTS') return 'pts';
  if (upper === 'REB' || upper === 'REBOUNDS') return 'reb';
  if (upper === 'AST' || upper === 'ASSISTS') return 'ast';
  if (upper === 'PRA') return 'pra';
  if (upper === 'PR') return 'pr';
  if (upper === 'PA') return 'pa';
  if (upper === 'RA') return 'ra';
  if (upper === 'STL' || upper === 'STEALS') return 'stl';
  if (upper === 'BLK' || upper === 'BLOCKS') return 'blk';
  return upper.toLowerCase();
}

export function tennisDashboardHref(opts: {
  playerName: string;
  playerId?: string | null;
  team?: string | null;
  opponent?: string | null;
  opponentIoc?: string | null;
  opponentId?: string | null;
  opponentRank?: number | null;
  statType?: string | null;
  line?: number | null;
  bookmaker?: string | null;
}): string {
  const q = new URLSearchParams();
  q.set('mode', 'player');
  q.set('name', opts.playerName);
  const tour = String(opts.team || '').trim();
  if (tour) q.set('team', tour);
  if (opts.opponent) q.set('opponent', opts.opponent);
  const oppIoc = String(opts.opponentIoc || '').trim().toUpperCase();
  if (oppIoc) q.set('oioc', oppIoc);
  const oppId = String(opts.opponentId || '').trim();
  if (oppId) q.set('oid', oppId);
  const oppRank = Number(opts.opponentRank);
  if (Number.isFinite(oppRank) && oppRank > 0) q.set('orank', String(Math.round(oppRank)));
  q.set('stat', normalizeTennisStat(String(opts.statType || '')));
  if (opts.line != null && Number.isFinite(opts.line)) q.set('line', String(opts.line));
  if (opts.playerId) q.set('pid', String(opts.playerId));
  const book = String(opts.bookmaker || '').trim();
  if (book) q.set('bookmaker', book);
  return `/tennis?${q.toString()}`;
}

export function aflDashboardHref(opts: {
  playerName: string;
  team?: string | null;
  opponent?: string | null;
  statType?: string | null;
  line?: number | null;
  bookmaker?: string | null;
}): string {
  const q = new URLSearchParams();
  q.set('mode', 'player');
  q.set('name', opts.playerName);
  if (opts.team) q.set('team', opts.team);
  if (opts.opponent) q.set('opponent', opts.opponent);
  q.set('stat', normalizeAflStat(String(opts.statType || '')));
  if (opts.line != null && Number.isFinite(opts.line)) q.set('line', String(opts.line));
  const book = String(opts.bookmaker || '').trim();
  if (book) q.set('bookmaker', book);
  return `/afl?${q.toString()}`;
}

export function nbaDashboardHref(opts: {
  playerName: string;
  playerId?: string | null;
  team?: string | null;
  opponent?: string | null;
  statType?: string | null;
  line?: number | null;
  bookmaker?: string | null;
}): string {
  const q = new URLSearchParams();
  q.set('player', opts.playerName);
  if (opts.team) q.set('team', opts.team);
  if (opts.opponent) q.set('opponent', opts.opponent);
  const pid = String(opts.playerId || '').trim();
  if (/^\d+$/.test(pid)) q.set('pid', pid);
  q.set('stat', normalizeNbaStat(String(opts.statType || '')));
  if (opts.line != null && Number.isFinite(opts.line)) q.set('line', String(opts.line));
  const bookmaker = String(opts.bookmaker || '').trim();
  if (bookmaker) q.set('bookmaker', bookmaker);
  q.set('tf', 'last10');
  return `/nba/research/dashboard?${q.toString()}`;
}

export function normalizeNblStat(stat: string): string {
  const n = String(stat || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (!n || n === 'pts' || n === 'point' || n === 'points') return 'points';
  if (n === 'reb' || n === 'rebs' || n === 'rebound' || n === 'rebounds') return 'rebounds';
  if (n === 'ast' || n === 'assist' || n === 'assists') return 'assists';
  if (
    n === 'threemade' ||
    n === 'threes' ||
    n === '3pm' ||
    n === 'fg3m' ||
    n === '3pointers' ||
    n === '3pointer'
  ) {
    return 'threeMade';
  }
  if (n === 'pra') return 'pra';
  if (n === 'pr') return 'pr';
  if (n === 'pa') return 'pa';
  if (n === 'ra') return 'ra';
  return String(stat || 'points').trim() || 'points';
}

export function nblDashboardHref(opts: {
  playerName: string;
  playerId?: string | null;
  team?: string | null;
  opponent?: string | null;
  statType?: string | null;
  line?: number | null;
  bookmaker?: string | null;
}): string {
  const q = new URLSearchParams();
  q.set('mode', 'player');
  q.set('name', opts.playerName);
  if (opts.team) q.set('team', opts.team);
  if (opts.opponent) q.set('opponent', opts.opponent);
  const pid = String(opts.playerId || '').trim();
  if (pid) q.set('pid', pid);
  const stat = normalizeNblStat(String(opts.statType || 'points'));
  q.set('stat', stat);
  if (opts.line != null && Number.isFinite(opts.line)) q.set('line', String(opts.line));
  const book = String(opts.bookmaker || '').trim();
  if (book) q.set('bookmaker', book);
  return `/nbl?${q.toString()}`;
}

/** Map props-page labels (FOULS, SOT, …) to dashboard canonical keys. */
export function normalizeSoccerPropsStat(stat: string): string {
  const raw = String(stat || '').trim();
  if (!raw) return 'goals';
  const upper = raw.toUpperCase();
  if (upper === 'SHOTS' || upper === 'TOTAL SHOTS' || upper === 'SH') return 'total_shots';
  if (upper === 'SOT' || upper === 'SHOTS ON TARGET') return 'shots_on_target';
  if (upper === 'GOALS' || upper === 'G' || upper === 'GOAL') return 'goals';
  if (upper === 'AST' || upper === 'ASSISTS' || upper === 'A') return 'assists';
  if (upper === 'TACKLES' || upper === 'TACKLES WON') return 'tackles_won';
  if (upper === 'FOULS' || upper === 'FOULS COMMITTED') return 'fouls_committed';
  if (upper === 'FOULS DRAWN' || upper === 'FOULS SUFFERED' || upper === 'FOULED') {
    return 'fouls_suffered';
  }
  if (upper === 'SAVES' || upper === 'GK SAVES' || upper === 'GOALKEEPER SAVES') {
    return 'goalkeeper_saves';
  }
  if (upper === 'CARDS' || upper === 'YELLOW' || upper === 'YELLOW CARDS') return 'yellow_cards';
  const lower = raw.toLowerCase().replace(/\s+/g, '_');
  if (lower === 'shots') return 'total_shots';
  if (lower === 'fouls') return 'fouls_committed';
  if (lower === 'saves') return 'goalkeeper_saves';
  if (lower === 'tackles') return 'tackles_won';
  return lower;
}

export function soccerDashboardHref(opts: {
  playerName: string;
  playerId?: string | null;
  team?: string | null;
  teamId?: string | number | null;
  teamHref?: string | null;
  opponent?: string | null;
  statType?: string | null;
  line?: number | null;
  bookmaker?: string | null;
}): string {
  const q = new URLSearchParams();
  q.set('mode', 'player');
  q.set('name', opts.playerName);
  if (opts.team) q.set('team', opts.team);
  if (opts.opponent) q.set('opponent', opts.opponent);
  const pid = String(opts.playerId || '').trim();
  if (pid) q.set('pid', pid);
  const teamId = String(opts.teamId || '').trim();
  if (/^\d+$/.test(teamId)) q.set('teamId', teamId);
  const teamHref = String(opts.teamHref || '').trim();
  if (teamHref) q.set('teamHref', teamHref);
  else if (/^\d+$/.test(teamId)) q.set('teamHref', `/af/team/${teamId}`);
  q.set('stat', normalizeSoccerPropsStat(String(opts.statType || 'goals')));
  if (opts.line != null && Number.isFinite(opts.line)) q.set('line', String(opts.line));
  const book = String(opts.bookmaker || '').trim();
  if (book) q.set('bookmaker', book);
  return `/soccer?${q.toString()}`;
}

export function propsDashboardHref(opts: {
  sport: PropsDashboardSport;
  playerName: string;
  playerId?: string | null;
  team?: string | null;
  teamId?: string | number | null;
  teamHref?: string | null;
  opponent?: string | null;
  opponentIoc?: string | null;
  opponentId?: string | null;
  opponentRank?: number | null;
  statType?: string | null;
  line?: number | null;
  bookmaker?: string | null;
}): string {
  if (opts.sport === 'atp' || opts.sport === 'wta') return tennisDashboardHref(opts);
  if (opts.sport === 'afl') return aflDashboardHref(opts);
  if (opts.sport === 'nbl') return nblDashboardHref(opts);
  if (opts.sport === 'soccer') return soccerDashboardHref(opts);
  return nbaDashboardHref(opts);
}

/** Left click without modifier keys — client-route; otherwise let the browser open a new tab. */
export function isUnmodifiedLeftClick(event: ReactMouseEvent | MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function eventTargetIsInteractive(event: ReactMouseEvent | MouseEvent): boolean {
  const el = event.target;
  if (!(el instanceof Element)) return false;
  return Boolean(el.closest('a, button, input, textarea, select, label'));
}
