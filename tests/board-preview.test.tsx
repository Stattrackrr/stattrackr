import { renderToString } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CombinedPlayerProp, CombinedPropsSnapshot } from '@/lib/combinedPropsSnapshotTypes';
import type { BoardTopProp } from '@/lib/boardPreview/types';

/* ---------------------------------- mocks ---------------------------------- */

const cache = new Map<string, unknown>();
const cacheWrites: string[] = [];
vi.mock('@/lib/sharedCache', () => {
  const api = {
    getJSON: vi.fn(async (key: string) => (cache.has(key) ? cache.get(key) : null)),
    setJSON: vi.fn(async (key: string, value: unknown) => {
      cacheWrites.push(key);
      cache.set(key, value);
    }),
  };
  return { default: api, sharedCache: api };
});

let board: CombinedPropsSnapshot | null = null;
const boardLoads = vi.fn();
vi.mock('@/app/api/props/combined/route', () => ({
  GET: async () => {
    boardLoads();
    return new Response(JSON.stringify(board ?? { success: false }), { status: 200 });
  },
}));

const games = (values: number[], opponent = 'OPP') => values.map((value, i) => ({ date: `2026-12-0${i}`, opponent, value }));
const loaders = {
  nba: vi.fn(async () =>
    games([30, 22, 28, 31, 19, 27, 33, 29, 24, 35]).map((g, i) => ({ ...g, advanced: i < 8 ? 30 : i === 8 ? 26 : null }))
  ),
  nbl: vi.fn(() => games([10, 12])),
  soccer: vi.fn(async () => games([1, 0, 2]).map((g, i) => ({ ...g, advanced: [7.4, 8.6, null][i] }))),
  tennis: vi.fn(async () =>
    // Held 9 of 10 and 3 of 6 service games: 12 / 16 overall = 75%, not the 70% plain average.
    games([12, 14]).map((g, i) => ({ ...g, advanced: [90, 50][i], advancedWeight: [10, 6][i] }))
  ),
  afl: vi.fn(async () => games([25, 31]).map((g, i) => ({ ...g, advanced: [70, 80][i] }))),
};
vi.mock('@/lib/nba/dash/playerPropsList', () => ({ nbaRecentStatGames: loaders.nba }));
vi.mock('@/lib/nbl/playerPropsList', () => ({ nblRecentStatGames: loaders.nbl }));
vi.mock('@/lib/soccer/playerPropsList', () => ({ soccerRecentStatGames: loaders.soccer }));
vi.mock('@/lib/tennis/playerPropsList', () => ({ tennisRecentStatGames: loaders.tennis }));
vi.mock('@/lib/aflPropStatsCache', () => ({ aflRecentStatGames: loaders.afl }));

const NOW = Date.parse('2026-12-21T00:00:00Z');
const SOON = '2026-12-21T09:00:00Z';
const OLD = '2026-12-16T09:00:00Z';

function prop(extra: Partial<CombinedPlayerProp>): CombinedPlayerProp {
  return {
    playerName: 'Player',
    playerId: '1',
    team: 'AAA',
    opponent: 'BBB',
    statType: 'PTS',
    line: 24.5,
    overProb: 0,
    underProb: 0,
    overOdds: '-110',
    underOdds: '-110',
    impliedOverProb: 0,
    impliedUnderProb: 0,
    bestLine: 24.5,
    bookmaker: 'sportsbet',
    confidence: 'Medium',
    gameDate: SOON,
    last10HitRate: { hits: 6, total: 10 },
    last5HitRate: { hits: 3, total: 5 },
    ...extra,
  };
}

function snapshot(parts: Partial<Record<'nba' | 'nbl' | 'afl' | 'soccer' | 'tennis', CombinedPlayerProp[]>>): CombinedPropsSnapshot {
  const slice = (props: CombinedPlayerProp[] = []) => ({
    ok: true,
    status: 200,
    cached: true,
    lastUpdated: null,
    nextUpdate: null,
    ingestMessage: null,
    gameDate: null,
    noAflOdds: false,
    noTennisOdds: false,
    noNblOdds: false,
    noSoccerOdds: false,
    games: [],
    props,
  });
  return {
    success: true,
    snapshotVersion: 1,
    generatedAt: '',
    staleAt: '',
    nba: slice(parts.nba),
    afl: slice(parts.afl),
    nbl: slice(parts.nbl),
    soccer: slice(parts.soccer),
    tennis: slice(parts.tennis),
  } as CombinedPropsSnapshot;
}

beforeEach(() => {
  cache.clear();
  cacheWrites.length = 0;
  board = null;
  boardLoads.mockClear();
  Object.values(loaders).forEach((fn) => fn.mockClear());
  vi.unstubAllEnvs();
});

