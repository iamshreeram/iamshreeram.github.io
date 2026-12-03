// Landing console for index.html (DOM glue). Reads the page into a raw object,
// builds the offline knowledge base with console-engine.js, wires the Explore
// drawer (native <dialog>), the form, example chips, history, Tab completion and
// the Ctrl/Cmd+K shortcut, then renders engine blocks as DOM nodes. Output is built
// only with createElement, textContent and setAttribute (no HTML string parsing).
// Guarded: does nothing when the drawer elements or dialog support are missing.
// Projects are fetched after the UI is enabled; a failed fetch leaves the knowledge
// base as it was.

import { setBackground } from './ebpf.js';
import { SUGGESTIONS, buildKnowledge, run, complete, safeHref } from './console-engine.js';
import { normalizeProjects } from './lib.js';
import { initTabs } from './tabs.js';

const MAX_ENTRIES = 8;
const MAX_HISTORY = 30;

function init() {
  const btn = document.getElementById('explore-btn');
  const dlg = document.getElementById('explore-drawer');
  const closeBtn = document.getElementById('explore-close');
  const form = document.getElementById('console-form');
  const input = document.getElementById('console-input');
  const output = document.getElementById('console-output');
  const chips = document.getElementById('console-chips');
  // Native <dialog> support is required; without it the Explore button stays hidden.
  const supported = Boolean(dlg) && typeof dlg.showModal === 'function';
  if (!btn || !dlg || !closeBtn || !form || !input || !output || !chips || !supported) return;
  // Tabs are optional: when the markup is not coherent, initTabs returns null and Chat-only works as before.
  const tabs = initTabs(dlg);

  const history = [];
  let historyPos = 0;
  let draft = '';

  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const texts = (selector) => all(selector).map((node) => (node.textContent || '').trim()).filter(Boolean);
  const el = (tag, className, content) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  };

  // ---------- read the page (null-safe; no network)
  function readPage() {
    const first = (selector) => document.querySelector(selector);
    const txt = (node) => (node && node.textContent ? node.textContent.trim() : '');
    const skills = all('ul.skills li')
      .map((li) => ({
        name: txt(li.querySelector('strong')),
        items: txt(li.querySelector('span')).split(',').map((s) => s.trim()).filter(Boolean),
      }))
      .filter((skill) => skill.name);
    const education = all('#education h3').map((h3) => {
      let node = h3.nextElementSibling;
      while (node && node.tagName !== 'H3' && !node.matches('ul.coursework')) node = node.nextElementSibling;
      const isCoursework = Boolean(node && node.matches('ul.coursework'));
      return { school: txt(h3), courses: isCoursework ? courseTexts(node) : [] };
    });
    const pubText = all('#publication p').find((p) => !p.classList.contains('meta'));
    const publication = first('#publication h3') && pubText
      ? { title: txt(first('#publication h3')), text: txt(pubText) }
      : null;
    return {
      name: txt(first('h1')),
      role: txt(first('.site-header .role')),
      location: txt(first('.contact span.chip')),
      links: all('.contact a.chip').map((a) => ({ label: txt(a), href: a.getAttribute('href') })),
      summary: texts('#summary ul.bullets li'),
      reliability: texts('#ops-list li'),
      skills,
      education,
      publication,
      interests: texts('#interests ul.bullets li'),
      projects: [],
    };
  }

  function courseTexts(ul) {
    return Array.from(ul.querySelectorAll('li')).map((li) => (li.textContent || '').trim()).filter(Boolean);
  }

  // ---------- rendering (every href re-checked with safeHref)
  function makeLink(label, href) {
    const safe = safeHref(href);
    if (!safe) return document.createTextNode(label);
    const anchor = el('a', '', label);
    anchor.setAttribute('href', safe);
    if (/^https?:/.test(safe)) {
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
    return anchor;
  }

  function chipButton(command) {
    const button = el('button', 'console-chip', command);
    button.setAttribute('type', 'button');
    button.setAttribute('data-cmd', command);
    button.addEventListener('click', () => runCommand(command));
    return button;
  }

  function renderList(block) {
    const ul = el('ul', 'out-list');
    for (const item of block.items) {
      const li = el('li');
      if (item.href) li.appendChild(makeLink(item.text, item.href));
      else li.textContent = item.text;
      ul.appendChild(li);
    }
    return ul;
  }

  function renderTable(block) {
    const table = el('table', 'out-table');
    const thead = el('thead');
    const headRow = el('tr');
    for (const name of block.head) {
      const th = el('th', '', name);
      th.setAttribute('scope', 'col');
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    const tbody = el('tbody');
    for (const row of block.rows) {
      const tr = el('tr');
      for (const cell of row) tr.appendChild(el('td', '', cell));
      tbody.appendChild(tr);
    }
    table.appendChild(thead);
    table.appendChild(tbody);
    return table;
  }

  function render(block) {
    if (block.type === 'heading') {
      const p = el('p', 'out-heading');
      p.appendChild(el('strong', '', block.text));
      return p;
    }
    if (block.type === 'error') return el('p', 'out-error', block.text);
    if (block.type === 'list') return renderList(block);
    if (block.type === 'table') return renderTable(block);
    if (block.type === 'links') {
      const div = el('div', 'out-links');
      for (const item of block.items) div.appendChild(makeLink(item.label, item.href));
      return div;
    }
    if (block.type === 'chips') {
      const div = el('div', 'out-chips');
      for (const command of block.items) div.appendChild(chipButton(command));
      return div;
    }
    return el('p', 'out-text', block.text);
  }

  // Action blocks: check the control exists before the entry is appended (so the
  // live region announces the entry once); the click itself runs after append.
  function actionNote(block, pending) {
    if (block.action === 'bg') {
      // No control to look up: the background module is the control. The call is
      // optional, so a failure must never break the drawer.
      pending.push(() => { try { setBackground(block.value); } catch (e) { /* the background is optional */ } });
      if (block.value !== 'on') return el('p', 'out-text', 'Background animation off.');
      const reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      return el('p', 'out-text', reduced
        ? 'Background animation stays off because your system asks for reduced motion.'
        : 'Background animation on.');
    }
    const control = block.action === 'theme' ? document.getElementById('theme-toggle') : null;
    if (!control) return el('p', 'out-error', 'This control is not available on this page.');
    const needsClick = document.documentElement.dataset.theme !== block.value;
    if (needsClick) pending.push(() => control.click());
    return el('p', 'out-text', 'Theme set to ' + block.value + '.');
  }

  function clearOutput() {
    while (output.firstChild) output.removeChild(output.firstChild);
    output.setAttribute('data-empty', 'true');
    output.removeAttribute('tabindex');
  }

  function runCommand(line) {
    const command = String(line || '').trim();
    if (!command) return;
    remember(command);
    const blocks = run(command, kb);
    if (blocks.some((block) => block.type === 'clear')) {
      clearOutput();
      return;
    }
    const entry = el('div', 'console-entry');
    const prompt = el('p', 'out-cmd');
    const sign = el('span', '', '$ ');
    sign.setAttribute('aria-hidden', 'true');
    prompt.appendChild(sign);
    prompt.appendChild(document.createTextNode(command));
    entry.appendChild(prompt);
    const pending = [];
    for (const block of blocks) {
      entry.appendChild(block.type === 'action' ? actionNote(block, pending) : render(block));
    }
    output.appendChild(entry);
    output.removeAttribute('data-empty');
    output.setAttribute('tabindex', '0');
    while (output.children.length > MAX_ENTRIES) output.removeChild(output.firstElementChild);
    pending.forEach((click) => click());
    entry.scrollIntoView({ block: 'nearest' });
  }

  function remember(command) {
    if (history[history.length - 1] !== command) history.push(command);
    if (history.length > MAX_HISTORY) history.shift();
    historyPos = history.length;
    draft = '';
  }

  // ---------- Tab completion helpers
  function commonPrefix(lines) {
    if (!lines.length) return '';
    let prefix = lines[0];
    for (const other of lines.slice(1)) {
      let i = 0;
      while (i < prefix.length && i < other.length && prefix[i].toLowerCase() === other[i].toLowerCase()) i += 1;
      prefix = prefix.slice(0, i);
    }
    return prefix;
  }

  function isEditable(target) {
    return Boolean(target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)));
  }

  // ---------- knowledge, then wiring, then reveal, then projects (C3 order)
  const raw = readPage();
  let kb = buildKnowledge(raw);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value;
    if (!value.trim()) return;
    input.value = '';
    runCommand(value);
  });

  input.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowUp' && historyPos > 0) {
      event.preventDefault();
      if (historyPos === history.length) draft = input.value;
      historyPos -= 1;
      input.value = history[historyPos];
    } else if (event.key === 'ArrowDown' && historyPos < history.length) {
      event.preventDefault();
      historyPos += 1;
      input.value = historyPos === history.length ? draft : history[historyPos];
    } else if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const line = input.value.replace(/^\s+/, '');
      if (!line) return;
      const prefix = commonPrefix(complete(line, kb));
      if (prefix.length > line.length) {
        event.preventDefault();
        input.value = prefix;
      }
    }
  });

  // Ctrl+K / Cmd+K opens the drawer. This intentionally overrides the browser's
  // focus-search shortcut on this page only.
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.altKey || event.shiftKey || (event.key !== 'k' && event.key !== 'K')) return;
    if (event.ctrlKey === event.metaKey) return;
    if (event.target === input) return;
    if (isEditable(event.target) && !dlg.contains(event.target)) return;
    event.preventDefault();
    openOrFocus();
  });

  SUGGESTIONS.forEach((command) => chips.appendChild(chipButton(command)));

  // Drawer state: open, focus the input, mark the page; closing restores focus.
  function open() {
    dlg.showModal();
    btn.setAttribute('aria-expanded', 'true');
    document.documentElement.classList.add('explore-open');
    tabs && tabs.select('chat');
    input.focus();
  }

  function openOrFocus() {
    if (dlg.open) {
      tabs && tabs.select('chat');
      input.focus();
    } else {
      open();
    }
  }

  btn.addEventListener('click', openOrFocus);
  closeBtn.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => {
    btn.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('explore-open');
    if (btn.isConnected && !btn.hidden) btn.focus();
  });
  // A click whose target is the <dialog> itself is a click on the ::backdrop.
  dlg.addEventListener('click', (event) => {
    if (event.target !== dlg) return;
    const rect = dlg.getBoundingClientRect();
    const outside = event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom;
    if (outside) dlg.close();
  });
  // In-page #fragment links close the drawer first; the browser then follows them.
  // External links keep their target and do not close the drawer.
  output.addEventListener('click', (event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (anchor && (anchor.getAttribute('href') || '').startsWith('#')) dlg.close();
  });

  // Reveal last: every handler above is attached before the button is shown.
  btn.hidden = false;

  async function loadProjects() {
    try {
      const response = await fetch('data/projects.json');
      if (!response.ok) return;
      const data = await response.json();
      const projects = normalizeProjects(data).projects;
      kb = buildKnowledge({ ...raw, projects });
    } catch {
      // Keep the current knowledge base: commands still work without projects.
    }
  }
  loadProjects();
}

init();
