// Spec for assets/js/tabs.js. Source of truth: .ram-status/graphs-stage3-20261203c/DESIGN.md (section 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTabIndex, initTabs } from '../assets/js/tabs.js';
import { FakeEvent, buildDrawer, snapshot, TAB_IDS } from './helpers/fakedom.mjs';

const key = (k, extra = {}) => new FakeEvent('keydown', { key: k, ...extra });

test('TB-1 nextTabIndex: arrows wrap, Home/End jump, everything else is null', () => {
  assert.equal(nextTabIndex(5, 0, 'ArrowRight'), 1);
  assert.equal(nextTabIndex(5, 4, 'ArrowRight'), 0);
  assert.equal(nextTabIndex(5, 0, 'ArrowLeft'), 4);
  assert.equal(nextTabIndex(5, 3, 'ArrowLeft'), 2);
  assert.equal(nextTabIndex(5, 2, 'Home'), 0);
  assert.equal(nextTabIndex(5, 2, 'End'), 4);
  assert.equal(nextTabIndex(2, 1, 'ArrowRight'), 0);
  assert.equal(nextTabIndex(1, 0, 'ArrowRight'), 0);
  for (const k of ['Enter', ' ', 'a', 'ArrowDown', 'ArrowUp', 'Tab', 'Escape', 'PageDown', '', undefined, null, 5]) assert.equal(nextTabIndex(5, 1, k), null, String(k));
  for (const c of [0, -1, 2.5, NaN, Infinity, '5', null, undefined, {}]) assert.equal(nextTabIndex(c, 0, 'ArrowRight'), null, 'count ' + String(c));
  for (const cur of [-1, 5, 99, 1.5, NaN, null, undefined, '2']) assert.equal(nextTabIndex(5, cur, 'ArrowRight'), 1, 'bad current ' + String(cur) + ' is treated as 0');
  assert.equal(nextTabIndex(5, 99, 'End'), 4);
  assert.equal(nextTabIndex(5, NaN, 'ArrowLeft'), 4, 'bad current treated as 0: left wraps to the last');
});

function selectedState(d) {
  return TAB_IDS.map((id) => ({
    id,
    selected: d.tabs[id].getAttribute('aria-selected'),
    tabindex: d.tabs[id].getAttribute('tabindex'),
    hidden: d.panels[id].hidden,
  }));
}

test('TB-2 init: Chat selected, every other panel hidden, exactly one tab in the tab order, one event', () => {
  const d = buildDrawer();
  const events = [];
  d.dialog.addEventListener('explore:tab', (e) => events.push(e.detail.id));
  const api = initTabs(d.dialog);
  assert.ok(api && typeof api.select === 'function' && typeof api.selected === 'function');
  assert.equal(api.selected(), 'chat');
  for (const s of selectedState(d)) {
    const on = s.id === 'chat';
    assert.equal(s.selected, on ? 'true' : 'false', s.id);
    assert.equal(s.tabindex, on ? '0' : '-1', s.id);
    assert.equal(s.hidden, !on, s.id);
  }
  assert.deepEqual(events, ['chat'], 'the initial selection fires the event once');
});

test('TB-3 init applies the FIRST tab even when the markup starts on another one or everything is visible', () => {
  const d = buildDrawer();
  d.tabs.chat.setAttribute('aria-selected', 'false');
  d.tabs.chat.setAttribute('tabindex', '-1');
  d.tabs.agent.setAttribute('aria-selected', 'true');
  d.tabs.agent.setAttribute('tabindex', '0');
  for (const id of TAB_IDS) d.panels[id].hidden = false;
  const api = initTabs(d.dialog);
  assert.equal(api.selected(), 'chat');
  assert.equal(d.tabs.agent.getAttribute('aria-selected'), 'false');
  assert.equal(d.tabs.agent.getAttribute('tabindex'), '-1');
  assert.equal(d.panels.chat.hidden, false);
  assert.equal(d.panels.agent.hidden, true);
});