/* ------------------------------ shared ranking ------------------------------ */

describe('board ranking (shared with the props page)', () => {
  it('ranks full L10 samples first, then L10, L5, opponent rank and market odds', async () => {
    const { compareDefaultPropRank } = await import('@/lib/props/defaultRank');
    const rows = [
      prop({ playerName: 'short sample', last10HitRate: { hits: 5, total: 5 } }),
      prop({ playerName: 'l10 7', last10HitRate: { hits: 7, total: 10 } }),
      prop({ playerName: 'l10 9', last10HitRate: { hits: 9, total: 10 } }),
      prop({ playerName: 'l10 9 better l5', last10HitRate: { hits: 9, total: 10 }, last5HitRate: { hits: 5, total: 5 } }),
      prop({ playerName: 'l10 7 soft opp', last10HitRate: { hits: 7, total: 10 }, dvpRating: 2 }),
    ];
    expect([...rows].sort(compareDefaultPropRank).map((r) => r.playerName)).toEqual([
      'l10 9 better l5',
      'l10 9',
      'l10 7 soft opp',
      'l10 7',
      'short sample',
    ]);
  });

  it('the props page uses the shared ranking, not its own copy', async () => {
    const { readFileSync } = await import('node:fs');
    const page = readFileSync('app/props/page.tsx', 'utf8');
    expect(page.match(/sort\(compareDefaultPropRank\)/g)?.length).toBe(3);
    expect(page).not.toMatch(/function getConsensusImpliedProbabilities/);
  });
});

/* ------------------------------- picking ------------------------------- */

describe('top prop per sport', () => {
  it('picks the best upcoming stat prop, skipping win/lose markets and rows without odds', async () => {
    const { pickTopProp } = await import('@/lib/boardPreview/server');
    const picked = pickTopProp(
      [
        prop({ playerName: 'Moneyline', statType: 'moneyline', last10HitRate: { hits: 10, total: 10 } }),
        prop({ playerName: 'No odds', overOdds: 'N/A', last10HitRate: { hits: 10, total: 10 } }),
        prop({ playerName: 'Already played', gameDate: OLD, last10HitRate: { hits: 10, total: 10 } }),
        prop({ playerName: 'Best upcoming', last10HitRate: { hits: 8, total: 10 } }),
        prop({ playerName: 'Second', last10HitRate: { hits: 7, total: 10 } }),
      ],
      NOW
    );
    expect(picked).toMatchObject({ prop: { playerName: 'Best upcoming' }, upcoming: true });
  });

  it('falls back to the latest slate when no games are left today', async () => {
    const { pickTopProp } = await import('@/lib/boardPreview/server');
    const picked = pickTopProp([prop({ playerName: 'Last night', gameDate: OLD })], NOW);
    expect(picked).toMatchObject({ prop: { playerName: 'Last night' }, upcoming: false });
    expect(pickTopProp([], NOW)).toBeNull();
  });

  it('splits tennis into ATP and WTA', async () => {
    const { rowsBySport } = await import('@/lib/boardPreview/server');
    const rows = rowsBySport(
      snapshot({ tennis: [prop({ playerName: 'Sinner', team: 'ATP' }), prop({ playerName: 'Swiatek', team: 'WTA' })] })
    );
    expect(rows.atp.map((r) => r.playerName)).toEqual(['Sinner']);
    expect(rows.wta.map((r) => r.playerName)).toEqual(['Swiatek']);
  });

  it('converts odds to decimal prices', async () => {
    const { decimalPrice } = await import('@/lib/boardPreview/server');
    expect(decimalPrice('+125')).toBe(2.25);
    expect(decimalPrice('-150')).toBe(1.67);
    expect(decimalPrice('1.87')).toBe(1.87);
    expect(decimalPrice('N/A')).toBeNull();
  });

  it("hit rates come from the charted games, so the numbers match the bars", async () => {
    const { buildTopProp } = await import('@/lib/boardPreview/server');
    const top = await buildTopProp('nba', [prop({ playerName: 'Jalen Brunson', line: 26.5, last10HitRate: { hits: 1, total: 10 } })], 'http://x', NOW);
    expect(top!.games.map((g) => g.value)).toEqual([30, 22, 28, 31, 19, 27, 33, 29, 24, 35]);
    expect(top!.last10).toEqual({ hits: 7, total: 10 });
    expect(top!.last5).toEqual({ hits: 4, total: 5 }); // 27, 33, 29, 35 over 26.5
    expect(top!.last10Avg).toBe(27.8);
    expect(top!.market).toBe('Points');
    expect(top!.overPrice).toBe(1.91);
    expect(top!.keyStat).toEqual({ label: 'Usage', value: 29.6, suffix: '%' }); // the 9 games that have usage
  });

  it("each sport gets its own key stat from that sport's logs", async () => {
    const { buildTopProp } = await import('@/lib/boardPreview/server');
    const soccer = await buildTopProp('soccer', [prop({ statType: 'SHOTS', line: 0.5 })], 'http://x', NOW);
    expect(soccer!.keyStat).toEqual({ label: 'Rating', value: 8, suffix: '' });
    const atp = await buildTopProp('atp', [prop({ statType: 'gamesWon', team: 'ATP', line: 12.5 })], 'http://x', NOW);
    expect(atp!.keyStat).toEqual({ label: 'Hold %', value: 75, suffix: '%' });
    const afl = await buildTopProp('afl', [prop({ statType: 'disposals', line: 24.5 })], 'http://x', NOW);
    expect(afl!.keyStat).toEqual({ label: 'CBA %', value: 75, suffix: '%' });
  });

  it('shows no key stat when the logs do not have it', async () => {
    loaders.soccer.mockResolvedValueOnce(games([1, 2]).map((g) => ({ ...g, advanced: null })));
    const { buildTopProp } = await import('@/lib/boardPreview/server');
    const top = await buildTopProp('soccer', [prop({ statType: 'SHOTS', line: 0.5 })], 'http://x', NOW);
    expect(top!.keyStat).toBeNull();
  });

  it('still shows the prop when game logs are unavailable', async () => {
    loaders.nba.mockRejectedValueOnce(new Error('db down'));
    const { buildTopProp } = await import('@/lib/boardPreview/server');
    const top = await buildTopProp('nba', [prop({ last10HitRate: { hits: 8, total: 10 } })], 'http://x', NOW);
    expect(top).toMatchObject({ games: [], last10: { hits: 8, total: 10 } });
  });
});

