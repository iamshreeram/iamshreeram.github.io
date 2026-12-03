import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeUrl, validateProject, normalizeProjects, sortProjects,
  formatDate, githubReposToProjects, linkKey, mergeProjects, ACCENTS, normalizeAccent,
  ACCENT_SCHEDULE, accentForHour, nextBoundaryMs, parsePreviewHour,
} from '../assets/js/lib.js';
import { execFileSync } from 'node:child_process';

const good = { title: 'A', description: 'd', repo: 'https://github.com/x/a' };

test('isSafeUrl accepts only http(s)', () => {
  assert.equal(isSafeUrl('https://example.com/a?b=1'), true);
  assert.equal(isSafeUrl('http://example.com'), true);
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.com', '/relative', 'example.com', '', '   ', null, undefined, 42, {}, 'JaVaScRiPt:alert(1)', 'vbscript:x']) {
    assert.equal(isSafeUrl(bad), false, String(bad));
  }
});

test('validateProject: happy path and required fields', () => {
  assert.deepEqual(validateProject(good), { ok: true, errors: [] });
  assert.equal(validateProject({ ...good, title: '  ' }).ok, false);
  assert.equal(validateProject({ ...good, description: '' }).ok, false);
  assert.equal(validateProject({ title: 'A', description: 'd' }).ok, false, 'needs a link');
  assert.equal(validateProject({ title: 'A', description: 'd', url: 'https://live.example' }).ok, true, 'url alone ok');
});

test('validateProject: rejects non-objects and bad optional fields', () => {
  for (const bad of [null, undefined, 'x', 3, [], true]) assert.equal(validateProject(bad).ok, false);
  assert.equal(validateProject({ ...good, repo: 'javascript:alert(1)' }).ok, false);
  assert.equal(validateProject({ ...good, url: 'javascript:alert(1)' }).ok, false, 'unsafe url even if repo ok');
  assert.equal(validateProject({ ...good, date: '2019-13' }).ok, false);
  assert.equal(validateProject({ ...good, date: '2019-00' }).ok, false);
  assert.equal(validateProject({ ...good, date: 'June 2019' }).ok, false);
  assert.equal(validateProject({ ...good, date: '2019-06' }).ok, true);
  assert.equal(validateProject({ ...good, tags: 'a,b' }).ok, false);
  assert.equal(validateProject({ ...good, tags: ['a', 1] }).ok, false);
  assert.equal(validateProject({ ...good, featured: 'yes' }).ok, false);
  assert.ok(validateProject({ ...good, date: 'nope' }).errors.length >= 1);
});

test('normalizeProjects: non-array, drops invalid, trims, tags, dedupes titles, no mutation', () => {
  const bad = normalizeProjects({ not: 'array' });
  assert.deepEqual(bad.projects, []);
  assert.equal(bad.errors[0].index, -1);
  assert.deepEqual(normalizeProjects(undefined).projects, []);
  assert.deepEqual(normalizeProjects([]), { projects: [], errors: [] });

  const input = [
    { title: '  Alpha ', description: ' desc ', repo: 'https://github.com/x/alpha', tags: [' Python ', 'python', '', 'ML'] },
    { title: 'alpha', description: 'dup title', repo: 'https://github.com/x/other' },
    { title: 'Broken', description: 'no link' },
    null,
  ];
  const snapshot = JSON.stringify(input);
  const r = normalizeProjects(input);
  assert.equal(JSON.stringify(input), snapshot, 'input must not be mutated');
  assert.equal(r.projects.length, 1);
  assert.equal(r.projects[0].title, 'Alpha');
  assert.equal(r.projects[0].description, 'desc');
  assert.deepEqual(r.projects[0].tags, ['python', 'ml']);
  assert.deepEqual(r.errors.map((e) => e.index).sort(), [1, 2, 3]);
});

test('sortProjects: featured, date desc, undated last, title asc, no mutation', () => {
  const mk = (title, extra = {}) => ({ title, description: 'd', repo: 'https://github.com/x/' + title, ...extra });
  const list = [mk('b', { date: '2019-01' }), mk('a'), mk('c', { date: '2022-05' }), mk('z', { featured: true, date: '2015-01' }), mk('d', { date: '2022-05' })];
  const copy = JSON.stringify(list);
  const out = sortProjects(list).map((p) => p.title);
  assert.deepEqual(out, ['z', 'c', 'd', 'b', 'a']);
  assert.equal(JSON.stringify(list), copy);
  assert.deepEqual(sortProjects([]), []);
});

