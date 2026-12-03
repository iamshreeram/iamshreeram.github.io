/**
 * graphs.js: DOM renderers and the lazy controller for the four Explore
 * graph views (flame graph, project trace, Kubernetes skill map, agent loop).
 *
 * Design source: .ram-status/graphs-stage3-20261203c/DESIGN.md (Revision 3).
 *
 * - Renderers take a document-like object as their first argument and build
 *   nodes only with createElement, createElementNS, setAttribute and
 *   textContent. Page strings never become markup.
 * - The controller starts on the first Explore tab that is not Chat. Pods and
 *   Agent need no project data, so they render at once. Flame and Trace show
 *   a loading line until the single projects request settles.
 * - Nothing here uses timers. The only network access is the one same-origin
 *   request for data/projects.json, made by the browser boot at the bottom.
 */
import {
  FLAME_NOTE, TRACE_NOTE, LOOP_NOTE, buildFlame, buildTrace, buildCluster, buildLoop,
} from './graphs-model.js';
import { normalizeProjects } from './lib.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEWS = ['flame', 'trace', 'pods', 'agent'];
const EMPTY_TEXT = 'Nothing to show yet.';
const LOADING_TEXT = 'Loading projects…';
const PROJECTS_ERROR = 'Projects could not be loaded.';
const VIEW_ERROR = 'This view is not available.';
const PROJECTS_URL = 'data/projects.json';
const PROJECTS_TIMEOUT_MS = 8000;

const TITLES = {
  flame: ['Flame graph', FLAME_NOTE],
  trace: ['Project trace', TRACE_NOTE],
  pods: ['Skills as a cluster', 'Namespace = category, pod = skill. No health data.'],
  agent: ['Closing the loop', LOOP_NOTE],
};

// Loop geometry: node centres N, E, S, W; arcs of radius 80 around (120, 120).
const LOOP_CENTRE = 120;
const LOOP_RADIUS = 80;
const LOOP_POINTS = [[120, 40], [200, 120], [120, 200], [40, 120]];
const LOOP_ANGLES = [270, 360, 450, 540];
const LOOP_GAP_DEG = 30;

/* ------------------------------------------------------------ helpers */

function field(source, name) {
  return source && typeof source === 'object' ? source[name] : undefined;
}

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

