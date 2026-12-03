/**
 * graphs-model.js: the pure data model behind the four Explore graph views
 * (flame graph, project trace, Kubernetes skill map, agent loop).
 *
 * Design source: .ram-status/graphs-stage3-20261203c/DESIGN.md (Revision 3).
 *
 * Rules that every builder follows:
 * - Nothing is invented. Labels are verbatim input strings, cut by clean()
 *   when they are longer than 200 characters, or one of the fixed constants
 *   exported below.
 * - Malformed entries are skipped one by one. They never use up a cap.
 * - Order of work: skip malformed -> clean -> per-category item dedupe
 *   (case-sensitive, first wins) -> caps (40 categories, 60 items per
 *   category, 200 projects).
 * - Inputs are never mutated. Builders never throw and are deterministic.
 * - This module has no imports and touches no DOM, network, clock,
 *   randomness or storage.
 */

/** Note shown above the flame graph. */
export const FLAME_NOTE = 'Height is the number of listed items, not time.';

/** Note shown above the project trace. */
export const TRACE_NOTE = 'Each project bar sits at the month it is dated. Durations are not published, so project bars are one month wide. Year and Projects bars cover the first to last dated project inside them.';

/** Note shown above the agent loop. */
export const LOOP_NOTE = 'A simplification of how I use telemetry. The wording is quoted from the Summary and Reliability sections.';

/**
 * The four stages of the agent loop. `phrase` is the exact wording that must
 * appear in the page text for the stage to get a caption.
 */
export const LOOP_STAGES = Object.freeze([
  Object.freeze({ id: 'observe', label: 'Observe', phrase: 'distributed tracing (Odigos, eBPF, OpenTelemetry)' }),
  Object.freeze({ id: 'detect', label: 'Detect', phrase: 'latency root-cause detection, performance-regression alerts and cost optimization' }),
  Object.freeze({ id: 'assist', label: 'Assist', phrase: 'LLM-based assistants (Ollama, LangChain, vector search)' }),
  Object.freeze({ id: 'act', label: 'Act', phrase: 'tracing and profiling checks in pipelines to catch performance regressions before release' }),
]);

const MAX_TEXT = 200;
const MAX_CATEGORIES = 40;
const MAX_ITEMS = 60;
const MAX_PROJECTS = 200;
const MAX_SLUG = 40;
const ROOT_LABEL = 'Skills and projects';
const UNDATED = 'Undated';
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MAX_TICKS = 6;

/* ------------------------------------------------------------------ helpers */

/**
 * Cleans one value into display text.
 * Non-strings give null. Strings are trimmed, blank gives null, and strings
 * longer than 200 characters become their first 199 characters plus an
 * ellipsis.
 * @param {unknown} value
 * @returns {string|null}
 */
export function clean(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '') return null;
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT - 1) + '\u2026' : text;
}

/**
 * Short form of a project title: the text before the first ' - ' when that
 * prefix is not empty, otherwise the whole title.
 * @param {string} title
 * @returns {string}
 */
export function shorten(title) {
  if (typeof title !== 'string') return '';
  const cut = title.indexOf(' - ');
  return cut > 0 ? title.slice(0, cut) : title;
}

/**
 * Month index for a 'YYYY-MM' string: year * 12 + (month - 1).
 * Anything else, including non-strings, gives null.
 * @param {unknown} date
 * @returns {number|null}
 */
export function monthIndex(date) {
  if (typeof date !== 'string') return null;
  const match = MONTH_PATTERN.exec(date);
  if (match === null) return null;
  return Number(match[1]) * 12 + (Number(match[2]) - 1);
}

/**
 * URL-safe slug: lower case, runs of non [a-z0-9] become '-', cut at 40
 * characters, '-' trimmed from both ends. Empty results become 'item'.
 * @param {unknown} name
 * @returns {string}
 */
export function slug(name) {
  if (typeof name !== 'string') return 'item';
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_SLUG)
    .replace(/^-+|-+$/g, '');
  return base === '' ? 'item' : base;
}

/**
 * Slugs for a list of names, made unique in order. A collision takes the
 * first free suffix: slug-2, slug-3, and so on.
 * @param {unknown} names
 * @returns {string[]}
 */
