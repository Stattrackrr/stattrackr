import { AsyncLocalStorage } from 'node:async_hooks';
import sharedCache from '@/lib/sharedCache';
import {
  readXgstatsDefense,
  readXgstatsLeagueIndex,
  readXgstatsPlayerShots,
  writeXgstatsDefense,
  writeXgstatsLeagueIndex,
  writeXgstatsPlayerShots,
  xgstatsPlayerShotsKey,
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
  XGSTATS_LEAGUE_SLUGS,
} from '@/lib/soccer/xgstats/leagues';
import {
  matchXgstatsTeamSlug,
  namesLooselyMatch,
  normSoccerName,
  slugifySoccerName,
} from '@/lib/soccer/xgstats/names';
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

/** Reject landing-page-only / capped crawls that miss most squad players. */
function isLeagueIndexComplete(cached: XgstatsLeagueIndexCache | null | undefined): boolean {
  if (!cached) return false;
  const teams = cached.teams?.length ?? 0;
  const players = cached.players?.length ?? 0;
  // Every covered league has ≥16 clubs and full squad crawl ≈ 400+ players.
  return teams >= 10 && players >= 100;
}

// Every player lookup searches the same small set of league indexes. Share
// completed and in-flight loads only inside this run, never with a user request.
const warmData = new AsyncLocalStorage<{
  indexes: Map<string, Promise<XgstatsLeagueIndexCache>>;
  defense: Map<string, ReturnType<typeof loadLeagueShots>>;
}>();

export function withShotChartWarm<T>(run: () => Promise<T>): Promise<T> {
  return warmData.run({ indexes: new Map(), defense: new Map() }, run);
}

async function reuseInWarm<T>(
  cache: Map<string, Promise<T>> | undefined,
  key: string,
  load: () => Promise<T>,
  complete: (value: T) => boolean
): Promise<T> {
  if (!cache) return load();
  const existing = cache.get(key);
  if (existing) return existing;
  const pending = load();
  cache.set(key, pending);
  try {
    const result = await pending;
    if (!complete(result)) cache.delete(key);
    return result;
  } catch (err) {
    cache.delete(key);
    throw err;
  }
}

function loadLeagueIndex(leagueSlug: string) {
  return reuseInWarm<XgstatsLeagueIndexCache>(
    warmData.getStore()?.indexes, leagueSlug, () => readOrBuildLeagueIndex(leagueSlug), isLeagueIndexComplete
  );
}

async function readOrBuildLeagueIndex(leagueSlug: string): Promise<XgstatsLeagueIndexCache> {
  const cached = await readXgstatsLeagueIndex(leagueSlug);
  if (isLeagueIndexComplete(cached)) return cached!;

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

  // Squad crawl — every club in the league (not a top-N cap).
  const teams = leaguePage.status === 200 ? extractXgstatsTeamLinks(leaguePage.html) : [];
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

/** All xgstats leagues we crawl — preferred league first, then the rest. */
function resolveLeagueOrder(preferred: string | null | undefined): string[] {
  const all = [...XGSTATS_LEAGUE_SLUGS];
  if (preferred && isXgstatsLeagueSlug(preferred)) {
    return [preferred, ...all.filter((s) => s !== preferred)];
  }
  return all;
}

/** Token overlap for name-order variants (Son Heung-min ↔ heung-min-son). */
function playerTokensMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const ta = normSoccerName(a)
    .split(' ')
    .filter((t) => t.length >= 2);
  const tb = normSoccerName(b)
    .split(' ')
    .filter((t) => t.length >= 2);
  if (ta.length < 2 || tb.length < 2) return false;
  const setB = new Set(tb);
  const overlap = ta.filter((t) => setB.has(t)).length;
  return overlap >= Math.min(ta.length, tb.length);
}

function matchPlayerInIndex(
  players: Array<{ id: string; slug: string; nameHint?: string | null }>,
  playerName: string,
  wantSlug: string
): { id: string; slug: string } | null {
  const hit =
    players.find((p) => p.slug === wantSlug) ||
    players.find(
      (p) =>
        namesLooselyMatch(p.nameHint, playerName) ||
        namesLooselyMatch(p.slug.replace(/-/g, ' '), playerName) ||
        playerTokensMatch(p.slug.replace(/-/g, ' '), playerName) ||
        playerTokensMatch(p.nameHint, playerName)
    );
  return hit ? { id: hit.id, slug: hit.slug } : null;
}

