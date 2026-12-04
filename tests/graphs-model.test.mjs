// Spec for assets/js/graphs-model.js (pure). Source of truth: .ram-status/graphs-stage3-20261203c/DESIGN.md
// sections 3 and CLARIFICATIONS (Revision 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  FLAME_NOTE, TRACE_NOTE, LOOP_NOTE, LOOP_STAGES,
  clean, shorten, monthIndex, slug, uniqueSlugs, buildFlame, buildTrace, buildCluster, buildLoop,
} from '../assets/js/graphs-model.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

// ------------------------------------------------------------------ the real page, parsed without a DOM
const decode = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
function site() {
  const html = read('index.html');
  const skillsBlock = html.match(/<ul class="skills">([\s\S]*?)<\/ul>/)[1];
  const skills = [...skillsBlock.matchAll(/<li><strong>([\s\S]*?)<\/strong><span>([\s\S]*?)<\/span><\/li>/g)]
    .map((m) => ({ name: decode(m[1]), items: decode(m[2]).split(',').map((s) => s.trim()).filter(Boolean) }));
  const lis = (block) => [...block.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => decode(m[1]));
  const summary = lis(html.match(/<section id="summary">[\s\S]*?<ul class="bullets">([\s\S]*?)<\/ul>/)[1]);
  const ops = lis(html.match(/<ul id="ops-list" class="bullets">([\s\S]*?)<\/ul>/)[1]);
  const projects = JSON.parse(read('data/projects.json'));
  return { skills, summary, ops, text: [...summary, ...ops].join(' '), projects };
}
const S = site();

// ------------------------------------------------------------------ invariants shared by every flame test
function checkFlame(model, label = '') {
  const { nodes, rows, depth } = model;
  assert.equal(new Set(nodes.map((n) => n.id)).size, nodes.length, label + ' ids unique');
  nodes.forEach((n, i) => assert.equal(n.id, 'f' + i, label + ' ids are f<index> in pre-order'));
  const leaves = nodes.filter((n) => n.kind === 'leaf');
  assert.equal(rows, leaves.length, label + ' rows = leaf count');
  leaves.forEach((n, i) => { assert.equal(n.span, 1, label + ' leaf span'); assert.equal(n.row, i, label + ' leaf rows are 0..n-1 in order'); });
  assert.equal(depth, nodes.length ? Math.max(...nodes.map((n) => n.depth)) + 1 : 0, label + ' depth');
  nodes.forEach((n, i) => {
    if (n.kind === 'leaf') return;
    let j = i + 1; let sum = 0; let first = null;
    for (; j < nodes.length && nodes[j].depth > n.depth; j++) {
      if (nodes[j].kind === 'leaf') { sum += 1; if (first === null) first = nodes[j].row; }
    }
    assert.equal(n.span, sum, `${label} ${n.id} span = leaves beneath`);
    assert.equal(n.row, first, `${label} ${n.id} row = first leaf row`);
    assert.ok(n.span >= 1);
  });
  nodes.forEach((n) => assert.ok(['root', 'group', 'category', 'year', 'leaf'].includes(n.kind)));
  return leaves;
}
const flat = (m) => m.nodes.map((n) => [n.id, n.label, n.short, n.depth, n.row, n.span, n.kind, n.tone]);

// ------------------------------------------------------------------ constants
test('GM-1 constants are exact', () => {
  assert.equal(FLAME_NOTE, 'Height is the number of listed items, not time.');
  assert.equal(TRACE_NOTE, 'Each project bar sits at the month it is dated. Durations are not published, so project bars are one month wide. Year and Projects bars cover the first to last dated project inside them.');
  assert.equal(LOOP_NOTE, 'A simplification of how I use telemetry. The wording is quoted from the Summary and Reliability sections.');
  assert.deepEqual(LOOP_STAGES.map((s) => ({ ...s })), [
    { id: 'observe', label: 'Observe', phrase: 'distributed tracing (Odigos, eBPF, OpenTelemetry)' },
    { id: 'detect', label: 'Detect', phrase: 'latency root-cause detection, performance-regression alerts and cost optimization' },
    { id: 'assist', label: 'Assist', phrase: 'LLM-based assistants (Ollama, LangChain, vector search)' },
    { id: 'act', label: 'Act', phrase: 'tracing and profiling checks in pipelines to catch performance regressions before release' },
  ]);
  assert.ok(Object.isFrozen(LOOP_STAGES));
  LOOP_STAGES.forEach((s) => assert.ok(Object.isFrozen(s)));
});

// ------------------------------------------------------------------ helpers
test('GM-2 clean(): trims, rejects non-strings and blanks, cuts at 200 with an ellipsis', () => {
  assert.equal(clean('  a b  '), 'a b');
  for (const bad of ['', '   ', '\n\t', 5, null, undefined, {}, [], true, NaN]) assert.equal(clean(bad), null, String(bad));
  assert.equal(clean('x'.repeat(200)), 'x'.repeat(200));
  assert.equal(clean('x'.repeat(201)), 'x'.repeat(199) + '…');
  assert.equal(clean('x'.repeat(5000)).length, 200);
  assert.equal(clean(' ' + 'y'.repeat(200) + ' '), 'y'.repeat(200), 'trim happens before the length check');
});

