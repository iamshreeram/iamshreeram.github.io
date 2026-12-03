// Spec for the landing console (Phase A). Source of truth:
// .ram-status/console-landing-20261202/DESIGN.md (Revision 3 + label clarification below).
// Engine tests run against the REAL index.html content and the REAL data/projects.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as E from '../assets/js/console-engine.js';
import { normalizeProjects } from '../assets/js/lib.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const html = () => read('index.html');

// ---------- build `raw` from the real page, exactly the shape console.js builds from the DOM
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const strip = (s) => decode(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
const sec = (h, id) => h.match(new RegExp(`<section[^>]*id="${id}"[^>]*>([\\s\\S]*?)</section>`))[1];
const lis = (frag) => [...frag.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => strip(m[1]));
function rawFromSite() {
  const h = html();
  const edu = sec(h, 'education');
  const pub = sec(h, 'publication');
  return {
    name: strip(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1]),
    role: strip(h.match(/<p class="role">([\s\S]*?)<\/p>/)[1]),
    location: 'Fayetteville, AR',
    links: [...h.matchAll(/<a class="chip"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ label: strip(m[2]), href: m[1] })),
    summary: lis(sec(h, 'summary')),
    reliability: lis(sec(h, 'operations')),
    skills: [...sec(h, 'skills').matchAll(/<li><strong>([\s\S]*?)<\/strong><span>([\s\S]*?)<\/span><\/li>/g)].map((m) => ({ name: strip(m[1]), items: strip(m[2]).split(',').map((x) => x.trim()).filter(Boolean) })),
    education: [...edu.matchAll(/<h3>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h3>|$)/g)].map((m) => ({ school: strip(m[1]), courses: lis(m[2]) })),
    publication: { title: strip(pub.match(/<h3>([\s\S]*?)<\/h3>/)[1]), text: strip([...pub.matchAll(/<p>([\s\S]*?)<\/p>/g)].pop()[1]) },
    interests: lis(sec(h, 'interests')),
    projects: normalizeProjects(JSON.parse(read('data/projects.json'))).projects,
  };
}
const raw = rawFromSite();
const kb = E.buildKnowledge(raw);
const run = (q) => E.run(q, kb);

const ofType = (blocks, type) => blocks.filter((b) => b.type === type);
const lists = (blocks) => ofType(blocks, 'list');
const flatText = (blocks) => JSON.stringify(blocks);
const listTexts = (blocks) => (lists(blocks)[0] ? lists(blocks)[0].items.map((i) => i.text) : []);
const allHrefs = (blocks) => blocks.flatMap((b) => (b.type === 'list' ? b.items.map((i) => i.href) : b.type === 'links' ? b.items.map((i) => i.href) : [])).filter(Boolean);

const BLOCK_KEYS = {
  text: ['type', 'text'], heading: ['type', 'text'], error: ['type', 'text'], list: ['type', 'items'], table: ['type', 'head', 'rows'],
  links: ['type', 'items'], chips: ['type', 'items'], action: ['type', 'action', 'value'], clear: ['type'],
};
function validBlock(b) {
  assert.ok(b && typeof b === 'object', 'block is an object');
  assert.ok(BLOCK_KEYS[b.type], 'known block type ' + b.type);
  assert.deepEqual(Object.keys(b).sort(), [...BLOCK_KEYS[b.type]].sort(), 'only schema keys on ' + b.type);
  if (b.text !== undefined) assert.equal(typeof b.text, 'string');
  if (b.type === 'list') for (const i of b.items) { assert.equal(typeof i.text, 'string'); assert.ok(Object.keys(i).every((k) => k === 'text' || k === 'href')); if (i.href !== undefined) assert.ok(E.safeHref(i.href), 'safe href ' + i.href); }
  if (b.type === 'links') for (const i of b.items) { assert.equal(typeof i.label, 'string'); assert.ok(E.safeHref(i.href), 'safe href ' + i.href); }
  if (b.type === 'chips') for (const i of b.items) assert.equal(typeof i, 'string');
  if (b.type === 'table') { assert.ok(b.head.every((x) => typeof x === 'string')); assert.ok(b.rows.every((r) => Array.isArray(r) && r.every((x) => typeof x === 'string'))); }
  if (b.type === 'action') { assert.ok(['theme', 'bg'].includes(b.action)); assert.equal(typeof b.value, 'string'); if (b.action === 'bg') assert.ok(['on', 'off'].includes(b.value)); }
}
const validBlocks = (blocks) => { assert.ok(Array.isArray(blocks)); blocks.forEach(validBlock); return blocks; };

