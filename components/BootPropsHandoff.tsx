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

function buildOverlayHtml(): string {
  return `<div class="st-boot-handoff__center">
  <div class="st-boot-handoff__glow" aria-hidden="true"></div>
  <div class="st-boot-handoff__logo">
    <img src="/images/stattrackr-logo-512.webp" alt="" width="96" height="96" />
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
 * Idempotent: never rebuilds an existing overlay (that caused the double splash flash).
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