test('GM-3 shorten(): text before the first " - ", else the whole title', () => {
  assert.equal(shorten('Quill - AI writing assistant for your clipboard'), 'Quill');
  assert.equal(shorten('A - B - C'), 'A');
  assert.equal(shorten('Jmeter Plugin for Slack Integration'), 'Jmeter Plugin for Slack Integration');
  assert.equal(shorten(' - leading'), ' - leading', 'an empty prefix keeps the whole title');
  assert.equal(shorten('Hyphen-ated word'), 'Hyphen-ated word');
  assert.equal(shorten(''), '');
});

test('GM-4 monthIndex(): only YYYY-MM', () => {
  assert.equal(monthIndex('2026-10'), 2026 * 12 + 9);
  assert.equal(monthIndex('2016-03'), 2016 * 12 + 2);
  assert.equal(monthIndex('0001-01'), 12);
  assert.equal(monthIndex('2020-12') - monthIndex('2020-01'), 11);
  for (const bad of ['2020', '2020-13', '2020-00', '2020-1', '20-10', '2020-10-01', ' 2020-10', '2020-10 ', 'x', '', null, undefined, 202010, {}]) assert.equal(monthIndex(bad), null, String(bad));
});

test('GM-5 slug() and uniqueSlugs()', () => {
  assert.equal(slug('Operating Systems'), 'operating-systems');
  assert.equal(slug('Web UI Profiling'), 'web-ui-profiling');
  assert.equal(slug('C++'), 'c');
  assert.equal(slug('  --x--  '), 'x');
  assert.equal(slug(''), 'item');
  assert.equal(slug('日本語'), 'item');
  assert.equal(slug('a'.repeat(50)), 'a'.repeat(40));
  assert.equal(slug('a'.repeat(39) + '-b'), 'a'.repeat(39), 'trimmed again after the cut');
  assert.equal(slug(null), 'item');
  assert.deepEqual(uniqueSlugs(['a-b', 'a b', 'a-b-2', 'a b']), ['a-b', 'a-b-2', 'a-b-2-2', 'a-b-3']);
  assert.deepEqual(uniqueSlugs([]), []);
  assert.deepEqual(uniqueSlugs(['x', 'x', 'x']), ['x', 'x-2', 'x-3']);
  assert.deepEqual(uniqueSlugs(['', '日本', '']), ['item', 'item-2', 'item-3']);
});

// ------------------------------------------------------------------ flame
const FX_SKILLS = [{ name: 'Lang', items: ['Py', 'Go'] }, { name: 'Tools', items: ['git'] }];
const FX_PROJECTS = [
  { title: 'A - x', date: '2026-10' }, { title: 'b', date: '2026-10' }, { title: 'C', date: '2025-01' }, { title: 'D' },
];

test('GM-6 buildFlame: exact tree for a small fixture (pre-order, rows, spans, kinds, short)', () => {
  const m = buildFlame({ skills: FX_SKILLS, projects: FX_PROJECTS });
  assert.equal(m.rows, 7);
  assert.equal(m.depth, 4);
  assert.deepEqual(flat(m), [
    ['f0', 'Skills and projects', 'Skills and projects', 0, 0, 7, 'root', 0],
    ['f1', 'Skills', 'Skills', 1, 0, 3, 'group', 0],
    ['f2', 'Lang', 'Lang', 2, 0, 2, 'category', 1],
    ['f3', 'Py', 'Py', 3, 0, 1, 'leaf', 1],
    ['f4', 'Go', 'Go', 3, 1, 1, 'leaf', 1],
    ['f5', 'Tools', 'Tools', 2, 2, 1, 'category', 2],
    ['f6', 'git', 'git', 3, 2, 1, 'leaf', 2],
    ['f7', 'Projects', 'Projects', 1, 3, 4, 'group', 0],
    ['f8', '2026', '2026', 2, 3, 2, 'year', 2],
    ['f9', 'A - x', 'A', 3, 3, 1, 'leaf', 2],
    ['f10', 'b', 'b', 3, 4, 1, 'leaf', 2],
    ['f11', '2025', '2025', 2, 5, 1, 'year', 1],
    ['f12', 'C', 'C', 3, 5, 1, 'leaf', 1],
    ['f13', 'Undated', 'Undated', 2, 6, 1, 'year', 0],
    ['f14', 'D', 'D', 3, 6, 1, 'leaf', 0],
  ]);
  checkFlame(m, 'fixture');
});

