// Spec for assets/js/graphs.js (renderers + controller), plus the static contracts for the markup, CSS and wiring.
// Source of truth: .ram-status/graphs-stage3-20261203c/DESIGN.md (sections 1, 4, 5, 6, CLARIFICATIONS).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { renderFlame, renderTrace, renderCluster, renderLoop, initGraphs } from '../assets/js/graphs.js';
import {
  FLAME_NOTE, TRACE_NOTE, LOOP_NOTE, buildFlame, buildTrace, buildCluster, buildLoop,
} from '../assets/js/graphs-model.js';
import { FakeDocument, byClass, byTag, findAll, hasClass, kids, classes } from './helpers/fakedom.mjs';
import { ACCENTS, resolved, rgb, ratioRgb, blockAfter, base, fx, over, hexTokens } from './helpers/color.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const SVG_NS = 'http://www.w3.org/2000/svg';

const SK = [{ name: 'Lang', items: ['Py', 'Go'] }, { name: 'Tools', items: ['git'] }];
const PJ = [
  { title: 'A - x', date: '2026-10', details: ['one', 'two'] }, { title: 'b', date: '2026-10', private: true },
  { title: 'C', date: '2025-01' }, { title: 'D' },
];
const TEXT = 'We built distributed tracing (Odigos, eBPF, OpenTelemetry) and LLM-based assistants (Ollama, LangChain, vector search).';
const kidsOf = (el) => kids(el);
const cls = (el, name) => assert.ok(hasClass(el, name), `${el.tagName} has class ${name}; got "${el.getAttribute('class')}"`);

// ================================================================== renderers
test('GR-1 renderFlame: one frame per node with grid placement, labels, counts, roles', () => {
  const doc = new FakeDocument();
  const model = buildFlame({ skills: SK, projects: PJ });
  const el = renderFlame(doc, model);
  assert.equal(el.tagName, 'div');
  cls(el, 'graph'); cls(el, 'flame');
  assert.equal(el.getAttribute('role'), 'list');
  assert.equal(el.getAttribute('aria-label'), 'Flame graph of skills and projects');
  const frames = kidsOf(el);
  assert.equal(frames.length, model.nodes.length);
  model.nodes.forEach((n, i) => {
    const f = frames[i];
    assert.equal(f.tagName, 'div', n.id);
    cls(f, 'frame'); cls(f, 'frame-d' + n.depth);
    if (n.tone >= 1) cls(f, 'tone-' + n.tone); else assert.equal(classes(f).some((c) => c.startsWith('tone-')), false, n.id + ' neutral frames have no tone class');
    assert.equal(f.getAttribute('role'), 'listitem');
    assert.equal(f.style.gridRow, `${n.row + 1} / span ${n.span}`, n.id);
    assert.equal(f.style.gridColumn, String(n.depth + 1), n.id);
    assert.equal(f.getAttribute('title'), n.label);
    const labels = kidsOf(f);
    assert.equal(labels.length, 1);
    cls(labels[0], 'frame-label');
    assert.equal(labels[0].tagName, 'span');
    const want = n.kind === 'category' || n.kind === 'year' ? `${n.short} (${n.span})` : n.short;
    assert.equal(labels[0].textContent, want, n.id);
  });
  assert.equal(frames[2].textContent, 'Lang (2)');
  assert.equal(frames[8].textContent, '2026 (2)');
  assert.equal(frames[9].textContent, 'A', 'project leaves show the short title');
  assert.equal(frames[9].getAttribute('title'), 'A - x', 'and carry the full title');
  assert.equal(frames[0].textContent, 'Skills and projects', 'root has no count suffix');
  assert.equal(frames[1].textContent, 'Skills', 'groups have no count suffix');
});

test('GR-2 every renderer returns the same empty state for an empty model, and never throws on garbage', () => {
  const doc = new FakeDocument();
  const empties = [
    renderFlame(doc, buildFlame({})), renderTrace(doc, buildTrace({})), renderCluster(doc, buildCluster({})), renderLoop(doc, { stages: [] }),
  ];
  for (const el of empties) {
    assert.equal(el.tagName, 'div');
    cls(el, 'graph'); cls(el, 'graph-empty');
    const p = kidsOf(el);
    assert.equal(p.length, 1);
    assert.equal(p[0].tagName, 'p');
    cls(p[0], 'graph-empty-text');
    assert.equal(p[0].textContent, 'Nothing to show yet.');
  }
  for (const fn of [renderFlame, renderTrace, renderCluster, renderLoop]) {
    for (const garbage of [undefined, null, 5, 'x', {}, { nodes: 'x' }, { spans: null }, { namespaces: 3 }, { stages: {} }]) {
      let el;
      assert.doesNotThrow(() => { el = fn(new FakeDocument(), garbage); }, `${fn.name}(${JSON.stringify(garbage)})`);
      assert.ok(el && hasClass(el, 'graph'), fn.name + ' still returns a graph element');
    }
  }
});

const TRACE_DATED = PJ.filter((p) => p.date);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

