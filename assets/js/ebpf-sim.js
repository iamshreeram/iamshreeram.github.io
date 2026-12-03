// ebpf-sim.js: a small, deterministic "eBPF events" world for the page background.
// Pure data and arithmetic: lanes, probes, dots and rings. The controller decides
// when to step and when to draw. `intensity` is a relative strength in (0, 1];
// the on-screen alpha is capped separately by MAX_PIXEL_ALPHA.

export const MAX_PIXEL_ALPHA = 0.08;
export const MAX_DOTS = 48;
export const MAX_RINGS = 24;
export const LANES = 6;
export const PROBES = 4;

const MIN_DOTS = 4;
const RING_LIFE_MS = 900;
const MAX_DT_MS = 100;
const LINE_INTENSITY = 0.4;
const REFERENCE_WIDTH = 1280;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isSize = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

// A random draw in [0, 1); junk from a broken generator becomes 0.
function draw(rand) {
  const v = Number(rand());
  return Number.isFinite(v) ? clamp(v, 0, 0.999999) : 0;
}

export function createWorld(width, height, rand = Math.random, density = 1) {
  const valid = isSize(width) && isSize(height);
  const world = { valid, width: valid ? width : 0, height: valid ? height : 0, dots: [], rings: [], lanes: [], probes: [] };
  if (!valid) return world;
  const d = Number(density);
  const share = Number.isNaN(d) ? 1 : clamp(d, 0, 1);
  const count = Math.max(MIN_DOTS, Math.round(MAX_DOTS * share));
  const rnd = () => draw(typeof rand === 'function' ? rand : Math.random);
  for (let i = 0; i < LANES; i++) world.lanes.push((height * (i + 1)) / (LANES + 1));
  for (let j = 0; j < PROBES; j++) world.probes.push((width * (j + 1)) / (PROBES + 1));
  const speedScale = Math.max(0.5, width / REFERENCE_WIDTH);
  for (let i = 0; i < count; i++) {
    const lane = Math.min(LANES - 1, Math.floor(rnd() * LANES));
    world.dots.push({
      lane,
      y: world.lanes[lane],
      x: rnd() * width,
      speed: (30 + rnd() * 80) * speedScale,
      r: 1 + rnd() * 1.5,
      intensity: 0.3 + rnd() * 0.7,
    });
  }
  return world;
}

function addRing(world, x, y) {
  if (world.rings.length >= MAX_RINGS) world.rings.shift();
  world.rings.push({ x, y, age: 0 });
}

// Move one dot; a dot that crosses a probe line fires a ring there; dots wrap at the right edge.
function moveDot(world, dot, seconds) {
  const before = dot.x;
  dot.x += dot.speed * seconds;
  for (const px of world.probes) {
    if (before < px && dot.x >= px) addRing(world, px, dot.y);
  }
  if (dot.x > world.width + dot.r) dot.x = -dot.r;
}

export function step(world, dtMs) {
  if (!world || !world.valid) return;
  const raw = Number(dtMs);
  const dt = Number.isFinite(raw) ? clamp(raw, 0, MAX_DT_MS) : 0;
  for (const ring of world.rings) ring.age += dt;
  world.rings = world.rings.filter((ring) => ring.age < RING_LIFE_MS);
  for (const dot of world.dots) moveDot(world, dot, dt / 1000);
}

export function describe(world) {
  const out = { lines: [], dots: [], rings: [] };
  if (!world || !world.valid) return out;
  for (const y of world.lanes) {
    out.lines.push({ x1: 0, y1: y, x2: world.width, y2: y, intensity: LINE_INTENSITY });
  }
  for (const x of world.probes) {
    out.lines.push({ x1: x, y1: 0, x2: x, y2: world.height, intensity: LINE_INTENSITY });
  }
  for (const dot of world.dots) {
    out.dots.push({ x: dot.x, y: dot.y, r: dot.r, intensity: dot.intensity });
  }
  for (const ring of world.rings) {
    const t = ring.age / RING_LIFE_MS;
    out.rings.push({ x: ring.x, y: ring.y, r: 2 + 12 * t, intensity: 1 - t });
  }
  return out;
}

// Keep the first max(4, round(n * factor)) dots; never grows the world.
export function scaleDots(world, factor) {
  if (!world || !world.valid || !Array.isArray(world.dots)) return;
  const f = Number(factor);
  if (!Number.isFinite(f)) return;
  const n = world.dots.length;
  world.dots.length = Math.min(n, Math.max(MIN_DOTS, Math.round(n * f)));
}

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/;
const RGB_RE = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*[\d.]+\s*)?\)$/;

// Accepts #rgb, #rrggbb, rgb() and rgba(); returns [r, g, b] or null.
export function parseColor(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().toLowerCase();
  const hex = t.match(HEX_RE);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  const rgb = t.match(RGB_RE);
  if (!rgb) return null;
  const parts = rgb.slice(1, 4).map(Number);
  return parts.every((v) => v <= 255) ? parts : null;
}
