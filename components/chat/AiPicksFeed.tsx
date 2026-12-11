'use client';

import { ArrowUpDown, Check, Clock, Highlighter, Loader2, Minus, X } from 'lucide-react';
import { AiPicksFeedSkeleton } from '@/components/chat/AiPicksFeedSkeleton';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import BookmakerLogo from '@/app/components/BookmakerLogo';
import { supabase } from '@/lib/supabaseClient';
import { fetchAddedPickIds, fetchAiPicks, fetchAiRecordBets, setPickAdded } from '@/lib/aiPicks/client';
import { legBet, legSubject } from '@/lib/aiPicks/format';
import { AI_CASH_LABEL, AI_CASH_TRACK } from '@/lib/aiPicks/params';
import { getBookmakerInfo } from '@/lib/bookmakers';
import type { AiPick, AiPickLeg, AiPickStatus } from '@/lib/aiPicks/types';
import type { TennisTour } from '@/lib/tennis/types';
import type { OfficialPickBet } from '@/lib/officialPicksRecord';
import { computePickRecordStats, formatUnits } from '@/lib/officialPicksRecordStats';
import { useChatViewer } from '@/components/chat/useChatViewer';

export const AI_PICKS_NAME = 'Stattrackr AI';
export const AI_PICKS_AVATAR = '/images/stattrackr-icon-192.png';

const SPORT_LABELS: Record<string, string> = { nbl: 'NBL', tennis: 'Tennis', nba: 'NBA', afl: 'AFL', mixed: 'Mixed' };
const SPORT_LOGOS: Record<string, string> = { nbl: '/images/nbl-logo.png', nba: '/images/nba-logo.png', afl: '/images/afl-logo.png' };
const TOUR_LOGOS: Record<TennisTour, string> = { ATP: '/images/atp-logo.webp', WTA: '/images/wta-logo.png' };

