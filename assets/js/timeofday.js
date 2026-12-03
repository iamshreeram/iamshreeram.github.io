// Time-of-day accent controller. Sets the data-accent attribute from the
// visitor's local hour and re-checks at each window boundary, on resume and on
// tab visibility change. A valid ?hour=N preview makes the page static.
// Spec: .ram-status/time-of-day-accent-20261203a/DESIGN.md (Revision 4, CONTRACT).
import { accentForHour, nextBoundaryMs, parsePreviewHour } from './lib.js';

const MAX_DELAY_MS = 900000; // re-check at least every 15 minutes
const FALLBACK_DELAY_MS = 60000;
const MIN_DELAY_EXTRA_MS = 250; // fire just after the boundary, not just before

/** @param {unknown} p @returns {boolean} true for an integer hour 0..23 */
function isValidHour(p) {
  return Number.isInteger(p) && p >= 0 && p <= 23;
}

/** Runs fn and swallows any error, so that nothing escapes a callback. */
function guard(fn) {
  try {
    fn();
  } catch (error) {
    // Deliberately silent: the accent is cosmetic and must never break the page.
  }
}

/**
 * Creates the controller. All browser access goes through `env`, so this can be
 * tested with a fake clock, timers and attribute.
 * @param {{
 *   now: () => Date,
 *   getAccent: () => string,
 *   setAccent: (accent: string) => void,
 *   previewHour: () => unknown,
 *   hidden: () => boolean,
 *   setTimeout: (fn: () => void, ms: number) => unknown,
 *   clearTimeout: (handle: unknown) => void,
 *   listen: (type: string, fn: () => void) => void,
 * }} env
 * @returns {{init: () => void, refresh: () => void}}
 */
export function createTimeOfDay(env) {
  let timer = null;

  // Cancels the pending timer. The handle is cleared first so a failing
  // clearTimeout cannot leave a stale handle behind.
  function cancel() {
    guard(() => {
      if (timer === null) return;
      const handle = timer;
      timer = null;
      env.clearTimeout(handle);
    });
  }

  function applyAccent() {
    const want = accentForHour(env.now().getHours());
    if (want !== env.getAccent()) env.setAccent(want);
  }

  function schedule() {
    cancel();
    const delay = Math.min(nextBoundaryMs(env.now()) + MIN_DELAY_EXTRA_MS, MAX_DELAY_MS);
    timer = env.setTimeout(refresh, delay);
  }

  // The only refresh path: used by the timer, visible visibilitychange and pageshow.
  function refresh() {
    cancel();
    guard(applyAccent);
    guard(schedule);
    if (timer === null) {
      guard(() => {
        cancel();
        timer = env.setTimeout(refresh, FALLBACK_DELAY_MS);
      });
    }
  }

  function onVisibilityChange() {
    guard(() => {
      if (!env.hidden()) refresh();
    });
  }

  function onPageShow() {
    guard(refresh);
  }

  function init() {
    guard(() => {
      let preview = null;
      guard(() => {
        preview = env.previewHour();
      });
      if (isValidHour(preview)) return; // static preview: no write, no timer, no listener
      refresh();
      guard(() => env.listen('visibilitychange', onVisibilityChange));
      guard(() => env.listen('pageshow', onPageShow));
    });
  }

  return { init, refresh };
}

// Browser boot. Runs only when a document exists (never under node), and never throws.
if (typeof document !== 'undefined') {
  try {
    const listenTargets = { visibilitychange: document, pageshow: window };

    const env = {
      now: () => new Date(),
      getAccent: () => document.documentElement.dataset.accent || 'green',
      setAccent: (accent) => {
        if (accent === 'green') delete document.documentElement.dataset.accent;
        else document.documentElement.dataset.accent = accent;
      },
      previewHour: () => parsePreviewHour(location.search),
      hidden: () => document.hidden,
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (handle) => window.clearTimeout(handle),
      listen: (type, fn) => (listenTargets[type] || window).addEventListener(type, fn),
    };

    createTimeOfDay(env).init();
  } catch (error) {
    // Deliberately silent: without JS the head script's default accent still applies.
  }
}