test('formatDate', () => {
  assert.equal(formatDate('2019-06'), 'Jun 2019');
  assert.equal(formatDate('2022-12'), 'Dec 2022');
  for (const bad of ['2019-13', 'x', '', undefined, null, 5]) assert.equal(formatDate(bad), '');
});

test('githubReposToProjects', () => {
  const repos = [
    { name: 'keep', html_url: 'https://github.com/u/keep', description: 'desc', homepage: 'https://keep.dev', topics: ['portfolio', 'go'], fork: false, archived: false, pushed_at: '2024-03-09T10:00:00Z' },
    { name: 'forked', html_url: 'https://github.com/u/forked', topics: ['portfolio'], fork: true, archived: false },
    { name: 'old', html_url: 'https://github.com/u/old', topics: ['portfolio'], fork: false, archived: true },
    { name: 'untagged', html_url: 'https://github.com/u/untagged', topics: ['go'], fork: false, archived: false },
    { name: 'notopics', html_url: 'https://github.com/u/notopics', fork: false, archived: false },
    { name: 'bare', html_url: 'https://github.com/u/bare', description: null, homepage: 'javascript:x', topics: ['portfolio'], fork: false, archived: false },
  ];
  const out = githubReposToProjects(repos);
  assert.deepEqual(out.map((p) => p.title), ['keep', 'bare']);
  assert.deepEqual(out[0], { title: 'keep', description: 'desc', repo: 'https://github.com/u/keep', url: 'https://keep.dev', tags: ['go'], date: '2024-03', source: 'github' });
  assert.equal(out[1].description, 'GitHub repository');
  assert.equal('url' in out[1], false, 'unsafe homepage omitted');
  assert.equal('date' in out[1], false);
  assert.deepEqual(githubReposToProjects(repos, { topic: 'go' }).map((p) => p.title), ['keep', 'untagged']);
  for (const bad of [null, undefined, {}, 'x', { message: 'rate limited' }]) assert.deepEqual(githubReposToProjects(bad), []);
  for (const p of out) assert.equal(validateProject(p).ok, true);
});

test('linkKey normalisation', () => {
  assert.equal(linkKey('javascript:x'), null);
  assert.equal(linkKey(''), null);
  assert.equal(linkKey('HTTPS://WWW.Example.COM/Work/'), linkKey('http://example.com/Work'));
  assert.notEqual(linkKey('https://example.com/Work'), linkKey('https://example.com/work'), 'path case preserved');
  assert.notEqual(linkKey('https://example.com/a?Q=1'), linkKey('https://example.com/a?q=1'), 'query case preserved');
  assert.equal(linkKey('https://example.com/a#frag'), linkKey('https://example.com/a'));
  assert.equal(linkKey('https://github.com/User/Repo/'), linkKey('https://github.com/user/repo'), 'github path case-insensitive');
});

test('mergeProjects: curated wins, dedupes, no mutation', () => {
  const curated = [{ title: 'Mine', description: 'd', repo: 'https://github.com/u/x', url: 'https://x.dev' }];
  const extra = [
    { title: 'X from gh', description: 'd', repo: 'https://github.com/U/X/' },
    { title: 'Other', description: 'd', repo: 'https://github.com/u/other' },
    { title: 'Other again', description: 'd', repo: 'https://github.com/u/other' },
    { title: 'By homepage', description: 'd', repo: 'https://github.com/u/zzz', url: 'https://WWW.x.dev/' },
  ];
  const snap = JSON.stringify([curated, extra]);
  const out = mergeProjects(curated, extra);
  assert.deepEqual(out.map((p) => p.title), ['Mine', 'Other']);
  assert.equal(JSON.stringify([curated, extra]), snap);
  assert.deepEqual(mergeProjects([], []), []);
  assert.equal(mergeProjects(curated, undefined).length, 1);
});


test('details: optional array of non-empty strings, trimmed, never mutates', () => {
  assert.equal(validateProject({ ...good, details: ['a', 'b'] }).ok, true);
  assert.equal(validateProject({ ...good, details: 'a' }).ok, false);
  assert.equal(validateProject({ ...good, details: ['a', 3] }).ok, false);
  assert.equal(validateProject({ ...good, details: ['a', '  '] }).ok, false);
  assert.equal(validateProject({ ...good, details: [] }).ok, true, 'empty list is allowed (ignored)');
  const input = [{ ...good, details: ['  one ', 'two'] }, { title: 'B', description: 'd', repo: 'https://github.com/x/b', details: [] }];
  const snap = JSON.stringify(input);
  const r = normalizeProjects(input);
  assert.deepEqual(r.projects[0].details, ['one', 'two']);
  assert.equal('details' in r.projects[1], false, 'empty details omitted');
  assert.equal(JSON.stringify(input), snap);
});