test('GR-3 renderTrace: summary, axis, a row per model row with swatch/meta/track/bar, gridlines on the track', () => {
  const doc = new FakeDocument();
  const model = buildTrace({ projects: TRACE_DATED });
  assert.deepEqual(model.undated, []);
  const el = renderTrace(doc, model);
  cls(el, 'graph'); cls(el, 'trace');
  const [summary, axis, list, undated] = kidsOf(el);
  assert.equal(undated, undefined, 'no undated line');
  assert.equal(summary.tagName, 'p'); cls(summary, 'trace-summary');
  assert.equal(summary.textContent, '3 projects · 2025-01 to 2026-10 · colour = year');
  cls(axis, 'trace-axis');
  assert.equal(axis.getAttribute('aria-hidden'), 'true');
  const [spacer, ticks] = kidsOf(axis);
  cls(spacer, 'trace-spacer'); cls(ticks, 'trace-lane'); cls(ticks, 'trace-ticks');
  const tickEls = kidsOf(ticks);
  assert.equal(tickEls.length, model.axis.ticks.length);
  model.axis.ticks.forEach((t, i) => { cls(tickEls[i], 'trace-tick'); assert.equal(tickEls[i].style.left, `${t.at * 100}%`); assert.equal(tickEls[i].textContent, t.label); });
  assert.equal(list.tagName, 'ol'); cls(list, 'trace-list');
  const rows = kidsOf(list);
  assert.equal(rows.length, model.rows.length);
  assert.equal(rows.length, 6);
  const nTicks = model.axis.ticks.length;
  model.rows.forEach((row, i) => {
    const li = rows[i];
    assert.equal(li.tagName, 'li');
    cls(li, 'span'); cls(li, 'span-' + row.kind); cls(li, 'span-d' + row.depth);
    if (row.tone >= 1) cls(li, 'tone-' + row.tone); else assert.equal(classes(li).some((c) => c.startsWith('tone-')), false, row.id);
    const [head, details] = kidsOf(li);
    cls(head, 'span-head');
    assert.equal(head.getAttribute('title'), row.title);
    const [meta, track] = kidsOf(head);
    assert.equal(kidsOf(head).length, 2, 'head has exactly two children: meta and track');
    cls(meta, 'span-meta'); cls(track, 'span-track'); cls(track, 'trace-lane');
    assert.equal(track.getAttribute('aria-hidden'), 'true');
    const trackKids = kidsOf(track);
    assert.equal(trackKids.length, 1, 'the track holds exactly one bar');
    const bar = trackKids[0];
    cls(bar, 'span-bar');
    if (row.kind === 'span') assert.equal(hasClass(bar, 'span-bar-group'), false); else cls(bar, 'span-bar-group');
    assert.equal(bar.style.left, `${row.start * 100}%`);
    assert.equal(bar.style.width, `${row.width * 100}%`);
    assert.equal(track.style.backgroundRepeat, 'no-repeat');
    assert.equal(track.style.backgroundSize, Array(nTicks).fill('1px 100%').join(', '));
    assert.equal(track.style.backgroundPosition, model.axis.ticks.map((t) => `${t.at * 100}% 0`).join(', '));
    assert.equal(track.style.backgroundImage, Array(nTicks).fill('linear-gradient(var(--border), var(--border))').join(', '));
    const m = kidsOf(meta);
    cls(m[0], 'span-swatch'); assert.equal(m[0].getAttribute('aria-hidden'), 'true'); assert.equal(m[0].textContent, '');
    cls(m[1], 'span-title'); assert.equal(m[1].textContent, row.short);
    if (row.kind === 'span') {
      cls(m[2], 'span-date'); assert.equal(m[2].textContent, row.date);
      if (row.private) { cls(m[3], 'span-private'); assert.equal(m[3].textContent, 'private'); assert.equal(m.length, 4); } else assert.equal(m.length, 3);
      assert.equal(head.tagName, row.details.length ? 'button' : 'div');
    } else {
      cls(m[2], 'span-count'); assert.equal(m[2].textContent, plural(row.count, 'project', 'projects')); assert.equal(m.length, 3);
      assert.equal(head.tagName, 'div'); assert.equal(details, undefined);
    }
  });
  assert.equal(rows[0].getAttribute('class').includes('tone-'), false, 'the root row is neutral');
  assert.equal(kidsOf(rows[0])[0].getAttribute('title'), 'Projects');
});

test('GR-3b renderTrace: details disclosure markup, private badge, undated line, ids from the span index', () => {
  const doc = new FakeDocument();
  const model = buildTrace({ projects: PJ });
  assert.deepEqual(model.undated, ['D']);
  const el = renderTrace(doc, model);
  const parts = kidsOf(el);
  assert.equal(parts.length, 4, 'summary, axis, list, undated line');
  const undated = parts[3];
  assert.equal(undated.tagName, 'p'); cls(undated, 'trace-undated');
  assert.equal(undated.textContent, 'Not shown, no date: D');
  const rows = kidsOf(parts[2]);
  const spanRows = model.rows.map((r, i) => [r, rows[i]]).filter(([r]) => r.kind === 'span');
  assert.equal(spanRows.length, 3);
  for (const [row, li] of spanRows) {
    const [head, details] = kidsOf(li);
    if (row.details.length) {
      assert.equal(head.tagName, 'button');
      assert.equal(head.getAttribute('type'), 'button');
      assert.equal(head.getAttribute('aria-expanded'), 'false');
      assert.equal(details.tagName, 'ul'); cls(details, 'span-details');
      assert.equal(details.id, 'trace-d' + row.index);
      assert.equal(head.getAttribute('aria-controls'), details.id);
      assert.equal(details.hidden, true);
      assert.deepEqual(kidsOf(details).map((d) => d.textContent), row.details);
    } else {
      assert.equal(head.hasAttribute('aria-expanded'), false);
      assert.equal(head.hasAttribute('aria-controls'), false);
      assert.equal(details, undefined);
    }
  }
  assert.equal(spanRows.find(([r]) => r.private)[1].textContent.includes('private'), true);
});

