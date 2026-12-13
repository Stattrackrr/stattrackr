/**
 * Why starters aren't all matched to odds shots/SOT players.
 * Usage: npx tsx scripts/_probe-starter-match.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

import { normalizeSoccerOddsPlayerName } from '@/lib/soccer/oddsApiNet';
import { readSoccerOddsNetBoard } from '@/lib/soccer/oddsNetCache';
import { readSoccerAfRoster } from '@/lib/soccer/clubCache';
import { soccerClubLeagueByKey, currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';
import { isConfirmedStarter, resolveUpcomingXiForOddsGame } from '@/lib/soccer/upcomingLineups';
import { soccerTeamsMatch } from '@/lib/soccer/teamNameMatch';

function matchRoster(
  roster: Awaited<ReturnType<typeof readSoccerAfRoster>>,
  playerName: string,
  home: string,
  away: string
) {
  const want = normalizeSoccerOddsPlayerName(playerName);
  const pool = (roster?.players || []).filter(
    (p) => soccerTeamsMatch(p.teamName, home) || soccerTeamsMatch(p.teamName, away)
  );
  const exact = pool.find((p) => normalizeSoccerOddsPlayerName(p.name) === want);
  if (exact) return exact;
  const wantLast = want.split(' ').filter(Boolean).pop() || '';
  if (wantLast.length < 4) return null;
  const lastHits = pool.filter((p) => {
    const parts = normalizeSoccerOddsPlayerName(p.name).split(' ').filter(Boolean);
    return parts[parts.length - 1] === wantLast;
  });
  return lastHits.length === 1 ? lastHits[0]! : null;
}

async function main() {
  const board = await readSoccerOddsNetBoard();
  const games = (board?.games || []).filter((g) => g.leagueKey === 'epl' || g.leagueKey === 'la-liga');
  const season = currentSoccerClubSeasonYear();

  for (const game of games) {
    const league = soccerClubLeagueByKey(game.leagueKey);
    if (!league) continue;
    const tipMs = game.tipMs || Date.parse(game.commenceTime);
    const resolved = await resolveUpcomingXiForOddsGame({
      leagueKey: game.leagueKey,
      leagueId: league.leagueId,
      homeTeam: game.homeTeam,
      awayTeam: game.awayTeam,
      tipMs,
      season,
    });
    const xi = resolved?.xi;
    if (!xi?.confirmed) continue;

    const roster = await readSoccerAfRoster(league.leagueId, season);
    const boardNames: string[] = [];
    for (const players of Object.values(game.playerProps || {})) {
      for (const [name, stats] of Object.entries(players || {})) {
        if ((stats?.total_shots?.length ?? 0) > 0 || (stats?.shots_on_target?.length ?? 0) > 0) {
          boardNames.push(name);
        }
      }
    }
    const boardNorm = [...new Set(boardNames)].map((n) => ({
      raw: n,
      norm: normalizeSoccerOddsPlayerName(n),
    }));

    const starters = [...(xi.home?.starters ?? []), ...(xi.away?.starters ?? [])];
    const rows = starters.map((s) => {
      const sn = normalizeSoccerOddsPlayerName(s.name);
      const onBoard =
        boardNorm.find((b) => b.norm === sn) ||
        boardNorm.find((b) => {
          const al = b.norm.split(' ').pop() || '';
          const bl = sn.split(' ').pop() || '';
          return al.length >= 4 && al === bl;
        });
      const rosterHit = matchRoster(roster, onBoard?.raw || s.name, game.homeTeam, game.awayTeam);
      const confirmed = isConfirmedStarter(xi, rosterHit?.playerId);
      let reason = 'matched';
      if (!onBoard) reason = 'no_shots_sot_on_board';
      else if (!rosterHit) reason = 'roster_name_fail';
      else if (!confirmed) reason = 'roster_id_ne_xi_id';
      return {
        xi: s.name,
        xiId: s.playerId,
        board: onBoard?.raw ?? null,
        roster: rosterHit ? { name: rosterHit.name, id: rosterHit.playerId } : null,
        reason,
      };
    });

    const byReason: Record<string, typeof rows> = {};
    for (const r of rows) (byReason[r.reason] ??= []).push(r);

    console.log(`\n=== ${game.awayTeam} @ ${game.homeTeam} ===`);
    console.log(
      JSON.stringify(
        {
          matched: byReason.matched?.length ?? 0,
          of: starters.length,
          boardShotPlayers: boardNorm.length,
          reasons: Object.fromEntries(
            Object.entries(byReason).map(([k, v]) => [
              k,
              v.map((r) => ({
                xi: r.xi,
                xiId: r.xiId,
                board: r.board,
                roster: r.roster,
              })),
            ])
          ),
        },
        null,
        2
      )
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