async function matchPlayerOnTeamPage(
  playerName: string,
  teamSlug: string
): Promise<{ id: string; slug: string } | null> {
  const wantSlug = slugifySoccerName(playerName);
  try {
    const page = await fetchXgstatsHtml(xgstatsTeamUrl(teamSlug));
    if (page.status !== 200) return null;
    return matchPlayerInIndex(
      extractXgstatsPlayerLinks(page.html).map((p) => ({
        id: p.id,
        slug: p.slug,
        nameHint: p.slug.replace(/-/g, ' '),
      })),
      playerName,
      wantSlug
    );
  } catch {
    return null;
  }
}

/**
 * Find the xgstats team slug for an AF/odds name across covered leagues.
 * Promotion/relegation and wrong AF league stamps are common — never trust
 * leagueId alone when matching the club.
 */
async function resolveTeamSlugAcrossLeagues(
  teamName: string,
  preferredLeague?: string | null
): Promise<{ leagueSlug: string; teamSlug: string } | null> {
  for (const league of resolveLeagueOrder(preferredLeague)) {
    try {
      const index = await loadLeagueIndex(league);
      const teamSlug = matchXgstatsTeamSlug(index.teams, teamName);
      if (teamSlug) return { leagueSlug: league, teamSlug };
    } catch {
      /* try next league */
    }
  }
  return null;
}

/**
 * Resolve via the club squad page using the authoritative xgstats team slug
 * (e.g. Málaga → malaga-cf, Man Utd → manchester-united) so every roster player
 * is findable — not only names on the league landing page (~30 links).
 */
async function resolvePlayerViaTeamPage(
  playerName: string,
  teamName: string | null | undefined,
  leagueSlug?: string | null
): Promise<{ id: string; slug: string } | null> {
  const team = String(teamName || '').trim();
  if (!team) return null;

  const candidates: string[] = [];
  const resolved = await resolveTeamSlugAcrossLeagues(team, leagueSlug);
  if (resolved) candidates.push(resolved.teamSlug);

  const teamSlug = slugifySoccerName(team);
  for (const guess of [
    teamSlug,
    `${teamSlug}-cf`,
    `${teamSlug}-fc`,
    `${teamSlug}-ud`,
    `${teamSlug}-cd`,
    teamSlug.replace(/-/g, ''),
  ]) {
    if (guess && !candidates.includes(guess)) candidates.push(guess);
  }

  for (const slug of candidates) {
    const hit = await matchPlayerOnTeamPage(playerName, slug);
    if (hit) return hit;
  }
  return null;
}

async function resolvePlayerInLeague(
  playerName: string,
  leagueSlug: string | null,
  teamName?: string | null
): Promise<{ id: string; slug: string } | null> {
  const wantSlug = slugifySoccerName(playerName);

  // 1) Club squad first — works for every team in every covered league.
  const viaTeam = await resolvePlayerViaTeamPage(playerName, teamName, leagueSlug);
  if (viaTeam) return viaTeam;

  // 2) Full squad-crawled indexes (preferred league, then all others).
  for (const slug of resolveLeagueOrder(leagueSlug)) {
    const index = await loadLeagueIndex(slug);
    const hit = matchPlayerInIndex(index.players, playerName, wantSlug);
    if (hit) return hit;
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

  const resolved = await resolvePlayerInLeague(playerName, leagueSlug, opts.teamName);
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
    const situationRanks: SoccerShotSituationRank[] = (cachedDef.situationRanks ?? []).map((r) => ({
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

  const { shotsByTeam, shooterCount } = await reuseInWarm(
    warmData.getStore()?.defense,
    `${leagueSlug}:${seasonYear}`,
    () => loadLeagueShots(leagueSlug, seasonYear),
    (data) => data.complete
  );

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

async function loadLeagueShots(leagueSlug: string, seasonYear: number): Promise<{
  shotsByTeam: Map<string, XgstatsShot[]>;
  shooterCount: number;
  complete: boolean;
}> {
  const index = await loadLeagueIndex(leagueSlug);
  const shooters = index.players.slice(0, 160);
  const cachedShots = await sharedCache.getJSONMany<XgstatsPlayerShotsCache>(
    shooters.map((p) => xgstatsPlayerShotsKey(p.id))
  );
  const playerCaches = await mapPool(shooters, 5, async (p, i) => {
    const cached = cachedShots[i];
    // Recheck misses before scraping: a concurrent warmer may have filled them.
    return cached && Array.isArray(cached.shots) ? cached : loadPlayerShotsById(p.id, p.slug);
  });
  const shotsByTeam = new Map<string, XgstatsShot[]>();
  let shooterCount = 0;
  for (const pc of playerCaches) {
    if (!pc?.shots?.length) continue;
    const seasonShots = filterCurrentSeasonShots(pc.shots, seasonYear);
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
  return {
    shotsByTeam, shooterCount,
    complete: isLeagueIndexComplete(index) && playerCaches.every(Boolean),
  };
}