/* --------------------------------- API --------------------------------- */

describe('GET /api/home-survey/board-preview', () => {
  async function get(query: string) {
    const { GET } = await import('@/app/api/home-survey/board-preview/route');
    const res = await GET(new NextRequest(`http://localhost:3000/api/home-survey/board-preview?${query}`));
    return { res, body: await res.json() };
  }

  it('returns a different top prop for each sport asked for, with that player’s games', async () => {
    board = snapshot({
      nba: [prop({ playerName: 'NBA guy', statType: 'PTS' })],
      soccer: [prop({ playerName: 'Soccer guy', statType: 'SHOTS', line: 1.5 })],
      nbl: [prop({ playerName: 'NBL guy', statType: 'points' })],
    });
    const { res, body } = await get('sports=soccer,nba,cricket');
    expect(res.status).toBe(200);
    expect(body.props.map((p: BoardTopProp) => [p.sport, p.playerName])).toEqual([
      ['soccer', 'Soccer guy'],
      ['nba', 'NBA guy'],
    ]);
    expect(loaders.soccer).toHaveBeenCalledWith('1', 'SHOTS');
    expect(loaders.nbl).not.toHaveBeenCalled();
    expect(res.headers.get('cache-control')).toContain('s-maxage');
  });

  it('only writes the shared cache in production', async () => {
    board = snapshot({ nba: [prop({ playerName: 'NBA guy' })] });
    await get('sports=nba');
    expect(cacheWrites).toEqual([]);

    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    await get('sports=nba');
    expect(cacheWrites).toEqual(['board_preview_top_v3:nba']);

    boardLoads.mockClear();
    const { body } = await get('sports=nba');
    expect(body.props[0].playerName).toBe('NBA guy');
    expect(boardLoads).not.toHaveBeenCalled(); // served from cache
    vi.resetModules();
  });

  it('returns an empty list (not an error) when the board is unavailable', async () => {
    board = null;
    const { res, body } = await get('sports=afl');
    expect(res.status).toBe(200);
    expect(body.props).toEqual([]);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });
});

/* ---------------------------------- UI ---------------------------------- */

