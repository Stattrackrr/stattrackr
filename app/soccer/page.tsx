'use client';

/**
 * Soccer research dashboard — NBA layout shell (module placeholders until AF wiring).
 */

import { DashboardStyles } from '@/app/nba/research/dashboard/components/DashboardStyles';
import { DashboardLeftSidebarWrapper } from '@/app/nba/research/dashboard/components/DashboardLeftSidebarWrapper';
import { MobileBottomNavigation } from '@/app/nba/research/dashboard/components/header';
import { LoadingBar } from '@/app/nba/research/dashboard/components/LoadingBar';
import { NBA_DASH_CARD_GLOW } from '@/app/nba/components/nbaDashCardGlow';
import { SoccerShellPlaceholder } from '@/app/soccer/components/SoccerShellPlaceholder';
import type {
  SoccerSearchPlayerHit,
  SoccerSearchTeamHit,
} from '@/app/soccer/components/SoccerDashboardSearch';
import { SoccerPlayerPropsTestCard } from '@/app/soccer/components/SoccerPlayerPropsTestCard';
import { SoccerPlayerSupportingStats } from '@/app/soccer/components/SoccerPlayerSupportingStats';
import { SoccerInvolvementShare } from '@/app/soccer/components/SoccerInvolvementShare';
import { SoccerPlayerProfileRadar } from '@/app/soccer/components/SoccerPlayerProfileRadar';
import { SoccerLastLineupsCard } from '@/app/soccer/components/SoccerLastLineupsCard';
import { SoccerGameLog } from '@/app/soccer/components/SoccerGameLog';
import { SoccerDvpPanel } from '@/app/soccer/components/SoccerDvpPanel';
import SoccerOpponentBreakdownCard from '@/app/soccer/components/SoccerOpponentBreakdownCard';
import SoccerTeamMatchupCard from '@/app/soccer/components/SoccerTeamMatchupCard';
import { SoccerShotChart } from '@/app/soccer/components/SoccerShotChart';
import SoccerSituationFilterCard from '@/app/soccer/components/SoccerSituationFilterCard';
import { SoccerInjuriesCard } from '@/app/soccer/components/SoccerInjuriesCard';
import { SoccerLeagueTableCard } from '@/app/soccer/components/SoccerLeagueTableCard';
import { SoccerLineMovementCard } from '@/app/soccer/components/SoccerLineMovementCard';
import type { SoccerPlayerPropsChartSnapshot } from '@/app/soccer/components/soccerPlayerPropsTypes';
import { isGoalkeeperPosition } from '@/app/soccer/components/soccerPlayerStatCatalog';
import {
  currentSoccerClubSeasonYear,
  isSoccerCupCompetitionId,
  soccerAllWarmDomestics,
  soccerClubLeagueById,
} from '@/lib/soccer/clubLeagues';
import { buildAfTeamHref, isAfPlayerId, parseAfTeamId } from '@/lib/soccer/clubIds';
import {
  readSoccerNextGamePrefetch,
  writeSoccerNextGamePrefetch,
} from '@/lib/soccer/nextGamePrefetch';
import {
  loadSoccerPlayerLogs,
  readSoccerPlayerLogsCache,
} from '@/lib/soccer/playerLogsClientCache';
import { preferFullSoccerPlayerName } from '@/lib/soccer/playerDisplayName';
import { formatSoccerMappedPositionLabel } from '@/lib/soccer/propsPositionLabel';
import { soccerLeagueSupportsXgstats } from '@/lib/soccer/xgstats/leagues';
import {
  afSoccerPlayerPhotoUrl,
  afSoccerTeamLogoUrl,
  readSoccerPropsSelectionPrefetch,
} from '@/lib/soccer/propsSelectionPrefetch';
import { prefetchSoccerDashboardFromProps } from '@/lib/soccerPropsNavigationPrefetch';
import { NbaLineSelector } from '@/app/nba/components/NbaLineSelector';
import { SharpEvBadge } from '@/components/SharpEvBadge';
import { evBooksFromLines, sharpEv } from '@/lib/sharpEv';
import {
  nbaBestLinePick,
  nbaBookLines,
  nbaHighestOddsBookIndexForLine,
  parseNbaOddsLine,
  type NbaBookRow,
} from '@/lib/nba/dash/oddsTypes';
import { countPostedOddsLines } from '@/lib/dashboardStatLineCounts';
import { fetchJsonDeduped } from '@/lib/clientFetchDedupe';
import { canonicalSoccerStatKey } from '@/lib/soccerStatKeyAliases';
import {
  FreePlayerLimitPrompt,
  ProFeatureLock,
  ProLockMark,
  ProUpgradeHost,
  openProUpgrade,
} from '@/components/ProFeatureLock';
import { useFreePlayerLock } from '@/hooks/useFreePlayerLock';
import {
  normalizeSoccerPropsStat,
  type PropsDashboardSport,
} from '@/lib/propsDashboardLinks';
import { useTheme } from '@/contexts/ThemeContext';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { fetchProfileProStatusWithRetries } from '@/lib/profileSubscriptionGate';
import { useDashboardStyles } from '@/app/nba/research/dashboard/hooks/useDashboardStyles';
import { useCountdownTimer } from '@/app/nba/research/dashboard/hooks/useCountdownTimer';
import { DEFAULT_ODDS_FORMAT, readOddsFormatPreference } from '@/lib/currencyUtils';
import { consumePropsReturnPath } from '@/lib/propsPageSessionCache';

const EMPTY_SOCCER_ODDS_BOOKS: NbaBookRow[] = [];

const SOCCER_DASH_CARD_GLOW = NBA_DASH_CARD_GLOW;
/** Soccer LIVE window after kickoff (~2h15 incl. stoppage / HT). */
const SOCCER_MATCH_DURATION_MS = 2.25 * 60 * 60 * 1000;

const SOCCER_FREE_PLAYER_SPORTS: readonly PropsDashboardSport[] = ['soccer'];
/** NBA `nbaPageState:v1` parity — survives refresh / tab return. */
const SOCCER_PAGE_STATE_KEY = 'soccerPageState:v1';
/** Same short delay NBA uses so the chart shell paints before the real chart. */
const CHART_DISPLAY_DELAY_MS = 120;

type SoccerPropsMode = 'player' | 'team';
type SoccerRightTab = 'dvp' | 'breakdown' | 'team_matchup';
type SoccerRosterPlayer = {
  playerId: string | null;
  name: string;
  team: string;
  teamCode: string | null;
  teamHref: string | null;
  teamId: number | null;
  teamLogo: string | null;
  /** Domestic league id when known — avoids DVP defaulting to PL before teams load. */
  leagueId: number | null;
  position: string | null;
  jersey: string | null;
  imageUrl: string | null;
};

type PersistedSoccerPageState = {
  selectedPlayer: SoccerRosterPlayer | null;
  selectedTeam: string | null;
  selectedTeamHref: string | null;
  selectedTeamLogo: string | null;
  soccerPropsMode: SoccerPropsMode;
  soccerRightTab: SoccerRightTab;
  searchQuery?: string;
};

/** Lowercase + strip accents for player/team search (ASCII queries vs diacritics). */
function foldSoccerPlayerSearchText(value: string | null | undefined): string {
  const base = String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
  return base
    .trim()
    .toLowerCase()
    .replace(/\s*\([^)]+\)\s*$/g, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSoccerPlayerNameForMatch(name: string): string {
  return foldSoccerPlayerSearchText(name);
}

function defaultSoccerTeamStat(prev: string): string {
  if (prev === 'spread' || prev === 'total' || prev === 'moneyline') return prev;
  return 'total';
}

function isSoccerTeamGameStat(stat: string): boolean {
  return stat === 'spread' || stat === 'total' || stat === 'moneyline';
}

function readPersistedSoccerPageState(): Partial<PersistedSoccerPageState> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SOCCER_PAGE_STATE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<PersistedSoccerPageState>;
  } catch {
    return null;
  }
}

function mapHitToRosterPlayer(hit: SoccerSearchPlayerHit): SoccerRosterPlayer {
  return {
    playerId: hit.playerKey,
    name: hit.displayName,
    team: hit.teamName,
    teamCode: null,
    teamHref: hit.teamHref,
    teamId: hit.teamId,
    teamLogo: hit.teamLogo,
    leagueId: null,
    position: hit.position,
    jersey: hit.number != null ? String(hit.number) : null,
    imageUrl: hit.photo,
  };
}

function parseIncomingSoccerLine(raw: string | null): number | null {
  if (raw == null || raw === '') return null;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : null;
}

function readInitialSoccerSelection(): {
  selectedPlayer: SoccerRosterPlayer | null;
  selectedTeam: string | null;
  selectedTeamHref: string | null;
  selectedTeamLogo: string | null;
  soccerPropsMode: SoccerPropsMode;
  soccerRightTab: SoccerRightTab;
  searchQuery: string;
  incomingOpponent: string | null;
  incomingLine: number | null;
  incomingBookmaker: string | null;
  incomingStat: string | null;
  fromUrl: boolean;
} {
  const empty = {
    selectedPlayer: null as SoccerRosterPlayer | null,
    selectedTeam: null as string | null,
    selectedTeamHref: null as string | null,
    selectedTeamLogo: null as string | null,
    soccerPropsMode: 'player' as SoccerPropsMode,
    soccerRightTab: 'dvp' as SoccerRightTab,
    searchQuery: '',
    incomingOpponent: null as string | null,
    incomingLine: null as number | null,
    incomingBookmaker: null as string | null,
    incomingStat: null as string | null,
    fromUrl: false,
  };
  if (typeof window === 'undefined') return empty;

  const url = new URL(window.location.href);
  const playerParam = url.searchParams.get('player')?.trim() || '';
  const nameParam = url.searchParams.get('name')?.trim() || '';
  const teamParam = url.searchParams.get('team')?.trim() || '';
  const teamHrefParam = url.searchParams.get('teamHref')?.trim() || '';
  const teamIdParam = url.searchParams.get('teamId')?.trim() || '';
  const opponentParam = url.searchParams.get('opponent')?.trim() || '';
  const pid = url.searchParams.get('pid')?.trim() || '';
  const modeParam = url.searchParams.get('mode')?.trim();
  const incomingLine = parseIncomingSoccerLine(url.searchParams.get('line'));
  const incomingBookmaker = url.searchParams.get('bookmaker')?.trim() || null;
  const incomingStatRaw = url.searchParams.get('stat')?.trim() || null;
  const incomingStat = incomingStatRaw ? normalizeSoccerPropsStat(incomingStatRaw) : null;
  const teamIdFromUrl = /^\d+$/.test(teamIdParam) ? Number.parseInt(teamIdParam, 10) : null;
  const teamHrefFromUrl =
    teamHrefParam || (teamIdFromUrl != null ? buildAfTeamHref(teamIdFromUrl) : '');
  const targetName = playerParam || nameParam;
  const persisted = readPersistedSoccerPageState();

  if (targetName) {
    const persistedPlayer =
      persisted?.selectedPlayer && typeof persisted.selectedPlayer === 'object'
        ? (persisted.selectedPlayer as SoccerRosterPlayer)
        : null;
    const sameName =
      persistedPlayer &&
      normalizeSoccerPlayerNameForMatch(persistedPlayer.name) ===
        normalizeSoccerPlayerNameForMatch(targetName);
    const selectionPrefetch = readSoccerPropsSelectionPrefetch({
      playerId: pid || null,
      playerName: targetName,
    });
    let player: SoccerRosterPlayer = sameName
      ? {
          ...persistedPlayer!,
          leagueId:
            persistedPlayer!.leagueId != null && Number.isFinite(persistedPlayer!.leagueId)
              ? Number(persistedPlayer!.leagueId)
              : null,
        }
      : {
          playerId: pid || null,
          name: targetName,
          team: teamParam || '',
          teamCode: null,
          teamHref: teamHrefFromUrl || persistedPlayer?.teamHref || null,
          teamId: teamIdFromUrl ?? (sameName ? persistedPlayer!.teamId : null),
          teamLogo: sameName ? persistedPlayer!.teamLogo : null,
          leagueId:
            sameName && persistedPlayer?.leagueId != null && Number.isFinite(persistedPlayer.leagueId)
              ? Number(persistedPlayer.leagueId)
              : null,
          position: sameName ? persistedPlayer!.position : null,
          jersey: sameName ? persistedPlayer!.jersey : null,
          imageUrl: sameName ? persistedPlayer!.imageUrl : null,
        };
    if (pid && !player.playerId) {
      player = { ...player, playerId: pid };
    }
    if (teamIdFromUrl != null && player.teamId == null) {
      player = { ...player, teamId: teamIdFromUrl, teamHref: player.teamHref || buildAfTeamHref(teamIdFromUrl) };
    }
    if (teamHrefFromUrl && !player.teamHref) {
      player = { ...player, teamHref: teamHrefFromUrl };
    }
    // Instant headshot + club crest + position from props prefetch / AF CDN (don't wait on roster).
    const photo =
      selectionPrefetch?.headshotUrl ||
      player.imageUrl ||
      afSoccerPlayerPhotoUrl(player.playerId || pid) ||
      null;
    const crest =
      selectionPrefetch?.teamLogo ||
      player.teamLogo ||
      afSoccerTeamLogoUrl(player.teamId ?? teamIdFromUrl) ||
      null;
    if (photo && photo !== player.imageUrl) player = { ...player, imageUrl: photo };
    if (crest && crest !== player.teamLogo) player = { ...player, teamLogo: crest };
    if (selectionPrefetch?.position && !player.position) {
      player = { ...player, position: selectionPrefetch.position };
    }
    if (selectionPrefetch?.teamId != null && player.teamId == null) {
      player = {
        ...player,
        teamId: selectionPrefetch.teamId,
        teamHref: player.teamHref || buildAfTeamHref(selectionPrefetch.teamId),
      };
    }
    return {
      ...empty,
      selectedPlayer: player,
      selectedTeam: player.team || teamParam || null,
      selectedTeamHref: player.teamHref || teamHrefFromUrl || null,
      selectedTeamLogo: player.teamLogo || crest || null,
      soccerPropsMode: 'player',
      soccerRightTab: 'dvp',
      searchQuery: player.name,
      incomingOpponent: opponentParam || selectionPrefetch?.opponent || null,
      incomingLine,
      incomingBookmaker,
      incomingStat,
      fromUrl: true,
    };
  }

  // Game Props locked for now — ignore team-mode URL entry.
  if ((modeParam === 'team' || !modeParam) && teamParam && !nameParam) {
    const persistedPlayer =
      persisted?.selectedPlayer && typeof persisted.selectedPlayer === 'object'
        ? (persisted.selectedPlayer as SoccerRosterPlayer)
        : null;
    return {
      ...empty,
      selectedPlayer: persistedPlayer,
      selectedTeam: teamParam,
      selectedTeamHref:
        teamHrefParam ||
        (typeof persisted?.selectedTeamHref === 'string' ? persisted.selectedTeamHref : null),
      selectedTeamLogo:
        typeof persisted?.selectedTeamLogo === 'string' ? persisted.selectedTeamLogo : null,
      soccerPropsMode: 'player',
      soccerRightTab: 'dvp',
      searchQuery: persistedPlayer?.name || '',
      incomingOpponent: opponentParam || null,
      fromUrl: true,
    };
  }

  if (!persisted) return empty;

  const playerRaw =
    persisted.selectedPlayer && typeof persisted.selectedPlayer === 'object'
      ? (persisted.selectedPlayer as SoccerRosterPlayer)
      : null;
  const player = playerRaw
    ? {
        ...playerRaw,
        leagueId:
          playerRaw.leagueId != null && Number.isFinite(Number(playerRaw.leagueId))
            ? Number(playerRaw.leagueId)
            : null,
      }
    : null;
  // Game Props locked — always restore into player props.
  const mode: SoccerPropsMode = 'player';
  const rightTab =
    persisted.soccerRightTab === 'breakdown' ||
    persisted.soccerRightTab === 'team_matchup' ||
    persisted.soccerRightTab === 'dvp'
      ? persisted.soccerRightTab
      : 'dvp';

  return {
    selectedPlayer: player,
    selectedTeam:
      typeof persisted.selectedTeam === 'string' && persisted.selectedTeam.trim()
        ? persisted.selectedTeam
        : player?.team || null,
    selectedTeamHref:
      typeof persisted.selectedTeamHref === 'string' && persisted.selectedTeamHref.trim()
        ? persisted.selectedTeamHref
        : player?.teamHref || null,
    selectedTeamLogo:
      typeof persisted.selectedTeamLogo === 'string'
        ? persisted.selectedTeamLogo
        : player?.teamLogo || null,
    soccerPropsMode: mode,
    soccerRightTab: rightTab,
    searchQuery:
      (typeof persisted.searchQuery === 'string' && persisted.searchQuery) ||
      player?.name ||
      '',
    incomingOpponent: null,
    incomingLine: null,
    incomingBookmaker: null,
    incomingStat: null,
    fromUrl: false,
  };
}

