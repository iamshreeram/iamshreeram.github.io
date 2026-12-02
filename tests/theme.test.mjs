// Spec for the accent palettes, the cursor sheen and the glass look.
// Source of truth: .ram-status/theme-accents-sheen-*/DESIGN.md (Revision 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const html = () => read('index.html');
const base = () => read('style/style.css');
const fx = () => read('style/effects.css');

const ACCENTS = ['blue', 'violet', 'amber', 'rose'];
const KEYS = ['bg', 'surface', 'text', 'muted', 'border', 'link', 'accent', 'header-from', 'header-to', 'header-text'];

// ---- colour maths
const rgb = (hex) => {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const lumRgb = (c) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratioRgb = (a, b) => {
  const [x, y] = [lumRgb(a), lumRgb(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const ratio = (a, b) => ratioRgb(rgb(a), rgb(b));
const over = (top, alpha, below) => top.map((v, i) => v * alpha + below[i] * (1 - alpha));
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

// ---- css helpers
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
const hexTokens = (block) => {
  const out = {};
  for (const m of block.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) out[m[1]] = m[2];
  return out;
};
const num = (block, name) => {
  const m = block.match(new RegExp(`--${name}\\s*:\\s*([0-9.]+)(%?)\\s*;`));
  assert.ok(m, 'numeric token --' + name);
  return m[2] ? parseFloat(m[1]) / 100 : parseFloat(m[1]);
};

function blocksFor(accent) {
  const e = fx();
  return {
    light: hexTokens(blockAfter(e, new RegExp(`html\\[data-accent="${accent}"\\]\\s*\\{`))),
    dark: hexTokens(blockAfter(e, new RegExp(`html\\[data-theme="dark"\\]\\[data-accent="${accent}"\\]\\s*\\{`))),
    system: hexTokens(blockAfter(e, new RegExp(`html:not\\(\\[data-theme="light"\\]\\)\\[data-accent="${accent}"\\]\\s*\\{`))),
  };
}
function resolved(accent, theme) {
  const b = base();
  const light = hexTokens(blockAfter(b, /:root\s*\{/));
  const dark = { ...light, ...hexTokens(blockAfter(b, /html\[data-theme="dark"\]\s*\{/)) };
  if (accent === 'green') return theme === 'dark' ? dark : light;
  const blocks = blocksFor(accent);
  return theme === 'dark' ? { ...dark, ...blocks.dark } : { ...light, ...blocks.light };
}

test('T2 effects.css: exists, compact, linked after style.css, self-contained', () => {
  assert.ok(existsSync(join(root, 'style/effects.css')));
  const e = fx();
  assert.ok(e.split('\n').length <= 260, 'effects.css <= 260 lines');
  const h = html();
  const i = h.indexOf('href="style/style.css"');
  const j = h.indexOf('href="style/effects.css"');
  assert.ok(i > -1 && j > i, 'effects.css linked after style.css');
  assert.doesNotMatch(e, /@import|url\(\s*['"]?https?:/);
  assert.doesNotMatch(e, /background-attachment/, 'no fixed backgrounds (sheen is local per surface)');
  assert.doesNotMatch(e, /(main section|\.card)[^{}]*\{[^}]*backdrop-filter/, 'no blur on content boxes');
  assert.match(e, /body\s*\{[^}]*isolation:\s*isolate/);
  assert.match(e, /body::before\s*\{[^}]*position:\s*fixed[^}]*z-index:\s*-1|body::before\s*\{[^}]*z-index:\s*-1[^}]*position:\s*fixed/);
  // every visual effect is screen-only: strip accent token blocks and the print block, the rest of effects rules sit in @media screen
  const screen = blockAfter(e, /@media\s+screen\s*\{/);
  for (const needle of ['body::before', '--sx', 'radial-gradient', 'color-mix', '.card', 'main section', '.swatch']) {
    assert.ok(screen.includes(needle), `@media screen contains ${needle}`);
  }
  const outside = e.replace(screen, '');
  assert.doesNotMatch(outside, /radial-gradient|linear-gradient|backdrop-filter|--sx/, 'effects only inside @media screen');
});

test('T3 accent tokens: three blocks per accent with identical complete key sets', () => {
  for (const a of ACCENTS) {
    const { light, dark, system } = blocksFor(a);
    for (const k of KEYS) {
      assert.ok(light[k], `${a} light --${k}`);
      assert.ok(dark[k], `${a} dark --${k}`);
      assert.ok(system[k], `${a} system-dark --${k}`);
    }
    assert.deepEqual(Object.keys(light).sort(), Object.keys(dark).sort(), `${a} light/dark key parity`);
    assert.deepEqual(dark, system, `${a} dark explicit == dark system`);
  }
});

test('T4 contrast: every accent x theme meets WCAG AA on the resolved tokens', () => {
  for (const a of ['green', ...ACCENTS]) {
    for (const theme of ['light', 'dark']) {
      const t = resolved(a, theme);
      const id = `${a}/${theme}`;
      for (const [fg, bg] of [['text', 'surface'], ['text', 'bg'], ['muted', 'surface'], ['muted', 'bg'], ['link', 'surface'], ['link', 'bg']]) {
        assert.ok(ratio(t[fg], t[bg]) >= 4.5, `${id}: ${fg} on ${bg} = ${ratio(t[fg], t[bg]).toFixed(2)}`);
      }
      for (const end of ['header-from', 'header-to']) assert.ok(ratio(t['header-text'], t[end]) >= 4.5, `${id}: header-text on ${end}`);
      for (const bg of ['surface', 'bg']) assert.ok(ratio(t.accent, t[bg]) >= 3, `${id}: accent on ${bg} = ${ratio(t.accent, t[bg]).toFixed(2)}`);
    }
  }
});

test('T5 contrast: full compositing stack (mesh, glass, nested card, nav, gloss, sheen) at both endpoints', () => {
  const e = fx();
  const lightFx = blockAfter(e, /:root\s*\{/);
  const darkFx = blockAfter(e, /html\[data-theme="dark"\]\s*\{/);
  const sysFx = blockAfter(e.slice(e.indexOf('prefers-color-scheme: dark')), /html:not\(\[data-theme="light"\]\)\s*\{/);
  for (const k of ['gloss-a', 'sheen-a', 'glow']) assert.equal(num(darkFx, k), num(sysFx, k), `dark explicit == system for --${k}`);
  const mesh = num(lightFx, 'mesh');
  const glass = num(lightFx, 'glass');
  const glassCard = num(lightFx, 'glass-card');
  const glassNav = num(lightFx, 'glass-nav');
  for (const [name, v] of [['mesh', mesh], ['glass', glass], ['glass-card', glassCard], ['glass-nav', glassNav]]) assert.ok(v > 0 && v <= 1, name);
  assert.ok(mesh <= 0.2, 'mesh strength stays subtle');
  for (const v of ['glass', 'glass-card', 'glass-nav', 'mesh', 'glow']) assert.ok(new RegExp(`var\\(--${v}\\)`).test(e), `--${v} is used by a rule`);
  const alphaUses = [...e.matchAll(/rgba\(([^()]*?)var\(--(?:sheen-a|gloss-a)\)\)/g)];
  assert.ok(alphaUses.length >= 2, 'gloss and sheen layers use the alpha tokens');
  for (const m of alphaUses) assert.match(m[1], /^\s*255,\s*255,\s*255,\s*$/, 'sheen/gloss colour is white-with-alpha only');
  const meshBound = 1 - (1 - mesh) ** 3;

  for (const a of ['green', ...ACCENTS]) {
    for (const theme of ['light', 'dark']) {
      const t = resolved(a, theme);
      const fxBlock = theme === 'dark' ? darkFx : lightFx;
      const glossMax = num(fxBlock, 'gloss-a');
      const sheenMax = num(fxBlock, 'sheen-a');
      const glowMax = num(fxBlock, 'glow');
      const surface = rgb(t.surface), bg = rgb(t.bg), accent = rgb(t.accent);
      const meshBg = over(accent, meshBound, bg);
      const pageBackdrops = [meshBg, bg];
      const navBackdrops = [BLACK, WHITE, meshBg, bg];
      const fg = ['text', 'muted', 'link'].map((k) => [k, rgb(t[k])]);
      const check = (color, label) => {
        for (const [k, c] of fg) assert.ok(ratioRgb(c, color) >= 4.5, `${a}/${theme} ${label}: ${k} = ${ratioRgb(c, color).toFixed(2)}`);
      };
      for (const g of [0, glossMax]) {
        for (const s of [0, sheenMax]) for (const w of [0, glowMax]) {
          // bottom to top: surface -> gloss -> accent glow -> white sheen
          const dress = (c) => over(WHITE, s, over(accent, w, over(WHITE, g, c)));
          for (const B of pageBackdrops) {
            const section = dress(over(surface, glass, B));
            check(section, 'section');
            const card = dress(over(bg, glassCard, section));
            check(card, 'nested card');
          }
          for (const B of navBackdrops) check(dress(over(surface, glassNav, B)), 'nav');
        }
      }
    }
  }
});

test('T6 effects.css guards: motion, transparency, backdrop fallback, print, card override', () => {
  const e = fx();
  assert.match(e, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(e, /@media\s*\(prefers-reduced-transparency:\s*reduce\)/);
  assert.match(e, /@supports\s+not\s*\(\(?backdrop-filter:\s*blur\(1px\)\)?/);
  assert.match(e, /@supports\s*\(animation-timeline:\s*scroll\(\)\)/);
  assert.match(e, /@media\s+\(prefers-color-scheme:\s*dark\)/);
  const print = blockAfter(e, /@media\s+print\s*\{/);
  for (const tok of ['--text', '--muted', '--link', '--border']) assert.match(print, new RegExp(`${tok}\\s*:[^;]*!important`), `print resets ${tok} with !important`);
  assert.match(print, /#palette-btn[\s\S]*display:\s*none\s*!important/);
  assert.match(print, /#palette-pop/);
  assert.match(print, /body::before[\s\S]*display:\s*none\s*!important/);
  assert.match(e, /#projects\s+\.card\s*\{[^}]*background-color:[^}]*background-image:|#projects\s+\.card\s*\{[^}]*background-image:[^}]*background-color:/, '#projects .card sets both longhands');
  assert.match(e, /nav\.site-nav\s*\{[^}]*var\(--glass-nav\)/, 'nav uses --glass-nav');
  assert.doesNotMatch(e, /\.card:(hover|focus-within)\s*\{[^}]*transform\s*:\s*none/, 'card lift is kept (sheen no longer depends on fixed backgrounds)');
});

test('T7 index.html: palette markup and head script', () => {
  const h = html();
  const btn = h.match(/<button[^>]*id="palette-btn"[^>]*>/);
  assert.ok(btn, '#palette-btn');
  for (const needle of ['type="button"', 'aria-expanded="false"', 'aria-controls="palette-pop"', 'aria-label=']) assert.ok(btn[0].includes(needle), needle);
  const pop = h.match(/<div[^>]*id="palette-pop"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/nav>/);
  assert.ok(pop, '#palette-pop inside .nav-inner at the end of the nav');
  assert.match(h.match(/<div[^>]*id="palette-pop"[^>]*>/)[0], /\shidden[\s>]/);
  const navUl = h.match(/<ul class="nav-links">[\s\S]*?<\/ul>/)[0];
  assert.ok(!navUl.includes('palette'), 'popover is not inside ul.nav-links');
  assert.match(h, /role="radiogroup"[^>]*aria-label="Accent color"|aria-label="Accent color"[^>]*role="radiogroup"/);
  const radios = [...pop[0].matchAll(/<button[^>]*role="radio"[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(radios.map((r) => r.match(/data-accent="(\w+)"/)[1]), ['green', 'blue', 'violet', 'amber', 'rose']);
  assert.equal(radios.filter((r) => r.includes('aria-checked="true"')).length, 1);
  assert.ok(radios[0].includes('aria-checked="true"') && radios[0].includes('tabindex="0"'));
  for (const r of radios.slice(1)) assert.ok(r.includes('aria-checked="false"') && r.includes('tabindex="-1"'));
  for (const r of radios) assert.match(r, /type="button"[^>]*aria-label="\w+ accent"|aria-label="\w+ accent"[^>]*type="button"/);
  const head = h.match(/<script>(try\{[\s\S]*?)<\/script>/)[1];
  assert.ok(head.includes("if(t==='dark'||t==='light')document.documentElement.dataset.theme=t"), 'original theme code unchanged');
  assert.match(head, /\['blue','violet','amber','rose'\]\.indexOf\(/);
  assert.match(head, /dataset\.accent\s*=/);
  assert.doesNotMatch(h, /\son[a-z]+\s*=\s*["']/i, 'no inline event handlers');
  assert.match(h, /<script type="module" src="assets\/js\/palette\.js"><\/script>/);
  assert.match(h, /<script type="module" src="assets\/js\/fx\.js"><\/script>/);
});

test('T6b fx.js: scoped sheen, guarded, no fixed backgrounds', () => {
  const s = read('assets/js/fx.js');
  for (const needle of ['pointermove', 'scroll', 'requestAnimationFrame', 'elementFromPoint', 'closest', 'passive: true', '(hover: hover) and (pointer: fine)', 'prefers-reduced-motion', 'removeProperty', 'mouseleave', '--sx', '--sy', 'nav.site-nav, .card, main section']) assert.ok(s.includes(needle), 'fx.js: ' + needle);
  assert.doesNotMatch(s, /innerHTML|eval\(|document\.write|insertAdjacentHTML/);
  assert.doesNotMatch(s, /documentElement\.style\.setProperty\(\s*['"]--(mx|my|sx|sy)/, 'no root-level cursor variables');
  assert.match(s, /pointerType/);
});

test('T8 palette.js: accessible popover, safe storage, guarded', () => {
  const s = read('assets/js/palette.js');
  assert.match(s, /import\s*\{[^}]*normalizeAccent[^}]*\}\s*from\s*'\.\/lib\.js'/);
  for (const needle of ['aria-expanded', 'aria-checked', 'tabindex', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'focusout', 'localStorage', 'palette-btn', 'palette-pop']) assert.ok(s.includes(needle), 'palette.js: ' + needle);
  assert.doesNotMatch(s, /innerHTML|eval\(|document\.write|insertAdjacentHTML/);
  assert.match(s, /try\s*\{[\s\S]*localStorage[\s\S]*\}\s*catch/);
  assert.match(s, /if\s*\(\s*!\s*\w+\s*\|\|\s*!\s*\w+/, 'early return when elements are missing');
});

test('T5b rules cannot bypass the contrast model: every screen colour is a token reference', () => {
  const screen = blockAfter(fx(), /@media\s+screen\s*\{/);
  const mixAll = screen.match(/color-mix\(/g) || [];
  const mixOk = screen.match(/color-mix\(in srgb, var\(--[\w-]+\) var\(--[\w-]+\), transparent\)/g) || [];
  assert.ok(mixAll.length >= 8 && mixAll.length === mixOk.length, `color-mix calls ${mixAll.length}, strict ${mixOk.length}`);
  const rgbaAll = screen.match(/rgba?\(/g) || [];
  const rgbaOk = screen.match(/rgba\(255, 255, 255, var\(--[\w-]+\)\)/g) || [];
  assert.equal(rgbaAll.length, rgbaOk.length, 'only white-with-token-alpha rgba() in screen rules');
  const stops = [...screen.matchAll(/(?:radial|linear)-gradient\(([^;]*?)\)\s*[,;]/g)].length;
  assert.ok(stops >= 8, 'gradient layers present');
});

test('T6c fx.js stops a frozen sheen when it becomes disabled; swatch focus is distinguishable', () => {
  assert.match(read('assets/js/fx.js'), /if \(!enabled\(\)\) \{[^}]*forget\(\)/);
  assert.match(fx(), /\.swatch:focus-visible\s*\{[^}]*outline-offset:\s*4px/);
});

test('T9 dark is the default theme: head script, toggle markup, ui.js never hands back to the OS', () => {
  const h = html();
  const head = h.match(/<script>(try\{[\s\S]*?)<\/script>/)[1];
  assert.ok(head.includes("if(t==='dark'||t==='light')document.documentElement.dataset.theme=t"), 'saved choice still applied');
  const afterCatch = head.slice(head.lastIndexOf('catch(e){}'));
  assert.ok(afterCatch.includes("if(!document.documentElement.dataset.theme)document.documentElement.dataset.theme='dark'"), 'falls back to dark after the try/catch (covers missing, invalid and blocked storage)');
  assert.match(h, /id="theme-toggle"[^>]*aria-pressed="true"[^>]*><i class="fa fa-sun-o"/, 'static toggle state matches the dark default');
  const ui = read('assets/js/ui.js');
  assert.doesNotMatch(ui, /delete\s+root\.dataset\.theme/, 'a system theme change must not drop the data-theme attribute');
  assert.doesNotMatch(ui, /savedTheme/, 'unused savedTheme() removed');
  assert.match(ui, /localStorage\.setItem\('theme'/, 'toggle still persists the choice');
  assert.match(html(), /data-accent="green"[^>]*aria-checked="true"/, 'green stays the default accent');
  assert.doesNotMatch(h, /<html[^>]*data-accent/, 'no accent attribute by default (green lives in style.css)');
});
