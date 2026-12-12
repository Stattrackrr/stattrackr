"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

const BOOT_ENTER_KEY = "stattrackr_boot_enter_v1";
const BOOT_PROPS_READY_ATTR = "data-boot-props-ready";
const BOOT_PROPS_READY_EVENT = "stattrackr:boot-props-ready";
const OVERLAY_ID = "st-boot-handoff-root";

/** Module arm survives React Strict Mode effect re-runs. */
let bootEnterArmed = false;
let enterStarted = false;
let finished = false;
let hardStopTimer: ReturnType<typeof setTimeout> | null = null;
let finishTimer: ReturnType<typeof setTimeout> | null = null;
let progressValue = 0;
let progressTimer: ReturnType<typeof setTimeout> | null = null;
/** Never cleared by React unmount — last-resort so the body splash can never stick forever. */
let absoluteKillTimer: ReturnType<typeof setTimeout> | null = null;
const ABSOLUTE_KILL_MS = 8000;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function isBootEnterArmed(): boolean {
  if (bootEnterArmed) return true;
  if (typeof window === "undefined") return false;
  try {
    return sessionStorage.getItem(BOOT_ENTER_KEY) === "1";
  } catch {
    return false;
  }
}

function isBootPropsReady(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return document.documentElement.getAttribute(BOOT_PROPS_READY_ATTR) === "1";
  } catch {
    return false;
  }
}

function clearBootEnterFlags(): void {
  bootEnterArmed = false;
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(BOOT_ENTER_KEY);
    document.documentElement.removeAttribute(BOOT_PROPS_READY_ATTR);
    document.documentElement.removeAttribute("data-boot-handoff");
  } catch {
    // ignore
  }
}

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

const SNOWFLAKE_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true" class="h-full w-full"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M4.5 6.5l15 11M4.5 17.5l15-11"/><path d="M12 5.2l-1.6-1.2M12 5.2l1.6-1.2M12 18.8l-1.6 1.2M12 18.8l1.6 1.2"/><path d="M6.2 7.6l-1.9.2M6.2 7.6l-.4 1.9M17.8 16.4l1.9-.2M17.8 16.4l.4-1.9"/><path d="M6.2 16.4l-1.9-.2M6.2 16.4l-.4-1.9M17.8 7.6l1.9.2M17.8 7.6l.4 1.9"/></g></svg>`;

const SANTA_HAT_SVG = `<svg aria-hidden="true" viewBox="0 0 120 90" style="width:88%;height:auto;top:-34%;left:14%;position:absolute;z-index:10;pointer-events:none;filter:drop-shadow(0 3px 4px rgba(0,0,0,0.4));overflow:visible"><defs><linearGradient id="st-boot-santa-red" x1="20%" y1="0%" x2="80%" y2="100%"><stop offset="0%" stop-color="#FF4D5E"/><stop offset="42%" stop-color="#E11D2E"/><stop offset="100%" stop-color="#9F1239"/></linearGradient><linearGradient id="st-boot-santa-shine" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.55"/><stop offset="55%" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient><radialGradient id="st-boot-santa-fur" cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="55%" stop-color="#F1F5F9"/><stop offset="100%" stop-color="#CBD5E1"/></radialGradient><radialGradient id="st-boot-santa-pom" cx="35%" cy="30%" r="65%"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="60%" stop-color="#F8FAFC"/><stop offset="100%" stop-color="#E2E8F0"/></radialGradient></defs><ellipse cx="48" cy="72" rx="28" ry="6" fill="#000" opacity="0.22"/><path d="M22 62 C24 40 34 22 52 14 C62 10 72 12 78 20 C86 30 92 38 102 36 C96 44 86 48 78 50 C68 52 58 58 52 66 C42 70 30 70 22 62 Z" fill="url(#st-boot-santa-red)"/><path d="M34 56 C38 40 46 26 58 20 C66 18 72 22 74 28 C70 36 62 44 54 52 C46 58 38 60 34 56 Z" fill="url(#st-boot-santa-shine)"/><path d="M14 58 C22 48 36 44 52 46 C68 48 82 56 88 66 C80 74 64 78 48 76 C30 74 16 68 14 58 Z" fill="url(#st-boot-santa-fur)"/><path d="M20 58 C28 52 40 50 54 52 C66 54 78 60 84 66 C76 62 64 58 52 56 C38 54 26 56 20 58 Z" fill="#FFFFFF" opacity="0.65"/><circle cx="104" cy="34" r="11" fill="url(#st-boot-santa-pom)"/><circle cx="100" cy="30" r="3.2" fill="#FFFFFF" opacity="0.85"/></svg>`;

