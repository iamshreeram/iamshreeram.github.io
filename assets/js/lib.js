/**
 * Pure, testable logic for the portfolio site.
 *
 * This module has no DOM access, no network or storage access and no side
 * effects at import time. Inputs are never mutated; every function returns
 * new values and never throws on malformed input.
 */

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GITHUB_HOST = 'github.com';
const DEFAULT_TOPIC = 'portfolio';
const TEXT_FIELDS = ['title', 'description', 'url', 'repo', 'date', 'source'];
const OPTIONAL_FIELDS = ['url', 'repo', 'date', 'source', 'tags', 'featured', 'details', 'private'];

/**
 * @param {unknown} value
 * @returns {boolean} true for a non-null, non-array object.
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {boolean} true for a string that is not empty after trimming.
 */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * @param {unknown} value
 * @returns {boolean} true for a string in the YYYY-MM format with a valid month.
 */
function isValidDate(value) {
  return typeof value === 'string' && DATE_RE.test(value);
}

/**
 * Reads an options argument, falling back to an empty object.
 * @param {unknown} options
 * @returns {object}
 */
function readOptions(options) {
  return isPlainObject(options) ? options : {};
}

/**
 * Normalises a list of tags: strings only, trimmed, lowercased, non-empty, unique.
 * @param {unknown[]} tags
 * @returns {string[]}
 */
