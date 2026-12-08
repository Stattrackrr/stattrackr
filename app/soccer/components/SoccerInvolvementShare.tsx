'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';

type TeamUsagePlayer = {
  playerId: string;
  name: string;
  usgPct: number;
  minutes: number;
  games: number;
  stats?: Record<string, number>;
};

type BuiltSlice = {
  playerId: string;
  name: string;
  value: number;
  fill: string;
  share: number;
  span: number;
  a0: number;
  a1: number;
  path: string;
  isSelected: boolean;
  countLabel: string | null;
};

type PieStat = {
  key: string;
  short: string;
  full: string;
  pct: boolean;
  digits?: number;
};

const SHARE_INFO: Record<string, string> = {
  shotShare:
    'Shot share is this player\'s shots in the window divided by the sum of teammates\' shots in that same window. The percentage is his share of the club\'s shooting volume among players who logged minutes.',
  sotShare:
    'SOT share is this player\'s shots on target in the window divided by the sum of teammates\' shots on target in that same window.',
  gaShare:
    'G/A share is this player\'s goals + assists in the window divided by the sum of teammates\' goals + assists in that same window.',
  tackleShare:
    'Tackle share is this player\'s tackles in the window divided by the sum of teammates\' tackles in that same window.',
  foulsCommittedShare:
    'Fouls committed share is this player\'s fouls committed in the window divided by the sum of teammates\' fouls committed in that same window.',
  foulsWonShare:
    'Fouls won share is this player\'s fouls won (drawn) in the window divided by the sum of teammates\' fouls won in that same window.',
};

const PIE_STATS: PieStat[] = [
  { key: 'shotShare', short: 'Shots', full: 'Shots', pct: true },
  { key: 'sotShare', short: 'SOT', full: 'Shots on target', pct: true },
  { key: 'gaShare', short: 'G/A', full: 'Goal involvement', pct: true },
  { key: 'tackleShare', short: 'Tkl', full: 'Tackles', pct: true },
  { key: 'foulsCommittedShare', short: 'Fouls', full: 'Fouls committed', pct: true },
  { key: 'foulsWonShare', short: 'Fouls won', full: 'Fouls won', pct: true },
];

const CX = 160;
const CY = 160;
const R_OUT = 118;
const R_IN = 74;
const OVERLAP = 0;
const SELECTED_FILL = '#8b5cf6';
const EMPTY_SLICE_FILL_DARK = '#4b5563';
const EMPTY_SLICE_FILL_LIGHT = '#9ca3af';
const TEAMMATE_FILLS = [
  '#38bdf8',
  '#f59e0b',
  '#34d399',
  '#f43f5e',
  '#22d3ee',
  '#a3e635',
  '#f97316',
  '#facc15',
  '#2dd4bf',
  '#fb7185',
];

