'use client';

/**
 * Betting Tools board — arb / middles / EV / bonus flipper from Redis odds boards.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BookmakerLogo from '@/app/components/BookmakerLogo';
import { AflPropsPlayerAvatar } from '@/components/AflPropsPlayerAvatar';
import { openProUpgrade } from '@/components/ProFeatureLock';
import { ToolsArbAlertsButton } from '@/components/tools/ToolsArbAlertsButton';
import { TOOLS_SOFT_BOOKS, displayBook } from '@/lib/tools/books';
import { readToolsOpsCache, writeToolsOpsCache } from '@/lib/tools/clientCache';
import { arbStakes, breakEvenStakes, breakEvenUpsideIsA } from '@/lib/tools/math';
import { clientNbaLogo, clientNblLogo, clientNflHeadshot, clientNflLogo } from '@/lib/tools/mediaClient';
import type { ToolsBonusFlip, ToolsOpportunity } from '@/lib/tools/types';
import { supabase } from '@/lib/supabaseClient';
import { BonusFlipSkeletonGrid, ToolsBoardSkeleton, ToolsOpsSkeletonGrid } from './ToolsSkeletons';

const ARB_BANKROLL = 1000;
const BREAK_EVEN_DEFAULT_STAKE = '500';
/** Most the non-winning side may lose, as a fraction of the total stake ($10 on $500). */
const BREAK_EVEN_MAX_LOSS = 0.02;
/** Both stakes are whole multiples of this. */
const BREAK_EVEN_STAKE_STEP = 5;
/** Never put the win on a side less likely than this. */
const BREAK_EVEN_MIN_CHANCE = 0.4;

/** Recompute arb leg stakes on $1000 so stale $100 cache/API payloads don't paint tiny numbers. */
function withArbBankroll(op: ToolsOpportunity): ToolsOpportunity {
  if (op.kind !== 'arb' || op.legs.length < 2) return op;
  const [a, b] = op.legs;
  if (!(a?.odds > 1 && b?.odds > 1)) return op;
  const stakes = arbStakes(a.odds, b.odds, ARB_BANKROLL);
  if (!stakes) return op;
  return {
    ...op,
    legs: [
      { ...a, stake: stakes.stakeA },
      { ...b, stake: stakes.stakeB },
      ...op.legs.slice(2),
    ],
  };
}

function normalizeOps(list: ToolsOpportunity[]): ToolsOpportunity[] {
  return list.map(withArbBankroll);
}

/**
 * Match totals only: bare "Over 16.5" → "Total games Over 16.5".
 * Do not prepend player-prop markets (those already include the line → "Assists 4.5 Under 4.5").
 */
function legSelectionLabel(selection: string, market: string): string {
  const sel = String(selection || '').trim();
  const mkt = String(market || '').trim();
  if (!sel) return mkt || '—';
  if (!mkt) return sel;
  if (sel.toLowerCase().startsWith(mkt.toLowerCase())) return sel;
  if (!/^total\b/i.test(mkt)) return sel;
  const bare = sel.match(/^(over|under)\s+([\d.]+)(?:\s+\w+)?$/i);
  if (bare) return `${mkt.replace(/\s+[\d.]+$/, '')} ${bare[1]} ${bare[2]}`.replace(/\s+/g, ' ').trim();
  return sel;
}

/** Mirror scan qualityScore so All can re-rank cached payloads client-side. */
function clientQuality(op: ToolsOpportunity): number {
  if (op.kind === 'arb') return 0.12 + op.edge * 8;
  if (op.kind === 'middles') {
    if (op.middleExpected != null) return op.middleExpected / 100;
    return op.edge;
  }
  return op.edge;
}

/** Round-robin best arb / EV / middle so All is not a Middles dump. */
function interleaveBoardKindsClient(ops: ToolsOpportunity[]): ToolsOpportunity[] {
  const buckets: Record<'arb' | 'middles' | 'ev', ToolsOpportunity[]> = {
    arb: [],
    middles: [],
    ev: [],
  };
  for (const op of ops) {
    if (op.kind === 'arb' || op.kind === 'middles' || op.kind === 'ev') buckets[op.kind].push(op);
  }
  for (const list of Object.values(buckets)) {
    list.sort((a, b) => clientQuality(b) - clientQuality(a) || a.startMs - b.startMs);
  }
  const order: Array<'arb' | 'ev' | 'middles'> = ['arb', 'ev', 'middles'];
  const out: ToolsOpportunity[] = [];
  let i = 0;
  for (;;) {
    let added = false;
    for (const kind of order) {
      const next = buckets[kind][i];
      if (next) {
        out.push(next);
        added = true;
      }
    }
    if (!added) break;
    i += 1;
  }
  return out;
}

type BoardTab = 'all' | 'arb' | 'middles' | 'ev' | 'bonus' | 'breakeven';
type ToolCardId = BoardTab;
type MiddleSort = 'best' | 'gap' | 'risk' | 'profit';

const MIDDLE_SORTS: { id: MiddleSort; label: string }[] = [
  { id: 'best', label: 'Best overall' },
  { id: 'gap', label: 'Largest gap' },
  { id: 'risk', label: 'Lowest risk' },
  { id: 'profit', label: 'Highest profit' },
];

function compareMiddlesClient(a: ToolsOpportunity, b: ToolsOpportunity, sort: MiddleSort): number {
  if (sort === 'gap') {
    return (b.middleWidth ?? 0) - (a.middleWidth ?? 0) || clientQuality(b) - clientQuality(a);
  }
  if (sort === 'risk') {
    return (a.middleRisk ?? 999) - (b.middleRisk ?? 999) || (b.middleCollect ?? 0) - (a.middleCollect ?? 0);
  }
  if (sort === 'profit') {
    return (b.middleCollect ?? 0) - (a.middleCollect ?? 0) || (a.middleRisk ?? 999) - (b.middleRisk ?? 999);
  }
  // best = expected $ (gap × payoff vs risk)
  return clientQuality(b) - clientQuality(a) || (b.middleWidth ?? 0) - (a.middleWidth ?? 0);
}

/** Top cards — All first (like props combined), then each tool. */
const TOOL_CARDS: { id: ToolCardId; short: string; title: string }[] = [
  { id: 'all', short: 'ALL', title: 'Best first' },
  { id: 'arb', short: 'ARB', title: 'Arbitrage' },
  { id: 'ev', short: 'EV', title: 'Positive EV' },
  { id: 'middles', short: 'MID', title: 'Middles' },
  { id: 'bonus', short: 'BF', title: 'Bonus Flipper' },
];

/** Primary admin account only — appended when ToolsBoard gets showBreakEven. */
const BREAK_EVEN_CARD: { id: ToolCardId; short: string; title: string } = {
  id: 'breakeven',
  short: 'B/E',
  title: 'Break-Even Arb',
};