function normalizeTags(tags) {
  const seen = new Set();
  const result = [];
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const clean = tag.trim().toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

/**
 * Returns a copy of a raw project with string fields trimmed and empty or
 * null optional fields removed. Used before validation so that a value with
 * surrounding spaces is cleaned rather than rejected.
 * @param {object} raw
 * @returns {object}
 */
function tidyProject(raw) {
  const clean = { ...raw };
  for (const field of TEXT_FIELDS.concat(['title'])) {
    if (typeof clean[field] === 'string') clean[field] = clean[field].trim();
  }
  for (const field of OPTIONAL_FIELDS) {
    if (clean[field] === null || clean[field] === '') delete clean[field];
  }
  if (Array.isArray(clean.details)) {
    const items = clean.details
      .map((item) => (typeof item === 'string' ? item.trim() : item))
      .filter((item) => item !== '');
    if (items.length) clean.details = items;
    else delete clean.details;
  }
  return clean;
}

/**
 * Returns the safe URL keys of a project (url and repo), ignoring invalid ones.
 * @param {object} project
 * @returns {string[]}
 */
function linkKeysOf(project) {
  return [project.url, project.repo].map(linkKey).filter((key) => key !== null);
}

/**
 * Tells whether a string is an http or https URL. The value is never trimmed:
 * strings with leading or trailing whitespace are rejected.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSafeUrl(value) {
  if (typeof value !== 'string' || value !== value.trim()) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validates one project object against the data contract.
 * A project needs a title, a description and at least one safe link (url or repo),
 * unless it is marked private (private === true).
 * @param {unknown} project
 * @returns {{ok: boolean, errors: string[]}}
 */
export function validateProject(project) {
  if (!isPlainObject(project)) {
    return { ok: false, errors: ['project must be an object'] };
  }

  const errors = [];
  if (!isNonEmptyString(project.title)) errors.push('title is required');
  if (!isNonEmptyString(project.description)) errors.push('description is required');

  const hasUrl = project.url != null;
  const hasRepo = project.repo != null;
  const urlIsSafe = hasUrl && isSafeUrl(project.url);
  const repoIsSafe = hasRepo && isSafeUrl(project.repo);
  if (hasUrl && !urlIsSafe) errors.push('url must be a safe http(s) link');
  if (hasRepo && !repoIsSafe) errors.push('repo must be a safe http(s) link');
  const isPrivate = project.private === true;
  if (!urlIsSafe && !repoIsSafe && !isPrivate) errors.push('a url or repo http(s) link is required');
  if (project.private != null && typeof project.private !== 'boolean') {
    errors.push('private must be a boolean');
  }

  if (project.date != null && !isValidDate(project.date)) {
    errors.push('date must be in YYYY-MM format');
  }
  if (project.tags != null) {
    const validTags = Array.isArray(project.tags) && project.tags.every((tag) => typeof tag === 'string');
    if (!validTags) errors.push('tags must be an array of strings');
  }
  if (project.featured != null && typeof project.featured !== 'boolean') {
    errors.push('featured must be a boolean');
  }
  if (project.details != null) {
    const validDetails = Array.isArray(project.details) && project.details.every(isNonEmptyString);
    if (!validDetails) errors.push('details must be an array of non-empty strings');
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Validates a list of raw projects. Invalid entries and duplicate titles
 * (case-insensitive, first one wins) are dropped and reported.
 * The input is not mutated.
 * @param {unknown} list
 * @returns {{projects: object[], errors: {index: number, errors: string[]}[]}}
 */
export function normalizeProjects(list) {
  if (!Array.isArray(list)) {
    return {
      projects: [],
      errors: [{ index: -1, errors: ['projects data must be an array'] }],
    };
  }

  const projects = [];
  const errors = [];
  const seenTitles = new Set();

  list.forEach((raw, index) => {
    if (!isPlainObject(raw)) {
      errors.push({ index, errors: ['project must be an object'] });
      return;
    }
    const project = tidyProject(raw);
    const check = validateProject(project);
    if (!check.ok) {
      errors.push({ index, errors: check.errors });
      return;
    }
    const titleKey = project.title.toLowerCase();
    if (seenTitles.has(titleKey)) {
      errors.push({ index, errors: [`duplicate title "${project.title}"`] });
      return;
    }
    seenTitles.add(titleKey);
    if (Array.isArray(project.tags)) project.tags = normalizeTags(project.tags);
    projects.push(project);
  });

  return { projects, errors };
}

/**
 * Compares two projects for sorting: featured first, then newest date
 * (undated last), then title A to Z.
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
function compareProjects(a, b) {
  const featuredDiff = Number(b.featured === true) - Number(a.featured === true);
  if (featuredDiff !== 0) return featuredDiff;

  const dateA = isValidDate(a.date) ? a.date : '';
  const dateB = isValidDate(b.date) ? b.date : '';
  if (dateA !== dateB) {
    if (!dateA) return 1;
    if (!dateB) return -1;
    return dateA < dateB ? 1 : -1;
  }

  const titleA = typeof a.title === 'string' ? a.title : '';
  const titleB = typeof b.title === 'string' ? b.title : '';
  return titleA.localeCompare(titleB);
}

/**
 * Returns a new array sorted by featured, date (newest first, undated last)
 * and title. Non-object entries are dropped. The input is not mutated.
 * @param {unknown} list
 * @returns {object[]}
 */
export function sortProjects(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isPlainObject).sort(compareProjects);
}

/**
 * Formats a YYYY-MM string as "Mon YYYY" (for example "Jun 2019").
 * @param {unknown} value
 * @returns {string} the formatted date, or '' when the value is invalid.
 */
export function formatDate(value) {
  if (!isValidDate(value)) return '';
  const [year, month] = value.split('-');
  return `${MONTHS[Number(month) - 1]} ${year}`;
}

/**
 * Returns the YYYY-MM part of a timestamp such as "2024-03-09T10:00:00Z".
 * @param {unknown} timestamp
 * @returns {string} the month, or '' when it is missing or invalid.
 */
function monthOf(timestamp) {
  if (typeof timestamp !== 'string') return '';
  const month = timestamp.slice(0, 7);
  return isValidDate(month) ? month : '';
}

/**
 * Converts one GitHub repository object into a project.
 * @param {object} repo
 * @param {string} topic the topic to drop from the tags
 * @returns {object}
 */
function repoToProject(repo, topic) {
  const project = {
    title: repo.name.trim(),
    description: isNonEmptyString(repo.description) ? repo.description.trim() : 'GitHub repository',
    repo: repo.html_url,
    tags: normalizeTags(repo.topics.filter((t) => t !== topic)),
    source: 'github',
  };
  if (isSafeUrl(repo.homepage)) project.url = repo.homepage;
  const date = monthOf(repo.pushed_at);
  if (date) project.date = date;
  return project;
}

/**
 * Converts GitHub API repository objects into projects. Only repositories
 * that are not forks, not archived, carry the topic and have a usable name
 * and html_url are kept. Anything else is skipped silently.
 * @param {unknown} repos the parsed JSON array from the GitHub API
 * @param {{topic?: string}} [options]
 * @returns {object[]}
 */
export function githubReposToProjects(repos, options) {
  if (!Array.isArray(repos)) return [];
  const requested = readOptions(options).topic;
  const topic = typeof requested === 'string' ? requested : DEFAULT_TOPIC;
  return repos
    .filter((repo) => isPlainObject(repo)
      && !repo.fork
      && !repo.archived
      && Array.isArray(repo.topics)
      && repo.topics.includes(topic)
      && isNonEmptyString(repo.name)
      && isSafeUrl(repo.html_url))
    .map((repo) => repoToProject(repo, topic));
}

/**
 * Builds a comparison key for a link so that equivalent links match.
 * The key is the host (lowercased, without a leading "www."), the path
 * (without trailing slashes) and the query string. The scheme and fragment
 * are ignored. Path and query keep their case, except on github.com where
 * the path is lowercased because GitHub is case-insensitive.
 * @param {unknown} value
 * @returns {string|null} the key, or null when the URL is unsafe.
 */
export function linkKey(value) {
  if (!isSafeUrl(value)) return null;
  const url = new URL(value);
  const host = url.host.toLowerCase().replace(/^www\./, '');
  let path = url.pathname.replace(/\/+$/, '');
  if (host === GITHUB_HOST) path = path.toLowerCase();
  return `${host}${path}${url.search}`;
}

/**
 * Merges curated projects with extra (for example GitHub-sourced) projects.
 * All curated projects come first. An extra project is skipped when any of
 * its link keys (url or repo) matches a key already seen. Inputs are not mutated.
 * @param {unknown} curated
 * @param {unknown} extra
 * @returns {object[]}
 */
export function mergeProjects(curated, extra) {
  const base = Array.isArray(curated) ? curated.filter(isPlainObject) : [];
  const more = Array.isArray(extra) ? extra.filter(isPlainObject) : [];
  const seen = new Set();
  const merged = [];

  for (const project of base) {
    merged.push(project);
    linkKeysOf(project).forEach((key) => seen.add(key));
  }
  for (const project of more) {
    const keys = linkKeysOf(project);
    if (keys.some((key) => seen.has(key))) continue;
    merged.push(project);
    keys.forEach((key) => seen.add(key));
  }
  return merged;
}

/** Accent colours the palette may apply. Anything else falls back to 'green'. */
export const ACCENTS = Object.freeze(['green', 'blue', 'violet', 'amber', 'rose']);

/**
 * Returns the accent if it is one of ACCENTS, otherwise 'green'.
 * Only exact string matches are accepted; never throws.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeAccent(value) {
  return typeof value === 'string' && ACCENTS.includes(value) ? value : 'green';
}
