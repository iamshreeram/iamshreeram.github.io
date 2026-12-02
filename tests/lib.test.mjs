import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeUrl, validateProject, normalizeProjects, sortProjects,
  formatDate, githubReposToProjects, linkKey, mergeProjects, ACCENTS, normalizeAccent,
} from '../assets/js/lib.js';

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
