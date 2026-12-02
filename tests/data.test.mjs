import { createHash } from 'node:crypto';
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

test('projects.json: 13 projects; public ones have a verified link, private ones none', () => {
  const list = json('data/projects.json');
  assert.ok(Array.isArray(list));
  assert.equal(list.length, 13);
  list.forEach((p, i) => {
    const v = validateProject(p);
    assert.ok(v.ok, `project ${i} (${p && p.title}): ${v.errors.join('; ')}`);
    assert.ok(Array.isArray(p.details) && p.details.length >= 2, `${p.title}: details bullets`);
    assert.match(p.date, /^\d{4}-\d{2}$/, `${p.title}: date`);
  });
  const r = normalizeProjects(list);
  assert.deepEqual(r.errors, []);
  assert.equal(r.projects.length, 13);
  const by = (re) => list.find((p) => re.test(p.title));
  for (const re of [/quill/i, /video convertor/i, /context builder/i, /uve/i, /vox/i, /zot/i, /prebinder/i, /nbscraper/i, /jmeter/i, /executor/i, /gender/i, /sentiment/i, /life-?span/i]) assert.ok(by(re), 'missing ' + re);
  assert.equal(list.filter((p) => /life-?span/i.test(p.title)).length, 1);
  assert.equal(list.length, new Set(list.map((p) => p.title.toLowerCase())).size, 'unique titles');
  assert.equal(by(/budget/i), undefined, 'Budget Buyers has no verified link');
  assert.equal(by(/sre scenario|mcq|rmux/i), undefined, 'not part of the portfolio');
  const priv = list.filter((p) => p.private === true).map((p) => p.title).sort();
  assert.deepEqual(priv, [by(/vox/i).title, by(/zot/i).title].sort());
  for (const p of list) {
    if (p.private) assert.ok(!p.url && !p.repo, `${p.title}: private projects must not carry a link`);
    else assert.ok(p.url || p.repo, `${p.title}: public project needs a link`);
    for (const k of ['url', 'repo']) if (p[k]) assert.ok(!PROFILE.test(p[k]), `${p.title}.${k} must not be the profile URL`);
    if (p.repo) assert.match(p.repo, /^https:\/\/github\.com\/iamshreeram\/[^/]+$/i, p.title);
  }
  assert.equal(by(/video convertor/i).repo, 'https://github.com/iamshreeram/video-convertor');
  assert.equal(by(/video convertor/i).url, 'https://iamshreeram.github.io/video-convertor/');
  assert.equal(by(/quill/i).repo, 'https://github.com/iamshreeram/quill');
  assert.equal(by(/context builder/i).repo, 'https://github.com/iamshreeram/context-builder');
  assert.equal(by(/uve/i).repo, 'https://github.com/iamshreeram/uve');
  assert.match(by(/jmeter/i).url, /^https:\/\/mvnrepository\.com\/artifact\/com\.github\.iamshreeram\.plugins\.jmeter\.functions\/slack-notifier/);
  assert.match(by(/executor/i).url, /^https:\/\/mvnrepository\.com\/artifact\/us\.shreeram\.applications\/executorservice/);
  assert.equal(by(/sentiment/i).details[0].startsWith('Implemented'), true);
});

test('private project descriptions stay generic (checked by hash, so the list is not readable here)', () => {
  const zot = json('data/projects.json').find((p) => /zot/i.test(p.title));
  assert.equal(zot.private, true);
  const words = JSON.stringify(zot).toLowerCase().match(/[a-z0-9.]+/g);
  const sha = (w) => createHash('sha256').update(w).digest('hex');
  const blocked = new Set(["943c3eeb252dbd176df2295566dad51a65ddc81165de0df9873a4ae9f7bf09bd", "84dafaee943e9f1a6bd08b607453ccd1f4f54ef00048bc1ef7ea32382afc8313", "6588ef4db6a357d6d9ca7d0c9feb69bd8e2f236ab88459da5c193b7fa9503187", "c455b7ca7019133f0f564deee3a676978b7c63503118a8379d5bb86017dc1edc", "5cd5c0fcd9399d1dca4a850089209ea28045ba02d344bfee2252ae9bfcbeae10", "3bed2cb3a3acf7b6a8ef408420cc682d5520e26976d354254f528c965612054f", "8efdf55724c97710333b1e6e7ad03e1b61c9c4206a35ca33898058c6e15c9c42", "d9ff7d81747cee7d8bdfc63e33f2e47bacc50df270d71da6a935ad0d7efe98a9"]);
  for (const [i, w] of words.entries()) {
    assert.ok(!blocked.has(sha(w)), 'private entry contains a blocked word at token ' + i);
    if (i > 0) assert.ok(!blocked.has(sha(words[i - 1] + ' ' + w)), 'private entry contains a blocked phrase at token ' + i);
  }
});

test('tooling files exist; nothing from the abandoned redesign remains', () => {
  for (const f of ['package.json', '.nojekyll', 'README.md', 'resume.pdf', 'favicon.ico', 'style/style.css']) assert.ok(existsSync(join(root, f)), f);
  const pkg = json('package.json');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.scripts.test, 'node --test');
  for (const v of Object.values(pkg.scripts)) assert.doesNotMatch(v, /scripts\/check-links/);
});
