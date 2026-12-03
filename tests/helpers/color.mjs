// Colour and CSS helpers shared by the Stage 2 tests. This is a copy of the
// helper functions in tests/theme.test.mjs (which is intentionally not edited
// or imported, because importing a test file would run its tests).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const read = (p) => readFileSync(join(root, p), 'utf8');
export const base = () => read('style/style.css');
export const fx = () => read('style/effects.css');

export const ACCENTS = ['blue', 'violet', 'amber', 'rose'];

export const rgb = (hex) => {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const lumRgb = (c) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const ratioRgb = (a, b) => {
  const [x, y] = [lumRgb(a), lumRgb(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
export const over = (top, alpha, below) => top.map((v, i) => v * alpha + below[i] * (1 - alpha));
export const WHITE = [255, 255, 255];
export const BLACK = [0, 0, 0];

export function blockAfter(src, startRe) {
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
export const hexTokens = (block) => {
  const out = {};
  for (const m of block.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) out[m[1]] = m[2];
  return out;
};
export const num = (block, name) => {
  const m = block.match(new RegExp(`--${name}\\s*:\\s*([0-9.]+)(%?)\\s*;`));
  assert.ok(m, 'numeric token --' + name);
  return m[2] ? parseFloat(m[1]) / 100 : parseFloat(m[1]);
};

function blocksFor(accent) {
  const e = fx();
  return {
    light: hexTokens(blockAfter(e, new RegExp(`html\\[data-accent="${accent}"\\]\\s*\\{`))),
    dark: hexTokens(blockAfter(e, new RegExp(`html\\[data-theme="dark"\\]\\[data-accent="${accent}"\\]\\s*\\{`))),
  };
}
export function resolved(accent, theme) {
  const b = base();
  const light = hexTokens(blockAfter(b, /:root\s*\{/));
  const dark = { ...light, ...hexTokens(blockAfter(b, /html\[data-theme="dark"\]\s*\{/)) };
  if (accent === 'green') return theme === 'dark' ? dark : light;
  const blocks = blocksFor(accent);
  return theme === 'dark' ? { ...dark, ...blocks.dark } : { ...light, ...blocks.light };
}