function buildOverlayHtml(): string {
  const snow = SNOWFLAKES.map(
    (flake) =>
      `<span class="st-splash-snow" style="left:${flake.left};width:${flake.size}px;height:${flake.size}px;animation-delay:${flake.delay};animation-duration:${flake.duration};--st-snow-drift:${flake.drift}px">${SNOWFLAKE_SVG}</span>`
  ).join("");

  return `<div class="st-boot-handoff__snow" aria-hidden="true">${snow}</div>
<div class="st-boot-handoff__center">
  <div class="st-boot-handoff__glow" aria-hidden="true"></div>
  <div class="st-boot-handoff__logo">
    ${SANTA_HAT_SVG}
    <img src="/images/stattrackr-logo-512.webp" alt="" width="80" height="80" />
  </div>
  <span class="st-boot-handoff__title">StatTrackr</span>
  <div class="st-boot-handoff__progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Loading">
    <div class="st-boot-handoff__progress-track">
      <div id="st-boot-progress-fill" class="st-boot-handoff__progress-fill" style="width:0%"></div>
    </div>
    <span id="st-boot-progress-label" class="st-boot-handoff__progress-label">0%</span>
  </div>
</div>`;
}

function setBootProgressUI(pct: number): void {
  if (typeof document === "undefined") return;
  const clamped = Math.max(0, Math.min(100, pct));
  const fill = document.getElementById("st-boot-progress-fill");
  const label = document.getElementById("st-boot-progress-label");
  const bar = document.querySelector(".st-boot-handoff__progress");
  if (fill) fill.style.width = `${clamped}%`;
  if (label) label.textContent = `${Math.round(clamped)}%`;
  if (bar) bar.setAttribute("aria-valuenow", String(Math.round(clamped)));
}

function stopBootProgressTicker(): void {
  if (progressTimer) {
    clearTimeout(progressTimer);
    progressTimer = null;
  }
}

/** Pace toward ~94% while waiting; hits 100 only when the board is ready. */
function startBootProgressTicker(): void {
  stopBootProgressTicker();
  if (prefersReducedMotion()) {
    progressValue = 90;
    setBootProgressUI(progressValue);
    return;
  }
  // Fresh overlay always restarts from a low value so the bar feels responsive.
  progressValue = 6;
  setBootProgressUI(progressValue);
  const startedAt = Date.now();

  const tick = () => {
    if (finished || enterStarted) return;
    const elapsed = Date.now() - startedAt;
    // Time-based ease: ~0→70% in 0.9s, ~70→90% by ~2s, soft ceiling at 94%.
    // Avoids the old asymptotic crawl that looked stuck near 50%.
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
    // Catch up smoothly if a frame lagged; never go backwards.
    progressValue = Math.max(progressValue, Math.min(94, target));
    setBootProgressUI(progressValue);
    if (progressValue < 93.8) {
      progressTimer = setTimeout(tick, 40);
    }
  };
  progressTimer = setTimeout(tick, 30);
}

function completeBootProgress(): void {
  stopBootProgressTicker();
  progressValue = 100;
  setBootProgressUI(100);
}

function removeBodyOverlay(): void {
  if (typeof document === "undefined") return;
  const el = document.getElementById(OVERLAY_ID);
  if (el?.parentNode) el.parentNode.removeChild(el);
}

function clearAbsoluteKill(): void {
  if (absoluteKillTimer) {
    clearTimeout(absoluteKillTimer);
    absoluteKillTimer = null;
  }
}

function armAbsoluteKill(): void {
  clearAbsoluteKill();
  absoluteKillTimer = setTimeout(() => {
    absoluteKillTimer = null;
    // Force-clear even mid-dissolve — infinite cover is worse than an abrupt cut.
    if (typeof document !== "undefined" && document.getElementById(OVERLAY_ID)) {
      finished = false;
      enterStarted = false;
      dismissBootSplashImmediate();
    }
  }, ABSOLUTE_KILL_MS);
}

function finishBootHandoff(): void {
  if (finished) return;
  finished = true;
  enterStarted = false;
  stopBootProgressTicker();
  clearAbsoluteKill();
  if (hardStopTimer) {
    clearTimeout(hardStopTimer);
    hardStopTimer = null;
  }
  if (finishTimer) {
    clearTimeout(finishTimer);
    finishTimer = null;
  }
  clearBootEnterFlags();
  removeBodyOverlay();
  progressValue = 0;
}

function startBootHandoffEnter(): void {
  if (finished || enterStarted) return;
  if (typeof document === "undefined") return;

  if (prefersReducedMotion()) {
    finishBootHandoff();
    return;
  }

  const el = document.getElementById(OVERLAY_ID) ?? ensureBodySplashOverlay();
  enterStarted = true;
  completeBootProgress();
  el.classList.add("st-boot-handoff--enter");

  const onEnd = (event: AnimationEvent) => {
    const name = event.animationName || "";
    if (!name.includes("stBootHandoffBackdrop") && !name.includes("stBootHandoffLogo")) return;
    el.removeEventListener("animationend", onEnd);
    finishBootHandoff();
  };
  el.addEventListener("animationend", onEnd);

  if (finishTimer) clearTimeout(finishTimer);
  finishTimer = setTimeout(() => finishBootHandoff(), 900);
}