const LIVE: BoardTopProp[] = [
  {
    sport: 'nba',
    playerName: "Nah'Shon Hyland",
    team: 'MIN',
    opponent: 'LAL',
    market: '3-Pointers',
    line: 2.5,
    overPrice: 2.3,
    bookmaker: 'ladbrokes',
    gameDate: SOON,
    headshotUrl: 'https://cdn.nba.com/x.png',
    last10: { hits: 8, total: 10 },
    last5: { hits: 4, total: 5 },
    seasonAvg: 2.7,
    last10Avg: 4,
    opponentRank: 12,
    opponentFieldSize: 30,
    keyStat: { label: 'Usage', value: 23.4, suffix: '%' },
    upcoming: true,
    games: [1, 4, 3, 3, 8, 3, 6, 7, 4, 1].map((value) => ({ date: null, opponent: 'Los Angeles Lakers', value })),
  },
  {
    sport: 'soccer',
    playerName: 'Farès Ghedjemis',
    team: 'Frosinone',
    opponent: 'Lazio',
    market: 'Shots on target',
    line: 0.5,
    overPrice: 1.62,
    bookmaker: 'tabtouch',
    gameDate: SOON,
    headshotUrl: null,
    last10: { hits: 9, total: 10 },
    last5: { hits: 5, total: 5 },
    seasonAvg: 1.5,
    last10Avg: 1.8,
    opponentRank: null,
    opponentFieldSize: null,
    keyStat: { label: 'Rating', value: 7.6, suffix: '' },
    upcoming: true,
    games: [],
  },
];

describe('board with live props', () => {
  it('shows the real top prop per sport, readable, with the rest locked', async () => {
    const { default: BoardPreview } = await import('@/components/BoardPreview');
    const html = renderToString(<BoardPreview sports={['nba', 'soccer']} stats={['form', 'opponent']} onUnlock={() => undefined} live={LIVE} />);
    expect(html).toContain('Nah&#x27;Shon Hyland');
    expect(html).toContain('3-Pointers O 2.5');
    expect(html).toContain('$2.30');
    expect(html).toContain('8/10');
    expect(html).toContain('12th');
    expect(html).toContain('Top today');
    expect(html).toContain('Farès Ghedjemis');
    expect(html).toContain('Unlock with Pro');
    expect(html).toContain('Today&#x27;s top prop for each sport you picked');
    expect(html).not.toContain('Example rows');
  });

  it("shows each sport's own key stat instead of a Model column when they picked AI models", async () => {
    const { default: BoardPreview } = await import('@/components/BoardPreview');
    const html = renderToString(<BoardPreview sports={['nba', 'soccer']} stats={['ai']} onUnlock={() => undefined} live={LIVE} />);
    expect(html).not.toContain('Model');
    expect(html).toContain('Key stat'); // mixed sports: per-row labels
    expect(html).toContain('23.4%');
    expect(html).toContain('7.6');
    expect(html).toMatch(/>Usage</);
    expect(html).toMatch(/>Rating</);
  });

  it('a single-sport board names the stat in the header', async () => {
    const { default: BoardPreview } = await import('@/components/BoardPreview');
    const html = renderToString(<BoardPreview sports={['soccer']} stats={['advanced']} onUnlock={() => undefined} live={[LIVE[1]]} />);
    expect(html).toMatch(/>Rating</);
    expect(html).not.toContain('Key stat');
  });

  it('falls back to example rows when no live props are available', async () => {
    const { default: BoardPreview } = await import('@/components/BoardPreview');
    const html = renderToString(<BoardPreview sports={['nba']} stats={['form']} onUnlock={() => undefined} live={[]} />);
    expect(html).toContain('Example rows');
  });
});

describe('mini player dashboard', () => {
  it('draws the last 10 games against the line, green over and red under', async () => {
    const { DashboardScreen } = await import('@/components/PlayerDashboardPreview');
    const html = renderToString(<DashboardScreen prop={LIVE[0]} />).replace(/<!-- -->/g, '');
    expect(html).toContain('Over 2.5 3-Pointers');
    expect(html).toContain('Last 10 games');
    expect((html.match(/data-over="true"/g) ?? []).length).toBe(8);
    expect((html.match(/data-over="false"/g) ?? []).length).toBe(2);
    expect(html).toContain('LAK'); // opponent short label
    expect(html).toContain('12th');
    expect(html).toContain('H2H, splits and model edge with Pro');
  });

  it('shows a sport tab per top prop, in a phone frame', async () => {
    const { default: PlayerDashboardPreview } = await import('@/components/PlayerDashboardPreview');
    const html = renderToString(<PlayerDashboardPreview props={LIVE} />);
    expect(html).toContain('Top prop dashboard');
    expect(html).toMatch(/role="tab"[^>]*>NBA</);
    expect(html).toMatch(/role="tab"[^>]*>Soccer</);
    expect(html).toContain('rounded-[2rem]');
  });

  it('renders nothing when there is no live prop and nothing is loading', async () => {
    const { default: PlayerDashboardPreview } = await import('@/components/PlayerDashboardPreview');
    expect(renderToString(<PlayerDashboardPreview props={[]} />)).toBe('');
  });
});