test('TB-4 click selects, updates ARIA and hidden, fires one event per change and none for the same tab', () => {
  const d = buildDrawer();
  initTabs(d.dialog);
  const events = [];
  d.dialog.addEventListener('explore:tab', (e) => events.push(e.detail.id));
  d.tabs.flame.click();
  assert.deepEqual(events, ['flame']);
  for (const s of selectedState(d)) {
    const on = s.id === 'flame';
    assert.deepEqual([s.selected, s.tabindex, s.hidden], [on ? 'true' : 'false', on ? '0' : '-1', !on], s.id);
  }
  d.tabs.flame.click();
  assert.deepEqual(events, ['flame'], 'same tab: no new event');
  d.tabs.agent.click();
  d.tabs.chat.click();
  assert.deepEqual(events, ['flame', 'agent', 'chat']);
  assert.equal(d.panels.chat.hidden, false);
  assert.equal(TAB_IDS.filter((id) => !d.panels[id].hidden).length, 1, 'exactly one visible panel');
});

test('TB-5 keyboard: arrows, Home, End select AND focus the target, and prevent the default', () => {
  const d = buildDrawer();
  const api = initTabs(d.dialog);
  const press = (from, k, extra) => { const e = key(k, extra); d.tabs[from].dispatchEvent(e); return e; };
  let e = press('chat', 'ArrowRight');
  assert.equal(api.selected(), 'flame');
  assert.equal(d.doc.activeElement, d.tabs.flame);
  assert.equal(e.defaultPrevented, true);
  e = press('flame', 'ArrowLeft');
  assert.equal(api.selected(), 'chat');
  e = press('chat', 'ArrowLeft');
  assert.equal(api.selected(), 'agent', 'wraps to the last tab');
  assert.equal(d.doc.activeElement, d.tabs.agent);
  e = press('agent', 'ArrowRight');
  assert.equal(api.selected(), 'chat', 'wraps to the first tab');
  e = press('chat', 'End');
  assert.equal(api.selected(), 'agent');
  e = press('agent', 'Home');
  assert.equal(api.selected(), 'chat');
  e = press('pods', 'ArrowRight');
  assert.equal(api.selected(), 'agent', 'the index comes from the tab that received the key');
});

test('TB-6 keys that are not tab keys, and modified keys, do nothing and are not prevented', () => {
  const d = buildDrawer();
  const api = initTabs(d.dialog);
  const events = [];
  d.dialog.addEventListener('explore:tab', (e) => events.push(e.detail.id));
  const before = snapshot(d.dialog);
  for (const k of ['Enter', ' ', 'a', 'ArrowDown', 'ArrowUp', 'Tab', 'Escape']) {
    const e = key(k);
    d.tabs.chat.dispatchEvent(e);
    assert.equal(e.defaultPrevented, false, k);
  }
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
    const e = key('ArrowRight', extra);
    d.tabs.chat.dispatchEvent(e);
    assert.equal(e.defaultPrevented, false, JSON.stringify(extra));
  }
  assert.equal(api.selected(), 'chat');
  assert.deepEqual(events, []);
  assert.equal(snapshot(d.dialog), before);
  assert.equal(d.doc.activeElement, null, 'nothing was focused');
});

test('TB-7 select(): unknown ids are ignored, focus option, same tab focuses without an event', () => {
  const d = buildDrawer();
  const api = initTabs(d.dialog);
  const events = [];
  d.dialog.addEventListener('explore:tab', (e) => events.push(e.detail.id));
  const before = snapshot(d.dialog);
  for (const bad of ['bogus', '', undefined, null, 5, {}, 'tab-flame', 'panel-flame', 'CHAT']) assert.equal(api.select(bad), false, String(bad));
  assert.equal(snapshot(d.dialog), before);
  assert.deepEqual(events, []);
  assert.equal(api.select('trace'), true);
  assert.equal(d.doc.activeElement, null, 'no focus unless asked');
  assert.equal(api.select('pods', { focus: true }), true);
  assert.equal(d.doc.activeElement, d.tabs.pods);
  d.doc.activeElement = null;
  assert.equal(api.select('pods', { focus: true }), true);
  assert.equal(d.doc.activeElement, d.tabs.pods, 'same tab still focuses');
  assert.deepEqual(events, ['trace', 'pods'], 'no event for the repeated selection');
  assert.equal(api.select('chat', { focus: true }), true);
  assert.equal(d.doc.activeElement, d.tabs.chat);
  assert.equal(api.selected(), 'chat');
  api.select('agent');
  d.doc.activeElement = null;
  api.select('chat');
  assert.equal(events.at(-1), 'chat');
});