test('GR-4 renderTrace: the disclosure button toggles hidden and aria-expanded', () => {
  const doc = new FakeDocument();
  const el = renderTrace(doc, buildTrace({ projects: PJ }));
  const button = byTag(el, 'button')[0];
  assert.ok(button, 'a project with details renders a button');
  const details = findAll(el, (n) => n.id === button.getAttribute('aria-controls'))[0];
  assert.equal(details.hidden, true);
  button.click();
  assert.equal(details.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  button.click();
  assert.equal(details.hidden, true);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
});

test('GR-5 renderTrace: only undated projects, dated only, and a hand-made model without ticks', () => {
  const doc = new FakeDocument();
  const only = renderTrace(doc, buildTrace({ projects: [{ title: 'x' }, { title: 'y' }] }));
  cls(only, 'trace');
  assert.deepEqual(kidsOf(only).map((k) => k.getAttribute('class')), ['trace-undated']);
  assert.equal(kidsOf(only)[0].textContent, 'Not shown, no date: x, y');
  const dated = renderTrace(doc, buildTrace({ projects: [{ title: 'z', date: '2020-01' }] }));
  assert.equal(kidsOf(dated).length, 3, 'summary, axis and list only');
  assert.equal(kidsOf(dated)[0].textContent, '1 project · 2020-01 to 2020-01 · colour = year');
  const handmade = { axis: { startMonth: '2020-01', endMonth: '2020-01', months: 1, ticks: [] }, spans: [], undated: [], summary: { count: 1, startMonth: '2020-01', endMonth: '2020-01', years: 1 }, rows: [{ id: 'r', kind: 'root', depth: 0, title: 'Projects', short: 'Projects', count: 1, start: 0, width: 1, tone: 0 }] };
  let el;
  assert.doesNotThrow(() => { el = renderTrace(doc, handmade); });
  const track = byClass(el, 'span-track')[0];
  assert.equal(track.style.backgroundImage, undefined, 'no ticks: no inline gridline background');
});

test('GR-6 renderCluster: command line, stat tiles, namespace cards, pod cards; counts come from what is rendered', () => {
  const doc = new FakeDocument();
  const model = buildCluster({ skills: SK });
  const el = renderCluster(doc, model);
  cls(el, 'graph'); cls(el, 'cluster');
  const parts = kidsOf(el);
  const cmd = parts[0];
  assert.equal(cmd.tagName, 'p'); cls(cmd, 'cluster-cmd');
  assert.equal(cmd.getAttribute('aria-hidden'), 'true');
  assert.equal(cmd.textContent, '$ kubectl get pods -A');
  const stats = parts[1];
  assert.equal(stats.tagName, 'div'); cls(stats, 'cluster-stats');
  const tiles = kidsOf(stats);
  assert.equal(tiles.length, 2);
  tiles.forEach((t) => { cls(t, 'stat'); assert.equal(kidsOf(t).length, 2); cls(kidsOf(t)[0], 'stat-value'); cls(kidsOf(t)[1], 'stat-label'); });
  assert.deepEqual(tiles.map((t) => [kidsOf(t)[0].textContent, kidsOf(t)[1].textContent]), [['2', 'namespaces'], ['3', 'pods']]);
  const sections = parts.slice(2);
  assert.equal(sections.length, model.namespaces.length);
  model.namespaces.forEach((ns, i) => {
    const sec = sections[i];
    assert.equal(sec.tagName, 'section'); cls(sec, 'ns'); cls(sec, 'tone-' + ns.tone);
    assert.equal(sec.getAttribute('aria-label'), 'namespace ' + ns.name);
    const [head, pods] = kidsOf(sec);
    assert.equal(kidsOf(sec).length, 2);
    cls(head, 'ns-head');
    const [icon, title, slugEl, count] = kidsOf(head);
    cls(icon, 'ns-icon'); assert.equal(icon.getAttribute('aria-hidden'), 'true');
    assert.equal(title.tagName, 'h4'); cls(title, 'ns-title'); assert.equal(title.textContent, ns.name);
    cls(slugEl, 'ns-slug'); assert.equal(slugEl.textContent, 'ns/' + ns.slug);
    cls(count, 'ns-count'); assert.equal(count.textContent, plural(ns.pods.length, 'pod', 'pods'));
    assert.equal(pods.tagName, 'ul'); cls(pods, 'pods');
    const lis = kidsOf(pods);
    assert.equal(lis.length, ns.pods.length);
    ns.pods.forEach((p, j) => {
      assert.equal(lis[j].tagName, 'li'); cls(lis[j], 'pod');
      assert.equal(lis[j].getAttribute('title'), 'pod/' + p.slug);
      const [dot, name, slug] = kidsOf(lis[j]);
      assert.equal(kidsOf(lis[j]).length, 3);
      cls(dot, 'pod-dot'); assert.equal(dot.getAttribute('aria-hidden'), 'true');
      cls(name, 'pod-name'); assert.equal(name.textContent, p.name);
      cls(slug, 'pod-slug'); assert.equal(slug.textContent, 'pod/' + p.slug);
    });
  });
  const one = renderCluster(doc, buildCluster({ skills: [{ name: 'Solo', items: ['x'] }] }));
  assert.deepEqual(kidsOf(kidsOf(one)[1]).map((t) => kidsOf(t).map((k) => k.textContent)), [['1', 'namespace'], ['1', 'pod']]);
  assert.equal(byClass(one, 'ns-count')[0].textContent, '1 pod');
  const emptyNs = renderCluster(doc, buildCluster({ skills: [{ name: 'Nothing', items: [] }] }));
  assert.equal(byClass(emptyNs, 'pods')[0].children.length, 0, 'an empty namespace has an empty pod list');
  assert.equal(byClass(emptyNs, 'ns-count')[0].textContent, '0 pods');
  assert.deepEqual(kidsOf(kidsOf(emptyNs)[1]).map((t) => kidsOf(t).map((k) => k.textContent)), [['1', 'namespace'], ['0', 'pods']]);
});

test('GR-6b renderCluster never trusts model.podCount: invalid namespaces and pods are skipped and every count matches what is drawn', () => {
  const doc = new FakeDocument();
  const model = {
    podCount: 99,
    namespaces: [
      { id: 'n0', name: 'Good', slug: 'good', tone: 1, pods: [{ id: 'p0-0', name: 'a', slug: 'a', tone: 1 }, null, { bad: true }, { id: 'p0-3', name: 'b', slug: 'b', tone: 1 }] },
      { bad: 'ns' }, null, { name: 'NoPods', slug: 'nopods' },
      { id: 'n4', name: 'Second', slug: 'second', tone: 2, pods: [{ id: 'p4-0', name: 'c', slug: 'c', tone: 2 }] },
    ],
  };
  const el = renderCluster(doc, model);
  const sections = byClass(el, 'ns');
  assert.equal(sections.length, 2);
  assert.deepEqual(byClass(el, 'ns-count').map((c) => c.textContent), ['2 pods', '1 pod']);
  assert.equal(byClass(el, 'pod').length, 3);
  const tiles = byClass(el, 'stat').map((t) => kidsOf(t).map((k) => k.textContent));
  assert.deepEqual(tiles, [['2', 'namespaces'], ['3', 'pods']]);
});

test('GR-7 renderLoop: accessible SVG, four nodes, arrows, one decorative dot, captions list', () => {
  const doc = new FakeDocument();
  const model = buildLoop({ text: TEXT });
  const el = renderLoop(doc, model);
  assert.equal(el.tagName, 'figure'); cls(el, 'graph'); cls(el, 'loop');
  const [svg, steps] = kidsOf(el);
  assert.equal(svg.tagName, 'svg'); assert.equal(svg.namespaceURI, SVG_NS);
  cls(svg, 'loop-svg');
  assert.equal(svg.getAttribute('viewBox'), '0 0 240 240');
  assert.equal(svg.getAttribute('role'), 'img');
  assert.equal(svg.getAttribute('aria-labelledby'), 'loop-title loop-desc');
  for (const node of findAll(svg, () => true)) assert.equal(node.namespaceURI, SVG_NS, String(node.tagName) + ' is created with createElementNS');
  const title = findAll(svg, (n) => n.id === 'loop-title')[0];
  const desc = findAll(svg, (n) => n.id === 'loop-desc')[0];
  assert.equal(title.tagName, 'title'); assert.equal(title.textContent, 'Agent loop: Observe, Detect, Assist, Act');
  assert.equal(desc.tagName, 'desc'); assert.equal(desc.textContent, 'A cycle of four stages. After Act the loop returns to Observe.');
  const nodes = byClass(svg, 'loop-node');
  assert.equal(nodes.length, 4);
  nodes.forEach((g, i) => { assert.equal(g.tagName, 'g'); assert.equal(byTag(g, 'text')[0].textContent, model.stages[i].label); });
  const arrows = byClass(svg, 'loop-arrow');
  assert.equal(arrows.length, 4);
  arrows.forEach((a) => assert.equal(a.tagName, 'path'));
  const dots = byClass(svg, 'loop-dot');
  assert.equal(dots.length, 1);
  assert.equal(dots[0].tagName, 'circle');
  assert.equal(dots[0].parentNode.tagName, 'g');
  assert.equal(dots[0].parentNode.getAttribute('aria-hidden'), 'true', 'the moving dot is decoration');
  assert.equal(steps.tagName, 'ol'); cls(steps, 'loop-steps');
  const lis = kidsOf(steps);
  assert.equal(lis.length, 4);
  lis.forEach((li, i) => {
    const st = model.stages[i];
    const [strong, span] = kidsOf(li);
    assert.equal(strong.tagName, 'strong'); assert.equal(strong.textContent, st.label);
    if (st.caption) { assert.equal(span.tagName, 'span'); assert.equal(span.textContent, `“${st.caption}”`); }
    else assert.equal(span, undefined, st.id + ' has no caption element');
  });
  assert.equal(kidsOf(lis[0]).length, 2); assert.equal(kidsOf(lis[1]).length, 1, 'detect is not in TEXT');
  assert.equal(kidsOf(lis[2]).length, 2); assert.equal(kidsOf(lis[3]).length, 1);
});

test('GR-8 hostile text appears only as text: no element is created from page strings, attributes stay inert', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const doc = new FakeDocument();
  const els = [
    renderFlame(doc, buildFlame({ skills: [{ name: bad, items: [bad, '"><script>x</script>'] }], projects: [{ title: bad + ' - y', date: '2020-01' }] })),
    renderTrace(doc, buildTrace({ projects: [{ title: bad, date: '2020-01', details: [bad] }, { title: bad }] })),
    renderCluster(doc, buildCluster({ skills: [{ name: bad, items: [bad] }] })),
  ];
  const tags = new Set(doc.created.map((n) => String(n.tagName).toLowerCase()));
  for (const forbidden of ['img', 'script', 'iframe', 'a', 'style', 'link']) assert.equal(tags.has(forbidden), false, forbidden);
  assert.ok(els.every((e) => /<img src=x onerror=alert\(1\)>/.test(e.textContent)), 'the raw string is visible as text');
  for (const el of els) for (const n of findAll(el, () => true)) for (const name of n.attributes.keys()) assert.doesNotMatch(name, /^on/i, 'no inline event attribute');
});

