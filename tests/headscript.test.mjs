// The inline <head> script (runs before first paint) is a deliberate copy of accentForHour().
// These tests execute the REAL script from index.html in a node:vm sandbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { accentForHour, ACCENT_SCHEDULE, parsePreviewHour } from '../assets/js/lib.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const SCRIPT = html.match(/<script>(try\{[\s\S]*?)<\/script>/)[1];

function runHead({ hour = 12, search = '', theme = null, getItemThrows = false, removeItemThrows = false, noStorage = false } = {}) {
  const removed = [];
  const dataset = {};
  class FakeDate { getHours() { return hour; } }
  const sandbox = {
    document: { documentElement: { dataset } },
    location: { search },
    Date: FakeDate,
  };
  if (!noStorage) {
    sandbox.localStorage = {
      getItem(k) { if (getItemThrows) throw new Error('blocked'); return k === 'theme' ? theme : null; },
      removeItem(k) { removed.push(k); if (removeItemThrows) throw new Error('blocked'); },
    };
  }
  vm.runInNewContext(SCRIPT, sandbox);
  return { accent: dataset.accent === undefined ? 'green' : dataset.accent, hasAttr: 'accent' in dataset, theme: dataset.theme, removed };
}

test('H-1 the head script equals accentForHour for all 24 hours (green = attribute absent)', () => {
  for (let h = 0; h < 24; h++) {
    const r = runHead({ hour: h });
    assert.equal(r.accent, accentForHour(h), 'hour ' + h);
    assert.equal(r.hasAttr, accentForHour(h) !== 'green', 'attribute only for non-green, hour ' + h);
  }
  assert.deepEqual(ACCENT_SCHEDULE.map((w) => w.accent), ['amber', 'violet', 'rose', 'green']);
});

test('H-2 valid ?hour=N previews win over the clock; first occurrence wins', () => {
  for (let h = 0; h < 24; h++) assert.equal(runHead({ hour: 3, search: '?hour=' + h }).accent, accentForHour(h), 'preview ' + h);
  assert.equal(runHead({ hour: 3, search: '?x=1&hour=14&y=2' }).accent, 'violet');
  assert.equal(runHead({ hour: 3, search: '?hour=14&hour=19' }).accent, 'violet', 'first occurrence wins');
  assert.equal(runHead({ hour: 3, search: '?hour=19&hour=14' }).accent, 'rose', 'first occurrence wins');
});

test('H-3 invalid previews are ignored and the clock is used', () => {
  // the clock hour (2 = green) differs from what the rejected value would give when mis-read (07 -> amber, 24/99 -> n/a, 014 -> violet)
  for (const bad of ['?hour=24', '?hour=-1', '?hour=7.5', '?hour=x', '?hour=07', '?hour=', '?hour=14x', '?hour=%31%34', '?hour=1 4', '?Hour=14', '?hours=14', '?hour=99', '?hour=014', '?hour=0014']) {
    assert.equal(runHead({ hour: 2, search: bad }).accent, 'green', bad + ' falls back to the clock (02:00 = green)');
    assert.equal(runHead({ hour: 8, search: bad }).accent, 'amber', bad + ' falls back to the clock (08:00 = amber)');
  }
  assert.equal(runHead({ hour: 8, search: '' }).accent, 'amber');
});

test('H-3b the head script and parsePreviewHour agree on every query string', () => {
  const queries = ['', '?', '?hour=0', '?hour=5', '?hour=14', '?hour=23', '?hour=24', '?hour=07', '?hour=7', '?hour=014', '?hour=x', '?hour=14&hour=3', '?hour=3&hour=14', '?a=1&hour=19', '?hour=%31%34', '?Hour=14', '?hour='];
  for (const q of queries) {
    const p = parsePreviewHour(q);
    for (const clock of [2, 8, 13, 19]) {
      const want = p === null ? accentForHour(clock) : accentForHour(p);
      assert.equal(runHead({ hour: clock, search: q }).accent, want, `${JSON.stringify(q)} @clock ${clock}`);
    }
  }
});

test('H-4 storage failures never change the accent (blocked getItem and removeItem, or no localStorage at all)', () => {
  for (const opts of [{ getItemThrows: true }, { removeItemThrows: true }, { getItemThrows: true, removeItemThrows: true }, { noStorage: true }]) {
    for (const [hour, want] of [[8, 'amber'], [13, 'violet'], [19, 'rose'], [2, 'green']]) {
      assert.equal(runHead({ hour, ...opts }).accent, want, JSON.stringify(opts) + ' @' + hour);
    }
    assert.equal(runHead({ hour: 3, search: '?hour=14', ...opts }).accent, 'violet', 'preview 14 -> violet even with storage unavailable ' + JSON.stringify(opts));
    assert.equal(runHead({ ...opts }).theme, 'dark', 'dark fallback still applies');
  }
});

test('H-5 saved theme: light/dark applied, invalid ignored, dark fallback, stale accent key cleared', () => {
  assert.equal(runHead({ theme: 'light' }).theme, 'light');
  assert.equal(runHead({ theme: 'dark' }).theme, 'dark');
  for (const bad of ['purple', '', 'LIGHT', null]) assert.equal(runHead({ theme: bad }).theme, 'dark', String(bad));
  const r = runHead({});
  assert.deepEqual(r.removed, ['accent'], 'a stale saved accent is removed');
});