// ---------- tokenize / expand / safeHref
test('C-1 tokenize: normalisation, stopwords, short tokens, no cap on the index side', () => {
  assert.deepEqual(E.tokenize('What is your eBPF experience?'), ['ebpf']);
  assert.deepEqual(E.tokenize('C++ and C# in Go, R, c'), ['c++', 'c#', 'go']);
  assert.deepEqual(E.tokenize('Résumé'), ['resume']);
  for (const bad of [null, undefined, 42, {}, [], true]) assert.deepEqual(E.tokenize(bad), []);
  const thirty = Array.from({ length: 30 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}`).join(' ');
  assert.equal(E.tokenize(thirty).length, 30, 'tokenize itself never caps');
});

test('C-2 expandTokens: symmetric groups, deduped, original kept', () => {
  const k = E.expandTokens(['k8s']);
  for (const t of ['k8s', 'kubernetes', 'kube']) assert.ok(k.includes(t), t);
  assert.equal(new Set(k).size, k.length, 'no duplicates');
  assert.ok(E.expandTokens(['ebpf']).includes('bpf'));
  assert.ok(E.expandTokens(['bpf']).includes('ebpf'), 'symmetric');
  assert.ok(E.expandTokens(['go']).includes('golang'));
  assert.deepEqual(E.expandTokens(['zzz']), ['zzz']);
  assert.deepEqual(E.expandTokens([]), []);
});

test('C-3 safeHref: fragments, resume.pdf, https only; everything else null', () => {
  assert.equal(E.safeHref('#projects'), '#projects');
  assert.equal(E.safeHref('#nope'), null);
  assert.equal(E.safeHref('#a', ['a']), '#a');
  assert.equal(E.safeHref('#projects', ['a']), null);
  assert.equal(E.safeHref('resume.pdf'), 'resume.pdf');
  assert.equal(E.safeHref('https://github.com/iamshreeram'), 'https://github.com/iamshreeram');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', '//evil.com/x', './x', '../x', 'foo.pdf', '/resume.pdf', 'resume.pdf?x=1', 'ftp://x/y', '', ' ', null, undefined, 42, {}, []]) {
    assert.equal(E.safeHref(bad), null, String(bad));
  }
});

// ---------- knowledge + commands on the real content
test('C-4 buildKnowledge: defensive; page links survive; unsafe links dropped', () => {
  assert.doesNotThrow(() => E.buildKnowledge({}));
  assert.doesNotThrow(() => E.buildKnowledge(null));
  assert.doesNotThrow(() => E.buildKnowledge({ summary: 'not an array', skills: [null, 3], projects: [{}, null] }));
  const bad = E.buildKnowledge({ links: [{ label: 'x', href: 'javascript:alert(1)' }, { label: 'ok', href: 'https://example.com/a' }] });
  const out = flatText(E.run('contact', bad));
  assert.doesNotMatch(out, /javascript:/);
  assert.match(out, /example\.com/);
  assert.equal(raw.links.length, 4, 'fixture sanity: 3 social + resume');
  assert.ok(raw.links.some((l) => l.href === 'resume.pdf'));
});

test('C-5 help, suggestions, greeting, empty input', () => {
  assert.deepEqual(E.SUGGESTIONS, ['whoami', 'ls projects', 'kubectl get skills', 'cat reliability.md', 'What is your eBPF experience?', 'help']);
  assert.deepEqual(E.COMMAND_NAMES, ['help', 'whoami', 'ls', 'cat', 'man', 'kubectl', 'resume', 'contact', 'theme', 'bg', 'clear', 'sudo']);
  for (const empty of ['', '   ', '\n\t', null, undefined]) assert.deepEqual(E.run(empty, kb), []);
  const help = validBlocks(run('help'));
  const text = flatText(help);
  for (const w of ['whoami', 'ls', 'cat', 'man', 'kubectl', 'theme', 'bg on|off', 'clear', 'help']) assert.ok(text.includes(w), 'help mentions ' + w);
  assert.doesNotMatch(text, /accent/i, 'help no longer mentions the removed accent command');
  assert.deepEqual(ofType(help, 'chips')[0].items, E.SUGGESTIONS);
  for (const g of ['hello', 'Hi!', 'hey', 'YO']) {
    const b = validBlocks(run(g));
    assert.ok(ofType(b, 'text').length >= 1 && ofType(b, 'chips').length === 1, g);
  }
  assert.deepEqual(flatText(run('help')), flatText(run('  HELP  ')), 'case and whitespace tolerant');
  assert.deepEqual(flatText(run('commands')), flatText(run('help')), 'free-text intent');
});

test('C-6 whoami / contact / resume', () => {
  const who = validBlocks(run('whoami'));
  const text = flatText(who);
  for (const s of ['Shreeram Vaidhyanathan', 'Site Reliability Engineer', 'Fayetteville']) assert.ok(text.includes(s), s);
  const links = ofType(who, 'links')[0].items;
  const hrefs = links.map((l) => l.href);
  for (const h of ['https://github.com/iamshreeram', 'https://www.linkedin.com/in/iamshreeram', 'resume.pdf']) assert.ok(hrefs.includes(h), h);
  assert.ok(links.some((l) => /GitHub/.test(l.label)) && links.some((l) => /LinkedIn/.test(l.label)), 'labels name the site, not just the handle');
  assert.equal(new Set(links.map((l) => l.label)).size, links.length, 'labels are unique');
  assert.deepEqual(ofType(run('contact'), 'links')[0].items.map((l) => l.href).sort(), hrefs.slice().sort());
  assert.deepEqual(run('resume'), [{ type: 'links', items: [{ label: 'Résumé (PDF)', href: 'resume.pdf' }] }]);
  assert.ok(flatText(run('how can I contact you')).includes('github.com/iamshreeram'));
  assert.ok(flatText(run('send me your resume')).includes('resume.pdf'));
  assert.ok(flatText(run('who are you')).includes('Shreeram Vaidhyanathan'));
});

test('C-7 ls projects: newest first, url then repo, private has no link', () => {
  const items = lists(validBlocks(run('ls projects')))[0].items;
  assert.equal(items.length, 13);
  assert.ok(items[0].text.startsWith('Quill'), 'newest first, ties by title');
  assert.ok(items.at(-1).text.startsWith('Life-Span Calculator'));
  const dates = items.map((i) => i.text.match(/\((\d{4}-\d{2})\)/)[1]);
  assert.deepEqual(dates, dates.slice().sort().reverse());
  const byName = (n) => items.find((i) => i.text.startsWith(n));
  assert.equal(byName('Video Convertor').href, 'https://iamshreeram.github.io/video-convertor/', 'url wins over repo');
  assert.equal(byName('Quill').href, 'https://github.com/iamshreeram/quill');
  assert.ok(byName('Jmeter').href.startsWith('https://mvnrepository.com/'));
  for (const n of ['Zot', 'Vox']) { assert.equal(byName(n).href, undefined, n + ' is private: no link'); assert.match(byName(n).text, /private/i); }
  assert.deepEqual(flatText(run('ls')), flatText(run('ls projects')));
  assert.deepEqual(flatText(run('show me your projects')), flatText(run('ls projects')));
  const skills = ofType(validBlocks(run('ls skills')), 'table')[0];
  assert.equal(skills.rows.length, 6);
  assert.equal(ofType(validBlocks(run('ls foo')), 'error').length, 1);
});

test('C-8 man / cat <project>', () => {
  const q = validBlocks(run('man quill'));
  assert.equal(ofType(q, 'heading')[0].text, 'Quill - AI writing assistant for your clipboard');
  assert.ok(flatText(q).includes('Lightweight system-wide text rewriter'));
  assert.equal(lists(q)[0].items.length, 4);
  assert.ok(ofType(q, 'links')[0].items.some((l) => l.label === 'Source code' && l.href === 'https://github.com/iamshreeram/quill'));
  const v = ofType(validBlocks(run('man Video Convertor')), 'links')[0].items;
  assert.ok(v.some((l) => l.label === 'Live site' && l.href === 'https://iamshreeram.github.io/video-convertor/'));
  assert.ok(v.some((l) => l.label === 'Source code' && l.href === 'https://github.com/iamshreeram/video-convertor'));
  const vox = validBlocks(run('man vox'));
  assert.ok(flatText(vox).includes('Private repository'));
  assert.deepEqual(allHrefs(vox), []);
  assert.deepEqual(flatText(run('MAN    Quill')), flatText(run('man quill')));
  assert.deepEqual(flatText(run('cat quill')), flatText(run('man quill')));
  assert.equal(ofType(run('man context builder'), 'heading')[0].text.startsWith('Context Builder'), true);
  const none = validBlocks(run('man nope'));
  assert.match(ofType(none, 'error')[0].text, /No manual entry for nope/);
  assert.ok(ofType(none, 'chips')[0].items.includes('ls projects'));
  assert.equal(ofType(run('man'), 'error').length, 1);
});

test('C-9 cat <section>.md', () => {
  const cases = { 'summary.md': raw.summary, 'reliability.md': raw.reliability, 'interests.md': raw.interests };
  for (const [f, expected] of Object.entries(cases)) assert.deepEqual(listTexts(validBlocks(run('cat ' + f))), expected, f);
  assert.equal(raw.summary.length, 6);
  assert.equal(raw.reliability.length, 7);
  assert.ok(listTexts(run('cat skills.md')).length === 6);
  assert.ok(flatText(run('cat education.md')).includes('Bellevue University'));
  assert.ok(flatText(run('cat publication.md')).includes('Anti-Phishing'));
  assert.equal(ofType(run('cat nothing.md'), 'error').length, 1);
  assert.equal(ofType(run('cat'), 'error').length, 1);
});

test('C-10 kubectl', () => {
  const t = ofType(validBlocks(run('kubectl get skills')), 'table')[0];
  assert.deepEqual(t.head, ['NAME', 'READY', 'ITEMS']);
  assert.equal(t.rows.length, 6);
  assert.ok(t.rows.every((r) => r[1] === '1/1'));
  assert.equal(t.rows[0][0], 'Languages');
  for (const c of ['kubectl get pods', 'kubectl get projects']) assert.equal(ofType(validBlocks(run(c)), 'table')[0].rows.length, 13, c);
  assert.ok(flatText(run('kubectl describe skill docker')).includes('Docker'));
  assert.equal(ofType(run('kubectl describe skill zzz'), 'error').length, 1);
  assert.match(ofType(run('kubectl delete pod x'), 'error')[0].text, /unknown command/);
  assert.equal(ofType(run('kubectl'), 'error').length, 1);
});

test('C-11 theme / clear / sudo actions', () => {
  assert.deepEqual(ofType(validBlocks(run('theme dark')), 'action'), [{ type: 'action', action: 'theme', value: 'dark' }]);
  assert.deepEqual(ofType(run('Theme LIGHT'), 'action'), [{ type: 'action', action: 'theme', value: 'light' }]);
  assert.equal(ofType(run('theme purple'), 'error').length, 1);
  assert.equal(ofType(run('theme'), 'error').length, 1);
  assert.deepEqual(run('clear'), [{ type: 'clear' }]);
  const sudo = validBlocks(run('sudo rm -rf /'));
  assert.match(flatText(sudo), /sudoers/);
  assert.equal(ofType(sudo, 'action').length, 0);
});

// ---------- retrieval relevance on the real content (frozen scoring, Rev 3)
const top = (q, n = 3) => listTexts(validBlocks(run(q))).slice(0, n);
const isFallback = (q) => { const b = validBlocks(run(q)); return flatText(b).includes('I can only answer from what is on this page') && ofType(b, 'chips')[0].items.join('|') === E.SUGGESTIONS.join('|'); };

test('C-12 relevance fixtures', () => {
  for (const q of ['What is your eBPF experience?', 'ebpf']) { const t = top(q, 2); assert.equal(t.length, 2, q); assert.ok(t.every((x) => /ebpf/i.test(x)), q + ' -> ' + t.join(' || ')); }
  assert.match(ofType(run('ebpf'), 'text')[0].text, /^Here is what I found about "ebpf"/);
  for (const q of ['kubernetes', 'k8s']) assert.ok(top(q, 1)[0].startsWith('DevOps tools:'), q);
  assert.ok(top('rust').some((x) => /rust/i.test(x)));
  assert.ok(ofType(run('rust'), 'links')[0].items.some((l) => /quill|video-convertor/.test(l.href)));
  assert.ok(top('go').some((x) => /\bgo\b/i.test(x)));
  assert.ok(top('llm').some((x) => /LLM/.test(x)));
  assert.ok(/^(Measurable results|Operational tooling)/.test(top('incident portal', 1)[0]));
  assert.ok(top('prometheus', 1)[0].startsWith('Analytics at scale'));
  assert.ok(top('forensics', 1)[0].includes('Bellevue'));
  assert.ok(top('quill', 1)[0].startsWith('Quill'), 'project title boost');
  for (const q of ['zzqx', 'the', 'what is', 'c', 'r', 'xyzzy plugh']) assert.ok(isFallback(q), 'fallback for ' + JSON.stringify(q));
  assert.deepEqual(flatText(run('ebpf kernel probes')), flatText(run('ebpf kernel probes')), 'deterministic');
  const long = ofType(run('ebpf ' + 'x'.repeat(500)), 'text')[0].text;
  assert.ok(long.length < 130, 'query echo is trimmed');
  assert.ok(lists(run('ebpf')).every((l) => l.items.length <= 3));
});

test('C-13 engine works on tiny / empty knowledge', () => {
  const empty = E.buildKnowledge({});
  for (const q of ['ebpf', 'ls projects', 'whoami', 'man quill', 'cat summary.md', 'kubectl get skills', 'help']) assert.doesNotThrow(() => validBlocks(E.run(q, empty)), q);
  assert.ok(flatText(E.run('ls projects', empty)).length > 0);
  const one = E.buildKnowledge({ summary: ['Only fact about ebpf here.'] });
  assert.ok(listTexts(E.run('ebpf', one))[0].includes('Only fact'));
  assert.ok(flatText(E.run('prometheus', one)).includes('I can only answer'));
  assert.doesNotThrow(() => E.run('ebpf', undefined));
  assert.doesNotThrow(() => E.run('ebpf', null));
});

// ---------- completion
test('C-14 complete(): exact fixtures', () => {
  const c = (l) => E.complete(l, kb);
  assert.deepEqual(c('he'), ['help']);
  assert.deepEqual(c('ku'), ['kubectl']);
  assert.deepEqual(c('kubectl g'), ['kubectl get']);
  assert.deepEqual(c('kubectl get s'), ['kubectl get skills']);
  assert.deepEqual(c('kubectl describe s'), ['kubectl describe skill']);
  assert.deepEqual(c('man qu'), ['man quill']);
  assert.deepEqual(c('man v'), ['man video convertor', 'man vox']);
  assert.deepEqual(c('man vid'), ['man video convertor']);
  assert.deepEqual(c('man context b'), ['man context builder']);
  assert.deepEqual(c('theme d'), ['theme dark']);
  assert.deepEqual(c('accent r'), [], 'the accent command was removed');
  assert.deepEqual(c('accent '), [], 'the accent command was removed');
  assert.deepEqual(c('ls p'), ['ls projects']);
  assert.deepEqual(c('c'), ['cat', 'clear', 'contact']);
  assert.deepEqual(c('b'), ['bg']);
  assert.deepEqual(c('bg '), ['bg off', 'bg on']);
  assert.deepEqual(c('bg o'), ['bg off', 'bg on']);
  assert.deepEqual(c('bg of'), ['bg off']);
  assert.deepEqual(c('bg on x'), []);
  assert.equal(c('man ').length, 13);
  assert.equal(c('cat ').length, 6 + 13);
  assert.deepEqual(c('cat ').slice().sort(), c('cat '), 'sorted');
  for (const none of ['zzz', '', '   ', 'help ', 'whoami x', 'what about ebpf']) assert.deepEqual(c(none), [], JSON.stringify(none));
  for (const bad of [null, undefined, 42]) assert.doesNotThrow(() => E.complete(bad, kb));
  assert.equal(new Set(c('c')).size, c('c').length);
});

// ---------- robustness / schema across a corpus
test('C-15 robustness: hostile inputs never throw, stay fast, emit schema-valid blocks', () => {
  const hostile = ['x'.repeat(20000), 'a(b[ .*+?^${}()|[]\\', ' ebpf ', '<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'ls ../../etc/passwd', 'man ' + 'q'.repeat(5000), 'theme dark; rm -rf /', '\u0000\u0001\u202e', 'ebpf\n\ncat', 42, {}, ['a'], null, undefined];
  for (const h of hostile) {
    const t0 = performance.now();
    let blocks;
    assert.doesNotThrow(() => { blocks = E.run(h, kb); }, String(h).slice(0, 30));
    assert.ok(performance.now() - t0 < 250, 'fast: ' + String(h).slice(0, 20));
    validBlocks(blocks);
  }
  const corpus = ['help', 'whoami', 'contact', 'resume', 'ls projects', 'ls skills', 'man quill', 'man zot', 'cat summary.md', 'cat education.md', 'kubectl get skills', 'kubectl get pods', 'kubectl describe skill python', 'theme light', 'accent amber', 'clear', 'sudo ls', 'hello', 'ebpf', 'kubernetes', 'zzqx', 'who are you', 'how can I contact you'];
  for (const q of corpus) validBlocks(run(q));
});

// ---------- page markup (Stage 1: drawer; DESIGN.md Rev 8)
test('C-16 index.html: Explore button + drawer markup, console no longer in main', () => {
  const h = html();
  assert.match(h, /<main[^>]*>\s*<section id="summary">/, 'main starts with #summary again');
  assert.doesNotMatch(h, /id="console"(?![\w-])|entry-links/, 'no in-page console section or entry links');
  const btn = h.match(/<button id="explore-btn"[^>]*>[\s\S]*?<\/button>/)[0];
  for (const needle of ['type="button"', 'class="icon-btn explore-btn"', 'aria-label="Explore my work"', 'aria-haspopup="dialog"', 'aria-controls="explore-drawer"', 'aria-expanded="false"', 'aria-keyshortcuts="Control+K Meta+K"', 'fa-terminal', '<span class="explore-label" aria-hidden="true">Explore</span>']) assert.ok(btn.includes(needle), needle);
  assert.match(btn.match(/<button[^>]*>/)[0], /\shidden[\s>]/, 'hidden until JS confirms <dialog> support');
  const nav = h.indexOf('<nav class="site-nav"');
  assert.ok(h.indexOf('</ul>', nav) < h.indexOf('id="explore-btn"') && h.indexOf('id="explore-btn"') < h.indexOf('id="theme-toggle"'), 'button sits between ul.nav-links and #theme-toggle');
  const dlg = h.match(/<dialog id="explore-drawer" aria-labelledby="explore-title">([\s\S]*?)<\/dialog>/);
  assert.ok(dlg, 'native dialog');
  const s = dlg[1];
  assert.doesNotMatch(s, /\shidden[\s>]/, 'nothing inside the dialog uses hidden');
  assert.match(s, /<h2 id="explore-title">Explore my work<\/h2>/);
  const close = s.match(/<button id="explore-close"[^>]*>/)[0];
  assert.ok(close.includes('type="button"') && close.includes('aria-label="Close explore panel"'));
  assert.match(s, /<p class="console-intro">Run a command or ask a question\. Answers come from this page \(no AI model, nothing leaves your browser\)\.<\/p>/);
  assert.match(s, /<form id="console-form">/);
  const input = s.match(/<input[^>]*id="console-input"[^>]*>/)[0];
  for (const needle of ['type="text"', 'autocomplete="off"', 'autocapitalize="off"', 'spellcheck="false"', 'maxlength="200"', 'aria-keyshortcuts="Control+K Meta+K"']) assert.ok(input.includes(needle), needle);
  assert.match(s, /<label for="console-input" class="sr-only">Ask a question or run a command<\/label>/);
  assert.match(s, /<button type="submit"[^>]*>Run<\/button>/);
  const chips = s.match(/<div id="console-chips"[^>]*>/)[0];
  assert.ok(/role="group"/.test(chips) && /aria-label="Example commands"/.test(chips));
  assert.match(s, /<small class="console-hint">[^<]*Ctrl\/Cmd\+K[^<]*Esc[^<]*<\/small>/);
  const out = s.match(/<div id="console-output"[^>]*>/)[0];
  for (const needle of ['role="log"', 'aria-live="polite"', 'aria-relevant="additions"', 'aria-label="Console output"', 'data-empty="true"']) assert.ok(out.includes(needle), needle);
  assert.doesNotMatch(out, /hidden|tabindex/, 'live region starts without tabindex');
  assert.ok(h.indexOf('<dialog') > h.indexOf('</main>') && h.indexOf('<dialog') < h.indexOf('src="assets/js/ui.js"'), 'dialog after main, before scripts');
  const i = h.indexOf('href="style/effects.css"');
  assert.ok(i > -1 && h.indexOf('href="style/console.css"') > i, 'console.css after effects.css');
  assert.ok(h.indexOf('<script type="module" src="assets/js/console.js"></script>') > h.indexOf('src="assets/js/fx.js"'));
});

// ---------- static checks on the new JS/CSS
test('C-17 console-engine.js is pure; console.js drawer glue is safe, ordered, guarded', () => {
  const eng = read('assets/js/console-engine.js');
  assert.doesNotMatch(eng, /\bdocument\b|\bwindow\b|\blocalStorage\b|\bfetch\s*\(|innerHTML|\beval\s*\(|new Function/, 'engine has no DOM/network');
  assert.match(eng, /from '\.\/lib\.js'/);
  const js = read('assets/js/console.js');
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/);
  assert.match(js, /from '\.\/console-engine\.js'/);
  assert.match(js, /normalizeProjects[\s\S]*from '\.\/lib\.js'|from '\.\/lib\.js'[\s\S]*normalizeProjects/);
  assert.match(js, /textContent/);
  assert.match(js, /safeHref\(/, 'render re-checks every href');
  assert.match(js, /noopener noreferrer/);
  const iBuild = js.indexOf('buildKnowledge(');
  const iSubmit = js.indexOf("addEventListener('submit'");
  const iReveal = js.search(/\.hidden\s*=\s*false/);
  const iFetch = js.indexOf("fetch('data/projects.json'");
  assert.ok(iBuild > -1 && iSubmit > iBuild && iReveal > iSubmit && iFetch > iReveal, `init order build(${iBuild}) < submit(${iSubmit}) < reveal button(${iReveal}) < fetch(${iFetch})`);
  assert.match(js, /submit'[\s\S]{0,200}preventDefault\(\)/, 'submit always preventDefault');
  for (const needle of ['ctrlKey', 'metaKey', 'defaultPrevented', 'isComposing', 'altKey', 'shiftKey', "'Tab'", "'ArrowUp'", "'ArrowDown'", 'data-empty', 'tabindex', 'complete(', 'showModal', "addEventListener('close'", 'explore-open', 'aria-expanded', 'getBoundingClientRect', 'explore-btn', 'explore-close', 'explore-drawer']) assert.ok(js.includes(needle), 'console.js: ' + needle);
  assert.match(js, /typeof\s+\w+\.showModal\s*===\s*'function'/, 'dialog support is feature-detected');
  assert.match(js, /startsWith\('#'\)/, 'fragment links close the drawer');
  assert.doesNotMatch(js, /key\s*===\s*['"]Escape['"]/, 'Escape is the native dialog close: no clear-on-Escape logic');
  assert.doesNotMatch(js, /key\s*===\s*['"]\/['"]/, 'no single-character "/" shortcut');
  assert.match(js, /if\s*\(\s*!\s*\w+\s*\|\|\s*!\s*\w+/, 'bails out when elements are missing');
  assert.match(js, /\.ok\b/, 'non-OK fetch responses are handled');
});

test('C-18 console.css: drawer contract, tokens only, scoped, collapsed output, print', () => {
  assert.ok(existsSync(join(root, 'style/console.css')));
  const c = read('style/console.css');
  assert.ok(c.split('\n').length <= 260, 'compact');
  assert.doesNotMatch(c, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, 'no colour literals: tokens only');
  const used = new Set([...c.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]));
  for (const tk of used) assert.ok(['text', 'muted', 'link', 'accent', 'bg', 'surface', 'border', 'radius', 'hover'].includes(tk), 'allowed token --' + tk);
  assert.match(c, /monospace/);
  assert.doesNotMatch(c, /backdrop-filter|background-attachment|@import|url\(/);
  assert.doesNotMatch(c, /#console(?![\w-])/, 'no rule may depend on the removed #console ancestor');
  assert.doesNotMatch(c, /entry-links/, 'obsolete entry-link rules removed');
  const sr = c.match(/#explore-drawer\s+\.sr-only\s*\{[^}]*\}/);
  assert.ok(sr && /clip:\s*rect\(0,\s*0,\s*0,\s*0\)/.test(sr[0]) && !/display:\s*none|visibility:\s*hidden/.test(sr[0]), 'drawer-scoped visually-hidden label');
  assert.match(c, /#explore-drawer:not\(\[open\]\)\s*\{[^}]*display:\s*none/);
  assert.match(c, /#explore-btn\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
  const drawer = c.match(/#explore-drawer\s*\{([^}]*)\}/)[1];
  assert.match(drawer, /background:\s*var\(--bg\)/, 'solid drawer background');
  assert.match(drawer, /display:\s*flex/);
  assert.ok(/height:\s*100vh/.test(drawer) && /height:\s*100dvh/.test(drawer), '100vh fallback + 100dvh');
  assert.match(drawer, /width:\s*min\(30rem,\s*100vw\)/);
  assert.match(drawer, /overflow-y:\s*auto/);
  assert.match(c, /#explore-drawer::backdrop\s*\{[^}]*background:\s*var\(--bg,\s*Canvas\)[^}]*opacity:\s*0?\.6/);
  assert.match(c, /\.explore-head\s*\{[^}]*position:\s*sticky/);
  assert.match(drawer, /padding:\s*0\s+1rem\s+1rem/, 'no top padding: nothing scrolls visibly above the sticky head');
  assert.match(drawer, /scroll-padding-top:\s*4\.5rem/, 'focused/scrolled controls are not hidden under the sticky head');
  assert.match(c.match(/\.explore-head\s*\{[^}]*\}/)[0], /padding-top:\s*1rem/);
  const empty = c.match(/#console-output\[data-empty="true"\]\s*\{([^}]*)\}/);
  assert.ok(empty, 'collapsed state rule');
  assert.match(empty[1], /flex:\s*0\s+0\s+0/);
  assert.match(empty[1], /min-height:\s*0/);
  assert.match(empty[1], /height:\s*0/);
  assert.doesNotMatch(empty[1], /display:\s*none|visibility:\s*hidden/);
  const full = c.match(/#console-output:not\(\[data-empty="true"\]\)\s*\{([^}]*)\}/);
  assert.ok(full && /flex:\s*1\s+1\s+auto/.test(full[1]) && /min-height:\s*8rem/.test(full[1]), 'non-empty output grows');
  assert.match(c, /#console-output\s*\{[^}]*background(-color)?:\s*var\(--bg\)/, 'solid --bg output panel keeps the tested contrast');
  assert.match(c, /#console-input[^{]*\{[^}]*font-size:\s*(1rem|16px|1\.\d+rem)/, 'input >= 16px');
  const mo = c.indexOf('@media (prefers-reduced-motion: no-preference)');
  assert.ok(mo > -1, 'slide-in lives in a no-preference media query');
  assert.doesNotMatch(c.slice(0, mo), /animation|transition|@keyframes/, 'nothing animates outside the no-preference query');
  assert.match(c, /\.explore-label\s*\{[^}]*display:\s*none/, 'icon-only on small screens');
  assert.match(c, /@media\s*\(min-width:\s*760px\)[\s\S]*\.explore-btn/, 'pill with label on wide screens');
  assert.match(c, /@media\s*\(max-width:\s*720px\)[\s\S]*#explore-drawer[\s\S]*#console-form/, 'small-screen layout rules');
  assert.match(c, /@media\s+print\s*\{[\s\S]*#explore-drawer,\s*#explore-drawer::backdrop,\s*#explore-btn\s*\{[^}]*display:\s*none\s*!important/);
});

// ---------- Revision 5: validator findings
test('C-19 recruiter basics: location, role, education answer from the page header/sections', () => {
  for (const q of ['where are you based', 'Where do you live?', 'where are you located', 'your location']) assert.ok(flatText(run(q)).includes('Fayetteville'), q);
  for (const q of ['what is your current role', 'what do you do', 'your job title']) assert.ok(flatText(run(q)).includes('Site Reliability Engineer'), q);
  for (const q of ['where did you study', 'degree', 'masters degree', 'what is your education', 'which university did you attend']) assert.ok(flatText(run(q)).includes('Bellevue University'), q);
  assert.ok(!flatText(run('what do you do on-call')).includes('Fayetteville'), 'only the exact "what do you do" is a role question');
  assert.deepEqual(E.tokenize('based current currently'), [], 'based/current/currently are stopwords');
  assert.deepEqual(E.tokenize('Slack-based'), ['slack']);
  assert.ok(E.expandTokens(['degree']).includes('university'));
});

test('C-11b the accent command is gone: colour follows the clock, so it is ordinary text with no action', () => {
  assert.ok(!E.COMMAND_NAMES.includes('accent'));
  for (const q of ['accent rose', 'accent neon', 'accent', 'Accent GREEN', 'accent violet now']) {
    assert.doesNotThrow(() => E.run(q, kb), q);
    const blocks = validBlocks(run(q));
    assert.equal(ofType(blocks, 'action').length, 0, q + ' must not produce an action block');
  }
});

test('C-20 errors never carry their own "error:" prefix (CSS adds it)', () => {
  for (const q of ['kubectl get nodes', 'kubectl delete x', 'man', 'cat', 'cat nothing.md', 'ls foo', 'theme purple', 'man nope', 'kubectl describe skill zzz', 'kubectl']) {
    const errs = ofType(run(q), 'error');
    assert.ok(errs.length >= 1, q);
    for (const e of errs) assert.doesNotMatch(e.text, /^\s*error\s*:/i, q + ' -> ' + e.text);
  }
});

test('C-21 private projects never get links, even if url/repo are present', () => {
  const k = E.buildKnowledge({ projects: [{ title: 'Secret - hidden tool', description: 'A hidden tool.', details: ['secretword inside'], repo: 'https://github.com/a/b', url: 'https://a.example/', private: true, date: '2026-01' }] });
  assert.deepEqual(allHrefs(E.run('ls projects', k)), []);
  assert.deepEqual(allHrefs(E.run('man secret', k)), []);
  assert.ok(flatText(E.run('man secret', k)).includes('Private repository'));
  assert.deepEqual(allHrefs(E.run('secretword', k)), []);
  assert.ok(E.run('secretword', k).every((b) => b.type !== 'links'));
});

test('C-22 ranking internals are pinned: idf, project title boost, expansion weight', () => {
  const idf = E.buildKnowledge({ summary: ['common one', 'common two', 'rare three'] });
  assert.equal(listTexts(E.run('common rare', idf))[0], 'rare three', 'rarer token outweighs a common one');
  const boost = E.buildKnowledge({ summary: ['zebra stripes are fast'], projects: [{ title: 'Zebra - tool', description: 'A tool.', details: ['made of things'], date: '2026-01' }] });
  assert.ok(listTexts(E.run('zebra', boost))[0].startsWith('Zebra'), 'title match boosts project facts above an equal summary fact');
  const w = E.buildKnowledge({ summary: ['kube something', 'k8s something'] });
  assert.equal(listTexts(E.run('k8s', w))[0], 'k8s something', 'literal token (w=1) outranks an expansion-only match (w=0.5)');
});

// ---------- Stage 2: bg command (DESIGN.md Revision 3, section 3)
test('C-23 bg on|off: action blocks, tolerance, usage errors, no error: prefix', () => {
  assert.deepEqual(ofType(validBlocks(run('bg on')), 'action'), [{ type: 'action', action: 'bg', value: 'on' }]);
  assert.deepEqual(ofType(validBlocks(run('bg off')), 'action'), [{ type: 'action', action: 'bg', value: 'off' }]);
  assert.deepEqual(ofType(run('  BG   OFF  '), 'action'), [{ type: 'action', action: 'bg', value: 'off' }]);
  assert.deepEqual(ofType(run('Bg On'), 'action'), [{ type: 'action', action: 'bg', value: 'on' }]);
  for (const bad of ['bg', 'bg maybe', 'bg on off', 'bg 1']) {
    const blocks = validBlocks(run(bad));
    assert.equal(ofType(blocks, 'action').length, 0, bad);
    const errors = ofType(blocks, 'error');
    assert.equal(errors.length, 1, bad);
    assert.equal(errors[0].text, 'usage: bg on|off');
    assert.ok(!/^error:/i.test(errors[0].text));
  }
  assert.ok(E.COMMAND_NAMES.includes('bg'));
});
