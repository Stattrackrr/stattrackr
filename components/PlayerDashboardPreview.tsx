'use client';

import { useState } from 'react';
import { Lock } from 'lucide-react';
import type { BoardTopProp } from '@/lib/boardPreview/types';

/**
 * A phone-sized preview of the player dashboard for today's top prop: last 10 games
 * against the line, hit rates and opponent rank. One tab per sport they picked.
 */

const SPORT_LABEL: Record<string, string> = {
  nba: 'NBA',
  nbl: 'NBL',
  afl: 'AFL',
  soccer: 'Soccer',
  atp: 'ATP',
  wta: 'WTA',
};

export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
}

export function formatPrice(price: number | null): string {
  return price == null ? '—' : `$${price.toFixed(2)}`;
}

function shortOpponent(name: string): string {
  const clean = name.trim();
  if (clean.length <= 4) return clean.toUpperCase();
  const words = clean.split(/\s+/);
  // Tennis: surname. Teams: first word, trimmed.
  const word = words.length > 1 ? words[words.length - 1] : words[0];
  return word.slice(0, 3).toUpperCase();
}

function formatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function RecentGamesChart({ prop }: { prop: BoardTopProp }) {
  const games = prop.games;
  const max = Math.max(prop.line * 1.6, ...games.map((g) => g.value), 1);
  const linePct = Math.min(100, (prop.line / max) * 100);
  return (
    <div className="relative mt-2 h-28 px-1" role="img" aria-label={`Last ${games.length} games against the ${prop.line} line`}>
      <div className="absolute inset-x-1 bottom-4 top-3">
        <div
          className="absolute inset-x-0 z-10 border-t border-dashed border-white/70"
          style={{ bottom: `${linePct}%` }}
          aria-hidden
        >
          <span className="absolute -top-3.5 right-0 rounded bg-[#050d1a]/80 px-1 text-[9px] font-semibold text-white/80">
            {prop.line}
          </span>
        </div>
        <div className="flex h-full items-end gap-[3px]">
          {games.map((game, index) => {
            const over = game.value > prop.line;
            return (
              <div key={index} className="flex h-full min-w-0 flex-1 flex-col justify-end" data-over={over}>
                <span className="mb-0.5 text-center text-[9px] font-semibold tabular-nums text-white/90">
                  {formatValue(game.value)}
                </span>
                <div
                  className={`w-full rounded-t-[3px] ${over ? 'bg-emerald-500' : 'bg-rose-500'}`}
                  style={{ height: `${Math.max(3, (game.value / max) * 100)}%` }}
                />
              </div>
            );
          })}
        </div>
      </div>
      <div className="absolute inset-x-1 bottom-0 flex gap-[3px]" aria-hidden>
        {games.map((game, index) => (
          <span key={index} className="min-w-0 flex-1 truncate text-center text-[8px] text-gray-500">
            {shortOpponent(game.opponent)}
          </span>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="rounded-lg bg-white/[0.04] px-2 py-1.5 text-center">
      <p className="text-[8px] font-semibold uppercase tracking-[0.12em] text-gray-500">{label}</p>
      <p
        className={`mt-0.5 text-[12px] font-semibold tabular-nums ${
          tone === 'good' ? 'text-emerald-400' : tone === 'bad' ? 'text-rose-300' : 'text-white'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function hitTone(rate: { hits: number; total: number } | null): 'good' | 'bad' | undefined {
  if (!rate || !rate.total) return undefined;
  return rate.hits / rate.total >= 0.6 ? 'good' : rate.hits / rate.total < 0.4 ? 'bad' : undefined;
}

export function DashboardScreen({ prop }: { prop: BoardTopProp }) {
  const l10 = prop.last10;
  const l5 = prop.last5;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5">
        {prop.headshotUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={prop.headshotUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-10 w-10 shrink-0 rounded-full bg-white/10 object-cover object-top"
          />
        ) : (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-sm font-semibold">
            {prop.playerName.charAt(0)}
          </div>
        )}
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold text-white">{prop.playerName}</p>
          <p className="truncate text-[10px] text-gray-400">
            {SPORT_LABEL[prop.sport]} · {prop.team ? `${prop.team} ` : ''}vs {prop.opponent}
          </p>
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-between rounded-lg border border-purple-400/30 bg-purple-500/10 px-2.5 py-1.5">
        <p className="text-[11px] font-semibold text-white">
          Over {prop.line} {prop.market}
        </p>
        <p className="text-[11px] font-semibold tabular-nums text-purple-200">
          {formatPrice(prop.overPrice)}
          {prop.bookmaker ? <span className="ml-1 font-normal capitalize text-gray-400">{prop.bookmaker}</span> : null}
        </p>
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1">
        <Stat label="L10" value={l10 ? `${l10.hits}/${l10.total}` : '—'} tone={hitTone(l10)} />
        <Stat label="L5" value={l5 ? `${l5.hits}/${l5.total}` : '—'} tone={hitTone(l5)} />
        <Stat label="Avg" value={prop.last10Avg != null ? formatValue(Math.round(prop.last10Avg * 10) / 10) : '—'} />
        <Stat label="Opp" value={prop.opponentRank ? ordinal(prop.opponentRank) : '—'} />
      </div>

      {prop.games.length ? (
        <>
          <p className="mt-2.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-gray-500">
            Last {prop.games.length} games
          </p>
          <RecentGamesChart prop={prop} />
        </>
      ) : null}

      <div className="relative mt-2.5 flex-1 overflow-hidden rounded-lg bg-white/[0.04] px-2.5 py-2">
        <div className="select-none space-y-1.5 blur-[3px]" aria-hidden>
          <p className="text-[10px] text-gray-300">Head to head · 4/5 over</p>
          <p className="text-[10px] text-gray-300">Home / away split · +2.1</p>
          <p className="text-[10px] text-gray-300">Model edge · +6.4%</p>
        </div>
        <div className="absolute inset-0 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-purple-200">
          <Lock className="h-3 w-3" aria-hidden />
          H2H, splits and model edge with Pro
        </div>
      </div>
    </div>
  );
}

export default function PlayerDashboardPreview({
  props,
  loading,
  className = '',
}: {
  props: BoardTopProp[];
  loading?: boolean;
  className?: string;
}) {
  const [active, setActive] = useState(0);
  const current = props[Math.min(active, props.length - 1)];
  if (!loading && !current) return null;

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-white">Top prop dashboard</p>
        {props.length > 1 ? (
          <div className="flex gap-1" role="tablist" aria-label="Sport">
            {props.map((prop, index) => (
              <button
                key={prop.sport}
                type="button"
                role="tab"
                aria-selected={index === active}
                onClick={() => setActive(index)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  index === active ? 'bg-purple-600 text-white' : 'bg-white/5 text-gray-400 hover:text-white'
                }`}
              >
                {SPORT_LABEL[prop.sport]}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* The "small screen": a phone frame around the dashboard. */}
      <div className="mx-auto mt-3 w-full max-w-[300px] rounded-[2rem] border border-white/15 bg-[#02060d] p-2 shadow-[0_30px_70px_-30px_rgba(147,51,234,0.55)]">
        <div className="relative overflow-hidden rounded-[1.6rem] bg-[#071422] px-3 pb-3 pt-5">
          <div aria-hidden className="absolute left-1/2 top-1.5 h-1.5 w-14 -translate-x-1/2 rounded-full bg-white/10" />
          {loading || !current ? (
            <div className="h-[22rem] animate-pulse space-y-3" aria-label="Loading today's top prop">
              <div className="h-10 w-2/3 rounded-lg bg-white/[0.06]" />
              <div className="h-7 rounded-lg bg-white/[0.06]" />
              <div className="h-10 rounded-lg bg-white/[0.06]" />
              <div className="h-28 rounded-lg bg-white/[0.06]" />
            </div>
          ) : (
            <DashboardScreen prop={current} />
          )}
        </div>
      </div>
      {current ? (
        <p className="mt-2 text-center text-[11px] text-gray-500">
          {current.upcoming ? "Today's top-ranked prop" : 'Top-ranked prop from the latest games'} · real data
        </p>
      ) : null}
    </div>
  );
}
