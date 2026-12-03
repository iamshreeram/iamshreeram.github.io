// Optional, decorative eBPF-events background for the page.
// It is a faint canvas behind the content. It is created only when the visitor
// has not asked for reduced motion, it freezes after 5 seconds of visible time
// unless the visitor types `bg on` in the drawer, and `bg off` removes it.
// This module never throws: any failure leaves the page as plain content.
import { createController } from './ebpf-controller.js';
import { parseColor } from './ebpf-sim.js';

const KEY = 'ebpf-bg';
const QUERY = '(prefers-reduced-motion: reduce)';
const FALLBACK_ACCENT = [92, 158, 26];
const LIVE = typeof window !== 'undefined' && typeof document !== 'undefined';

let controller = null;
let liveCanvas = null;
const liveRafs = new Set();

// Wrap a callback so that nothing it does can escape to the browser.
const guard = (fn) => () => {
  try {
    fn();
  } catch (e) {
    // swallowed on purpose: the background is optional
  }
};

const dprCap = () => Math.min(window.devicePixelRatio || 1, 1.5);

const viewport = () => ({
  w: window.innerWidth,
  h: window.innerHeight,
  dpr: dprCap(),
});

// Pixel size for a CSS size; never zero, never NaN.
const pixels = (css, dpr) => {
  const v = Math.round(css * dpr);
  return Number.isFinite(v) && v >= 1 ? v : 1;
};

const detach = (el) => {
  try {
    if (!el) return;
    if (typeof el.remove === 'function') el.remove();
    else if (el.parentNode) el.parentNode.removeChild(el);
  } catch (e) {
    // already gone
  }
};

const publish = (state) => {
  try {
    document.documentElement.dataset.ebpf = state;
  } catch (e) {
    // no document element: nothing to publish to
  }
};

const cancelAllRafs = () => {
  try {
    for (const id of liveRafs) cancelAnimationFrame(id);
  } catch (e) {
    // ignore
  }
  liveRafs.clear();
};

// Failure path: the background is permanently off for this page view.
const fail = () => {
  try {
    if (controller) controller.destroy();
  } catch (e) {
    // ignore: we are tearing down anyway
  }
  controller = null;
  cancelAllRafs();
  detach(liveCanvas);
  liveCanvas = null;
  try {
    detach(document.getElementById(KEY));
  } catch (e) {
    // ignore
  }
  publish('off');
};

const readStored = () => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch (e) {
    return null;
  }
};

const writeStored = (value) => {
  try {
    localStorage.setItem(KEY, value);
  } catch (e) {
    // storage blocked (private mode): the choice simply is not remembered
  }
};

const reducedMotionNow = () => {
  try {
    const mq = matchMedia(QUERY);
    return Boolean(mq && mq.matches);
  } catch (e) {
    return false;
  }
};

const accentNow = () => {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    return parseColor(raw) || FALLBACK_ACCENT;
  } catch (e) {
    return FALLBACK_ACCENT;
  }
};

// The visible canvas and the scratch canvas are both in pixels. Drawing
// coordinates are CSS pixels; the scratch context carries the dpr transform.
function createSurface() {
  let canvas = null;
  try {
    if (!document.body) return null;
    const { w, h, dpr } = viewport();
    const pw = pixels(w, dpr);
    const ph = pixels(h, dpr);
    canvas = document.createElement('canvas');
    canvas.id = KEY;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.width = pw;
    canvas.height = ph;
    const visibleCtx = canvas.getContext('2d');
    const scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = pw;
    scratchCanvas.height = ph;
    const scratchCtx = scratchCanvas.getContext('2d');
    if (!visibleCtx || !scratchCtx) throw new Error('no 2d context');
    scratchCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    document.body.appendChild(canvas);
    liveCanvas = canvas;
    const surface = {
      visibleCtx,
      scratchCtx,
      scratchCanvas,
      width: pw,
      height: ph,
      resize(nw, nh, ndpr) {
        const rw = pixels(nw, ndpr);
        const rh = pixels(nh, ndpr);
        canvas.width = rw;
        canvas.height = rh;
        scratchCanvas.width = rw;
        scratchCanvas.height = rh;
        scratchCtx.setTransform(ndpr, 0, 0, ndpr, 0, 0);
        surface.width = rw;
        surface.height = rh;
      },
      destroy() {
        detach(canvas);
        if (liveCanvas === canvas) liveCanvas = null;
        surface.visibleCtx = null;
        surface.scratchCtx = null;
        surface.scratchCanvas = null;
      },
    };
    return surface;
  } catch (e) {
    detach(canvas);
    if (liveCanvas === canvas) liveCanvas = null;
    return null;
  }
}

const env = {
  now: () => performance.now(),
  raf: (cb) => {
    let id = 0;
    id = requestAnimationFrame((ts) => {
      liveRafs.delete(id);
      cb(ts);
    });
    liveRafs.add(id);
    return id;
  },
  caf: (id) => {
    liveRafs.delete(id);
    cancelAnimationFrame(id);
  },
  hidden: () => Boolean(document.hidden),
  reducedMotion: reducedMotionNow,
  read: readStored,
  write: writeStored,
  createSurface,
  size: viewport,
  accent: accentNow,
  publish,
  random: () => Math.random(),
};

const listen = (target, type, fn) => {
  try {
    target.addEventListener(type, fn);
  } catch (e) {
    // target unavailable: that trigger is simply not wired
  }
};

// Registered exactly once, from boot().
function registerListeners() {
  listen(document, 'visibilitychange', guard(() => {
    if (controller) controller.notifyVisibility();
  }));

  try {
    const mq = matchMedia(QUERY);
    const onReduced = guard(() => {
      if (controller) controller.notifyReduced();
    });
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onReduced);
    else if (typeof mq.addListener === 'function') mq.addListener(onReduced);
  } catch (e) {
    // no media query support: reduced-motion changes are not observed
  }

  let resizeTimer = null;
  listen(window, 'resize', guard(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(guard(() => {
      resizeTimer = null;
      if (controller) controller.notifyResize();
    }), 150);
  }));

  try {
    const observer = new MutationObserver(guard(() => {
      if (controller) controller.notifyAccent();
    }));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-accent'],
    });
  } catch (e) {
    // no observer: the accent is read at start-up only
  }
}

function boot() {
  try {
    controller = createController(env);
    controller.init();
  } catch (e) {
    fail();
  }
  registerListeners();
}

// Public API. Both are safe to call at any time, including before boot.
export function setBackground(mode) {
  try {
    if (controller) controller.setMode(mode);
  } catch (e) {
    // the page keeps working without the background
  }
}

export function getBackgroundState() {
  try {
    return controller ? controller.state() : 'off';
  } catch (e) {
    return 'off';
  }
}

if (LIVE) boot();