test('GM-7 buildFlame: only skills, only projects, nothing, and a category without items', () => {
  const a = buildFlame({ skills: FX_SKILLS, projects: [] });
  assert.deepEqual(a.nodes.filter((n) => n.depth === 1).map((n) => n.label), ['Skills']);
  checkFlame(a, 'skills only');
  const b = buildFlame({ skills: [], projects: FX_PROJECTS });
  assert.deepEqual(b.nodes.filter((n) => n.depth === 1).map((n) => n.label), ['Projects']);
  checkFlame(b, 'projects only');
  for (const input of [{}, { skills: [], projects: [] }, undefined, null, 5, 'x', [], { skills: 'x', projects: 7 }]) {
    assert.deepEqual(buildFlame(input), { rows: 0, depth: 0, nodes: [] }, JSON.stringify(input));
  }
  const e = buildFlame({ skills: [{ name: 'Empty', items: [] }], projects: [] });
  assert.deepEqual(flat(e), [
    ['f0', 'Skills and projects', 'Skills and projects', 0, 0, 1, 'root', 0],
    ['f1', 'Skills', 'Skills', 1, 0, 1, 'group', 0],
    ['f2', 'Empty', 'Empty', 2, 0, 1, 'leaf', 1],
  ]);
  assert.equal(e.depth, 3);
  checkFlame(e, 'empty category');
});

test('GM-8 buildFlame ordering: years newest first and Undated last; titles case-folded; input order breaks ties', () => {
  const m = buildFlame({
    skills: [],
    projects: [
      { title: 'zeta', date: '2019-05' }, { title: 'Alpha', date: '2019-05' }, { title: 'mid', date: '2022-01' },
      { title: 'none-1' }, { title: 'old', date: '2010-02' }, { title: 'bad', date: '2020-13' }, { title: 'none-2', date: null },
    ],
  });
  assert.deepEqual(m.nodes.filter((n) => n.kind === 'year').map((n) => n.label), ['2022', '2019', '2010', 'Undated']);
  assert.deepEqual(m.nodes.filter((n) => n.kind === 'leaf').map((n) => n.label), ['mid', 'Alpha', 'zeta', 'old', 'bad', 'none-1', 'none-2'],
    'undated projects come after the dated ones, sorted by case-folded title');
  const tie1 = buildFlame({ skills: [], projects: [{ title: 'b', date: '2020-01' }, { title: 'B', date: '2020-01' }] });
  assert.deepEqual(tie1.nodes.filter((n) => n.kind === 'leaf').map((n) => n.label), ['b', 'B']);
  const tie2 = buildFlame({ skills: [], projects: [{ title: 'B', date: '2020-01' }, { title: 'b', date: '2020-01' }] });
  assert.deepEqual(tie2.nodes.filter((n) => n.kind === 'leaf').map((n) => n.label), ['B', 'b']);
});

test('GM-9 buildFlame normalisation: malformed entries skipped one by one, dedupe is per category and case-sensitive, duplicate categories kept', () => {
  const m = buildFlame({
    skills: [null, 5, 'x', [], { name: 5 }, { name: '  ' }, { name: 'ok', items: 'notarray' },
      { name: 'ok2', items: [1, null, 'a', 'a', 'A', ' a ', '', '  '] }, { name: 'ok2', items: ['a'] }],
    projects: [null, 7, 'p', { title: 5 }, { title: '  ' }, { title: ' keep ', date: '2020-01' }],
  });
  assert.deepEqual(m.nodes.filter((n) => n.depth === 2 && n.row < 4).map((n) => [n.label, n.kind]),
    [['ok', 'leaf'], ['ok2', 'category'], ['ok2', 'category']], 'a category without items is a leaf; duplicate category names are kept');
  const lbls = m.nodes.map((n) => n.label);
  assert.deepEqual(lbls.filter((l) => ['a', 'A'].includes(l)), ['a', 'A', 'a'], 'ok2 keeps a and A once each (trimmed duplicates removed); the second ok2 category keeps its own a');
  assert.ok(lbls.includes('keep'), 'project title is trimmed');
  assert.equal(m.nodes.filter((n) => n.kind === 'category').length, 2);
  checkFlame(m, 'hostile');
});

test('GM-9b items that become identical only after truncation are de-duplicated', () => {
  const a = 'x'.repeat(205) + 'A'; const b = 'x'.repeat(205) + 'B';
  const m = buildFlame({ skills: [{ name: 'k', items: [a, b] }], projects: [] });
  assert.deepEqual(m.nodes.filter((n) => n.kind === 'leaf').map((n) => n.label), ['x'.repeat(199) + '…']);
  assert.equal(buildCluster({ skills: [{ name: 'k', items: [a, b] }] }).podCount, 1);
});

