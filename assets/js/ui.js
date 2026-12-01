// UI behaviour for index.html: theme toggle, nav scrollspy, section reveal,
// footer year. DOM-only and guarded: every block is a no-op when its
// elements or browser features are missing. Only DOM node APIs are used.

const root = document.documentElement;
const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const reducedQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const toggle = document.getElementById('theme-toggle');
const canObserve = 'IntersectionObserver' in window;

function savedTheme() {
  try {
    return localStorage.getItem('theme');
  } catch (e) {
    return null;
  }
}

function saveTheme(value) {
  try {
    localStorage.setItem('theme', value);
  } catch (e) {
    /* storage unavailable (private mode, blocked): theme still applies for this visit */
  }
}

function effectiveTheme() {
  if (root.dataset.theme === 'dark' || root.dataset.theme === 'light') return root.dataset.theme;
  return darkQuery && darkQuery.matches ? 'dark' : 'light';
}

function syncToggle() {
  if (!toggle) return;
  const dark = effectiveTheme() === 'dark';
  toggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
  const icon = toggle.querySelector('i.fa');
  if (icon) {
    icon.classList.remove('fa-moon-o', 'fa-sun-o');
    icon.classList.add(dark ? 'fa-sun-o' : 'fa-moon-o');
  }
}

function setupTheme() {
  syncToggle();
  if (toggle) {
    toggle.addEventListener('click', () => {
      const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      saveTheme(next);
      syncToggle();
    });
  }
  if (darkQuery) {
    const onSystemChange = () => {
      if (savedTheme() !== null) return; // the user's own choice wins
      delete root.dataset.theme;
      syncToggle();
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onSystemChange);
    else if (darkQuery.addListener) darkQuery.addListener(onSystemChange);
  }
}

function setCurrentLink(links, id) {
  for (const link of links) {
    if (link.getAttribute('href') === `#${id}`) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
}

function setupScrollspy() {
  const links = [...document.querySelectorAll('.nav-links a[href^="#"]')];
  for (const link of links) {
    link.addEventListener('click', () => setCurrentLink(links, link.getAttribute('href').slice(1)));
  }
  if (!canObserve) return;
  const sections = links
    .map((link) => document.getElementById(link.getAttribute('href').slice(1)))
    .filter((section) => section && section.matches('main section[id]'));
  if (sections.length === 0) return;
  const spy = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) setCurrentLink(links, entry.target.id);
    }
  }, { rootMargin: '-35% 0px -55% 0px' });
  for (const section of sections) spy.observe(section);
}

function setupReveal() {
  if (!canObserve || (reducedQuery && reducedQuery.matches)) return;
  const sections = document.querySelectorAll('main section');
  if (sections.length === 0) return;
  root.classList.add('reveal-ready');
  const reveal = new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.12 });
  for (const section of sections) reveal.observe(section);
}

function setupYear() {
  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());
}

setupTheme();
setupScrollspy();
setupReveal();
setupYear();
