import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { validateProject, normalizeProjects } from '../assets/js/lib.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const json = (p) => JSON.parse(read(p));
const PROFILE = /^https:\/\/github\.com\/iamshreeram\/?$/i;

test('projects.json: the 7 résumé projects with a verified link each, all valid', () => {
  const list = json('data/projects.json');
  assert.ok(Array.isArray(list));
  assert.equal(list.length, 7, 'exactly the 7 résumé projects that have a verified link');
  list.forEach((p, i) => {
    const v = validateProject(p);
    assert.ok(v.ok, `project ${i} (${p && p.title}): ${v.errors.join('; ')}`);
    assert.ok(Array.isArray(p.details) && p.details.length >= 1, `${p.title}: details bullets`);
    assert.match(p.date, /^\d{4}-\d{2}$/, `${p.title}: date`);
  });
  const r = normalizeProjects(list);
  assert.deepEqual(r.errors, []);
  assert.equal(r.projects.length, 7);
  const by = (re) => list.find((p) => re.test(p.title));
  for (const re of [/prebinder/i, /nbscraper/i, /jmeter/i, /executor/i, /gender/i, /sentiment/i, /life-?span/i]) assert.ok(by(re), 'missing ' + re);
  assert.equal(by(/budget/i), undefined, 'Budget Buyers has no verified link');
  assert.match(by(/jmeter/i).url, /^https:\/\/mvnrepository\.com\/artifact\/com\.github\.iamshreeram\.plugins\.jmeter\.functions\/slack-notifier/);
  assert.match(by(/executor/i).url, /^https:\/\/mvnrepository\.com\/artifact\/us\.shreeram\.applications\/executorservice/);
  for (const p of list) {
    for (const k of ['url', 'repo']) if (p[k]) assert.ok(!PROFILE.test(p[k]), `${p.title}.${k} must not be the profile URL`);
    if (p.repo) assert.match(p.repo, /^https:\/\/github\.com\/iamshreeram\/[^/]+$/i, p.title);
  }
  assert.equal(by(/sentiment/i).details[0].startsWith('Implemented'), true, 'original typo "mplemented" fixed');
});

test('tooling files exist; nothing from the abandoned redesign remains', () => {
  for (const f of ['package.json', '.nojekyll', 'README.md', 'resume.pdf', 'favicon.ico', 'style/style.css']) assert.ok(existsSync(join(root, f)), f);
  const pkg = json('package.json');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.scripts.test, 'node --test');
  for (const v of Object.values(pkg.scripts)) assert.doesNotMatch(v, /scripts\/check-links/);
});
