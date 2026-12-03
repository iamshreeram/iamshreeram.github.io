// Behavioural spec for assets/js/timeofday.js (createTimeOfDay). Source of truth:
// .ram-status/time-of-day-accent-20261203a/DESIGN.md (Revision 3, section 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accentForHour, nextBoundaryMs } from '../assets/js/lib.js';
import { createTimeOfDay } from '../assets/js/timeofday.js';

const at = (h, m = 0, s = 0, ms = 0) => new Date(2026, 5, 10, h, m, s, ms);

// A fake browser: clock, timer registry, accent attribute, event targets. Nothing is real.
function world({ start = at(8), accent = 'green', preview = null, hidden = false } = {}) {
  const w = {
    time: start.getTime(), accent, writes: [], timers: new Map(), nextId: 1, listeners: {}, hidden, cleared: 0,
    throwNow: false, throwSet: false, throwSetTimeout: false,
  };
  w.env = {
    now: () => { if (w.throwNow) throw new Error('now'); return new Date(w.time); },
    getAccent: () => w.accent,
    setAccent: (a) => { if (w.throwSet) throw new Error('setAccent'); w.writes.push(a); w.accent = a; },
    previewHour: () => preview,
    hidden: () => w.hidden,
    setTimeout: (fn, ms) => { if (w.throwSetTimeout) throw new Error('setTimeout'); const id = w.nextId++; w.timers.set(id, { fn, ms, at: w.time + ms }); return id; },
    clearTimeout: (id) => { w.cleared++; w.timers.delete(id); },
    listen: (type, fn) => { (w.listeners[type] = w.listeners[type] || []).push(fn); },
  };
  w.fire = (type) => { for (const f of w.listeners[type] || []) f(); };
  w.live = () => w.timers.size;
  w.only = () => { assert.equal(w.timers.size, 1, 'exactly one live timer'); return [...w.timers.values()][0]; };
  w.runTimer = () => { const [id, t] = [...w.timers.entries()][0]; w.timers.delete(id); w.time = Math.max(w.time, t.at); t.fn(); };
  w.listenerCount = () => Object.values(w.listeners).reduce((n, a) => n + a.length, 0);
  return w;
}
const start = (opts) => { const w = world(opts); const c = createTimeOfDay(w.env); c.init(); return { w, c }; };

test('TD-0 importing the module in node has no side effects and exports the controller factory', () => {
  assert.equal(typeof createTimeOfDay, 'function');
  assert.equal(typeof globalThis.document, 'undefined');
});

test('TD-1 init applies the right accent for each of the 24 hours, writes only on change, installs one timer and two listeners', () => {
  for (let h = 0; h < 24; h++) {
    const { w } = start({ start: at(h, 15), accent: 'green' });
    assert.equal(w.accent, accentForHour(h), 'hour ' + h);
    assert.deepEqual(w.writes, accentForHour(h) === 'green' ? [] : [accentForHour(h)], 'writes only when it differs, hour ' + h);
    const t = w.only();
    assert.ok(t.ms >= 1000 && t.ms <= 900000, `delay ${t.ms} at ${h}:15`);
    assert.deepEqual(Object.keys(w.listeners).sort(), ['pageshow', 'visibilitychange']);
    assert.equal(w.listenerCount(), 2);
  }
});

test('TD-2 the delay is min(next boundary + 250 ms, 15 min), never below 1 s', () => {
  const cases = [[at(10, 59, 30), 30250], [at(8), 900000], [at(5), 900000], [at(10, 59, 59, 900), 1250], [at(20, 59, 59), 1250], [at(4, 59, 59), 1250], [at(23, 59, 59), 900000]];
  for (const [when, want] of cases) {
    const { w } = start({ start: when, accent: accentForHour(when.getHours()) });
    assert.equal(w.only().ms, want, when.toTimeString());
    assert.equal(w.only().ms, Math.min(nextBoundaryMs(when) + 250, 900000));
  }
  for (let m = 0; m < 24 * 60; m += 7) {
    const when = at(Math.floor(m / 60), m % 60, 13);
    const { w } = start({ start: when, accent: accentForHour(when.getHours()) });
    const ms = w.only().ms;
    assert.ok(ms >= 1000 && ms <= 900000, `${m}: ${ms}`);
  }
});

test('TD-3 crossing a boundary: the timer fires, the accent changes once, exactly one successor timer', () => {
  const { w } = start({ start: at(10, 59, 30), accent: 'amber' });
  assert.deepEqual(w.writes, []);
  w.runTimer();
  assert.deepEqual(w.writes, ['violet']);
  assert.equal(w.accent, 'violet');
  w.only();
  w.runTimer(); // an early re-check inside the same window must not write again
  assert.deepEqual(w.writes, ['violet']);
  w.only();
});

test('TD-4 evening to night: green means the attribute is removed, which the controller asks for with setAccent("green")', () => {
  const { w } = start({ start: at(20, 59, 50), accent: 'rose' });
  w.runTimer();
  assert.deepEqual(w.writes, ['green']);
  w.only();
});