const KIND_META = {
  arb: {
    label: 'Arbitrage',
    chip: 'bg-emerald-500/15 text-emerald-300',
    chipLight: 'bg-emerald-50 text-emerald-800',
    edge: 'text-emerald-300',
    edgeLight: 'text-emerald-700',
    card: 'border-white/10 bg-[#0a1524]',
    cardLight: 'border-gray-200 bg-white',
    leg: 'border-white/10 bg-black/25',
    legLight: 'border-gray-100 bg-gray-50',
  },
  ev: {
    label: 'Positive EV',
    chip: 'bg-amber-500/15 text-amber-300',
    chipLight: 'bg-amber-50 text-amber-900',
    edge: 'text-amber-300',
    edgeLight: 'text-amber-700',
    card: 'border-white/10 bg-[#0a1524]',
    cardLight: 'border-gray-200 bg-white',
    leg: 'border-white/10 bg-black/25',
    legLight: 'border-gray-100 bg-gray-50',
  },
  middles: {
    label: 'Middles',
    chip: 'bg-sky-500/15 text-sky-300',
    chipLight: 'bg-sky-50 text-sky-900',
    edge: 'text-sky-300',
    edgeLight: 'text-sky-700',
    card: 'border-white/10 bg-[#0a1524]',
    cardLight: 'border-gray-200 bg-white',
    leg: 'border-white/10 bg-black/25',
    legLight: 'border-gray-100 bg-gray-50',
  },
} as const;

