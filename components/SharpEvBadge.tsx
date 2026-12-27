'use client';

import { Fragment } from 'react';
import type { SharpEv, SharpEvMarket } from '@/lib/sharpEv';

/** EV that fills half the bar; anything further just stays full. */
const FULL_BAR_EV = 0.15;

function look(ev: number): { text: string; pill: string; fill: string } {
  const rounded = Math.round(ev * 1000) / 10;
  if (rounded > 0)
    return { text: `+${rounded.toFixed(1)}%`, pill: 'bg-green-500/15 text-green-600 dark:text-green-400', fill: 'bg-green-500' };
  if (rounded < 0)
    return { text: `−${Math.abs(rounded).toFixed(1)}%`, pill: 'bg-red-500/15 text-red-600 dark:text-red-400', fill: 'bg-red-500' };
  return { text: '0.0%', pill: 'bg-gray-500/15 text-gray-600 dark:text-gray-300', fill: 'bg-gray-400' };
}

/** Zero in the middle: value to the right in green, against you to the left in red. */
function EvBar({ ev, fill, className }: { ev: number; fill: string; className: string }) {
  const width = `${Math.max(4, Math.min(1, Math.abs(ev) / FULL_BAR_EV) * 50)}%`;
  return (
    <span aria-hidden className={`relative block h-1.5 flex-shrink-0 rounded-full bg-gray-200 dark:bg-gray-700/70 ${className}`}>
      <span
        className={`absolute inset-y-0 ${ev < 0 ? 'rounded-l-full' : 'rounded-r-full'} ${fill}`}
        style={ev < 0 ? { right: '50%', width } : { left: '50%', width }}
      />
      <span className="absolute -inset-y-0.5 left-1/2 w-px -translate-x-1/2 bg-gray-400 dark:bg-gray-300" />
    </span>
  );
}

const signed = (line: number) => (line > 0 ? `+${line}` : String(line === 0 ? 0 : line));

function sideLabels(market: SharpEvMarket, line: number | null, home: string, away: string): [string, string] {
  if (market === 'h2h' || line == null) return [home, away];
  if (market === 'spread') return [`${home} ${signed(line)}`, `${away} ${signed(-line)}`];
  return [`Over ${line}`, `Under ${line}`];
}

/** Dashboard header: the average Australian price against the sharp price. Renders nothing without one. */
export function SharpEvBadge({
  result,
  market,
  home = 'Home',
  away = 'Away',
  awayFirst = false,
  inline = false,
}: {
  result: SharpEv | null;
  market: SharpEvMarket | null;
  home?: string;
  away?: string;
  /** Team dashboards list the selected team first. */
  awayFirst?: boolean;
  /** Phones: one slim strip along the bottom of the header, so the player's name keeps its width. */
  inline?: boolean;
}) {
  if (!result || !market) return null;
  const labels = sideLabels(market, result.line, home || 'Home', away || 'Away');
  const rows = result.sides.map((side, i) => ({ ...side, label: labels[i]! }));
  if (awayFirst && market !== 'total') rows.reverse();
  const sharp = result.sharp.join(' & ');
  const title = [
    `Average of ${result.books} Australian books compared with ${sharp}'s fair price (margin removed).`,
    ...rows.map((r) => `${r.label}: average ${r.avgOdds.toFixed(2)}, fair ${r.fairOdds.toFixed(2)}`),
  ].join('\n');
  const heading = (
    <span className="whitespace-nowrap text-[10px] font-medium text-gray-500 dark:text-gray-400">Avg EV vs sharp</span>
  );
  if (inline) {
    return (
      <div
        data-testid="sharp-ev"
        title={title}
        className="order-last mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-t border-gray-200 pt-2 dark:border-gray-700/60"
      >
        {heading}
        <div className="flex min-w-0 max-w-full items-center gap-1.5">
          {rows.map((row) => {
            const { text, pill } = look(row.ev);
            return (
              <span key={row.label} className={`flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] leading-none ${pill}`}>
                <span className="truncate font-medium text-gray-700 dark:text-gray-200">
                  {row.label.replace(/^Over /, 'O ').replace(/^Under /, 'U ')}
                </span>
                <span className="flex-shrink-0 font-semibold tabular-nums">{text}</span>
              </span>
            );
          })}
        </div>
      </div>
    );
  }
  return (
    <div
      data-testid="sharp-ev"
      title={title}
      className="w-fit flex-shrink-0 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-[#0a1929]"
    >
      <div className="mb-1.5 leading-none">{heading}</div>
      <div className="grid grid-cols-[auto_auto_auto] items-center gap-x-2.5 gap-y-1.5">
        {rows.map((row) => {
          const { text, pill, fill } = look(row.ev);
          return (
            <Fragment key={row.label}>
              <span className="max-w-[84px] truncate text-xs font-medium text-gray-700 dark:text-gray-200">{row.label}</span>
              <EvBar ev={row.ev} fill={fill} className="w-12 xl:w-16" />
              <span className={`rounded-md px-1.5 py-0.5 text-center text-xs font-semibold leading-none tabular-nums ${pill}`}>{text}</span>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
