// Accessible tabs for the Explore drawer (native <dialog>). Imports nothing.
// initTabs validates the whole tab/panel structure BEFORE touching the DOM; if anything
// is incoherent it returns null and changes nothing (the drawer then shows every panel).
// Logical ids are the tab element ids without the 'tab-' prefix (chat, flame, trace, ...).

const TAB_ID = /^tab-[a-z]+$/;

// Index of the tab that should receive focus for a key, or null when the key is not a tab key.
export function nextTabIndex(count, current, key) {
  if (!Number.isInteger(count) || count < 1) return null;
  const at = Number.isInteger(current) && current >= 0 && current < count ? current : 0;
  switch (key) {
    case 'ArrowRight': return (at + 1) % count;
    case 'ArrowLeft': return (at - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

// Reads and checks the markup. Returns the list of { el, id, panel } or null. No mutation.
function collectTabs(dialog) {
  if (typeof dialog.addEventListener !== 'function' || typeof dialog.dispatchEvent !== 'function') return null;
  const lists = dialog.querySelectorAll('[role="tablist"]');
  if (lists.length !== 1) return null;
  const tabEls = lists[0].querySelectorAll('[role="tab"]');
  if (tabEls.length < 2) return null;
  const panelEls = dialog.querySelectorAll('[role="tabpanel"]');
  if (panelEls.length !== tabEls.length) return null;

  const panelById = new Map();
  for (const panel of panelEls) {
    const panelId = panel.getAttribute('id');
    if (!panelId || panelById.has(panelId)) return null;
    panelById.set(panelId, panel);
  }

  const seenTabIds = new Set();
  const referenced = new Set();
  const tabs = [];
  for (const el of tabEls) {
    const id = el.getAttribute('id') || '';
    if (!TAB_ID.test(id) || seenTabIds.has(id)) return null;
    seenTabIds.add(id);
    const logical = id.slice('tab-'.length);
    const controls = el.getAttribute('aria-controls');
    if (controls !== 'panel-' + logical || referenced.has(controls)) return null;
    referenced.add(controls);
    const panel = panelById.get(controls);
    if (!panel || panel.getAttribute('aria-labelledby') !== id) return null;
    tabs.push({ el, id: logical, panel });
  }
  return tabs;
}

export function initTabs(dialog) {
  try {
    if (!dialog || typeof CustomEvent !== 'function') return null;
    const tabs = collectTabs(dialog);
    if (!tabs) return null;

    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    let current = null;

    function select(id, opts) {
      const target = typeof id === 'string' ? byId.get(id) : undefined;
      if (!target) return false;
      const changed = id !== current;
      current = id;
      for (const tab of tabs) {
        const on = tab === target;
        tab.el.setAttribute('aria-selected', on ? 'true' : 'false');
        tab.el.setAttribute('tabindex', on ? '0' : '-1');
        tab.panel.hidden = !on;
      }
      if (changed) dialog.dispatchEvent(new CustomEvent('explore:tab', { detail: { id } }));
      if (opts && opts.focus === true) target.el.focus();
      return true;
    }

    // Validation passed: wire the listeners (one pair per tab, no delegation).
    tabs.forEach((tab, index) => {
      tab.el.addEventListener('click', () => select(tab.id));
      tab.el.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        const next = nextTabIndex(tabs.length, index, event.key);
        if (next === null) return;
        event.preventDefault();
        select(tabs[next].id, { focus: true });
      });
    });

    select(tabs[0].id);
    return { select, selected: () => current };
  } catch (error) {
    return null;
  }
}
