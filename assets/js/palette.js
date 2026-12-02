// Accent palette popover for index.html: opens from #palette-btn, lists the
// accents as radio buttons in #palette-pop, applies the choice to
// <html data-accent> and remembers it in localStorage. DOM-only and guarded:
// does nothing when its elements are missing. Only DOM node APIs are used.

import { normalizeAccent } from './lib.js';

function init() {
  const btn = document.getElementById('palette-btn');
  const pop = document.getElementById('palette-pop');
  const radios = pop ? Array.from(pop.querySelectorAll('[role="radio"]')) : [];
  if (!btn || !pop || !radios.length) return;

  const root = document.documentElement;

  function isOpen() {
    return !pop.hidden;
  }

  function markChecked(accent) {
    for (const radio of radios) {
      const match = radio.dataset.accent === accent;
      radio.setAttribute('aria-checked', match ? 'true' : 'false');
      radio.setAttribute('tabindex', match ? '0' : '-1');
    }
  }

  function apply(value) {
    const accent = normalizeAccent(value);
    if (accent === 'green') {
      root.removeAttribute('data-accent');
    } else {
      root.dataset.accent = accent;
    }
    try {
      localStorage.setItem('accent', accent);
    } catch (e) {
      /* storage blocked: the accent still applies for this visit */
    }
    markChecked(accent);
  }

  function open() {
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const checked = radios.find((r) => r.getAttribute('aria-checked') === 'true');
    if (checked) checked.focus();
  }

  function close(returnFocus) {
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) btn.focus();
  }

  // Moves focus to the next or previous radio (wrapping) and selects it.
  function step(delta) {
    const count = radios.length;
    const current = radios.indexOf(document.activeElement);
    const from = current === -1 ? radios.findIndex((r) => r.getAttribute('aria-checked') === 'true') : current;
    const next = (Math.max(from, 0) + delta + count) % count;
    radios[next].focus();
    apply(radios[next].dataset.accent);
  }

  // Sync the radios with the accent the inline head script already applied.
  // Nothing is saved here.
  markChecked(normalizeAccent(root.dataset.accent));

  btn.addEventListener('click', () => {
    if (isOpen()) {
      close(false);
    } else {
      open();
    }
  });

  radios.forEach((radio) => {
    radio.addEventListener('click', () => {
      apply(radio.dataset.accent);
    });
  });

  pop.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      step(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      step(-1);
    }
  });

  pop.addEventListener('focusout', (e) => {
    const next = e.relatedTarget;
    if (next && !pop.contains(next) && next !== btn) close(false);
  });

  btn.addEventListener('focusout', (e) => {
    const next = e.relatedTarget;
    if (next && !pop.contains(next) && next !== btn) close(false);
  });

  document.addEventListener('keydown', (e) => {
    if (isOpen() && e.key === 'Escape') close(true);
  });

  document.addEventListener('click', (e) => {
    if (!isOpen()) return;
    if (pop.contains(e.target) || btn.contains(e.target)) return;
    close(false);
  });
}

init();