export function uniqueSlugs(names) {
  const used = new Set();
  const out = [];
  for (const name of listOf(names)) {
    const base = slug(name);
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = base + '-' + suffix;
      suffix += 1;
    }
    used.add(candidate);
    out.push(candidate);
  }
  return out;
}

/** Tone for an index: 1 to 8, wrapping. 0 is reserved for neutral. */
function toneOf(index) {
  return (index % 8) + 1;
}

/** Array or empty array. */
function listOf(value) {
  return Array.isArray(value) ? value : [];
}

/** True for a plain object (not null, not an array). */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The input when it is an object, otherwise an empty object. */
function recordOr(value) {
  return isRecord(value) ? value : {};
}

/** Property read that never throws. */
function field(record, key) {
  if (record === null || typeof record !== 'object') return undefined;
  try {
    return record[key];
  } catch (_error) {
    return undefined;
  }
}

/* ------------------------------------------------------- normalisation */

/**
 * Normalised categories: [{ name, items: string[] }].
 * Malformed categories are skipped, items are cleaned and deduped per
 * category, then the 40 category cap and the 60 item cap apply.
 * @param {unknown} raw
 */
function normalizeSkills(raw) {
  const out = [];
  for (const entry of listOf(raw)) {
    if (out.length >= MAX_CATEGORIES) break;
    if (!isRecord(entry)) continue;
    const name = clean(field(entry, 'name'));
    if (name === null) continue;
    const items = [];
    const seen = new Set();
    for (const raw_item of listOf(field(entry, 'items'))) {
      if (items.length >= MAX_ITEMS) break;
      const item = clean(raw_item);
      if (item === null || seen.has(item)) continue;
      seen.add(item);
      items.push(item);
    }
    out.push({ name, items });
  }
  return out;
}

/**
 * Normalised projects. `mi` is the month index or null, `year` the 4-digit
 * year string or null, `index` the position in the raw input.
 * @param {unknown} raw
 */
function normalizeProjects(raw) {
  const list = listOf(raw);
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    if (out.length >= MAX_PROJECTS) break;
    const entry = list[i];
    if (!isRecord(entry)) continue;
    const title = clean(field(entry, 'title'));
    if (title === null) continue;
    const date = field(entry, 'date');
    const mi = monthIndex(date);
    const details = listOf(field(entry, 'details'))
      .map((detail) => clean(detail))
      .filter((detail) => detail !== null);
    out.push({
      title,
      date: mi === null ? null : date,
      mi,
      year: mi === null ? null : date.slice(0, 4),
      details,
      isPrivate: field(entry, 'private') === true,
      index: i,
    });
  }
  return out;
}

/**
 * Order: valid dates newest first (undated last), then the case-folded title,
 * then the input index. Uses < and > so the result does not depend on locale.
 */
function byNewest(a, b) {
  if (a.mi !== b.mi) {
    if (a.mi === null) return 1;
    if (b.mi === null) return -1;
    return b.mi - a.mi;
  }
  const left = a.title.toLowerCase();
  const right = b.title.toLowerCase();
  if (left < right) return -1;
  if (left > right) return 1;
  return a.index - b.index;
}

/* --------------------------------------------------------------- flame */

function leafNode(label, short, tone = 0) {
  return { label, short, kind: 'leaf', tone, children: [] };
}

function categoryNode(category, index) {
  const tone = toneOf(index);
  if (category.items.length === 0) return leafNode(category.name, category.name, tone);
  return {
    label: category.name,
    short: category.name,
    kind: 'category',
    tone,
    children: category.items.map((item) => leafNode(item, item, tone)),
  };
}

/** Tone per distinct dated year: rank in ascending order, then toneOf(rank). */
function yearTones(sorted) {
  const years = [...new Set(sorted.map((p) => p.year).filter((y) => y !== null))]
    .sort((a, b) => Number(a) - Number(b));
  return new Map(years.map((y, rank) => [y, toneOf(rank)]));
}

/** Year buckets for sorted projects, newest year first, Undated last. */
function yearNodes(sorted, tones) {
  const years = [];
  for (const project of sorted) {
    const key = project.year;
    let bucket = years[years.length - 1];
    if (bucket === undefined || bucket.key !== key) {
      const label = key === null ? UNDATED : key;
      const tone = key === null ? 0 : tones.get(key);
      bucket = { key, label, short: label, kind: 'year', tone, children: [] };
      years.push(bucket);
    }
    bucket.children.push(leafNode(project.title, shorten(project.title), bucket.tone));
  }
  return years;
}

