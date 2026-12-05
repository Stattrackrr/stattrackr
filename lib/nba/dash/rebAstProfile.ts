/**
 * Rebound & Assist Profile: player tracking stats vs team or position baseline.
 * Timeframes: last game played (l1), last 5 team games (l5), season averages.
 */
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getNbaClubById, NBA_CURRENT_SEASON_YEAR } from '@/lib/nba/dash/teams';
import { NBA_DASH_CACHE, nbaDashCached } from '@/lib/nba/dash/responseCache';
import { getNbaSeasonDataset, type NbaSeasonDataset } from '@/lib/nba/dash/season';
import type { NbaGameLogRow } from '@/lib/nba/dash/types';

export type RebAstTimeframe = 'l1' | 'l5' | 'season';
export type RebAstCompare = 'team' | 'position';

export type RebAstProfileStats = {
  rebounds: number | null;
  potentialRebounds: number | null;
  contestedRebounds: number | null;
  avgRebDistance: number | null;
  orebChances: number | null;
  drebChances: number | null;
  assists: number | null;
  potentialAssists: number | null;
  assistToPassPct: number | null;
  secondaryAssists: number | null;
  ftAssists: number | null;
};

export type RebAstProfilePayload = {
  season: number;
  playerId: string;
  playerName: string | null;
  teamId: number | null;
  teamName: string | null;
  position: string | null;
  timeframe: RebAstTimeframe;
  compare: RebAstCompare;
  /** @deprecated use compareAvg — kept for older clients */
  teamAvg: RebAstProfileStats;
  player: RebAstProfileStats;
  compareAvg: RebAstProfileStats;
  compareLabel: string;
  compareCount: number;
  teammateCount: number;
  /** Player sample size for the active timeframe (games played / window size). */
  sampleGames: number | null;
  /** Per-stat ceiling for radar normalization: max among peer set + player. */
  scaleMax: RebAstProfileStats;
};

type StatsBlob = Record<string, unknown>;

const n = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

const MIN_GP = 5;

export function emptyRebAstStats(): RebAstProfileStats {
  return {
    rebounds: null,
    potentialRebounds: null,
    contestedRebounds: null,
    avgRebDistance: null,
    orebChances: null,
    drebChances: null,
    assists: null,
    potentialAssists: null,
    assistToPassPct: null,
    secondaryAssists: null,
    ftAssists: null,
  };
}

function fromAverages(
  base: StatsBlob | null | undefined,
  passing: StatsBlob | null | undefined,
  rebounding: StatsBlob | null | undefined
): RebAstProfileStats {
  return {
    rebounds: n(rebounding?.reb) ?? n(base?.reb),
    potentialRebounds: n(rebounding?.reb_chances),
    contestedRebounds: n(rebounding?.reb_contest),
    avgRebDistance: n(rebounding?.avg_reb_dist),
    orebChances: n(rebounding?.oreb_chances),
    drebChances: n(rebounding?.dreb_chances),
    assists: n(passing?.ast) ?? n(base?.ast),
    potentialAssists: n(passing?.potential_ast),
    assistToPassPct: n(passing?.ast_to_pass_pct),
    secondaryAssists: n(passing?.secondary_ast),
    ftAssists: n(passing?.ft_ast),
  };
}

/** Game-log tracking (contested reb / avg distance not available per game). */
function fromGameLog(g: NbaGameLogRow | null | undefined): RebAstProfileStats {
  if (!g) return emptyRebAstStats();
  const ast = n(g.assists);
  const passes = n(g.passes);
  return {
    rebounds: n(g.rebounds),
    potentialRebounds: n(g.potentialRebounds),
    contestedRebounds: null,
    avgRebDistance: null,
    orebChances: n(g.potentialOffRebounds),
    drebChances: n(g.potentialDefRebounds),
    assists: ast,
    potentialAssists: n(g.potentialAssists),
    assistToPassPct:
      ast != null && passes != null && passes > 0 ? ast / passes : null,
    secondaryAssists: n(g.secondaryAssists),
    ftAssists: n(g.ftAssists),
  };
}