test('TD-5 repeated visible visibilitychange and pageshow events never accumulate timers or writes; hidden events do nothing', () => {
  const { w } = start({ start: at(12) , accent: 'violet' });
  const first = w.only();
  for (let i = 0; i < 5; i++) { w.fire('visibilitychange'); w.only(); w.fire('pageshow'); w.only(); }
  assert.deepEqual(w.writes, []);
  w.hidden = true;
  const clearedBefore = w.cleared;
  const before = w.only();
  w.fire('visibilitychange');
  assert.equal(w.cleared, clearedBefore, 'a hidden visibilitychange touches nothing');
  assert.equal(w.only(), before);
  assert.equal(before.at, first.at);
  w.fire('pageshow'); // pageshow always refreshes, even when reported hidden
  w.only();
});

test('TD-6 after a long sleep a resume event corrects the accent and recomputes the deadline from the new time', () => {
  const a = start({ start: at(8), accent: 'amber' });
  a.w.time = at(19).getTime();
  a.w.fire('visibilitychange');
  assert.deepEqual(a.w.writes, ['rose']);
  const t = a.w.only();
  assert.equal(t.ms, Math.min(nextBoundaryMs(at(19)) + 250, 900000));
  assert.equal(t.at, a.w.time + t.ms);

  const b = start({ start: at(8), accent: 'amber' });
  b.w.time = at(22, 30).getTime();
  b.w.fire('pageshow');
  assert.deepEqual(b.w.writes, ['green']);
  b.w.only();

  const c = start({ start: at(22), accent: 'green' });
  c.w.time = at(12, 0).getTime() + 24 * 3600000; // next day at noon
  c.w.fire('pageshow');
  assert.deepEqual(c.w.writes, ['violet']);
});

test('TD-7 no redundant attribute writes while nothing changes', () => {
  const { w } = start({ start: at(12), accent: 'violet' });
  for (let i = 0; i < 4; i++) { w.fire('visibilitychange'); w.fire('pageshow'); w.runTimer(); }
  assert.deepEqual(w.writes, []);
});

test('TD-8 a valid preview hour (0..23, including 0) is static: no write, no timer, no listener', () => {
  for (const p of [0, 1, 14, 23]) {
    const { w } = start({ start: at(3), accent: 'green', preview: p });
    assert.deepEqual(w.writes, [], 'preview ' + p);
    assert.equal(w.live(), 0, 'preview ' + p);
    assert.equal(w.listenerCount(), 0, 'preview ' + p);
  }
});

test('TD-9 an invalid preview value is ignored and the controller runs normally', () => {
  for (const p of [24, -1, 7.5, NaN, 'x', '14', undefined, Infinity, {}, []]) {
    const { w } = start({ start: at(8), accent: 'green', preview: p });
    assert.equal(w.accent, 'amber', String(p));
    w.only();
    assert.equal(w.listenerCount(), 2, String(p));
  }
});

test('TD-10 failures never throw out of a callback and never leak or multiply timers', () => {
  // now() throws on init: nothing escapes, one 60 s fallback timer
  const a = world({ start: at(8) });
  a.throwNow = true;
  const ca = createTimeOfDay(a.env);
  assert.doesNotThrow(() => ca.init());
  assert.equal(a.only().ms, 60000);

  // a pending normal timer, then now() fails while resume events keep arriving
  const { w } = start({ start: at(8), accent: 'amber' });
  const normal = w.only();
  assert.ok(normal.ms > 60000);
  w.throwNow = true;
  for (let i = 0; i < 3; i++) {
    assert.doesNotThrow(() => w.fire('pageshow'));
    assert.equal(w.only().ms, 60000, 'single fallback timer after pageshow #' + i);
    assert.doesNotThrow(() => w.fire('visibilitychange'));
    assert.equal(w.only().ms, 60000, 'single fallback timer after visibilitychange #' + i);
  }
  w.throwNow = false;
  w.time = at(13).getTime();
  w.runTimer();
  assert.equal(w.accent, 'violet', 'recovered and corrected the accent');
  const next = w.only();
  assert.equal(next.ms, Math.min(nextBoundaryMs(at(13)) + 250, 900000), 'normal deadline again');

  // setAccent throws: scheduling still happens
  const s = start({ start: at(8), accent: 'amber' });
  s.w.throwSet = true;
  s.w.time = at(13).getTime();
  assert.doesNotThrow(() => s.w.fire('pageshow'));
  assert.equal(s.w.accent, 'amber', 'could not write');
  assert.equal(s.w.only().ms, Math.min(nextBoundaryMs(at(13)) + 250, 900000), 'still rescheduled');
  s.w.throwSet = false;
  s.w.fire('pageshow');
  assert.equal(s.w.accent, 'violet');
  s.w.only();

  // setTimeout itself throws: nothing escapes, no leak, recovers afterwards
  const t = start({ start: at(8), accent: 'amber' });
  t.w.throwSetTimeout = true;
  assert.doesNotThrow(() => t.w.fire('pageshow'));
  assert.equal(t.w.live(), 0, 'old timer was cancelled first, new one could not be created');
  t.w.throwSetTimeout = false;
  t.w.fire('pageshow');
  t.w.only();
});

test('TD-11 the timer callback itself is guarded: an exception inside it still reschedules', () => {
  const { w } = start({ start: at(10, 59, 55), accent: 'amber' });
  w.throwSet = true;
  assert.doesNotThrow(() => w.runTimer());
  assert.equal(w.only().ms >= 1000, true);
  w.throwSet = false;
  w.runTimer();
  assert.equal(w.accent, 'violet');
  w.only();
});