test('private projects: no link required, flag must be boolean, nothing mutated', () => {
  const priv = { title: 'Hidden', description: 'Closed-source project.', private: true };
  assert.equal(validateProject(priv).ok, true, 'private without a link is valid');
  assert.equal(validateProject({ title: 'X', description: 'd' }).ok, false, 'public projects still need a link');
  assert.equal(validateProject({ ...priv, private: 'yes' }).ok, false);
  assert.equal(validateProject({ ...priv, private: false }).ok, false, 'private:false without a link is still invalid');
  assert.equal(validateProject({ ...priv, url: 'javascript:alert(1)' }).ok, false, 'an unsafe link is rejected even for private');
  const input = [priv, { ...good, title: 'Public one' }];
  const snap = JSON.stringify(input);
  const r = normalizeProjects(input);
  assert.deepEqual(r.errors, []);
  assert.equal(r.projects.length, 2);
  assert.equal(r.projects.find((p) => p.title === 'Hidden').private, true);
  assert.equal(JSON.stringify(input), snap);
});

test('private projects survive mergeProjects with GitHub extras (no link key to collide on)', () => {
  const priv = { title: 'Hidden', description: 'Closed.', private: true };
  const extra = normalizeProjects([{ title: 'Extra', description: 'e', repo: 'https://github.com/x/extra' }]).projects;
  const merged = mergeProjects([priv], extra);
  assert.deepEqual(merged.map((p) => p.title).sort(), ['Extra', 'Hidden']);
  // Link-less entries have no key to collide on, so merge never drops them; duplicate titles are already removed by normalizeProjects.
  assert.equal(mergeProjects([priv], [priv]).length, 2);
});

