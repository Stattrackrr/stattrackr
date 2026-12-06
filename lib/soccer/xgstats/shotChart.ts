import {
  readXgstatsDefense,
  readXgstatsLeagueIndex,
  readXgstatsPlayerShots,
  writeXgstatsDefense,
  writeXgstatsLeagueIndex,
  writeXgstatsPlayerShots,
  type XgstatsLeagueIndexCache,
  type XgstatsPlayerShotsCache,
} from '@/lib/soccer/xgstats/cache';
import {
  fetchXgstatsHtml,
  mapPool,
  xgstatsLeagueUrl,
  xgstatsPlayerUrl,
  xgstatsStatsUrl,
  xgstatsTeamUrl,
} from '@/lib/soccer/xgstats/client';
import {
  currentXgstatsSeasonYear,
  isXgstatsLeagueSlug,
  xgstatsLeagueFromAfId,
  guessXgstatsLeagueSlug,
  xgstatsSeasonLabel,
} from '@/lib/soccer/xgstats/leagues';
import { namesLooselyMatch, normSoccerName, slugifySoccerName } from '@/lib/soccer/xgstats/names';
import {
  extractXgstatsPlayerLinks,
  extractXgstatsTeamLinks,
  parseXgstatsShotsFromHtml,
} from '@/lib/soccer/xgstats/parseShots';
import type {
  SoccerShotChartDefensePayload,
  SoccerShotChartPlayerPayload,
  SoccerShotChartPoint,
  SoccerShotSituationRank,
  SoccerShotZoneId,
  SoccerShotZoneRank,
  XgstatsShot,
} from '@/lib/soccer/xgstats/types';
import {
  buildLeagueSituationDefenseRanks,
  situationLabel,
} from '@/lib/soccer/xgstats/situationStats';
import {
  SOCCER_SHOT_ZONE_IDS,
  SOCCER_SHOT_ZONE_LABELS,
  assignSoccerShotZone,
  buildZoneStats,
} from '@/lib/soccer/xgstats/zones';

function titleFromHtml(html: string): string | null {
  const m = html.match(/<title[^>]*>([^<]+)/i);
  if (!m?.[1]) return null;
  return m[1].replace(/\s*-\s*Player Statistics.*$/i, '').trim() || null;
}

function toPoints(shots: XgstatsShot[]): SoccerShotChartPoint[] {
  return shots.map((s) => ({
    x: s.x,
    y: s.y,
    outcome: s.outcome,
    xg: s.xg,
    box: s.box,
    situation: s.situation,
    body: s.body,
    season: s.season,
    opponent: s.opponent,
    zone: assignSoccerShotZone(s.x, s.y),
  }));
}

function filterCurrentSeasonShots(shots: XgstatsShot[], seasonYear = currentXgstatsSeasonYear()): XgstatsShot[] {
  const want = String(seasonYear);
  return shots.filter((s) => String(s.season || '') === want);
}

function currentSeasonLabels(_shots?: XgstatsShot[]): string[] {
  return [xgstatsSeasonLabel(currentXgstatsSeasonYear())];
}

async function loadPlayerShotsById(
  playerId: string,
  slug: string
): Promise<XgstatsPlayerShotsCache | null> {
  const cached = await readXgstatsPlayerShots(playerId);
  if (cached) return cached;

  const url = xgstatsPlayerUrl(playerId, slug);
  const page = await fetchXgstatsHtml(url);
  if (page.status !== 200) return null;
  const shots = parseXgstatsShotsFromHtml(page.html);
  const payload: XgstatsPlayerShotsCache = {
    fetchedAt: Date.now(),
    playerId,
    slug,
    url,
    playerName: titleFromHtml(page.html),
    shots,
  };
  await writeXgstatsPlayerShots(payload);
  return payload;
}

