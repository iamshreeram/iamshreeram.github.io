// A small, STRICT fake DOM for node:test. Reading an API that is not implemented here throws, which
// proves the production code stays inside the documented API surface (DESIGN section 6, C7).
// Capabilities: createElement / createElementNS / createTextNode / getElementById; elements with
// attributes, children, appendChild/append, textContent (get/set), className/id/type/title aliases,
// hidden, style (plain object + setProperty), addEventListener/removeEventListener/dispatchEvent,
// focus(), click(), querySelector/querySelectorAll over the selector subset
// `tag`, `.class`, `#id`, `[attr]`, `[attr="v"]` (compound, no combinators).

const ALLOWED_UNDEFINED = new Set(['then', 'toJSON', 'asymmetricMatch', '$$typeof', 'nodeType', 'inspect']);

export class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
    this.key = init.key;
    this.ctrlKey = !!init.ctrlKey;
    this.metaKey = !!init.metaKey;
    this.altKey = !!init.altKey;
    this.shiftKey = !!init.shiftKey;
    this.defaultPrevented = false;
  }
  preventDefault() { this.defaultPrevented = true; }
}

class FakeText {
  constructor(text) { this.nodeName = '#text'; this._text = String(text); this.parentNode = null; }
  get textContent() { return this._text; }
}