export default function SoccerDashboardPage() {
  const router = useRouter();
  const { theme, setTheme, isDark } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [navigatingToProps, setNavigatingToProps] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [oddsFormat, setOddsFormat] = useState(DEFAULT_ODDS_FORMAT);
  const [isPro, setIsPro] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);

  const [soccerPropsMode, setSoccerPropsMode] = useState<SoccerPropsMode>('player');
  const [soccerRightTab, setSoccerRightTab] = useState<SoccerRightTab>('dvp');
  const [soccerRightTabsVisited, setSoccerRightTabsVisited] = useState<Set<SoccerRightTab>>(
    () => new Set(['dvp'])
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPlayer, setSelectedPlayer] = useState<SoccerRosterPlayer | null>(null);
  const [loadingPlayerFromUrl, setLoadingPlayerFromUrl] = useState(false);
  const [statsLoadingForPlayer, setStatsLoadingForPlayer] = useState(false);
  const [soccerOddsLoading, setSoccerOddsLoading] = useState(false);
  const [chartDelayElapsed, setChartDelayElapsed] = useState(false);
  const [selectionHydrated, setSelectionHydrated] = useState(false);
  const [selectedTeam, setSelectedTeam] = useState<string | null>(null);
  const [selectedTeamHref, setSelectedTeamHref] = useState<string | null>(null);
  const [selectedTeamLogo, setSelectedTeamLogo] = useState<string | null>(null);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [rosterPlayers, setRosterPlayers] = useState<SoccerSearchPlayerHit[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [clubTeams, setClubTeams] = useState<SoccerSearchTeamHit[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const [teamsError, setTeamsError] = useState<string | null>(null);
  const [playerPropsChartSnapshot, setPlayerPropsChartSnapshot] =
    useState<SoccerPlayerPropsChartSnapshot | null>(null);
  const [teammateFilterName, setTeammateFilterName] = useState<string | null>(null);
  const [withWithoutMode, setWithWithoutMode] = useState<'with' | 'without'>('with');
  const clearTeammateFilter = useCallback(() => setTeammateFilterName(null), []);
  const [displayOpponent, setDisplayOpponent] = useState<string | null>(null);
  const [matchupOpponentLogo, setMatchupOpponentLogo] = useState<string | null>(null);
  /** Opponent's warmed domestic league — cup/UEFA Defense reuses this (never a cup DVP). */
  const [opponentDomestic, setOpponentDomestic] = useState<{
    leagueId: number;
    leagueName: string;
    country: string | null;
    teamId: number | null;
  } | null>(null);
  const [opponentDomesticResolved, setOpponentDomesticResolved] = useState(false);
  /**
   * Player club → domestic when clubTeams miss (feeders) or props stamped a cup id.
   * Injuries / ladder / Advanced averages context must never key off UEFA/cup comps.
   */
  const [playerDomestic, setPlayerDomestic] = useState<{
    leagueId: number;
    leagueName: string;
    country: string | null;
  } | null>(null);
  const [nextGameTipoff, setNextGameTipoff] = useState<Date | null>(null);
  const [isGameInProgress, setIsGameInProgress] = useState(false);
  const [countdown, setCountdown] = useState<{
    hours: number;
    minutes: number;
    seconds: number;
  } | null>(null);
  useCountdownTimer({ nextGameTipoff, isGameInProgress, setCountdown });
  const [soccerPlayerOddsByStat, setSoccerPlayerOddsByStat] = useState<Record<string, NbaBookRow[]>>(
    {}
  );
  const [soccerOddsHomeTeam, setSoccerOddsHomeTeam] = useState('');
  const [soccerOddsAwayTeam, setSoccerOddsAwayTeam] = useState('');
  const [selectedSoccerBookIndex, setSelectedSoccerBookIndex] = useState(0);
  const [soccerLineValue, setSoccerLineValue] = useState<number | null>(null);
  const [mainChartStat, setMainChartStat] = useState<string>('goals');
  const incomingLineRef = useRef<number | null>(null);
  const incomingBookmakerRef = useRef<string | null>(null);
  const hasIncomingSoccerLineRef = useRef(false);
  const autoLineStatRef = useRef<string | null>(null);
  /** NBA/NBL parity — detect team switches so we don't keep a stale tipoff. */
  const nextGameTeamKeyRef = useRef<string | null>(null);

  const applyNextGameHint = useCallback(
    (hint: {
      opponent?: string | null;
      tipoff?: string | Date | null;
      opponentLogo?: string | null;
    }) => {
      if (hint.opponent) {
        setDisplayOpponent(hint.opponent);
        if (hint.opponentLogo) setMatchupOpponentLogo(hint.opponentLogo);
      }
      // Same as NBA/NBL: only set tipoff when present — never wipe a good paint with a null miss.
      if (hint.tipoff) {
        const tip = hint.tipoff instanceof Date ? hint.tipoff : new Date(hint.tipoff);
        if (Number.isFinite(tip.getTime())) setNextGameTipoff(tip);
      }
    },
    []
  );

  const handleOpponentResolved = useCallback(
    (info: { name: string | null; logo: string | null; source: 'next' | 'last' | null }) => {
      // Prefer next-fixture opponent; only fall back to last-match opponent when empty.
      if (info.source === 'last' && displayOpponent) return;
      if (info.name) setDisplayOpponent(info.name);
      if (info.logo) setMatchupOpponentLogo(info.logo);
    },
    [displayOpponent]
  );

  const handlePlayerPropsChartSnapshot = useCallback((snapshot: SoccerPlayerPropsChartSnapshot) => {
    setPlayerPropsChartSnapshot(snapshot);
  }, []);

  const soccerOddsStat = canonicalSoccerStatKey(
    playerPropsChartSnapshot?.mainStatKey || mainChartStat || 'goals'
  );
  const soccerDisplayOddsBooks =
    soccerPlayerOddsByStat[soccerOddsStat] ?? EMPTY_SOCCER_ODDS_BOOKS;
  const soccerOddsMarket = soccerDisplayOddsBooks.length ? ('total' as const) : null;
  const soccerAutoLinePick =
    soccerOddsMarket === 'total' ? nbaBestLinePick(soccerDisplayOddsBooks, 'total') : null;
  const soccerEffectiveLine =
    soccerLineValue ?? (soccerAutoLinePick ? soccerAutoLinePick.line : null);
  const soccerBookIndex = (() => {
    if (!soccerDisplayOddsBooks.length) return 0;
    if (soccerEffectiveLine != null) {
      const highest = nbaHighestOddsBookIndexForLine(
        soccerDisplayOddsBooks,
        soccerEffectiveLine
      );
      if (highest != null) return highest;
    }
    if (soccerLineValue == null && soccerAutoLinePick) return soccerAutoLinePick.bookIndex;
    return Math.min(selectedSoccerBookIndex, soccerDisplayOddsBooks.length - 1);
  })();

  const sharpEvResult = useMemo(
    () => sharpEv(evBooksFromLines(soccerDisplayOddsBooks, nbaBookLines), soccerEffectiveLine),
    [soccerDisplayOddsBooks, soccerEffectiveLine]
  );
  const sharpEvBadge = (inline = false) =>
    isGameInProgress ? null : (
      <SharpEvBadge result={sharpEvResult} market={soccerOddsMarket} inline={inline} />
    );

  const soccerStatLineCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [stat, books] of Object.entries(soccerPlayerOddsByStat)) {
      if (!Array.isArray(books) || !books.length) continue;
      const count = countPostedOddsLines(
        books.flatMap((book) => nbaBookLines(book).map((row) => row.line))
      );
      if (count > 0) out[canonicalSoccerStatKey(stat)] = count;
    }
    return out;
  }, [soccerPlayerOddsByStat]);

  useEffect(() => {
    const player = selectedPlayer?.name?.trim();
    const team = selectedPlayer?.team?.trim();
    if (!player || !team || soccerPropsMode !== 'player') {
      setSoccerPlayerOddsByStat({});
      setSoccerOddsHomeTeam('');
      setSoccerOddsAwayTeam('');
      setSelectedSoccerBookIndex(0);
      setSoccerOddsLoading(false);
      return;
    }
    let cancelled = false;
    setSoccerOddsLoading(true);
    const params = new URLSearchParams({ player, team });
    if (displayOpponent) params.set('opponent', displayOpponent);
    // NBA parity: player-props shaped cache read (full byStat board).
    fetchJsonDeduped<{
      byStat?: Record<string, NbaBookRow[]>;
      homeTeam?: string | null;
      awayTeam?: string | null;
      success?: boolean;
    }>(`/api/soccer/oddsnet?${params}`)
      .then((json) => {
        if (cancelled) return;
        const byStat =
          json?.byStat && typeof json.byStat === 'object'
            ? (json.byStat as Record<string, NbaBookRow[]>)
            : {};
        setSoccerPlayerOddsByStat(byStat);
        setSoccerOddsHomeTeam(typeof json?.homeTeam === 'string' ? json.homeTeam : '');
        setSoccerOddsAwayTeam(typeof json?.awayTeam === 'string' ? json.awayTeam : '');
        // Keep props→dash line when it still posts; otherwise fall through to auto.
        const keepLine = incomingLineRef.current;
        if (keepLine != null) {
          const stillPosted = Object.values(byStat).some((books) =>
            (books || []).some((book) =>
              nbaBookLines(book).some((row) => {
                const line = parseNbaOddsLine(row.line);
                return line != null && Math.abs(line - keepLine) < 1e-6;
              })
            )
          );
          setSoccerLineValue(stillPosted ? keepLine : null);
          if (stillPosted) incomingLineRef.current = null;
        }
        setSelectedSoccerBookIndex(0);
        incomingBookmakerRef.current = null;
        setSoccerOddsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setSoccerPlayerOddsByStat({});
        setSoccerOddsHomeTeam('');
        setSoccerOddsAwayTeam('');
        setSoccerOddsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPlayer?.name, selectedPlayer?.team, displayOpponent, soccerPropsMode]);

  // NBA: keep props→dash line until the user changes chart stat; then auto-pick.
  useEffect(() => {
    const books = soccerPlayerOddsByStat[soccerOddsStat] ?? EMPTY_SOCCER_ODDS_BOOKS;
    if (hasIncomingSoccerLineRef.current) {
      autoLineStatRef.current = soccerOddsStat;
      return;
    }
    if (!books.length) return;
    if (autoLineStatRef.current === soccerOddsStat) return;
    const pick = nbaBestLinePick(books, 'total');
    if (!pick) return;
    autoLineStatRef.current = soccerOddsStat;
    setSelectedSoccerBookIndex(pick.bookIndex);
    setSoccerLineValue(pick.line);
  }, [soccerOddsStat, soccerPlayerOddsByStat]);

  const pieRosterPlayers = useMemo(
    () =>
      rosterPlayers.map((p) => ({
        playerId: p.playerKey,
        name: p.displayName,
        team: p.teamName,
        teamId: p.teamId,
      })),
    [rosterPlayers]
  );

  const aiLocked = profileReady && !isPro;
  const { locked: freeTier, freePicks } = useFreePlayerLock({
    freeAccount: aiLocked,
    sports: SOCCER_FREE_PLAYER_SPORTS,
    player:
      soccerPropsMode === 'player' && selectedPlayer
        ? { name: selectedPlayer.name, id: selectedPlayer.playerId }
        : null,
  });

  const [showJournalDropdown, setShowJournalDropdown] = useState(false);
  const [showProfileDropdown, setShowProfileDropdown] = useState(false);
  const [showSettingsDropdown, setShowSettingsDropdown] = useState(false);
  const profileDropdownRef = useRef<HTMLDivElement | null>(null);
  const journalDropdownRef = useRef<HTMLDivElement | null>(null);
  const settingsDropdownRef = useRef<HTMLDivElement | null>(null);

  const {
    containerStyle,
    innerContainerStyle,
    innerContainerClassName,
    mainContentClassName,
    mainContentStyle,
  } = useDashboardStyles({ sidebarOpen });

  const visitRightTab = useCallback((tab: SoccerRightTab) => {
    setSoccerRightTab(tab);
    setSoccerRightTabsVisited((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, []);

  const setMainChartStatAndResetLine = useCallback((_: string | ((prev: string) => string)) => {
    /* shell — chart stat wiring comes with SoccerStatsChart */
  }, []);

  useEffect(() => {
    setMounted(true);
    try {
      setOddsFormat(readOddsFormatPreference());
    } catch {
      /* ignore */
    }
  }, []);

  // Restore selection after mount only (localStorage / URL) — keeps SSR HTML identical.
  useEffect(() => {
    const restored = readInitialSoccerSelection();
    if (restored.selectedPlayer) {
      setSelectedPlayer(restored.selectedPlayer);
      // Resolve via roster only when we lack AF playerId; pid alone is enough for chart soft-paint.
      setLoadingPlayerFromUrl(
        restored.fromUrl && !isAfPlayerId(restored.selectedPlayer.playerId)
      );
      // Instant chart + supporting stats on hard refresh when logs already live in localStorage.
      if (isAfPlayerId(restored.selectedPlayer.playerId)) {
        const cached = readSoccerPlayerLogsCache(String(restored.selectedPlayer.playerId));
        if (cached?.matches.length) {
          setStatsLoadingForPlayer(false);
          setChartDelayElapsed(true);
          setPlayerPropsChartSnapshot({
            matches: cached.matches,
            mainStatKey: restored.incomingStat || 'goals',
            timeframe: 'last10',
            competitionFilter: 'all',
            loading: false,
          });
        } else {
          setStatsLoadingForPlayer(true);
        }
      }
    }
    if (restored.selectedTeam) setSelectedTeam(restored.selectedTeam);
    if (restored.selectedTeamHref) setSelectedTeamHref(restored.selectedTeamHref);
    if (restored.selectedTeamLogo) setSelectedTeamLogo(restored.selectedTeamLogo);
    setSoccerPropsMode('player');
    setSoccerRightTab(restored.soccerRightTab === 'team_matchup' ? 'dvp' : restored.soccerRightTab);
    setSoccerRightTabsVisited(new Set([restored.soccerRightTab]));
    if (restored.searchQuery) setSearchQuery(restored.searchQuery);
    if (restored.incomingStat) {
      setMainChartStat(restored.incomingStat);
      autoLineStatRef.current = restored.incomingStat;
    }
    if (restored.incomingLine != null) {
      incomingLineRef.current = restored.incomingLine;
      hasIncomingSoccerLineRef.current = true;
      setSoccerLineValue(restored.incomingLine);
    }
    if (restored.incomingBookmaker) {
      incomingBookmakerRef.current = restored.incomingBookmaker;
    }

    // Instant opponent + logos: URL / props selection prefetch / next-game (NBA parity).
    const teamHint = restored.selectedTeam || restored.selectedPlayer?.team || null;
    const teamIdHint =
      restored.selectedPlayer?.teamId ?? parseAfTeamId(restored.selectedTeamHref) ?? null;
    const selectionPrefetch = readSoccerPropsSelectionPrefetch({
      playerId: restored.selectedPlayer?.playerId,
      playerName: restored.selectedPlayer?.name,
    });
    if (selectionPrefetch?.opponentLogo) {
      setMatchupOpponentLogo(selectionPrefetch.opponentLogo);
    }
    const prefetch = readSoccerNextGamePrefetch({ teamId: teamIdHint, team: teamHint });
    const instantOpponent =
      (prefetch?.next_opponent && String(prefetch.next_opponent).trim()) ||
      restored.incomingOpponent ||
      selectionPrefetch?.opponent ||
      null;
    if (instantOpponent) setDisplayOpponent(instantOpponent);
    if (prefetch?.opponent_logo) setMatchupOpponentLogo(prefetch.opponent_logo);
    if (prefetch?.next_game_tipoff) {
      const tip = new Date(prefetch.next_game_tipoff);
      if (Number.isFinite(tip.getTime())) setNextGameTipoff(tip);
    }

    // Re-warm the same caches props→dash uses so refresh doesn't feel like a cold click.
    if (restored.selectedPlayer) {
      prefetchSoccerDashboardFromProps({
        playerName: restored.selectedPlayer.name,
        playerId: restored.selectedPlayer.playerId,
        team: restored.selectedPlayer.team || teamHint,
        teamId: restored.selectedPlayer.teamId ?? teamIdHint,
        opponent: instantOpponent,
        headshotUrl: restored.selectedPlayer.imageUrl,
        teamLogo: restored.selectedPlayer.teamLogo || restored.selectedTeamLogo,
        opponentLogo: selectionPrefetch?.opponentLogo || prefetch?.opponent_logo || null,
        position: restored.selectedPlayer.position,
      });
    }

    setSelectionHydrated(true);
  }, []);

  // Soft-paint player logs from shared props prefetch cache (NBA parity).
  useEffect(() => {
    const playerId = selectedPlayer?.playerId;
    if (!isAfPlayerId(playerId)) {
      if (!loadingPlayerFromUrl) setStatsLoadingForPlayer(false);
      return;
    }
    const applyFullName = (candidate: string | null | undefined) => {
      if (!String(candidate || '').trim()) return;
      setSelectedPlayer((prev) => {
        if (!prev) return prev;
        const full = preferFullSoccerPlayerName(candidate, prev.name);
        if (!full || full === prev.name) return prev;
        return { ...prev, name: full };
      });
      setSearchQuery((prev) => preferFullSoccerPlayerName(candidate, prev) || prev);
    };
    const cached = readSoccerPlayerLogsCache(String(playerId));
    if (cached?.playerName) applyFullName(cached.playerName);
    if (cached?.matches.length) {
      setStatsLoadingForPlayer(false);
      setChartDelayElapsed(true);
      if (cached.fresh) return;
    } else {
      setStatsLoadingForPlayer(true);
    }
    let cancelled = false;
    void loadSoccerPlayerLogs(String(playerId))
      .then((result) => {
        if (cancelled) return;
        setStatsLoadingForPlayer(false);
        if (result.playerName) applyFullName(result.playerName);
      })
      .catch(() => {
        if (!cancelled) setStatsLoadingForPlayer(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPlayer?.playerId, loadingPlayerFromUrl]);

  // Short delay only on cold chart loads; skip when logs already soft-painted.
  useEffect(() => {
    if (!selectedPlayer || statsLoadingForPlayer || loadingPlayerFromUrl) {
      if (!selectedPlayer || loadingPlayerFromUrl) setChartDelayElapsed(false);
      return;
    }
    const pid = selectedPlayer.playerId;
    if (isAfPlayerId(pid) && readSoccerPlayerLogsCache(String(pid))?.matches.length) {
      setChartDelayElapsed(true);
      return;
    }
    setChartDelayElapsed(false);
    const t = setTimeout(() => setChartDelayElapsed(true), CHART_DISPLAY_DELAY_MS);
    return () => clearTimeout(t);
  }, [selectedPlayer?.playerId, statsLoadingForPlayer, loadingPlayerFromUrl]);

  // Game Props locked — snap back if anything flips mode.
  useEffect(() => {
    if (soccerPropsMode === 'team') setSoccerPropsMode('player');
  }, [soccerPropsMode]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase.auth.getUser();
        const user = data?.user;
        if (!user || cancelled) {
          if (!cancelled) setProfileReady(true);
          return;
        }
        setUserEmail(user.email ?? null);
        const { profile: p, isPro: pro } = await fetchProfileProStatusWithRetries(supabase, user);
        if (cancelled) return;
        setUsername(
          p?.full_name ||
            p?.username ||
            user.user_metadata?.username ||
            user.user_metadata?.full_name ||
            null
        );
        setAvatarUrl(
          p?.avatar_url ?? user.user_metadata?.avatar_url ?? user.user_metadata?.picture ?? null
        );
        setIsPro(pro);
        setProfileReady(true);
      } catch {
        if (!cancelled) setProfileReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRosterLoading(true);
    setRosterError(null);
    void (async () => {
      try {
        const res = await fetch('/api/soccer/af/roster?scope=with-feeders&minMatches=1', {
          cache: 'default',
        });
        const data = (await res.json().catch(() => null)) as {
          success?: boolean;
          error?: string;
          players?: Array<{
            playerKey?: string;
            displayName?: string;
            matchCount?: number;
            teamHref?: string;
            teamId?: number;
            teamName?: string;
            teamLogo?: string | null;
            position?: string | null;
            number?: number | null;
            photo?: string | null;
          }>;
        };
        if (cancelled) return;
        if (!res.ok || data?.success === false) {
          setRosterPlayers([]);
          setRosterError(data?.error || `Roster failed (${res.status})`);
          return;
        }
        const byPlayer = new Map<string, SoccerSearchPlayerHit>();
        for (const p of data?.players ?? []) {
          const playerKey = String(p.playerKey || '').trim();
          const displayName = String(p.displayName || '').trim();
          const teamId = Number(p.teamId);
          if (!playerKey || !displayName || !Number.isFinite(teamId)) continue;
          const next: SoccerSearchPlayerHit = {
            playerKey,
            displayName,
            matchCount: Number(p.matchCount) || 0,
            teamHref: String(p.teamHref || '').trim() || `/af/team/${teamId}`,
            teamId,
            teamName: String(p.teamName || '').trim() || 'Unknown',
            teamLogo: p.teamLogo ?? null,
            position: p.position ?? null,
            number: p.number ?? null,
            photo: p.photo ?? null,
          };
          const prev = byPlayer.get(playerKey);
          // Same AF id can appear in multiple league caches — keep the richest row.
          if (!prev || next.matchCount > prev.matchCount) {
            byPlayer.set(playerKey, next);
          }
        }
        const list = [...byPlayer.values()].sort(
          (a, b) => b.matchCount - a.matchCount || a.displayName.localeCompare(b.displayName)
        );
        setRosterPlayers(list);
      } catch (err) {
        if (!cancelled) {
          setRosterPlayers([]);
          setRosterError(err instanceof Error ? err.message : 'Failed to load roster');
        }
      } finally {
        if (!cancelled) setRosterLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setTeamsLoading(true);
    setTeamsError(null);
    void (async () => {
      try {
        const res = await fetch('/api/soccer/af/teams?scope=with-feeders', { cache: 'default' });
        const data = (await res.json().catch(() => null)) as {
          success?: boolean;
          error?: string;
          teams?: Array<{
            teamId?: number;
            name?: string;
            logo?: string | null;
            href?: string;
            leagueName?: string;
            leagueId?: number;
          }>;
        };
        if (cancelled) return;
        if (!res.ok || data?.success === false) {
          setClubTeams([]);
          setTeamsError(data?.error || `Teams failed (${res.status})`);
          return;
        }
        const list: SoccerSearchTeamHit[] = [];
        for (const t of data?.teams ?? []) {
          const teamId = Number(t.teamId);
          const name = String(t.name || '').trim();
          if (!Number.isFinite(teamId) || !name) continue;
          const leagueId = Number(t.leagueId);
          list.push({
            teamId,
            name,
            logo: t.logo ?? null,
            href: String(t.href || '').trim() || `/af/team/${teamId}`,
            leagueName: String(t.leagueName || '').trim() || 'League',
            leagueId: Number.isFinite(leagueId) && leagueId > 0 ? leagueId : null,
          });
        }
        setClubTeams(list);
      } catch (err) {
        if (!cancelled) {
          setClubTeams([]);
          setTeamsError(err instanceof Error ? err.message : 'Failed to load teams');
        }
      } finally {
        if (!cancelled) setTeamsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const playerSearchResults = useMemo(() => {
    const q = foldSoccerPlayerSearchText(searchQuery);
    if (!q || q.length < 2) return [] as SoccerSearchPlayerHit[];
    return rosterPlayers
      .filter((player) => {
        const haystack = foldSoccerPlayerSearchText(
          `${player.displayName} ${player.teamName} ${player.position ?? ''} ${player.playerKey}`
        );
        return haystack.includes(q);
      })
      .slice(0, 48);
  }, [rosterPlayers, searchQuery]);

  const teamSearchResults = useMemo(() => {
    const q = foldSoccerPlayerSearchText(searchQuery);
    if (!q) return [] as SoccerSearchTeamHit[];
    return clubTeams
      .filter((team) => {
        const haystack = foldSoccerPlayerSearchText(`${team.name} ${team.leagueName} ${team.teamId}`);
        return haystack.includes(q);
      })
      .slice(0, 48);
  }, [clubTeams, searchQuery]);

  const handleSelectPlayer = useCallback(
    (hit: SoccerSearchPlayerHit) => {
      setPlayerPropsChartSnapshot(null);
      setLoadingPlayerFromUrl(false);
      setTeammateFilterName(null);
      setDisplayOpponent(null);
      setMatchupOpponentLogo(null);
      setNextGameTipoff(null);
      setIsGameInProgress(false);
      setCountdown(null);
      const leagueId =
        clubTeams.find((t) => t.teamId === hit.teamId)?.leagueId ??
        null;
      const player = { ...mapHitToRosterPlayer(hit), leagueId };
      setSelectedPlayer(player);
      setSelectedTeam(hit.teamName);
      setSelectedTeamHref(hit.teamHref);
      setSelectedTeamLogo(hit.teamLogo);
      setSearchQuery(hit.displayName);
    },
    [clubTeams]
  );

  const handleSelectTeam = useCallback((hit: SoccerSearchTeamHit) => {
    setPlayerPropsChartSnapshot(null);
    setLoadingPlayerFromUrl(false);
    setTeammateFilterName(null);
    setDisplayOpponent(null);
    setMatchupOpponentLogo(null);
    setNextGameTipoff(null);
    setIsGameInProgress(false);
    setCountdown(null);
    setSelectedTeam(hit.name);
    setSelectedTeamHref(hit.href);
    setSelectedTeamLogo(hit.logo);
    setSelectedPlayer(null);
    setSearchQuery(hit.name);
  }, []);

  // Resolve restored/URL player against AF roster once loaded (needs playerId for logs).
  // Even when props already supplied pid + teamHref, still merge position/jersey/etc.
  useEffect(() => {
    if (rosterLoading || rosterPlayers.length === 0) return;
    if (!selectedPlayer?.name) {
      if (loadingPlayerFromUrl) setLoadingPlayerFromUrl(false);
      return;
    }
    const want = normalizeSoccerPlayerNameForMatch(selectedPlayer.name);
    const teamWant = selectedPlayer.team
      ? normalizeSoccerPlayerNameForMatch(selectedPlayer.team)
      : '';
    const match =
      (selectedPlayer.playerId
        ? rosterPlayers.find((p) => String(p.playerKey) === String(selectedPlayer.playerId))
        : undefined) ||
      rosterPlayers.find((p) => {
        if (normalizeSoccerPlayerNameForMatch(p.displayName) !== want) return false;
        if (!teamWant) return true;
        return normalizeSoccerPlayerNameForMatch(p.teamName) === teamWant;
      }) ||
      rosterPlayers.find((p) => normalizeSoccerPlayerNameForMatch(p.displayName) === want) ||
      rosterPlayers.find((p) =>
        normalizeSoccerPlayerNameForMatch(p.displayName).includes(want)
      );
    if (match) {
      const player = mapHitToRosterPlayer(match);
      setSelectedPlayer((prev) => {
        const fullName =
          preferFullSoccerPlayerName(prev?.name, player.name) || player.name;
        const next = {
          ...player,
          name: fullName,
          // Keep props→dash fields when roster is thinner; fill gaps (esp. position).
          position: prev?.position || player.position,
          jersey: prev?.jersey || player.jersey,
          imageUrl: player.imageUrl || prev?.imageUrl || afSoccerPlayerPhotoUrl(player.playerId),
          teamLogo: player.teamLogo || prev?.teamLogo || afSoccerTeamLogoUrl(player.teamId),
        };
        if (
          prev &&
          prev.playerId === next.playerId &&
          prev.name === next.name &&
          prev.position === next.position &&
          prev.jersey === next.jersey &&
          prev.teamHref === next.teamHref &&
          prev.imageUrl === next.imageUrl &&
          prev.teamLogo === next.teamLogo
        ) {
          return prev;
        }
        return next;
      });
      setSelectedTeam(player.team || null);
      setSelectedTeamHref(player.teamHref);
      setSelectedTeamLogo(
        player.teamLogo || selectedPlayer?.teamLogo || afSoccerTeamLogoUrl(player.teamId)
      );
      setSearchQuery((prev) => preferFullSoccerPlayerName(prev, player.name) || player.name);
    }
    setLoadingPlayerFromUrl(false);
  }, [
    rosterLoading,
    rosterPlayers,
    selectedPlayer?.name,
    selectedPlayer?.playerId,
    selectedPlayer?.team,
    selectedPlayer?.teamHref,
    loadingPlayerFromUrl,
  ]);

  // Persist page context as user navigates tabs/filters/players (NBA parity).
  useEffect(() => {
    if (!selectionHydrated) return;
    if (!selectedPlayer && !selectedTeam) {
      const existing = readPersistedSoccerPageState();
      if (existing?.selectedPlayer || existing?.selectedTeam) return;
    }
    const payload: PersistedSoccerPageState = {
      selectedPlayer,
      selectedTeam,
      selectedTeamHref,
      selectedTeamLogo,
      soccerPropsMode,
      soccerRightTab,
      searchQuery,
    };
    try {
      localStorage.setItem(SOCCER_PAGE_STATE_KEY, JSON.stringify(payload));
    } catch {
      /* ignore */
    }
  }, [
    selectedPlayer,
    selectedTeam,
    selectedTeamHref,
    selectedTeamLogo,
    soccerPropsMode,
    soccerRightTab,
    searchQuery,
    selectionHydrated,
  ]);

  const goBackToPlayerProps = useCallback(() => {
    try {
      localStorage.removeItem(SOCCER_PAGE_STATE_KEY);
    } catch {
      /* ignore */
    }
    setNavigatingToProps(true);
    const returnPath = consumePropsReturnPath('soccer');
    router.prefetch(returnPath);
    router.push(returnPath);
  }, [router]);

  const showBackToPlayerProps = Boolean(
    selectedPlayer || (soccerPropsMode === 'team' && selectedTeam)
  );

  // Keep URL in sync with selection (NBA / AFL parity).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!selectionHydrated) return;
    if (!selectedPlayer?.name && soccerPropsMode === 'player') return;
    if (!selectedTeam && soccerPropsMode === 'team') return;
    const url = new URL(window.location.href);
    if (soccerPropsMode === 'player' && selectedPlayer?.name) {
      url.searchParams.set('mode', 'player');
      url.searchParams.set('name', String(selectedPlayer.name ?? ''));
      url.searchParams.set('team', String(selectedPlayer.team ?? '').trim());
      if (selectedPlayer.playerId) url.searchParams.set('pid', String(selectedPlayer.playerId));
      else url.searchParams.delete('pid');
      if (selectedPlayer.teamId != null) url.searchParams.set('teamId', String(selectedPlayer.teamId));
      else url.searchParams.delete('teamId');
      if (selectedPlayer.teamHref) url.searchParams.set('teamHref', selectedPlayer.teamHref);
      else url.searchParams.delete('teamHref');
      if (mainChartStat) url.searchParams.set('stat', mainChartStat);
      else url.searchParams.delete('stat');
      if (soccerEffectiveLine != null && Number.isFinite(soccerEffectiveLine)) {
        url.searchParams.set('line', String(soccerEffectiveLine));
      } else url.searchParams.delete('line');
      url.searchParams.delete('player');
    } else if (soccerPropsMode === 'team' && selectedTeam) {
      url.searchParams.set('mode', 'team');
      url.searchParams.set('team', selectedTeam);
      if (selectedTeamHref) url.searchParams.set('teamHref', selectedTeamHref);
      else url.searchParams.delete('teamHref');
      url.searchParams.delete('name');
      url.searchParams.delete('player');
      url.searchParams.delete('pid');
      url.searchParams.delete('teamId');
      url.searchParams.delete('stat');
      url.searchParams.delete('line');
    } else {
      url.searchParams.delete('mode');
      url.searchParams.delete('name');
      url.searchParams.delete('team');
      url.searchParams.delete('teamHref');
      url.searchParams.delete('teamId');
      url.searchParams.delete('player');
      url.searchParams.delete('pid');
      url.searchParams.delete('stat');
      url.searchParams.delete('line');
    }
    const next = url.toString();
    if (window.location.href !== next) {
      window.history.replaceState({}, '', next);
    }
  }, [
    soccerPropsMode,
    selectedPlayer?.name,
    selectedPlayer?.team,
    selectedPlayer?.playerId,
    selectedPlayer?.teamId,
    selectedPlayer?.teamHref,
    selectedTeam,
    selectedTeamHref,
    mainChartStat,
    soccerEffectiveLine,
    selectionHydrated,
  ]);

  const hasTeamModeSelection = !!String(selectedTeam ?? '').trim();
  const showEmptyShell =
    soccerPropsMode === 'team'
      ? !hasTeamModeSelection
      : !selectedPlayer && !loadingPlayerFromUrl;
  const showStatsLoadingShell =
    loadingPlayerFromUrl ||
    (!!selectedPlayer && (statsLoadingForPlayer || !chartDelayElapsed));
  const soccerOddsChipLoading =
    soccerOddsLoading && Object.keys(soccerPlayerOddsByStat).length === 0;
  const emptyText = mounted && isDark ? 'text-gray-500' : 'text-gray-400';
  const pulse = isDark ? 'bg-gray-800' : 'bg-gray-200';

  const headerTitle =
    soccerPropsMode === 'team'
      ? selectedTeam || 'Select a Team'
      : selectedPlayer?.name || 'Select a Player';
  const headerSubtitle =
    soccerPropsMode === 'team'
      ? selectedTeam
        ? 'Game props'
        : 'Select a team'
      : selectedPlayer
        ? selectedPlayer.team
        : 'Select a player';
  const matchupLeft = soccerPropsMode === 'team' ? selectedTeam : selectedPlayer?.team || null;
  const headerPlayerPhoto =
    selectedPlayer?.imageUrl || afSoccerPlayerPhotoUrl(selectedPlayer?.playerId) || null;
  const lineupTeamId = useMemo(() => {
    if (soccerPropsMode === 'player') {
      return selectedPlayer?.teamId ?? parseAfTeamId(selectedPlayer?.teamHref) ?? null;
    }
    return (
      parseAfTeamId(selectedTeamHref) ??
      clubTeams.find((t) => t.name === selectedTeam)?.teamId ??
      null
    );
  }, [
    soccerPropsMode,
    selectedPlayer?.teamId,
    selectedPlayer?.teamHref,
    selectedTeamHref,
    selectedTeam,
    clubTeams,
  ]);

  // Instant matchup from props URL / prefetch; confirm tipoff in the background (NBA/NBL parity).
  useEffect(() => {
    if (!selectionHydrated) return;
    const teamId = lineupTeamId;
    const teamName =
      soccerPropsMode === 'player'
        ? selectedPlayer?.team || selectedTeam || ''
        : selectedTeam || '';
    if (teamId == null && !teamName) {
      setNextGameTipoff(null);
      setIsGameInProgress(false);
      return;
    }

    const teamKey = teamId != null ? `id:${teamId}` : `name:${teamName.trim().toLowerCase()}`;
    const teamChanged = Boolean(nextGameTeamKeyRef.current && nextGameTeamKeyRef.current !== teamKey);
    nextGameTeamKeyRef.current = teamKey;

    const prefetch = readSoccerNextGamePrefetch({ teamId, team: teamName });
    if (prefetch?.next_opponent || prefetch?.next_game_tipoff) {
      applyNextGameHint({
        opponent: prefetch.next_opponent,
        tipoff: prefetch.next_game_tipoff,
        opponentLogo: prefetch.opponent_logo,
      });
    } else if (teamChanged) {
      setNextGameTipoff(null);
      setMatchupOpponentLogo(null);
      // Keep props/URL opponent if present; only clear tipoff/logo on team switch.
    }

    if (teamId == null) return;

    let cancelled = false;
    void fetch(`/api/soccer/af/next-game?teamId=${teamId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const opponent = data?.next_opponent ? String(data.next_opponent) : null;
        const logo = data?.opponent_logo ? String(data.opponent_logo) : null;
        const tipoffRaw = data?.next_game_tipoff ? String(data.next_game_tipoff) : null;
        applyNextGameHint({
          opponent,
          tipoff: tipoffRaw,
          opponentLogo: logo,
        });
        writeSoccerNextGamePrefetch({
          teamId,
          team: teamName || String(teamId),
          next_opponent: opponent,
          next_game_tipoff: tipoffRaw,
          next_game_id: data?.next_game_id ? String(data.next_game_id) : null,
          opponent_logo: logo,
        });
      })
      .catch(() => {
        /* keep URL / prefetch opponent so the rest of the dashboard does not wait */
      });
    return () => {
      cancelled = true;
    };
  }, [
    selectionHydrated,
    lineupTeamId,
    soccerPropsMode,
    selectedPlayer?.team,
    selectedTeam,
    applyNextGameHint,
  ]);

  // Mark kickoff LIVE for ~2h15 after start (NBA tipoff parity).
  useEffect(() => {
    if (!nextGameTipoff) {
      setIsGameInProgress(false);
      return;
    }
    const tick = () => {
      const now = Date.now();
      const tip = nextGameTipoff.getTime();
      setIsGameInProgress(now >= tip && now - tip < SOCCER_MATCH_DURATION_MS);
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, [nextGameTipoff]);

  const matchupLeftAbbrev = matchupLeft || '';
  const displayOpponentAbbrev = displayOpponent || '—';

  /** GK board: Situation Filter (shot situations) does not apply to keepers. */
  const isSelectedGoalkeeper = useMemo(
    () => isGoalkeeperPosition(selectedPlayer?.position),
    [selectedPlayer?.position]
  );

  const defenseCompetition = useMemo(() => {
    const teamId =
      soccerPropsMode === 'player'
        ? selectedPlayer?.teamId ?? parseAfTeamId(selectedPlayer?.teamHref) ?? null
        : parseAfTeamId(selectedTeamHref) ??
          clubTeams.find((t) => t.name === selectedTeam)?.teamId ??
          null;
    const club = teamId != null ? clubTeams.find((t) => t.teamId === teamId) : null;
    const persistedLeagueId =
      selectedPlayer?.leagueId != null && Number.isFinite(selectedPlayer.leagueId) && selectedPlayer.leagueId > 0
        ? selectedPlayer.leagueId
        : null;
    const candidates = [
      club?.leagueId != null && club.leagueId > 0 ? club.leagueId : null,
      persistedLeagueId,
      playerDomestic?.leagueId ?? null,
    ];
    for (const raw of candidates) {
      if (raw == null || raw <= 0) continue;
      // Cup / UEFA ids are not domestics — injuries + ladder APIs reject them.
      if (isSoccerCupCompetitionId(raw)) continue;
      const known = soccerClubLeagueById(raw);
      if (!known) continue;
      return {
        name: known.name,
        country: known.country ?? null,
        leagueId: known.leagueId,
      };
    }
    const leagueName = String(club?.leagueName || playerDomestic?.leagueName || '').trim().toLowerCase();
    if (leagueName) {
      const known = soccerAllWarmDomestics().find((l) => l.name.toLowerCase() === leagueName);
      if (known) {
        return {
          name: known.name,
          country: known.country ?? null,
          leagueId: known.leagueId,
        };
      }
    }
    // Never invent Premier League — wrong-league DVP + abort storms on refresh.
    return { name: null as string | null, country: null as string | null, leagueId: null as number | null };
  }, [
    clubTeams,
    playerDomestic,
    selectedPlayer?.leagueId,
    selectedPlayer?.teamHref,
    selectedPlayer?.teamId,
    selectedTeam,
    selectedTeamHref,
    soccerPropsMode,
  ]);

  // Resolve opponent → domestic league so cup/UEFA Defense uses their league DVP/STE.
  useEffect(() => {
    const opponent = String(displayOpponent || '').trim();
    if (!opponent || opponent === '—') {
      setOpponentDomestic(null);
      setOpponentDomesticResolved(true);
      return;
    }
    let cancelled = false;
    setOpponentDomesticResolved(false);
    // Fast path: opponent already in product clubTeams list.
    const local = clubTeams.find((t) => t.name.toLowerCase() === opponent.toLowerCase());
    if (local?.leagueId != null && local.leagueId > 0) {
      const known = soccerClubLeagueById(local.leagueId);
      setOpponentDomestic({
        leagueId: local.leagueId,
        leagueName: known?.name ?? local.leagueName ?? 'League',
        country: known?.country ?? null,
        teamId: local.teamId ?? null,
      });
      setOpponentDomesticResolved(true);
      return;
    }
    void (async () => {
      try {
        const res = await fetch(
          `/api/soccer/af/resolve-domestic?teamName=${encodeURIComponent(opponent)}`,
          { cache: 'default' }
        );
        const json = (await res.json().catch(() => null)) as {
          found?: boolean;
          leagueId?: number;
          leagueName?: string;
          country?: string | null;
          teamId?: number | null;
        } | null;
        if (cancelled) return;
        if (json?.found && json.leagueId != null && json.leagueId > 0) {
          setOpponentDomestic({
            leagueId: json.leagueId,
            leagueName: json.leagueName || 'League',
            country: json.country ?? null,
            teamId: json.teamId ?? null,
          });
        } else {
          setOpponentDomestic(null);
        }
      } catch {
        if (!cancelled) setOpponentDomestic(null);
      } finally {
        if (!cancelled) setOpponentDomesticResolved(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clubTeams, displayOpponent]);

  /** Defense / STE cards: opponent's domestic when known (cup-safe); else player's. */
  const opponentDefenseCompetition = useMemo(() => {
    if (opponentDomestic?.leagueId != null) {
      return {
        name: opponentDomestic.leagueName,
        country: opponentDomestic.country,
        leagueId: opponentDomestic.leagueId,
      };
    }
    return defenseCompetition;
  }, [defenseCompetition, opponentDomestic]);

  const hasDisplayOpponent = Boolean(displayOpponent) && displayOpponent !== '—';
  // Hide Defense only after we know the cup opponent is outside warmed domestics.
  const showOpponentDefensePanels =
    !hasDisplayOpponent || !opponentDomesticResolved || opponentDomestic != null;

  // Stamp domestic leagueId onto the selected player once teams resolve (survives hard refresh).
  useEffect(() => {
    if (!selectedPlayer?.teamId || clubTeams.length === 0) return;
    const club = clubTeams.find((t) => t.teamId === selectedPlayer.teamId);
    const leagueId = club?.leagueId != null && club.leagueId > 0 ? club.leagueId : null;
    if (leagueId == null || isSoccerCupCompetitionId(leagueId)) return;
    if (!soccerClubLeagueById(leagueId)) return;
    if (selectedPlayer.leagueId === leagueId) return;
    setSelectedPlayer((prev) => (prev ? { ...prev, leagueId } : prev));
  }, [clubTeams, selectedPlayer?.teamId, selectedPlayer?.leagueId]);

  // Resolve player club → domestic when clubTeams miss or props stamped a cup id.
  useEffect(() => {
    const stampDomestic = (next: {
      leagueId: number;
      leagueName: string;
      country: string | null;
    }) => {
      setPlayerDomestic((prev) =>
        prev?.leagueId === next.leagueId &&
        prev.leagueName === next.leagueName &&
        prev.country === next.country
          ? prev
          : next
      );
    };
    const teamId =
      soccerPropsMode === 'player'
        ? selectedPlayer?.teamId ?? parseAfTeamId(selectedPlayer?.teamHref) ?? null
        : parseAfTeamId(selectedTeamHref) ??
          clubTeams.find((t) => t.name === selectedTeam)?.teamId ??
          null;
    const teamName =
      soccerPropsMode === 'player'
        ? String(selectedPlayer?.team || '').trim()
        : String(selectedTeam || '').trim();
    const club = teamId != null ? clubTeams.find((t) => t.teamId === teamId) : null;
    const localId = club?.leagueId != null && club.leagueId > 0 ? club.leagueId : null;
    if (localId != null && !isSoccerCupCompetitionId(localId) && soccerClubLeagueById(localId)) {
      const known = soccerClubLeagueById(localId)!;
      stampDomestic({
        leagueId: known.leagueId,
        leagueName: known.name,
        country: known.country ?? null,
      });
      return;
    }
    const persisted = selectedPlayer?.leagueId;
    if (
      persisted != null &&
      persisted > 0 &&
      !isSoccerCupCompetitionId(persisted) &&
      soccerClubLeagueById(persisted)
    ) {
      const known = soccerClubLeagueById(persisted)!;
      stampDomestic({
        leagueId: known.leagueId,
        leagueName: known.name,
        country: known.country ?? null,
      });
      return;
    }
    if (teamId == null && !teamName) {
      setPlayerDomestic(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams();
        if (teamId != null) params.set('teamId', String(teamId));
        if (teamName) params.set('teamName', teamName);
        const res = await fetch(`/api/soccer/af/resolve-domestic?${params}`, { cache: 'default' });
        const json = (await res.json().catch(() => null)) as {
          found?: boolean;
          leagueId?: number;
          leagueName?: string;
          country?: string | null;
        } | null;
        if (cancelled) return;
        if (json?.found && json.leagueId != null && json.leagueId > 0) {
          stampDomestic({
            leagueId: json.leagueId,
            leagueName: json.leagueName || 'League',
            country: json.country ?? null,
          });
          setSelectedPlayer((prev) =>
            prev && prev.leagueId !== json.leagueId ? { ...prev, leagueId: json.leagueId! } : prev
          );
        } else {
          setPlayerDomestic(null);
        }
      } catch {
        if (!cancelled) setPlayerDomestic(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    clubTeams,
    selectedPlayer?.leagueId,
    selectedPlayer?.team,
    selectedPlayer?.teamHref,
    selectedPlayer?.teamId,
    selectedTeam,
    selectedTeamHref,
    soccerPropsMode,
  ]);

  /** Pitch / situation cards for xgstats leagues (outfield). Keep slot while leagueId resolves. */
  const showXgstatsCards = useMemo(() => {
    if (soccerPropsMode !== 'player' || isSelectedGoalkeeper || !selectedPlayer) return false;
    if (defenseCompetition.leagueId == null) return true;
    return soccerLeagueSupportsXgstats(defenseCompetition.leagueId);
  }, [
    soccerPropsMode,
    isSelectedGoalkeeper,
    selectedPlayer,
    defenseCompetition.leagueId,
  ]);

  const steSeasonYear = currentSoccerClubSeasonYear();
  const logoByTeam = useMemo(() => {
    const out: Record<string, string> = {};
    for (const t of clubTeams) {
      if (!t.logo) continue;
      out[t.name] = t.logo;
      out[String(t.teamId)] = t.logo;
    }
    return out;
  }, [clubTeams]);
  const matchupLeftLogo =
    soccerPropsMode === 'team'
      ? selectedTeamLogo ||
        afSoccerTeamLogoUrl(parseAfTeamId(selectedTeamHref)) ||
        (selectedTeam ? logoByTeam[selectedTeam] : null) ||
        null
      : selectedPlayer?.teamLogo ||
        afSoccerTeamLogoUrl(selectedPlayer?.teamId) ||
        (selectedPlayer?.team ? logoByTeam[selectedPlayer.team] : null) ||
        (selectedPlayer?.teamId != null ? logoByTeam[String(selectedPlayer.teamId)] : null) ||
        selectedTeamLogo ||
        null;
  const injuryGameLogs = useMemo(
    () =>
      (playerPropsChartSnapshot?.matches ?? []).map((m) => ({
        ...(m as unknown as Record<string, unknown>),
        season: steSeasonYear,
      })),
    [playerPropsChartSnapshot?.matches, steSeasonYear]
  );
  const matchupLogoFilter = {
    filter: isDark
      ? 'drop-shadow(0 0 1px rgba(255,255,255,0.95))'
      : 'drop-shadow(0 0 1px rgba(15,23,42,0.45))',
  } as const;
  // Same center states as NBA/NBL (Tipoff in → Kickoff in for soccer).
  const matchupCenterStatus =
    displayOpponent && countdown && !isGameInProgress ? (
      <div className="flex flex-col items-center flex-shrink-0 min-w-[72px] xl:min-w-[80px]">
        <div className="text-[9px] xl:text-[10px] text-gray-500 dark:text-gray-400 mb-0.5 whitespace-nowrap">
          Kickoff in
        </div>
        <div className="text-xs xl:text-sm font-mono font-semibold text-gray-900 dark:text-white whitespace-nowrap tabular-nums">
          {String(countdown.hours).padStart(2, '0')}:
          {String(countdown.minutes).padStart(2, '0')}:
          {String(countdown.seconds).padStart(2, '0')}
        </div>
      </div>
    ) : displayOpponent && isGameInProgress ? (
      <div className="flex flex-col items-center flex-shrink-0 min-w-[72px]">
        <div className="text-xs xl:text-sm font-semibold text-green-600 dark:text-green-400 whitespace-nowrap animate-live-pulse-green">
          LIVE
        </div>
      </div>
    ) : displayOpponent && nextGameTipoff ? (
      <div className="flex flex-col items-center flex-shrink-0">
        <div className="text-[9px] xl:text-[10px] text-gray-500 dark:text-gray-400 whitespace-nowrap">
          Game time passed
        </div>
      </div>
    ) : (
      <span className="text-gray-500 dark:text-gray-400 font-medium text-[10px] xl:text-xs flex-shrink-0">
        VS
      </span>
    );
  const searchBusy = soccerPropsMode === 'team' ? teamsLoading : rosterLoading;
  const searchError = soccerPropsMode === 'team' ? teamsError : rosterError;

  const placeholderDark = !!mounted && isDark;
  const injuriesCard = (
    <SoccerInjuriesCard
      isDark={placeholderDark}
      season={steSeasonYear}
      leagueId={defenseCompetition.leagueId}
      teamId={
        soccerPropsMode === 'player'
          ? selectedPlayer?.teamId ?? null
          : parseAfTeamId(selectedTeamHref) ?? null
      }
      playerTeam={matchupLeft}
      playerName={soccerPropsMode === 'player' ? selectedPlayer?.name ?? null : matchupLeft}
      gameLogs={injuryGameLogs}
      rosterPlayers={pieRosterPlayers}
      teammateFilterName={teammateFilterName}
      setTeammateFilterName={setTeammateFilterName}
      withWithoutMode={withWithoutMode}
      setWithWithoutMode={setWithWithoutMode}
      clearTeammateFilter={clearTeammateFilter}
    />
  );
  const leagueTableCard = (
    <SoccerLeagueTableCard
      isDark={placeholderDark}
      leagueId={defenseCompetition.leagueId}
      season={steSeasonYear}
      logoByTeam={logoByTeam}
    />
  );

  const filterByButtons = (size: 'mobile' | 'desktop') => {
    const btnBase =
      size === 'mobile'
        ? 'px-3 sm:px-4 md:px-6 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors border'
        : 'px-3 sm:px-4 md:px-6 py-2 rounded-lg text-xs sm:text-sm md:text-base font-medium transition-colors border';
    return (
      <div className="flex gap-2 md:gap-3 flex-wrap mb-3">
        <button
          type="button"
          onClick={() => {
            setSoccerPropsMode('player');
            setSearchQuery('');
            setMainChartStatAndResetLine((prev) => (isSoccerTeamGameStat(prev) ? 'goals' : prev));
          }}
          className={`relative ${btnBase} ${
            soccerPropsMode === 'player'
              ? 'bg-purple-600 text-white border-purple-500'
              : 'bg-gray-100 dark:bg-[#0a1929] text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600 border-gray-200 dark:border-gray-600'
          }`}
        >
          Player Props
        </button>
        <button
          type="button"
          disabled
          aria-disabled="true"
          title="Game Props coming soon"
          className={`${btnBase} cursor-not-allowed opacity-50 bg-gray-100 dark:bg-[#0a1929] text-gray-500 dark:text-gray-500 border-gray-200 dark:border-gray-700`}
        >
          Game Props
        </button>
      </div>
    );
  };

  const rightTabButtons = (layout: 'mobile' | 'desktop') => {
    const touch = layout === 'mobile' ? ' touch-manipulation' : '';
    const tabBtn = (active: boolean, extra = '') =>
      `flex-1 ${layout === 'mobile' ? 'px-3 sm:px-2 md:px-3 py-2.5 sm:py-2 text-xs sm:text-xs md:text-sm' : 'px-2 xl:px-3 py-1.5 xl:py-2 text-xs xl:text-sm'} font-medium rounded-lg transition-colors border${touch} ${
        active
          ? 'bg-purple-600 text-white border-purple-600'
          : 'bg-gray-100 dark:bg-[#0a1929] text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600 border-gray-200 dark:border-gray-700'
      }${extra}`;

    return (
      <div className={`flex ${layout === 'mobile' ? 'gap-2 sm:gap-2' : 'gap-1.5 xl:gap-2'} mb-2 flex-shrink-0`}>
        {soccerPropsMode === 'player' && (
          <button
            type="button"
            onClick={() => {
              if (freeTier) {
                openProUpgrade();
                return;
              }
              visitRightTab('dvp');
            }}
            className={`relative overflow-visible inline-flex items-center justify-center gap-1.5 ${tabBtn(
              soccerRightTab === 'dvp',
              freeTier ? ' cursor-pointer opacity-65' : ''
            )}`}
          >
            Defense
            {freeTier ? <ProLockMark /> : null}
          </button>
        )}
        <button
          type="button"
          onClick={() => visitRightTab('breakdown')}
          className={tabBtn(soccerRightTab === 'breakdown')}
        >
          Opponent Breakdown
        </button>
        <button
          type="button"
          onClick={() => visitRightTab('team_matchup')}
          className={tabBtn(soccerRightTab === 'team_matchup')}
        >
          Team Matchup
        </button>
      </div>
    );
  };

  const rightTabBody = (minH?: string) => (
  <>
      {soccerPropsMode === 'player' && soccerRightTabsVisited.has('dvp') && (
        <div className={soccerRightTab === 'dvp' ? 'w-full' : 'hidden'}>
          {showOpponentDefensePanels ? (
            <SoccerDvpPanel
              isDark={placeholderDark}
              nextCompetitionName={opponentDefenseCompetition.name}
              nextCompetitionCountry={opponentDefenseCompetition.country}
              leagueId={opponentDefenseCompetition.leagueId}
              opponentName={displayOpponent}
              opponentHref={null}
              opponentLogoUrl={matchupOpponentLogo}
              playerPosition={selectedPlayer?.position ?? null}
              playerId={selectedPlayer?.playerId ?? null}
              emptyTextClass="text-gray-500 dark:text-gray-400"
              showSkeleton={false}
            />
          ) : (
            <div className={`px-2 py-6 text-center text-sm ${minH || ''} text-gray-500 dark:text-gray-400`}>
              Defense stats unavailable — opponent is outside warmed domestic leagues.
            </div>
          )}
        </div>
      )}
      {soccerRightTabsVisited.has('breakdown') && (
        <div className={soccerRightTab === 'breakdown' ? 'w-full' : 'hidden'}>
          {showOpponentDefensePanels ? (
            <SoccerOpponentBreakdownCard
              isDark={placeholderDark}
              playerName={
                soccerPropsMode === 'team' ? matchupLeft : selectedPlayer?.name ?? null
              }
              lastOpponent={displayOpponent}
              leagueId={opponentDefenseCompetition.leagueId}
              seasonYear={steSeasonYear}
            />
          ) : (
            <div className="px-2 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
              Opponent breakdown unavailable for this matchup.
            </div>
          )}
        </div>
      )}
      {soccerRightTabsVisited.has('team_matchup') && (
        <div className={soccerRightTab === 'team_matchup' ? 'w-full' : 'hidden'}>
          {defenseCompetition.leagueId != null &&
          (!hasDisplayOpponent ||
            opponentDomestic?.leagueId != null ||
            !opponentDomesticResolved) ? (
            <SoccerTeamMatchupCard
              isDark={placeholderDark}
              teamName={matchupLeft}
              opponentName={displayOpponent}
              leagueId={defenseCompetition.leagueId}
              opponentLeagueId={
                opponentDomestic?.leagueId ?? defenseCompetition.leagueId
              }
              seasonYear={steSeasonYear}
              resolveTeamLogo={(name) => {
                if (name === matchupLeft) return matchupLeftLogo;
                if (name === displayOpponent) return matchupOpponentLogo;
                return clubTeams.find((t) => t.name === name)?.logo ?? null;
              }}
            />
          ) : (
            <div className="px-2 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
              Team matchup unavailable — opponent is outside warmed domestic leagues.
            </div>
          )}
        </div>
      )}
    </>
  );

  const lineMovementCard = (
    <SoccerLineMovementCard
      isDark={placeholderDark}
      playerName={selectedPlayer?.name ? String(selectedPlayer.name) : null}
      playerTeam={selectedPlayer?.team || null}
      opponentName={displayOpponent}
      stat={playerPropsChartSnapshot?.mainStatKey || 'goals'}
    />
  );

  return (
    <div className="dashboard-scroll-root min-h-screen bg-gray-50 dark:bg-[#050d1a] transition-colors">
      <LoadingBar
        isLoading={navigatingToProps}
        isDark={isDark}
        showImmediately={navigatingToProps}
        mobileOffset={0}
      />
      <DashboardStyles />
      <div className="px-0 dashboard-container" style={containerStyle}>
        <div className={innerContainerClassName} style={innerContainerStyle}>
          <div className="pt-4 min-h-0 lg:h-full dashboard-container" style={{ paddingLeft: 0 }}>
            <DashboardLeftSidebarWrapper
              sidebarOpen={sidebarOpen}
              setSidebarOpen={setSidebarOpen}
              oddsFormat={oddsFormat}
              setOddsFormat={setOddsFormat}
              hasPremium={isPro}
              avatarUrl={avatarUrl}
              username={username}
              userEmail={userEmail}
              isPro={isPro}
              onSubscriptionClick={() => router.push('/subscription')}
              onSignOutClick={async () => {
                await supabase.auth.signOut({ scope: 'local' });
                router.push('/');
              }}
              onProfileUpdated={({ username: u, avatar_url: a }) => {
                if (u !== undefined) setUsername(u ?? null);
                if (a !== undefined) setAvatarUrl(a ?? null);
              }}
              showDashboardNavLinks
            />
            <div className="flex flex-col lg:flex-row gap-0 lg:gap-0 min-h-0">
              <div className={mainContentClassName} style={mainContentStyle}>
                {/* 1. Filter By — mobile */}
                <div
                  className={`order-1 lg:hidden rounded-lg ${SOCCER_DASH_CARD_GLOW} px-3 md:px-4 pt-3 md:pt-4 pb-4 md:pb-5 relative overflow-visible`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm md:text-base font-semibold text-gray-900 dark:text-white">Filter By</h3>
                  </div>
                  {filterByButtons('mobile')}
                </div>

                {/* 2. Header — NBA name/player/matchup parity + search bar */}
                <div
                  className={`order-2 lg:order-none relative z-[60] rounded-lg ${SOCCER_DASH_CARD_GLOW} p-3 sm:p-4 md:p-6 w-full min-w-0 flex-shrink-0 mr-0 overflow-visible`}
                >
                  <div className="flex flex-col gap-1.5 lg:gap-3">
                    {/* Desktop: player info | centered matchup */}
                    <div className="hidden lg:grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3 w-full min-w-0">
                      <div className="min-w-0">
                        {showBackToPlayerProps ? (
                          <button
                            type="button"
                            onClick={goBackToPlayerProps}
                            className="flex items-center gap-1.5 mb-2 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 transition-colors"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                            </svg>
                            <span>Back to Player Props</span>
                          </button>
                        ) : null}
                        <div className="flex items-center gap-3 min-w-0">
                          {soccerPropsMode === 'player' && headerPlayerPhoto ? (
                            <img
                              src={headerPlayerPhoto}
                              alt={selectedPlayer?.name || ''}
                              className="w-10 h-10 rounded-full object-cover flex-shrink-0 bg-gray-200 dark:bg-gray-700"
                            />
                          ) : null}
                          <div className="min-w-0">
                            <div className="flex items-baseline gap-3 mb-1">
                              <h1 className="text-lg font-bold text-gray-900 dark:text-white leading-tight break-words">
                                {headerTitle}
                              </h1>
                              {soccerPropsMode === 'player' &&
                              selectedPlayer?.jersey != null &&
                              String(selectedPlayer.jersey).trim() !== '' ? (
                                <span className="text-sm font-semibold text-gray-600 dark:text-gray-400 flex-shrink-0">
                                  #{String(selectedPlayer.jersey)}
                                </span>
                              ) : null}
                            </div>
                            <div className="text-xs text-gray-600 dark:text-gray-400 leading-snug break-words">
                              {headerSubtitle}
                            </div>
                            {soccerPropsMode === 'player' &&
                            formatSoccerMappedPositionLabel(selectedPlayer?.position) ? (
                              <div className="text-xs text-gray-600 dark:text-gray-400">
                                {formatSoccerMappedPositionLabel(selectedPlayer?.position)}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      <div className="flex justify-center">
                        {matchupLeft ? (
                          <div className="flex items-center gap-2 xl:gap-3 bg-gray-50 dark:bg-[#0a1929] rounded-lg px-2 py-1.5 xl:px-3 xl:py-2 flex-nowrap">
                            <div className="flex items-center gap-1 xl:gap-1.5 min-w-0">
                              {matchupLeftLogo ? (
                                <img
                                  src={matchupLeftLogo}
                                  alt={matchupLeft}
                                  className="w-6 h-6 xl:w-8 xl:h-8 object-contain flex-shrink-0"
                                  style={matchupLogoFilter}
                                />
                              ) : null}
                              <span className="font-bold text-gray-900 dark:text-white text-xs xl:text-sm whitespace-nowrap">
                                {matchupLeftAbbrev || matchupLeft}
                              </span>
                            </div>
                            {matchupCenterStatus}
                            <div className="flex items-center gap-1 xl:gap-1.5 min-w-0">
                              {displayOpponent ? (
                                <>
                                  {matchupOpponentLogo ? (
                                    <img
                                      src={matchupOpponentLogo}
                                      alt={displayOpponent}
                                      className="w-6 h-6 xl:w-8 xl:h-8 object-contain flex-shrink-0"
                                      style={matchupLogoFilter}
                                    />
                                  ) : null}
                                  <span className="font-bold text-gray-900 dark:text-white text-xs xl:text-sm whitespace-nowrap">
                                    {displayOpponentAbbrev}
                                  </span>
                                </>
                              ) : (
                                <span className="text-gray-400 dark:text-gray-500 text-xs xl:text-sm font-medium flex-shrink-0">
                                  —
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 bg-gray-50 dark:bg-[#0a1929] rounded-lg px-4 py-2">
                            <span className="text-gray-400 dark:text-gray-500 text-sm font-medium">
                              {soccerPropsMode === 'team' ? 'Select Team' : 'Select Player'}
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="flex justify-end self-center">{sharpEvBadge()}</div>
                    </div>

                    {/* Mobile: name, then full team/position, then matchup on its own row */}
                    <div className="lg:hidden flex flex-col gap-0.5 relative">
                      {sharpEvBadge(true)}
                      <div className="w-full min-w-0">
                        <div className="flex-shrink-0 min-w-0">
                          {selectedPlayer || (soccerPropsMode === 'team' && selectedTeam) ? (
                            <div>
                              {showBackToPlayerProps ? (
                                <button
                                  type="button"
                                  onClick={goBackToPlayerProps}
                                  className="flex items-center gap-1.5 mb-1 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 transition-colors"
                                >
                                  <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                  </svg>
                                  <span>Back to Player Props</span>
                                </button>
                              ) : null}
                              <div className="flex items-center gap-2 min-w-0">
                                {soccerPropsMode === 'player' && headerPlayerPhoto ? (
                                  <img
                                    src={headerPlayerPhoto}
                                    alt={selectedPlayer?.name || ''}
                                    className="w-8 h-8 rounded-full object-cover flex-shrink-0 bg-gray-200 dark:bg-gray-700"
                                  />
                                ) : null}
                                <div className="flex items-baseline gap-2 min-w-0">
                                  <h1 className="text-lg font-bold text-gray-900 dark:text-white truncate">
                                    {headerTitle}
                                  </h1>
                                  {soccerPropsMode === 'player' &&
                                  selectedPlayer?.jersey != null &&
                                  String(selectedPlayer.jersey).trim() !== '' ? (
                                    <span className="text-sm font-semibold text-gray-600 dark:text-gray-400 flex-shrink-0">
                                      #{String(selectedPlayer.jersey)}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          ) : loadingPlayerFromUrl ? (
                            <div className="min-w-0 flex-1">
                              <div className="h-6 w-36 rounded animate-pulse bg-gray-300 dark:bg-gray-600" />
                            </div>
                          ) : (
                            <div>
                              <h1 className="text-lg font-bold text-gray-900 dark:text-white">
                                {soccerPropsMode === 'team' ? 'Select a Team' : 'Select a Player'}
                              </h1>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5 w-full min-w-0">
                        <div className="w-full min-w-0">
                          {selectedPlayer || (soccerPropsMode === 'team' && selectedTeam) ? (
                            <div>
                              {soccerPropsMode === 'player' ? (
                                <div className="text-xs text-gray-600 dark:text-gray-400 leading-snug break-words">
                                  {headerSubtitle || '—'}
                                </div>
                              ) : null}
                              {soccerPropsMode === 'player' &&
                              formatSoccerMappedPositionLabel(selectedPlayer?.position) ? (
                                <div className="text-xs text-gray-600 dark:text-gray-400 leading-snug">
                                  {formatSoccerMappedPositionLabel(selectedPlayer?.position)}
                                </div>
                              ) : null}
                            </div>
                          ) : loadingPlayerFromUrl ? (
                            <div className="space-y-1">
                              <div className="h-3 w-40 rounded animate-pulse bg-gray-200 dark:bg-gray-700" />
                              <div className="h-3 w-16 rounded animate-pulse bg-gray-200 dark:bg-gray-700" />
                            </div>
                          ) : (
                            <div className="text-xs text-gray-600 dark:text-gray-400">
                              Search for a player below
                            </div>
                          )}
                        </div>
                        <div className="flex justify-center w-full min-w-0">
                          {matchupLeft ? (
                            <div className="flex items-center gap-2 bg-gray-50 dark:bg-[#0a1929] rounded-lg px-2.5 py-1.5 w-fit max-w-full">
                              <div className="flex items-center gap-1 min-w-0">
                                {matchupLeftLogo ? (
                                  <img
                                    src={matchupLeftLogo}
                                    alt={matchupLeft}
                                    className="w-6 h-6 object-contain flex-shrink-0"
                                    style={matchupLogoFilter}
                                  />
                                ) : null}
                                <span className="font-bold text-gray-900 dark:text-white text-xs whitespace-nowrap">
                                  {matchupLeftAbbrev || matchupLeft}
                                </span>
                              </div>
                              {matchupCenterStatus}
                              <div className="flex items-center gap-1 min-w-0">
                                {displayOpponent ? (
                                  <>
                                    {matchupOpponentLogo ? (
                                      <img
                                        src={matchupOpponentLogo}
                                        alt={displayOpponent}
                                        className="w-6 h-6 object-contain flex-shrink-0"
                                        style={matchupLogoFilter}
                                      />
                                    ) : null}
                                    <span className="font-bold text-gray-900 dark:text-white text-xs whitespace-nowrap">
                                      {displayOpponentAbbrev}
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-gray-400 dark:text-gray-500 text-xs">—</span>
                                )}
                              </div>
                            </div>
                          ) : loadingPlayerFromUrl ? (
                            <div className="h-9 w-48 rounded-lg animate-pulse bg-gray-200 dark:bg-gray-700" />
                          ) : (
                            <div className="flex items-center gap-2 bg-gray-50 dark:bg-[#0a1929] rounded-lg px-3 py-2">
                              <span className="text-gray-400 dark:text-gray-500 text-sm font-medium">
                                {soccerPropsMode === 'team' ? 'Select Team' : 'Select Player'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                  </div>
                </div>

                {/* 3. Chart */}
                <div
                  className={`order-3 lg:order-none chart-container-no-focus relative z-10 rounded-lg p-0 h-[520px] sm:h-[460px] md:h-[510px] lg:h-[580px] w-full flex flex-col min-w-0 flex-shrink-0 ${
                    showAdvancedFilters ? 'overflow-visible' : 'overflow-hidden'
                  } ${SOCCER_DASH_CARD_GLOW} sm:pt-0 sm:pr-1 sm:pb-0 sm:pl-0 md:pt-1 md:pr-2 md:pb-0 md:pl-0 lg:pt-2 lg:pr-3 lg:pb-0 lg:pl-0`}
                  style={{ outline: 'none' }}
                >
                  {showEmptyShell ? (
                    <div className="h-full w-full" />
                  ) : showStatsLoadingShell ? (
                    <div className="h-full w-full flex flex-col" style={{ padding: '16px 8px 8px 8px' }}>
                      <div className="flex-1 flex items-end justify-center gap-1 px-2 h-full">
                        {[45, 62, 38, 71, 55, 48, 65, 42, 58, 51, 47, 63, 39, 72, 56, 49, 66, 43, 59, 52].map(
                          (height, idx) => (
                            <div
                              key={idx}
                              className="flex-1 max-w-[50px] flex flex-col items-center justify-end"
                              style={{ height: '100%' }}
                            >
                              <div
                                className={`w-full rounded-t animate-pulse ${pulse}`}
                                style={{
                                  height: `${height}%`,
                                  animationDelay: `${idx * 0.08}s`,
                                  minHeight: '30px',
                                  minWidth: '28px',
                                }}
                              />
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  ) : soccerPropsMode === 'player' && selectedPlayer?.playerId ? (
                    <SoccerPlayerPropsTestCard
                      teamHref={selectedPlayer.teamHref || selectedTeamHref}
                      playerKey={selectedPlayer.playerId}
                      displayName={selectedPlayer.name}
                      playerPosition={selectedPlayer.position}
                      nextOpponentName={displayOpponent}
                      isDark={Boolean(mounted && isDark)}
                      emptyTextClass={emptyText}
                      onChartSnapshotChange={handlePlayerPropsChartSnapshot}
                      controlledLineValue={soccerEffectiveLine}
                      preferredStatKey={mainChartStat}
                      onSelectedStatKeyChange={(statKey) => {
                        const next = canonicalSoccerStatKey(statKey);
                        if (next === mainChartStat) return;
                        setMainChartStat(next);
                        // User changed stat — drop props→dash line lock and auto-pick.
                        hasIncomingSoccerLineRef.current = false;
                        incomingLineRef.current = null;
                        autoLineStatRef.current = null;
                        setSoccerLineValue(null);
                      }}
                      statLineCounts={soccerStatLineCounts}
                      slotLeftOfLine={
                        soccerOddsChipLoading ? (
                          <div
                            className={`h-9 w-[9.5rem] flex-shrink-0 rounded-xl animate-pulse ${pulse}`}
                          />
                        ) : (
                          <NbaLineSelector
                            books={soccerDisplayOddsBooks}
                            market={soccerOddsMarket}
                            selectedBookIndex={soccerBookIndex}
                            onSelectBookIndex={setSelectedSoccerBookIndex}
                            oddsFormat={oddsFormat}
                            isDark={Boolean(mounted && isDark)}
                            homeTeam={soccerOddsHomeTeam}
                            awayTeam={soccerOddsAwayTeam}
                            disabled={!soccerDisplayOddsBooks.length}
                            currentLineValue={soccerEffectiveLine}
                            onSelectLineValue={(lineValue) => {
                              hasIncomingSoccerLineRef.current = false;
                              incomingLineRef.current = null;
                              setSoccerLineValue(lineValue);
                              if (soccerOddsMarket !== 'total') return;
                              const highest = nbaHighestOddsBookIndexForLine(
                                soccerDisplayOddsBooks,
                                lineValue
                              );
                              if (highest != null) setSelectedSoccerBookIndex(highest);
                            }}
                          />
                        )
                      }
                    />
                  ) : (
                    <SoccerShellPlaceholder
                      title="Main chart"
                      isDark={placeholderDark}
                      minHeightClass="min-h-full"
                    />
                  )}
                </div>

                {/* 4. Supporting stats (player mode) — NBA shell parity */}
                {soccerPropsMode === 'player' && (
                  <div
                    className={`order-4 lg:order-none w-full min-w-0 flex flex-col rounded-lg ${SOCCER_DASH_CARD_GLOW} mt-0 py-3 sm:py-4 md:py-4 px-0 lg:px-3 xl:px-4`}
                  >
                    {showEmptyShell ? (
                      <div className="min-h-[220px]" />
                    ) : playerPropsChartSnapshot?.loading ||
                      (selectedPlayer && !playerPropsChartSnapshot) ? (
                      <div className="flex items-center justify-center py-8">
                        <div className="space-y-3 w-full max-w-md">
                          <div className={`h-4 w-32 rounded animate-pulse ${pulse} mx-auto`} />
                          <div className="grid grid-cols-2 gap-4">
                            <div
                              className={`h-20 rounded-lg animate-pulse ${pulse}`}
                              style={{ animationDelay: '0.1s' }}
                            />
                            <div
                              className={`h-20 rounded-lg animate-pulse ${pulse}`}
                              style={{ animationDelay: '0.2s' }}
                            />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <h3
                          className={`text-sm font-semibold mb-1 px-3 sm:px-4 ${
                            isDark ? 'text-gray-200' : 'text-gray-800'
                          }`}
                        >
                          Supporting stats
                        </h3>
                        {!playerPropsChartSnapshot?.matches.length ? (
                          <div
                            className={`min-h-[120px] flex items-center justify-center px-4 text-center text-sm ${emptyText}`}
                          >
                            No cached player stats yet for supporting bars.
                          </div>
                        ) : (
                          <SoccerPlayerSupportingStats
                            matches={playerPropsChartSnapshot.matches}
                            mainStatKey={playerPropsChartSnapshot.mainStatKey}
                            timeframe={playerPropsChartSnapshot.timeframe}
                            competitionFilter={playerPropsChartSnapshot.competitionFilter}
                            nextOpponentName={displayOpponent}
                            isDark={Boolean(mounted && isDark)}
                            alignRightTight={false}
                          />
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Player Profile Radar — desktop (below Supporting Stats, NBA parity). Hidden for GKs. */}
                {soccerPropsMode === 'player' && !isSelectedGoalkeeper && (
                  <div
                    className={`hidden lg:flex w-full min-w-0 flex-col rounded-lg ${SOCCER_DASH_CARD_GLOW} mt-0 py-3 sm:py-4 md:py-4 px-0 lg:px-3 xl:px-4`}
                  >
                    {showEmptyShell ? (
                      <div className="min-h-[280px]" />
                    ) : loadingPlayerFromUrl || !selectedPlayer?.playerId ? (
                      <div className={`h-[280px] w-full rounded-lg animate-pulse ${pulse}`} />
                    ) : (
                      <SoccerPlayerProfileRadar
                        playerId={selectedPlayer.playerId}
                        playerName={selectedPlayer.name}
                        teamId={selectedPlayer.teamId}
                        season={currentSoccerClubSeasonYear()}
                        isDark={!!mounted && isDark}
                      />
                    )}
                  </div>
                )}

                {/* Involvement Share — NBA Advanced averages parity (shots / SOT / G+A) */}
                {soccerPropsMode === 'player' && (
                  <div
                    className={`order-7 lg:order-none w-full min-w-0 flex flex-col rounded-lg ${SOCCER_DASH_CARD_GLOW} pt-4 pb-2 sm:pt-4 sm:pb-2 md:pt-4 md:pb-2 lg:py-4 px-0 ${
                      showAdvancedFilters ? 'lg:pl-3 lg:pr-6 xl:pl-4 xl:pr-7' : 'lg:px-3 xl:px-4'
                    }`}
                  >
                    {showEmptyShell ? (
                      <div className="min-h-[240px]" />
                    ) : loadingPlayerFromUrl || !selectedPlayer?.playerId ? (
                      <div className="flex items-center justify-center py-8">
                        <div className={`h-[220px] w-full max-w-md rounded-lg animate-pulse ${pulse}`} />
                      </div>
                    ) : (
                      <ProFeatureLock locked={freeTier}>
                        <SoccerInvolvementShare
                          teamId={selectedPlayer.teamId}
                          playerId={selectedPlayer.playerId}
                          playerName={selectedPlayer.name}
                          isDark={!!mounted && isDark}
                          rosterPlayers={pieRosterPlayers}
                          teammateFilterName={teammateFilterName}
                          setTeammateFilterName={setTeammateFilterName}
                          withWithoutMode={withWithoutMode}
                          setWithWithoutMode={setWithWithoutMode}
                          clearTeammateFilter={clearTeammateFilter}
                          valuesLocked={freeTier}
                        />
                      </ProFeatureLock>
                    )}
                  </div>
                )}

                {/* Last Lineups + Game Log — desktop */}
                {soccerPropsMode === 'player' && (
                  <div
                    className={`hidden lg:flex w-full min-w-0 flex-col rounded-lg ${SOCCER_DASH_CARD_GLOW} py-3 sm:py-4 md:py-4 px-0 ${
                      showAdvancedFilters ? 'lg:pl-3 lg:pr-6 xl:pl-4 xl:pr-7' : 'lg:px-3 xl:px-4'
                    }`}
                  >
                    {showEmptyShell ? (
                      <div className="min-h-[180px]" />
                    ) : (
                      <SoccerLastLineupsCard
                        teamId={lineupTeamId}
                        selectedPlayerName={selectedPlayer?.name}
                        selectedPlayerId={selectedPlayer?.playerId}
                        isDark={!!mounted && isDark}
                        onOpponentResolved={handleOpponentResolved}
                      />
                    )}
                    <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
                      <SoccerGameLog
                        matches={playerPropsChartSnapshot?.matches ?? []}
                        isDark={placeholderDark}
                        selectedPlayer={selectedPlayer}
                        isLoading={
                          !!selectedPlayer &&
                          (!!playerPropsChartSnapshot?.loading || !playerPropsChartSnapshot)
                        }
                        teamName={selectedPlayer?.team ?? null}
                        teamLogo={selectedPlayer?.teamLogo ?? null}
                      />
                    </div>
                  </div>
                )}

                {soccerPropsMode === 'team' && (
                  <div
                    className={`hidden lg:flex w-full min-w-0 flex-col rounded-lg ${SOCCER_DASH_CARD_GLOW} mt-0 py-3 sm:py-4 md:py-4 px-0 lg:px-3 xl:px-4`}
                  >
                    {showEmptyShell ? (
                      <div className="min-h-[180px]" />
                    ) : (
                      <SoccerLastLineupsCard
                        teamId={lineupTeamId}
                        selectedPlayerName={null}
                        selectedPlayerId={null}
                        isDark={!!mounted && isDark}
                        onOpponentResolved={handleOpponentResolved}
                      />
                    )}
                  </div>
                )}

                {/* DvP tabs — mobile */}
                <div
                  className={`order-5 lg:hidden w-full min-w-0 flex flex-col rounded-lg ${SOCCER_DASH_CARD_GLOW} p-3 sm:p-4 md:p-4 ${
                    soccerRightTab === 'dvp'
                      ? 'overflow-visible pb-4'
                      : 'h-[60vh] max-h-[60vh] overflow-hidden'
                  }`}
                >
                  {rightTabButtons('mobile')}
                  <div
                    className={
                      soccerRightTab === 'dvp'
                        ? 'relative w-full min-w-0'
                        : 'relative w-full min-w-0 flex-1 min-h-0 overflow-y-auto'
                    }
                  >
                    {rightTabBody()}
                  </div>
                </div>

                {/* Player Profile Radar — mobile (below DvP, NBA parity). Hidden for GKs. */}
                {soccerPropsMode === 'player' && !isSelectedGoalkeeper && (
                  <div
                    className={`order-6 lg:hidden w-full min-w-0 flex flex-col rounded-lg ${SOCCER_DASH_CARD_GLOW} py-3 px-0 sm:py-4`}
                  >
                    {showEmptyShell ? (
                      <div className="min-h-[280px]" />
                    ) : loadingPlayerFromUrl || !selectedPlayer?.playerId ? (
                      <div className={`mx-3 h-[280px] rounded-lg animate-pulse ${pulse}`} />
                    ) : (
                      <SoccerPlayerProfileRadar
                        playerId={selectedPlayer.playerId}
                        playerName={selectedPlayer.name}
                        teamId={selectedPlayer.teamId}
                        season={currentSoccerClubSeasonYear()}
                        isDark={!!mounted && isDark}
                      />
                    )}
                  </div>
                )}

                {/* Line Movement — mobile */}
                {soccerPropsMode === 'player' && (
                  <div className={`order-9 lg:hidden w-full min-w-0 rounded-lg ${SOCCER_DASH_CARD_GLOW} p-3 sm:p-4`}>
                    {lineMovementCard}
                  </div>
                )}

                {/* Lineups — mobile */}
                <div className={`order-10 lg:hidden w-full max-w-full min-w-0 rounded-lg ${SOCCER_DASH_CARD_GLOW} py-3 px-0 sm:py-4`}>
                  {showEmptyShell ? (
                    <div className="min-h-[160px]" />
                  ) : (
                    <SoccerLastLineupsCard
                      teamId={lineupTeamId}
                      selectedPlayerName={soccerPropsMode === 'player' ? selectedPlayer?.name : null}
                      selectedPlayerId={soccerPropsMode === 'player' ? selectedPlayer?.playerId : null}
                      isDark={!!mounted && isDark}
                      onOpponentResolved={handleOpponentResolved}
                    />
                  )}
                </div>

                {/* Game Log — mobile */}
                {soccerPropsMode === 'player' && (
                  <div className={`order-12 lg:hidden w-full min-w-0 rounded-lg ${SOCCER_DASH_CARD_GLOW} overflow-hidden`}>
                    <SoccerGameLog
                      matches={playerPropsChartSnapshot?.matches ?? []}
                      isDark={placeholderDark}
                      selectedPlayer={selectedPlayer}
                      isLoading={
                        !!selectedPlayer &&
                        (!!playerPropsChartSnapshot?.loading || !playerPropsChartSnapshot)
                      }
                      teamName={selectedPlayer?.team ?? null}
                      teamLogo={selectedPlayer?.teamLogo ?? null}
                    />
                  </div>
                )}

                {/* Injuries — mobile */}
                <div
                  className={`order-11 lg:hidden rounded-lg ${SOCCER_DASH_CARD_GLOW} p-3 sm:p-4 w-full min-w-0 flex flex-col max-h-[50vh] min-h-0`}
                >
                  {soccerPropsMode === 'player' && !selectedPlayer ? (
                    <div className="text-sm text-gray-500 dark:text-gray-400 py-6 text-center">
                      Select a player to view
                    </div>
                  ) : (
                    injuriesCard
                  )}
                </div>

                {/* League Table — mobile */}
                <div className={`order-last lg:hidden w-full min-w-0 rounded-lg ${SOCCER_DASH_CARD_GLOW} p-3 sm:p-4 pb-8 sm:pb-10`}>
                  {leagueTableCard}
                </div>

                {/* Pitch + Situation — mobile (xgstats leagues only; cards self-hide if no stats) */}
                {showXgstatsCards ? (
                  <div className="order-8 lg:hidden w-full min-w-0 flex flex-col gap-2 sm:gap-3">
                    <ProFeatureLock locked={freeTier}>
                      <SoccerShotChart
                        isDark={placeholderDark}
                        playerName={selectedPlayer?.name ?? null}
                        playerTeam={selectedPlayer?.team ?? selectedTeam}
                        opponentTeam={displayOpponent}
                        leagueId={defenseCompetition.leagueId}
                        leagueName={defenseCompetition.name}
                        valuesLocked={freeTier}
                      />
                    </ProFeatureLock>
                    <ProFeatureLock locked={freeTier}>
                      <SoccerSituationFilterCard
                        isDark={placeholderDark}
                        playerName={selectedPlayer?.name ?? null}
                        playerTeam={selectedPlayer?.team ?? selectedTeam}
                        opponentTeam={displayOpponent}
                        leagueId={defenseCompetition.leagueId}
                        leagueName={defenseCompetition.name}
                      />
                    </ProFeatureLock>
                  </div>
                ) : null}
              </div>

              {/* Right panel — desktop only (hidden on mobile so main column can use full width) */}
              <div
                className={`dashboard-scroll-side relative z-0 hidden min-w-0 flex-1 flex-col gap-2 px-2 pb-8 fade-scrollbar custom-scrollbar sm:gap-3 sm:px-2 md:gap-4 md:px-0 lg:flex lg:gap-2 lg:pb-12 ${
                  sidebarOpen ? 'lg:flex-[2.6] xl:flex-[2.9]' : 'lg:flex-[3.2] xl:flex-[3.2]'
                }`}
              >
                <div className={`hidden lg:block rounded-lg ${SOCCER_DASH_CARD_GLOW} px-3 pt-3 pb-4 relative overflow-visible`}>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm md:text-base lg:text-lg font-semibold text-gray-900 dark:text-white">
                      Filter By
                    </h3>
                  </div>
                  {filterByButtons('desktop')}
                </div>

                <div className={`hidden lg:block rounded-lg ${SOCCER_DASH_CARD_GLOW} p-1.5 xl:p-2 w-full min-w-0`}>
                  {rightTabButtons('desktop')}
                  <div
                    className={`relative w-full min-w-0 flex flex-col min-h-0 ${
                      soccerPropsMode === 'player' && soccerRightTab === 'dvp'
                        ? 'overflow-visible'
                        : 'h-[380px] xl:h-[420px] overflow-y-auto'
                    }`}
                  >
                    {rightTabBody('min-h-[180px]')}
                  </div>
                </div>

                {showXgstatsCards ? (
                  <div className="hidden lg:block w-full min-w-0">
                    <ProFeatureLock locked={freeTier}>
                      <SoccerShotChart
                        isDark={placeholderDark}
                        playerName={selectedPlayer?.name ?? null}
                        playerTeam={selectedPlayer?.team ?? selectedTeam}
                        opponentTeam={displayOpponent}
                        leagueId={defenseCompetition.leagueId}
                        leagueName={defenseCompetition.name}
                        valuesLocked={freeTier}
                      />
                    </ProFeatureLock>
                  </div>
                ) : null}

                {showXgstatsCards ? (
                  <div className="hidden lg:block w-full min-w-0">
                    <ProFeatureLock locked={freeTier}>
                      <SoccerSituationFilterCard
                        isDark={placeholderDark}
                        playerName={selectedPlayer?.name ?? null}
                        playerTeam={selectedPlayer?.team ?? selectedTeam}
                        opponentTeam={displayOpponent}
                        leagueId={defenseCompetition.leagueId}
                        leagueName={defenseCompetition.name}
                      />
                    </ProFeatureLock>
                  </div>
                ) : null}

                {soccerPropsMode === 'player' && (
                  <div className={`hidden lg:block rounded-lg ${SOCCER_DASH_CARD_GLOW} p-2 xl:p-3 w-full min-w-0`}>
                    {lineMovementCard}
                  </div>
                )}

                <div
                  className={`hidden lg:block rounded-lg ${SOCCER_DASH_CARD_GLOW} p-2 xl:p-3 pb-12 xl:pb-14 w-full min-w-0`}
                >
                  <div className="relative h-[320px] w-full min-w-0 flex flex-col min-h-0">
                    {injuriesCard}
                  </div>
                </div>

                <div
                  className={`hidden lg:block rounded-lg ${SOCCER_DASH_CARD_GLOW} p-2 xl:p-3 pb-8 xl:pb-10 w-full min-w-0 mt-0`}
                >
                  {leagueTableCard}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <MobileBottomNavigation
        hasPremium={isPro}
        username={username}
        userEmail={userEmail}
        avatarUrl={avatarUrl}
        showJournalDropdown={showJournalDropdown}
        showProfileDropdown={showProfileDropdown}
        showSettingsDropdown={showSettingsDropdown}
        setShowJournalDropdown={setShowJournalDropdown}
        setShowProfileDropdown={setShowProfileDropdown}
        setShowSettingsDropdown={setShowSettingsDropdown}
        profileDropdownRef={profileDropdownRef}
        journalDropdownRef={journalDropdownRef}
        settingsDropdownRef={settingsDropdownRef}
        onProfileClick={() => window.dispatchEvent(new CustomEvent('open-profile-modal'))}
        onSubscription={() => router.push('/subscription')}
        onLogout={async () => {
          await supabase.auth.signOut({ scope: 'local' });
          router.push('/');
        }}
        theme={theme}
        oddsFormat={oddsFormat}
        setTheme={setTheme}
        setOddsFormat={(fmt) => {
          setOddsFormat(fmt);
          try {
            localStorage.setItem('oddsFormat', fmt);
          } catch {
            /* ignore */
          }
        }}
      />
      <ProUpgradeHost />
      <FreePlayerLimitPrompt
        locked={freeTier}
        playerName={selectedPlayer?.name}
        sportLabel="Soccer"
        freePicks={freePicks}
      />
    </div>
  );
}