/** Two frames so the unlocked board can paint under the cover before dissolve. */
function scheduleBootHandoffEnter(): void {
  if (finished || enterStarted) return;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => startBootHandoffEnter());
  });
}

/**
 * Body-level splash that survives /home → /props soft-nav (route tree unmount gap).
 * Must be painted before router.replace or the navy props shell flashes through.
 */
export function ensureBodySplashOverlay(): HTMLElement {
  let el = document.getElementById(OVERLAY_ID);
  if (el) return el as HTMLElement;

  el = document.createElement("div");
  el.id = OVERLAY_ID;
  el.className = "st-boot-handoff";
  el.setAttribute("role", "presentation");
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = buildOverlayHtml();
  document.body.appendChild(el);
  // Force style/layout so the cover is on-screen before soft-nav paints the navy shell.
  void el.offsetHeight;
  startBootProgressTicker();
  armAbsoluteKill();
  return el;
}

/**
 * Own the splash on document.body for the whole boot (auth → optional Pro soft-nav → props).
 * Idempotent: never rebuilds an existing overlay (that caused the double Christmas flash).
 */
export function markBootPropsEnter(): void {
  if (typeof window === "undefined") return;
  bootEnterArmed = true;
  // Only reset dissolve state when first arming — not on a second call before replace.
  if (!document.getElementById(OVERLAY_ID)) {
    enterStarted = false;
    finished = false;
  }
  try {
    sessionStorage.setItem(BOOT_ENTER_KEY, "1");
    document.documentElement.removeAttribute(BOOT_PROPS_READY_ATTR);
    document.documentElement.setAttribute("data-boot-handoff", "1");
  } catch {
    // ignore
  }
  if (prefersReducedMotion()) return;
  ensureBodySplashOverlay();
  armAbsoluteKill();
}

/** Drop the body splash immediately (marketing / non-Pro boot) — no dissolve. */
export function dismissBootSplashImmediate(): void {
  if (typeof window === "undefined") return;
  finished = true;
  enterStarted = false;
  bootEnterArmed = false;
  stopBootProgressTicker();
  clearAbsoluteKill();
  progressValue = 0;
  if (hardStopTimer) {
    clearTimeout(hardStopTimer);
    hardStopTimer = null;
  }
  if (finishTimer) {
    clearTimeout(finishTimer);
    finishTimer = null;
  }
  clearBootEnterFlags();
  removeBodyOverlay();
}

/**
 * Route-level safety: drop a stuck body splash when leaving the boot/props handoff path.
 * Safe to call on every navigation.
 */
export function dismissBootSplashIfStranded(pathname: string | null | undefined): void {
  if (typeof window === "undefined") return;
  if (!document.getElementById(OVERLAY_ID)) return;
  const path = pathname || "";
  // /home and /props own the intentional cover; everywhere else must never keep it.
  if (path === "/home" || path === "/props" || path.startsWith("/props/")) return;
  dismissBootSplashImmediate();
}

/** Call from /props once the All board can paint (no skeleton). */
export function signalBootPropsReady(): void {
  if (typeof window === "undefined") return;
  try {
    document.documentElement.setAttribute(BOOT_PROPS_READY_ATTR, "1");
    window.dispatchEvent(new Event(BOOT_PROPS_READY_EVENT));
  } catch {
    // ignore
  }
  if (isBootEnterArmed() || document.getElementById(OVERLAY_ID)) {
    scheduleBootHandoffEnter();
  }
}

/**
 * Thin controller: body overlay is owned imperatively so route swaps can't uncover navy.
 */
export function BootPropsHandoff() {
  const listeningRef = useRef(false);

  useLayoutEffect(() => {
    if (!isBootEnterArmed() && !document.getElementById(OVERLAY_ID)) return;

    if (prefersReducedMotion()) {
      finishBootHandoff();
      return;
    }

    ensureBodySplashOverlay();
    document.documentElement.setAttribute("data-boot-handoff", "1");

    const onReady = () => scheduleBootHandoffEnter();
    if (!listeningRef.current) {
      listeningRef.current = true;
      window.addEventListener(BOOT_PROPS_READY_EVENT, onReady);
    }

    if (isBootPropsReady()) {
      scheduleBootHandoffEnter();
    }

    // Dissolve soon even if paint-ready never signals (e.g. empty board / auth race).
    // Do not clear this on React unmount — that previously cancelled the only escape hatch.
    if (hardStopTimer) clearTimeout(hardStopTimer);
    hardStopTimer = setTimeout(() => startBootHandoffEnter(), 4500);
    armAbsoluteKill();

    return () => {
      window.removeEventListener(BOOT_PROPS_READY_EVENT, onReady);
      listeningRef.current = false;
      // Keep hardStop + absoluteKill armed across soft-nav remounts.
    };
  }, []);

  return null;
}