test('GR-9 renderers are pure: rendering twice gives equal structure and does not touch the model', () => {
  const model = buildTrace({ projects: PJ });
  const before = JSON.stringify(model);
  const a = renderTrace(new FakeDocument(), model); const b = renderTrace(new FakeDocument(), model);
  assert.equal(a.textContent, b.textContent);
  assert.equal(JSON.stringify(model), before);
  Object.freeze(model.spans); model.spans.forEach(Object.freeze);
  assert.doesNotThrow(() => renderTrace(new FakeDocument(), model));
});

// ================================================================== controller
const tick = () => new Promise((resolve) => setImmediate(resolve));
function rig({ fetchProjects, readPage, breakSvg = false } = {}) {
  const doc = new FakeDocument();
  if (breakSvg) doc.createElementNS = () => { throw new Error('svg unsupported'); };
  const dialog = doc.createElement('dialog');
  const panels = {};
  for (const id of ['flame', 'trace', 'pods', 'agent']) panels[id] = doc.createElement('section');
  const calls = { fetch: 0 };
  const api = initGraphs({
    dialog, panels, doc,
    fetchProjects: () => { calls.fetch++; return fetchProjects(); },
    readPage: readPage || (() => ({ skills: SK, text: TEXT })),
  });
  const tab = (id) => dialog.dispatchEvent(new CustomEvent('explore:tab', { detail: { id } }));
  return { doc, dialog, panels, calls, api, tab };
}
const parts = (panel) => kidsOf(panel);
const T = {
  flame: ['Flame graph', FLAME_NOTE], trace: ['Project trace', TRACE_NOTE],
  pods: ['Skills as a cluster', 'Namespace = category, pod = skill. No health data.'], agent: ['Closing the loop', LOOP_NOTE],
};
function expectHead(panel, id) {
  const [h3, note] = parts(panel);
  assert.equal(h3.tagName, 'h3'); assert.equal(h3.textContent, T[id][0], id + ' title');
  assert.equal(note.tagName, 'p'); cls(note, 'graph-note'); assert.equal(note.textContent, T[id][1], id + ' note');
}

test('GC-1 the initial Chat event and malformed events do nothing', async () => {
  const r = rig({ fetchProjects: async () => PJ });
  r.tab('chat');
  r.dialog.dispatchEvent(new CustomEvent('explore:tab'));
  r.dialog.dispatchEvent(new CustomEvent('explore:tab', { detail: {} }));
  r.dialog.dispatchEvent(new CustomEvent('explore:tab', { detail: { id: 5 } }));
  r.tab('bogus');
  await tick();
  assert.equal(r.calls.fetch, 0);
  assert.equal(r.api.started(), false);
  for (const p of Object.values(r.panels)) assert.equal(p.children.length, 0);
});

test('GC-2 the first non-Chat event renders Pods and Agent immediately and puts a loading line in Flame and Trace', async () => {
  let resolve;
  const r = rig({ fetchProjects: () => new Promise((res) => { resolve = res; }) });
  r.tab('trace');
  assert.equal(r.api.started(), true, 'started is set synchronously');
  assert.equal(r.calls.fetch, 1);
  for (const id of ['pods', 'agent']) { expectHead(r.panels[id], id); assert.equal(parts(r.panels[id]).length, 3, id); }
  cls(parts(r.panels.pods)[2], 'cluster');
  cls(parts(r.panels.agent)[2], 'loop');
  assert.equal(byClass(r.panels.agent, 'loop-steps')[0].children.filter((li) => li.children.length === 2).length, 2, 'captions resolved from the page text');
  for (const id of ['flame', 'trace']) {
    expectHead(r.panels[id], id);
    const loading = parts(r.panels[id])[2];
    assert.equal(loading.tagName, 'p'); cls(loading, 'graph-loading'); assert.equal(loading.textContent, 'Loading projects…');
    assert.equal(parts(r.panels[id]).length, 3);
  }
  resolve(PJ);
  await tick();
});

