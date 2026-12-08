/**
 * One-shot: verify AF cup ids + odds-api.net league names for soccer cups/UEFA.
 * Usage: npx tsx -r dotenv/config scripts/_probe-soccer-cups.ts
 */
import { SOCCER_CUP_COMPETITIONS, SOCCER_FEEDER_LEAGUES } from '../lib/soccer/clubLeagues';
import { SOCCER_ODDS_NET_LEAGUE_NAMES } from '../lib/soccer/oddsApiNet';

const AF_KEY = String(process.env.API_FOOTBALL_KEY || '').trim();
const ODDS_KEY = String(process.env.ODDS_API_NET_KEY || process.env.ODDS_API_NET || '').trim();

async function afLeague(id: number) {
  const url = `https://v3.football.api-sports.io/leagues?id=${id}`;
  const res = await fetch(url, { headers: { 'x-apisports-key': AF_KEY } });
  const json = (await res.json()) as {
    response?: Array<{ league?: { id: number; name: string }; country?: { name: string } }>;
  };
  const row = json.response?.[0];
  return row
    ? { id: row.league?.id, name: row.league?.name, country: row.country?.name }
    : null;
}

async function oddsEvents(name: string) {
  const url = `https://api.odds-api.net/v1/events?sport=soccer&league=${encodeURIComponent(name)}`;
  const res = await fetch(url, { headers: { 'X-Api-Key': ODDS_KEY, Accept: 'application/json' } });
  const json = (await res.json().catch(() => null)) as { items?: unknown[] } | unknown[] | null;
  const items = Array.isArray(json) ? json : json?.items ?? [];
  return { status: res.status, count: items.length };
}

async function main() {
  console.log('=== Cups / UEFA (API-Football) ===');
  for (const cup of SOCCER_CUP_COMPETITIONS) {
    const hit = AF_KEY ? await afLeague(cup.leagueId) : null;
    console.log(
      JSON.stringify({
        key: cup.key,
        afId: cup.leagueId,
        expected: cup.name,
        af: hit,
        oddsNetName: cup.oddsNetName,
      })
    );
  }

  console.log('\n=== Feeders ===');
  for (const league of SOCCER_FEEDER_LEAGUES) {
    const hit = AF_KEY ? await afLeague(league.leagueId) : null;
    console.log(JSON.stringify({ key: league.key, afId: league.leagueId, af: hit }));
  }

  console.log('\n=== odds-api.net event counts (48h window not applied) ===');
  if (!ODDS_KEY) {
    console.log('ODDS_API_NET_KEY missing');
    return;
  }
  const names = [
    ...new Set(
      Object.values(SOCCER_ODDS_NET_LEAGUE_NAMES).concat(
        SOCCER_CUP_COMPETITIONS.map((c) => c.oddsNetName).filter((n): n is string => Boolean(n))
      )
    ),
  ];
  for (const name of names) {
    const hit = await oddsEvents(name);
    console.log(JSON.stringify({ name, ...hit }));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
