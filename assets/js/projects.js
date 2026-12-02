// Renders the projects on index.html into #project-grid as flat article.card
// elements (CSS grid does the layout). Curated data/projects.json renders first;
// an optional GitHub topic sync re-renders afterwards. Any GitHub failure is
// silently ignored.

import {
  normalizeProjects,
  sortProjects,
  formatDate,
  githubReposToProjects,
  mergeProjects,
  isSafeUrl,
} from './lib.js';

const GITHUB_USER = 'iamshreeram';
const GITHUB_TOPIC = 'portfolio';
const PROFILE_URL = 'https://github.com/iamshreeram';

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [name, value] of Object.entries(options.attrs || {})) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function externalAttrs(href) {
  return { href, target: '_blank', rel: 'noopener noreferrer' };
}

function linkButton(label, href, title) {
  const attrs = { ...externalAttrs(href), 'aria-label': `${label}: ${title}` };
  return el('a', { className: 'btn', text: label, attrs });
}

function buildLinks(project) {
  if (project.private === true) {
    return [el('span', { className: 'badge', text: 'Private repository' })];
  }
  const links = [];
  if (isSafeUrl(project.url)) {
    const isPackage = new URL(project.url).hostname === 'mvnrepository.com';
    links.push(linkButton(isPackage ? 'Maven repo' : 'Live site', project.url, project.title));
  }
  if (isSafeUrl(project.repo)) {
    links.push(linkButton('Source code', project.repo, project.title));
  }
  return links;
}

function buildCard(project) {
  const card = el('article', { className: project.featured ? 'card is-featured' : 'card' });
  card.append(el('h3', { className: 'card-title', text: project.title }));

  const meta = project.date ? formatDate(project.date) : '';
  if (meta) card.append(el('p', { className: 'card-meta', text: meta }));

  const lines = project.details && project.details.length ? project.details : [project.description];
  card.append(el('ul', { className: 'card-list' }, lines.map((line) => el('li', { text: line }))));

  const links = buildLinks(project);
  if (links.length) card.append(el('div', { className: 'card-links' }, links));
  return card;
}

function buildLoadError() {
  return el('p', { className: 'notice' }, [
    'Projects could not be loaded. If you opened this file directly, serve it over http '
      + '(python3 -m http.server) instead of file://. Browse them on ',
    el('a', { text: 'github.com/iamshreeram', attrs: externalAttrs(PROFILE_URL) }),
    '.',
  ]);
}

function renderGrid(grid, projects, loadFailed) {
  clear(grid);
  if (loadFailed) {
    grid.append(buildLoadError());
    return;
  }
  if (projects.length === 0) {
    grid.append(el('p', { className: 'notice', text: 'No projects yet.' }));
    return;
  }
  grid.append(...sortProjects(projects).map(buildCard));
}

async function loadCurated() {
  try {
    const response = await fetch('data/projects.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('data/projects.json must be an array');
    const result = normalizeProjects(data);
    for (const item of result.errors) {
      console.warn(`data/projects.json entry ${item.index}: ${item.errors.join('; ')}`);
    }
    return result.projects;
  } catch (error) {
    console.warn('Could not load data/projects.json', error);
    return null;
  }
}

async function fetchGitHubProjects() {
  try {
    const url = `https://api.github.com/users/${GITHUB_USER}/repos?per_page=100&sort=pushed`;
    const response = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
    if (!response.ok) return [];
    const repos = await response.json();
    return normalizeProjects(githubReposToProjects(repos, { topic: GITHUB_TOPIC })).projects;
  } catch {
    return [];
  }
}

async function init() {
  const grid = document.getElementById('project-grid');
  if (!grid) return;

  const curated = await loadCurated();
  const projects = curated || [];
  renderGrid(grid, projects, curated === null);

  const extra = await fetchGitHubProjects();
  if (extra.length > 0) renderGrid(grid, mergeProjects(projects, extra), false);
}

init();