async function loadLeagueIndex(leagueSlug: string): Promise<XgstatsLeagueIndexCache> {
  const cached = await readXgstatsLeagueIndex(leagueSlug);
  if (cached) return cached;

  const [leaguePage, statsPage] = await Promise.all([
    fetchXgstatsHtml(xgstatsLeagueUrl(leagueSlug)),
    fetchXgstatsHtml(xgstatsStatsUrl()),
  ]);

  const playersMap = new Map<string, XgstatsLeagueIndexCache['players'][number]>();
  for (const page of [leaguePage, statsPage]) {
    if (page.status !== 200) continue;
    for (const p of extractXgstatsPlayerLinks(page.html)) {
      if (playersMap.has(p.id)) continue;
      playersMap.set(p.id, {
        id: p.id,
        slug: p.slug,
        href: p.href,
        nameHint: p.slug.replace(/-/g, ' '),
      });
    }
  }

  // Pull a few team squads from the league page to broaden the shooter set for defense.
  const teams = leaguePage.status === 200 ? extractXgstatsTeamLinks(leaguePage.html).slice(0, 12) : [];
  const squadPages = await mapPool(teams, 4, async (t) => fetchXgstatsHtml(xgstatsTeamUrl(t.slug)));
  for (const page of squadPages) {
    if (page.status !== 200) continue;
    for (const p of extractXgstatsPlayerLinks(page.html)) {
      if (playersMap.has(p.id)) continue;
      playersMap.set(p.id, {
        id: p.id,
        slug: p.slug,
        href: p.href,
        nameHint: p.slug.replace(/-/g, ' '),
      });
    }
  }

  const payload: XgstatsLeagueIndexCache = {
    fetchedAt: Date.now(),
    leagueSlug,
    players: [...playersMap.values()],
    teams,
  };
  await writeXgstatsLeagueIndex(payload);
  return payload;
}

async function resolvePlayerInLeague(
  playerName: string,
  leagueSlug: string | null
): Promise<{ id: string; slug: string } | null> {
  const wantSlug = slugifySoccerName(playerName);
  if (leagueSlug && isXgstatsLeagueSlug(leagueSlug)) {
    const index = await loadLeagueIndex(leagueSlug);
    const hit =
      index.players.find((p) => p.slug === wantSlug) ||
      index.players.find((p) => namesLooselyMatch(p.nameHint, playerName) || namesLooselyMatch(p.slug.replace(/-/g, ' '), playerName));
    if (hit) return { id: hit.id, slug: hit.slug };
  }

  // Broader: scan all covered league indexes (cached after first hit).
  if (!leagueSlug) {
    const leagues = [
      'premier-league',
      'la-liga',
      'serie-a',
      'bundesliga',
      'championship',
    ] as const;
    for (const slug of leagues) {
      const index = await loadLeagueIndex(slug);
      const hit =
        index.players.find((p) => p.slug === wantSlug) ||
        index.players.find((p) => namesLooselyMatch(p.nameHint, playerName));
      if (hit) return { id: hit.id, slug: hit.slug };
    }
  }
  return null;
}

function resolveLeagueSlug(opts: {
  leagueId?: number | null;
  leagueName?: string | null;
  leagueSlug?: string | null;
}): string | null {
  if (opts.leagueSlug && isXgstatsLeagueSlug(opts.leagueSlug)) return opts.leagueSlug;
  const fromId = xgstatsLeagueFromAfId(opts.leagueId ?? null);
  if (fromId) return fromId;
  return guessXgstatsLeagueSlug(opts.leagueName);
}

