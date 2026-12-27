import { afterEach, expect, it, vi } from 'vitest';
import { fetchOddsApiNetNblGameLines } from '@/lib/nbl/oddsApiNet';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('stores Pinnacle NBL lines apart from the bettable books', async () => {
  vi.stubEnv('ODDS_API_NET_KEY', 'test-key');
  const urls: string[] = [];
  const item = (bookmaker: string, side: string, odds: number) => ({ bookmaker, side, odds, bet_type: 'moneyline', period: 'full time', is_available: true });
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(String(url));
    const body = String(url).includes('/odds/snapshot')
      ? { complete: true, items: ['sportsbet', 'pinnacle'].flatMap((b) => [item(b, 'home', 1.8), item(b, 'away', 2.05)]) }
      : { items: [{ event_id: 1, home_team: 'Sydney Kings', away_team: 'Melbourne United', start_time: Date.now() + 3_600_000 }] };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  const [game] = (await fetchOddsApiNetNblGameLines())!;
  expect(game!.bookmakers.map((b) => b.name)).toEqual(['SportsBet']);
  expect(game!.sharpBooks!.map((b) => b.name)).toEqual(['Pinnacle']);
  expect(urls.filter((u) => u.includes('/odds/snapshot'))).toHaveLength(1);
  expect(urls[1]).toContain('pinnacle');
});
