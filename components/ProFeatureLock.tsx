'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Check, Lock } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { type BillingCycle } from '@/lib/stripe';
import type { FreePlayerPick } from '@/lib/freePlayers';
import {
  clearEntryIntent,
  createProCheckoutSession,
  startProCheckout,
  type EntryBillingCycle,
} from '@/lib/entryIntent';
import { trackMetaEvent } from '@/lib/metaPixel';

const PLANS: { cycle: BillingCycle; label: string; price: string; cadence: string; note: string }[] = [
  { cycle: 'monthly', label: 'Monthly', price: '$20', cadence: '/month', note: 'Billed monthly' },
  { cycle: 'semiannual', label: '6 Months', price: '$100', cadence: '/6 months', note: 'Save 17%' },
  { cycle: 'annual', label: 'Annual', price: '$180', cadence: '/year', note: 'Save 25%' },
];

const INCLUDED = [
  'Full props board for every sport',
  'Shot charts, advanced averages, and play types',
  'Prediction model, DVP, and similar players',
];

const upgradeListeners = new Set<() => void>();

/** Opens the shared upgrade prompt. Used by locked tabs and greyed panels. */
export function openProUpgrade() {
  const open = upgradeListeners.values().next().value;
  open?.();
}

/** Small lock chip used on locked tabs. */
export function ProLockMark() {
  return (
    <span className="ml-1.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-purple-400 to-indigo-600 text-white shadow-sm shadow-purple-900/40 ring-1 ring-white/25">
      <Lock className="h-3 w-3" strokeWidth={2.4} aria-hidden />
    </span>
  );
}

/** Mount once per dashboard so every lock can open the same prompt. */
export function ProUpgradeHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const open = () => setOpen(true);
    upgradeListeners.add(open);
    return () => {
      upgradeListeners.delete(open);
    };
  }, []);
  if (!open) return null;
  return <UpgradePrompt onClose={() => setOpen(false)} />;
}

/**
 * Free accounts get one player per sport. Blocks the dashboard while a free account has any
 * other player open; the way out is their free player, the props page, an alternate view, or Pro.
 */