function sportLabel(sport: string) {
  const s = String(sport || '').trim();
  if (!s) return '';
  if (
    s === 'nbl' ||
    s === 'nba' ||
    s === 'nfl' ||
    s === 'ncaaf' ||
    s === 'nhl' ||
    s === 'mlb' ||
    s === 'afl' ||
    s === 'nrl' ||
    s === 'ufc' ||
    s === 'wnba'
  ) {
    return s.toUpperCase();
  }
  return s.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

async function authHeaders(): Promise<HeadersInit> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Pull tennis player id from a scan-provided image path. */
function tennisIdFromUrl(url: string | null | undefined): string | null {
  const raw = String(url || '');
  const api = raw.match(/\/api\/tennis\/headshot\/([^/?#]+)/i);
  if (api?.[1]) return decodeURIComponent(api[1]);
  const file = raw.match(/\/images\/tennis\/headshots\/([^/?#]+)\.(?:jpg|jpeg|png|webp)/i);
  if (file?.[1]) return decodeURIComponent(file[1]);
  return null;
}

/**
 * Candidate URLs for a tools avatar. Tennis always prefers the sniffed API route
 * (correct Content-Type under nosniff); static /images is a fallback only.
 * Retries absorb flaky loads when many cards mount at once across tab switches.
 */
function toolsAvatarCandidates(
  sport: string,
  name: string,
  provided: string | null | undefined
): string[] {
  const label = name.trim();
  const out: string[] = [];
  const push = (u: string | null | undefined) => {
    const v = String(u || '').trim();
    if (!v || out.includes(v)) return;
    out.push(v);
  };

  // Prefer an explicit URL (player headshot CDN, static file, API).
  // Ignore stale generic NBL league mark from older scans.
  if (!(sport === 'nbl' && /\/images\/nbl-logo\.png/i.test(String(provided || '')))) {
    push(provided);
  }

  if (sport === 'tennis') {
    const id = tennisIdFromUrl(provided);
    if (id) push(`/api/tennis/headshot/${encodeURIComponent(id)}`);
    if (label.length >= 2) {
      push(`/api/tools/side-image?sport=tennis&name=${encodeURIComponent(label)}`);
    }
    if (id) {
      push(`/images/tennis/headshots/${encodeURIComponent(id)}.jpg`);
      push(`/images/tennis/headshots/${encodeURIComponent(id)}.png`);
    }
    if (provided?.startsWith('/images/')) push(provided.split('?')[0]!);
    return out;
  }

  // NBA / NFL player headshots are https CDN — don't fall back to a team logo for person names.
  if (sport === 'nba' && provided?.includes('cdn.nba.com/headshots')) return out;
  if (sport === 'nfl' && provided?.includes('a.espncdn.com/i/headshots/nfl')) return out;
  if (sport === 'nba') push(clientNbaLogo(label));
  if (sport === 'nfl') {
    // Team labels → logo; person names (no club match) → headshot.
    const logo = clientNflLogo(label);
    if (logo) push(logo);
    else push(clientNflHeadshot(label));
    if (label.length >= 2) {
      push(`/api/tools/side-image?sport=nfl&name=${encodeURIComponent(label)}`);
    }
  }
  if (sport === 'nbl') {
    push(clientNblLogo(label));
    if (label.length >= 2) {
      push(`/api/tools/side-image?sport=nbl&name=${encodeURIComponent(label)}`);
    }
  }
  return out;
}

/** Walks candidate URLs when a load fails (tab-switch / connection churn). */
function ToolsSideAvatarRetry({
  sport,
  name,
  provided,
  isDark,
}: {
  sport: string;
  name: string;
  provided: string | null | undefined;
  isDark: boolean;
}) {
  const candidates = useMemo(
    () => toolsAvatarCandidates(sport, name, provided),
    [sport, name, provided]
  );
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setIdx(0);
    setFailed(false);
  }, [candidates]);
  const src = !failed ? candidates[idx] ?? null : null;

  if (!src) {
    return (
      <AflPropsPlayerAvatar headshotUrl={null} jerseyNumber={null} isDark={isDark} mounted size="md" />
    );
  }

  return (
    <div
      className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-full border-2 ${
        isDark ? 'border-gray-600 bg-gray-700' : 'border-gray-200 bg-gray-200'
      }`}
      title={name}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={src}
        src={src}
        alt=""
        className="h-full w-full object-cover object-top"
        loading="eager"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          if (idx + 1 < candidates.length) setIdx((i) => i + 1);
          else setFailed(true);
        }}
      />
    </div>
  );
}

function MatchHeader({
  home,
  away,
  homeImageUrl,
  awayImageUrl,
  subjectName,
  subjectImageUrl,
  match,
  market,
  sport,
  isDark,
  wrapTitle = false,
}: {
  home: string;
  away: string;
  homeImageUrl: string | null;
  awayImageUrl: string | null;
  subjectName?: string | null;
  subjectImageUrl?: string | null;
  match: string;
  market: string;
  sport: string;
  isDark: boolean;
  /** Show the full title over several lines instead of cutting it off. */
  wrapTitle?: boolean;
}) {
  const titleFit = wrapTitle ? 'break-words' : 'truncate';
  const homeName = home || match.split(/\s+vs\s+/i)[0]?.trim() || match;
  const awayName = away || match.split(/\s+vs\s+/i)[1]?.trim() || match;
  // Player props: one headshot + player market title; match stays as context.
  if (subjectName) {
    return (
      <div className="mt-3 flex items-center gap-3">
        <ToolsSideAvatarRetry
          sport={sport}
          name={subjectName}
          provided={subjectImageUrl}
          isDark={isDark}
        />
        <div className="min-w-0 flex-1">
          <h2 className={`${titleFit} text-base font-semibold tracking-tight sm:text-lg ${isDark ? 'text-white' : 'text-gray-900'}`}>
            {market}
          </h2>
          <p className={`mt-0.5 truncate text-sm ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>{match}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 flex items-center gap-3">
      <ToolsSideAvatarRetry sport={sport} name={homeName} provided={homeImageUrl} isDark={isDark} />
      <div className="min-w-0 flex-1">
        <h2 className={`${titleFit} text-base font-semibold tracking-tight sm:text-lg ${isDark ? 'text-white' : 'text-gray-900'}`}>
          {match}
        </h2>
        <p className={`mt-0.5 text-sm ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>{market}</p>
      </div>
      <ToolsSideAvatarRetry sport={sport} name={awayName} provided={awayImageUrl} isDark={isDark} />
    </div>
  );
}

export function ToolsBoard({
  isDark,
  isPro = false,
  authReady = true,
  showBreakEven = false,
}: {
  isDark: boolean;
  isPro?: boolean;
  authReady?: boolean;
  /** Primary admin account only: adds the Break-Even Arb tab. */
  showBreakEven?: boolean;
}) {
  const [selectedTab, setTab] = useState<BoardTab>('all');
  const tab: BoardTab = selectedTab === 'breakeven' && !showBreakEven ? 'all' : selectedTab;
  const [breakEvenStake, setBreakEvenStake] = useState(BREAK_EVEN_DEFAULT_STAKE);
  // Rounded down so the two stakes never add up to more than was typed.
  const breakEvenTotal = Math.floor((Number(breakEvenStake) || 0) / BREAK_EVEN_STAKE_STEP) * BREAK_EVEN_STAKE_STEP;
  const [middleSort, setMiddleSort] = useState<MiddleSort>('best');
  const [ops, setOps] = useState<ToolsOpportunity[]>(() => normalizeOps(readToolsOpsCache() ?? []));
  const [flips, setFlips] = useState<ToolsBonusFlip[]>([]);
  const [boardLoading, setBoardLoading] = useState(() => !(readToolsOpsCache()?.length));
  const [bonusLoading, setBonusLoading] = useState(false);
  /** Freshest book as-of from the shared Redis backpack (not the Tools rescan clock). */
  const [boardScannedAt, setBoardScannedAt] = useState<string | null>(null);
  /** When this browser last finished loading the board (B/E panel). */
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proRequired, setProRequired] = useState(false);
  const bootstrappedRef = useRef(false);
  const opsLenRef = useRef(0);
  opsLenRef.current = ops.length;

  const [bonusAmount, setBonusAmount] = useState('50');
  const [bonusBook, setBonusBook] = useState<string>('sportsbet');
  const [heldBooks, setHeldBooks] = useState<string[]>(() => [...TOOLS_SOFT_BOOKS]);
  const [bonusScanned, setBonusScanned] = useState(false);
  const [bonusBoardStale, setBonusBoardStale] = useState(false);
  const [bonusBoardAgeMs, setBonusBoardAgeMs] = useState<number | null>(null);
  const [bonusEmptyNote, setBonusEmptyNote] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);

  const muted = isDark ? 'text-slate-400' : 'text-gray-500';
  const card = isDark ? 'border-white/10 bg-[#0a1524]' : 'border-gray-200 bg-white';
  const pillIdle = isDark
    ? 'bg-white/5 text-slate-300 hover:bg-white/10'
    : 'bg-gray-100 text-gray-700 hover:bg-gray-200';

  // Desktop (sm+) shows 30 cards / page; mobile 15 — matches the 2-col grid.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 640px)');
    const sync = () => setPageSize(mq.matches ? 30 : 15);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Always pull the full board once; tabs only filter client-side so switches stay instant.
  const loadOpportunities = useCallback(async (opts?: { quiet?: boolean; fresh?: boolean }) => {
    const quiet = opts?.quiet === true;
    if (!quiet) setBoardLoading(true);
    setError(null);
    setProRequired(false);
    try {
      const qs = new URLSearchParams({ sport: 'all', kind: 'all' });
      if (opts?.fresh) qs.set('fresh', '1');
      const res = await fetch(`/api/tools/opportunities?${qs}`, {
        headers: await authHeaders(),
        cache: 'no-store',
      });
      const json = await res.json().catch(() => null);
      if (res.status === 403 && (json?.adminRequired || json?.proRequired)) {
        setProRequired(true);
        setOps([]);
        return;
      }
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Could not load tools.');
      const next = normalizeOps(
        Array.isArray(json.opportunities) ? (json.opportunities as ToolsOpportunity[]) : []
      );
      setOps(next);
      writeToolsOpsCache(next);
      const scannedAt = typeof json?.meta?.scannedAt === 'string' ? json.meta.scannedAt : null;
      setBoardScannedAt(scannedAt);
      setRefreshedAt(Date.now());
    } catch (e) {
      if (!quiet || !opsLenRef.current) {
        setError(e instanceof Error ? e.message : 'Could not load tools.');
      }
      if (!quiet) setOps([]);
    } finally {
      setBoardLoading(false);
    }
  }, []);

  const loadBonus = useCallback(async () => {
    setBonusLoading(true);
    setError(null);
    setProRequired(false);
    try {
      const res = await fetch('/api/tools/bonus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({
          bonus: Number(bonusAmount),
          bonusBook,
          heldBooks,
          sport: 'all',
        }),
        cache: 'no-store',
      });
      const json = await res.json().catch(() => null);
      if (res.status === 403 && (json?.adminRequired || json?.proRequired)) {
        setProRequired(true);
        setFlips([]);
        setBonusBoardStale(false);
        setBonusBoardAgeMs(null);
        setBonusEmptyNote(null);
        return;
      }
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Could not load bonus flips.');
      setFlips(Array.isArray(json.flips) ? json.flips : []);
      const cov = json?.meta?.bonusCoverage;
      setBonusBoardStale(Boolean(cov?.stale));
      setBonusBoardAgeMs(typeof cov?.ageMs === 'number' ? cov.ageMs : null);
      setBonusEmptyNote(typeof json?.meta?.note === 'string' ? json.meta.note : null);
      setBonusScanned(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load bonus flips.');
      setFlips([]);
      setBonusBoardStale(false);
      setBonusBoardAgeMs(null);
      setBonusEmptyNote(null);
      setBonusScanned(true);
    } finally {
      setBonusLoading(false);
    }
  }, [bonusAmount, bonusBook, heldBooks]);

  useEffect(() => {
    if (!authReady) return;
    if (!isPro) {
      setProRequired(true);
      return;
    }
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    // Force a rebuild so local/shared Redis can't keep serving old $100 arb stakes.
    void loadOpportunities({ quiet: opsLenRef.current > 0, fresh: true });
  }, [authReady, isPro, loadOpportunities]);

  const boardOps = useMemo(() => {
    if (tab === 'bonus') return [];
    if (tab === 'middles') {
      return [...ops]
        .filter((o) => o.kind === 'middles')
        .sort((a, b) => compareMiddlesClient(a, b, middleSort) || a.startMs - b.startMs);
    }
    const ranked = (list: ToolsOpportunity[]) =>
      [...list].sort((a, b) => clientQuality(b) - clientQuality(a) || a.startMs - b.startMs);
    if (tab === 'arb' || tab === 'ev') {
      return ranked(ops.filter((o) => o.kind === tab));
    }
    if (tab === 'breakeven') {
      // Win and loss weighted by chance average out to the arb margin, so this ranks on all of it.
      return ranked(ops.filter((o) => o.kind === 'arb' && breakEvenSplit(o, breakEvenTotal)));
    }
    return interleaveBoardKindsClient(
      ops.filter((o) => o.kind === 'arb' || o.kind === 'middles' || o.kind === 'ev')
    );
  }, [ops, tab, middleSort, breakEvenTotal]);

  const listCount = tab === 'bonus' ? flips.length : boardOps.length;
  const totalPages = Math.max(1, Math.ceil(listCount / pageSize));
  const pageSafe = Math.min(Math.max(1, page), totalPages);
  const pageStart = (pageSafe - 1) * pageSize;
  const pagedOps = useMemo(
    () => (tab === 'bonus' ? [] : boardOps.slice(pageStart, pageStart + pageSize)),
    [tab, boardOps, pageStart, pageSize]
  );
  const pagedFlips = useMemo(
    () => (tab === 'bonus' ? flips.slice(pageStart, pageStart + pageSize) : []),
    [tab, flips, pageStart, pageSize]
  );

  useEffect(() => {
    setPage(1);
  }, [tab, middleSort, pageSize]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const toggleHeld = (book: string) => {
    setHeldBooks((prev) => (prev.includes(book) ? prev.filter((b) => b !== book) : [...prev, book]));
  };

  const selectBonusBook = (book: string) => {
    setBonusBook(book);
    // Hedge list stays fully selected — every other soft book.
    setHeldBooks(TOOLS_SOFT_BOOKS.filter((b) => b !== book));
  };

  const selectAllHedgeBooks = () => {
    setHeldBooks(TOOLS_SOFT_BOOKS.filter((b) => b !== bonusBook));
  };

  const clearHedgeBooks = () => {
    setHeldBooks([]);
  };

  const toggleToolCard = (id: ToolCardId) => {
    if (id === 'all') {
      setTab('all');
      return;
    }
    // Props pattern: tap active tool again → back to All.
    setTab((prev) => (prev === id ? 'all' : id));
  };

  const loading = tab === 'bonus' ? bonusLoading : boardLoading;
  const boardAgeLabel =
    tab !== 'bonus' && boardScannedAt
      ? (() => {
          const ageMs = Date.now() - Date.parse(boardScannedAt);
          if (!Number.isFinite(ageMs) || ageMs < 0) return null;
          const mins = Math.max(0, Math.round(ageMs / 60_000));
          if (mins <= 0) return 'Odds as of just now';
          if (mins === 1) return 'Odds as of 1m ago';
          return `Odds as of ${mins}m ago`;
        })()
      : null;

  if (!authReady) {
    return <ToolsBoardSkeleton isDark={isDark} />;
  }

  if (!isPro || proRequired) {
    return (
      <div className={`rounded-xl border px-6 py-14 text-center ${card}`}>
        <p className={`text-base font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>
          Betting Tools is Pro
        </p>
        <p className={`mx-auto mt-2 max-w-md text-sm ${muted}`}>
          Arbitrage, positive EV, middles, and bonus flips are available on Pro.
        </p>
        <button
          type="button"
          onClick={() => openProUpgrade()}
          className={`mt-5 rounded-md px-4 py-2 text-sm font-semibold ${
            isDark ? 'bg-white text-gray-900 hover:bg-slate-100' : 'bg-gray-900 text-white hover:bg-gray-800'
          }`}
        >
          Upgrade to Pro
        </button>
      </div>
    );
  }

  return (
    <div className="min-w-0 pb-24 lg:pb-8">
      <div
        className={`mb-5 flex min-w-0 flex-wrap items-end justify-between gap-3 border-b pb-3 ${
          isDark ? 'border-white/10' : 'border-gray-200'
        }`}
      >
        <nav className="-mb-px flex flex-wrap gap-1" aria-label="Tools">
          {(showBreakEven ? [...TOOL_CARDS, BREAK_EVEN_CARD] : TOOL_CARDS).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => toggleToolCard(t.id)}
                className={`relative px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? isDark
                      ? 'text-white'
                      : 'text-gray-900'
                    : isDark
                      ? 'text-slate-400 hover:text-slate-200'
                      : 'text-gray-500 hover:text-gray-800'
                }`}
                aria-label={t.title}
                aria-pressed={active}
                title={t.title}
              >
                <span className="tracking-wide">{t.short}</span>
                {active ? (
                  <span
                    className={`absolute inset-x-2 -bottom-px h-0.5 rounded-full ${
                      isDark ? 'bg-white' : 'bg-gray-900'
                    }`}
                  />
                ) : null}
              </button>
            );
          })}
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          {boardAgeLabel ? <span className={`text-[11px] tabular-nums ${muted}`}>{boardAgeLabel}</span> : null}
          <ToolsArbAlertsButton />
          {/* B/E has its own bigger Refresh next to the stake. */}
          {tab !== 'breakeven' ? (
            <button
              type="button"
              disabled={loading}
              onClick={() => (tab === 'bonus' ? void loadBonus() : void loadOpportunities({ fresh: true }))}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${pillIdle} disabled:opacity-50`}
            >
              {loading ? 'Updating…' : 'Refresh'}
            </button>
          ) : null}
        </div>
      </div>

      {tab === 'middles' ? (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {MIDDLE_SORTS.map((s) => {
            const active = middleSort === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setMiddleSort(s.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? isDark
                      ? 'bg-white/15 text-white'
                      : 'bg-gray-900 text-white'
                    : pillIdle
                }`}
                aria-pressed={active}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {tab === 'breakeven' ? (
        <BreakEvenHeader
          isDark={isDark}
          card={card}
          muted={muted}
          stake={breakEvenStake}
          setStake={setBreakEvenStake}
          total={breakEvenTotal}
          count={boardOps.length}
          loading={loading}
          refreshedAt={refreshedAt}
          onRefresh={() => void loadOpportunities({ fresh: true })}
        />
      ) : null}

      {error ? <p className="mb-4 text-sm text-red-400">{error}</p> : null}

      {tab === 'bonus' ? (
        <BonusFlipper
          isDark={isDark}
          card={card}
          muted={muted}
          amount={bonusAmount}
          setAmount={setBonusAmount}
          bonusBook={bonusBook}
          selectBonusBook={selectBonusBook}
          heldBooks={heldBooks}
          toggleHeld={toggleHeld}
          selectAllHedgeBooks={selectAllHedgeBooks}
          clearHedgeBooks={clearHedgeBooks}
          flips={pagedFlips}
          flipsTotal={flips.length}
          loading={loading}
          scanned={bonusScanned}
          boardStale={bonusBoardStale}
          boardAgeMs={bonusBoardAgeMs}
          emptyNote={bonusEmptyNote}
          onScan={() => void loadBonus()}
        />
      ) : loading && !boardOps.length ? (
        <ToolsOpsSkeletonGrid isDark={isDark} />
      ) : boardOps.length === 0 ? (
        <div className={`rounded-xl border border-dashed px-6 py-14 text-center text-sm ${muted}`}>
          {tab === 'breakeven' && ops.some((o) => o.kind === 'arb')
            ? `No arb splits into $${BREAK_EVEN_STAKE_STEP} bets at this stake. Try a bigger total stake.`
            : 'No opportunities right now. Try Refresh.'}
        </div>
      ) : (
        <div
          className={`grid min-w-0 grid-cols-1 ${
            tab === 'breakeven' ? 'gap-4 xl:grid-cols-2' : 'gap-3 sm:grid-cols-2 sm:gap-3'
          }`}
        >
          {pagedOps.map((op) =>
            tab === 'breakeven' ? (
              <BreakEvenCard key={op.id} op={op} total={breakEvenTotal} isDark={isDark} />
            ) : (
              <OpportunityCard key={op.id} op={op} isDark={isDark} />
            )
          )}
        </div>
      )}

      {listCount > pageSize ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <p className={`text-xs ${muted}`}>
            {pageStart + 1}–{Math.min(pageStart + pageSize, listCount)} of {listCount}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pageSafe <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${pillIdle}`}
            >
              Previous
            </button>
            <span className={`text-xs tabular-nums ${muted}`}>
              {pageSafe} / {totalPages}
            </span>
            <button
              type="button"
              disabled={pageSafe >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                isDark ? 'bg-white text-gray-900 hover:bg-slate-100' : 'bg-gray-900 text-white hover:bg-gray-800'
              }`}
            >
              Next page
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const STAT_TILE = {
  borderDark: 'border-white/10 bg-black/20',
  borderLight: 'border-gray-100 bg-gray-50',
  labelDark: 'text-slate-400',
  labelLight: 'text-gray-500',
} as const;

function cardStats(op: ToolsOpportunity): { label: string; value: string }[] {
  if (op.kind === 'middles' && op.middleCollect != null && op.middleRisk != null) {
    return [
      { label: 'Risk', value: `$${op.middleRisk.toFixed(0)}` },
      { label: 'Profit', value: `$${op.middleCollect.toFixed(0)}` },
      ...(op.middleWidth != null ? [{ label: 'Gap', value: op.middleWidth.toFixed(1) }] : []),
    ];
  }
  if (op.kind === 'arb') {
    // Use edge (equalised ROI) so Profit matches the locked % — not rounded leg stakes.
    const stakeTotal = op.legs.reduce((s, l) => s + (l.stake ?? 0), 0) || ARB_BANKROLL;
    const profit = Math.max(0, op.edge * stakeTotal);
    return [
      { label: 'Profit', value: `$${profit.toFixed(2)}` },
      { label: 'ROI', value: `${(op.edge * 100).toFixed(1)}%` },
      { label: 'Stake', value: `$${stakeTotal.toFixed(0)}` },
    ];
  }
  if (op.kind === 'ev') {
    const best = op.legs[0];
    return [
      { label: 'Edge', value: `${op.edge >= 0 ? '+' : ''}${(op.edge * 100).toFixed(1)}%` },
      ...(op.fairOdds != null ? [{ label: 'Fair', value: op.fairOdds.toFixed(2) }] : []),
      ...(best ? [{ label: 'Best', value: best.odds.toFixed(2) }] : []),
    ];
  }
  return [];
}

function money(value: number): string {
  return `$${Math.abs(value).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function signedMoney(value: number): string {
  return `${value < 0 ? '-' : '+'}${money(value)}`;
}

function BreakEvenHeader({
  isDark,
  card,
  muted,
  stake,
  setStake,
  total,
  count,
  loading,
  refreshedAt,
  onRefresh,
}: {
  isDark: boolean;
  card: string;
  muted: string;
  stake: string;
  setStake: (value: string) => void;
  total: number;
  count: number;
  loading: boolean;
  refreshedAt: number | null;
  onRefresh: () => void;
}) {
  const strong = isDark ? 'text-white' : 'text-gray-900';
  return (
    <section className={`mb-4 rounded-2xl border p-4 sm:p-5 lg:sticky lg:top-0 lg:z-20 ${card}`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className={`text-lg font-semibold tracking-tight ${strong}`}>{BREAK_EVEN_CARD.title}</h2>
          <p className={`mt-1 text-sm ${muted}`}>
            Place both bets. One wins bigger, the other loses no more than{' '}
            <span className={`font-semibold ${strong}`}>
              {total > 0 ? money(total * BREAK_EVEN_MAX_LOSS) : `${BREAK_EVEN_MAX_LOSS * 100}%`}
            </span>
            . Stakes are in ${BREAK_EVEN_STAKE_STEP} steps.{count ? ` ${count} available now.` : ''}
          </p>
        </div>
        <div className="w-full sm:w-auto">
          <div className="flex items-end gap-2.5">
            <label className="block min-w-0 flex-1 sm:w-44 sm:flex-none">
              <span className={`text-xs font-medium ${muted}`}>Total stake per card</span>
              <div className="relative mt-1.5">
                <span className={`pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-xl font-semibold ${muted}`}>
                  $
                </span>
                <input
                  type="number"
                  min={BREAK_EVEN_STAKE_STEP}
                  step={BREAK_EVEN_STAKE_STEP}
                  inputMode="numeric"
                  value={stake}
                  onChange={(e) => setStake(e.target.value)}
                  className={`w-full rounded-xl border py-2.5 pl-9 pr-3 text-xl font-semibold tabular-nums outline-none focus:border-emerald-500 ${
                    isDark ? 'border-white/15 bg-black/30 text-white' : 'border-gray-300 bg-white text-gray-900'
                  }`}
                />
              </div>
            </label>
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className={`min-w-[7rem] shrink-0 rounded-xl border border-transparent px-4 py-3 text-base font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                isDark ? 'bg-white text-gray-900 hover:bg-slate-100' : 'bg-gray-900 text-white hover:bg-gray-800'
              }`}
            >
              {loading ? 'Updating…' : 'Refresh'}
            </button>
          </div>
          <p className={`mt-1.5 text-xs tabular-nums ${muted}`} aria-live="polite">
            {loading
              ? 'Checking for new prices…'
              : refreshedAt
                ? `Last refreshed ${new Date(refreshedAt).toLocaleTimeString('en-AU')}`
                : 'Not refreshed yet'}
          </p>
        </div>
      </div>
    </section>
  );
}

/** "1d 4h 05m", "4h 05m 09s" or "5m 09s". */
function countdownLabel(ms: number): string {
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${h}h ${pad(m)}m`;
  if (h > 0) return `${h}h ${pad(m)}m ${pad(sec)}s`;
  return `${m}m ${pad(sec)}s`;
}

/** Live countdown to the start. Amber in the last 30 minutes, red once under way. */
function StartCountdown({ startMs, isDark }: { startMs: number; isDark: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (!(startMs > 0)) return null;
  const left = startMs - now;
  const tone =
    left <= 0
      ? isDark
        ? 'text-rose-300'
        : 'text-rose-700'
      : left <= 30 * 60_000
        ? isDark
          ? 'text-amber-300'
          : 'text-amber-700'
        : isDark
          ? 'text-slate-200'
          : 'text-gray-700';
  return (
    <span
      className={`text-xs font-semibold tabular-nums ${tone}`}
      title={new Date(startMs).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
    >
      {left <= 0 ? 'Started' : `Starts in ${countdownLabel(left)}`}
    </span>
  );
}

/** Which leg takes the win, and the two rounded stakes. Null when $5 stakes leave no win. */
function breakEvenSplit(op: ToolsOpportunity, total: number) {
  const [a, b] = op.legs;
  if (!a || !b) return null;
  const upsideIsA = breakEvenUpsideIsA(a.odds, b.odds, BREAK_EVEN_MIN_CHANCE);
  const upside = upsideIsA ? a : b;
  const even = upsideIsA ? b : a;
  const split = breakEvenStakes(upside.odds, even.odds, total, BREAK_EVEN_MAX_LOSS, BREAK_EVEN_STAKE_STEP);
  return split ? { ...split, upside, even } : null;
}

/** Arb re-split so one leg takes a bigger win and the other loses at most 2% (admin only). */
function BreakEvenCard({ op, total, isDark }: { op: ToolsOpportunity; total: number; isDark: boolean }) {
  const split = breakEvenSplit(op, total);
  if (!split) return null;
  const { upside, even } = split;
  const winChance = Math.round(split.upsideChance * 100);
  // Rounding up to $5 can leave the second bet at break-even or a small win too.
  const canLose = split.evenProfit < 0;
  const diff = split.upsideProfit - (canLose ? -split.evenProfit : 0);

  const muted = isDark ? 'text-slate-400' : 'text-gray-500';
  const strong = isDark ? 'text-white' : 'text-gray-900';
  const green = isDark ? 'text-emerald-300' : 'text-emerald-700';
  const red = isDark ? 'text-rose-300' : 'text-rose-700';
  const divide = isDark ? 'border-white/10' : 'border-gray-200';

  const bets = [
    {
      leg: upside,
      stake: split.upsideStake,
      result: split.upsideProfit,
      chance: winChance,
      tone: green,
      box: isDark ? 'border-emerald-400/30 bg-emerald-400/[0.06]' : 'border-emerald-200 bg-emerald-50/60',
    },
    {
      leg: even,
      stake: split.evenStake,
      result: split.evenProfit,
      chance: 100 - winChance,
      tone: canLose ? red : green,
      box: isDark ? 'border-white/10 bg-black/25' : 'border-gray-200 bg-gray-50',
    },
  ];

  const summary = [
    { label: 'Win', value: signedMoney(split.upsideProfit), tone: green },
    { label: 'Loss', value: canLose ? signedMoney(split.evenProfit) : 'None', tone: canLose ? red : strong },
    { label: 'Difference', value: signedMoney(diff), tone: diff < 0 ? red : strong },
  ];

  return (
    <article className={`min-w-0 overflow-hidden rounded-2xl border ${isDark ? 'border-white/10 bg-[#0a1524]' : 'border-gray-200 bg-white'}`}>
      <div className="p-4 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 pt-1">
            <span className={`text-xs font-medium ${muted}`}>{sportLabel(op.sport)}</span>
            <StartCountdown startMs={op.startMs} isDark={isDark} />
          </div>
          <div className="shrink-0 text-right">
            <div className={`text-2xl font-bold leading-none tracking-tight tabular-nums ${green}`}>
              +{(split.upsideRoi * 100).toFixed(1)}%
            </div>
            <div className={`mt-1 text-xs ${muted}`}>profit if it wins</div>
          </div>
        </div>
        <MatchHeader
          home={op.home}
          away={op.away}
          homeImageUrl={op.homeImageUrl}
          awayImageUrl={op.awayImageUrl}
          subjectName={op.subjectName}
          subjectImageUrl={op.subjectImageUrl}
          match={op.match}
          market={op.market}
          sport={op.sport}
          isDark={isDark}
          wrapTitle
        />

        <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">
          {bets.map((bet, i) => (
            <div key={i} className={`min-w-0 rounded-xl border p-3.5 ${bet.box}`}>
              <div className="flex min-w-0 items-center gap-2.5">
                <BookmakerLogo
                  bookKey={bet.leg.bookKey || bet.leg.book}
                  className="h-8 w-8 shrink-0 rounded-lg object-contain"
                />
                <div className="min-w-0 flex-1">
                  <div className={`truncate text-sm font-semibold ${strong}`}>{bet.leg.book}</div>
                  <div className={`text-xs ${muted}`}>Bet {i + 1}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`text-lg font-semibold leading-tight tabular-nums ${strong}`}>{bet.leg.odds.toFixed(2)}</div>
                  <div className={`text-xs ${muted}`}>odds</div>
                </div>
              </div>

              <div className={`mt-3 break-words text-sm font-medium ${strong}`}>
                {legSelectionLabel(bet.leg.selection || '', op.market || '')}
              </div>

              <div className="mt-2">
                <div className={`text-xs ${muted}`}>Stake</div>
                <div className={`text-2xl font-bold leading-tight tracking-tight tabular-nums ${strong}`}>
                  ${bet.stake.toLocaleString('en-AU')}
                </div>
              </div>

              <div className={`mt-3 flex items-baseline justify-between gap-2 border-t pt-2.5 text-sm ${divide}`}>
                <span className={muted}>If this lands ({bet.chance}%)</span>
                <span className={`font-semibold tabular-nums ${bet.tone}`}>
                  {signedMoney(bet.result)}
                </span>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4">
          <div className="flex items-baseline justify-between gap-2 text-sm font-semibold tabular-nums">
            <span className={green}>{winChance}% chance to win</span>
            <span className={canLose ? red : muted}>
              {100 - winChance}% {canLose ? 'to lose' : `for ${signedMoney(split.evenProfit)}`}
            </span>
          </div>
          <div className="mt-1.5 flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
            <div className="bg-emerald-500" style={{ width: `${winChance}%` }} />
            <div
              className={`flex-1 ${
                canLose ? (isDark ? 'bg-rose-400/70' : 'bg-rose-400') : isDark ? 'bg-slate-600' : 'bg-gray-300'
              }`}
            />
          </div>
          <p className={`mt-1.5 text-xs ${muted}`}>Worked out from the two odds, not a model.</p>
        </div>
      </div>

      <dl className={`grid grid-cols-3 border-t ${divide} ${isDark ? 'bg-black/20' : 'bg-gray-50'}`}>
        {summary.map((item, i) => (
          <div key={item.label} className={`min-w-0 px-3 py-3 sm:px-5 ${i ? `border-l ${divide}` : ''}`}>
            <dt className={`text-xs ${muted}`}>{item.label}</dt>
            <dd className={`mt-0.5 truncate text-base font-bold tabular-nums sm:text-lg ${item.tone}`}>{item.value}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

function OpportunityCard({ op, isDark }: { op: ToolsOpportunity; isDark: boolean }) {
  const meta = KIND_META[op.kind];
  const stats = cardStats(op);
  return (
    <article
      className={`min-w-0 overflow-hidden rounded-xl border p-4 sm:p-5 ${isDark ? meta.card : meta.cardLight}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${isDark ? meta.chip : meta.chipLight}`}>
            {meta.label}
          </span>
          <span className={`text-[11px] font-medium ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
            {sportLabel(op.sport)}
          </span>
        </div>
        <div className={`shrink-0 text-sm font-semibold tabular-nums ${isDark ? meta.edge : meta.edgeLight}`}>{op.edgeLabel}</div>
      </div>

      <MatchHeader
        home={op.home}
        away={op.away}
        homeImageUrl={op.homeImageUrl}
        awayImageUrl={op.awayImageUrl}
        subjectName={op.subjectName}
        subjectImageUrl={op.subjectImageUrl}
        match={op.match}
        market={op.market}
        sport={op.sport}
        isDark={isDark}
      />

      {stats.length ? (
        <div className={`mt-3 grid min-w-0 gap-2 ${stats.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
          {stats.map((stat) => (
            <div
              key={stat.label}
              className={`min-w-0 rounded-lg border px-2 py-2 sm:px-3 ${isDark ? STAT_TILE.borderDark : STAT_TILE.borderLight}`}
            >
              <div
                className={`text-[10px] font-medium uppercase tracking-wide ${
                  isDark ? STAT_TILE.labelDark : STAT_TILE.labelLight
                }`}
              >
                {stat.label}
              </div>
              <div className={`mt-0.5 truncate text-sm font-semibold tabular-nums ${isDark ? 'text-white' : 'text-gray-900'}`}>
                {stat.value}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-3 grid min-w-0 gap-1.5">
        {op.legs.map((leg) => {
          const selection = legSelectionLabel(leg.selection || '', op.market || '');
          // EV edge lives in the stats tiles — don't repeat it under the book row.
          const subtitle =
            leg.stake != null
              ? `Stake $${Number(leg.stake).toFixed(0)}`
              : op.kind !== 'ev' && leg.edge != null
                ? `${leg.edge >= 0 ? '+' : ''}${(leg.edge * 100).toFixed(1)}% edge`
                : null;
          return (
            <div
              key={`${leg.bookKey}-${leg.selection}-${leg.odds}`}
              className={`min-w-0 overflow-hidden rounded-lg border px-3 py-2.5 ${isDark ? meta.leg : meta.legLight}`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                  <BookmakerLogo bookKey={leg.bookKey || leg.book} className="h-5 w-5 shrink-0 rounded object-contain" />
                  <span className="block min-w-0 truncate text-sm">
                    <span className={isDark ? 'text-slate-400' : 'text-gray-500'}>{leg.book}</span>
                    <span className={`font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>
                      {' '}
                      {selection}
                    </span>
                  </span>
                </span>
                <span className={`shrink-0 text-base font-semibold tabular-nums ${isDark ? 'text-white' : 'text-gray-900'}`}>
                  {leg.odds.toFixed(2)}
                </span>
              </div>
              {subtitle ? (
                <div className={`mt-1 text-xs tabular-nums ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>{subtitle}</div>
              ) : null}
              {op.kind === 'ev' && (op.sharp?.length || op.fairOdds != null) && leg === op.legs[0] ? (
                <div
                  className={`mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums ${
                    isDark ? 'text-slate-400' : 'text-gray-500'
                  }`}
                >
                  {op.sharp?.map((s) => (
                    <span key={s.bookKey} className="inline-flex max-w-full items-center gap-1.5">
                      <BookmakerLogo bookKey={s.bookKey} className="h-3.5 w-3.5 shrink-0 rounded object-contain" />
                      <span className="truncate">
                        {s.book} {s.odds.toFixed(2)}
                      </span>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </article>
  );
}

function BookPickTile({
  book,
  selected,
  mode,
  isDark,
  onClick,
}: {
  book: string;
  selected: boolean;
  mode: 'single' | 'multi';
  isDark: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${
        selected
          ? isDark
            ? 'border-white/40 bg-white/10'
            : 'border-gray-900 bg-gray-900 text-white'
          : isDark
            ? 'border-white/10 bg-black/20 hover:border-white/25 hover:bg-white/5'
            : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
      }`}
    >
      <BookmakerLogo bookKey={book} className="h-7 w-7 shrink-0 rounded object-contain" />
      <span className={`min-w-0 flex-1 truncate text-sm font-medium ${selected && !isDark ? 'text-white' : isDark ? 'text-white' : 'text-gray-900'}`}>
        {displayBook(book)}
      </span>
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center text-[11px] font-semibold ${
          mode === 'single' ? 'rounded-full' : 'rounded'
        } ${
          selected
            ? isDark
              ? 'bg-white text-gray-900'
              : 'bg-white text-gray-900'
            : isDark
              ? 'border border-white/25 text-transparent'
              : 'border border-gray-300 text-transparent'
        }`}
        aria-hidden
      >
        {selected ? '✓' : ''}
      </span>
    </button>
  );
}

function bonusBoardAgeLabel(ageMs: number | null): string | null {
  if (ageMs == null || !(ageMs >= 0)) return null;
  const mins = Math.max(0, Math.round(ageMs / 60_000));
  if (mins <= 0) return 'Odds as of just now';
  if (mins === 1) return 'Odds as of 1m ago';
  return `Odds as of ${mins}m ago`;
}

function BonusFlipper({
  isDark,
  card,
  muted,
  amount,
  setAmount,
  bonusBook,
  selectBonusBook,
  heldBooks,
  toggleHeld,
  selectAllHedgeBooks,
  clearHedgeBooks,
  flips,
  flipsTotal,
  loading,
  scanned,
  boardStale,
  boardAgeMs,
  emptyNote,
  onScan,
}: {
  isDark: boolean;
  card: string;
  muted: string;
  amount: string;
  setAmount: (v: string) => void;
  bonusBook: string;
  selectBonusBook: (book: string) => void;
  heldBooks: string[];
  toggleHeld: (book: string) => void;
  selectAllHedgeBooks: () => void;
  clearHedgeBooks: () => void;
  flips: ToolsBonusFlip[];
  flipsTotal: number;
  loading: boolean;
  scanned: boolean;
  boardStale: boolean;
  boardAgeMs: number | null;
  emptyNote: string | null;
  onScan: () => void;
}) {
  const field = isDark
    ? 'border-white/15 bg-black/25 text-white focus:border-white/35'
    : 'border-gray-200 bg-white text-gray-900 focus:border-gray-400';
  const hedgeOptions = TOOLS_SOFT_BOOKS.filter((b) => b !== bonusBook);
  const hedgeSelected = heldBooks.filter((b) => b !== bonusBook);
  const canScan = Number(amount) > 0 && hedgeSelected.length > 0;
  const ageLabel = !boardStale ? bonusBoardAgeLabel(boardAgeMs) : null;
  const linkBtn = isDark
    ? 'text-slate-300 hover:text-white'
    : 'text-gray-600 hover:text-gray-900';
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestBook, setRequestBook] = useState('');
  const [requestSaving, setRequestSaving] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requestSaved, setRequestSaved] = useState(false);

  const submitBookRequest = async () => {
    const name = requestBook.trim();
    if (!name || requestSaving) return;
    setRequestSaving(true);
    setRequestError(null);
    setRequestSaved(false);
    try {
      const res = await fetch('/api/tools/bookmaker-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ bookmaker: name }),
        cache: 'no-store',
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Could not save the request.');
      setRequestBook('');
      setRequestSaved(true);
    } catch (e) {
      setRequestError(e instanceof Error ? e.message : 'Could not save the request.');
    } finally {
      setRequestSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className={`rounded-xl border p-4 sm:p-5 ${card}`}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className={`text-base font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>Bonus setup</h2>
            <p className={`mt-0.5 text-sm ${muted}`}>
              Choose the bonus bookmaker, then which books you can use to hedge.
            </p>
            {ageLabel ? <p className={`mt-1 text-xs ${muted}`}>{ageLabel}</p> : null}
          </div>
          <button
            type="button"
            disabled={loading || !canScan}
            onClick={onScan}
            className={`rounded-md px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
              isDark ? 'bg-white text-gray-900 hover:bg-slate-100' : 'bg-gray-900 text-white hover:bg-gray-800'
            }`}
          >
            {loading ? 'Finding…' : 'Find flips'}
          </button>
        </div>

        <label className="mt-4 block max-w-[12rem]">
          <span className={`text-[10px] font-medium uppercase tracking-wide ${muted}`}>Bonus amount</span>
          <div className="relative mt-1.5">
            <span className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm ${muted}`}>$</span>
            <input
              type="number"
              min={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className={`w-full rounded-lg border py-2.5 pl-7 pr-3 text-sm outline-none ${field}`}
            />
          </div>
        </label>

        <div className="mt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className={`text-sm font-medium ${isDark ? 'text-white' : 'text-gray-900'}`}>
                1. Bookmaker your bonus bet is on
              </div>
            </div>
            <span className={`text-xs ${muted}`}>{displayBook(bonusBook)}</span>
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {TOOLS_SOFT_BOOKS.map((book) => (
              <BookPickTile
                key={book}
                book={book}
                selected={bonusBook === book}
                mode="single"
                isDark={isDark}
                onClick={() => selectBonusBook(book)}
              />
            ))}
          </div>
        </div>

        <div className="mt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className={`text-sm font-medium ${isDark ? 'text-white' : 'text-gray-900'}`}>
                2. Bookmakers you can use
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs font-medium">
              <span className={muted}>
                {hedgeSelected.length} of {hedgeOptions.length}
              </span>
              <button type="button" onClick={selectAllHedgeBooks} className={linkBtn}>
                Select all
              </button>
              <button type="button" onClick={clearHedgeBooks} className={linkBtn}>
                Clear
              </button>
            </div>
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {hedgeOptions.map((book) => (
              <BookPickTile
                key={book}
                book={book}
                selected={heldBooks.includes(book)}
                mode="multi"
                isDark={isDark}
                onClick={() => toggleHeld(book)}
              />
            ))}
          </div>
          {!hedgeSelected.length ? (
            <p className={`mt-2 text-xs ${isDark ? 'text-amber-300/90' : 'text-amber-700'}`}>
              Select at least one hedge book to find flips.
            </p>
          ) : null}
        </div>

        <div
          className={`mt-5 border-t pt-4 ${isDark ? 'border-white/10' : 'border-gray-100'}`}
        >
          {!requestOpen ? (
            <button
              type="button"
              onClick={() => {
                setRequestOpen(true);
                setRequestSaved(false);
                setRequestError(null);
              }}
              className={`text-sm font-medium underline-offset-2 hover:underline ${linkBtn}`}
            >
              Request a bookmaker to be added
            </button>
          ) : (
            <div className="space-y-2">
              <div className={`text-sm font-medium ${isDark ? 'text-white' : 'text-gray-900'}`}>
                Request a bookmaker to be added
              </div>
              <p className={`text-xs ${muted}`}>We'll look at adding it.</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={requestBook}
                  onChange={(e) => {
                    setRequestBook(e.target.value);
                    setRequestSaved(false);
                    setRequestError(null);
                  }}
                  placeholder="Bookmaker name"
                  className={`w-full flex-1 rounded-lg border px-3 py-2.5 text-sm outline-none sm:max-w-xs ${field}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void submitBookRequest();
                  }}
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!requestBook.trim() || requestSaving}
                    onClick={() => void submitBookRequest()}
                    className={`rounded-md px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                      isDark
                        ? 'bg-white text-gray-900 hover:bg-slate-100'
                        : 'bg-gray-900 text-white hover:bg-gray-800'
                    }`}
                  >
                    {requestSaving ? 'Saving…' : 'Submit'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRequestOpen(false);
                      setRequestBook('');
                      setRequestSaved(false);
                      setRequestError(null);
                    }}
                    className={`rounded-md px-3 py-2 text-sm font-medium ${linkBtn}`}
                  >
                    Cancel
                  </button>
                </div>
              </div>
              {requestError ? <p className="text-xs text-red-400">{requestError}</p> : null}
              {requestSaved ? (
                <p className={`text-xs ${isDark ? 'text-emerald-300/90' : 'text-emerald-700'}`}>
                  Request sent.
                </p>
              ) : null}
            </div>
          )}
        </div>
      </section>

      {loading && flipsTotal === 0 ? (
        <BonusFlipSkeletonGrid isDark={isDark} />
      ) : flipsTotal === 0 ? (
        scanned ? (
          <p className={`px-1 py-2 text-sm ${muted}`}>
            {emptyNote || 'No flips with those hedge books right now.'}
          </p>
        ) : null
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3">
          {flips.map((flip) => {
            const hedgeStake = flip.hedgeLeg.stake ?? 0;
            const bonusStake = flip.bonusLeg.stake ?? (Number(amount) || 0);
            return (
              <article key={flip.id} className={`min-w-0 overflow-hidden rounded-xl border p-4 sm:p-5 ${card}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${
                        isDark ? 'bg-violet-500/15 text-violet-300' : 'bg-violet-50 text-violet-900'
                      }`}
                    >
                      Bonus Flipper
                    </span>
                    <span className={`text-[11px] font-medium ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
                      {sportLabel(flip.league || flip.sport)}
                    </span>
                  </div>
                  <div className={`shrink-0 text-sm font-semibold tabular-nums ${isDark ? 'text-slate-200' : 'text-gray-800'}`}>
                    {(flip.retention * 100).toFixed(1)}% keep
                  </div>
                </div>

                <MatchHeader
                  home={flip.home}
                  away={flip.away}
                  homeImageUrl={flip.homeImageUrl}
                  awayImageUrl={flip.awayImageUrl}
                  subjectName={flip.subjectName}
                  subjectImageUrl={flip.subjectImageUrl}
                  match={flip.match}
                  market={flip.market}
                  sport={flip.sport}
                  isDark={isDark}
                />

                <div className="mt-3 grid min-w-0 grid-cols-3 gap-2">
                  {[
                    { label: 'Lock', value: `$${flip.cashOut.toFixed(2)}` },
                    { label: 'Keep', value: `${(flip.retention * 100).toFixed(1)}%` },
                    { label: 'Hedge $', value: `$${Number(hedgeStake).toFixed(2)}` },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className={`min-w-0 rounded-lg border px-2 py-2 sm:px-3 ${isDark ? STAT_TILE.borderDark : STAT_TILE.borderLight}`}
                    >
                      <div
                        className={`text-[10px] font-medium uppercase tracking-wide ${
                          isDark ? STAT_TILE.labelDark : STAT_TILE.labelLight
                        }`}
                      >
                        {stat.label}
                      </div>
                      <div className={`mt-0.5 truncate text-sm font-semibold tabular-nums ${isDark ? 'text-white' : 'text-gray-900'}`}>
                        {stat.value}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 grid min-w-0 gap-1.5">
                  <div className={`min-w-0 overflow-hidden rounded-lg border px-3 py-2.5 ${isDark ? 'border-white/10 bg-white/5' : 'border-gray-100 bg-gray-50'}`}>
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                        <BookmakerLogo
                          bookKey={flip.bonusLeg.bookKey || flip.bonusLeg.book}
                          className="h-5 w-5 shrink-0 rounded object-contain"
                        />
                        <span className="block min-w-0 truncate text-sm">
                          <span className={muted}>{flip.bonusLeg.book}</span>
                          <span className={`font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>
                            {' '}
                            {flip.bonusLeg.selection}
                          </span>
                        </span>
                      </span>
                      <span className={`shrink-0 text-base font-semibold tabular-nums ${isDark ? 'text-white' : 'text-gray-900'}`}>
                        {flip.bonusLeg.odds.toFixed(2)}
                      </span>
                    </div>
                    <div className={`mt-1 text-xs tabular-nums ${muted}`}>
                      Bonus stake ${Number(bonusStake).toFixed(2)}
                    </div>
                  </div>

                  <div className={`min-w-0 overflow-hidden rounded-lg border px-3 py-2.5 ${isDark ? 'border-white/10 bg-black/25' : 'border-gray-100 bg-white'}`}>
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                        <BookmakerLogo
                          bookKey={flip.hedgeLeg.bookKey || flip.hedgeLeg.book}
                          className="h-5 w-5 shrink-0 rounded object-contain"
                        />
                        <span className="block min-w-0 truncate text-sm">
                          <span className={muted}>{flip.hedgeLeg.book}</span>
                          <span className={`font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>
                            {' '}
                            {flip.hedgeLeg.selection}
                          </span>
                        </span>
                      </span>
                      <span className={`shrink-0 text-base font-semibold tabular-nums ${isDark ? 'text-white' : 'text-gray-900'}`}>
                        {flip.hedgeLeg.odds.toFixed(2)}
                      </span>
                    </div>
                    <div className={`mt-1 text-xs tabular-nums ${muted}`}>
                      Cash hedge ${Number(hedgeStake).toFixed(2)}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