export async function loadSoccerPlayerShotChart(opts: {
  playerName: string;
  teamName?: string | null;
  leagueId?: number | null;
  leagueName?: string | null;
  leagueSlug?: string | null;
}): Promise<SoccerShotChartPlayerPayload> {
  const playerName = String(opts.playerName || '').trim();
  const leagueSlug = resolveLeagueSlug(opts);
  const base = {
    success: true as const,
    mode: 'player' as const,
    playerName,
    teamName: opts.teamName || null,
    leagueSlug,
  };

  if (!playerName) {
    return {
      ...base,
      xgstatsPlayerId: null,
      xgstatsUrl: null,
      shotCount: 0,
      points: [],
      zones: buildZoneStats([]),
      seasons: [],
      empty: true,
      message: 'Player name is required.',
    };
  }

  if (leagueSlug && !isXgstatsLeagueSlug(leagueSlug)) {
    return {
      ...base,
      xgstatsPlayerId: null,
      xgstatsUrl: null,
      shotCount: 0,
      points: [],
      zones: buildZoneStats([]),
      seasons: [],
      empty: true,
      message: 'Shot maps are not available for this league on xgstats.',
    };
  }

  const resolved = await resolvePlayerInLeague(playerName, leagueSlug);
  if (!resolved) {
    return {
      ...base,
      xgstatsPlayerId: null,
      xgstatsUrl: null,
      shotCount: 0,
      points: [],
      zones: buildZoneStats([]),
      seasons: [],
      empty: true,
      message: 'No shot chart available for this player.',
    };
  }

  const cached = await loadPlayerShotsById(resolved.id, resolved.slug);
  const shots = filterCurrentSeasonShots(cached?.shots || []);
  return {
    ...base,
    playerName: cached?.playerName || playerName,
    xgstatsPlayerId: resolved.id,
    xgstatsUrl: cached?.url || xgstatsPlayerUrl(resolved.id, resolved.slug),
    shotCount: shots.length,
    points: toPoints(shots),
    zones: buildZoneStats(shots),
    seasons: currentSeasonLabels(shots),
    empty: shots.length === 0,
    message: shots.length === 0 ? 'No shot chart available for this player.' : undefined,
  };
}

function emptyDefenseRanks(teamsCompared = 0): SoccerShotZoneRank[] {
  return SOCCER_SHOT_ZONE_IDS.map((zone) => ({
    zone,
    label: SOCCER_SHOT_ZONE_LABELS[zone],
    attempts: 0,
    sot: 0,
    goals: 0,
    xgSum: 0,
    share: 0,
    rank: null,
    teamsCompared,
    goalsPct: 0,
  }));
}

/** Rank clubs in-league by shots allowed per zone. #1 = fewest allowed (toughest). */
function buildLeagueDefenseRanks(
  shotsByTeam: Map<string, XgstatsShot[]>,
  teamNorm: string
): { ranks: SoccerShotZoneRank[]; teamsCompared: number; teamShots: XgstatsShot[] } {
  const teamKeys = [...shotsByTeam.keys()];
  const teamsCompared = teamKeys.length;
  const zonesByTeam = new Map<string, ReturnType<typeof buildZoneStats>>();
  for (const key of teamKeys) {
    zonesByTeam.set(key, buildZoneStats(shotsByTeam.get(key) || []));
  }

  const ranks: SoccerShotZoneRank[] = [];
  for (const zoneId of SOCCER_SHOT_ZONE_IDS) {
    const scored = teamKeys
      .map((key) => {
        const z = zonesByTeam.get(key)?.find((row) => row.zone === zoneId);
        return { key, attempts: z?.attempts || 0, row: z };
      })
      .filter((x) => x.attempts > 0)
      .sort((a, b) => a.attempts - b.attempts);

    const rankByKey = new Map<string, number>();
    let pos = 0;
    while (pos < scored.length) {
      let end = pos;
      while (end + 1 < scored.length && scored[end + 1]!.attempts === scored[pos]!.attempts) {
        end += 1;
      }
      const rank = pos + 1;
      for (let i = pos; i <= end; i += 1) rankByKey.set(scored[i]!.key, rank);
      pos = end + 1;
    }

    const mine = zonesByTeam.get(teamNorm)?.find((row) => row.zone === zoneId);
    const attempts = mine?.attempts || 0;
    const sot = mine?.sot || 0;
    const goals = mine?.goals || 0;
    const xgSum = mine?.xgSum || 0;
    const share = mine?.share || 0;
    ranks.push({
      zone: zoneId,
      label: SOCCER_SHOT_ZONE_LABELS[zoneId],
      attempts,
      sot,
      goals,
      xgSum,
      share,
      rank: attempts > 0 ? rankByKey.get(teamNorm) ?? null : null,
      teamsCompared: scored.length || teamsCompared,
      goalsPct: attempts > 0 ? (goals / attempts) * 100 : 0,
    });
  }

  return {
    ranks,
    teamsCompared,
    teamShots: shotsByTeam.get(teamNorm) || [],
  };
}