test('GM-10 buildFlame caps: 40 categories, 60 items each, 200 projects, applied after skipping and dedupe', () => {
  const skills = Array.from({ length: 45 }, (_, i) => ({ name: 'c' + i, items: Array.from({ length: 70 }, (_, j) => 'i' + j) }));
  const projects = Array.from({ length: 300 }, (_, i) => ({ title: 'p' + i, date: '2020-01' }));
  const m = buildFlame({ skills, projects });
  assert.equal(m.nodes.filter((n) => n.kind === 'category').length, 40);
  assert.equal(m.nodes.filter((n) => n.kind === 'leaf').length, 40 * 60 + 200);
  checkFlame(m, 'caps');
  const dupes = buildFlame({ skills: [{ name: 'x', items: [...Array.from({ length: 100 }, () => 'same'), 'other'] }], projects: [] });
  assert.deepEqual(dupes.nodes.filter((n) => n.kind === 'leaf').map((n) => n.label), ['same', 'other'], 'dedupe happens before the cap');
  const skipped = buildFlame({ skills: [...Array.from({ length: 10 }, () => null), ...Array.from({ length: 40 }, (_, i) => ({ name: 'k' + i, items: ['x'] }))], projects: [] });
  assert.equal(skipped.nodes.filter((n) => n.kind === 'category').length, 40, 'malformed entries do not use up the cap');
});

test('GM-11 buildFlame: 200/201-character labels', () => {
  const t200 = 'T'.repeat(200); const t201 = 'U'.repeat(201);
  const m = buildFlame({ skills: [{ name: 'N'.repeat(201), items: ['i'.repeat(201), 'j'.repeat(200)] }], projects: [{ title: t200, date: '2020-01' }, { title: t201, date: '2020-02' }] });
  const labels = m.nodes.map((n) => n.label);
  assert.ok(labels.includes('N'.repeat(199) + '…'));
  assert.ok(labels.includes('i'.repeat(199) + '…'));
  assert.ok(labels.includes('j'.repeat(200)));
  assert.ok(labels.includes(t200));
  assert.ok(labels.includes('U'.repeat(199) + '…'));
  checkFlame(m, 'long');
});

test('GM-12 buildFlame is deterministic, pure and does not mutate its input', () => {
  const input = { skills: JSON.parse(JSON.stringify(S.skills)), projects: JSON.parse(JSON.stringify(S.projects)) };
  const frozen = JSON.stringify(input);
  const a = buildFlame(input); const b = buildFlame(input);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(input), frozen);
  Object.freeze(input.skills); input.skills.forEach((s) => { Object.freeze(s); Object.freeze(s.items); }); Object.freeze(input.projects); input.projects.forEach(Object.freeze);
  assert.doesNotThrow(() => buildFlame(input));
});

test('GM-13 buildFlame on the REAL page: every label is verbatim input, leaf count matches, invariants hold', () => {
  const m = buildFlame({ skills: S.skills, projects: S.projects });
  const leaves = checkFlame(m, 'real');
  const itemTotal = S.skills.reduce((n, s) => n + new Set(s.items).size, 0);
  assert.equal(leaves.length, itemTotal + S.projects.length);
  const constants = new Set(['Skills and projects', 'Skills', 'Projects', 'Undated']);
  const names = new Set(S.skills.map((s) => s.name));
  const items = new Set(S.skills.flatMap((s) => s.items));
  const titles = new Set(S.projects.map((p) => p.title));
  const years = new Set(S.projects.map((p) => p.date.slice(0, 4)));
  for (const n of m.nodes) {
    const ok = constants.has(n.label) || (n.kind === 'category' && names.has(n.label)) || (n.kind === 'leaf' && (items.has(n.label) || titles.has(n.label))) || (n.kind === 'year' && years.has(n.label));
    assert.ok(ok, 'not verbatim: ' + n.label);
    if (n.kind === 'leaf' && titles.has(n.label)) assert.ok(n.label.startsWith(n.short), 'short is a prefix: ' + n.label);
    else assert.equal(n.short, n.label);
  }
  assert.equal(m.nodes.filter((n) => n.kind === 'category').length, S.skills.length);
  assert.deepEqual(m.nodes.filter((n) => n.kind === 'year').map((n) => n.label), ['2026', '2025', '2024', '2022', '2019', '2018', '2017', '2016']);
  const lang = m.nodes.find((n) => n.label === 'Languages');
  assert.equal(lang.span, 4);
  assert.equal(m.nodes.find((n) => n.label === 'Monitoring').span, 2);
  assert.equal(m.rows, 22 + 13, 'about 22 skill items and 13 projects');
});