function avgStats(rows: RebAstProfileStats[]): RebAstProfileStats {
  const out = emptyRebAstStats();
  const keys = Object.keys(out) as Array<keyof RebAstProfileStats>;
  for (const key of keys) {
    const vals = rows.map((r) => r[key]).filter((v): v is number => v != null && Number.isFinite(v));
    out[key] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  return out;
}

function maxStats(rows: RebAstProfileStats[]): RebAstProfileStats {
  const out = emptyRebAstStats();
  const keys = Object.keys(out) as Array<keyof RebAstProfileStats>;
  for (const key of keys) {
    const vals = rows.map((r) => r[key]).filter((v): v is number => v != null && Number.isFinite(v));
    out[key] = vals.length ? Math.max(...vals) : null;
  }
  return out;
}

function scaleCeiling(
  player: RebAstProfileStats,
  compareAvg: RebAstProfileStats,
  peerProfiles: RebAstProfileStats[]
): RebAstProfileStats {
  return maxStats([player, compareAvg, ...peerProfiles]);
}

function positionGroupLabel(family: 'G' | 'F' | 'C' | 'U'): string {
  if (family === 'C') return 'Centers (10+ MPG)';
  if (family === 'F') return 'Forwards (10+ MPG)';
  if (family === 'G') return 'Guards (10+ MPG)';
  return 'Position average';
}

/**
 * Minutes from a season-averages blob.
 * BDL often stores `min` as a string ("24.5" or "24:30") — Number("24:30") is NaN,
 * which previously made every peer look like 0 MPG and poisoned the position average.
 */
function parseMinutes(v: unknown): number {
  if (v == null || v === '') return 0;
  if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, v);
  const s = String(v).trim();
  if (!s) return 0;
  if (s.includes(':')) {
    const [m, sec] = s.split(':');
    const mins = Number(m);
    const seconds = Number(sec);
    if (!Number.isFinite(mins)) return 0;
    return Math.max(0, mins + (Number.isFinite(seconds) ? seconds / 60 : 0));
  }
  const x = Number(s);
  return Number.isFinite(x) ? Math.max(0, x) : 0;
}

function minutesOf(blob: StatsBlob | null | undefined): number {
  return parseMinutes(blob?.min ?? blob?.minutes);
}

/** Minimum MPG to count in the position-average baseline. */
const POSITION_AVG_MIN_MINUTES = 10;
/** Pool for radar scale ceiling. */
const POSITION_SCALE_MIN_MINUTES = 10;

function avgGameLogs(logs: NbaGameLogRow[]): RebAstProfileStats {
  if (!logs.length) return emptyRebAstStats();
  return avgStats(logs.map((g) => fromGameLog(g)));
}

function gpOf(blob: StatsBlob | null | undefined): number {
  return n(blob?.gp) ?? 0;
}

/** Coarse position bucket for peer comparison (G / F / C). */
export function rebAstPositionFamily(pos: string | null | undefined): 'G' | 'F' | 'C' | 'U' {
  const raw = String(pos || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (!raw) return 'U';
  // Treat C-F / F-C hybrids as Centers so Wemby, AD, etc. sit with Queta.
  if (raw.includes('C')) return 'C';
  if (raw.includes('G') && raw.includes('F')) return 'G';
  if (raw.includes('F')) return 'F';
  if (raw.includes('G')) return 'G';
  return 'U';
}

/** True when peer belongs in the player's position comparison pool. */
export function isRebAstPositionPeer(
  playerPos: string | null | undefined,
  peerPos: string | null | undefined
): boolean {
  const pf = rebAstPositionFamily(playerPos);
  const peer = rebAstPositionFamily(peerPos);
  if (pf === 'U' || peer === 'U') return false;
  return pf === peer;
}

function parseTimeframe(v: unknown): RebAstTimeframe {
  const s = String(v || '').toLowerCase();
  if (s === 'l1' || s === 'last' || s === 'last1') return 'l1';
  if (s === 'l5' || s === 'last5') return 'l5';
  return 'season';
}

function parseCompare(v: unknown): RebAstCompare {
  const s = String(v || '').toLowerCase();
  if (s === 'position' || s === 'pos') return 'position';
  return 'team';
}

type AvgBundle = { base?: StatsBlob; passing?: StatsBlob; rebounding?: StatsBlob };

async function loadSeasonBundles(playerIds: number[], season: number): Promise<Map<number, AvgBundle>> {
  const byPlayer = new Map<number, AvgBundle>();
  if (!playerIds.length) return byPlayer;
  const chunk = 80;
  for (let i = 0; i < playerIds.length; i += chunk) {
    const slice = playerIds.slice(i, i + chunk);
    const { data, error } = await supabaseAdmin
      .from('nba_player_season_averages')
      .select('player_id, category, stat_type, stats')
      .eq('season', season)
      .eq('season_type', 'regular')
      .in('player_id', slice)
      .in('category', ['general', 'tracking']);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      const id = Number(row.player_id);
      const entry = byPlayer.get(id) ?? {};
      const s = (row.stats ?? {}) as StatsBlob;
      if (row.category === 'general' && row.stat_type === 'base') entry.base = s;
      if (row.category === 'tracking' && row.stat_type === 'passing') entry.passing = s;
      if (row.category === 'tracking' && row.stat_type === 'rebounding') entry.rebounding = s;
      byPlayer.set(id, entry);
    }
  }
  return byPlayer;
}