function parseSimple(selector) {
  if (typeof selector !== 'string' || /[\s>+~,]/.test(selector.replace(/\[[^\]]*\]/g, ''))) {
    throw new Error('fakedom: unsupported selector ' + selector);
  }
  const parts = { tag: null, id: null, classes: [], attrs: [] };
  let rest = selector;
  const tag = rest.match(/^[a-zA-Z][\w-]*/);
  if (tag) { parts.tag = tag[0].toLowerCase(); rest = rest.slice(tag[0].length); }
  while (rest) {
    let m;
    if ((m = rest.match(/^#([\w-]+)/))) parts.id = m[1];
    else if ((m = rest.match(/^\.([\w-]+)/))) parts.classes.push(m[1]);
    else if ((m = rest.match(/^\[([\w:-]+)(?:="([^"]*)")?\]/))) parts.attrs.push([m[1], m[2]]);
    else throw new Error('fakedom: unsupported selector ' + selector);
    rest = rest.slice(m[0].length);
  }
  return parts;
}

function matches(el, p) {
  if (p.tag && String(el.tagName).toLowerCase() !== p.tag) return false;
  if (p.id && el.getAttribute('id') !== p.id) return false;
  const cls = (el.getAttribute('class') || '').split(/\s+/);
  if (!p.classes.every((c) => cls.includes(c))) return false;
  return p.attrs.every(([name, value]) => (value === undefined ? el.hasAttribute(name) : el.getAttribute(name) === value));
}

export class FakeElement {
  constructor(doc, tagName, namespaceURI = null) {
    this.ownerDocument = doc;
    this.tagName = tagName;
    this.namespaceURI = namespaceURI;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.listeners = {};
    this.hidden = false;
    return new Proxy(this, {
      get(target, prop, receiver) {
        if (prop in target) return Reflect.get(target, prop, receiver);
        if (typeof prop === 'symbol' || ALLOWED_UNDEFINED.has(prop)) return undefined;
        throw new Error('fakedom: unsupported API Element.' + String(prop));
      },
      set(target, prop, value) {
        if (prop in target || ['className', 'id', 'type', 'title', 'textContent', 'hidden'].includes(prop)) {
          target[prop] = value;
          return true;
        }
        throw new Error('fakedom: unsupported assignment Element.' + String(prop));
      },
    });
  }
  get nodeName() { return String(this.tagName).toUpperCase(); }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) {
    // In a real browser className on an SVG element is a read-only SVGAnimatedString: production code must use setAttribute('class', ...).
    if (this.namespaceURI) throw new Error('fakedom: use setAttribute("class") on SVG elements, not className');
    this.setAttribute('class', v);
  }
  get type() { return this.getAttribute('type') || ''; }
  set type(v) { this.setAttribute('type', v); }
  get title() { return this.getAttribute('title') || ''; }
  set title(v) { this.setAttribute('title', v); }
  setAttribute(name, value) { this.attributes.set(String(name), String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  appendChild(child) {
    if (child === null || typeof child !== 'object') throw new Error('fakedom: appendChild needs a node');
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    for (const node of nodes) this.appendChild(typeof node === 'string' ? new FakeText(node) : node);
  }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(value) {
    this.children = [];
    const text = String(value);
    if (text !== '') this.appendChild(new FakeText(text));
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  dispatchEvent(event) {
    for (const fn of [...(this.listeners[event.type] || [])]) fn.call(this, event);
    return !event.defaultPrevented;
  }
  focus() { this.ownerDocument.activeElement = this; }
  click() { return this.dispatchEvent(new FakeEvent('click')); }
  querySelectorAll(selector) {
    const p = parseSimple(selector);
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.nodeName === '#text') continue;
        if (matches(child, p)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

export class FakeDocument {
  constructor() {
    this.activeElement = null;
    this.created = [];
    this.body = this.createElement('body');
  }
  createElement(tag) { const el = new FakeElement(this, String(tag).toLowerCase()); this.created.push(el); return el; }
  createElementNS(ns, tag) { const el = new FakeElement(this, String(tag), ns); this.created.push(el); return el; }
  createTextNode(text) { return new FakeText(text); }
  getElementById(id) {
    const hit = (node) => {
      for (const c of node.children) {
        if (c.nodeName === '#text') continue;
        if (c.getAttribute('id') === id) return c;
        const deeper = hit(c);
        if (deeper) return deeper;
      }
      return null;
    };
    return hit(this.body);
  }
}

// ---- helpers for tests
export const classes = (el) => (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
export const hasClass = (el, name) => classes(el).includes(name);
export const kids = (el) => el.children.filter((c) => c.nodeName !== '#text');
export function findAll(root, predicate) {
  const out = [];
  const walk = (node) => {
    for (const child of node.children || []) {
      if (child.nodeName === '#text') continue;
      if (predicate(child)) out.push(child);
      walk(child);
    }
  };
  if (predicate(root)) out.push(root);
  walk(root);
  return out;
}
export const byClass = (root, name) => findAll(root, (el) => hasClass(el, name));
export const byTag = (root, tag) => findAll(root, (el) => String(el.tagName).toLowerCase() === tag);
export function snapshot(root) {
  const walk = (node) => (node.nodeName === '#text'
    ? node.textContent
    : [String(node.tagName), [...node.attributes.entries()].sort(), node.hidden, node.children.map(walk)]);
  return JSON.stringify(walk(root));
}

// ---- the drawer markup contract (index.html section 1) as a fake tree
export const TAB_IDS = ['chat', 'flame', 'trace', 'pods', 'agent'];
export function buildDrawer(doc = new FakeDocument()) {
  const dialog = doc.createElement('dialog');
  dialog.setAttribute('id', 'explore-drawer');
  const tablist = doc.createElement('div');
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', 'Explore views');
  dialog.appendChild(tablist);
  const tabs = {};
  const panels = {};
  TAB_IDS.forEach((id, i) => {
    const tab = doc.createElement('button');
    tab.setAttribute('type', 'button');
    tab.setAttribute('role', 'tab');
    tab.setAttribute('id', 'tab-' + id);
    tab.setAttribute('aria-controls', 'panel-' + id);
    tab.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
    tab.setAttribute('tabindex', i === 0 ? '0' : '-1');
    tablist.appendChild(tab);
    tabs[id] = tab;
  });
  TAB_IDS.forEach((id) => {
    const panel = doc.createElement(id === 'chat' ? 'div' : 'section');
    panel.setAttribute('id', 'panel-' + id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', 'tab-' + id);
    dialog.appendChild(panel);
    panels[id] = panel;
  });
  doc.body.appendChild(dialog);
  return { doc, dialog, tablist, tabs, panels };
}