function polar(cx: number, cy: number, r: number, a: number) {
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

function donutPath(rOut: number, rIn: number, a0: number, a1: number): string {
  const delta = a1 - a0;
  if (delta >= Math.PI * 2 - 1e-4) {
    return [
      `M ${CX - rOut} ${CY}`,
      `A ${rOut} ${rOut} 0 1 1 ${CX + rOut} ${CY}`,
      `A ${rOut} ${rOut} 0 1 1 ${CX - rOut} ${CY}`,
      `M ${CX - rIn} ${CY}`,
      `A ${rIn} ${rIn} 0 1 0 ${CX + rIn} ${CY}`,
      `A ${rIn} ${rIn} 0 1 0 ${CX - rIn} ${CY}`,
    ].join(' ');
  }
  const large = delta > Math.PI ? 1 : 0;
  const o0 = polar(CX, CY, rOut, a0);
  const o1 = polar(CX, CY, rOut, a1);
  const i1 = polar(CX, CY, rIn, a1);
  const i0 = polar(CX, CY, rIn, a0);
  return [
    `M ${o0.x.toFixed(2)} ${o0.y.toFixed(2)}`,
    `A ${rOut} ${rOut} 0 ${large} 1 ${o1.x.toFixed(2)} ${o1.y.toFixed(2)}`,
    `L ${i1.x.toFixed(2)} ${i1.y.toFixed(2)}`,
    `A ${rIn} ${rIn} 0 ${large} 0 ${i0.x.toFixed(2)} ${i0.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  if (!Number.isFinite(pa) || !Number.isFinite(pb)) return a;
  const chan = (shift: number, from: number, to: number) =>
    Math.round(((from >> shift) & 255) + (((to >> shift) & 255) - ((from >> shift) & 255)) * t);
  const r = chan(16, pa, pb);
  const g = chan(8, pa, pb);
  const bl = chan(0, pa, pb);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

type AdvAvgWindow = 'last1' | 'last5' | 'last10' | 'season';

const ADV_AVG_WINDOWS: { id: AdvAvgWindow; label: string }[] = [
  { id: 'last1', label: 'Last' },
  { id: 'last5', label: 'L5' },
  { id: 'last10', label: 'L10' },
  { id: 'season', label: 'Season' },
];

function playerValue(p: TeamUsagePlayer, key: string): number {
  const fromStats = p.stats?.[key];
  if (typeof fromStats === 'number' && Number.isFinite(fromStats)) return fromStats;
  if ((key === 'usgPct' || key === 'shotShare') && typeof p.usgPct === 'number') return p.usgPct;
  return 0;
}

function formatStatValue(value: number, pct: boolean, digits = 1): string {
  if (pct) return `${value}%`;
  if (digits <= 1 && Number.isInteger(value)) return String(value);
  return value.toFixed(digits);
}

const SHARE_COUNT_KEYS: Record<string, { got: string; onCourt: string }> = {
  shotShare: { got: 'shotsGot', onCourt: 'shotsOnCourt' },
  sotShare: { got: 'sotGot', onCourt: 'sotOnCourt' },
  gaShare: { got: 'gaGot', onCourt: 'gaOnCourt' },
  tackleShare: { got: 'tacklesGot', onCourt: 'tacklesOnCourt' },
  foulsCommittedShare: { got: 'foulsCommittedGot', onCourt: 'foulsCommittedOnCourt' },
  foulsWonShare: { got: 'foulsWonGot', onCourt: 'foulsWonOnCourt' },
};

function formatBoardCount(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function shareCountLabel(stats: Record<string, number> | undefined, statKey: string): string | null {
  const meta = SHARE_COUNT_KEYS[statKey];
  if (!meta || !stats) return null;
  const got = stats[meta.got];
  const onCourt = stats[meta.onCourt];
  if (typeof got !== 'number' || typeof onCourt !== 'number' || onCourt <= 0) return null;
  return `${formatBoardCount(got)} of ${formatBoardCount(onCourt)}`;
}

function wrapPieLabel(label: string, maxChars = 11): string[] {
  const words = String(label || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && next.length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

const SWITCH_MS = 900;

function slicesLookSame(a: BuiltSlice[], b: BuiltSlice[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].playerId !== b[i].playerId) return false;
    if (Math.abs(a[i].value - b[i].value) > 0.05) return false;
    if (Math.abs(a[i].span - b[i].span) > 0.01) return false;
  }
  return true;
}

function interpolateSlices(from: BuiltSlice[], to: BuiltSlice[], t: number): BuiltSlice[] {
  const fromMap = new Map(from.map((s) => [s.playerId, s]));
  const toMap = new Map(to.map((s) => [s.playerId, s]));
  const ids = [...new Set([...to.map((s) => s.playerId), ...from.map((s) => s.playerId)])];
  const out: BuiltSlice[] = [];
  for (const id of ids) {
    const target = toMap.get(id);
    const prev = fromMap.get(id);
    if (!target) {
      if (!prev) continue;
      const span = lerp(prev.span, 0, t);
      if (span < 0.002) continue;
      const a0 = prev.a0;
      const a1 = a0 + span;
      out.push({
        ...prev,
        value: Math.round(lerp(prev.value, 0, t) * 100) / 100,
        span,
        a0,
        a1,
        path: donutPath(R_OUT, R_IN, a0, a1),
        countLabel: null,
      });
      continue;
    }
    const a0 = lerpAngle(prev?.a0 ?? target.a0, target.a0, t);
    const span = lerp(prev?.span ?? 0, target.span, t);
    const a1 = a0 + span;
    out.push({
      ...target,
      value: Math.round(lerp(prev?.value ?? 0, target.value, t) * 100) / 100,
      span,
      a0,
      a1,
      path: donutPath(R_OUT, R_IN, a0, a1),
    });
  }
  return out;
}

type PieRosterPlayer = {
  playerId: string | null;
  name: string;
  team?: string | null;
  teamId?: number | null;
};

export function SoccerInvolvementShare({
  teamId,
  playerId,
  playerName,
  season = currentSoccerClubSeasonYear(),
  isDark,
  rosterPlayers = [],
  teammateFilterName = null,
  setTeammateFilterName,
  withWithoutMode = 'with',
  setWithWithoutMode,
  clearTeammateFilter,
  valuesLocked = false,
}: {
  teamId?: number | null;
  playerId?: string | null;
  playerName?: string | null;
  season?: number;
  isDark: boolean;
  rosterPlayers?: PieRosterPlayer[];
  teammateFilterName?: string | null;
  setTeammateFilterName?: (name: string | null) => void;
  withWithoutMode?: 'with' | 'without';
  setWithWithoutMode?: (mode: 'with' | 'without') => void;
  clearTeammateFilter?: () => void;
  /** Free accounts see the layout with stat figures replaced by TBD. */
  valuesLocked?: boolean;
}) {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [statKey, setStatKey] = useState('shotShare');
  const [avgWindow, setAvgWindow] = useState<AdvAvgWindow>('last5');
  const [players, setPlayers] = useState<TeamUsagePlayer[] | null>(null);
  const [splitSampleGames, setSplitSampleGames] = useState<number | null>(null);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'empty' | 'ready'>('idle');
  const [animSlices, setAnimSlices] = useState<BuiltSlice[]>([]);
  const [labelVisible, setLabelVisible] = useState(true);
  const [shownLabel, setShownLabel] = useState(PIE_STATS[0].full);
  const [teammateMenuOpen, setTeammateMenuOpen] = useState(false);
  const [shareInfoKey, setShareInfoKey] = useState<string | null>(null);
  const [importanceRank, setImportanceRank] = useState<{
    byId: Map<string, number>;
    byName: Map<string, number>;
  }>({ byId: new Map(), byName: new Map() });
  const teammateMenuRef = useRef<HTMLDivElement>(null);
  const shareInfoRef = useRef<HTMLDivElement>(null);
  const selectedRowRef = useRef<HTMLButtonElement | null>(null);
  const namesListRef = useRef<HTMLDivElement | null>(null);
  const pieBoxRef = useRef<HTMLDivElement | null>(null);
  const [pieBoxSize, setPieBoxSize] = useState(0);
  const animFromRef = useRef<BuiltSlice[]>([]);
  const teammateFillRef = useRef(new Map<string, string>());

  const activeStat = PIE_STATS.find((s) => s.key === statKey) ?? PIE_STATS[0];

  useEffect(() => {
    if (teamId == null || !Number.isFinite(teamId)) {
      setImportanceRank({ byId: new Map(), byName: new Map() });
      return;
    }
    const ac = new AbortController();
    const params = new URLSearchParams({
      teamId: String(teamId),
      window: avgWindow,
    });
    fetch(`/api/soccer/af/involvement-share?${params}`, { signal: ac.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('usage-rank'))))
      .then((data: { players?: TeamUsagePlayer[] }) => {
        const rows = Array.isArray(data.players) ? data.players : [];
        const byId = new Map<string, number>();
        const byName = new Map<string, number>();
        rows.forEach((p, i) => {
          const id = String(p.playerId || '').trim();
          const name = String(p.name || '').trim().toLowerCase();
          if (id) byId.set(id, i);
          if (name) byName.set(name, i);
        });
        setImportanceRank({ byId, byName });
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      });
    return () => ac.abort();
  }, [teamId, avgWindow]);

  const teammateOptions = useMemo(() => {
    const selfName = String(playerName || '').trim().toLowerCase();
    const selfId = String(playerId || '').trim();
    const rankOf = (p: PieRosterPlayer) => {
      const id = String(p.playerId || '').trim();
      if (id && importanceRank.byId.has(id)) return importanceRank.byId.get(id)!;
      const name = String(p.name || '').trim().toLowerCase();
      if (name && importanceRank.byName.has(name)) return importanceRank.byName.get(name)!;
      return null;
    };
    return rosterPlayers
      .filter((p) => {
        const id = String(p.playerId || '').trim();
        const name = String(p.name || '').trim();
        if (!id || !name) return false;
        if (selfId && id === selfId) return false;
        if (selfName && name.toLowerCase() === selfName) return false;
        if (teamId != null && Number.isFinite(teamId) && p.teamId != null && Number.isFinite(p.teamId)) {
          return Number(p.teamId) === Number(teamId);
        }
        return true;
      })
      .sort((a, b) => {
        const ar = rankOf(a);
        const br = rankOf(b);
        if (ar != null && br != null && ar !== br) return ar - br;
        if ((ar != null) !== (br != null)) return ar != null ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [rosterPlayers, teamId, playerId, playerName, importanceRank]);

  useEffect(() => {
    if (!teammateMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (teammateMenuRef.current && !teammateMenuRef.current.contains(e.target as Node)) {
        setTeammateMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [teammateMenuOpen]);

  useEffect(() => {
    if (!shareInfoKey) return;
    const onDoc = (e: MouseEvent) => {
      if (shareInfoRef.current && !shareInfoRef.current.contains(e.target as Node)) {
        setShareInfoKey(null);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [shareInfoKey]);

  const canEditTeammate = Boolean(setTeammateFilterName && setWithWithoutMode);
  const activeTeammate = teammateFilterName?.trim() || null;
  const playersRef = useRef(players);
  playersRef.current = players;
  const teammateId = useMemo(() => {
    if (!activeTeammate) return null;
    const want = activeTeammate.toLowerCase();
    return (
      rosterPlayers.find((p) => String(p.name || '').trim().toLowerCase() === want)?.playerId ||
      null
    );
  }, [activeTeammate, rosterPlayers]);

  useEffect(() => {
    if (teamId == null || !Number.isFinite(teamId)) {
      setPlayers(null);
      setSplitSampleGames(null);
      setLoadState('empty');
      return;
    }
    const softKey = `soccerInvolvementShare:v3:${teamId}|${playerId || ''}|${avgWindow}|${activeTeammate || ''}|${withWithoutMode}`;
    let softHit = false;
    try {
      const raw = localStorage.getItem(softKey) || sessionStorage.getItem(softKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          at?: number;
          players?: TeamUsagePlayer[];
          sampleGames?: number | null;
        };
        if (
          Array.isArray(parsed?.players) &&
          parsed.players.length &&
          parsed.at != null &&
          Date.now() - Number(parsed.at) < 6 * 60 * 60 * 1000
        ) {
          setPlayers(parsed.players);
          setSplitSampleGames(typeof parsed.sampleGames === 'number' ? parsed.sampleGames : null);
          setLoadState('ready');
          softHit = true;
        }
      }
    } catch {
      /* ignore */
    }

    let cancelled = false;
    const hadPlayers = softHit || (playersRef.current?.length ?? 0) > 0;
    if (!hadPlayers) setLoadState('loading');
    if (!softHit) setSplitSampleGames(null);
    const params = new URLSearchParams({
      teamId: String(teamId),
      window: avgWindow,
    });
    if (playerId) params.set('playerId', playerId);
    if (activeTeammate) {
      params.set('teammateName', activeTeammate);
      params.set('ww', withWithoutMode);
      if (teammateId) params.set('teammateId', teammateId);
    }
    fetch(`/api/soccer/af/involvement-share?${params}`, { cache: 'default' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('usage'))))
      .then((data: { players?: TeamUsagePlayer[]; sampleGames?: number | null }) => {
        if (cancelled) return;
        const rows = Array.isArray(data.players) ? data.players : [];
        if (!rows.length && hadPlayers) return;
        setPlayers(rows);
        setSplitSampleGames(typeof data.sampleGames === 'number' ? data.sampleGames : null);
        setLoadState(rows.length ? 'ready' : 'empty');
        if (rows.length) {
          const payload = JSON.stringify({
            at: Date.now(),
            players: rows,
            sampleGames: typeof data.sampleGames === 'number' ? data.sampleGames : null,
          });
          try {
            localStorage.setItem(softKey, payload);
          } catch {
            /* quota */
          }
          try {
            sessionStorage.setItem(softKey, payload);
          } catch {
            /* quota */
          }
        }
      })
      .catch(() => {
        if (cancelled || hadPlayers) return;
        setPlayers(null);
        setSplitSampleGames(null);
        setLoadState('empty');
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, playerId, avgWindow, activeTeammate, withWithoutMode, teammateId]);

  const emptySplit = Boolean(activeTeammate && splitSampleGames === 0);

  const slices = useMemo(() => {
    if (!players?.length) return [] as BuiltSlice[];
    const selectedKey = (playerId || playerName || '').toLowerCase();
    const grey = isDark ? EMPTY_SLICE_FILL_DARK : EMPTY_SLICE_FILL_LIGHT;
    const rows = players
      .map((p) => ({ ...p, value: Math.max(0, playerValue(p, activeStat.key)) }))
      .filter((p) => emptySplit || p.value > 0 || (playerId && p.playerId === playerId));
    const total = rows.reduce((s, p) => s + p.value, 0);
    if (!rows.length) return [] as BuiltSlice[];
    if (!emptySplit && total <= 0) return [] as BuiltSlice[];

    const ranked = rows.slice().sort((a, b) => {
      const aSel =
        (playerId && a.playerId === playerId) ||
        (!!playerName && a.name.toLowerCase() === playerName.toLowerCase());
      const bSel =
        (playerId && b.playerId === playerId) ||
        (!!playerName && b.name.toLowerCase() === playerName.toLowerCase());
      if (aSel !== bSel) return aSel ? -1 : 1;
      return b.value - a.value;
    });
    const equalSpan = (Math.PI * 2) / ranked.length;
    const defs = ranked.map((p) => {
      const isSelected =
        (playerId && p.playerId === playerId) ||
        (!!playerName && p.name.toLowerCase() === playerName.toLowerCase()) ||
        (!!selectedKey && p.playerId.toLowerCase() === selectedKey);
      const fill = emptySplit
        ? grey
        : isSelected
          ? SELECTED_FILL
          : (() => {
              const map = teammateFillRef.current;
              if (!map.has(p.playerId)) {
                map.set(p.playerId, TEAMMATE_FILLS[map.size % TEAMMATE_FILLS.length]);
              }
              return map.get(p.playerId) as string;
            })();
      const span = emptySplit || valuesLocked ? equalSpan : (p.value / total) * Math.PI * 2;
      return { ...p, fill, isSelected, span };
    });

    let a0 = -Math.PI / 2;
    const placed: BuiltSlice[] = [];
    for (const item of defs) {
      const a1 = a0 + item.span;
      const overlap = defs.length === 1 ? 0 : OVERLAP;
      placed.push({
        playerId: item.playerId,
        name: item.name,
        value: item.value,
        fill: item.fill,
        share: emptySplit || valuesLocked ? 1 / defs.length : total > 0 ? item.value / total : 0,
        span: item.span,
        a0,
        a1,
        path: donutPath(R_OUT, R_IN, a0 - overlap, a1 + overlap),
        isSelected: item.isSelected,
        countLabel: shareCountLabel(item.stats, activeStat.key),
      });
      a0 = a1;
    }
    return placed;
  }, [players, playerId, playerName, activeStat.key, emptySplit, isDark, valuesLocked]);

  const splitPending = Boolean(activeTeammate && splitSampleGames == null);

  useEffect(() => {
    const to = slices;
    const from = animFromRef.current;
    if (!to.length) {
      // Keep the last pie frame while the teammate split request is in flight.
      if (splitPending && from.length) return;
      animFromRef.current = [];
      setAnimSlices([]);
      return;
    }
    if (!from.length || slicesLookSame(from, to)) {
      animFromRef.current = to;
      setAnimSlices(to);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / SWITCH_MS);
      const next = interpolateSlices(from, to, easeInOutCubic(t));
      animFromRef.current = next;
      setAnimSlices(next);
      if (t < 1) raf = requestAnimationFrame(tick);
      else {
        animFromRef.current = to;
        setAnimSlices(to);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [slices, splitPending]);

  useEffect(() => {
    if (emptySplit) return;
    const t = window.setTimeout(() => {
      const list = namesListRef.current;
      const row = selectedRowRef.current;
      if (!list || !row) return;
      const listBox = list.getBoundingClientRect();
      const rowBox = row.getBoundingClientRect();
      if (rowBox.top < listBox.top || rowBox.bottom > listBox.bottom) {
        list.scrollTop += rowBox.top - listBox.top - Math.max(0, (listBox.height - rowBox.height) / 2);
      }
    }, 80);
    return () => window.clearTimeout(t);
  }, [emptySplit, playerId, playerName, slices]);

  useEffect(() => {
    const el = pieBoxRef.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect().width;
      const svg = el.querySelector('svg');
      const svgH = svg?.getBoundingClientRect().height ?? 0;
      const size = Math.round(Math.max(box, svgH));
      const desktop = window.matchMedia('(min-width: 1024px)').matches;
      const next = desktop ? Math.min(size, 320) : size;
      if (next > 0) setPieBoxSize(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loadState]);

  useEffect(() => {
    if (shownLabel === activeStat.full) {
      setLabelVisible(true);
      return;
    }
    setLabelVisible(false);
    const t = window.setTimeout(() => {
      setShownLabel(activeStat.full);
      setLabelVisible(true);
    }, 280);
    return () => window.clearTimeout(t);
  }, [activeStat.full, shownLabel]);

  const sampleGames = useMemo(() => {
    if (activeTeammate && splitSampleGames != null) return splitSampleGames;
    if (!players?.length) return null;
    const self =
      (playerId && players.find((p) => p.playerId === playerId)) ||
      (playerName &&
        players.find((p) => p.name.toLowerCase() === playerName.toLowerCase())) ||
      null;
    return typeof self?.games === 'number' ? self.games : null;
  }, [players, playerId, playerName, activeTeammate, splitSampleGames]);

  const muted = isDark ? 'text-gray-400' : 'text-gray-500';
  const heading = isDark ? 'text-gray-100' : 'text-gray-800';
  const ring = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)';
  const hole = isDark ? '#0a1929' : '#ffffff';
  const painted = animSlices.length ? animSlices : slices;
  const paintedById = new Map(painted.map((s) => [s.playerId, s]));
  const maxVal = slices.reduce((m, s) => Math.max(m, s.value), 0) || 1;
  const pieLabelLines = emptySplit ? ['0 games'] : wrapPieLabel(shownLabel);
  const pieLabelCount = Math.max(1, pieLabelLines.length);
  const pieLabelSize = pieLabelCount >= 3 ? 16 : pieLabelCount === 2 ? 19 : 24;
  const pieLabelLineHeight = pieLabelSize * 1.18;
  const pieLabelStartY = CY - ((pieLabelCount - 1) * pieLabelLineHeight) / 2;
  const activeIdx = Math.max(0, PIE_STATS.findIndex((s) => s.key === activeStat.key));

  const tabPct = 100 / PIE_STATS.length;
  const controlShell = `h-8 rounded-lg border text-xs font-medium ${
    isDark
      ? 'border-white/10 bg-white/[0.04] text-white'
      : 'border-black/[0.08] bg-white text-gray-900'
  }`;
  const controlActive = isDark
    ? 'border-violet-400/40 bg-violet-500/20 text-violet-100'
    : 'border-violet-300 bg-violet-50 text-violet-800';
  const renderAvgWindowControl = () => (
    <div
      className={`inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg p-0.5 ${
        isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
      }`}
      role="group"
      aria-label="Advanced averages window"
    >
      {ADV_AVG_WINDOWS.map((option) => {
        const active = avgWindow === option.id;
        const label = option.id === 'season' ? String(season) : option.label;
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => setAvgWindow(option.id)}
            className={`h-full rounded-md px-2 text-[11px] font-semibold tracking-wide transition-all duration-200 touch-manipulation sm:px-2.5 ${
              active
                ? isDark
                  ? 'bg-white/15 text-white shadow-sm'
                  : 'bg-white text-gray-900 shadow-sm'
                : isDark
                  ? 'text-gray-500 hover:text-gray-300'
                  : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
  const header = (
    <div className="flex flex-col gap-2.5 px-3 sm:px-4">
      <div className="flex items-end justify-between gap-3">
        <h3 className={`text-sm font-semibold ${heading}`}>Advanced averages</h3>
        <span className={`text-[11px] font-medium truncate sm:hidden ${muted}`}>{activeStat.full}</span>
      </div>
      <div
        ref={shareInfoRef}
        role="tablist"
        aria-label="Advanced stat"
        className={`relative z-20 grid p-0.5 rounded-md ${
          isDark ? 'bg-white/[0.06]' : 'bg-black/[0.06]'
        }`}
        style={{ gridTemplateColumns: `repeat(${PIE_STATS.length}, minmax(0, 1fr))` }}
      >
        <span
          aria-hidden
          className={`absolute top-0.5 bottom-0.5 rounded-[5px] transition-[left] duration-700 ease-in-out ${
            isDark ? 'bg-white/12' : 'bg-white shadow-sm'
          }`}
          style={{
            left: `calc(${activeIdx} * ${tabPct}% + 2px)`,
            width: `calc(${tabPct}% - 4px)`,
          }}
        />
        {PIE_STATS.map((stat) => {
          const on = stat.key === activeStat.key;
          const info = SHARE_INFO[stat.key];
          const infoOn = shareInfoKey === stat.key;
          return (
            <div key={stat.key} className="relative z-[1] flex min-w-0 items-center justify-center gap-px">
              <button
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => {
                  setStatKey(stat.key);
                  setHoverId(null);
                  setShareInfoKey(null);
                }}
                className={`py-1 text-[10px] sm:text-[11px] font-medium tracking-[0.02em] rounded-[5px] transition-colors duration-500 ${
                  on
                    ? isDark
                      ? 'text-gray-100'
                      : 'text-gray-900'
                    : isDark
                      ? 'text-gray-500 hover:text-gray-300'
                      : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                {stat.short}
              </button>
              {info ? (
                <button
                  type="button"
                  aria-label={`How ${stat.short} is counted`}
                  aria-expanded={infoOn}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShareInfoKey((cur) => (cur === stat.key ? null : stat.key));
                  }}
                  className={`relative z-[2] flex h-3 w-3 shrink-0 items-center justify-center rounded-full border text-[8px] font-semibold leading-none ${
                    infoOn
                      ? isDark
                        ? 'border-purple-400 bg-purple-500/30 text-purple-100'
                        : 'border-purple-400 bg-purple-100 text-purple-800'
                      : isDark
                        ? 'border-gray-500 text-gray-300 hover:border-gray-300 hover:text-white'
                        : 'border-gray-300 text-gray-500 hover:border-gray-500 hover:text-gray-900'
                  }`}
                >
                  i
                </button>
              ) : null}
            </div>
          );
        })}
        {shareInfoKey && SHARE_INFO[shareInfoKey] ? (
          <div
            role="note"
            className={`absolute left-0 right-0 top-full z-30 mt-1.5 rounded-lg border px-2.5 py-2 text-left text-[11px] font-medium leading-snug shadow-lg sm:left-1/2 sm:right-auto sm:w-72 sm:-translate-x-1/2 ${
              isDark
                ? 'border-gray-600 bg-[#0a1929] text-gray-200'
                : 'border-gray-200 bg-white text-gray-700'
            }`}
          >
            {SHARE_INFO[shareInfoKey]}
          </div>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="hidden min-w-0 sm:flex sm:items-center sm:gap-3">
          {renderAvgWindowControl()}
          {canEditTeammate && activeTeammate && !emptySplit ? (
            <p className={`text-[11px] ${muted}`}>
              {valuesLocked
                ? `TBD games ${withWithoutMode === 'without' ? 'without' : 'with'} ${activeTeammate}`
                : sampleGames != null
                  ? `${sampleGames} ${sampleGames === 1 ? 'game' : 'games'} ${
                      withWithoutMode === 'without' ? 'without' : 'with'
                    } ${activeTeammate}`
                  : `${withWithoutMode === 'without' ? 'Without' : 'With'} ${activeTeammate}`}
            </p>
          ) : null}
        </div>
        {canEditTeammate && activeTeammate && !emptySplit ? (
          <p className={`text-[11px] sm:hidden ${muted}`}>
            {valuesLocked
              ? `TBD games ${withWithoutMode === 'without' ? 'without' : 'with'} ${activeTeammate}`
              : sampleGames != null
                ? `${sampleGames} ${sampleGames === 1 ? 'game' : 'games'} ${
                    withWithoutMode === 'without' ? 'without' : 'with'
                  } ${activeTeammate}`
                : `${withWithoutMode === 'without' ? 'Without' : 'With'} ${activeTeammate}`}
          </p>
        ) : null}
        <div className="flex min-w-0 items-center gap-2 sm:justify-end">
          {canEditTeammate ? (
            <>
              <div
                className={`inline-flex h-8 items-center gap-0.5 rounded-lg p-0.5 ${
                  isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
                }`}
              >
                {(['with', 'without'] as const).map((mode) => {
                  const on = withWithoutMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setWithWithoutMode?.(mode)}
                      className={`h-full rounded-md px-2.5 text-xs font-semibold transition-all duration-200 ${
                        on
                          ? isDark
                            ? 'bg-white/15 text-white shadow-sm'
                            : 'bg-white text-gray-900 shadow-sm'
                          : isDark
                            ? 'text-gray-500 hover:text-gray-300'
                            : 'text-gray-500 hover:text-gray-800'
                      }`}
                    >
                      {mode === 'with' ? 'With' : 'Without'}
                    </button>
                  );
                })}
              </div>
              <div className="relative min-w-0 flex-1 sm:flex-none sm:w-[190px]" ref={teammateMenuRef}>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setTeammateMenuOpen((open) => !open)}
                    className={`min-w-0 flex-1 ${controlShell} px-2.5 flex items-center justify-between gap-1.5 transition-colors ${
                      activeTeammate
                        ? controlActive
                        : isDark
                          ? 'hover:bg-white/[0.07]'
                          : 'hover:bg-black/[0.03]'
                    }`}
                  >
                    <span className={`truncate ${activeTeammate ? '' : muted}`}>
                      {activeTeammate || 'Teammate'}
                    </span>
                    <svg className="w-3 h-3 flex-shrink-0 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  {activeTeammate ? (
                    <button
                      type="button"
                      aria-label="Clear teammate"
                      onClick={() => {
                        clearTeammateFilter?.();
                        setTeammateFilterName?.(null);
                        setTeammateMenuOpen(false);
                      }}
                      className={`${controlShell} w-8 px-0 flex items-center justify-center transition-colors ${
                        isDark ? 'hover:bg-white/[0.07]' : 'hover:bg-black/[0.03]'
                      }`}
                    >
                      <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                        <path d="M1 1L7 7M7 1L1 7" />
                      </svg>
                    </button>
                  ) : null}
                </div>
                {teammateMenuOpen ? (
                  <>
                    <div
                      className={`absolute top-full right-0 z-50 mt-1.5 max-h-64 w-full min-w-[190px] overflow-y-auto rounded-xl border shadow-xl backdrop-blur-sm ${
                        isDark
                          ? 'border-white/10 bg-[#0a1929]/95'
                          : 'border-black/[0.08] bg-white/95'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          clearTeammateFilter?.();
                          setTeammateFilterName?.(null);
                          setTeammateMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-2 text-left text-xs font-medium first:rounded-t-xl ${
                          !activeTeammate
                            ? isDark
                              ? 'bg-violet-500/20 text-violet-200'
                              : 'bg-violet-50 text-violet-800'
                            : isDark
                              ? 'text-white hover:bg-white/[0.06]'
                              : 'text-gray-900 hover:bg-black/[0.04]'
                        }`}
                      >
                        Any teammate
                      </button>
                      {teammateOptions.map((mate) => {
                        const selected = activeTeammate === mate.name;
                        return (
                          <button
                            key={mate.playerId || mate.name}
                            type="button"
                            onClick={() => {
                              setTeammateFilterName?.(mate.name);
                              setTeammateMenuOpen(false);
                            }}
                            className={`w-full px-2.5 py-2 text-left text-xs font-medium last:rounded-b-xl ${
                              selected
                                ? isDark
                                  ? 'bg-violet-500/20 text-violet-200'
                                  : 'bg-violet-50 text-violet-800'
                                : isDark
                                  ? 'text-white hover:bg-white/[0.06]'
                                  : 'text-gray-900 hover:bg-black/[0.04]'
                            }`}
                          >
                            {mate.name}
                          </button>
                        );
                      })}
                    </div>
                    <div className="fixed inset-0 z-40" onClick={() => setTeammateMenuOpen(false)} aria-hidden />
                  </>
                ) : null}
              </div>
            </>
          ) : null}
          <div className="sm:hidden">{renderAvgWindowControl()}</div>
        </div>
      </div>
    </div>
  );

  if ((loadState === 'loading' || loadState === 'idle') && !animSlices.length) {
    const pulse = isDark ? 'bg-gray-700' : 'bg-gray-200';
    return (
      <div className="flex flex-col gap-3 min-w-0">
        {header}
        <div className="min-h-[280px] flex flex-col items-center justify-center gap-4 py-6">
          <div className={`h-40 w-40 rounded-full animate-pulse ${pulse}`} />
          <div className="w-full max-w-xs space-y-2 px-4">
            {Array.from({ length: 4 }, (_, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <div className={`h-3 w-3 rounded-full animate-pulse ${pulse}`} />
                <div className={`h-3 flex-1 rounded animate-pulse ${pulse}`} />
                <div className={`h-3 w-8 rounded animate-pulse ${pulse}`} />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!slices.length && !(splitPending && animSlices.length)) {
    if (splitPending) {
      return (
        <div className="flex flex-col gap-3 min-w-0">
          {header}
          <div className="min-h-[280px]" aria-hidden />
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-3 min-w-0">
        {header}
        <div className={`min-h-[280px] flex items-center justify-center text-sm ${muted}`}>
          {activeTeammate
            ? `No ${activeStat.short} sample ${withWithoutMode === 'without' ? 'without' : 'with'} ${activeTeammate}`
            : 'No team data for this stat'}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 min-w-0 w-full">
      {header}
      <div
        className={`w-full px-3 sm:px-4 lg:px-3 rounded-xl pt-3 pb-2 min-w-0 overflow-visible box-border ${
          isDark
            ? 'bg-white/[0.035] ring-1 ring-white/10'
            : 'bg-slate-50 ring-1 ring-black/[0.06]'
        }`}
      >
        <div className="flex flex-row items-start gap-3.5 sm:gap-8 min-w-0 w-full overflow-visible">
          <div
            ref={pieBoxRef}
            className="relative w-[46%] max-w-[196px] sm:w-[44%] sm:max-w-none lg:w-[320px] lg:max-w-[320px] flex-shrink-0 aspect-square overflow-visible"
          >
            <svg
              viewBox="0 0 320 320"
              className="w-[128%] max-w-none -ml-[16%] h-auto sm:w-full sm:h-full sm:ml-0 lg:w-full lg:h-full lg:ml-0"
              role="img"
              aria-label={activeStat.full}
            >
              <defs>
                <filter id="soccer-selected-slice" x="-25%" y="-25%" width="150%" height="150%">
                  <feDropShadow dx="0" dy="0" stdDeviation="3.5" floodColor="#8b5cf6" floodOpacity="0.7" />
                </filter>
              </defs>
              <circle cx={CX} cy={CY} r={R_OUT + 3} fill="none" stroke={ring} strokeWidth="1" />
              {painted
                .slice()
                .sort((a, b) => Number(a.isSelected) - Number(b.isSelected))
                .map((slice) => {
                  const selected = !emptySplit && slice.isSelected;
                  const hovered = !emptySplit && hoverId === slice.playerId;
                  const fill =
                    emptySplit || selected || hovered
                      ? slice.fill
                      : mixHex(slice.fill, hole, hoverId != null ? 0.62 : 0.28);
                  return (
                    <path
                      key={slice.playerId}
                      d={
                        selected
                          ? donutPath(R_OUT + 8, R_IN - 1, slice.a0, slice.a1)
                          : slice.path
                      }
                      fill={fill}
                      stroke={selected ? (isDark ? '#ddd6fe' : '#ede9fe') : 'none'}
                      strokeWidth={selected ? 2.25 : 0}
                      filter={selected ? 'url(#soccer-selected-slice)' : undefined}
                      className={emptySplit ? undefined : 'cursor-pointer'}
                      style={{ transition: 'fill 220ms ease' }}
                      onMouseEnter={() => !emptySplit && setHoverId(slice.playerId)}
                      onMouseLeave={() => setHoverId(null)}
                      onClick={() => {
                        if (emptySplit) return;
                        setHoverId((id) => (id === slice.playerId ? null : slice.playerId));
                      }}
                    />
                  );
                })}
              <circle cx={CX} cy={CY} r={R_IN - 1.5} fill={hole} className="pointer-events-none" />
              <g
                className="pointer-events-none"
                style={{
                  opacity: emptySplit || labelVisible ? 1 : 0,
                  transition: 'opacity 280ms ease',
                }}
              >
                {pieLabelLines.map((line, i) => (
                  <text
                    key={`${line}-${i}`}
                    x={CX}
                    y={pieLabelStartY + i * pieLabelLineHeight}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill={isDark ? '#d1d5db' : '#4b5563'}
                    fontSize={pieLabelSize}
                    fontWeight={700}
                    fontFamily="inherit"
                  >
                    {line}
                  </text>
                ))}
              </g>
            </svg>
          </div>

          <div
            ref={namesListRef}
            className="nba-pie-names-scroll flex flex-col gap-1 sm:gap-1.5 min-w-0 flex-1 min-h-0 overflow-y-scroll overscroll-contain touch-pan-y ml-1.5 sm:ml-0 pr-1 custom-scrollbar"
            style={
              pieBoxSize > 0
                ? {
                    height: pieBoxSize,
                    maxHeight: pieBoxSize,
                    scrollbarGutter: 'stable',
                  }
                : { scrollbarGutter: 'stable' }
            }
            onWheel={(e) => e.stopPropagation()}
          >
            {slices
              .slice()
              .sort((a, b) => (emptySplit ? 0 : b.value - a.value))
              .map((slice) => {
                const live = paintedById.get(slice.playerId) ?? slice;
                const selected = !emptySplit && slice.isSelected;
                const isHover = !emptySplit && hoverId === slice.playerId;
                const emphasized = selected || isHover;
                const barFill = emptySplit
                  ? isDark
                    ? EMPTY_SLICE_FILL_DARK
                    : EMPTY_SLICE_FILL_LIGHT
                  : slice.fill;
                return (
                  <button
                    key={slice.playerId}
                    type="button"
                    ref={selected ? selectedRowRef : undefined}
                    onMouseEnter={() => !emptySplit && setHoverId(slice.playerId)}
                    onMouseLeave={() => setHoverId(null)}
                    onClick={() => {
                      if (emptySplit) return;
                      setHoverId((id) => (id === slice.playerId ? null : slice.playerId));
                    }}
                    className={`w-full text-left rounded-lg px-1.5 sm:px-2 py-1 sm:py-1.5 transition-all duration-500 ${
                      selected
                        ? isDark
                          ? 'bg-violet-500/25'
                          : 'bg-violet-50'
                        : isHover
                          ? isDark
                            ? 'bg-white/12'
                            : 'bg-black/[0.08]'
                          : 'bg-transparent'
                    }`}
                    style={{
                      boxShadow: selected
                        ? `inset 3px 0 0 ${slice.fill}, 0 0 0 1px ${isDark ? 'rgba(196,181,253,0.55)' : 'rgba(167,139,250,0.7)'}`
                        : isHover
                          ? `inset 3px 0 0 ${slice.fill}`
                          : undefined,
                    }}
                  >
                    <div className="flex items-baseline justify-between gap-2 sm:gap-3">
                      <span className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <span
                          className={`rounded-full flex-shrink-0 transition-all duration-300 ${emphasized ? 'h-2.5 w-2.5' : 'h-2 w-2'}`}
                          style={{ background: barFill }}
                        />
                        <span
                          className={`text-[12px] sm:text-[13px] leading-tight truncate transition-colors duration-300 ${
                            emptySplit ? muted : emphasized ? 'font-bold' : heading
                          }`}
                          style={!emptySplit && emphasized ? { color: slice.fill } : undefined}
                        >
                          {slice.name}
                        </span>
                      </span>
                      <span
                        className={`tabular-nums flex-shrink-0 text-right transition-colors duration-300 ${
                          emptySplit
                            ? muted
                            : `${emphasized ? 'font-bold' : 'font-semibold'} ${heading}`
                        }`}
                        style={!emptySplit && emphasized ? { color: slice.fill } : undefined}
                      >
                        {valuesLocked ? (
                          <span className="text-[12px] sm:text-[13px]">TBD</span>
                        ) : emptySplit ? (
                          <span className="text-[12px] sm:text-[13px]">—</span>
                        ) : (
                          <span className="flex flex-col items-end leading-tight">
                            <span className="text-[12px] sm:text-[13px]">
                              {formatStatValue(live.value, activeStat.pct, activeStat.digits ?? 1)}
                            </span>
                            {slice.countLabel ? (
                              <span className={`text-[10px] sm:text-[11px] font-medium ${muted}`}>{slice.countLabel}</span>
                            ) : null}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className={`mt-1 h-1 sm:h-[3px] rounded-full overflow-hidden ${isDark ? 'bg-white/10' : 'bg-black/10'}`}>
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: valuesLocked ? '42%' : emptySplit ? '100%' : `${(live.value / maxVal) * 100}%`,
                          background: barFill,
                          opacity: emptySplit ? 0.55 : hoverId != null && !isHover && !selected ? 0.35 : 1,
                          transition: 'opacity 220ms ease',
                        }}
                      />
                    </div>
                  </button>
                );
              })}
          </div>
        </div>
      </div>
    </div>
  );
}

export default SoccerInvolvementShare;