function findTeamKey(shotsByTeam: Map<string, XgstatsShot[]>, teamName: string): string | null {
  const want = normSoccerName(teamName);
  if (want && shotsByTeam.has(want)) return want;
  for (const key of shotsByTeam.keys()) {
    if (namesLooselyMatch(key, teamName)) return key;
  }
  // Last-token fallback: "Brentford FC" ↔ "brentford", "Nottingham Forest" ↔ titles.
  const wantTokens = want.split(' ').filter(Boolean);
  const wantLast = wantTokens[wantTokens.length - 1] || '';
  if (wantLast.length >= 4) {
    for (const key of shotsByTeam.keys()) {
      const keyLast = key.split(' ').filter(Boolean).pop() || '';
      if (keyLast === wantLast) return key;
    }
  }
  return null;
}

function situationRanksAreUsable(
  ranks: Array<{ rank: number | null; attempts?: number }> | null | undefined
): boolean {
  if (!Array.isArray(ranks) || ranks.length === 0) return false;
  // A poisoned cache (team key miss) writes ranks with attempts 0 / rank null for every row.
  return ranks.some((r) => r.rank != null || (r.attempts != null && r.attempts > 0));
}

export async function loadSoccerDefenseShotChart(opts: {
  teamName: string;
  leagueId?: number | null;
  leagueName?: string | null;
  leagueSlug?: string | null;
}): Promise<SoccerShotChartDefensePayload> {
  const teamName = String(opts.teamName || '').trim();
  const leagueSlug = resolveLeagueSlug(opts);
  const teamNorm = normSoccerName(teamName);

  const base = {
    success: true as const,
    mode: 'defense' as const,
    team: teamName,
    leagueSlug,
  };

  if (!teamName) {
    return {
      ...base,
      shotCount: 0,
      shooterCount: 0,
      teamsCompared: 0,
      points: [],
      zones: buildZoneStats([]),
      ranks: emptyDefenseRanks(),
      seasons: [],
      empty: true,
      message: 'Opponent team is required.',
    };
  }

  if (!leagueSlug || !isXgstatsLeagueSlug(leagueSlug)) {
    return {
      ...base,
      shotCount: 0,
      shooterCount: 0,
      teamsCompared: 0,
      points: [],
      zones: buildZoneStats([]),
      ranks: emptyDefenseRanks(),
      seasons: [],
      empty: true,
      message: 'Opponent defense shot map needs a covered domestic league.',
    };
  }

  const seasonYear = currentXgstatsSeasonYear();
  const cachedDef = await readXgstatsDefense(leagueSlug, teamNorm, seasonYear);
  // Require usable situationRanks (not an empty/poisoned team-key miss).
  if (
    cachedDef &&
    Array.isArray(cachedDef.ranks) &&
    cachedDef.ranks.length &&
    situationRanksAreUsable(cachedDef.situationRanks)
  ) {
    const shots = filterCurrentSeasonShots(cachedDef.shots, seasonYear);
    const zones = buildZoneStats(shots);
    const situationRanks: SoccerShotSituationRank[] = cachedDef.situationRanks.map((r) => ({
      type: r.type,
      label: situationLabel(r.type),
      attempts: r.attempts,
      rank: r.rank,
      teamsCompared: r.teamsCompared,
      leagueAvg: r.leagueAvg ?? null,
    }));
    return {
      ...base,
      shotCount: shots.length,
      shooterCount: cachedDef.shooterCount,
      teamsCompared: cachedDef.teamsCompared || cachedDef.ranks[0]?.teamsCompared || 0,
      points: toPoints(shots),
      zones,
      ranks: cachedDef.ranks.map((r) => ({
        zone: r.zone as SoccerShotZoneId,
        label: SOCCER_SHOT_ZONE_LABELS[r.zone as SoccerShotZoneId] || r.zone,
        attempts: r.attempts,
        sot: r.sot,
        goals: r.goals,
        xgSum: r.xgSum,
        share: r.share,
        rank: r.rank,
        teamsCompared: r.teamsCompared,
        goalsPct: r.goalsPct,
      })),
      situationRanks,
      seasons: currentSeasonLabels(shots),
      empty: shots.length === 0,
      message: shots.length === 0 ? 'No opponent shot chart available.' : undefined,
    };
  }

  const index = await loadLeagueIndex(leagueSlug);
  // Wider sample so opp situation ranks cover most clubs (was 80 → sparse N/A).
  const shooters = index.players.slice(0, 160);
  const playerCaches = await mapPool(shooters, 5, async (p) => loadPlayerShotsById(p.id, p.slug));

  const shotsByTeam = new Map<string, XgstatsShot[]>();
  let shooterCount = 0;
  for (const pc of playerCaches) {
    if (!pc?.shots?.length) continue;
    const seasonShots = filterCurrentSeasonShots(pc.shots, seasonYear);
    if (!seasonShots.length) continue;
    let contributed = false;
    for (const shot of seasonShots) {
      if (shot.league && shot.league !== leagueSlug) continue;
      const opp = normSoccerName(shot.opponent);
      if (!opp) continue;
      const list = shotsByTeam.get(opp) || [];
      list.push(shot);
      shotsByTeam.set(opp, list);
      contributed = true;
    }
    if (contributed) shooterCount += 1;
  }

  const teamKey = findTeamKey(shotsByTeam, teamName);
  if (!teamKey) {
    return {
      ...base,
      shotCount: 0,
      shooterCount,
      teamsCompared: shotsByTeam.size,
      points: [],
      zones: buildZoneStats([]),
      ranks: emptyDefenseRanks(shotsByTeam.size),
      situationRanks: [],
      seasons: [],
      empty: true,
      message: `No opponent shot chart matched for ${teamName}.`,
    };
  }

  const { ranks, teamsCompared, teamShots } = buildLeagueDefenseRanks(shotsByTeam, teamKey);
  const situationRanks = buildLeagueSituationDefenseRanks(shotsByTeam, teamKey);

  // Only persist when situation ranks are usable — avoid poisoning Redis with all-null Opp.
  if (situationRanksAreUsable(situationRanks)) {
    await writeXgstatsDefense({
      fetchedAt: Date.now(),
      team: teamNorm,
      leagueSlug,
      seasonYear,
      shots: teamShots,
      shooterCount,
      teamsCompared,
      ranks: ranks.map((r) => ({
        zone: r.zone,
        rank: r.rank,
        teamsCompared: r.teamsCompared,
        attempts: r.attempts,
        sot: r.sot,
        goals: r.goals,
        xgSum: r.xgSum,
        share: r.share,
        goalsPct: r.goalsPct,
      })),
      situationRanks: situationRanks.map((r) => ({
        type: r.type,
        rank: r.rank,
        teamsCompared: r.teamsCompared,
        attempts: r.attempts,
        leagueAvg: r.leagueAvg,
      })),
    });
  }

  return {
    ...base,
    shotCount: teamShots.length,
    shooterCount,
    teamsCompared,
    points: toPoints(teamShots),
    zones: buildZoneStats(teamShots),
    ranks,
    situationRanks,
    seasons: currentSeasonLabels(teamShots),
    empty: teamShots.length === 0,
    message: teamShots.length === 0 ? 'No opponent shot chart available.' : undefined,
  };
}
