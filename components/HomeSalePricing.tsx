'use client';

import { CheckCircle2 } from 'lucide-react';
import { CHRISTMAS_SALE, isChristmasSaleActive } from '@/lib/christmasSale';

export type HomeBillingCycle = 'monthly' | 'semiannual' | 'annual';

const CYCLE_META: Record<
  HomeBillingCycle,
  { period: string; wasKey: keyof typeof CHRISTMAS_SALE.was; nowKey: keyof typeof CHRISTMAS_SALE.now; fallbackNote: string }
> = {
  monthly: { period: '/month', wasKey: 'monthly', nowKey: 'monthly', fallbackNote: 'Billed monthly' },
  semiannual: { period: '/6 months', wasKey: 'semiannual', nowKey: 'semiannual', fallbackNote: 'Save 17%' },
  annual: { period: '/year', wasKey: 'annual', nowKey: 'annual', fallbackNote: 'Save 25%' },
};

export function HomePricingSectionIntro() {
  if (!isChristmasSaleActive()) {
    return <p className="mx-auto max-w-2xl text-lg text-gray-400">Pick the billing cycle that suits you.</p>;
  }
  return (
    <p className="mx-auto max-w-2xl text-lg text-gray-400">
      <span className="block text-sm font-semibold uppercase tracking-[0.2em] text-red-300">
        Christmas plan {CHRISTMAS_SALE.percentOff}% off
      </span>
      <span className="mt-3 block">
        Same Pro access. Research dashboards and the Tools board included. Countdown is in the banner above.
      </span>
    </p>
  );
}

export function HomeProPricingCard({
  cycle,
  features,
  active,
  hiddenOnMobileWhenInactive,
  onSelect,
  cta = 'Subscribe',
  loading = false,
  disabled = false,
}: {
  cycle: HomeBillingCycle;
  features: string[];
  active: boolean;
  hiddenOnMobileWhenInactive?: boolean;
  onSelect: () => void;
  cta?: string;
  loading?: boolean;
  disabled?: boolean;
}) {
  const sale = isChristmasSaleActive();
  const meta = CYCLE_META[cycle];
  const was = CHRISTMAS_SALE.was[meta.wasKey];
  const now = CHRISTMAS_SALE.now[meta.nowKey];
  const saved = was - now;

  const hide = hiddenOnMobileWhenInactive && !active ? 'hidden md:block' : '';
  const border = sale
    ? active
      ? 'border-red-500/55'
      : 'border-white/10'
    : active
      ? 'border-purple-600 shadow-2xl shadow-purple-600/20'
      : 'border-gray-800';

  const saleHighlights = [
    'Research dashboards included',
    'Tools board included: arb, EV, middles, bonus flips',
  ];
  const listFeatures = sale
    ? features.filter((feature) => !/tools board/i.test(feature) && !/research dashboards/i.test(feature))
    : features;

  return (
    <div className={`relative overflow-hidden rounded-xl border-2 bg-[#050d1a] ${border} ${hide}`}>
      {sale ? <div className="h-1.5 w-full bg-red-600" aria-hidden /> : null}
      <div className="p-8">
        <div className="mb-6">
          <div className="flex items-baseline justify-between gap-3">
            <div>
              <h3 className="text-2xl font-bold">{sale ? 'Christmas Plan' : 'Pro'}</h3>
              {sale ? <p className="mt-0.5 text-sm text-white/45">Full Pro access</p> : null}
            </div>
            {sale ? (
              <span className="text-sm font-bold tabular-nums tracking-tight text-red-300">
                {CHRISTMAS_SALE.percentOff}% off
              </span>
            ) : null}
          </div>

          {sale ? (
            <div className="mt-5">
              <p className="text-2xl font-medium text-white/30 line-through decoration-white/25">
                ${was.toFixed(0)}
              </p>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-5xl font-bold tracking-tight">${now.toFixed(2)}</span>
                <span className="text-sm font-medium text-gray-400">AUD</span>
                <span className="text-gray-400">{meta.period}</span>
              </div>
              <p className="mt-3 text-sm font-medium text-red-200/90">Save ${saved.toFixed(0)} on this plan</p>
            </div>
          ) : (
            <div className="mt-4">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-4xl font-bold">${now.toFixed(2)}</span>
                <span className="text-sm font-medium text-gray-400">AUD</span>
                <span className="text-gray-400">{meta.period}</span>
              </div>
              <p
                className={`mt-2 text-xs ${
                  cycle === 'monthly' ? 'text-gray-500' : 'text-emerald-400'
                }`}
              >
                {meta.fallbackNote}
              </p>
            </div>
          )}
        </div>

        {sale ? (
          <ul className="mb-5 space-y-2.5 border-b border-white/10 pb-5">
            {saleHighlights.map((item) => (
              <li key={item} className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-300" />
                <span className="text-sm font-semibold text-white">{item}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <ul className="mb-8 space-y-3">
          {listFeatures.map((feature) => (
            <li key={feature} className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0 text-green-400" />
              <span className="whitespace-pre-line text-sm text-gray-300">{feature}</span>
            </li>
          ))}
        </ul>

        <button
          type="button"
          onClick={onSelect}
          disabled={disabled || loading}
          aria-busy={loading}
          className={`inline-flex w-full items-center justify-center gap-2 rounded-lg py-3 font-semibold text-white transition-colors disabled:cursor-wait disabled:opacity-80 ${
            sale ? 'bg-red-600 hover:bg-red-500' : 'bg-purple-600 hover:bg-purple-700'
          }`}
        >
          {loading ? (
            <>
              <span
                className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white"
                aria-hidden
              />
              Taking you to Stripe…
            </>
          ) : (
            cta
          )}
        </button>
      </div>
    </div>
  );
}