test('GC-3 rapid switching starts exactly once; later events never re-render', async () => {
  let resolve;
  const r = rig({ fetchProjects: () => new Promise((res) => { resolve = res; }) });
  for (const id of ['flame', 'trace', 'pods', 'agent', 'flame', 'chat', 'trace']) r.tab(id);
  assert.equal(r.calls.fetch, 1);
  const podsGraph = parts(r.panels.pods)[2];
  const agentGraph = parts(r.panels.agent)[2];
  resolve(PJ);
  await tick();
  for (const id of ['flame', 'trace', 'pods', 'agent']) r.tab(id);
  assert.equal(r.calls.fetch, 1);
  assert.equal(parts(r.panels.pods)[2], podsGraph, 'same element: not re-rendered');
  assert.equal(parts(r.panels.agent)[2], agentGraph);
});

test('GC-4 on success Flame and Trace replace the loading line with their graphs', async () => {
  const r = rig({ fetchProjects: async () => PJ });
  r.tab('flame');
  await tick();
  for (const id of ['flame', 'trace']) { expectHead(r.panels[id], id); assert.equal(parts(r.panels[id]).length, 3, id); assert.equal(byClass(r.panels[id], 'graph-loading').length, 0); assert.equal(byClass(r.panels[id], 'graph-error').length, 0); }
  const flame = parts(r.panels.flame)[2]; cls(flame, 'flame');
  assert.equal(kidsOf(flame).filter((f) => hasClass(f, 'frame') && f.getAttribute('role') === 'listitem').length, buildFlame({ skills: SK, projects: PJ }).nodes.length);
  const trace = parts(r.panels.trace)[2]; cls(trace, 'trace');
  assert.equal(byClass(trace, 'span-span').length, 3, 'three dated projects');
  assert.equal(byClass(trace, 'span').length, 6, 'root + two years + three projects');
  assert.equal(byClass(trace, 'trace-undated')[0].textContent, 'Not shown, no date: D');
});

test('GC-5 a request that never settles leaves the local views usable and the loading line in place', async () => {
  const r = rig({ fetchProjects: () => new Promise(() => {}) });
  r.tab('agent'); r.tab('pods'); r.tab('flame');
  await tick(); await tick();
  assert.equal(r.calls.fetch, 1);
  cls(parts(r.panels.pods)[2], 'cluster');
  cls(parts(r.panels.agent)[2], 'loop');
  for (const id of ['flame', 'trace']) cls(parts(r.panels[id])[2], 'graph-loading');
});

test('GC-6 rejection, a synchronous throw and a non-array result all show the error line ahead of a project-less graph', async () => {
  const variants = {
    rejects: () => Promise.reject(new Error('net')),
    throws: () => { throw new Error('sync'); },
    nonArray: async () => ({ not: 'an array' }),
    nullResult: async () => null,
  };
  for (const [name, fetchProjects] of Object.entries(variants)) {
    const r = rig({ fetchProjects });
    assert.doesNotThrow(() => r.tab('flame'), name);
    await tick(); await tick();
    for (const id of ['flame', 'trace']) {
      const p = parts(r.panels[id]);
      expectHead(r.panels[id], id);
      assert.equal(p.length, 4, `${name} ${id}`);
      assert.equal(p[2].tagName, 'p'); cls(p[2], 'graph-error'); assert.equal(p[2].textContent, 'Projects could not be loaded.');
      assert.equal(byClass(r.panels[id], 'graph-loading').length, 0);
    }
    cls(parts(r.panels.flame)[3], 'flame');
    assert.equal(byClass(r.panels.flame, 'frame').filter((f) => f.getAttribute('title') === 'Py').length, 1, name + ': skills still render');
    cls(parts(r.panels.trace)[3], 'graph-empty');
    cls(parts(r.panels.pods)[2], 'cluster');
    cls(parts(r.panels.agent)[2], 'loop');
  }
});

test('GC-7 one failing renderer leaves only the error line in its own panel', async () => {
  const r = rig({ fetchProjects: async () => PJ, breakSvg: true });
  assert.doesNotThrow(() => r.tab('agent'));
  await tick();
  const agent = parts(r.panels.agent);
  assert.equal(agent.length, 1);
  assert.equal(agent[0].tagName, 'p'); cls(agent[0], 'graph-error'); assert.equal(agent[0].textContent, 'This view is not available.');
  cls(parts(r.panels.pods)[2], 'cluster');
  cls(parts(r.panels.flame)[2], 'flame');
  cls(parts(r.panels.trace)[2], 'trace');
});

test('GC-8 a failing or garbage readPage is treated as no skills and no text', async () => {
  for (const readPage of [() => { throw new Error('dom'); }, () => null, () => 5, () => ({ skills: 'x', text: 7 })]) {
    const r = rig({ fetchProjects: async () => PJ, readPage });
    assert.doesNotThrow(() => r.tab('pods'));
    await tick();
    assert.equal(r.calls.fetch, 1);
    cls(parts(r.panels.pods)[2], 'graph-empty');
    const loop = parts(r.panels.agent)[2]; cls(loop, 'loop');
    assert.equal(byClass(loop, 'loop-steps')[0].children.every((li) => li.children.length === 1), true, 'no captions');
    assert.equal(byClass(r.panels.flame, 'frame').length, buildFlame({ skills: [], projects: PJ }).nodes.length, 'projects only');
  }
});

test('GC-9 missing pieces: initGraphs never throws, never listens and reports not started', () => {
  const doc = new FakeDocument();
  const dialog = doc.createElement('dialog');
  const four = () => Object.fromEntries(['flame', 'trace', 'pods', 'agent'].map((id) => [id, doc.createElement('section')]));
  const cases = [
    undefined, null, {}, { dialog },
    { dialog, panels: four(), fetchProjects: async () => [], readPage: () => ({}) },
    { dialog: null, panels: four(), doc, fetchProjects: async () => [], readPage: () => ({}) },
    { dialog, panels: { flame: doc.createElement('section') }, doc, fetchProjects: async () => [], readPage: () => ({}) },
    { dialog, panels: { ...four(), agent: null }, doc, fetchProjects: async () => [], readPage: () => ({}) },
    { dialog, panels: four(), doc, readPage: () => ({}) },
  ];
  for (const c of cases) {
    let api;
    assert.doesNotThrow(() => { api = initGraphs(c); });
    assert.equal(api.started(), false);
  }
  assert.equal(dialog.listeners['explore:tab'], undefined, 'no listener was attached for broken inputs');
});

// ================================================================== static contracts
const attrsOf = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const html = () => read('index.html');
const dialogHtml = () => html().match(/<dialog id="explore-drawer"[^>]*>([\s\S]*?)<\/dialog>/)[1];