function profilesFromBundles(
  byPlayer: Map<number, AvgBundle>,
  opts?: { excludeId?: number; minMinutes?: number; requireMinutes?: boolean }
): RebAstProfileStats[] {
  const minMinutes = opts?.minMinutes ?? POSITION_AVG_MIN_MINUTES;
  const requireMinutes = opts?.requireMinutes ?? true;
  const profiles: RebAstProfileStats[] = [];
  for (const [id, entry] of byPlayer) {
    if (opts?.excludeId != null && id === opts.excludeId) continue;
    const gp = Math.max(gpOf(entry.base), gpOf(entry.passing), gpOf(entry.rebounding));
    if (gp < MIN_GP) continue;
    const mins = minutesOf(entry.base);
    // When requireMinutes: drop unknown/zero minutes AND anyone under the floor.
    if (requireMinutes) {
      if (mins < minMinutes) continue;
    } else if (mins > 0 && mins < minMinutes) {
      continue;
    }
    profiles.push(fromAverages(entry.base, entry.passing, entry.rebounding));
  }
  return profiles;
}

function regularLogs(logs: NbaGameLogRow[]): NbaGameLogRow[] {
  return logs.filter((g) => !g.postseason);
}

/** Last 5 team games (by date), regular season. */
function lastTeamGames(data: NbaSeasonDataset, teamCode: string, count: number) {
  return [...data.teamGames.values()]
    .filter((g) => g.teamCode === teamCode && !g.postseason && g.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(-count);
}

function logsForMatchIds(
  data: NbaSeasonDataset,
  playerId: string,
  matchIds: Set<string>
): NbaGameLogRow[] {
  return regularLogs(data.logsByPlayer.get(playerId) ?? []).filter((g) => matchIds.has(g.matchId));
}

/** Zero-filled slots for team games the player missed (L5 window). */
function playerWindowLogs(
  data: NbaSeasonDataset,
  playerId: string,
  teamGames: Array<{ matchId: string; date: string; teamCode: string }>
): NbaGameLogRow[] {
  const byMatch = new Map(
    regularLogs(data.logsByPlayer.get(playerId) ?? []).map((g) => [g.matchId, g])
  );
  const out: NbaGameLogRow[] = [];
  for (const tg of teamGames) {
    const hit = byMatch.get(tg.matchId);
    if (hit && (n(hit.minutes) ?? 0) > 0) {
      out.push(hit);
    } else {
      // DNP in a team game — contribute zeros so the window stays 5 games wide.
      out.push({
        matchId: tg.matchId,
        date: tg.date,
        season: data.season,
        round: null,
        postseason: false,
        opponent: '',
        opponentCode: null,
        isHome: true,
        team: '',
        teamCode: tg.teamCode,
        result: null,
        minutes: 0,
        points: 0,
        rebounds: 0,
        offensiveRebounds: 0,
        defensiveRebounds: 0,
        assists: 0,
        steals: 0,
        blocks: 0,
        turnovers: 0,
        fouls: 0,
        fgMade: 0,
        fgAttempted: 0,
        fgPct: null,
        twoMade: 0,
        twoAttempted: 0,
        twoPct: null,
        threeMade: 0,
        threeAttempted: 0,
        threePct: null,
        ftMade: 0,
        ftAttempted: 0,
        ftPct: null,
        plusMinus: 0,
        efficiency: 0,
        pra: 0,
        pr: 0,
        pa: 0,
        ra: 0,
        potentialRebounds: 0,
        potentialOffRebounds: 0,
        potentialDefRebounds: 0,
        potentialAssists: 0,
        passes: 0,
        secondaryAssists: 0,
        ftAssists: 0,
      });
    }
  }
  return out;
}

function teammateIdsOnTeam(data: NbaSeasonDataset, teamCode: string, excludeId: string): string[] {
  const ids: string[] = [];
  for (const [id, info] of data.players) {
    if (id === excludeId || !info.active) continue;
    const club = info.currentTeamId != null ? getNbaClubById(info.currentTeamId) : null;
    if (club?.code === teamCode) ids.push(id);
  }
  // Fallback: anyone who logged a game for this team this season.
  if (!ids.length) {
    for (const [id, logs] of data.logsByPlayer) {
      if (id === excludeId) continue;
      if (regularLogs(logs).some((g) => g.teamCode === teamCode)) ids.push(id);
    }
  }
  return ids;
}

function positionPeerIds(data: NbaSeasonDataset, playerPos: string | null, excludeId: string): string[] {
  const ids: string[] = [];
  for (const [id, info] of data.players) {
    if (id === excludeId || !info.active) continue;
    if (isRebAstPositionPeer(playerPos, info.position)) ids.push(id);
  }
  return ids;
}

export async function loadRebAstProfile(
  playerId: string,
  opts?: {
    season?: number;
    teamId?: number | null;
    timeframe?: RebAstTimeframe | string;
    compare?: RebAstCompare | string;
  }
): Promise<RebAstProfilePayload> {
  const season = opts?.season ?? NBA_CURRENT_SEASON_YEAR;
  const timeframe = parseTimeframe(opts?.timeframe);
  const compare = parseCompare(opts?.compare);
  const pid = Number(playerId);

  const emptyPayload = (): RebAstProfilePayload => ({
    season,
    playerId,
    playerName: null,
    teamId: null,
    teamName: null,
    position: null,
    timeframe,
    compare,
    player: emptyRebAstStats(),
    teamAvg: emptyRebAstStats(),
    compareAvg: emptyRebAstStats(),
    compareLabel: compare === 'position' ? 'Position average' : 'Team average',
    compareCount: 0,
    teammateCount: 0,
    sampleGames: null,
    scaleMax: emptyRebAstStats(),
  });

  if (!Number.isFinite(pid)) return emptyPayload();

  return nbaDashCached(
    'reb-ast-profile',
    [pid, season, opts?.teamId ?? null, timeframe, compare, 'min10'],
    NBA_DASH_CACHE.league,
    async () => {
      const { data: playerRow, error: playerErr } = await supabaseAdmin
        .from('nba_players')
        .select('id, full_name, team_id, position')
        .eq('id', pid)
        .maybeSingle();
      if (playerErr) throw new Error(playerErr.message);

      const teamId =
        opts?.teamId != null && Number.isFinite(opts.teamId)
          ? Number(opts.teamId)
          : playerRow?.team_id != null
            ? Number(playerRow.team_id)
            : null;
      const position = playerRow?.position ? String(playerRow.position) : null;
      const family = rebAstPositionFamily(position);
      const club = teamId != null ? getNbaClubById(teamId) : null;
      const compareLabel =
        compare === 'position' ? positionGroupLabel(family) : 'Team average';

      let player = emptyRebAstStats();
      let compareAvg = emptyRebAstStats();
      let scaleMax = emptyRebAstStats();
      let compareCount = 0;
      let sampleGames: number | null = null;
      let peerProfiles: RebAstProfileStats[] = [];

      if (timeframe === 'season') {
        const selfBundles = await loadSeasonBundles([pid], season);
        const self = selfBundles.get(pid);
        player = fromAverages(self?.base, self?.passing, self?.rebounding);
        sampleGames =
          Math.max(gpOf(self?.base), gpOf(self?.passing), gpOf(self?.rebounding)) || null;

        if (compare === 'team' && teamId != null) {
          const { data: mates, error: matesErr } = await supabaseAdmin
            .from('nba_players')
            .select('id')
            .eq('team_id', teamId)
            .eq('is_active', true)
            .neq('id', pid);
          if (matesErr) throw new Error(matesErr.message);
          const mateIds = (mates ?? []).map((m) => Number(m.id)).filter((id) => Number.isFinite(id));
          const bundles = await loadSeasonBundles(mateIds, season);
          peerProfiles = profilesFromBundles(bundles, { minMinutes: 8, requireMinutes: false });
          compareCount = peerProfiles.length;
          if (peerProfiles.length) compareAvg = avgStats(peerProfiles);
        } else if (compare === 'position' && family !== 'U') {
          // Same position group (Centers include C-F / F-C), rotation minutes only for the avg.
          const { data: peers, error: peersErr } = await supabaseAdmin
            .from('nba_players')
            .select('id, position')
            .eq('is_active', true)
            .neq('id', pid);
          if (peersErr) throw new Error(peersErr.message);
          const peerIds = (peers ?? [])
            .filter((p) => isRebAstPositionPeer(position, p.position as string))
            .map((p) => Number(p.id))
            .filter((id) => Number.isFinite(id));
          const bundles = await loadSeasonBundles(peerIds, season);
          peerProfiles = profilesFromBundles(bundles, {
            minMinutes: POSITION_AVG_MIN_MINUTES,
            requireMinutes: true,
          });
          const scalePeers = profilesFromBundles(bundles, {
            minMinutes: POSITION_SCALE_MIN_MINUTES,
            requireMinutes: true,
          });
          compareCount = peerProfiles.length;
          if (peerProfiles.length) compareAvg = avgStats(peerProfiles);
          scaleMax = scaleCeiling(player, compareAvg, scalePeers.length ? scalePeers : peerProfiles);
        }
        if (compare !== 'position') {
          scaleMax = scaleCeiling(player, compareAvg, peerProfiles);
        }
      } else {
        const data = await getNbaSeasonDataset(season);
        const pidStr = String(pid);
        const teamCode =
          club?.code ??
          regularLogs(data.logsByPlayer.get(pidStr) ?? []).slice(-1)[0]?.teamCode ??
          null;

        if (timeframe === 'l1') {
          const played = regularLogs(data.logsByPlayer.get(pidStr) ?? []).filter(
            (g) => (n(g.minutes) ?? 0) > 0
          );
          const last = played[played.length - 1] ?? null;
          player = fromGameLog(last);
          sampleGames = last ? 1 : 0;

          if (last && compare === 'team' && teamCode) {
            const mateIds = teammateIdsOnTeam(data, teamCode, pidStr);
            const mateLogs: NbaGameLogRow[] = [];
            for (const mid of mateIds) {
              const hit = regularLogs(data.logsByPlayer.get(mid) ?? []).find(
                (g) => g.matchId === last.matchId && (n(g.minutes) ?? 0) > 0
              );
              if (hit) mateLogs.push(hit);
            }
            peerProfiles = mateLogs.map((g) => fromGameLog(g));
            compareCount = peerProfiles.length;
            if (peerProfiles.length) compareAvg = avgStats(peerProfiles);
          } else if (compare === 'position' && family !== 'U') {
            const peerIds = positionPeerIds(data, position, pidStr);
            const peerLast: NbaGameLogRow[] = [];
            for (const mid of peerIds) {
              const playedPeer = regularLogs(data.logsByPlayer.get(mid) ?? []).filter(
                (g) => (n(g.minutes) ?? 0) > 0
              );
              const pl = playedPeer[playedPeer.length - 1];
              if (pl) peerLast.push(pl);
            }
            peerProfiles = peerLast.map((g) => fromGameLog(g));
            compareCount = peerProfiles.length;
            if (peerProfiles.length) compareAvg = avgStats(peerProfiles);
          }
          scaleMax = scaleCeiling(player, compareAvg, peerProfiles);
        } else if (timeframe === 'l5' && teamCode) {
          const teamGames = lastTeamGames(data, teamCode, 5);
          const matchIds = new Set(teamGames.map((g) => g.matchId));
          const windowLogs = playerWindowLogs(data, pidStr, teamGames);
          player = avgGameLogs(windowLogs);
          sampleGames = teamGames.length || null;

          if (compare === 'team') {
            const mateIds = teammateIdsOnTeam(data, teamCode, pidStr);
            for (const mid of mateIds) {
              const logs = logsForMatchIds(data, mid, matchIds).filter((g) => (n(g.minutes) ?? 0) > 0);
              if (!logs.length) continue;
              peerProfiles.push(avgGameLogs(logs));
            }
            compareCount = peerProfiles.length;
            if (peerProfiles.length) compareAvg = avgStats(peerProfiles);
          } else if (compare === 'position' && family !== 'U') {
            const peerIds = positionPeerIds(data, position, pidStr);
            for (const mid of peerIds) {
              const playedPeer = regularLogs(data.logsByPlayer.get(mid) ?? []).filter(
                (g) => (n(g.minutes) ?? 0) > 0
              );
              const last5 = playedPeer.slice(-5);
              if (!last5.length) continue;
              peerProfiles.push(avgGameLogs(last5));
            }
            compareCount = peerProfiles.length;
            if (peerProfiles.length) compareAvg = avgStats(peerProfiles);
          }
          scaleMax = scaleCeiling(player, compareAvg, peerProfiles);
        }
      }

      return {
        season,
        playerId: String(pid),
        playerName: playerRow?.full_name ? String(playerRow.full_name) : null,
        teamId,
        teamName: club?.name ?? null,
        position,
        timeframe,
        compare,
        player,
        teamAvg: compareAvg,
        compareAvg,
        compareLabel,
        compareCount,
        teammateCount: compare === 'team' ? compareCount : 0,
        sampleGames,
        scaleMax,
      } satisfies RebAstProfilePayload;
    }
  );
}
