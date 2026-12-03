import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const html = () => read('index.html');
const css = () => read('style/style.css');

// ---- WCAG helpers
const lum = (hex) => {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
function tokens(block) {
  const out = {};
  for (const m of block.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) out[m[1]] = m[2];
  return out;
}
function blockAfter(src, startRe) {
  const m = src.match(startRe);
  assert.ok(m, 'CSS block not found: ' + startRe);
  const open = src.indexOf('{', m.index);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i);
  }
  assert.fail('unbalanced CSS block');
}

test('files: modernised original; old strobe script and redesign leftovers gone', () => {
  for (const f of ['index.html', 'style/style.css', 'style/effects.css', 'style/console.css', 'style/impact.css', 'style/graphs.css', 'assets/js/console-engine.js', 'assets/js/ebpf.js', 'assets/js/ebpf-controller.js', 'assets/js/ebpf-sim.js', 'assets/js/console.js', 'assets/js/tabs.js', 'assets/js/graphs-model.js', 'assets/js/graphs.js', 'assets/js/lib.js', 'assets/js/projects.js', 'assets/js/ui.js', 'assets/js/timeofday.js', 'assets/js/fx.js', 'data/projects.json', 'resume.pdf', 'favicon.ico']) assert.ok(existsSync(join(root, f)), f);
  for (const f of ['script.js', 'assets/css', 'assets/js/common.js', 'gallery.html', 'add.html', 'docs', 'scripts']) assert.equal(existsSync(join(root, f)), false, f + ' must not exist');
  assert.deepEqual(readdirSync(join(root, 'assets/js')).sort(), ['console-engine.js', 'console.js', 'ebpf-controller.js', 'ebpf-sim.js', 'ebpf.js', 'fx.js', 'graphs-model.js', 'graphs.js', 'lib.js', 'projects.js', 'tabs.js', 'timeofday.js', 'ui.js']);
});