test('normalizeAccent: allowlist only, never throws', () => {
  assert.deepEqual(ACCENTS, ['green', 'blue', 'violet', 'amber', 'rose']);
  for (const a of ACCENTS) assert.equal(normalizeAccent(a), a);
  for (const bad of ['BLUE', ' blue', 'x', '', null, undefined, {}, [], 7, true, '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.equal(normalizeAccent(bad), 'green', String(bad));
  }
});

// ---------------------------------------------------------------- time-of-day accent
test('ACCENT_SCHEDULE mirrors profile.config.toml [mix]: morning amber, afternoon violet, evening rose, night green', () => {
  assert.deepEqual(ACCENT_SCHEDULE.map((w) => [w.from, w.to, w.accent, w.label]), [
    [5, 11, 'amber', 'morning'], [11, 17, 'violet', 'afternoon'], [17, 21, 'rose', 'evening'], [21, 5, 'green', 'night'],
  ]);
  assert.ok(Object.isFrozen(ACCENT_SCHEDULE));
  for (const w of ACCENT_SCHEDULE) assert.ok(ACCENTS.includes(w.accent), w.accent + ' is a real accent token set');
});

test('accentForHour: all 24 hours, [from, to) windows, midnight wrap', () => {
  const want = {};
  for (let h = 0; h < 24; h++) want[h] = h >= 5 && h < 11 ? 'amber' : h >= 11 && h < 17 ? 'violet' : h >= 17 && h < 21 ? 'rose' : 'green';
  for (let h = 0; h < 24; h++) assert.equal(accentForHour(h), want[h], 'hour ' + h);
  const edges = { 0: 'green', 4: 'green', 5: 'amber', 10: 'amber', 11: 'violet', 16: 'violet', 17: 'rose', 20: 'rose', 21: 'green', 23: 'green' };
  for (const [h, a] of Object.entries(edges)) assert.equal(accentForHour(+h), a, 'edge ' + h);
});

test('accentForHour: anything that is not an integer 0..23 falls back to green and never throws', () => {
  for (const bad of [-1, 24, 25, 7.5, NaN, Infinity, -Infinity, '7', '', null, undefined, {}, [], true]) assert.equal(accentForHour(bad), 'green', String(bad));
});

const LIB_URL = new URL('../assets/js/lib.js', import.meta.url).href;
function delaysIn(tz, stamps) {
  const code = `import { nextBoundaryMs } from ${JSON.stringify(LIB_URL)};
    const out = ${JSON.stringify(stamps)}.map(([y, mo, d, h, mi, se, ms]) => {
      const now = new Date(y, mo, d, h, mi, se, ms || 0);
      return nextBoundaryMs(now);
    });
    console.log(JSON.stringify(out));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }));
}
const H = 3600000;

test('nextBoundaryMs in UTC: just before and on every boundary, midnight rollover', () => {
  const got = delaysIn('UTC', [
    [2026, 5, 10, 4, 59, 59, 0],   // 04:59:59 -> 05:00 in 1 s
    [2026, 5, 10, 5, 0, 0, 0],     // exactly 05:00 -> the NEXT boundary 11:00
    [2026, 5, 10, 8, 0, 0, 0],     // -> 11:00 in 3 h
    [2026, 5, 10, 10, 59, 59, 0],  // -> 1 s
    [2026, 5, 10, 11, 0, 0, 0],    // -> 17:00 in 6 h
    [2026, 5, 10, 20, 59, 59, 0],  // -> 1 s
    [2026, 5, 10, 21, 0, 0, 0],    // -> 05:00 next day in 8 h
    [2026, 5, 10, 23, 59, 59, 0],  // -> 05:00 next day in 5 h + 1 s
    [2026, 5, 10, 0, 0, 0, 0],     // midnight -> 05:00 in 5 h
    [2026, 5, 10, 4, 59, 59, 900], // 100 ms before -> clamped up to 1 s
    [2026, 11, 31, 23, 0, 0, 0],   // year rollover -> 05:00 Jan 1 in 6 h
  ]);
  assert.deepEqual(got, [1000, 6 * H, 3 * H, 1000, 6 * H, 1000, 8 * H, 5 * H + 1000, 5 * H, 1000, 6 * H]);
});

test('nextBoundaryMs is correct on the DST days (America/New_York), computed from local wall-clock targets', () => {
  // 2026-03-08: 02:00 EST jumps to 03:00 EDT. 2026-11-01: 02:00 EDT falls back to 01:00 EST.
  const got = delaysIn('America/New_York', [
    [2026, 2, 8, 1, 30, 0, 0],   // spring forward: 01:30 EST -> 05:00 EDT is 2.5 real hours
    [2026, 2, 8, 0, 30, 0, 0],   // 00:30 EST -> 05:00 EDT is 3.5 real hours
    [2026, 10, 1, 0, 30, 0, 0],  // fall back: 00:30 EDT -> 05:00 EST is 5.5 real hours
    [2026, 10, 1, 1, 30, 0, 0],  // 01:30 (first, EDT) -> 05:00 EST is 4.5 real hours
    [2026, 2, 7, 21, 0, 0, 0],   // the evening before spring forward: 21:00 EST -> 05:00 EDT next day is 7 real hours
  ]);
  assert.deepEqual(got, [2.5 * H, 3.5 * H, 5.5 * H, 4.5 * H, 7 * H]);
});

test('nextBoundaryMs: always within [1000, 86400000], never throws on bad input', () => {
  for (let h = 0; h < 24; h++) for (const m of [0, 1, 30, 59]) {
    const d = nextBoundaryMs(new Date(2026, 5, 10, h, m, 0));
    assert.ok(d >= 1000 && d <= 86400000, `${h}:${m} -> ${d}`);
  }
  for (const bad of [null, undefined, 'x', 5, {}, new Date(NaN)]) {
    let d;
    assert.doesNotThrow(() => { d = nextBoundaryMs(bad); }, String(bad));
    assert.ok(Number.isFinite(d) && d >= 1000 && d <= 86400000, String(bad) + ' -> ' + d);
  }
});

test('parsePreviewHour: canonical 0..23 only, first ?hour= wins, anything else is null', () => {
  for (let h = 0; h < 24; h++) assert.equal(parsePreviewHour('?hour=' + h), h, 'hour ' + h);
  assert.equal(parsePreviewHour('?hour=0'), 0, 'zero is a valid preview and not falsy-confused');
  assert.equal(parsePreviewHour('?x=1&hour=14&y=2'), 14);
  assert.equal(parsePreviewHour('?hour=14&hour=19'), 14, 'first occurrence wins');
  assert.equal(parsePreviewHour('?hour=19&hour=14'), 19, 'first occurrence wins');
  for (const bad of ['?hour=24', '?hour=-1', '?hour=7.5', '?hour=x', '?hour=07', '?hour=014', '?hour=', '?hour=14x', '?hour=%31%34', '?hour=1 4', '?Hour=14', '?hours=14', '?hour=99', '', '?', '?x=1'])
    assert.equal(parsePreviewHour(bad), null, JSON.stringify(bad));
  for (const bad of [undefined, null, 14, {}, [], true]) assert.equal(parsePreviewHour(bad), null, String(bad));
});