test('GM-14 buildFlame fuzz: 300 seeded random inputs never throw and always satisfy the invariants', () => {
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const words = ['a', 'B', 'c d', 'Go', ' go ', '', 'x'.repeat(250), 'é', '<img>', '0'];
  const pick = (arr) => arr[rnd(arr.length)];
  const junk = [null, undefined, 3, 'str', {}, [], true];
  for (let iter = 0; iter < 300; iter++) {
    const skills = Array.from({ length: rnd(8) }, () => (rnd(6) === 0 ? pick(junk) : { name: pick(words), items: rnd(5) === 0 ? pick(junk) : Array.from({ length: rnd(7) }, () => (rnd(6) === 0 ? pick(junk) : pick(words))) }));
    const projects = Array.from({ length: rnd(10) }, () => (rnd(6) === 0 ? pick(junk) : { title: pick(words), date: pick(['2020-01', '2020-13', '2019-07', null, undefined, '2021', '2022-12']) }));
    let m;
    assert.doesNotThrow(() => { m = buildFlame({ skills, projects }); }, 'iteration ' + iter);
    checkFlame(m, 'fuzz ' + iter);
  }
});

// ------------------------------------------------------------------ trace
const FX_TRACE = [
  { title: 'P1', date: '2020-01', details: ['d1', 'd2'] },
  { title: 'P2 - long', date: '2020-12', private: true },
  { title: 'P3', date: '2021-06' },
  { title: 'Nodate' },
  { title: 'Bad', date: '2021-13' },
];

test('GM-15 buildTrace: exact model for a fixture', () => {
  const t = buildTrace({ projects: FX_TRACE });
  assert.deepEqual(t.axis.startMonth, '2020-01');
  assert.equal(t.axis.endMonth, '2021-06');
  assert.equal(t.axis.months, 18);
  assert.deepEqual(t.axis.ticks, [{ label: '2020', at: 0 }, { label: '2021', at: 12 / 18 }]);
  assert.deepEqual(t.spans.map((s) => [s.id, s.title, s.short, s.date, s.details, s.private]), [
    ['t0', 'P3', 'P3', '2021-06', [], false],
    ['t1', 'P2 - long', 'P2', '2020-12', [], true],
    ['t2', 'P1', 'P1', '2020-01', ['d1', 'd2'], false],
  ]);
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  close(t.spans[0].start, 17 / 18); close(t.spans[1].start, 11 / 18); close(t.spans[2].start, 0);
  t.spans.forEach((s) => close(s.width, 1 / 18));
  assert.deepEqual(t.undated, ['Nodate', 'Bad']);
});

test('GM-16 buildTrace edge cases: single project, same month, no dated project, empty and hostile input', () => {
  const one = buildTrace({ projects: [{ title: 'Only', date: '2024-05' }] });
  assert.equal(one.axis.months, 1);
  assert.equal(one.spans[0].start, 0);
  assert.equal(one.spans[0].width, 1);
  assert.deepEqual(one.axis.ticks, [{ label: '2024', at: 0 }]);
  const same = buildTrace({ projects: [{ title: 'b', date: '2026-10' }, { title: 'a', date: '2026-10' }] });
  assert.deepEqual(same.spans.map((s) => s.title), ['a', 'b']);
  assert.equal(same.spans[0].start, same.spans[1].start);
  const none = buildTrace({ projects: [{ title: 'x' }, { title: 'y', date: 'soon' }] });
  assert.deepEqual(none, { axis: null, spans: [], undated: ['x', 'y'], rows: [], summary: null });
  for (const input of [undefined, null, 5, 'x', [], {}, { projects: 'x' }, { projects: [] }]) assert.deepEqual(buildTrace(input), { axis: null, spans: [], undated: [], rows: [], summary: null }, JSON.stringify(input));
  const hostile = buildTrace({ projects: [null, 4, { title: 5, date: '2020-01' }, { title: 'ok', date: '2020-01', details: 'nope' }, { title: 'ok2', date: '2020-02', details: ['a', 5, '', ' b ', null], private: 'yes' }] });
  assert.deepEqual(hostile.spans.map((s) => [s.title, s.details, s.private]), [['ok2', ['a', 'b'], false], ['ok', [], false]], 'private only when strictly true; bad details dropped');
});

test('GM-17 buildTrace tick thinning: at most 6 ticks, first always kept, every k-th year', () => {
  const years = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ title: 'p' + (from + i), date: `${from + i}-03` }));
  const labels = (a, b) => buildTrace({ projects: years(a, b) }).axis.ticks.map((t) => t.label);
  assert.deepEqual(labels(2020, 2024), ['2020', '2021', '2022', '2023', '2024']);
  assert.deepEqual(labels(2020, 2025), ['2020', '2021', '2022', '2023', '2024', '2025']);
  assert.deepEqual(labels(2020, 2026), ['2020', '2022', '2024', '2026'], '7 ticks: k = ceil(7/6) = 2');
  assert.deepEqual(labels(2014, 2026), ['2014', '2017', '2020', '2023', '2026'], '13 ticks: k = ceil(13/6) = 3');
});