test('index.html: head (charset, viewport, SEO/social, fonts without @import, pre-paint theme)', () => {
  const h = html();
  assert.match(h.slice(0, 400), /<meta charset="utf-8">/i);
  assert.match(h, /<html[^>]*\slang="en"/i);
  assert.match(h, /<meta name="viewport" content="width=device-width, initial-scale=1"\s*\/?>/i);
  assert.match(h, /<meta name="theme-color" content="#b7e045"/i);
  for (const p of ['og:title', 'og:description', 'og:type']) assert.match(h, new RegExp(`<meta property="${p}"`), p);
  assert.match(h, /<meta name="description"/);
  assert.match(h, /<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com"/);
  assert.match(h, /fonts\.googleapis\.com\/css2?\?[^"]*Lato[^"]*display=swap/);
  assert.match(h, /font-awesome/);
  assert.match(h, /<link href="style\/style\.css" rel="stylesheet">/);
  assert.match(h, /localStorage\.getItem\('theme'\)/, 'pre-paint theme script (avoids flash)');
  assert.doesNotMatch(css(), /@import/);
});

test('index.html: structure, landmarks and accessibility', () => {
  const h = html();
  assert.match(h, /<a class="skip-link" href="#main">/);
  assert.equal((h.match(/<h1[\s>]/g) || []).length, 1, 'exactly one h1');
  assert.match(h, /<h1[^>]*>\s*Shreeram Vaidhyanathan/);
  assert.match(h, /<header class="site-header" id="top">/);
  assert.match(h, /<nav class="site-nav" aria-label="Page sections">/);
  assert.match(h, /<main id="main" class="container">/);
  assert.match(h, /<footer class="site-footer">/);
  const nav = h.match(/<ul class="nav-links">([\s\S]*?)<\/ul>/);
  assert.ok(nav, 'ul.nav-links');
  const targets = [...nav[1].matchAll(/href="#([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(targets, ['summary', 'operations', 'skills', 'projects', 'education']);
  for (const t of [...targets, 'publication', 'interests']) assert.match(h, new RegExp(`<section[^>]*id="${t}"`), 'section #' + t);
  assert.match(h, /<button id="theme-toggle" class="icon-btn" type="button" aria-label="Dark theme" aria-pressed="true"><i class="fa fa-sun-o"/);
  assert.match(h, /id="year"/);
  assert.match(h, /<h2[^>]*>\s*Open Projects\s*<\/h2>/);
  assert.doesNotMatch(h, /<h1[^>]*class="section"/);
  assert.doesNotMatch(h, /\son(click|load|error)\s*=/i);
  for (const m of h.matchAll(/<a\b[^>]*target="_blank"[^>]*>/gi)) assert.match(m[0], /rel="[^"]*noopener[^"]*noreferrer[^"]*"/i);
  for (const m of h.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
    const r = m[1];
    if (/^(https?:|mailto:|#)/i.test(r)) continue;
    assert.ok(!r.startsWith('/'), 'relative refs only: ' + r);
    assert.ok(existsSync(resolve(root, r.split('#')[0].split('?')[0])), 'missing local file ' + r);
  }
  assert.ok(h.split('\n').length < 230, 'index.html stays compact');
});

test('index.html: your original content is preserved (and fixes kept)', () => {
  const h = html();
  for (const t of ['Summary', 'Publication', 'Skills', 'Open Projects', 'Education', 'Interests', 'Anti-Phishing with Genetic Algorithm', 'IEEE INSPEC # - 1174536', 'SASTRA University', 'Bellevue University', 'Hack-a-thons', 'Site Reliability Engineer', 'Performance Consultant', 'Machine Learning Enthusiast', 'Languages', 'Operating Systems', 'DevOps tools', 'Web UI Profiling', 'Compiler Designs', 'Penetration Testing']) assert.ok(h.includes(t), 'missing: ' + t);
  for (const u of ['https://github.com/iamshreeram', 'https://www.linkedin.com/in/iamshreeram', 'https://www.pinterest.com/iamshreeram/']) assert.ok(h.includes(u), u);
  assert.match(h, /href="resume\.pdf"/);
  assert.match(h, /Fayetteville, AR/);
  assert.doesNotMatch(h, /Fayetville|shreeram\.us\/resume\.pdf/);
  for (const t of ['Life-Span Calculator', 'Budget Buyers', 'Sentiment Analyzer']) assert.ok(!h.includes(t), 'hard-coded project: ' + t);
  assert.match(h, /<div id="project-grid" class="cards">/);
  assert.match(h, /<noscript>[\s\S]*?github\.com\/iamshreeram[\s\S]*?<\/noscript>/);
});

test('index.html: removed items stay removed (photos site, back-to-top)', () => {
  const h = html();
  assert.doesNotMatch(h, /shreeram\.photos|fa-camera/i, 'photography site is not reachable');
  assert.doesNotMatch(h, /Back to top|href="#top"/i, 'no back-to-top link (sticky nav covers it)');
});

test('CSS: EVERY section is a box, projects included (owner asked for boxes on all sections)', () => {
  const c = css();
  const rules = [...c.matchAll(/(?:^|\n)main section\s*\{([^}]*)\}/g)].map((m) => m[1]);
  const box = rules.find((r) => /border:\s*1px solid var\(--border\)/.test(r));
  assert.ok(box, 'one shared rule: main section { border: 1px solid var(--border); ... }');
  assert.match(box, /background:\s*var\(--surface\)/);
  assert.match(box, /border-radius:\s*var\(--radius\)/);
  assert.match(box, /padding:\s*\d+px\s+\d+px/);
  assert.doesNotMatch(c, /main section:not\(/, 'no section is exempt from the box');
  assert.doesNotMatch(c, /#ops-list\.bullets\s*\{/, 'no special box only for ops: all sections share one rule');
  assert.match(c, /#projects\s+\.card\s*\{[^}]*background:\s*var\(--bg\)/, 'cards inside the projects box keep contrast against it');
  const h = html();
  for (const id of ['summary', 'operations', 'publication', 'skills', 'projects', 'education', 'interests']) assert.match(h, new RegExp(`<section[^>]*id="${id}"`), id);
  assert.match(blockAfter(c, /@media\s+print\s*\{/), /main section/, 'print removes the boxes');
});

function listItems(sectionId) {
  const m = html().match(new RegExp(`<section id="${sectionId}">([\\s\\S]*?)</section>`));
  assert.ok(m, sectionId);
  return [...m[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((x) => x[1].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim());
}

test('Summary + Reliability & Operations: SRE (distinguished) positioning, facts taken from the owner\'s resume', () => {
  assert.match(html(), /<h2[^>]*>\s*Reliability (&amp;|&) Operations\s*<\/h2>/);
  const summary = listItems('summary');
  const ops = listItems('operations');
  assert.equal(summary.length, 6);
  assert.equal(ops.length, 7);
  const sText = summary.join(' ');
  const oText = ops.join(' ');
  for (const term of ['15+ years', 'Site Reliability Engineering', 'Observability', 'Performance Engineering', 'eBPF', 'OpenTelemetry', 'profiling', 'CI/CD', 'playbooks', 'LLM', '6x', '9x', '400–500 ms to under 50 ms']) assert.ok(sText.includes(term), 'summary missing: ' + term);
  for (const term of ['Odigos', 'eBPF', 'OpenTelemetry', 'Zymtrace', 'ClickHouse', 'Prometheus', 'root-cause', 'regression', 'Blue/Green', 'Jenkins', 'LoadRunner', 'JMeter', 'Gatling', 'NeoLoad', 'JVM', 'Chaos', 'incident', 'on-call', 'log4j', '100K+', '28K']) assert.ok(oText.toLowerCase().includes(term.toLowerCase()), 'ops missing: ' + term);
  // every number on the page's two sections must come from the resume (no invented metrics)
  const allowed = new Set(['15+', '6x', '9x', '400', '500', '50', '100K+', '5,000+', '28K']);
  for (const n of (sText + ' ' + oText).match(/(?<![A-Za-z0-9])\d[\d,]*[xK]?\+?/g)) assert.ok(allowed.has(n), 'number not in resume: ' + n);
  // employer and internal system names are intentionally left out (hashed list, so it is not readable here)
  const blocked = new Set(["943c3eeb252dbd176df2295566dad51a65ddc81165de0df9873a4ae9f7bf09bd", "5528a266f145e52b1909113269d53b17369dfa495d541628c661029da13e9237", "5dd95c98aff2e783a09348f600def0d5e4e476f71e85e9be91de86aab36544cd", "0baf38f5da148c7a98b362afba5da1eb781a443f521ed25b049fe34d4ce5edd2", "8a86c4eecf12446ff273afc03e1b3a09a911d0b7981db1af58cb45c439161295", "316ebcfcefb79adcaa7a8cd564bbd0ace6368f3014ffc0b986a92f1a68fe3597", "e16df6faff65faa48f9801c4bb9d6a2e0f185bd873fe7799388e4942e6a0b2b4", "19e2dac39c1231c4b999b17c7dc77f2be2ab4817ab3784a77782a266c44328a5", "d3db89ac7a0dac541ad83942328366548dec618125f14016428e9533e441f8c7"]);
  for (const w of (sText + ' ' + oText).toLowerCase().match(/[a-z0-9]+/g)) assert.ok(!blocked.has(createHash('sha256').update(w).digest('hex')), 'blocked name in summary/ops');
});

test('CSS: design tokens, both themes, brand colour, AA contrast', () => {
  const c = css();
  const light = tokens(blockAfter(c, /:root\s*\{/));
  const dark = tokens(blockAfter(c, /html\[data-theme="dark"\]\s*\{/));
  const auto = tokens(blockAfter(blockAfter(c, /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{/) + '}', /html:not\(\[data-theme="light"\]\)\s*\{/));
  const need = ['bg', 'surface', 'text', 'muted', 'border', 'link', 'accent', 'header-from', 'header-to', 'header-text'];
  for (const set of [light, dark, auto]) for (const k of need) assert.ok(set[k], 'token --' + k);
  assert.deepEqual(auto, dark, 'system-dark values must equal data-theme="dark" values');
  assert.ok(Object.values(light).some((v) => v.toLowerCase() === '#b7e045'), 'original brand green in the light theme');
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    for (const [a, b] of [['text', 'bg'], ['muted', 'bg'], ['text', 'surface'], ['muted', 'surface'], ['link', 'surface'], ['link', 'bg'], ['header-text', 'header-from'], ['header-text', 'header-to']]) {
      const r = ratio(t[a], t[b]);
      assert.ok(r >= 4.5, `${name}: --${a} on --${b} contrast ${r.toFixed(2)} < 4.5`);
    }
  }
});

test('CSS: modern UX features present', () => {
  const c = css();
  assert.ok(c.split('\n').length <= 400, 'stylesheet stays compact');
  assert.equal((c.match(/\{/g) || []).length, (c.match(/\}/g) || []).length, 'balanced braces');
  for (const [re, why] of [
    [/position:\s*sticky/, 'sticky nav'],
    [/\.skip-link/, 'skip link'],
    [/:focus-visible/, 'focus-visible'],
    [/\.cards\s*\{[^}]*display:\s*grid[^}]*auto-fill[^}]*minmax\(/, 'responsive card grid'],
    [/\.card:hover|\.card:focus-within/, 'card hover/focus affordance'],
    [/\[aria-current/, 'scrollspy style'],
    [/@media\s*\(prefers-reduced-motion:\s*reduce\)/, 'reduced motion'],
    [/@media\s*\(prefers-reduced-motion:\s*no-preference\)[^{]*\{[\s\S]*?scroll-behavior:\s*smooth/, 'smooth scroll only when allowed'],
    [/@keyframes/, 'header drift animation'],
    [/@media\s+print/, 'print stylesheet'],
    [/@media\s*\(max-width:\s*\d+px\)/, 'mobile breakpoint'],
    [/scroll-margin-top/, 'anchor offset under sticky nav'],
    [/'Lato'|"Lato"|Lato,/, 'Lato kept'],
  ]) assert.match(c, re, 'missing: ' + why);
  const rm = blockAfter(c, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/);
  assert.match(rm, /animation/, 'reduced-motion turns animation off');
  const pr = blockAfter(c, /@media\s+print\s*\{/);
  assert.match(pr, /\.site-nav/);
  assert.match(pr, /display:\s*none/);
  assert.match(pr, /--muted:\s*#333/, 'print forces readable muted text even from dark theme');
  const np = blockAfter(c, /@media\s*\(prefers-reduced-motion:\s*no-preference\)\s*\{/);
  assert.equal(c.replace(np, '').includes('scroll-behavior: smooth') || /scroll-behavior:\s*smooth/.test(c.replace(np, '')), false, 'smooth scrolling only inside the no-preference block');
});

test('CSS regression: .container never resets vertical padding (header lost its top padding once)', () => {
  for (const m of css().matchAll(/(^|[\s,}])\.container\s*\{([^}]*)\}/g)) assert.doesNotMatch(m[2], /(^|[;\s])padding\s*:/, '.container must set padding-left/right only: ' + m[2].trim());
  assert.match(blockAfter(css(), /\.header-inner\s*\{/), /padding-top:\s*\d+px/);
});

test('index.html: skills rows have no stray colon text', () => {
  const m = html().match(/<ul class="skills">([\s\S]*?)<\/ul>/);
  assert.ok(m);
  for (const li of m[1].matchAll(/<li>([\s\S]*?)<\/li>/g)) assert.match(li[1], /^<strong>[^<]+<\/strong><span>[^<:][^<]*<\/span>$/, li[1]);
});

test('ui.js: theme toggle, scrollspy, reveal, year — safe and guarded', () => {
  const s = read('assets/js/ui.js');
  assert.doesNotMatch(s, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/);
  assert.match(s, /localStorage/);
  assert.match(s, /try\s*\{[\s\S]*localStorage[\s\S]*\}\s*catch/);
  assert.match(s, /data-theme|dataset\.theme/);
  assert.match(s, /aria-pressed/);
  assert.doesNotMatch(s, /setAttribute\('aria-label'/, 'toggle keeps a fixed accessible name; only aria-pressed changes');
  assert.match(s, /prefers-color-scheme/);
  assert.match(s, /IntersectionObserver/);
  assert.match(s, /'IntersectionObserver' in window|typeof IntersectionObserver|window\.IntersectionObserver/, 'feature-detect IntersectionObserver');
  assert.match(s, /aria-current/);
  assert.match(s, /prefers-reduced-motion/);
  assert.match(s, /reveal-ready/);
  assert.match(s, /is-visible/);
  assert.match(s, /#year|getElementById\('year'\)/);
  assert.ok(s.split('\n').length < 120, 'ui.js stays small');
});

test('projects.js: renders accessible cards, safe links, no rows', () => {
  const s = read('assets/js/projects.js');
  assert.doesNotMatch(s, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/);
  assert.match(s, /GITHUB_USER\s*=\s*['"]iamshreeram['"]/);
  assert.match(s, /GITHUB_TOPIC\s*=\s*['"]portfolio['"]/);
  for (const t of ['card', 'card-title', 'card-meta', 'card-list', 'card-links', 'btn', 'noopener noreferrer', 'isSafeUrl', 'Maven repo', 'Source code', 'Live site', 'h3', 'Private repository', 'badge']) assert.ok(s.includes(t), 'projects.js missing ' + t);
  assert.doesNotMatch(s, /col-6|'grid'/, 'old row markup removed');
  assert.ok(s.split('\n').length < 160);
  for (const m of s.matchAll(/fetch\(\s*['"`]([^'"`]+)['"`]/g)) if (!/^https:\/\/api\.github\.com\//.test(m[1])) assert.ok(!m[1].startsWith('/'));
  const lib = read('assets/js/lib.js');
  assert.doesNotMatch(lib, /\b(document|window|localStorage)\b/);
  for (const dead of ['filterSites', 'buildProjectFromForm', 'collectTags', 'filterProjects']) assert.doesNotMatch(lib, new RegExp(dead));
});

test('README: short, explains adding a project', () => {
  const md = read('README.md');
  for (const re of [/data\/projects\.json/, /details/, /topic/i, /portfolio/, /node --test/, /http\.server/, /Budget Buyers/, /\bprivate\b/i]) assert.match(md, re);
  assert.doesNotMatch(md, /gallery|add\.html|check-links|script\.js|shreeram\.us|same title/i);
  assert.ok(md.split('\n').length < 70);
});
