// Glossy sheen that follows the mouse over one surface at a time (nav, cards,
// sections). It only runs with a fine hover pointer and without reduced
// motion. It sets --sx and --sy on the active surface alone, never on the
// root element. DOM-only: it writes styles through the style API.

const SURFACES = 'nav.site-nav, .card, main section';

const fine = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;
const reduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

function enabled() {
  return Boolean(fine && fine.matches && !(reduced && reduced.matches));
}

let last = null;
let active = null;
let frame = 0;

function clear() {
  if (active) {
    active.style.removeProperty('--sx');
    active.style.removeProperty('--sy');
  }
  active = null;
}

function paint() {
  frame = 0;
  if (!last) {
    clear();
    return;
  }
  const el = document.elementFromPoint(last.x, last.y);
  const surface = el && el.closest ? el.closest(SURFACES) : null;
  if (surface !== active) {
    clear();
    active = surface;
  }
  if (!active) return;
  const r = active.getBoundingClientRect();
  active.style.setProperty('--sx', (last.x - r.left).toFixed(1) + 'px');
  active.style.setProperty('--sy', (last.y - r.top).toFixed(1) + 'px');
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(paint);
}

function onMove(e) {
  if (!enabled()) {
    if (last) forget(); // reduced motion or pointer type changed mid-hover: drop the sheen
    return;
  }
  if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
  last = { x: e.clientX, y: e.clientY };
  schedule();
}

function forget() {
  last = null;
  schedule();
}

document.addEventListener('pointermove', onMove, { passive: true });

// Refresh the geometry while the page scrolls under a still pointer.
window.addEventListener('scroll', () => {
  if (last && enabled()) schedule();
}, { passive: true });

document.documentElement.addEventListener('mouseleave', forget);
window.addEventListener('blur', forget);
