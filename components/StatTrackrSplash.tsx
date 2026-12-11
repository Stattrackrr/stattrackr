"use client";

import { StatTrackrLogo } from "@/components/StatTrackrLogo";

/**
 * Negative delays start each flake mid-fall so snow is visible the instant
 * the splash mounts (loading often finishes before a from-top fall would show).
 */
const SNOWFLAKES = [
  { left: "6%", delay: "-2.4s", duration: "5.2s", size: 12, drift: -18 },
  { left: "14%", delay: "-4.1s", duration: "6.1s", size: 9, drift: 14 },
  { left: "22%", delay: "-1.1s", duration: "4.8s", size: 14, drift: -10 },
  { left: "31%", delay: "-3.3s", duration: "5.8s", size: 10, drift: 22 },
  { left: "40%", delay: "-0.8s", duration: "5.0s", size: 13, drift: -16 },
  { left: "49%", delay: "-5.0s", duration: "6.4s", size: 8, drift: 12 },
  { left: "58%", delay: "-2.0s", duration: "5.5s", size: 15, drift: -20 },
  { left: "67%", delay: "-3.7s", duration: "4.9s", size: 10, drift: 18 },
  { left: "76%", delay: "-1.5s", duration: "5.9s", size: 12, drift: -12 },
  { left: "85%", delay: "-4.6s", duration: "5.3s", size: 9, drift: 16 },
  { left: "93%", delay: "-2.8s", duration: "6.2s", size: 11, drift: -14 },
  { left: "18%", delay: "-0.5s", duration: "5.1s", size: 8, drift: 20 },
  { left: "52%", delay: "-3.1s", duration: "4.7s", size: 13, drift: -8 },
  { left: "88%", delay: "-1.9s", duration: "5.6s", size: 10, drift: 11 },
  { left: "10%", delay: "-4.0s", duration: "5.4s", size: 11, drift: 15 },
  { left: "72%", delay: "-2.2s", duration: "5.0s", size: 9, drift: -17 },
] as const;

/** Simple 6-point snowflake mark. */
function SnowflakeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="h-full w-full">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2v20M4.5 6.5l15 11M4.5 17.5l15-11" />
        <path d="M12 5.2l-1.6-1.2M12 5.2l1.6-1.2M12 18.8l-1.6 1.2M12 18.8l1.6 1.2" />
        <path d="M6.2 7.6l-1.9.2M6.2 7.6l-.4 1.9M17.8 16.4l1.9-.2M17.8 16.4l.4-1.9" />
        <path d="M6.2 16.4l-1.9-.2M6.2 16.4l-.4-1.9M17.8 7.6l1.9.2M17.8 7.6l.4 1.9" />
      </g>
    </svg>
  );
}

/**
 * Shared boot / loading screen — normal brand shell + Santa hat + soft snow.
 */
export function StatTrackrSplash({
  className = "",
}: {
  className?: string;
} = {}) {
  return (
    <div
      className={`relative min-h-screen overflow-hidden bg-[#050d1a] flex items-center justify-center ${className}`}
      role="status"
      aria-live="polite"
      aria-label="Loading StatTrackr"
    >
      {/* Soft snowfall */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        {SNOWFLAKES.map((flake, i) => (
          <span
            key={i}
            className="st-splash-snow"
            style={{
              left: flake.left,
              width: flake.size,
              height: flake.size,
              animationDelay: flake.delay,
              animationDuration: flake.duration,
              // CSS var used by the keyframes for sideways drift
              ["--st-snow-drift" as string]: `${flake.drift}px`,
            }}
          >
            <SnowflakeIcon />
          </span>
        ))}
      </div>

      <div className="relative flex flex-col items-center gap-4 st-splash-enter">
        {/* Soft brand glow behind the mark */}
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-[38%] h-36 w-36 -translate-x-1/2 -translate-y-1/2 rounded-full bg-purple-500/25 blur-3xl st-splash-glow"
        />

        <div className="relative overflow-visible st-splash-breathe">
          <StatTrackrLogo className="h-20 w-20" santaHat />
        </div>

        <span className="relative font-bold text-4xl tracking-tight text-white st-splash-title">
          StatTrackr
        </span>

        {/* Subtle progress dots */}
        <div className="relative mt-1 flex items-center gap-1.5" aria-hidden>
          <span className="st-splash-dot" />
          <span className="st-splash-dot st-splash-dot-delay-1" />
          <span className="st-splash-dot st-splash-dot-delay-2" />
        </div>
      </div>
    </div>
  );
}
