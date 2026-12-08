import { isAfPlayerId, parseAfTeamId } from '@/lib/soccer/clubIds';
import { writeSoccerNextGamePrefetch } from '@/lib/soccer/nextGamePrefetch';
import { prefetchSoccerPlayerLogs } from '@/lib/soccer/playerLogsClientCache';
import {
  afSoccerPlayerPhotoUrl,
  afSoccerTeamLogoUrl,
  writeSoccerPropsSelectionPrefetch,
} from '@/lib/soccer/propsSelectionPrefetch';

/** Warm soccer dashboard data on props → dashboard navigation. Does not block routing. */
export function prefetchSoccerDashboardFromProps(options: {
  playerName: string;
  playerId?: string | null;
  team?: string | null;
  teamId?: number | null;
  opponent?: string | null;
  headshotUrl?: string | null;
  teamLogo?: string | null;
  opponentLogo?: string | null;
  position?: string | null;
  homeTeam?: string | null;
  awayTeam?: string | null;
  homeTeamLogo?: string | null;
  awayTeamLogo?: string | null;
}): void {
  const playerName = String(options.playerName || '').trim();
  const team = String(options.team || '').trim();
  const opponent = String(options.opponent || '').trim();
  const playerId = String(options.playerId || '').trim();
  const teamId =
    options.teamId != null && Number.isFinite(options.teamId)
      ? Number(options.teamId)
      : parseAfTeamId(team);
  if (!playerName && !team && teamId == null) return;

  const headshotUrl =
    String(options.headshotUrl || '').trim() || afSoccerPlayerPhotoUrl(playerId) || null;
  const home = String(options.homeTeam || '').trim();
  const away = String(options.awayTeam || '').trim();
  const homeLogo = String(options.homeTeamLogo || '').trim() || null;
  const awayLogo = String(options.awayTeamLogo || '').trim() || null;
  const teamKey = team.toLowerCase();
  const homeKey = home.toLowerCase();
  const awayKey = away.toLowerCase();
  const playerIsHome =
    Boolean(teamKey && homeKey) &&
    (teamKey === homeKey || teamKey.includes(homeKey) || homeKey.includes(teamKey));
  const playerIsAway =
    !playerIsHome &&
    Boolean(teamKey && awayKey) &&
    (teamKey === awayKey || teamKey.includes(awayKey) || awayKey.includes(teamKey));
  const teamLogo =
    String(options.teamLogo || '').trim() ||
    (playerIsHome ? homeLogo : null) ||
    (playerIsAway ? awayLogo : null) ||
    afSoccerTeamLogoUrl(teamId) ||
    homeLogo ||
    awayLogo ||
    null;
  let opponentLogo = String(options.opponentLogo || '').trim() || null;
  if (!opponentLogo) {
    opponentLogo = playerIsHome ? awayLogo : playerIsAway ? homeLogo : awayLogo || homeLogo;
  }

  // Instant header paint on the soccer dashboard (headshot + both crests + position).
  writeSoccerPropsSelectionPrefetch({
    playerId: playerId || null,
    playerName,
    team,
    teamId,
    opponent: opponent || null,
    headshotUrl,
    teamLogo,
    opponentLogo,
    position: String(options.position || '').trim() || null,
  });

  // Critical path: same in-flight + localStorage cache the dashboard reads for chart paint.
  if (isAfPlayerId(playerId)) prefetchSoccerPlayerLogs(playerId);

  if (teamId != null) {
    void fetch(`/api/soccer/af/next-game?teamId=${teamId}`, { cache: 'default' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        writeSoccerNextGamePrefetch({
          teamId,
          team: team || String(teamId),
          next_opponent: data?.next_opponent ? String(data.next_opponent) : opponent || null,
          next_game_tipoff: data?.next_game_tipoff ? String(data.next_game_tipoff) : null,
          next_game_id: data?.next_game_id ? String(data.next_game_id) : null,
          opponent_logo:
            (data?.opponent_logo ? String(data.opponent_logo) : null) || opponentLogo || null,
        });
      })
      .catch(() => {});
  } else if (opponent) {
    writeSoccerNextGamePrefetch({
      teamId: null,
      team,
      next_opponent: opponent,
      next_game_tipoff: null,
      next_game_id: null,
      opponent_logo: opponentLogo,
    });
  }

  const urls: string[] = [
    // Teams need feeders for injuries/ladder; roster stays product-sized here so
    // props→dash clicks don't contend with a multi-league roster fanout. The
    // soccer dashboard itself loads scope=with-feeders for teammates.
    '/api/soccer/af/roster?scope=all&minMatches=1',
    '/api/soccer/af/teams?scope=with-feeders',
  ];
  if (playerName && team) {
    const oddsParams = new URLSearchParams({ player: playerName, team });
    if (opponent) oddsParams.set('opponent', opponent);
    urls.push(`/api/soccer/oddsnet?${oddsParams}`);
  }
  if (teamId != null) {
    urls.push(`/api/soccer/af/last-lineups?teamId=${teamId}`);
    urls.push(`/api/soccer/af/involvement-share?teamId=${teamId}&window=last5`);
    urls.push(`/api/soccer/af/involvement-share?teamId=${teamId}&window=last10`);
  }
  if (isAfPlayerId(playerId)) {
    const profile = new URLSearchParams({
      playerId,
      timeframe: 'season',
      compare: 'team',
      v: '5',
    });
    if (teamId != null) profile.set('teamId', String(teamId));
    urls.push(`/api/soccer/af/player-profile?${profile}`);
  }
  for (const url of urls) {
    void fetch(url, { cache: 'default' }).catch(() => {});
  }
}