test('TB-8 incoherent markup returns null, never throws, and mutates NOTHING', () => {
  const cases = {
    'missing aria-controls': (d) => d.tabs.flame.removeAttribute('aria-controls'),
    'aria-controls points nowhere': (d) => d.tabs.flame.setAttribute('aria-controls', 'panel-nowhere'),
    'missing panel': (d) => d.dialog.children.splice(d.dialog.children.indexOf(d.panels.agent), 1),
    'extra panel': (d) => { const p = d.doc.createElement('section'); p.setAttribute('id', 'panel-extra'); p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-labelledby', 'tab-extra'); d.dialog.appendChild(p); },
    'duplicate aria-controls leaves a panel unreferenced': (d) => d.tabs.agent.setAttribute('aria-controls', 'panel-pods'),
    'aria-labelledby mismatch': (d) => d.panels.trace.setAttribute('aria-labelledby', 'tab-flame'),
    'missing aria-labelledby': (d) => d.panels.trace.removeAttribute('aria-labelledby'),
    'duplicate tab ids': (d) => d.tabs.pods.setAttribute('id', 'tab-trace'),
    'tab id outside the pattern': (d) => d.tabs.pods.setAttribute('id', 'Tab_Pods'),
    'aria-controls not panel-<suffix>': (d) => { d.tabs.pods.setAttribute('aria-controls', 'pods-panel'); d.panels.pods.setAttribute('id', 'pods-panel'); },
    'no tablist': (d) => d.tablist.setAttribute('role', 'toolbar'),
    'two tablists': (d) => { const t = d.doc.createElement('div'); t.setAttribute('role', 'tablist'); d.dialog.appendChild(t); },
    'only one tab': (d) => { for (const id of TAB_IDS.slice(1)) d.tablist.children.splice(d.tablist.children.indexOf(d.tabs[id]), 1); for (const id of TAB_IDS.slice(1)) d.dialog.children.splice(d.dialog.children.indexOf(d.panels[id]), 1); },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const d = buildDrawer();
    const events = [];
    d.dialog.addEventListener('explore:tab', (e) => events.push(e));
    mutate(d);
    const before = snapshot(d.dialog);
    let result;
    assert.doesNotThrow(() => { result = initTabs(d.dialog); }, name);
    assert.equal(result, null, name);
    assert.equal(snapshot(d.dialog), before, name + ': no mutation');
    assert.equal(events.length, 0, name + ': no event');
    assert.equal(Object.values(d.tabs).reduce((n, t) => n + (t.listeners.click || []).length + (t.listeners.keydown || []).length, 0), 0, name + ': no listeners attached');
  }
});

test('TB-9 hostile arguments: null, plain objects and throwing objects give null', () => {
  for (const bad of [null, undefined, 5, 'x', {}, [], { querySelectorAll: 5 }, { querySelectorAll() { throw new Error('boom'); } }]) {
    let result = 'unset';
    assert.doesNotThrow(() => { result = initTabs(bad); }, String(bad));
    assert.equal(result, null, String(bad));
  }
});

test('TB-10 the tab strip survives repeated selection storms: one visible panel, one tab stop', () => {
  const d = buildDrawer();
  const api = initTabs(d.dialog);
  const order = ['agent', 'chat', 'trace', 'trace', 'flame', 'pods', 'chat', 'agent', 'agent', 'chat'];
  for (const id of order) {
    api.select(id);
    assert.equal(TAB_IDS.filter((t) => !d.panels[t].hidden).length, 1);
    assert.equal(TAB_IDS.filter((t) => d.tabs[t].getAttribute('tabindex') === '0').length, 1);
    assert.equal(TAB_IDS.filter((t) => d.tabs[t].getAttribute('aria-selected') === 'true').length, 1);
    assert.equal(d.panels[id].hidden, false);
    assert.equal(d.tabs[id].getAttribute('aria-selected'), 'true');
  }
});
