// Spec for Stage 2: Impact panels, eBPF background, `bg` command support.
// Source of truth: .ram-status/stage2-impact-ebpf-20261202b/DESIGN.md (Revision 4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { read, fx, ACCENTS, rgb, ratioRgb, over, WHITE, BLACK, blockAfter, num, resolved } from './helpers/color.mjs';
import * as sim from '../assets/js/ebpf-sim.js';
import { createController } from '../assets/js/ebpf-controller.js';

const html = () => read('index.html');
const impactCss = () => read('style/impact.css');
const section = (id) => {
  const m = html().match(new RegExp(`<section id="${id}">([\\s\\S]*?)</section>`));
  assert.ok(m, 'section #' + id);
  return m[1];
};
const textOf = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const NUMBER_RE = /(?<![A-Za-z0-9])\d[\d,]*[xK]?\+?/g;

// ------------------------------------------------------------------ I-1 .. I-3: the Impact section
test('I-1 #impact markup: position, tiles, bars, qualification note, no inline style/handlers', () => {
  const h = html();
  const iSummary = h.indexOf('<section id="summary"');
  const iImpact = h.indexOf('<section id="impact">');
  const iOps = h.indexOf('<section id="operations"');
  assert.ok(iSummary >= 0 && iImpact > iSummary && iOps > iImpact, 'order: summary, impact, operations');
  const nav = h.match(/<ul class="nav-links">([\s\S]*?)<\/ul>/)[1];
  assert.doesNotMatch(nav, /#impact/, 'no nav link is added for Impact');
  const s = section('impact');
  assert.match(s, /<h2>Impact<\/h2>/);
  const note = s.match(/<p class="impact-note">([\s\S]*?)<\/p>/);
  assert.ok(note, 'p.impact-note');
  assert.match(note[1], /approximate/i);
  assert.match(note[1], /upper bounds/i);
  assert.equal((s.match(/<figure class="card tile(?: tile-stat)?">/g) || []).length, 6, 'six tiles');
  assert.equal((s.match(/<figure class="card tile tile-stat">/g) || []).length, 3, 'three stat tiles');
  const captions = [...s.matchAll(/<figcaption class="tile-title">([\s\S]*?)<\/figcaption>/g)].map((m) => textOf(m[1]));
  assert.deepEqual(captions, ['Inventory service latency', 'Peak order-processing throughput', 'Incident portal', 'Security and tech debt', 'Delivery', 'Scale']);
  const values = [...s.matchAll(/<p class="tile-value">([\s\S]*?)<\/p>/g)].map((m) => textOf(m[1]));
  assert.deepEqual(values, ['400–500 ms to under 50 ms', '6x higher', '9x faster', '100K+', '28K', 'Billions']);
  const texts = [...s.matchAll(/<p class="tile-text">([\s\S]*?)<\/p>/g)].map((m) => textOf(m[1]));
  assert.deepEqual(texts, ['repository vulnerabilities addressed, including 5,000+ log4j issues', 'Jira tickets closed in under six months', 'of spans and profiling samples analysed']);
  assert.equal((s.match(/<span class="bar-track" aria-hidden="true">/g) || []).length, 6, 'six decorative tracks');
  assert.equal((s.match(/<span class="bar-label">Before<\/span>/g) || []).length, 3);
  assert.equal((s.match(/<span class="bar-label">After<\/span>/g) || []).length, 3);
  const bars = [...s.matchAll(/<span class="bar (bar-before|bar-after) (w-\d+)"><\/span>/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(bars, ['bar-before w-100', 'bar-after w-10', 'bar-before w-17', 'bar-after w-100', 'bar-before w-11', 'bar-after w-100']);
  assert.doesNotMatch(s, /\sstyle\s*=/i, 'no inline style');
  assert.doesNotMatch(s, /\son[a-z]+\s*=/i, 'no inline handlers');
});

test('I-2 no invented figures: numbers in #impact come from the summary/operations text; no blocked names', () => {
  const impact = textOf(section('impact'));
  const source = textOf(section('summary')) + ' ' + textOf(section('operations'));
  const allowed = new Set(['400', '500', '50', '6x', '9x', '100K+', '5,000+', '28K']);
  const found = impact.match(NUMBER_RE) || [];
  assert.ok(found.length >= 8);
  for (const n of found) {
    assert.ok(allowed.has(n), 'number not allowed in #impact: ' + n);
    assert.ok(source.includes(n), 'number missing from summary/operations text: ' + n);
  }
  const siteSrc = read('tests/site.test.mjs');
  const blockedSrc = siteSrc.match(/const blocked = new Set\(\[([^\]]*)\]\)/);
  assert.ok(blockedSrc, 'hashed blocked list found in site.test.mjs');
  const blocked = new Set([...blockedSrc[1].matchAll(/"([0-9a-f]{64})"/g)].map((m) => m[1]));
  assert.ok(blocked.size > 0);
  for (const w of impact.toLowerCase().match(/[a-z0-9]+/g)) assert.ok(!blocked.has(createHash('sha256').update(w).digest('hex')), 'blocked name in #impact');
});

test('I-3 bar widths follow the stated scale rules and the CSS defines exactly those widths', () => {
  const latencyAfter = Math.round((50 / 500) * 100);
  const throughputBefore = Math.round(100 / 6);
  const incidentBefore = Math.round(100 / 9);
  assert.deepEqual([latencyAfter, throughputBefore, incidentBefore], [10, 17, 11]);
  const css = impactCss();
  for (const w of [10, 11, 17, 100]) assert.match(css, new RegExp(`\\.w-${w}\\s*\\{\\s*width:\\s*${w}%;?\\s*\\}`), `.w-${w}`);
});

// ------------------------------------------------------------------ I-4: impact.css
test('I-4 impact.css: tokens only, margin reset, grow-in guarded, print, canvas rules', () => {
  const c = impactCss();
  assert.ok(c.split('\n').length <= 160, 'compact');
  assert.doesNotMatch(c, /#[0-9a-fA-F]{3,8}\b/, 'no hex colours');
  assert.doesNotMatch(c, /\b(rgb|rgba|hsl|hsla)\(/, 'no colour functions');
  const allowed = new Set(['text', 'muted', 'link', 'accent', 'bg', 'surface', 'border', 'radius']);
  for (const m of c.matchAll(/var\(--([\w-]+)\)/g)) assert.ok(allowed.has(m[1]), 'unexpected token --' + m[1]);
  assert.match(c, /#impact\s+\.tile\s*\{[^}]*margin:\s*0\b/, 'figure margin reset');
  assert.match(c, /\.bar-before\s*\{[^}]*background:\s*var\(--muted\)/);
  assert.match(c, /\.bar-after\s*\{[^}]*background:\s*var\(--link\)/);
  const growIn = blockAfter(c, /@media\s*\(prefers-reduced-motion:\s*no-preference\)\s*\{/);
  assert.match(growIn, /\.reveal-ready/);
  assert.match(growIn, /scaleX\(0\)/);
  assert.doesNotMatch(c.replace(growIn, ''), /scaleX/, 'grow-in only inside the no-preference block');
  const print = blockAfter(c, /@media\s+print\s*\{/);
  assert.match(print, /\.bar-track\s*\{[^}]*display:\s*none/);
  assert.match(print, /#ebpf-bg\s*\{[^}]*display:\s*none\s*!important/);
  assert.match(blockAfter(c, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/), /#ebpf-bg\s*\{[^}]*display:\s*none\s*!important/);
  assert.match(blockAfter(c, /@media\s*\(forced-colors:\s*active\)\s*\{/), /#ebpf-bg\s*\{[^}]*display:\s*none\s*!important/);
  const canvas = c.match(/(?:^|\n)#ebpf-bg\s*\{([^}]*)\}/);
  assert.ok(canvas, '#ebpf-bg rule');
  for (const re of [/position:\s*fixed/, /inset:\s*0/, /width:\s*100%/, /height:\s*100%/, /z-index:\s*-1/, /pointer-events:\s*none/]) assert.match(canvas[1], re);
});

test('I-4b layout polish: balanced value wrapping (no lone "ms") and bars pinned to the tile bottom', () => {
  const c = impactCss();
  assert.match(c, /\.tile-value\s*\{[^}]*text-wrap:\s*balance/);
  assert.match(c, /\.bars\s*\{[^}]*margin-top:\s*auto/);
});

test('I-8 index.html wiring: impact.css after console.css, ebpf.js after console.js; nobody else mentions data-ebpf', () => {
  const h = html();
  const l = (s) => h.indexOf(s);
  assert.ok(l('<link href="style/console.css" rel="stylesheet">') >= 0);
  assert.ok(l('<link href="style/impact.css" rel="stylesheet">') > l('<link href="style/console.css" rel="stylesheet">'));
  assert.ok(l('<script type="module" src="assets/js/ebpf.js"></script>') > l('<script type="module" src="assets/js/console.js"></script>'));
  for (const f of ['assets/js/ui.js', 'assets/js/timeofday.js', 'assets/js/fx.js', 'assets/js/console.js', 'assets/js/console-engine.js']) assert.doesNotMatch(read(f), /data-ebpf|dataset\.ebpf/, f);
  assert.doesNotMatch(h.match(/<script>([\s\S]*?)<\/script>/)[1], /ebpf/, 'head theme script untouched');
});

// ------------------------------------------------------------------ I-5: ebpf-sim
function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
const finite = (o) => Object.values(o).every((v) => Number.isFinite(v));

test('I-5a ebpf-sim constants', () => {
  assert.equal(sim.MAX_PIXEL_ALPHA, 0.08, 'largest round value that keeps every text colour >= 4.5 (see I-7 and DESIGN Revision 4)');
  assert.equal(sim.MAX_DOTS, 48);
  assert.equal(sim.MAX_RINGS, 24);
  assert.equal(sim.LANES, 6);
  assert.equal(sim.PROBES, 4);
});

test('I-5b ebpf-sim: caps, bounds, intensities and finiteness over a long run', () => {
  const w = sim.createWorld(1280, 800, lcg(7), 1);
  let ringsSeen = 0;
  for (let i = 0; i < 5000; i++) {
    sim.step(w, 16 + (i % 7));
    const d = sim.describe(w);
    assert.ok(d.dots.length <= sim.MAX_DOTS && d.dots.length >= 4, 'dots');
    assert.ok(d.rings.length <= sim.MAX_RINGS, 'rings');
    ringsSeen = Math.max(ringsSeen, d.rings.length);
    assert.ok(d.lines.length >= sim.LANES + sim.PROBES, 'lane and probe lines');
    for (const l of d.lines) { assert.ok(finite(l)); assert.ok(l.intensity > 0 && l.intensity <= 1); }
    for (const p of [...d.dots, ...d.rings]) {
      assert.ok(finite(p), 'finite');
      assert.ok(p.intensity > 0 && p.intensity <= 1, 'intensity ' + p.intensity);
      assert.ok(p.r > 0 && p.r <= 14, 'radius ' + p.r);
      assert.ok(p.x >= -15 && p.x <= 1280 + 15 && p.y >= 0 && p.y <= 800, 'inside the canvas');
    }
  }
  assert.ok(ringsSeen > 0, 'probes do fire rings');
});

test('I-5c ebpf-sim: determinism, dt clamp, density and scaleDots, junk input', () => {
  const run = (seed) => { const w = sim.createWorld(900, 600, lcg(seed), 1); for (let i = 0; i < 300; i++) sim.step(w, 16); return JSON.stringify(sim.describe(w)); };
  assert.equal(run(3), run(3));
  assert.notEqual(run(3), run(4));
  const a = sim.createWorld(900, 600, lcg(1), 1);
  const b = sim.createWorld(900, 600, lcg(1), 1);
  sim.step(a, 100);
  sim.step(b, 1e9);
  assert.equal(JSON.stringify(sim.describe(a)), JSON.stringify(sim.describe(b)), 'dt is clamped to 100 ms');
  sim.step(b, -5); sim.step(b, NaN);
  assert.ok(Object.values(sim.describe(b)).every((list) => list.every(finite)));
  const full = sim.createWorld(900, 600, lcg(1), 1);
  const half = sim.createWorld(900, 600, lcg(1), 0.5);
  assert.equal(sim.describe(full).dots.length, 48);
  assert.equal(sim.describe(half).dots.length, 24);
  assert.equal(sim.describe(sim.createWorld(900, 600, lcg(1), 0)).dots.length >= 4, true, 'minimum 4 dots');
  assert.equal(sim.describe(sim.createWorld(900, 600, lcg(1), NaN)).dots.length, 48, 'NaN density -> 1');
  assert.equal(sim.describe(sim.createWorld(900, 600, lcg(1), 7)).dots.length, 48, 'density clamped to 1');
  sim.scaleDots(full, 0.5);
  assert.equal(sim.describe(full).dots.length, 24);
  sim.scaleDots(full, 0.01);
  assert.equal(sim.describe(full).dots.length, 4);
  sim.scaleDots(full, 5);
  assert.ok(sim.describe(full).dots.length <= 4, 'never grows');
  for (const [w, h] of [[0, 0], [-1, 5], [NaN, 5], [5, Infinity], [undefined, undefined]]) {
    const world = sim.createWorld(w, h, lcg(1), 1);
    assert.doesNotThrow(() => { sim.step(world, 16); sim.scaleDots(world, 0.5); });
    const d = sim.describe(world);
    assert.deepEqual([d.lines.length, d.dots.length, d.rings.length], [0, 0, 0], `empty world for ${w}x${h}`);
  }
  assert.doesNotThrow(() => { sim.step(null, 16); sim.describe(null); sim.scaleDots(null, 0.5); });
  assert.deepEqual(Object.keys(sim.describe(null)).sort(), ['dots', 'lines', 'rings']);
});

test('I-5d ebpf-sim parseColor table', () => {
  const p = sim.parseColor;
  assert.deepEqual(p('#fff'), [255, 255, 255]);
  assert.deepEqual(p('#5C9E1A'), [92, 158, 26]);
  assert.deepEqual(p('  #b7e045 '), [183, 224, 69]);
  assert.deepEqual(p('rgb(1, 2, 3)'), [1, 2, 3]);
  assert.deepEqual(p('rgba(10,20,30,0.5)'), [10, 20, 30]);
  for (const bad of ['', 'red', '#12', '#12345', '#gggggg', 'rgb(300, 0, 0)', 'rgb(1,2)', null, undefined, 42, {}]) assert.equal(p(bad), null, String(bad));
});

// ------------------------------------------------------------------ I-6: controller with a fake environment
function makeEnv(opts = {}) {
  const clock = { t: 0 };
  const rafs = new Map();
  let nextId = 1;
  const world = { hidden: false, reduced: false, stored: opts.stored ?? null, published: [], surfaces: [], created: 0, drawImages: 0, writes: [] };
  const rand = lcg(opts.seed || 11);
  const makeCtx = (kind, surface) => new Proxy({}, {
    get(_t, prop) {
      return (...args) => {
        surface.ops.push([kind, String(prop), ...args]);
        if (kind === 'visible' && prop === 'drawImage') { world.drawImages++; if (opts.drawThrows) throw new Error('drawImage'); }
        if (kind === 'scratch' && prop === 'clearRect' && opts.cost) clock.t += opts.cost;
      };
    },
    set(_t, prop, value) { surface.ops.push([kind, 'set:' + String(prop), value]); return true; },
  });
  const env = {
    now: () => clock.t,
    raf: (cb) => { const id = nextId++; rafs.set(id, cb); return id; },
    caf: (id) => { rafs.delete(id); },
    hidden: () => world.hidden,
    reducedMotion: () => world.reduced,
    read: () => { if (opts.readThrows) throw new Error('read'); return world.stored; },
    write: (v) => { if (opts.writeThrows) throw new Error('write'); world.stored = v; world.writes.push(v); },
    createSurface: () => {
      world.created++;
      if (opts.createThrows) throw new Error('createSurface');
      if (opts.noSurface) return null;
      const dpr = opts.dpr || 1;
      const surface = { ops: [], destroyed: false, width: Math.round(1280 * dpr), height: Math.round(800 * dpr), scratchCanvas: { id: 'scratch' } };
      surface.visibleCtx = makeCtx('visible', surface);
      surface.scratchCtx = makeCtx('scratch', surface);
      surface.resize = () => { if (opts.resizeThrows) throw new Error('resize'); };
      surface.destroy = () => { surface.destroyed = true; };
      world.surfaces.push(surface);
      return surface;
    },
    size: () => ({ w: 1280, h: 800, dpr: opts.dpr || 1 }),
    accent: () => [92, 158, 26],
    publish: (s) => world.published.push(s),
    random: opts.coincident ? () => 0 : rand,
  };
  // advance the fake clock in `step` ms increments; every pending raf fires once per increment
  const advance = (ms, step = 10) => {
    const end = clock.t + ms;
    while (clock.t + 1e-9 < end) {
      clock.t = Math.min(end, clock.t + step);
      const due = [...rafs.entries()];
      rafs.clear();
      for (const [, cb] of due) cb(clock.t);
    }
  };
  return { env, world, clock, advance, rafs, live: () => world.surfaces.filter((s) => !s.destroyed).length };
}
const boot = (opts) => { const h = makeEnv(opts); const c = createController(h.env); c.init(); return { ...h, c }; };

test('I-6a timeline: five seconds of VISIBLE time, hidden time never counts, resize never extends', () => {
  const t = boot();
  assert.equal(t.c.state(), 'running');
  t.advance(2000, 10);
  t.world.hidden = true; t.c.notifyVisibility();
  assert.equal(t.c.rafPending(), 0, 'no raf while hidden');
  t.advance(60000, 60000);
  t.world.hidden = false; t.c.notifyVisibility();
  assert.equal(t.clock.t, 62000);
  t.advance(2990, 10);
  assert.equal(t.c.state(), 'running', 'running at 64990');
  for (let i = 0; i < 100; i++) t.c.notifyResize();
  t.advance(10, 10);
  assert.equal(t.c.state(), 'frozen', 'frozen on the callback at 65000');
  assert.equal(t.c.visibleMs(), 5000);
  assert.equal(t.c.rafPending(), 0);
  assert.equal(t.live(), 1, 'the frozen frame stays on screen');
  assert.equal(t.world.published.at(-1), 'frozen');

  // hide and show between raf callbacks
  const u = boot();
  u.advance(1995, 5);
  u.world.hidden = true; u.c.notifyVisibility();
  u.advance(60008, 60008);
  u.world.hidden = false; u.c.notifyVisibility();
  assert.equal(u.clock.t, 62003);
  u.advance(3000, 5);
  assert.equal(u.c.state(), 'running', 'running at 65003');
  u.advance(5, 5);
  assert.equal(u.c.state(), 'frozen');
  assert.equal(u.c.visibleMs(), 5000);
  assert.equal(u.c.rafPending(), 0);
});

test('I-6a2 timeline: about 30 rendered frames per second at 60 Hz; frozen redraws on resize and accent', () => {
  const t = boot({ stored: 'on' });
  assert.equal(t.c.state(), 'running');
  const before = t.world.drawImages;
  t.advance(10000, 1000 / 60);
  const perSecond = (t.world.drawImages - before) / 10;
  assert.ok(perSecond >= 28 && perSecond <= 32, 'frames per second ' + perSecond);
  assert.equal(t.c.state(), 'running', 'continuous mode never freezes by time');
  const f = boot();
  f.advance(5000, 10);
  assert.equal(f.c.state(), 'frozen');
  const n = f.world.drawImages;
  f.c.notifyResize();
  assert.equal(f.world.drawImages, n + 1, 'one frame on resize while frozen');
  f.c.notifyAccent();
  assert.equal(f.world.drawImages, n + 2, 'one frame on accent change while frozen');
  assert.equal(f.c.rafPending(), 0);
});

test('I-6b lifecycle: modes, reduced motion, failures, idempotence', () => {
  // off before init: honoured, no surface ever created
  const h = makeEnv();
  const c = createController(h.env);
  c.setMode('off');
  c.init();
  assert.equal(c.state(), 'off');
  assert.equal(h.world.surfaces.length, 0);
  assert.equal(c.surfaceCount(), 0);
  assert.equal(h.world.stored, 'off');

  // init twice, repeated on/off
  const t = boot();
  t.c.init();
  assert.equal(t.c.surfaceCount(), 1);
  for (const m of ['on', 'on', 'off', 'off', 'on', 'junk', 42, null, undefined, 'off', 'on']) {
    t.c.setMode(m);
    assert.ok(t.c.surfaceCount() <= 1 && t.live() <= 1, 'one surface at most after ' + m);
    assert.ok(t.c.rafPending() <= 1, 'one raf at most after ' + m);
  }
  assert.equal(t.c.state(), 'running');
  t.c.setMode('off');
  assert.equal(t.c.state(), 'off');
  assert.equal(t.live(), 0);
  assert.equal(t.c.rafPending(), 0);
  assert.equal(t.world.published.at(-1), 'off');

  // reduced motion
  const r = makeEnv();
  r.world.reduced = true;
  const rc = createController(r.env);
  rc.init();
  assert.equal(rc.state(), 'off');
  assert.equal(r.world.surfaces.length, 0, 'no canvas while reduced motion matches');
  rc.setMode('on');
  assert.equal(rc.state(), 'off');
  assert.equal(r.world.stored, 'on', 'the choice is stored');
  r.world.reduced = false; rc.notifyReduced();
  assert.equal(rc.state(), 'running', 'stored on + reduced false -> running');
  r.world.reduced = true; rc.notifyReduced();
  assert.equal(rc.state(), 'off');
  assert.equal(r.live(), 0);
  assert.equal(rc.rafPending(), 0);

  // auto + reduced false after the deadline went by -> frozen directly
  const a = boot();
  a.advance(5000, 10);
  assert.equal(a.c.state(), 'frozen');
  a.world.reduced = true; a.c.notifyReduced();
  assert.equal(a.c.state(), 'off');
  a.world.reduced = false; a.c.notifyReduced();
  assert.equal(a.c.state(), 'frozen', 'visibleMs survives recreation');
  assert.equal(a.c.rafPending(), 0);
  assert.equal(a.c.surfaceCount(), 1);
  a.c.setMode('on');
  assert.equal(a.c.state(), 'running', 'bg on resumes after the auto freeze');
  assert.equal(a.c.rafPending(), 1);

  // stored 'off' at startup, and stored 'on'
  assert.equal(boot({ stored: 'off' }).c.state(), 'off');
  assert.equal(boot({ stored: 'on' }).c.state(), 'running');

  // storage that throws never throws out
  assert.doesNotThrow(() => { const s = boot({ readThrows: true, writeThrows: true }); s.c.setMode('on'); s.c.setMode('off'); });
  assert.equal(boot({ readThrows: true }).c.state(), 'running', 'unreadable storage -> auto');

  // destroy
  const d = boot();
  d.c.destroy();
  assert.equal(d.c.rafPending(), 0);
  assert.equal(d.c.surfaceCount(), 0);
  assert.equal(d.live(), 0);
  assert.equal(d.c.state(), 'off');
});

test('I-6c compositing: the visible canvas only gets clearRect and one drawImage at MAX_PIXEL_ALPHA per frame', () => {
  for (const coincident of [false, true]) {
    const t = boot({ stored: 'on', coincident });
    t.advance(3000, 10);
    const ops = t.world.surfaces[0].ops;
    const visible = ops.filter((o) => o[0] === 'visible');
    const names = new Set(visible.map((o) => o[1]));
    for (const n of names) assert.ok(['clearRect', 'drawImage', 'set:globalAlpha', 'setTransform', 'resetTransform'].includes(n), 'visible canvas received ' + n);
    const draws = visible.filter((o) => o[1] === 'drawImage').length;
    assert.ok(draws >= 20, 'frames drawn: ' + draws);
    assert.equal(visible.filter((o) => o[1] === 'clearRect').length >= draws, true);
    // every drawImage is preceded by globalAlpha = MAX_PIXEL_ALPHA (0.08) and followed by globalAlpha = 1
    visible.forEach((o, i) => {
      if (o[1] !== 'drawImage') return;
      assert.deepEqual(visible[i - 1].slice(1), ['set:globalAlpha', sim.MAX_PIXEL_ALPHA]);
      assert.deepEqual(visible[i + 1].slice(1), ['set:globalAlpha', 1]);
    });
    const scratchNames = new Set(ops.filter((o) => o[0] === 'scratch').map((o) => o[1]));
    assert.ok(scratchNames.has('arc'), 'primitives are drawn into the scratch canvas');
    assert.ok([...scratchNames].some((n) => n === 'stroke' || n === 'fill'));
  }
});

test('I-6c2 high-DPI: visible canvas calls use the surface PIXEL size, scratch calls use CSS size', () => {
  const t = boot({ stored: 'on', dpr: 1.5 });
  t.advance(500, 10);
  const ops = t.world.surfaces[0].ops;
  const visible = ops.filter((o) => o[0] === 'visible' && (o[1] === 'clearRect' || o[1] === 'drawImage'));
  assert.ok(visible.length >= 10);
  for (const o of visible) assert.deepEqual(o.slice(-4), [0, 0, 1920, 1200], o[1]);
  const scratchClears = ops.filter((o) => o[0] === 'scratch' && o[1] === 'clearRect');
  assert.ok(scratchClears.length >= 10);
  for (const o of scratchClears) assert.deepEqual(o.slice(-4), [0, 0, 1280, 800]);
});

test('I-6d throttle: halve the dots, then freeze (auto and on); retry keeps density 0.5', () => {
  for (const stored of [null, 'on']) {
    const t = boot({ stored, cost: 10 });
    assert.equal(t.c.density(), 1);
    t.advance(1400, 10);
    assert.equal(t.c.density(), 0.5, 'density halves after the first over-budget window');
    assert.equal(t.c.state(), 'running');
    t.advance(1400, 10);
    assert.equal(t.c.state(), 'frozen', 'frozen after the second window (stored=' + stored + ')');
    assert.equal(t.c.rafPending(), 0);
    const n = t.world.drawImages;
    t.c.setMode('on');
    assert.equal(t.c.state(), 'running', 'explicit bg on retries');
    assert.equal(t.c.density(), 0.5, 'density stays at 0.5');
    t.advance(2000, 10);
    assert.equal(t.c.state(), 'frozen', 'one more over-budget window freezes it again');
    const renders = t.world.drawImages - n;
    assert.ok(renders >= 30 && renders <= 33, 'retry renders one window: ' + renders);
  }
  const cheap = boot({ stored: 'on', cost: 1 });
  cheap.advance(6000, 10);
  assert.equal(cheap.c.density(), 1);
  assert.equal(cheap.c.state(), 'running');
});

test('I-6e failures inside the surface or the environment degrade to off without throwing', () => {
  const noCtx = boot({ noSurface: true });
  assert.equal(noCtx.c.state(), 'off');
  const create = boot({ createThrows: true });
  assert.equal(create.c.state(), 'off');
  assert.equal(create.c.surfaceCount(), 0);
  const calls = create.world.created;
  assert.doesNotThrow(() => create.c.setMode('on'));
  assert.equal(create.c.state(), 'off');
  assert.equal(create.world.created, calls, 'a failed surface is never retried');
  const nul = boot({ noSurface: true });
  const nulCalls = nul.world.created;
  assert.doesNotThrow(() => nul.c.setMode('on'));
  assert.equal(nul.c.state(), 'off');
  assert.equal(nul.world.created, nulCalls, 'a surface that could not be created (null) is never retried either');
  const draw = boot({ drawThrows: true });
  assert.equal(draw.c.state(), 'off');
  assert.equal(draw.live(), 0);
  const resize = boot({ stored: 'on', resizeThrows: true });
  assert.equal(resize.c.state(), 'running');
  assert.doesNotThrow(() => resize.c.notifyResize());
  assert.equal(resize.c.state(), 'off');
  assert.equal(resize.live(), 0);
  assert.equal(resize.c.rafPending(), 0);
});

test('I-6f the controller and the sim are pure: no DOM, window, storage, timers or raf words', () => {
  for (const f of ['assets/js/ebpf-controller.js', 'assets/js/ebpf-sim.js']) {
    const s = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    for (const w of ['document', 'window', 'localStorage', 'requestAnimationFrame', 'setTimeout', 'setInterval', 'innerHTML', 'eval(']) assert.ok(!s.includes(w), `${f} mentions ${w}`);
  }
  assert.match(read('assets/js/ebpf-controller.js'), /from '\.\/ebpf-sim\.js'/);
});

// ------------------------------------------------------------------ I-7: contrast with the canvas under the page
test('I-7 contrast: canvas at MAX_PIXEL_ALPHA under sections, Impact tiles and nav, every accent x theme', () => {
  const e = fx();
  assert.match(e, /main section, \.card \{\s*background-color: var\(--surface\);\s*background-color: color-mix\(in srgb, var\(--surface\) var\(--glass\), transparent\);/, 'generic .card rule is surface at --glass (what Impact tiles use)');
  const lightFx = blockAfter(e, /:root\s*\{/);
  const darkFx = blockAfter(e, /html\[data-theme="dark"\]\s*\{/);
  const mesh = num(lightFx, 'mesh');
  const glass = num(lightFx, 'glass');
  const glassNav = num(lightFx, 'glass-nav');
  const meshBound = 1 - (1 - mesh) ** 3;
  const A = sim.MAX_PIXEL_ALPHA;
  let checks = 0;
  for (const a of ['green', ...ACCENTS]) {
    for (const theme of ['light', 'dark']) {
      const t = resolved(a, theme);
      const f = theme === 'dark' ? darkFx : lightFx;
      const glossMax = num(f, 'gloss-a');
      const sheenMax = num(f, 'sheen-a');
      const glowMax = num(f, 'glow');
      const surface = rgb(t.surface), bg = rgb(t.bg), accent = rgb(t.accent);
      const meshBg = over(accent, meshBound, bg);
      const backdrops = [over(accent, A, meshBg), over(accent, A, bg)];
      const fg = ['text', 'muted', 'link'].map((k) => [k, rgb(t[k])]);
      const check = (color, label) => {
        checks++;
        for (const [k, c] of fg) assert.ok(ratioRgb(c, color) >= 4.5, `${a}/${theme} ${label}: ${k} = ${ratioRgb(c, color).toFixed(2)}`);
      };
      for (const g of [0, glossMax]) for (const s of [0, sheenMax]) for (const w of [0, glowMax]) {
        const dress = (c) => over(WHITE, s, over(accent, w, over(WHITE, g, c)));
        for (const B of backdrops) {
          const sec = dress(over(surface, glass, B));
          check(sec, 'section + canvas');
          check(dress(over(surface, glass, sec)), 'impact tile + canvas');
        }
        for (const B of [BLACK, WHITE, ...backdrops]) check(dress(over(surface, glassNav, B)), 'nav + canvas');
      }
    }
  }
  assert.ok(checks > 500, 'the loop really ran: ' + checks);
});

// ------------------------------------------------------------------ I-9: static checks of the DOM adapter
test('I-9 ebpf.js adapter (static): one-time wiring, guards, no HTML injection', () => {
  const raw = read('assets/js/ebpf.js');
  const s = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.match(s, /from '\.\/ebpf-controller\.js'/);
  assert.match(s, /from '\.\/ebpf-sim\.js'/);
  for (const needle of ['prefers-reduced-motion', 'visibilitychange', 'requestAnimationFrame', 'cancelAnimationFrame', 'MutationObserver', 'attributeFilter', 'aria-hidden', 'data-theme', 'data-accent', 'ebpf-bg', 'dataset.ebpf', 'Math.min(', '1.5', '150']) assert.ok(s.includes(needle), 'adapter mentions ' + needle);
  assert.match(s, /export function setBackground\(/);
  assert.match(s, /export function getBackgroundState\(/);
  for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'eval(', 'new Function', 'document.write', 'fetch(', 'XMLHttpRequest']) assert.ok(!s.includes(bad), 'adapter must not use ' + bad);
  assert.doesNotMatch(s, /addEventListener\(\s*['"](pointer|mouse|key|touch|click|focus)/, 'no pointer/keyboard listeners');
  assert.match(s, /localStorage[\s\S]{0,200}/);
  // every localStorage use sits inside a try block
  for (const m of s.matchAll(/localStorage/g)) {
    const before = s.slice(0, m.index);
    const lastTry = Math.max(-1, ...[...before.matchAll(/\btry\s*\{/g)].map((x) => x.index));
    const lastCatch = Math.max(-1, ...[...before.matchAll(/\bcatch\b/g)].map((x) => x.index));
    assert.ok(lastTry > lastCatch, 'localStorage outside a try block at ' + m.index);
  }
});

// ------------------------------------------------------------------ I-10: adapter failure tests (fake browser globals)
const GLOBAL_NAMES = ['window', 'document', 'matchMedia', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'innerWidth', 'innerHeight', 'devicePixelRatio', 'addEventListener', 'removeEventListener', 'performance'];
let caseNo = 0;
async function withBrowser(opts, fn) {
  const saved = new Map(GLOBAL_NAMES.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  const rafs = new Map();
  let nextId = 1;
  const body = { children: [], appendChild(el) { this.children.push(el); el.parentNode = this; return el; }, removeChild(el) { this.children = this.children.filter((c) => c !== el); el.parentNode = null; return el; } };
  const ctx = new Proxy({}, { get(_t, prop) { return () => { if (prop === 'drawImage' && opts.drawThrows) throw new Error('drawImage'); }; }, set() { return true; } });
  const makeCanvas = () => {
    const canvas = { tagName: 'CANVAS', style: {}, attrs: {}, parentNode: null, id: '', setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, remove() { if (this.parentNode) this.parentNode.removeChild(this); }, getContext() { if (opts.getContextThrows) throw new Error('getContext'); return ctx; } };
    let w = 0;
    Object.defineProperty(canvas, 'width', { get: () => w, set: (v) => { if (opts.sizingThrows) throw new Error('width'); w = v; } });
    canvas.height = 0;
    return canvas;
  };
  const doc = {
    hidden: false,
    body: opts.noBody ? null : body,
    documentElement: { dataset: {}, setAttribute() {}, getAttribute() { return null; } },
    createElement: () => makeCanvas(),
    getElementById: (id) => body.children.find((c) => c.id === id) || null,
    addEventListener() {},
    removeEventListener() {},
  };
  const define = (n, v) => Object.defineProperty(globalThis, n, { value: v, configurable: true, writable: true });
  define('document', doc);
  define('window', globalThis);
  define('addEventListener', () => {});
  define('removeEventListener', () => {});
  define('innerWidth', 1280);
  define('innerHeight', 800);
  define('devicePixelRatio', 2);
  define('performance', { now: () => Date.now() });
  define('requestAnimationFrame', (cb) => { const id = nextId++; rafs.set(id, cb); return id; });
  define('cancelAnimationFrame', (id) => { rafs.delete(id); });
  define('getComputedStyle', () => ({ getPropertyValue: () => '#5c9e1a' }));
  define('MutationObserver', class { observe() {} disconnect() {} });
  if (!opts.noMatchMedia) define('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  else Object.defineProperty(globalThis, 'matchMedia', { value: undefined, configurable: true, writable: true });
  if (opts.storageThrows) Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('storage'); }, configurable: true });
  else define('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  try {
    const mod = await import(`../assets/js/ebpf.js?case=${++caseNo}`);
    return await fn({ mod, body, rafs });
  } finally {
    for (const [n, d] of saved) { if (d) Object.defineProperty(globalThis, n, d); else delete globalThis[n]; }
  }
}
const canvases = (body) => body.children.filter((c) => c.id === 'ebpf-bg');

test('I-10 adapter: a healthy browser gets exactly one canvas and one raf chain', async () => {
  await withBrowser({}, ({ mod, body, rafs }) => {
    assert.equal(typeof mod.setBackground, 'function');
    assert.equal(canvases(body).length, 1);
    assert.equal(canvases(body)[0].attrs['aria-hidden'], 'true');
    assert.deepEqual([canvases(body)[0].width, canvases(body)[0].height], [1920, 1200], 'pixel size = CSS size x min(dpr 2, cap 1.5)');
    assert.equal(rafs.size, 1);
    assert.equal(mod.getBackgroundState(), 'running');
    assert.doesNotThrow(() => mod.setBackground('on'));
    assert.equal(canvases(body).length, 1);
    assert.equal(rafs.size, 1);
    mod.setBackground('off');
    assert.equal(canvases(body).length, 0);
    assert.equal(rafs.size, 0);
    assert.equal(mod.getBackgroundState(), 'off');
  });
});

for (const [name, opts] of [
  ['getContext throws', { getContextThrows: true }],
  ['drawImage throws on the first frame', { drawThrows: true }],
  ['canvas sizing throws', { sizingThrows: true }],
  ['document.body is missing', { noBody: true }],
]) {
  test(`I-10 adapter failure: ${name} -> import survives, state off, nothing left behind`, async () => {
    await withBrowser(opts, ({ mod, body, rafs }) => {
      assert.equal(typeof mod.setBackground, 'function');
      for (const m of ['on', 'off', 'junk', undefined, 42]) assert.doesNotThrow(() => mod.setBackground(m), String(m));
      assert.equal(mod.getBackgroundState(), 'off');
      assert.equal(canvases(body).length, 0, 'no partial canvas');
      assert.equal(rafs.size, 0, 'no live raf');
    });
  });
}

for (const [name, opts] of [['matchMedia is undefined', { noMatchMedia: true }], ['localStorage throws', { storageThrows: true }]]) {
  test(`I-10 adapter: ${name} -> import survives with a valid state and at most one canvas and raf`, async () => {
    await withBrowser(opts, ({ mod, body, rafs }) => {
      assert.doesNotThrow(() => { mod.setBackground('on'); mod.setBackground('off'); mod.setBackground('on'); });
      assert.ok(['off', 'running', 'frozen'].includes(mod.getBackgroundState()));
      assert.ok(canvases(body).length <= 1);
      assert.ok(rafs.size <= 1);
    });
  });
}

test('I-10 console.js imports the adapter at top level and calls it inside try/catch; no custom event', () => {
  const s = read('assets/js/console.js');
  assert.match(s, /^import \{[^}]*\bsetBackground\b[^}]*\} from '\.\/ebpf\.js';/m);
  assert.match(s, /try\s*\{[^}]*setBackground\(/);
  assert.doesNotMatch(s, /ebpf:set|CustomEvent/);
});
