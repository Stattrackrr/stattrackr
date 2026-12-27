"use client";

import { useEffect, useState } from "react";
import { StatTrackrLogo } from "@/components/StatTrackrLogo";

/**
 * Shared boot / loading screen — brand logo, name and progress bar.
 */
export function StatTrackrSplash({
  className = "",
}: {
  className?: string;
} = {}) {
  const [progress, setProgress] = useState(3);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setProgress(90);
      return;
    }
    let value = 6;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      const elapsed = Date.now() - startedAt;
      let target: number;
      if (elapsed < 900) {
        const t = elapsed / 900;
        target = 6 + 64 * (1 - Math.pow(1 - t, 2.2));
      } else if (elapsed < 2200) {
        const t = (elapsed - 900) / 1300;
        target = 70 + 20 * (1 - Math.pow(1 - t, 1.6));
      } else {
        const t = Math.min(1, (elapsed - 2200) / 2500);
        target = 90 + 4 * t;
      }
      value = Math.max(value, Math.min(94, target));
      setProgress(value);
      if (value < 93.8) timer = setTimeout(tick, 40);
    };
    timer = setTimeout(tick, 30);
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, []);

  const pct = Math.round(progress);

  return (
    <div
      className={`relative min-h-screen overflow-hidden bg-[#050d1a] flex items-center justify-center ${className}`}
      role="status"
      aria-live="polite"
      aria-label="Loading StatTrackr"
    >
      <div className="relative flex flex-col items-center gap-4 st-splash-enter">
        {/* Soft brand glow behind the mark */}
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-[38%] h-36 w-36 -translate-x-1/2 -translate-y-1/2 rounded-full bg-purple-500/25 blur-3xl st-splash-glow"
        />

        <div className="relative overflow-visible st-splash-breathe">
          <StatTrackrLogo className="h-24 w-24" />
        </div>

        <span className="relative font-bold text-4xl tracking-tight text-white st-splash-title">
          StatTrackr
        </span>

        <div
          className="st-boot-handoff__progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label="Loading"
        >
          <div className="st-boot-handoff__progress-track">
            <div className="st-boot-handoff__progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <span className="st-boot-handoff__progress-label">{pct}%</span>
        </div>
      </div>
    </div>
  );
}