/** Tree of plain nodes, or null when there is nothing to show. */
function flameTree(skills, sortedProjects) {
  const groups = [];
  if (skills.length > 0) {
    groups.push({
      label: 'Skills',
      short: 'Skills',
      kind: 'group',
      tone: 0,
      children: skills.map((category, i) => categoryNode(category, i)),
    });
  }
  if (sortedProjects.length > 0) {
    groups.push({
      label: 'Projects',
      short: 'Projects',
      kind: 'group',
      tone: 0,
      children: yearNodes(sortedProjects, yearTones(sortedProjects)),
    });
  }
  if (groups.length === 0) return null;
  return { label: ROOT_LABEL, short: ROOT_LABEL, kind: 'root', tone: 0, children: groups };
}

/**
 * Lays the tree out in pre-order. Leaves take one row each. Internal nodes
 * span the leaves beneath them and start at their first leaf's row.
 */
function layoutFlame(tree) {
  const nodes = [];
  let leaves = 0;
  let depth = 0;
  const visit = (node, level) => {
    const entry = {
      id: 'f' + nodes.length,
      label: node.label,
      short: node.short,
      depth: level,
      row: leaves,
      span: 0,
      kind: node.kind,
      tone: node.tone,
    };
    nodes.push(entry);
    depth = Math.max(depth, level + 1);
    const start = leaves;
    if (node.children.length === 0) {
      leaves += 1;
      entry.span = 1;
      return;
    }
    entry.row = start;
    for (const child of node.children) visit(child, level + 1);
    entry.span = leaves - start;
  };
  visit(tree, 0);
  return { rows: leaves, depth, nodes };
}

/**
 * Flame graph model.
 * @param {{skills?: unknown, projects?: unknown}} input
 * @returns {{rows: number, depth: number, nodes: object[]}}
 */
export function buildFlame(input) {
  try {
    const source = recordOr(input);
    const skills = normalizeSkills(field(source, 'skills'));
    const projects = normalizeProjects(field(source, 'projects')).sort(byNewest);
    const tree = flameTree(skills, projects);
    return tree === null ? { rows: 0, depth: 0, nodes: [] } : layoutFlame(tree);
  } catch (_error) {
    return { rows: 0, depth: 0, nodes: [] };
  }
}

/* --------------------------------------------------------------- trace */

/** 'YYYY-MM' text for a month index. */
function monthText(index) {
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0');
}

/**
 * One tick per calendar year that starts inside [min, max], plus the first
 * month's year. Above six ticks, every k-th is kept (k = ceil(n / 6)).
 */
function traceTicks(min, max, months) {
  const firstYear = Math.floor(min / 12);
  const ticks = [];
  for (let year = firstYear; year * 12 <= max; year += 1) {
    if (year === firstYear || year * 12 >= min) {
      ticks.push({
        label: String(year).padStart(4, '0'),
        at: (Math.max(year * 12, min) - min) / months,
      });
    }
  }
  if (ticks.length <= MAX_TICKS) return ticks;
  const step = Math.ceil(ticks.length / MAX_TICKS);
  return ticks.filter((_tick, i) => i % step === 0);
}

/**
 * Table rows for the trace: a root row, then each year newest first (year row
 * followed by that year's spans in span order). Empty when there are no spans.
 * @param {object[]} spans
 * @param {number[]} years distinct dated years, ascending
 * @param {Map<number, number>} tones
 */
function traceRows(spans, years, tones) {
  if (spans.length === 0) return [];
  const rows = [{
    id: 'r', kind: 'root', depth: 0, title: 'Projects', short: 'Projects',
    count: spans.length, start: 0, width: 1, tone: 0,
  }];
  for (const year of [...years].reverse()) {
    const kids = spans.map((s, i) => ({ s, i })).filter(({ s }) => s.year === year);
    const first = Math.min(...kids.map(({ s }) => s.start));
    const last = Math.max(...kids.map(({ s }) => s.start + s.width));
    const label = String(year);
    const tone = tones.get(year);
    rows.push({
      id: 'y' + year, kind: 'year', depth: 1, title: label, short: label,
      count: kids.length, start: first, width: last - first, tone,
    });
    for (const { s, i } of kids) {
      rows.push({
        id: s.id, kind: 'span', depth: 2, index: i, title: s.title, short: s.short,
        date: s.date, details: s.details, private: s.private,
        start: s.start, width: s.width, year: s.year, tone: s.tone,
      });
    }
  }
  return rows;
}