/** Tennis shows the ATP/WTA logo of its legs; the ball is only a fallback until the tour is known. */
function SportLogo({ sport, tours = [], className = 'h-5 w-5' }: { sport: string; tours?: TennisTour[]; className?: string }) {
  if (sport === 'tennis' && tours.length) {
    return (
      <>
        {tours.map((t) => (
          <img key={t} src={TOUR_LOGOS[t]} alt={t} className={`${className} flex-shrink-0 object-contain`} />
        ))}
      </>
    );
  }
  if (sport === 'tennis') {
    return (
      <svg viewBox="0 0 24 24" className={`${className} flex-shrink-0`} aria-hidden>
        <circle cx="12" cy="12" r="10.5" fill="#d4e83a" stroke="#a3b52a" strokeWidth="1" />
        <path d="M4.2 5.2a10 10 0 0 1 0 13.6M19.8 5.2a10 10 0 0 0 0 13.6" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  const src = SPORT_LOGOS[sport];
  if (!src) return null;
  return <img src={src} alt="" aria-hidden className={`${className} flex-shrink-0 object-contain`} />;
}

const STATUS_META: Record<AiPickStatus, { label: string; Icon: typeof Clock; tone: string }> = {
  pending: { label: 'Pending', Icon: Clock, tone: 'text-[#8E98AD]' },
  win: { label: 'Won', Icon: Check, tone: 'text-[#4ADE80]' },
  loss: { label: 'Lost', Icon: X, tone: 'text-[#F87171]' },
  push: { label: 'Push', Icon: Minus, tone: 'text-[#8E98AD]' },
  void: { label: 'Void', Icon: Minus, tone: 'text-[#8E98AD]' },
};

const TZ = 'Australia/Sydney';

function fmtPosted(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-AU', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Compact relative start timer for pending picks. */
function fmtStartsIn(iso: string, now: number): string | null {
  const start = Date.parse(iso);
  if (!Number.isFinite(start)) return null;
  const ms = start - now;
  if (ms <= 0) {
    if (ms > -3 * 3600_000) return 'Live';
    return null;
  }
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `Starts in ${days}d ${hours}h`;
  if (hours > 0) return `Starts in ${hours}h ${mins}m`;
  if (mins > 0) return `Starts in ${mins}m ${secs}s`;
  return `Starts in ${secs}s`;
}

/** One shared clock for all pick rows — avoids an interval per card. */
function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function sydneyYmd(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function fmtGameDayLabel(key: string): string {
  if (key === 'unknown') return 'Date TBC';
  const [y, m, day] = key.split('-').map(Number);
  if (!y || !m || !day) return 'Date TBC';
  const base = new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-AU', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const todayKey = sydneyYmd(new Date());
  const dayMs = Date.UTC(y, m - 1, day);
  const [ty, tm, td] = todayKey.split('-').map(Number);
  const todayMs = Date.UTC(ty, tm - 1, td);
  const diff = Math.round((dayMs - todayMs) / 86400000);
  if (diff === 0) return `Today · ${base}`;
  if (diff === 1) return `Tomorrow · ${base}`;
  if (diff === -1) return `Yesterday · ${base}`;
  return base;
}

function gameDayKey(pick: AiPick): string {
  const iso = pick.firstStartsAt || pick.legs[0]?.startsAt || pick.postedAt;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return sydneyYmd(d);
}

function ResultMark({ status }: { status: AiPickStatus }) {
  if (status === 'pending') return null;
  const { label, Icon, tone } = STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${tone}`} title={label}>
      <Icon className="h-3.5 w-3.5" strokeWidth={2.5} />
      {label}
    </span>
  );
}

type TennisInfo = {
  tours: Record<string, TennisTour>;
  events: Record<string, { tour: TennisTour | null; names: Record<string, string> }>;
};

/** Swap api-tennis short names ("M. Karol") for full names, longest first so overlapping names don't clash. */
function withFullNames(text: string | null, names: Record<string, string> | undefined): string | null {
  if (!text || !names) return text;
  return Object.keys(names)
    .sort((a, b) => b.length - a.length)
    .reduce((out, short) => out.split(short).join(names[short]), text);
}

function displayLeg(leg: AiPickLeg, info: TennisInfo): AiPickLeg {
  if (leg.sport !== 'tennis') return leg;
  const names = info.events[leg.eventKey]?.names;
  return {
    ...leg,
    player: withFullNames(leg.player, names),
    team: withFullNames(leg.team, names),
    eventLabel: withFullNames(leg.eventLabel, names) ?? leg.eventLabel,
  };
}

/** Settled outcome for legs without a progress bar. A winner market's 1/0 is already in the status. */
function legOutcome(leg: AiPickLeg): string | null {
  if (leg.resultValue == null) return null;
  if (leg.market === 'spread' || leg.market === 'game_handicap') {
    return `Margin ${leg.resultValue > 0 ? '+' : ''}${leg.resultValue}`;
  }
  return null;
}

const PROGRESS_TONE: Record<AiPickStatus, string> = {
  pending: 'bg-[#8B5CF6]',
  win: 'bg-[#4ADE80]',
  loss: 'bg-[#F87171]',
  push: 'bg-[#8E98AD]',
  void: 'bg-[#8E98AD]',
};

/** Sportsbet-style bar for over/under legs: fill to the result, tick at the line. Only when live/settled data exists. */
function LegProgress({ leg }: { leg: AiPickLeg }) {
  if ((leg.side !== 'over' && leg.side !== 'under') || leg.line == null || leg.status === 'void') return null;
  if (leg.resultValue == null) return null;
  const line = leg.line;
  const value = leg.resultValue;
  const max = Math.max(line, value) * 1.25 || 1;
  const pct = (v: number) => Math.min(100, Math.max(0, (v / max) * 100));
  const tone = PROGRESS_TONE[leg.status];
  return (
    <div className="mt-1.5 max-w-xs">
      <div className="relative h-1.5 rounded bg-[#222B3D]">
        <div className={`absolute inset-y-0 left-0 rounded ${tone}`} style={{ width: `${pct(value)}%` }} />
        <div
          className="absolute -bottom-0.5 -top-0.5 w-px -translate-x-1/2 bg-[#8E98AD]"
          style={{ left: `${pct(line)}%` }}
          title={`Line ${line}`}
        />
        <span
          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded px-1 py-px text-[10px] font-semibold tabular-nums text-[#0B101B] ${tone}`}
          style={{ left: `${Math.min(94, Math.max(6, pct(value)))}%` }}
        >
          {value}
        </span>
      </div>
    </div>
  );
}

function SelectionBlock({
  leg,
  sport,
  tours,
  now,
}: {
  leg: AiPickLeg;
  sport: string;
  tours: TennisTour[];
  now: number;
}) {
  const who = legSubject(leg);
  const bet = legBet(leg);
  const outcome = legOutcome(leg);
  const startsIn = leg.status === 'pending' ? fmtStartsIn(leg.startsAt, now) : null;
  return (
    <div className="min-w-0">
      <div className="truncate text-base font-semibold leading-snug text-[#F1F3F8]">{who || bet}</div>
      {who ? <div className="mt-0.5 truncate text-sm font-medium text-[#F1F3F8]/90">{bet}</div> : null}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8E98AD]">
        <span className="inline-flex items-center gap-1">
          <SportLogo sport={sport} tours={tours} className="h-5 w-5" />
          {SPORT_LABELS[sport] ?? sport}
        </span>
        <span className="truncate">{leg.eventLabel}</span>
        {startsIn ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-[#8E98AD]">
            <Clock className="h-3 w-3" strokeWidth={2} />
            {startsIn}
          </span>
        ) : null}
        {outcome ? <span className="font-medium text-[#F1F3F8]/80">{outcome}</span> : null}
      </div>
      <LegProgress leg={leg} />
    </div>
  );
}

const LEG_MARKER: Record<AiPickStatus, string> = {
  pending: 'bg-[#121927] text-[#8E98AD] ring-1 ring-inset ring-[#222B3D]',
  win: 'bg-[#4ADE80] text-[#0B101B]',
  loss: 'bg-[#F87171] text-[#0B101B]',
  push: 'bg-[#8E98AD] text-[#0B101B]',
  void: 'bg-[#8E98AD] text-[#0B101B]',
};

const SEGMENT_TONE: Record<AiPickStatus, string> = {
  pending: 'bg-[#222B3D]',
  win: 'bg-[#4ADE80]',
  loss: 'bg-[#F87171]',
  push: 'bg-[#8E98AD]',
  void: 'bg-[#8E98AD]',
};

function multiProgress(legs: AiPickLeg[]): string {
  const won = legs.filter((l) => l.status === 'win').length;
  const settled = legs.filter((l) => l.status !== 'pending').length;
  if (legs.some((l) => l.status === 'loss')) return 'Leg lost';
  if (settled === legs.length) return 'All legs settled';
  if (!settled) return `0 of ${legs.length} legs settled`;
  return `${won} of ${legs.length} legs won`;
}

/** Compact multi: segment strip + dense legs, no nested card chrome. */
function MultiSlip({
  legs,
  sport,
  tours,
  now,
}: {
  legs: AiPickLeg[];
  sport: string;
  tours: TennisTour[];
  now: number;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center gap-2">
        <div className="flex min-w-0 flex-1 gap-1">
          {legs.map((l) => (
            <span key={l.id} className={`h-1 flex-1 rounded-sm ${SEGMENT_TONE[l.status]}`} />
          ))}
        </div>
        <span className="shrink-0 text-xs text-[#8E98AD]">{multiProgress(legs)}</span>
      </div>
      <ol className="space-y-1.5">
        {legs.map((leg, i) => {
          const { Icon } = STATUS_META[leg.status];
          const who = legSubject(leg);
          const bet = legBet(leg);
          const startsIn = leg.status === 'pending' ? fmtStartsIn(leg.startsAt, now) : null;
          return (
            <li key={leg.id} className="flex items-start gap-2">
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-semibold ${LEG_MARKER[leg.status]}`}
              >
                {leg.status === 'pending' ? i + 1 : <Icon className="h-3 w-3" strokeWidth={3} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[#F1F3F8]">{who || bet}</div>
                {who ? <div className="truncate text-xs font-medium text-[#F1F3F8]/85">{bet}</div> : null}
                <div className="mt-0.5 truncate text-xs text-[#8E98AD]">
                  {leg.eventLabel}
                  {startsIn ? (
                    <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] font-medium tabular-nums">
                      <Clock className="h-3 w-3" strokeWidth={2} />
                      {startsIn}
                    </span>
                  ) : null}
                </div>
                <LegProgress leg={leg} />
              </div>
              <span className="shrink-0 text-xs font-medium tabular-nums text-[#8E98AD]">@{leg.price.toFixed(2)}</span>
            </li>
          );
        })}
      </ol>
      <div className="mt-1 flex items-center gap-1 text-xs text-[#8E98AD]">
        <SportLogo sport={sport} tours={tours} className="h-5 w-5" />
        {SPORT_LABELS[sport] ?? sport} · {legs.length}-leg multi
      </div>
    </div>
  );
}

const ALT_BOOKS_SHOWN = 3;

/** Quiet other books: logo + price, not bordered pills. */
function AltBooks({ books, isMulti }: { books: AiPick['altBooks']; isMulti: boolean }) {
  const [open, setOpen] = useState(false);
  if (!books.length) return <span className="text-xs text-[#8E98AD]">—</span>;
  const shown = open ? books : books.slice(0, ALT_BOOKS_SHOWN);
  const hidden = books.length - shown.length;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
      {shown.map((b) => (
        <span
          key={b.book}
          title={
            isMulti
              ? `${getBookmakerInfo(b.book).name} · legs @ ${b.legs.map((p) => p.toFixed(2)).join(' × ')}`
              : getBookmakerInfo(b.book).name
          }
          className="inline-flex items-center gap-1 text-xs tabular-nums text-[#8E98AD]"
        >
          <BookmakerLogo bookKey={b.book} className="h-3 w-3 shrink-0 rounded-sm object-contain opacity-90" />
          <span className="font-medium text-[#F1F3F8]/85">{b.price.toFixed(2)}</span>
        </span>
      ))}
      {books.length > ALT_BOOKS_SHOWN ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="text-xs font-medium text-[#8B5CF6] hover:text-[#A78BFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5CF6]"
        >
          {open ? 'Less' : `+${hidden} more`}
        </button>
      ) : null}
    </div>
  );
}

function pickTours(pick: AiPick, info: TennisInfo): TennisTour[] {
  const found = pick.legs
    .filter((l) => l.sport === 'tennis')
    .map((l) => info.events[l.eventKey]?.tour ?? (l.playerId ? info.tours[l.playerId] : undefined));
  return (['ATP', 'WTA'] as const).filter((t) => found.includes(t));
}

/** Mark a pick you have on — kept compact but easy to find. */
function AddedButton({ added, onToggle }: { added: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={added}
      title={added ? 'Highlighted for you. Tap to remove.' : 'Highlight a bet you have on'}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5CF6] ${
        added
          ? 'border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#F1F3F8] hover:bg-[#8B5CF6]/30'
          : 'border-[#2E3950] bg-[#0B101B] text-[#8E98AD] hover:border-[#8B5CF6]/50 hover:text-[#F1F3F8]'
      }`}
    >
      {added ? <Check className="h-3.5 w-3.5 text-[#8B5CF6]" strokeWidth={2.5} /> : <Highlighter className="h-3.5 w-3.5" strokeWidth={2.5} />}
      {added ? 'On' : 'Highlight'}
    </button>
  );
}

function PickCard({
  pick,
  info,
  added,
  onToggleAdded,
  flash = false,
  now,
}: {
  pick: AiPick;
  info: TennisInfo;
  added: boolean;
  /** Missing when the member can't mark picks (signed out, or before the table exists). */
  onToggleAdded?: (pickId: string) => void;
  /** Briefly outlined after a pick alert opens the feed on this card. */
  flash?: boolean;
  now: number;
}) {
  const settled = pick.status !== 'pending';
  const profit = pick.profitUnits ?? 0;
  const isMulti = pick.kind === 'multi';
  const book = getBookmakerInfo(pick.bookmaker).name;
  const legs = pick.legs.map((l) => displayLeg(l, info));
  const single = legs[0];
  const newer = pick.track != null;
  const tours = pickTours(pick, info);

  return (
    <article
      id={`pick-${pick.id}`}
      className={`group relative rounded-lg border bg-[#121927] px-3 py-2.5 transition-colors outline-offset-2 duration-500 sm:px-4 ${
        flash ? 'outline outline-2 outline-[#8B5CF6]' : 'outline outline-2 outline-transparent'
      } ${
        added
          ? 'border-[#8B5CF6]/70 bg-[#8B5CF6]/[0.08]'
          : 'border-[#222B3D] hover:border-[#2E3950] focus-within:border-[#8B5CF6]/40'
      }`}
    >
      {added ? (
        <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-[#8B5CF6]" aria-hidden />
      ) : null}
      <div className="flex flex-col gap-2 md:grid md:grid-cols-[minmax(0,1.6fr)_minmax(7.5rem,0.7fr)_minmax(3.5rem,0.35fr)_minmax(0,1fr)_auto] md:items-center md:gap-3">
        {/* Selection */}
        <div className="min-w-0">
          {!isMulti && single ? (
            <SelectionBlock leg={single} sport={pick.sport} tours={tours} now={now} />
          ) : (
            <MultiSlip legs={legs} sport={pick.sport} tours={tours} now={now} />
          )}
          {newer && pick.writeUp ? (
            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#8E98AD]">{pick.writeUp}</p>
          ) : null}
        </div>

        {/* Odds + book + stake (one row on mobile) */}
        <div className="flex items-end justify-between gap-3 md:contents">
          <div className="flex min-w-0 items-center gap-3 md:flex-col md:items-start md:gap-0.5">
            <div className="flex items-baseline gap-2">
              <span className="text-[22px] font-semibold leading-none tabular-nums tracking-tight text-[#F1F3F8]">
                {pick.price.toFixed(2)}
              </span>
              {newer ? (
                <span className="text-[10px] font-medium text-[#8E98AD]" title={AI_CASH_LABEL}>
                  Newer
                </span>
              ) : null}
            </div>
            <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-[#8E98AD]">
              <BookmakerLogo bookKey={pick.bookmaker} className="h-3.5 w-3.5 shrink-0 rounded-sm object-contain" />
              <span className="truncate">{book}</span>
            </span>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-0.5 md:items-start">
            {settled ? (
              <span
                className={`text-sm font-semibold tabular-nums ${
                  profit > 0 ? 'text-[#4ADE80]' : profit < 0 ? 'text-[#F87171]' : 'text-[#F1F3F8]'
                }`}
              >
                {formatUnits(profit, { showSign: true })}
              </span>
            ) : (
              <span className="text-sm font-semibold tabular-nums text-[#F1F3F8]">{pick.units}u</span>
            )}
            <ResultMark status={pick.status} />
          </div>
        </div>

        {/* Other books */}
        <div className="min-w-0">
          <AltBooks books={pick.altBooks} isMulti={isMulti} />
        </div>

        {/* Meta actions */}
        <div className="flex items-center justify-between gap-2 md:flex-col md:items-end md:justify-center md:gap-1.5">
          <span className="text-[12px] tabular-nums text-[#8E98AD]/80">{fmtPosted(pick.postedAt)}</span>
          {onToggleAdded ? <AddedButton added={added} onToggle={() => onToggleAdded(pick.id)} /> : null}
        </div>
      </div>
    </article>
  );
}

/** Units, ROI and record for the live picks, or for one test arm (admin only) when `track` is set. */
function RecordStrip({ pendingCount, track = null }: { pendingCount: number; track?: string | null }) {
  const [bets, setBets] = useState<OfficialPickBet[]>([]);
  const load = useCallback(async () => {
    try {
      setBets(await fetchAiRecordBets(undefined, track));
    } catch {
      /* keep last good strip; feed error banner covers hard failures */
    }
  }, [track]);

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(`ai-picks-record-strip-${track ?? 'live'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ai_picks' }, () => {
        // Debounce: pending start-time tweaks and settle bursts used to rebuild from a short
        // feed window and make Units jump even when View record stayed correct.
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(), 400);
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [load]);

  const stats = useMemo(() => computePickRecordStats(bets), [bets]);
  const cells: Array<{ label: string; value: string; tone?: number }> = [
    { label: 'Units', value: formatUnits(stats.totalPL, { showSign: true }), tone: stats.totalPL },
    { label: 'ROI', value: `${stats.roi.toFixed(1)}%`, tone: stats.roi },
    { label: 'Record', value: `${stats.wins}-${stats.losses}${stats.voids ? `-${stats.voids}` : ''}` },
    { label: 'Pending', value: String(pendingCount) },
  ];
  return (
    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
      {cells.map((c) => (
        <div key={c.label} className="min-w-0">
          <span className="mr-1.5 text-xs text-[#8E98AD]">{c.label}</span>
          <span
            className={`text-sm font-semibold tabular-nums ${
              c.tone == null || c.tone === 0
                ? 'text-[#F1F3F8]'
                : c.tone > 0
                  ? 'text-[#4ADE80]'
                  : 'text-[#F87171]'
            }`}
          >
            {c.value}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Shown to everyone but the admin until AI picks are made public. */
export function AiPicksLearningPanel() {
  return (
    <div className="flex h-full flex-col items-center justify-center px-4 py-8 text-center">
      <div className="w-full max-w-md rounded-lg border border-[#222B3D] bg-[#121927] p-6">
        <div className="flex items-center justify-center gap-2">
          <img src={AI_PICKS_AVATAR} alt="" className="h-9 w-9 rounded-full object-cover" />
          <span className="text-base font-semibold text-[#F1F3F8]">{AI_PICKS_NAME}</span>
        </div>
        <span className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-[#222B3D] bg-[#0B101B] px-3 py-1 text-xs font-medium text-[#8E98AD]">
          <Loader2 className="h-3 w-3 animate-spin" />
          Learning phase
        </span>
        <h3 className="mt-3 text-lg font-semibold text-[#F1F3F8]">Stattrackr AI is still learning</h3>
        <p className="mt-2 text-sm leading-relaxed text-[#8E98AD]">
          It is posting and grading picks behind the scenes while it learns from every result. Picks will open here once
          it has built a proven track record.
        </p>
        <ul className="mt-4 space-y-2 text-left text-sm text-[#8E98AD]">
          <li className="flex gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8B5CF6]" />
            Scans NBL, NBA and tennis lines across every bookmaker
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8B5CF6]" />
            Only posts when it finds a play worth taking
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8B5CF6]" />
            Grades every pick and learns from the results
          </li>
        </ul>
      </div>
    </div>
  );
}

type Tab = 'pending' | 'resulted';
type SortKey = 'units-desc' | 'units-asc' | 'placed-recent' | 'next-up';

const SORT_OPTIONS: Array<{ id: SortKey; label: string }> = [
  { id: 'units-desc', label: 'Units high to low' },
  { id: 'units-asc', label: 'Units low to high' },
  { id: 'placed-recent', label: 'Placed most recently' },
  { id: 'next-up', label: 'Next up' },
];

/** Resulted picks have already been played, so "Next up" only applies to pending. */
const TAB_SORTS: Record<Tab, { default: SortKey; options: SortKey[] }> = {
  pending: { default: 'next-up', options: ['units-desc', 'units-asc', 'placed-recent', 'next-up'] },
  resulted: { default: 'placed-recent', options: ['units-desc', 'units-asc', 'placed-recent'] },
};

const time = (iso: string | null | undefined): number => {
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? t : 0;
};

/** Earliest leg start — used for "Next up" (closest bet time). */
const nextUpAt = (pick: AiPick): number => {
  const fromFirst = time(pick.firstStartsAt);
  if (fromFirst) return fromFirst;
  const legStarts = pick.legs.map((l) => time(l.startsAt)).filter((t) => t > 0);
  if (legStarts.length) return Math.min(...legStarts);
  return time(pick.postedAt);
};

function sortPicks(picks: AiPick[], sort: SortKey): AiPick[] {
  const list = [...picks];
  switch (sort) {
    case 'units-desc':
      return list.sort((a, b) => b.units - a.units || time(b.postedAt) - time(a.postedAt));
    case 'units-asc':
      return list.sort((a, b) => a.units - b.units || time(b.postedAt) - time(a.postedAt));
    case 'placed-recent':
      return list.sort((a, b) => time(b.postedAt) - time(a.postedAt));
    case 'next-up':
      return list.sort((a, b) => nextUpAt(a) - nextUpAt(b) || time(b.postedAt) - time(a.postedAt));
  }
}

function tabOrder(picks: AiPick[], tab: Tab, sort: SortKey): AiPick[] {
  const filtered =
    tab === 'pending' ? picks.filter((p) => p.status === 'pending') : picks.filter((p) => p.status !== 'pending');
  return sortPicks(filtered, sort);
}

function groupPicksByGameDay(picks: AiPick[], tab: Tab): Array<{ key: string; label: string; picks: AiPick[] }> {
  const map = new Map<string, AiPick[]>();
  for (const pick of picks) {
    const key = gameDayKey(pick);
    const list = map.get(key);
    if (list) list.push(pick);
    else map.set(key, [pick]);
  }
  const keys = [...map.keys()].sort((a, b) => (tab === 'resulted' ? b.localeCompare(a) : a.localeCompare(b)));
  return keys.map((key) => ({
    key,
    label: fmtGameDayLabel(key),
    picks: map.get(key) ?? [],
  }));
}

function PicksSortButton({
  sort,
  options,
  onChange,
}: {
  sort: SortKey;
  options: SortKey[];
  onChange: (next: SortKey) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const active = SORT_OPTIONS.find((o) => o.id === sort)?.label ?? 'Sort';

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#222B3D] bg-transparent px-2.5 py-1 text-xs font-medium text-[#8E98AD] transition-colors hover:border-[#2E3950] hover:text-[#F1F3F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5CF6]"
        title="Sort picks"
      >
        <ArrowUpDown className="h-3.5 w-3.5" />
        <span className="max-w-[9.5rem] truncate">{active}</span>
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1.5 w-52 overflow-hidden rounded-lg border border-[#222B3D] bg-[#121927] text-sm"
        >
          {SORT_OPTIONS.filter((o) => options.includes(o.id)).map((option) => {
            const selected = option.id === sort;
            return (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-white/5 ${
                  selected ? 'font-semibold text-[#8B5CF6]' : 'text-[#F1F3F8]'
                }`}
              >
                {option.label}
                {selected ? <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const RESULTED_PAGE = 10;

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return null;
}

type FeedTrack = 'live' | 'cash';

export function AiPicksFeed() {
  const [viewer] = useChatViewer('AI picks feed');
  const [picks, setPicks] = useState<AiPick[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('pending');
  const [sport, setSport] = useState<string>('all');
  const [feedTrack, setFeedTrack] = useState<FeedTrack>('live');
  const [sorts, setSorts] = useState<Record<Tab, SortKey>>({
    pending: TAB_SORTS.pending.default,
    resulted: TAB_SORTS.resulted.default,
  });
  const sort = sorts[tab];
  // Members always get live; only admin can switch to cash/"Newer model".
  const showCash = viewer.isAdmin && feedTrack === 'cash';
  const now = useNow(1000);

  const load = useCallback(async () => {
    try {
      setPicks(
        await fetchAiPicks({
          track: showCash ? AI_CASH_TRACK : null,
        })
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI picks');
    } finally {
      setLoading(false);
    }
  }, [showCash]);

  // null: the member can't mark picks (signed out, or before migrations/ai_pick_added.sql is run).
  const [addedIds, setAddedIds] = useState<Set<string> | null>(null);
  const loadAdded = useCallback(async () => {
    setAddedIds(await fetchAddedPickIds().catch(() => null));
  }, []);
  useEffect(() => {
    void loadAdded();
    // Marked on another device (phone after an alert, then the PC).
    const onFocus = () => void loadAdded();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadAdded]);
  const addedRef = useRef(addedIds);
  useEffect(() => {
    addedRef.current = addedIds;
  }, [addedIds]);
  const toggleAdded = useCallback((pickId: string) => {
    if (!addedRef.current) return;
    const next = !addedRef.current.has(pickId);
    const mark = (on: boolean) =>
      setAddedIds((prev) => {
        if (!prev) return prev;
        const updated = new Set(prev);
        if (on) updated.add(pickId);
        else updated.delete(pickId);
        return updated;
      });
    mark(next);
    setPickAdded(pickId, next).catch(() => mark(!next));
  }, []);

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel('ai-picks-feed')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ai_picks' }, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(), 400);
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [load]);

  const [tennisInfo, setTennisInfo] = useState<TennisInfo>({ tours: {}, events: {} });
  const tennisQuery = useMemo(() => {
    const legs = picks.flatMap((p) => p.legs).filter((l) => l.sport === 'tennis');
    if (!legs.length) return '';
    const ids = [...new Set(legs.map((l) => l.playerId).filter(Boolean))].sort().join(',');
    const events = [...new Set(legs.map((l) => `${l.eventKey}@${l.startsAt.slice(0, 10)}`))].sort().join(',');
    return `ids=${encodeURIComponent(ids)}&events=${encodeURIComponent(events)}`;
  }, [picks]);
  useEffect(() => {
    if (!tennisQuery) return;
    let cancelled = false;
    fetch(`/api/ai-picks/tennis-players?${tennisQuery}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: Partial<TennisInfo> | null) => {
        if (!cancelled && body) setTennisInfo({ tours: body.tours ?? {}, events: body.events ?? {} });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tennisQuery]);

  const sports = useMemo(() => [...new Set(picks.map((p) => p.sport))].sort(), [picks]);
  const inSport = useMemo(() => picks.filter((p) => sport === 'all' || p.sport === sport), [picks, sport]);
  const pendingCount = inSport.filter((p) => p.status === 'pending').length;
  const resultedCount = inSport.length - pendingCount;
  const ordered = useMemo(() => tabOrder(inSport, tab, sort), [inSport, tab, sort]);
  const [resultedLimit, setResultedLimit] = useState(RESULTED_PAGE);
  const shown = tab === 'resulted' ? ordered.slice(0, resultedLimit) : ordered;
  const hiddenCount = ordered.length - shown.length;
  const dayGroups = useMemo(() => groupPicksByGameDay(shown, tab), [shown, tab]);

  const topRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (loading) return;
    const container = scrollParent(topRef.current);
    if (container) container.scrollTop = 0;
  }, [tab, sport, sort, loading]);

  // A pick alert opens /picks?pick=<id>: show that pick's tab, scroll to it and outline it briefly.
  const [focusId, setFocusId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('pick')
  );
  const [scrollToId, setScrollToId] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId || loading) return;
    const target = picks.find((p) => p.id === focusId);
    setFocusId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('pick');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    if (!target) return;
    setSport('all');
    setTab(target.status === 'pending' ? 'pending' : 'resulted');
    setResultedLimit(Math.max(RESULTED_PAGE, picks.length));
    setScrollToId(target.id);
  }, [focusId, loading, picks]);
  useEffect(() => {
    if (!scrollToId) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(`pick-${scrollToId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setFlashId(scrollToId);
      setScrollToId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollToId]);
  useEffect(() => {
    if (!flashId) return;
    const timer = setTimeout(() => setFlashId(null), 2500);
    return () => clearTimeout(timer);
  }, [flashId]);

  if (loading) {
    return <AiPicksFeedSkeleton />;
  }

  if (error) {
    return (
      <div className="rounded-lg border border-[#F87171]/40 bg-[#F87171]/10 px-4 py-3 text-sm text-[#F87171]">
        {error}
      </div>
    );
  }

  const tabs: Array<{ id: Tab; label: string; count: number }> = [
    { id: 'pending', label: 'Pending', count: pendingCount },
    { id: 'resulted', label: 'Resulted', count: resultedCount },
  ];

  const sportChip = (active: boolean) =>
    `inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5CF6] ${
      active ? 'bg-[#8B5CF6]/15 text-[#F1F3F8]' : 'text-[#8E98AD] hover:bg-white/5 hover:text-[#F1F3F8]'
    }`;

  return (
    <div ref={topRef} className="flex min-h-full flex-col gap-2 text-[#F1F3F8]">
      <div className="-mx-5 -mt-4 space-y-3 border-b border-[#222B3D] bg-[#0B101B]/95 px-5 pb-3 pt-4 backdrop-blur relative z-10 sm:sticky sm:-top-4">
        <RecordStrip
          key={showCash ? AI_CASH_TRACK : 'live'}
          pendingCount={pendingCount}
          track={showCash ? AI_CASH_TRACK : null}
        />

        {viewer.isAdmin ? (
          <div
            role="tablist"
            aria-label="Model track"
            className="inline-flex rounded-lg border border-[#222B3D] bg-[#121927] p-0.5"
          >
            {(
              [
                { id: 'live' as const, label: 'Live' },
                { id: 'cash' as const, label: 'Newer model' },
              ] as const
            ).map((t) => {
              const active = feedTrack === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    // Re-clicking the active track used to set loading without a refetch → forever skeleton.
                    if (feedTrack === t.id) return;
                    setFeedTrack(t.id);
                    setLoading(true);
                    setResultedLimit(RESULTED_PAGE);
                  }}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5CF6] ${
                    active ? 'bg-[#8B5CF6]/20 text-[#F1F3F8]' : 'text-[#8E98AD] hover:text-[#F1F3F8]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between lg:gap-4">
          <div role="tablist" aria-label="Picks" className="flex items-end gap-4 border-b border-[#222B3D]">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(t.id);
                    setResultedLimit(RESULTED_PAGE);
                  }}
                  className={`-mb-px border-b-2 pb-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5CF6] ${
                    active
                      ? 'border-[#8B5CF6] text-[#F1F3F8]'
                      : 'border-transparent text-[#8E98AD] hover:text-[#F1F3F8]'
                  }`}
                >
                  {t.label}
                  <span className={`ml-1.5 tabular-nums ${active ? 'text-[#8B5CF6]' : 'text-[#8E98AD]'}`}>{t.count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {sports.length > 1 ? (
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {['all', ...sports].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setSport(s);
                      setResultedLimit(RESULTED_PAGE);
                    }}
                    className={sportChip(sport === s)}
                  >
                    {s !== 'all' && <SportLogo sport={s} tours={s === 'tennis' ? ['ATP', 'WTA'] : []} className="h-5 w-5" />}
                    {s === 'all' ? 'All sports' : SPORT_LABELS[s] ?? s}
                  </button>
                ))}
              </div>
            ) : null}
            <PicksSortButton
              sort={sort}
              options={TAB_SORTS[tab].options}
              onChange={(next) => {
                setSorts((prev) => ({ ...prev, [tab]: next }));
                setResultedLimit(RESULTED_PAGE);
              }}
            />
          </div>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#222B3D] px-6 py-12 text-center">
          <p className="text-base font-semibold text-[#F1F3F8]">No picks</p>
          <p className="mt-2 max-w-sm text-sm text-[#8E98AD]">
            {picks.length === 0
              ? showCash
                ? 'No cash picks yet. It posts the best NBA soft-price props (market EV ≥ 3%), at most 2 per game — day size follows the slate. Only you can see them.'
                : 'No picks yet. Stattrackr AI watches NBL, NBA and tennis lines through the day and only posts when it finds a play worth taking.'
              : tab === 'pending'
                ? 'No pending picks right now. New plays show up here as soon as they are posted.'
                : 'No resulted picks yet.'}
          </p>
        </div>
      ) : (
        <>
          {dayGroups.map((group) => (
            <section key={group.key} className="space-y-1.5">
              <h3 className="px-1 py-1.5 text-xs font-medium text-[#8E98AD]">
                {group.label}
                <span className="ml-1.5 tabular-nums text-[#8E98AD]/70">{group.picks.length}</span>
              </h3>
              <div className="space-y-1.5">
                {group.picks.map((pick) => (
                  <PickCard
                    key={pick.id}
                    pick={pick}
                    info={tennisInfo}
                    added={addedIds?.has(pick.id) ?? false}
                    onToggleAdded={addedIds ? toggleAdded : undefined}
                    flash={flashId === pick.id}
                    now={now}
                  />
                ))}
              </div>
            </section>
          ))}
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setResultedLimit((n) => n + RESULTED_PAGE)}
              className="mx-auto rounded-lg border border-[#222B3D] px-4 py-2 text-sm font-medium text-[#8E98AD] transition-colors hover:border-[#2E3950] hover:text-[#F1F3F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5CF6]"
            >
              Show {Math.min(RESULTED_PAGE, hiddenCount)} more
              <span className="ml-1.5 font-normal text-[#8E98AD]/70">({hiddenCount} left)</span>
            </button>
          )}
        </>
      )}

      <PicksDisclaimer />
    </div>
  );
}

function PicksDisclaimer() {
  const link = 'font-medium text-[#8E98AD] underline underline-offset-2 hover:text-[#F1F3F8]';
  return (
    <p className="mt-auto border-t border-[#222B3D] pt-4 text-center text-xs leading-relaxed text-[#8E98AD]">
      Stattrackr AI picks are generated automatically from statistical models and are provided for information and
      entertainment only. They are not financial or betting advice, and past results do not guarantee future results. You
      must be 18+ to bet. Only bet what you can afford to lose. If gambling is causing you harm, call Gambling Help Online on{' '}
      <a href="tel:1800858858" className={link}>
        1800 858 858
      </a>{' '}
      or visit{' '}
      <a href="https://www.gamblinghelponline.org.au" target="_blank" rel="noopener noreferrer" className={link}>
        gamblinghelponline.org.au
      </a>
      .
    </p>
  );
}

export default AiPicksFeed;