function make(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.setAttribute('class', className);
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeSvg(doc, tag, className) {
  const node = doc.createElementNS(SVG_NS, tag);
  if (className) node.setAttribute('class', className);
  return node;
}

function emptyState(doc) {
  const root = make(doc, 'div', 'graph graph-empty');
  root.appendChild(make(doc, 'p', 'graph-empty-text', EMPTY_TEXT));
  return root;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFrameNode(node) {
  return node !== null && typeof node === 'object'
    && typeof node.label === 'string' && typeof node.short === 'string'
    && Number.isInteger(node.depth) && node.depth >= 0
    && Number.isInteger(node.row) && node.row >= 0
    && Number.isInteger(node.span) && node.span >= 1;
}

function toneClass(tone) {
  return Number.isInteger(tone) && tone >= 1 && tone <= 8 ? `tone-${tone}` : null;
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function isTick(tick) {
  return tick !== null && typeof tick === 'object'
    && typeof tick.label === 'string' && isFiniteNumber(tick.at);
}

function isNamespace(ns) {
  return ns !== null && typeof ns === 'object'
    && typeof ns.name === 'string' && typeof ns.slug === 'string' && Array.isArray(ns.pods);
}

function isPod(pod) {
  return pod !== null && typeof pod === 'object' && typeof pod.name === 'string' && typeof pod.slug === 'string';
}

function isStage(stage) {
  return stage !== null && typeof stage === 'object'
    && typeof stage.id === 'string' && typeof stage.label === 'string';
}

/* ----------------------------------------------------------- renderers */

/**
 * Flame graph: one frame per model node, placed on its depth column and on
 * the leaf rows it spans. Height carries the count of listed items.
 * @param {Document} doc
 * @param {{nodes?: unknown}} model
 * @returns {HTMLElement}
 */
export function renderFlame(doc, model) {
  const nodes = listOf(field(model, 'nodes')).filter(isFrameNode);
  if (nodes.length === 0) return emptyState(doc);

  const root = make(doc, 'div', 'graph flame');
  root.setAttribute('role', 'list');
  root.setAttribute('aria-label', 'Flame graph of skills and projects');
  for (const node of nodes) {
    const frame = make(doc, 'div', ['frame', `frame-d${node.depth}`, toneClass(node.tone)].filter(Boolean).join(' '));
    frame.setAttribute('role', 'listitem');
    frame.setAttribute('title', node.label);
    frame.style.gridRow = `${node.row + 1} / span ${node.span}`;
    frame.style.gridColumn = String(node.depth + 1);
    const counted = node.kind === 'category' || node.kind === 'year';
    const text = counted ? `${node.short} (${node.span})` : node.short;
    frame.appendChild(make(doc, 'span', 'frame-label', text));
    root.appendChild(frame);
  }
  return root;
}

function isSummary(summary) {
  return summary !== null && typeof summary === 'object'
    && Number.isInteger(summary.count) && summary.count >= 0
    && typeof summary.startMonth === 'string' && typeof summary.endMonth === 'string';
}

function isTraceRow(row) {
  if (row === null || typeof row !== 'object') return false;
  if (typeof row.title !== 'string' || typeof row.short !== 'string') return false;
  if (!isFiniteNumber(row.start) || !isFiniteNumber(row.width)) return false;
  if (!Number.isInteger(row.depth) || row.depth < 0) return false;
  if (row.kind === 'span') return Number.isInteger(row.index) && row.index >= 0;
  if (row.kind === 'root' || row.kind === 'year') return Number.isInteger(row.count) && row.count >= 0;
  return false;
}

// Gridlines: one 1px stripe per axis tick, repeated on every track so the
// lines run down the whole waterfall.
function paintGridlines(track, ticks) {
  track.style.backgroundRepeat = 'no-repeat';
  track.style.backgroundSize = ticks.map(() => '1px 100%').join(', ');
  track.style.backgroundPosition = ticks.map((t) => `${t.at * 100}% 0`).join(', ');
  track.style.backgroundImage = ticks.map(() => 'linear-gradient(var(--border), var(--border))').join(', ');
}

function traceRowItem(doc, row, ticks) {
  const isSpanRow = row.kind === 'span';
  const details = isSpanRow ? listOf(row.details).filter((d) => typeof d === 'string') : [];
  const expandable = details.length > 0;
  const item = make(doc, 'li', ['span', `span-${row.kind}`, `span-d${row.depth}`, toneClass(row.tone)].filter(Boolean).join(' '));

  const head = make(doc, expandable ? 'button' : 'div', 'span-head');
  head.setAttribute('title', row.title);
  if (expandable) {
    head.setAttribute('type', 'button');
    head.setAttribute('aria-expanded', 'false');
    head.setAttribute('aria-controls', 'trace-d' + row.index);
  }

  const meta = make(doc, 'span', 'span-meta');
  const swatch = make(doc, 'span', 'span-swatch');
  swatch.setAttribute('aria-hidden', 'true');
  meta.appendChild(swatch);
  meta.appendChild(make(doc, 'span', 'span-title', row.short));
  if (isSpanRow) {
    meta.appendChild(make(doc, 'span', 'span-date', typeof row.date === 'string' ? row.date : ''));
    if (row.private === true) meta.appendChild(make(doc, 'span', 'span-private', 'private'));
  } else {
    meta.appendChild(make(doc, 'span', 'span-count', plural(row.count, 'project', 'projects')));
  }

  const track = make(doc, 'span', 'span-track trace-lane');
  track.setAttribute('aria-hidden', 'true');
  const bar = make(doc, 'span', isSpanRow ? 'span-bar' : 'span-bar span-bar-group');
  bar.style.left = `${row.start * 100}%`;
  bar.style.width = `${row.width * 100}%`;
  track.appendChild(bar);
  if (ticks.length > 0) paintGridlines(track, ticks);

  head.appendChild(meta);
  head.appendChild(track);
  item.appendChild(head);

  if (expandable) {
    const list = make(doc, 'ul', 'span-details');
    list.setAttribute('id', 'trace-d' + row.index);
    list.hidden = true;
    for (const detail of details) list.appendChild(make(doc, 'li', null, detail));
    item.appendChild(list);
    head.addEventListener('click', () => {
      const open = list.hidden === true;
      list.hidden = !open;
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
  return item;
}

/**
 * Project trace: a summary line, a month axis, one row per model row (year
 * and project bars), and a line naming the undated projects. Project bars are
 * one month wide; year and Projects bars cover their dated projects.
 * @param {Document} doc
 * @param {{axis?: unknown, rows?: unknown, summary?: unknown, undated?: unknown}} model
 * @returns {HTMLElement}
 */
export function renderTrace(doc, model) {
  const rows = listOf(field(model, 'rows')).filter(isTraceRow);
  const undated = listOf(field(model, 'undated')).filter((t) => typeof t === 'string');
  if (rows.length === 0 && undated.length === 0) return emptyState(doc);

  const root = make(doc, 'div', 'graph trace');
  if (rows.length > 0) {
    const summary = field(model, 'summary');
    if (isSummary(summary)) {
      const text = `${plural(summary.count, 'project', 'projects')} · ${summary.startMonth} to ${summary.endMonth} · colour = year`;
      root.appendChild(make(doc, 'p', 'trace-summary', text));
    }

    const ticks = listOf(field(field(model, 'axis'), 'ticks')).filter(isTick);
    const axisEl = make(doc, 'div', 'trace-axis');
    axisEl.setAttribute('aria-hidden', 'true');
    axisEl.appendChild(make(doc, 'span', 'trace-spacer'));
    const lane = make(doc, 'div', 'trace-lane trace-ticks');
    for (const tick of ticks) {
      const node = make(doc, 'span', 'trace-tick', tick.label);
      node.style.left = `${tick.at * 100}%`;
      lane.appendChild(node);
    }
    axisEl.appendChild(lane);
    root.appendChild(axisEl);

    const list = make(doc, 'ol', 'trace-list');
    for (const row of rows) list.appendChild(traceRowItem(doc, row, ticks));
    root.appendChild(list);
  }
  if (undated.length > 0) {
    root.appendChild(make(doc, 'p', 'trace-undated', 'Not shown, no date: ' + undated.join(', ')));
  }
  return root;
}

function statTile(doc, value, oneLabel, manyLabel) {
  const tile = make(doc, 'div', 'stat');
  tile.appendChild(make(doc, 'span', 'stat-value', String(value)));
  tile.appendChild(make(doc, 'span', 'stat-label', value === 1 ? oneLabel : manyLabel));
  return tile;
}

/**
 * Kubernetes-style skill map: one namespace per category, one pod per skill.
 * Counts come only from the namespaces and pods drawn here. It makes no
 * health or status claims.
 * @param {Document} doc
 * @param {{namespaces?: unknown}} model
 * @returns {HTMLElement}
 */
export function renderCluster(doc, model) {
  const namespaces = listOf(field(model, 'namespaces')).filter(isNamespace);
  if (namespaces.length === 0) return emptyState(doc);
  const groups = namespaces.map((ns) => ({ ns, pods: ns.pods.filter(isPod) }));
  const podTotal = groups.reduce((sum, group) => sum + group.pods.length, 0);

  const root = make(doc, 'div', 'graph cluster');
  const command = make(doc, 'p', 'cluster-cmd', '$ kubectl get pods -A');
  command.setAttribute('aria-hidden', 'true');
  root.appendChild(command);

  const stats = make(doc, 'div', 'cluster-stats');
  stats.appendChild(statTile(doc, namespaces.length, 'namespace', 'namespaces'));
  stats.appendChild(statTile(doc, podTotal, 'pod', 'pods'));
  root.appendChild(stats);

  for (const { ns, pods } of groups) {
    const section = make(doc, 'section', ['ns', toneClass(ns.tone)].filter(Boolean).join(' '));
    section.setAttribute('aria-label', 'namespace ' + ns.name);

    const head = make(doc, 'div', 'ns-head');
    const icon = make(doc, 'span', 'ns-icon');
    icon.setAttribute('aria-hidden', 'true');
    head.appendChild(icon);
    head.appendChild(make(doc, 'h4', 'ns-title', ns.name));
    head.appendChild(make(doc, 'span', 'ns-slug', 'ns/' + ns.slug));
    head.appendChild(make(doc, 'span', 'ns-count', plural(pods.length, 'pod', 'pods')));
    section.appendChild(head);

    const list = make(doc, 'ul', 'pods');
    for (const pod of pods) {
      const item = make(doc, 'li', 'pod');
      item.setAttribute('title', 'pod/' + pod.slug);
      const dot = make(doc, 'span', 'pod-dot');
      dot.setAttribute('aria-hidden', 'true');
      item.appendChild(dot);
      item.appendChild(make(doc, 'span', 'pod-name', pod.name));
      item.appendChild(make(doc, 'span', 'pod-slug', 'pod/' + pod.slug));
      list.appendChild(item);
    }
    section.appendChild(list);
    root.appendChild(section);
  }
  return root;
}

function loopArcPath(index) {
  const point = (angle) => {
    const radians = (angle * Math.PI) / 180;
    const x = LOOP_CENTRE + LOOP_RADIUS * Math.cos(radians);
    const y = LOOP_CENTRE + LOOP_RADIUS * Math.sin(radians);
    return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
  };
  const start = LOOP_ANGLES[index] + LOOP_GAP_DEG;
  const nextAngle = index < LOOP_ANGLES.length - 1 ? LOOP_ANGLES[index + 1] : LOOP_ANGLES[0] + 360;
  const end = nextAngle - LOOP_GAP_DEG;
  const [x1, y1] = point(start);
  const [x2, y2] = point(end);
  return `M ${x1} ${y1} A ${LOOP_RADIUS} ${LOOP_RADIUS} 0 0 1 ${x2} ${y2}`;
}

/**
 * Agent loop: four stage nodes on a circle, clockwise arcs, one decorative
 * dot that CSS moves, and an ordered list of stages with page captions.
 * @param {Document} doc
 * @param {{stages?: unknown}} model
 * @returns {HTMLElement}
 */
export function renderLoop(doc, model) {
  const stages = listOf(field(model, 'stages')).filter(isStage).slice(0, LOOP_POINTS.length);
  if (stages.length === 0) return emptyState(doc);

  const figure = make(doc, 'figure', 'graph loop');
  const svg = makeSvg(doc, 'svg', 'loop-svg');
  svg.setAttribute('viewBox', '0 0 240 240');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-labelledby', 'loop-title loop-desc');

  const title = makeSvg(doc, 'title');
  title.setAttribute('id', 'loop-title');
  title.textContent = 'Agent loop: ' + stages.map((s) => s.label).join(', ');
  svg.appendChild(title);

  const desc = makeSvg(doc, 'desc');
  desc.setAttribute('id', 'loop-desc');
  desc.textContent = 'A cycle of four stages. After Act the loop returns to Observe.';
  svg.appendChild(desc);

  stages.forEach((stage, i) => {
    const [cx, cy] = LOOP_POINTS[i];
    const group = makeSvg(doc, 'g', 'loop-node');
    const rect = makeSvg(doc, 'rect');
    rect.setAttribute('x', String(cx - 32));
    rect.setAttribute('y', String(cy - 14));
    rect.setAttribute('width', '64');
    rect.setAttribute('height', '28');
    rect.setAttribute('rx', '14');
    group.appendChild(rect);
    const text = makeSvg(doc, 'text');
    text.setAttribute('x', String(cx));
    text.setAttribute('y', String(cy));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'middle');
    text.textContent = stage.label;
    group.appendChild(text);
    svg.appendChild(group);
  });

  stages.forEach((_stage, i) => {
    const arrow = makeSvg(doc, 'path', 'loop-arrow');
    arrow.setAttribute('d', loopArcPath(i));
    svg.appendChild(arrow);
  });

  const decor = makeSvg(doc, 'g');
  decor.setAttribute('aria-hidden', 'true');
  const dot = makeSvg(doc, 'circle', 'loop-dot');
  dot.setAttribute('cx', String(LOOP_POINTS[0][0]));
  dot.setAttribute('cy', String(LOOP_POINTS[0][1]));
  dot.setAttribute('r', '4');
  decor.appendChild(dot);
  svg.appendChild(decor);
  figure.appendChild(svg);

  const steps = make(doc, 'ol', 'loop-steps');
  for (const stage of stages) {
    const item = make(doc, 'li');
    item.appendChild(make(doc, 'strong', null, stage.label));
    if (typeof stage.caption === 'string') {
      item.appendChild(make(doc, 'span', null, `“${stage.caption}”`));
    }
    steps.appendChild(item);
  }
  figure.appendChild(steps);
  return figure;
}

/* ---------------------------------------------------------- controller */

function safePage(readPage) {
  let raw = null;
  try {
    raw = typeof readPage === 'function' ? readPage() : null;
  } catch (_error) {
    raw = null;
  }
  return {
    skills: listOf(field(raw, 'skills')),
    text: typeof field(raw, 'text') === 'string' ? field(raw, 'text') : '',
  };
}

function hasElementApi(node) {
  return Boolean(node) && typeof node.appendChild === 'function';
}

/**
 * Wires the four graph panels to the Explore tabs. Nothing is rendered before
 * the first non-Chat tab is selected. Returns { started() } and never throws.
 * @param {{dialog: EventTarget, panels: object, doc: Document,
 *   fetchProjects: () => Promise<object[]>, readPage: () => {skills: unknown[], text: string}}} options
 * @returns {{started: () => boolean}}
 */
export function initGraphs(options) {
  const inert = { started: () => false };
  try {
    const opts = options !== null && typeof options === 'object' ? options : {};
    const { dialog, panels, doc, fetchProjects, readPage } = opts;
    if (!dialog || typeof dialog.addEventListener !== 'function') return inert;
    if (!doc || typeof doc.createElement !== 'function') return inert;
    if (typeof fetchProjects !== 'function') return inert;
    if (panels === null || typeof panels !== 'object') return inert;
    if (!VIEWS.every((id) => hasElementApi(panels[id]))) return inert;
    return wire({ dialog, panels, doc, fetchProjects, readPage });
  } catch (_error) {
    return inert;
  }
}

function wire({ dialog, panels, doc, fetchProjects, readPage }) {
  let started = false;

  // Writes the heading, note and graph into a panel. `notice` (optional) sits
  // between the note and the graph.
  function paint(panel, id, graph, notice) {
    panel.textContent = '';
    panel.appendChild(make(doc, 'h3', null, TITLES[id][0]));
    panel.appendChild(make(doc, 'p', 'graph-note', TITLES[id][1]));
    if (notice) panel.appendChild(notice);
    panel.appendChild(graph);
  }

  // Builds the graph first, so a failure leaves the panel with only the error line.
  function show(panel, id, build, noticeText) {
    try {
      const graph = build();
      const notice = noticeText ? make(doc, 'p', 'graph-error', noticeText) : null;
      paint(panel, id, graph, notice);
    } catch (_error) {
      fail(panel);
    }
  }

  function fail(panel) {
    try {
      panel.textContent = '';
      panel.appendChild(make(doc, 'p', 'graph-error', VIEW_ERROR));
    } catch (_error) {
      // The panel is unusable; the other panels are unaffected.
    }
  }

  function settle(page, list) {
    const failed = list === null;
    const projects = failed ? [] : list;
    const notice = failed ? PROJECTS_ERROR : null;
    show(panels.flame, 'flame',
      () => renderFlame(doc, buildFlame({ skills: page.skills, projects })), notice);
    show(panels.trace, 'trace',
      () => renderTrace(doc, buildTrace({ projects })), notice);
  }

  function requestProjects(page) {
    let pending;
    try {
      pending = Promise.resolve(fetchProjects());
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending.then(
      (list) => {
        try {
          settle(page, Array.isArray(list) ? list : null);
        } catch (_error) {
          // Every panel render is already isolated; nothing else to do.
        }
      },
      () => {
        try {
          settle(page, null);
        } catch (_error) {
          // Same as above.
        }
      },
    );
  }

  function start(page) {
    show(panels.pods, 'pods', () => renderCluster(doc, buildCluster({ skills: page.skills })));
    show(panels.agent, 'agent', () => renderLoop(doc, buildLoop({ text: page.text })));
    const loading = () => make(doc, 'p', 'graph-loading', LOADING_TEXT);
    show(panels.flame, 'flame', loading);
    show(panels.trace, 'trace', loading);
    requestProjects(page);
  }

  dialog.addEventListener('explore:tab', (event) => {
    try {
      if (started) return;
      const detail = event ? event.detail : undefined;
      const id = detail !== null && typeof detail === 'object' ? detail.id : undefined;
      if (!VIEWS.includes(id)) return;
      started = true;
      start(safePage(readPage));
    } catch (_error) {
      // Never let a listener error escape into the tab code.
    }
  });

  return { started: () => started };
}

/* ------------------------------------------------------ browser boot */

function textOf(node) {
  return node && node.textContent ? node.textContent.trim() : '';
}

function readPageFromDocument() {
  const skills = Array.from(document.querySelectorAll('ul.skills li'))
    .map((li) => ({
      name: textOf(li.querySelector('strong')),
      items: textOf(li.querySelector('span')).split(',').map((s) => s.trim()).filter(Boolean),
    }))
    .filter((skill) => skill.name);
  const summary = Array.from(document.querySelectorAll('#summary ul.bullets li')).map(textOf);
  const ops = Array.from(document.querySelectorAll('#ops-list li')).map(textOf);
  const text = summary.concat(ops).filter(Boolean).join(' ');
  return { skills, text };
}

function fetchProjectsFromSite() {
  const init = {};
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(PROJECTS_TIMEOUT_MS);
  }
  return fetch('data/projects.json', init)
    .then((response) => {
      if (!response.ok) throw new Error('projects request failed');
      return response.json();
    })
    .then((data) => normalizeProjects(data).projects);
}

function bootFromDocument() {
  const dialog = document.getElementById('explore-drawer');
  if (!dialog) return;
  const panels = {
    flame: document.getElementById('panel-flame'),
    trace: document.getElementById('panel-trace'),
    pods: document.getElementById('panel-pods'),
    agent: document.getElementById('panel-agent'),
  };
  if (!VIEWS.every((id) => panels[id])) return;
  initGraphs({
    dialog,
    panels,
    doc: document,
    fetchProjects: fetchProjectsFromSite,
    readPage: readPageFromDocument,
  });
}

if (typeof document !== 'undefined') {
  try {
    bootFromDocument();
  } catch (_error) {
    // Silent by design: the Chat tab keeps working without the graph views.
  }
}