/**
 * Project trace model. Spans come from dated projects only. Each bar is one
 * month wide and sits at the month it is dated.
 * @param {{projects?: unknown}} input
 * @returns {{axis: object|null, spans: object[], undated: string[], rows: object[], summary: object|null}}
 */
export function buildTrace(input) {
  try {
    const projects = normalizeProjects(field(recordOr(input), 'projects'));
    const undated = projects.filter((p) => p.mi === null).map((p) => p.title);
    const dated = projects.filter((p) => p.mi !== null).sort(byNewest);
    if (dated.length === 0) return { axis: null, spans: [], undated, rows: [], summary: null };

    const min = dated.reduce((lo, p) => Math.min(lo, p.mi), Infinity);
    const max = dated.reduce((hi, p) => Math.max(hi, p.mi), -Infinity);
    const months = max - min + 1;
    const years = [...new Set(dated.map((p) => Math.floor(p.mi / 12)))].sort((a, b) => a - b);
    const tones = new Map(years.map((y, rank) => [y, toneOf(rank)]));
    const spans = dated.map((p, i) => {
      const year = Math.floor(p.mi / 12);
      return {
        id: 't' + i,
        title: p.title,
        short: shorten(p.title),
        date: p.date,
        details: p.details,
        private: p.isPrivate,
        start: (p.mi - min) / months,
        width: 1 / months,
        year,
        tone: tones.get(year),
      };
    });
    const startMonth = monthText(min);
    const endMonth = monthText(max);
    return {
      axis: {
        startMonth,
        endMonth,
        months,
        ticks: traceTicks(min, max, months),
      },
      spans,
      undated,
      rows: traceRows(spans, years, tones),
      summary: { count: spans.length, startMonth, endMonth, years: years.length },
    };
  } catch (_error) {
    return { axis: null, spans: [], undated: [], rows: [], summary: null };
  }
}

/* ------------------------------------------------------------- cluster */

/**
 * Kubernetes-style skill map: one namespace per category, one pod per item.
 * @param {{skills?: unknown}} input
 * @returns {{namespaces: object[], podCount: number}}
 */
export function buildCluster(input) {
  try {
    const skills = normalizeSkills(field(recordOr(input), 'skills'));
    const namespaceSlugs = uniqueSlugs(skills.map((category) => category.name));
    let podCount = 0;
    const namespaces = skills.map((category, i) => {
      const podSlugs = uniqueSlugs(category.items);
      const tone = toneOf(i);
      podCount += category.items.length;
      return {
        id: 'n' + i,
        name: category.name,
        slug: namespaceSlugs[i],
        tone,
        pods: category.items.map((name, j) => ({
          id: 'p' + i + '-' + j,
          name,
          slug: podSlugs[j],
          tone,
        })),
      };
    });
    return { namespaces, podCount };
  } catch (_error) {
    return { namespaces: [], podCount: 0 };
  }
}

/* ---------------------------------------------------------------- loop */

/**
 * Agent-loop model. Each stage gets its canonical phrase as a caption when
 * the whitespace-collapsed text contains it (case-sensitive), else null.
 * @param {{text?: unknown}} input
 * @returns {{stages: object[]}}
 */
export function buildLoop(input) {
  try {
    const raw = field(recordOr(input), 'text');
    const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ') : null;
    return {
      stages: LOOP_STAGES.map((stage) => ({
        id: stage.id,
        label: stage.label,
        phrase: stage.phrase,
        caption: text !== null && text.includes(stage.phrase) ? stage.phrase : null,
      })),
    };
  } catch (_error) {
    return { stages: LOOP_STAGES.map((stage) => ({ id: stage.id, label: stage.label, phrase: stage.phrase, caption: null })) };
  }
}