test('GM-18 buildTrace on the REAL data: 13 spans, 128 months, 6 ticks, bounds, order, details verbatim', () => {
  const t = buildTrace({ projects: S.projects });
  assert.equal(t.spans.length, 13);
  assert.equal(t.axis.startMonth, '2016-03');
  assert.equal(t.axis.endMonth, '2026-10');
  assert.equal(t.axis.months, 128);
  assert.deepEqual(t.axis.ticks.map((x) => x.label), ['2016', '2018', '2020', '2022', '2024', '2026']);
  assert.equal(t.axis.ticks[0].at, 0);
  t.axis.ticks.forEach((x) => assert.ok(x.at >= 0 && x.at <= 1));
  t.spans.forEach((s) => { assert.ok(s.start >= 0 && s.start + s.width <= 1 + 1e-12, s.title); assert.equal(s.width, 1 / 128); });
  const dates = t.spans.map((s) => s.date);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'newest first');
  assert.deepEqual(t.spans.slice(0, 2).map((s) => s.date), ['2026-10', '2026-10']);
  assert.ok(t.spans[0].title.localeCompare(t.spans[1].title, 'en', { sensitivity: 'base' }) < 0, 'ties by title');
  for (const s of t.spans) {
    const src = S.projects.find((p) => p.title === s.title);
    assert.ok(src, 'title is verbatim: ' + s.title);
    assert.deepEqual(s.details, src.details || []);
    assert.equal(s.private, src.private === true);
  }
  assert.equal(t.spans.filter((s) => s.private).length, S.projects.filter((p) => p.private === true).length);
  assert.deepEqual(t.undated, []);
  t.spans.forEach((s, i) => assert.equal(s.id, 't' + i));
});

test('GM-19 buildTrace fuzz: bounds hold for random dated projects', () => {
  let seed = 99;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let i = 0; i < 200; i++) {
    const projects = Array.from({ length: 1 + rnd(15) }, (_, k) => ({ title: 'p' + k, date: `${1990 + rnd(50)}-${String(1 + rnd(12)).padStart(2, '0')}` }));
    const t = buildTrace({ projects });
    assert.ok(t.axis.months >= 1);
    t.spans.forEach((s) => assert.ok(s.start >= 0 && s.start + s.width <= 1 + 1e-12));
    assert.ok(t.axis.ticks.length >= 1 && t.axis.ticks.length <= 6);
    assert.equal(t.axis.ticks[0].at, 0);
    t.axis.ticks.forEach((x) => assert.ok(x.at >= 0 && x.at <= 1));
  }
});

test('GM-16b flame tones: categories by index, leaves inherit, years by ascending distinct-year rank, neutral roots, wrap after 8', () => {
  const nine = buildFlame({ skills: Array.from({ length: 9 }, (_, i) => ({ name: 'c' + i, items: ['i' + i] })), projects: [] });
  const cats = nine.nodes.filter((n) => n.kind === 'category');
  assert.deepEqual(cats.map((n) => n.tone), [1, 2, 3, 4, 5, 6, 7, 8, 1]);
  const leaves = nine.nodes.filter((n) => n.kind === 'leaf');
  assert.deepEqual(leaves.map((n) => n.tone), cats.map((n) => n.tone), 'a leaf takes its category tone');
  const many = buildFlame({ skills: [], projects: Array.from({ length: 10 }, (_, i) => ({ title: 'p' + i, date: `${2010 + i}-05` })) });
  const years = many.nodes.filter((n) => n.kind === 'year');
  assert.deepEqual(years.map((n) => [n.label, n.tone]), [['2019', 2], ['2018', 1], ['2017', 8], ['2016', 7], ['2015', 6], ['2014', 5], ['2013', 4], ['2012', 3], ['2011', 2], ['2010', 1]], 'rank among distinct years ascending: 2010 is tone 1, wrap after 8');
  for (const n of [...nine.nodes, ...many.nodes].filter((x) => ['root', 'group'].includes(x.kind))) assert.equal(n.tone, 0, n.kind);
  const undated = buildFlame({ skills: [], projects: [{ title: 'u' }, { title: 'd', date: '2020-01' }] });
  assert.equal(undated.nodes.find((n) => n.label === 'Undated').tone, 0);
  assert.equal(undated.nodes.find((n) => n.label === 'u').tone, 0);
  assert.equal(undated.nodes.find((n) => n.label === '2020').tone, 1);
  const real = buildFlame({ skills: S.skills, projects: S.projects });
  for (const n of real.nodes) assert.ok(Number.isInteger(n.tone) && n.tone >= 0 && n.tone <= 8, n.id);
  assert.equal(new Set(real.nodes.filter((n) => n.kind === 'year').map((n) => n.tone)).size, 8, '8 distinct years, 8 distinct tones');
});