export function FreePlayerLimitPrompt({
  locked,
  playerName,
  sportLabel,
  freePicks,
  alternateAction,
}: {
  locked: boolean;
  playerName: string | null | undefined;
  sportLabel: string;
  freePicks: FreePlayerPick[];
  alternateAction?: { label: string; onClick: () => void };
}) {
  const router = useRouter();
  const [upgrading, setUpgrading] = useState(false);
  useEffect(() => {
    if (!locked) setUpgrading(false);
  }, [locked]);
  if (!locked) return null;
  if (upgrading) return <UpgradePrompt onClose={() => setUpgrading(false)} />;

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="free-player-limit-title"
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0c1730] p-5 text-white shadow-2xl shadow-black/50"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-purple-300">Free account</p>
            <h2 id="free-player-limit-title" className="mt-1 text-xl font-bold">
              1 free {sportLabel} player
            </h2>
          </div>
          <button
            type="button"
            onClick={() => router.push('/props?sport=all')}
            className="rounded-lg px-2 py-1 text-sm text-gray-400 hover:bg-white/10 hover:text-white"
          >
            Back to props
          </button>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-gray-300">
          {freePicks.length
            ? `Free accounts get every stat for the top ${sportLabel} prop on the props page. ${playerName || 'This player'} is a Pro player.`
            : `Free accounts get every stat for the top ${sportLabel} prop on the props page. Open the props page to get yours.`}
        </p>
        <div className="mt-4 space-y-2">
          {freePicks.map((pick) => (
            <button
              key={`${pick.sport}:${pick.name}`}
              type="button"
              onClick={() => router.push(pick.href)}
              className="flex w-full items-center justify-between rounded-lg border border-purple-500/40 bg-purple-600/10 px-3 py-2.5 text-left text-sm font-semibold text-white hover:bg-purple-600/20"
            >
              <span>View {pick.name}</span>
              <span className="text-xs font-medium uppercase text-purple-300">Free</span>
            </button>
          ))}
          {!freePicks.length ? (
            <button
              type="button"
              onClick={() => router.push('/props?sport=all')}
              className="w-full rounded-lg border border-purple-500/40 bg-purple-600/10 px-3 py-2.5 text-sm font-semibold text-white hover:bg-purple-600/20"
            >
              Go to props
            </button>
          ) : null}
          {alternateAction ? (
            <button
              type="button"
              onClick={alternateAction.onClick}
              className="w-full rounded-lg border border-white/10 px-3 py-2.5 text-sm font-semibold text-gray-200 hover:bg-white/10"
            >
              {alternateAction.label}
            </button>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => setUpgrading(true)}
          className="mt-4 w-full rounded-lg bg-purple-600 py-3 text-sm font-semibold text-white transition-colors hover:bg-purple-700"
        >
          Upgrade to Pro for every player
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** Greyed preview. Figures inside should already read TBD for free accounts. */
export function ProFeatureLock({
  locked,
  children,
}: {
  locked: boolean;
  children: React.ReactNode;
}) {
  if (!locked) return <>{children}</>;
  return <LockedFeature>{children}</LockedFeature>;
}

function LockedFeature({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-lg">
      <div className="pointer-events-none select-none grayscale opacity-80">{children}</div>
      <button
        type="button"
        onClick={openProUpgrade}
        aria-label="Upgrade to Pro"
        className="absolute inset-0 flex cursor-pointer items-center justify-center"
      >
        <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-[#0c1730]/90 px-4 py-2 text-sm font-semibold text-white shadow-lg">
          <Lock className="h-4 w-4" strokeWidth={2.4} aria-hidden />
          Pro
        </span>
      </button>
    </div>
  );
}

const CHECKOUT_VALUES: Record<EntryBillingCycle, number> = {
  monthly: 20,
  semiannual: 100,
  annual: 180,
};

function UpgradePrompt({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prefetchedUrl, setPrefetchedUrl] = useState<string | null>(null);
  const selected = PLANS.find((plan) => plan.cycle === cycle) ?? PLANS[0];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Warm Stripe Checkout while the user picks a plan so Subscribe redirects immediately.
  useEffect(() => {
    let cancelled = false;
    setPrefetchedUrl(null);

    (async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session || cancelled) return;

        const result = await createProCheckoutSession(session.access_token, cycle);
        if (cancelled) return;
        if ('alreadySubscribed' in result && result.alreadySubscribed) {
          router.replace('/props?sport=all');
          return;
        }
        if ('url' in result) setPrefetchedUrl(result.url);
      } catch {
        // Prefetch is best-effort; click path still creates a session.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [cycle, router]);

  const startTrial = async () => {
    setError(null);
    setLoading(true);
    try {
      if (prefetchedUrl) {
        trackMetaEvent('InitiateCheckout', {
          currency: 'AUD',
          value: CHECKOUT_VALUES[cycle],
          content_name: 'Pro',
          billing_cycle: cycle,
        });
        clearEntryIntent();
        window.location.href = prefetchedUrl;
        return;
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        router.replace('/home');
        return;
      }

      // Shared path also fires Meta InitiateCheckout before redirecting to Stripe.
      await startProCheckout(session.access_token, cycle);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start checkout. Please try again.');
      setLoading(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="upgrade-pro-title"
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0c1730] p-5 text-white shadow-2xl shadow-black/50"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-purple-300">Pro feature</p>
            <h2 id="upgrade-pro-title" className="mt-1 text-xl font-bold">
              This is a Pro feature
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-sm text-gray-400 hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            Close
          </button>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-gray-300">
          Upgrade to Pro to unlock this.
        </p>
        <ul className="mt-4 space-y-2">
          {INCLUDED.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm text-gray-200">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-purple-400" strokeWidth={2.4} aria-hidden />
              {item}
            </li>
          ))}
        </ul>
        <div className="mt-5 grid grid-cols-3 gap-2">
          {PLANS.map((plan) => {
            const active = plan.cycle === cycle;
            return (
              <button
                key={plan.cycle}
                type="button"
                onClick={() => setCycle(plan.cycle)}
                className={`rounded-xl border px-2 py-2.5 text-center transition-colors ${
                  active
                    ? 'border-purple-500 bg-purple-600/20 text-white'
                    : 'border-white/10 bg-white/[0.03] text-gray-300 hover:border-white/25'
                }`}
              >
                <span className="block text-[11px] font-medium text-gray-400">{plan.label}</span>
                <span className="mt-0.5 block text-sm font-bold">{plan.price}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-center text-xs text-gray-400">
          {selected.price} AUD {selected.cadence} · {selected.note}
        </p>
        {error ? <p className="mt-3 text-center text-sm text-rose-300">{error}</p> : null}
        <button
          type="button"
          onClick={() => void startTrial()}
          disabled={loading}
          className="mt-4 w-full rounded-lg bg-purple-600 py-3 text-sm font-semibold text-white transition-colors hover:bg-purple-700 disabled:cursor-wait disabled:opacity-70"
        >
          {loading ? 'Starting checkout…' : 'Upgrade to Pro'}
        </button>
      </div>
    </div>,
    document.body,
  );
}