test('GS-1 index.html: tablist, five tabs, five panels, Chat wraps the unchanged console, nothing hidden', () => {
  const h = html(); const d = dialogHtml();
  const headMarkup = '<div class="explore-head">\n    <h2 id="explore-title">Explore my work</h2>\n    <button id="explore-close" class="icon-btn" type="button" aria-label="Close explore panel"><i class="fa fa-times" aria-hidden="true"></i></button>\n  </div>';
  assert.ok(d.includes(headMarkup), 'explore-head is byte-identical');
  assert.doesNotMatch(d, /\shidden[\s>]/, 'no hidden attribute in static markup (tabs.js sets it at runtime)');
  const list = d.match(/<div[^>]*role="tablist"[^>]*>/);
  assert.ok(list, 'tablist'); assert.equal(attrsOf(list[0])['aria-label'], 'Explore views');
  assert.match(list[0], /class="[^"]*\bexplore-tabs\b/);
  const ids = ['chat', 'flame', 'trace', 'pods', 'agent']; const labels = ['Chat', 'Flame', 'Trace', 'Pods', 'Agent'];
  const tabs = [...d.matchAll(/<button[^>]*role="tab"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.equal(tabs.length, 5);
  tabs.forEach((m, i) => {
    const a = attrsOf(m[0].match(/<button[^>]*>/)[0]);
    assert.equal(a.id, 'tab-' + ids[i]); assert.equal(a['aria-controls'], 'panel-' + ids[i]); assert.equal(a.type, 'button');
    assert.equal(a['aria-selected'], i === 0 ? 'true' : 'false'); assert.equal(a.tabindex, i === 0 ? '0' : '-1');
    assert.equal(m[1].trim(), labels[i]);
  });
  const panels = [...d.matchAll(/<(div|section)[^>]*role="tabpanel"[^>]*>/g)];
  assert.equal(panels.length, 5);
  panels.forEach((m, i) => {
    const a = attrsOf(m[0]);
    assert.equal(a.id, 'panel-' + ids[i]); assert.equal(a['aria-labelledby'], 'tab-' + ids[i]);
    assert.ok(a.class.split(/\s+/).includes('explore-panel'));
    assert.equal(m[1], i === 0 ? 'div' : 'section');
    if (i > 0) assert.equal(a.tabindex, '0');
  });
  for (const id of ids.slice(1)) assert.match(d, new RegExp(`<section id="panel-${id}"[^>]*>\\s*</section>`), id + ' panel is empty in the static markup');
  const at = (s) => d.indexOf(s);
  assert.ok(at('class="explore-head"') < at('role="tablist"') && at('role="tablist"') < at('id="panel-chat"'));
  assert.ok(at('id="panel-chat"') < at('id="console-form"') && at('id="console-form"') < at('id="console-output"') && at('id="console-output"') < at('id="panel-flame"'), 'the console lives inside the Chat panel');
  assert.ok(at('id="panel-flame"') < at('id="panel-trace"') && at('id="panel-trace"') < at('id="panel-pods"') && at('id="panel-pods"') < at('id="panel-agent"'));
  assert.ok(at('class="console-intro"') > at('id="panel-chat"') && at('class="console-hint"') < at('id="panel-flame"'));
  const css = h.indexOf('href="style/graphs.css"');
  assert.ok(css > h.indexOf('href="style/console.css"') && css > -1, 'graphs.css after console.css');
  const js = h.indexOf('<script type="module" src="assets/js/graphs.js"></script>');
  assert.ok(js > h.indexOf('src="assets/js/console.js"') && js < h.indexOf('src="assets/js/ebpf.js"'), 'graphs.js after console.js, before ebpf.js');
});

test('GS-2 sources: no HTML injection, tabs.js imports nothing, graphs.js imports only the model and lib, one same-origin fetch', () => {
  const tabs = read('assets/js/tabs.js'); const g = read('assets/js/graphs.js'); const con = read('assets/js/console.js');
  for (const [name, src] of [['tabs.js', tabs], ['graphs.js', g]]) {
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/, name);
    assert.doesNotMatch(src, /\bsetInterval\b|requestAnimationFrame/, name + ' has no timers or animation loops');
  }
  assert.doesNotMatch(tabs, /^\s*import\s/m, 'tabs.js imports nothing');
  assert.match(tabs, /CustomEvent\(\s*'explore:tab'/);
  assert.match(tabs, /nextTabIndex/);
  const imports = [...g.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ['./graphs-model.js', './lib.js']);
  assert.match(g, /normalizeProjects/);
  assert.equal((g.match(/\bfetch\(/g) || []).length, 1, 'exactly one fetch call');
  assert.match(g, /fetch\(\s*'data\/projects\.json'/);
  assert.match(g, /typeof AbortSignal/, 'timeout is feature-detected');
  assert.match(g, /typeof document\s*!==\s*'undefined'/, 'browser boot is guarded');
  assert.match(g, /textContent/);
  assert.match(con, /import\s*\{\s*initTabs\s*\}\s*from\s*'\.\/tabs\.js'/);
  assert.match(con, /initTabs\(\s*dlg\s*\)/);
  assert.ok((con.match(/select\('chat'\)/g) || []).length >= 2, 'both open() and openOrFocus() select Chat');
  assert.match(con, /function open\(\)[\s\S]*?select\('chat'\)[\s\S]*?input\.focus\(\)/, 'open() returns to Chat before focusing the input');
  assert.match(con, /function openOrFocus\(\)[\s\S]*?select\('chat'\)[\s\S]*?input\.focus\(\)/, 'Ctrl/Cmd+K selects Chat before focusing the input');
});

const rules = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

test('GS-3 console.css: the Chat wrapper rule is scoped with :not([hidden]) and nothing else changed shape', () => {
  const c = read('style/console.css');
  assert.match(c, /#panel-chat:not\(\[hidden\]\)\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column/);
  assert.doesNotMatch(c, /#panel-chat\s*\{/, 'a bare #panel-chat rule would beat [hidden]');
});

test('GS-4 graphs.css: tokens only, panel display scoped to :not([hidden]), motion only under no-preference', () => {
  const css = read('style/graphs.css');
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rs = rules(css);
  assert.ok(rs.length > 20, 'a real stylesheet');
  const declared = new Set([...clean.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const allowed = new Set(['--bg', '--surface', '--hover', '--text', '--muted', '--link', '--border', '--accent', '--accent-soft', ...declared]);
  const PALETTE_SELECTORS = [':root', 'html[data-theme="dark"]', 'html:not([data-theme="light"])'];
  for (const { sel, body } of rs) {
    if (/^\s*(--g[1-8]s?\s*:\s*#[0-9a-fA-F]{6}\s*;\s*)+$/.test(body)) {
      assert.ok(PALETTE_SELECTORS.includes(sel), 'hex literals are allowed only in the three palette declarations, found in: ' + sel);
      continue;
    }
    assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|color-mix\(|(?<![\w-])(white|black|red|green|blue|yellow|orange|purple|gray|grey|pink|silver|navy|teal)(?![\w-])/, 'no colour literals: ' + body.trim().slice(0, 80));
    for (const m of body.matchAll(/var\(\s*(--[\w-]+)/g)) assert.ok(allowed.has(m[1]), 'unknown token ' + m[1]);
  }
  assert.match(clean, /\.explore-panel\[hidden\]\s*\{[^}]*display:\s*none/);
  for (const { sel, body } of rs) {
    const display = (body.match(/(?:^|[;\s])display\s*:\s*([^;}\s]+)/) || [])[1];
    if (display && display !== 'none' && /explore-panel|#panel-/.test(sel)) {
      for (const one of sel.split(',')) if (/explore-panel|#panel-/.test(one)) assert.ok(one.includes(':not([hidden])'), `panel display must be scoped: ${one.trim()}`);
    }
  }
  const m = clean.match(/@media\s*\(prefers-reduced-motion:\s*no-preference\)\s*\{/);
  assert.ok(m, 'a no-preference block exists');
  const inner = blockAfter(clean, /@media\s*\(prefers-reduced-motion:\s*no-preference\)\s*\{/);
  assert.match(inner, /\.loop-dot/);
  assert.match(inner, /@keyframes/);
  const outside = clean.slice(0, m.index) + clean.slice(clean.indexOf('{', m.index) + inner.length + 2);
  assert.doesNotMatch(outside, /animation|transition|@keyframes/, 'nothing animates outside the no-preference query');
  assert.match(clean, /@media\s*\(max-width:\s*720px\)/);
  assert.match(clean, /:focus-visible/);
  assert.match(clean, /:focus-visible[^{]*\{[^}]*outline-offset:\s*-2px/, 'focus rings are inset so scrolling containers do not clip them');
  assert.match(clean, /min-height:\s*(44px|2\.75rem)/);
  assert.match(clean, /overflow-x:\s*auto/, 'the tab strip scrolls horizontally');
  assert.match(clean, /aria-selected="true"/);
});

test('GS-5 graphs.css: text-bearing selectors never paint with the accent', () => {
  const rs = rules(read('style/graphs.css'));
  const textBearing = /\.(frame|frame-label|span-head|span-meta|span-title|span-date|span-private|ns|ns-title|ns-slug|pod|pod-name|loop-steps|graph-note|graph-error|graph-loading|graph-empty-text|frame-d\d|trace-undated|explore-tabs|stat|stat-value|stat-label|ns-count|pod-slug|trace-summary|span-count)(?![\w-])/;
  for (const { sel, body } of rs) {
    if (!textBearing.test(sel)) continue;
    assert.doesNotMatch(body, /background[^;]*var\(\s*--(accent|accent-soft|link|tone(?!-soft)|g[1-8](?!s))\b/, `text-bearing rule uses an accent or strong-tone background: ${sel}`);
  }
});

test('GS-6 graphs.css: trace and flame geometry contract', () => {
  const css = read('style/graphs.css');
  const rs = rules(css);
  const find = (re) => rs.filter((r) => r.sel.split(',').some((s) => re.test(s.trim())));
  const bodyOf = (re) => find(re).map((r) => r.body).join(';');
  const grid = /grid-template-columns:\s*minmax\(7rem,\s*38%\)\s*1fr/;
  for (const re of [/^\.trace-axis$/, /^\.span-head$/]) {
    const b = bodyOf(re);
    assert.match(b, /display:\s*grid/, String(re)); assert.match(b, grid, String(re));
    assert.match(b, /column-gap:\s*0?\.5rem/, String(re)); assert.match(b, /padding:\s*0\s+0?\.5rem/, String(re) + ': identical horizontal padding');
  }
  assert.match(bodyOf(/^\.span-head$/), /align-items:\s*stretch/);
  assert.doesNotMatch(css, /height:\s*0?\.6rem/, 'the old fixed lane height is gone');
  const lane = bodyOf(/^\.trace-lane$/);
  assert.match(lane, /position:\s*relative/); assert.match(lane, /margin-right:\s*0?\.4rem/); assert.match(lane, /overflow:\s*visible/);
  assert.match(bodyOf(/^\.trace-ticks$/), /height:\s*1\.2rem/);
  const track = bodyOf(/^\.span-track$/);
  assert.match(track, /(?<![-\w])height:\s*auto/); assert.match(track, /align-self:\s*stretch/); assert.match(track, /min-height:\s*1\.6rem/);
  const li = bodyOf(/^\.trace-list( > | )li$/);
  assert.match(li, /margin:\s*0\b/); assert.match(li, /border-bottom:\s*1px\s+solid\s+var\(--border\)/);
  const bar = bodyOf(/^\.span-bar$/);
  assert.match(bar, /position:\s*absolute/); assert.match(bar, /min-width:\s*0?\.4rem/); assert.match(bar, /top:\s*50%/); assert.match(bar, /translateY\(-50%\)/);
  assert.match(bar, /background:\s*var\(--tone,\s*var\(--muted\)\)/);
  assert.match(bodyOf(/^\.span-bar-group$/), /var\(--tone-soft,\s*var\(--surface\)\)/);
  assert.match(bodyOf(/^\.span-swatch$/), /background:\s*var\(--tone,\s*var\(--muted\)\)/);
  assert.match(bodyOf(/^\.span-meta$/), /padding:\s*0?\.4rem\s+0\b/);
  assert.match(bodyOf(/^\.trace-tick$/), /position:\s*absolute/);
  assert.match(bodyOf(/^\.span-meta$|^\.trace-spacer$/), /grid-column:\s*1/);
  assert.match(bodyOf(/^\.trace-lane$|^\.span-track$|^\.trace-ticks$/), /grid-column:\s*2/);
  assert.match(css, /\.span-d1 \.span-meta\s*\{[^}]*padding-left/); assert.match(css, /\.span-d2 \.span-meta\s*\{[^}]*padding-left/);
  const flame = bodyOf(/^\.flame$/);
  assert.match(flame, /display:\s*grid/); assert.match(flame, /grid-auto-rows:\s*minmax\(1\.75rem,\s*auto\)/);
  assert.match(css, /writing-mode:\s*vertical-rl/);
  const frame = bodyOf(/^\.frame$/);
  assert.match(frame, /overflow-wrap:\s*anywhere/); assert.match(frame, /border-left:\s*4px\s+solid\s+var\(--tone,\s*var\(--border\)\)/);
  assert.match(bodyOf(/^\.frame-d2$|^\.frame-d3$/), /var\(--tone-soft,\s*var\(--surface\)\)/);
  // cluster dashboard
  assert.match(bodyOf(/^\.cluster-stats$/), /display:\s*flex/);
  assert.match(bodyOf(/^\.ns$/), /border-top:\s*4px\s+solid\s+var\(--tone,\s*var\(--border\)\)/);
  assert.match(bodyOf(/^ul\.pods$|^\.pods$/), /display:\s*grid/); assert.match(bodyOf(/^ul\.pods$|^\.pods$/), /repeat\(auto-fill,\s*minmax\(10rem,\s*1fr\)\)/);
  assert.match(bodyOf(/^\.pod$|^li\.pod$/), /var\(--tone-soft,\s*var\(--surface\)\)/);
  assert.match(css, /@media\s*\(max-width:\s*720px\)\s*\{[\s\S]*?\.pods\s*\{\s*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(8\.5rem,\s*1fr\)\)/, 'the narrow-screen pod grid: one column at 320px, two from about 390px');
  assert.match(bodyOf(/^\.ns-icon$/), /clip-path:\s*polygon/);
  for (let i = 1; i <= 8; i++) assert.match(css, new RegExp(`\\.tone-${i}\\s*\\{[^}]*--tone:\\s*var\\(--g${i}\\)[^}]*--tone-soft:\\s*var\\(--g${i}s\\)`), 'utility class .tone-' + i);
});

// --hover is a translucent overlay (rgba), so its effective colour is composited over --bg or --surface.
const rgbaTok = (block) => {
  const m = block.match(/--hover\s*:\s*rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/);
  return m ? { c: [Number(m[1]), Number(m[2]), Number(m[3])], a: Number(m[4]) } : null;
};
function hoverOf(accent, theme) {
  const light = rgbaTok(blockAfter(base(), /:root\s*\{/));
  const dark = rgbaTok(blockAfter(base(), /html\[data-theme="dark"\]\s*\{/)) || light;
  const fallback = theme === 'dark' ? dark : light;
  if (accent === 'green') return fallback;
  const re = theme === 'dark' ? new RegExp(`html\\[data-theme="dark"\\]\\[data-accent="${accent}"\\]\\s*\\{`) : new RegExp(`html\\[data-accent="${accent}"\\]\\s*\\{`);
  return rgbaTok(blockAfter(fx(), re)) || fallback;
}

test('GS-7 contrast: text and muted on bg, surface and the hover overlay >= 4.5, accent on bg and surface >= 3, every accent x theme', () => {
  for (const accent of ['green', ...ACCENTS]) {
    for (const theme of ['light', 'dark']) {
      const t = resolved(accent, theme);
      for (const key of ['text', 'muted', 'bg', 'surface', 'accent']) assert.ok(t[key], `${accent}/${theme} has --${key}`);
      const hv = hoverOf(accent, theme);
      assert.ok(hv && hv.a > 0 && hv.a < 0.2, `${accent}/${theme} has a translucent --hover`);
      const backgrounds = {
        bg: rgb(t.bg), surface: rgb(t.surface),
        'hover over bg': over(hv.c, hv.a, rgb(t.bg)), 'hover over surface': over(hv.c, hv.a, rgb(t.surface)),
      };
      for (const fg of ['text', 'muted']) for (const [name, bgRgb] of Object.entries(backgrounds)) {
        const r = ratioRgb(rgb(t[fg]), bgRgb);
        assert.ok(r >= 4.5, `${accent}/${theme}: ${fg} on ${name} = ${r.toFixed(2)}`);
      }
      for (const bg of ['bg', 'surface']) {
        const r = ratioRgb(rgb(t.accent), rgb(t[bg]));
        assert.ok(r >= 3, `${accent}/${theme}: accent on ${bg} = ${r.toFixed(2)}`);
      }
    }
  }
});

test('GS-7b palette: 8 strong + 8 soft tones in light, dark and auto-dark; contrast against every surface they touch', () => {
  const css = read('style/graphs.css');
  const light = hexTokens(blockAfter(css, /:root\s*\{/));
  const dark = hexTokens(blockAfter(css, /html\[data-theme="dark"\]\s*\{/));
  const auto = hexTokens(blockAfter(css, /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{/));
  const names = Array.from({ length: 8 }, (_, i) => [`g${i + 1}`, `g${i + 1}s`]).flat();
  for (const [label, set] of [['light', light], ['dark', dark], ['auto-dark', auto]]) for (const n of names) assert.match(set[n] || '', /^#[0-9a-fA-F]{6}$/, `${label} --${n}`);
  assert.deepEqual(auto, dark, 'the prefers-color-scheme path repeats the explicit dark palette exactly');
  assert.match(css, /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*html:not\(\[data-theme="light"\]\)\s*\{/, 'auto-dark uses the same selector pattern as style.css');
  for (const accent of ['green', ...ACCENTS]) {
    for (const [theme, pal] of [['light', light], ['dark', dark]]) {
      const t = resolved(accent, theme);
      const strong = Array.from({ length: 8 }, (_, i) => pal[`g${i + 1}`]);
      assert.equal(new Set(strong.map((h) => h.toLowerCase())).size, 8, `${theme}: strong tones are distinct`);
      for (let i = 1; i <= 8; i++) {
        const g = rgb(pal[`g${i}`]); const gs = rgb(pal[`g${i}s`]);
        for (const bgKey of ['bg', 'surface']) assert.ok(ratioRgb(g, rgb(t[bgKey])) >= 3, `${accent}/${theme} g${i} on ${bgKey} = ${ratioRgb(g, rgb(t[bgKey])).toFixed(2)}`);
        assert.ok(ratioRgb(g, gs) >= 3, `${accent}/${theme} g${i} on its soft tint = ${ratioRgb(g, gs).toFixed(2)}`);
        for (const fg of ['text', 'muted']) assert.ok(ratioRgb(rgb(t[fg]), gs) >= 4.5, `${accent}/${theme} ${fg} on g${i}s = ${ratioRgb(rgb(t[fg]), gs).toFixed(2)}`);
      }
    }
  }
});

test('GS-9 newly written UI strings and code carry no operational or health wording', () => {
  const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  for (const f of ['assets/js/graphs.js', 'assets/js/graphs-model.js', 'style/graphs.css']) {
    assert.doesNotMatch(strip(read(f)), /\b(healthy|unhealthy|running|uptime|restarts?|replicas?|degraded|crashloop|ready|availability)\b/i, f);
  }
});

test('GS-8 README mentions the new views and stays short', () => {
  const md = read('README.md');
  assert.match(md, /flame graph/i); assert.match(md, /trace/i); assert.match(md, /pods|kubernetes/i); assert.match(md, /agent/i);
  assert.ok(md.split('\n').length < 70);
});