test('GM-16c trace rows and summary: exact fixture (root, years newest first with derived parent bars, spans)', () => {
  const t = buildTrace({ projects: FX_TRACE });
  assert.deepEqual(t.summary, { count: 3, startMonth: '2020-01', endMonth: '2021-06', years: 2 });
  assert.deepEqual(t.rows.map((r) => [r.id, r.kind, r.depth, r.title, r.short, r.count, r.tone]), [
    ['r', 'root', 0, 'Projects', 'Projects', 3, 0],
    ['y2021', 'year', 1, '2021', '2021', 1, 2],
    ['t0', 'span', 2, 'P3', 'P3', undefined, 2],
    ['y2020', 'year', 1, '2020', '2020', 2, 1],
    ['t1', 'span', 2, 'P2 - long', 'P2', undefined, 1],
    ['t2', 'span', 2, 'P1', 'P1', undefined, 1],
  ]);
  const close = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-12, `${m}: ${a} vs ${b}`);
  const by = (id) => t.rows.find((r) => r.id === id);
  close(by('r').start, 0, 'root start'); close(by('r').width, 1, 'root width');
  close(by('y2021').start, 17 / 18, 'y2021 start'); close(by('y2021').width, 1 / 18, 'single-project year is one month wide');
  close(by('y2020').start, 0, 'y2020 start'); close(by('y2020').width, 12 / 18, 'y2020 covers Jan to Dec');
  const span = by('t2');
  assert.deepEqual([span.index, span.date, span.details, span.private], [2, '2020-01', ['d1', 'd2'], false]);
  assert.equal(by('t1').private, true);
  assert.deepEqual(t.spans.map((s) => [s.id, s.year, s.tone]), [['t0', 2021, 2], ['t1', 2020, 1], ['t2', 2020, 1]]);
});

test('GM-16d trace rows on the REAL data: 1 root + 8 years + 13 spans, 8 tones, parent bars cover their children', () => {
  const t = buildTrace({ projects: S.projects });
  assert.equal(t.rows.length, 1 + 8 + 13);
  assert.deepEqual(t.summary, { count: 13, startMonth: '2016-03', endMonth: '2026-10', years: 8 });
  assert.equal(t.rows[0].count, 13);
  assert.equal(new Set(t.spans.map((s) => s.tone)).size, 8);
  const eps = 1e-12;
  for (const row of t.rows) assert.ok(row.start >= 0 && row.start + row.width <= 1 + eps && row.width > 0, row.id);
  for (const year of t.rows.filter((r) => r.kind === 'year')) {
    const kids = t.spans.filter((s) => String(s.year) === year.title);
    assert.equal(kids.length, year.count);
    assert.ok(Math.abs(Math.min(...kids.map((k) => k.start)) - year.start) < eps, year.id + ' starts at its first child');
    assert.ok(Math.abs(Math.max(...kids.map((k) => k.start + k.width)) - (year.start + year.width)) < eps, year.id + ' ends at its last child');
    kids.forEach((k) => assert.equal(k.tone, year.tone));
  }
  const order = t.rows.map((r) => r.kind);
  assert.equal(order[0], 'root');
  let at = 1;
  for (const y of t.rows.filter((r) => r.kind === 'year')) {
    assert.equal(t.rows[at].id, y.id, 'year row precedes its spans'); at += 1;
    for (let k = 0; k < y.count; k++) { assert.equal(t.rows[at].kind, 'span'); assert.equal(String(t.rows[at].year), y.title); at += 1; }
  }
  assert.equal(at, t.rows.length);
  const years = t.rows.filter((r) => r.kind === 'year').map((r) => Number(r.title));
  assert.deepEqual(years, [...years].sort((a, b) => b - a), 'years newest first');
});

// ------------------------------------------------------------------ cluster
test('GM-20 buildCluster: namespaces, pods, ids, slugs, counts', () => {
  const c = buildCluster({ skills: [{ name: 'Operating Systems', items: ['Ubuntu', 'Kali Linux'] }, { name: 'Empty', items: [] }, { name: 'Web UI Profiling', items: ['Yslow'] }] });
  assert.equal(c.podCount, 3);
  assert.deepEqual(c.namespaces.map((n) => [n.id, n.name, n.slug, n.pods.map((p) => [p.id, p.name, p.slug])]), [
    ['n0', 'Operating Systems', 'operating-systems', [['p0-0', 'Ubuntu', 'ubuntu'], ['p0-1', 'Kali Linux', 'kali-linux']]],
    ['n1', 'Empty', 'empty', []],
    ['n2', 'Web UI Profiling', 'web-ui-profiling', [['p2-0', 'Yslow', 'yslow']]],
  ]);
});

