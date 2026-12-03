// ebpf-controller.js: lifecycle of the eBPF background. Every effect goes through the injected `env`;
// this module touches no DOM, storage or timers and registers no listeners. The adapter (ebpf.js)
// calls the notify* methods. States: off | running | frozen. Precedence: off, then budget freeze,
// then an explicit `on`, then auto (visible-time limit). Compositing: primitives go to an off-screen
// scratch surface; the visible surface receives one composite at MAX_PIXEL_ALPHA.
import { createWorld, step, describe, scaleDots, MAX_PIXEL_ALPHA } from './ebpf-sim.js';

export const RUN_MS = 5000;
export const MIN_FRAME_MS = 33;
export const BUDGET_MS = 6;
export const WINDOW = 30;

const FALLBACK_ACCENT = [92, 158, 26];
const MAX_DT_MS = 100;
const FULL_TURN = Math.PI * 2;
const HALF_DENSITY = 0.5;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const quiet = (fn) => {
  try { fn(); } catch { /* storage, publish and teardown failures never escape */ }
};
const validAccent = (c) => Array.isArray(c) && c.length === 3 && c.every(Number.isFinite);

export function createController(env) {
  let mode = 'auto';
  let modeSet = false;
  let started = false;
  let destroyed = false;
  let reduced = false;
  let surfaceFailed = false;
  let throttleFrozen = false;
  let density = 1;
  let state = 'off';
  let surface = null;
  let dims = { w: 0, h: 0, dpr: 1 };
  let accent = FALLBACK_ACCENT;
  let world = null;
  let visibleMs = 0;
  let visibleSince = null;
  let lastRender = null;
  let costs = [];
  let rafId = null;
  let rafLive = false;

  // Visible-time accounting: counts only auto-mode running time while the page is visible.
  const accumulating = () => state === 'running' && mode === 'auto' && !env.hidden();
  const settle = (now) => {
    if (visibleSince === null) return;
    visibleMs += Math.max(0, now - visibleSince);
    visibleSince = accumulating() ? now : null;
  };
  const stopAccounting = (now) => {
    settle(now);
    visibleSince = null;
  };

  // Desired state: the first matching rule wins.
  const desired = () => {
    if (reduced || surfaceFailed || mode === 'off') return 'off';
    if (throttleFrozen) return 'frozen';
    if (mode === 'on') return 'running';
    return visibleMs >= RUN_MS ? 'frozen' : 'running';
  };

  const setState = (next) => {
    if (next === state) return;
    state = next;
    env.publish(next);
  };
  const readAccent = () => {
    const c = env.accent();
    accent = validAccent(c) ? c : FALLBACK_ACCENT;
  };
  const startSurface = () => {
    const made = env.createSurface();
    if (!made) {
      surfaceFailed = true;
      return false;
    }
    surface = made;
    dims = env.size();
    readAccent();
    world = createWorld(dims.w, dims.h, env.random, density);
    return true;
  };
  const destroySurface = () => {
    const old = surface;
    surface = null;
    world = null;
    if (old) quiet(() => old.destroy());
  };
  const cancelRaf = () => {
    if (!rafLive) return;
    const id = rafId;
    rafLive = false;
    rafId = null;
    quiet(() => env.caf(id));
  };
  const schedule = () => {
    if (rafLive || destroyed || state !== 'running' || env.hidden()) return;
    rafId = env.raf(onFrame);
    rafLive = true;
  };

  // Scratch-only paint: one path, coloured by intensity, filled or stroked.
  const paint = (ctx, prop, intensity, trace) => {
    ctx[prop] = `rgba(${accent[0]},${accent[1]},${accent[2]},${intensity})`;
    ctx.beginPath();
    trace(ctx);
    if (prop === 'fillStyle') ctx.fill();
    else ctx.stroke();
  };

  // Primitives go to scratch; the visible canvas gets one composite between alpha set and reset.
  const drawFrame = () => {
    const { w, h } = dims;
    const scratch = surface.scratchCtx;
    const visible = surface.visibleCtx;
    visible.clearRect(0, 0, surface.width, surface.height);
    scratch.clearRect(0, 0, w, h);
    const d = describe(world);
    for (const l of d.lines) {
      paint(scratch, 'strokeStyle', l.intensity, (c) => { c.moveTo(l.x1, l.y1); c.lineTo(l.x2, l.y2); });
    }
    for (const p of d.dots) {
      paint(scratch, 'fillStyle', p.intensity, (c) => c.arc(p.x, p.y, p.r, 0, FULL_TURN));
    }
    for (const q of d.rings) {
      paint(scratch, 'strokeStyle', q.intensity, (c) => c.arc(q.x, q.y, q.r, 0, FULL_TURN));
    }
    visible.globalAlpha = MAX_PIXEL_ALPHA;
    visible.drawImage(surface.scratchCanvas, 0, 0, surface.width, surface.height);
    visible.globalAlpha = 1;
  };

  const goOff = () => {
    quiet(() => stopAccounting(env.now()));
    visibleSince = null;
    cancelRaf();
    destroySurface();
    if (state !== 'off') {
      state = 'off';
      quiet(() => env.publish('off'));
    }
  };
  const guard = (fn) => {
    try { fn(); } catch {
      surfaceFailed = true;
      goOff();
    }
  };

  const apply = () => {
    if (!started || destroyed) return;
    const want = desired();
    if (want === state) return;
    if (want === 'off') return goOff();
    if (state === 'off' && !startSurface()) return;
    const now = env.now();
    if (want === 'running') {
      visibleSince = mode === 'auto' && !env.hidden() ? now : null;
      lastRender = null;
      setState('running');
      drawFrame();
      schedule();
    } else {
      stopAccounting(now);
      cancelRaf();
      setState('frozen');
      drawFrame();
    }
  };

  // A full set of WINDOW render costs over budget halves the dots once, then freezes.
  const recordCost = (ms) => {
    costs.push(ms);
    if (costs.length > WINDOW) costs.shift();
    if (costs.length < WINDOW) return;
    const mean = costs.reduce((a, b) => a + b, 0) / WINDOW;
    if (mean <= BUDGET_MS) return;
    costs = [];
    if (density > HALF_DENSITY) {
      density = HALF_DENSITY;
      scaleDots(world, HALF_DENSITY);
      return;
    }
    throttleFrozen = true;
    apply();
  };

  // The only place that steps the world.
  function onFrame() {
    rafLive = false;
    rafId = null;
    guard(() => {
      if (destroyed || state !== 'running') return;
      const now = env.now();
      settle(now);
      if (desired() !== 'running') return apply();
      if (lastRender !== null && now - lastRender < MIN_FRAME_MS) return schedule();
      const dt = lastRender === null ? 16 : clamp(now - lastRender, 0, MAX_DT_MS);
      lastRender = now;
      step(world, dt);
      drawFrame();
      recordCost(env.now() - now);
      if (state === 'running') schedule();
    });
  }

  return {
    init() {
      guard(() => {
        if (started || destroyed) return;
        started = true;
        if (!modeSet) {
          let stored = null;
          quiet(() => { stored = env.read(); });
          mode = stored === 'on' || stored === 'off' ? stored : 'auto';
        }
        reduced = Boolean(env.reducedMotion());
        apply();
        env.publish(state);
      });
    },
    setMode(m) {
      guard(() => {
        if (destroyed || (m !== 'on' && m !== 'off')) return;
        modeSet = true;
        quiet(() => env.write(m));
        stopAccounting(env.now());
        mode = m;
        if (m === 'on') {
          throttleFrozen = false;
          costs = [];
        }
        apply();
      });
    },
    notifyVisibility() {
      guard(() => {
        if (!started || destroyed) return;
        const now = env.now();
        if (env.hidden()) {
          stopAccounting(now);
          cancelRaf();
          return;
        }
        if (state !== 'running') return;
        settle(now);
        visibleSince = mode === 'auto' ? now : null;
        lastRender = null;
        schedule();
      });
    },
    notifyResize() {
      guard(() => {
        if (destroyed || !surface) return;
        dims = env.size();
        surface.resize(dims.w, dims.h, dims.dpr);
        world = createWorld(dims.w, dims.h, env.random, density);
        drawFrame();
      });
    },
    notifyAccent() {
      guard(() => {
        if (destroyed || !surface) return;
        readAccent();
        if (state === 'frozen') drawFrame();
      });
    },
    notifyReduced() {
      guard(() => {
        if (destroyed) return;
        reduced = Boolean(env.reducedMotion());
        apply();
      });
    },
    destroy() {
      guard(() => {
        destroyed = true;
        goOff();
      });
    },
    state: () => state,
    visibleMs: () => visibleMs,
    density: () => density,
    rafPending: () => (rafLive ? 1 : 0),
    surfaceCount: () => (surface ? 1 : 0),
  };
}
