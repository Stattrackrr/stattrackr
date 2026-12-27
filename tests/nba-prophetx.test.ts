import { afterEach, expect, it, vi } from 'vitest';
import { fetchNbaOddsNetProps } from '@/lib/nba/dash/oddsApiNet';
import { nbaPlayerPropsByStat } from '@/lib/nba/dash/odds';
import { nbaBookLines, type NbaGameOdds } from '@/lib/nba/dash/oddsTypes';
import { evBooksFromLines, sharpEv } from '@/lib/sharpEv';

vi.mock('@/lib/sharedCache', () => ({ default: {} }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const tipMs = Date.now() + 3_600_000;
const pair = (bookmaker: string, metric: string, line: number, over: number, under: number) =>
  (['over', 'under'] as const).map((side) => ({
    bookmaker, metric, line: `${side} ${line}`, selection_name: `${side} ${line}`, player_name: 'lebron james',
    odds: side === 'over' ? over : under, period: 'full time', is_available: true, bet_type: 'player prop',
  }));

async function pull() {
  vi.stubEnv('ODDS_API_NET_KEY', 'test-key');
  vi.stubGlobal('fetch', async (url: string) =>
    new Response(
      JSON.stringify(
        String(url).includes('/odds/snapshot')
          ? {
              complete: true,
              bookmaker_as_of_ts_ms: { sportsbet: tipMs, prophetx: tipMs },
              items: [
                ...pair('sportsbet', 'player pra', 40.5, 1.9, 1.9),
                ...pair('tab', 'player pra', 40.5, 1.9, 1.9),
                ...pair('prophetx', 'player pra', 40.5, 1.96, 1.96),
                ...pair('prophetx', 'player pra', 45.5, 3.0, 1.3), // 10% margin: too thin
                pair('prophetx', 'player points', 25.5, 1.9, 1.9)[0], // one side only
              ],
            }
          : { items: [{ event_id: 1, home_team: 'LA Clippers', away_team: 'Philadelphia 76ers', start_time: tipMs }] }
      ),
      { status: 200 }
    )
  );
  return fetchNbaOddsNetProps([{ gameId: 'g', homeTeam: 'LA Clippers', awayTeam: 'Philadelphia 76ers', tipMs }]);
}

it('keeps ProphetX out of everything bettable', async () => {
  const res = await pull();
  expect(Object.keys(res.props.get('g')!).sort()).toEqual(['sportsbet', 'tab']);
  expect(res.bookTimes.get('g')).not.toHaveProperty('prophetx');
  expect(res.gameLines.get('g')).toEqual([]);
});

it('stores only its tight two-way lines and uses them for the EV', async () => {
  const res = await pull();
  const game = { playerProps: res.props.get('g'), sharpProps: res.sharpProps.get('g') } as NbaGameOdds;
  const books = nbaPlayerPropsByStat(game, 'LeBron James');
  const sharp = nbaPlayerPropsByStat({ ...game, playerProps: game.sharpProps }, 'LeBron James');
  expect(sharp.points).toBeUndefined();
  expect(nbaBookLines(sharp.pra![0]!).map((l) => l.line)).toEqual(['40.5']);
  const ev = sharpEv(evBooksFromLines([...books.pra!, ...sharp.pra!], nbaBookLines), 40.5)!;
  expect(ev).toMatchObject({ line: 40.5, books: 2, sharp: ['ProphetX'] });
  expect(ev.sides[0].ev).toBeCloseTo(-0.05, 2);
});