test('GM-21 buildCluster: duplicate names get unique slugs, items deduped, hostile input safe', () => {
  const dup = buildCluster({ skills: [{ name: 'A', items: ['x'] }, { name: 'A', items: ['x'] }] });
  assert.deepEqual(dup.namespaces.map((n) => n.slug), ['a', 'a-2']);
  assert.equal(dup.podCount, 2);
  const ns = buildCluster({ skills: ['a-b', 'a b', 'a-b-2', 'a b'].map((name) => ({ name, items: [] })) });
  assert.deepEqual(ns.namespaces.map((n) => n.slug), ['a-b', 'a-b-2', 'a-b-2-2', 'a-b-3']);
  const pods = buildCluster({ skills: [{ name: 'k', items: ['a-b', 'a b', 'a-b-2', 'a b'] }] });
  assert.deepEqual(pods.namespaces[0].pods.map((p) => [p.name, p.slug]), [['a-b', 'a-b'], ['a b', 'a-b-2'], ['a-b-2', 'a-b-2-2']], 'duplicate "a b" removed by dedupe first');
  assert.equal(pods.podCount, 3);
  for (const input of [undefined, null, 5, 'x', [], {}, { skills: 'x' }, { skills: [null, 3, {}, { name: 5 }] }]) assert.deepEqual(buildCluster(input), { namespaces: [], podCount: 0 }, JSON.stringify(input));
  const big = buildCluster({ skills: Array.from({ length: 50 }, (_, i) => ({ name: 'c' + i, items: Array.from({ length: 80 }, (_, j) => 'i' + j) })) });
  assert.equal(big.namespaces.length, 40);
  assert.equal(big.podCount, 40 * 60);
});

test('GM-22 buildCluster on the REAL page: 6 namespaces, verbatim names, unique slugs', () => {
  const c = buildCluster({ skills: S.skills });
  assert.equal(c.namespaces.length, 6);
  assert.deepEqual(c.namespaces.map((n) => n.name), S.skills.map((s) => s.name));
  assert.equal(new Set(c.namespaces.map((n) => n.slug)).size, 6);
  assert.equal(c.podCount, S.skills.reduce((n, s) => n + new Set(s.items).size, 0));
  for (const ns of c.namespaces) {
    assert.equal(new Set(ns.pods.map((p) => p.slug)).size, ns.pods.length);
    ns.pods.forEach((p) => assert.match(p.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/));
  }
  assert.ok(c.namespaces.flatMap((n) => n.pods.map((p) => p.name)).includes('Kubernetes'));
});

test('GM-22b buildCluster tones: namespace by index (wraps after 8), pods inherit', () => {
  const c = buildCluster({ skills: Array.from({ length: 10 }, (_, i) => ({ name: 'n' + i, items: ['a', 'b'] })) });
  assert.deepEqual(c.namespaces.map((n) => n.tone), [1, 2, 3, 4, 5, 6, 7, 8, 1, 2]);
  for (const ns of c.namespaces) ns.pods.forEach((p) => assert.equal(p.tone, ns.tone));
});

// ------------------------------------------------------------------ loop
test('GM-23 buildLoop on the REAL page resolves all four captions verbatim', () => {
  const l = buildLoop({ text: S.text });
  assert.deepEqual(l.stages.map((s) => s.id), ['observe', 'detect', 'assist', 'act']);
  for (const s of l.stages) {
    assert.equal(s.caption, s.phrase, s.id + ' resolves (if this fails the page copy changed: update LOOP_STAGES phrases)');
    assert.ok(S.text.includes(s.caption));
    assert.deepEqual(Object.keys(s).sort(), ['caption', 'id', 'label', 'phrase']);
  }
});

test('GM-24 buildLoop: no match -> null, whitespace is collapsed, matching is case-sensitive, bad input safe', () => {
  assert.deepEqual(buildLoop({ text: 'nothing relevant here' }).stages.map((s) => s.caption), [null, null, null, null]);
  const spaced = 'We use distributed   tracing\n(Odigos,\teBPF, OpenTelemetry) and more';
  const l = buildLoop({ text: spaced });
  assert.equal(l.stages[0].caption, 'distributed tracing (Odigos, eBPF, OpenTelemetry)', 'caption is the canonical phrase');
  assert.deepEqual(l.stages.slice(1).map((s) => s.caption), [null, null, null]);
  assert.equal(buildLoop({ text: 'DISTRIBUTED TRACING (ODIGOS, EBPF, OPENTELEMETRY)' }).stages[0].caption, null);
  for (const bad of [undefined, null, 5, {}, [], ['distributed tracing (Odigos, eBPF, OpenTelemetry)']]) assert.deepEqual(buildLoop({ text: bad }).stages.map((s) => s.caption), [null, null, null, null], String(bad));
  for (const input of [undefined, null, 5, 'x']) assert.equal(buildLoop(input).stages.length, 4, String(input));
  assert.deepEqual(buildLoop({ text: S.text }).stages.map((s) => s.label), ['Observe', 'Detect', 'Assist', 'Act']);
});

// ------------------------------------------------------------------ purity
test('GM-25 the module has no DOM, network, clock, randomness or storage', () => {
  const src = read('assets/js/graphs-model.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  assert.doesNotMatch(src, /\b(document|window|navigator|localStorage|sessionStorage|fetch|XMLHttpRequest|setTimeout|setInterval|requestAnimationFrame)\b/);
  assert.doesNotMatch(src, /Date\.now|new Date|Math\.random|performance\.now/);
  assert.doesNotMatch(src, /^\s*import\s/m, 'imports nothing');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|\beval\s*\(|new Function/);
});
