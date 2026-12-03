/**
 * Console engine for the landing page.
 *
 * Pure logic only: command parsing, fact search, completion and href policy,
 * all computed from a knowledge base built out of the page content.
 * There is no access to the browser environment, no network and no markup
 * building. Every exported function accepts any input type and never throws.
 * Every string returned is plain text; the UI decides how to render it.
 *
 * Design reference: .ram-status/console-landing-20261202/DESIGN.md (Revision 4).
 */
import { isSafeUrl } from './lib.js';

/** Example commands shown as chips. Order is part of the contract. */
export const SUGGESTIONS = [
  'whoami',
  'ls projects',
  'kubectl get skills',
  'cat reliability.md',
  'What is your eBPF experience?',
  'help',
];

/** First words that are treated as commands. Order is part of the contract. */
export const COMMAND_NAMES = [
  'help', 'whoami', 'ls', 'cat', 'man', 'kubectl', 'resume', 'contact', 'theme', 'accent', 'bg', 'clear', 'sudo',
];

const ACCENTS = ['green', 'blue', 'violet', 'amber', 'rose'];
const DEFAULT_IDS = new Set(['summary', 'operations', 'skills', 'projects', 'education', 'publication', 'interests', 'console', 'top']);
const RESUME_HREF = 'resume.pdf';
const RESUME_LABEL = 'Résumé (PDF)';
const MAX_INPUT = 200;
const MAX_ECHO = 60;
const MAX_QUERY_TOKENS = 12;
const TOP_FACTS = 3;
const TOP_LINKS = 3;
const PROJECT_BOOST = 1.5;
const UNAVAILABLE = 'Projects are still loading or unavailable.';
const FALLBACK_TEXT = 'I can only answer from what is on this page. Try one of these:';
const NO_DATE_KEY = '0000-00';
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Frozen ranking vocabulary (design Rev 3). Do not change without a design revision. */
const STOPWORDS = new Set([
  'a', 'about', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been', 'by', 'can', 'could', 'did', 'do', 'does',
  'based', 'current', 'currently', 'experience', 'for', 'from', 'has', 'have', 'how', 'i', 'in', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or',
  'please', 'show', 'tell', 'that', 'the', 'their', 'there', 'this', 'to', 'us', 'was', 'what', 'when', 'where',
  'which', 'who', 'whom', 'why', 'will', 'with', 'would', 'you', 'your', 'yours',
]);

const SYNONYM_GROUPS = [
  ['ebpf', 'bpf', 'kernel', 'probe', 'probes', 'bpftrace'],
  ['k8s', 'kubernetes', 'kube', 'pods', 'cluster', 'clusters'],
  ['ai', 'llm', 'llms', 'agent', 'agents', 'agentic', 'assistant', 'assistants', 'gpt', 'chatbot', 'ml'],
  ['observability', 'monitoring', 'telemetry', 'tracing', 'traces', 'profiling', 'opentelemetry', 'otel', 'odigos', 'zymtrace'],
  ['sre', 'reliability', 'incident', 'incidents', 'oncall', 'ops'],
  ['performance', 'perf', 'latency', 'throughput', 'load'],
  ['linux', 'ubuntu', 'centos', 'kali', 'shell'],
  ['security', 'cyber', 'vulnerabilities', 'phishing', 'pentest', 'penetration'],
  ['docker', 'container', 'containers'],
  ['ci', 'cd', 'jenkins', 'pipeline', 'pipelines'],
  ['python', 'py'],
  ['golang', 'go'],
  ['education', 'degree', 'degrees', 'university', 'college', 'school', 'graduated', 'masters', 'bachelor', 'bachelors', 'coursework'],
];

/** Kind order used as the second sort key; the index is the third. */
const KIND_RANK = { summary: 0, reliability: 1, skill: 2, project: 3, education: 4, publication: 5, interest: 6 };

/** Maps the section file names accepted by `cat` to fact kinds. */
const SECTION_FILES = new Map([
  ['summary.md', 'summary'],
  ['reliability.md', 'reliability'],
  ['skills.md', 'skill'],
  ['education.md', 'education'],
  ['publication.md', 'publication'],
  ['interests.md', 'interest'],
]);

// Free-text intents. Input is lowercased and accent-stripped before matching.
const GREETING_RE = /^(hi|hello|hey|yo|hola)\b[!. ]*$/;
const HELP_RE = /^(help|commands|\?)$/;
const CONTACT_RE = /\b(contact|email|e-mail|reach|hire|hiring|linkedin|github)\b/;
const RESUME_RE = /\b(resume|cv)\b/;
const WHOAMI_RE = /\b(who are you|about you|about yourself|introduce)\b/;
const PROJECTS_RE = /^(show (me )?)?(your |all |the )?(projects|work|portfolio)\??$/;
const BUILT_RE = /^built\??$/;
const WHAT_BUILT_RE = /what (have|did) you (built|build|make|made|create)/;
const LOCATION_RE = /where (are|do) you (live|based|located|work)|where are you from|your (location|city)|based in|located in/;
const ROLE_RE = /\b(current role|your role|current job|job title|current position|your title)\b/;
const ROLE_EXACT_RE = /^what do you do\??$/;
const EDUCATION_RE = /\b(degree|degrees|education|university|college|school|graduat\w*)\b|where did you (study|go to school)|^masters?\b/;

// ---------------------------------------------------------------- public API

/**
 * Lowercase word tokens of a text, with accents removed, stopwords dropped and
 * tokens shorter than two characters dropped. Never caps the result.
 * @param {unknown} text
 * @returns {string[]}
 */
export function tokenize(text) {
  if (typeof text !== 'string') return [];
  const folded = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const tokens = [];
  for (const token of folded.split(/[^a-z0-9+#]+/)) {
    if (token.length < 2 || STOPWORDS.has(token)) continue;
    tokens.push(token);
  }
  return tokens;
}

/**
 * Adds the synonyms of every token (symmetric groups). Output is deduplicated
 * and keeps the original tokens.
 * @param {unknown} tokens
 * @returns {string[]}
 */
export function expandTokens(tokens) {
  if (!Array.isArray(tokens)) return [];
  const out = new Set();
  for (const token of tokens) {
    if (typeof token !== 'string') continue;
    out.add(token);
    for (const group of GROUP_OF.get(token) || []) {
      for (const member of group) out.add(member);
    }
  }
  return [...out];
}

/**
 * Href policy shared by the engine and the UI. Returns the href only when it
 * is a fragment to one of the allowed ids, the literal résumé file, or an
 * absolute http(s) URL. Everything else returns null.
 * @param {unknown} href
 * @param {unknown} [ids] optional collection of allowed fragment ids
 * @returns {string|null}
 */
export function safeHref(href, ids) {
  try {
    if (typeof href !== 'string') return null;
    if (href.startsWith('#')) {
      let allowed = DEFAULT_IDS;
      if (ids instanceof Set) allowed = ids;
      else if (Array.isArray(ids)) allowed = new Set(ids);
      return allowed.has(href.slice(1)) ? href : null;
    }
    if (href === RESUME_HREF) return href;
    return isSafeUrl(href) ? href : null;
  } catch {
    return null;
  }
}

/**
 * Builds the knowledge base from the page content. Every field is optional.
 * @param {unknown} raw
 * @returns {object} kb with facts, a token index, sections, projects and contact links
 */
export function buildKnowledge(raw) {
  const src = isObject(raw) ? raw : {};
  const kb = {
    name: clean(src.name),
    role: clean(src.role),
    location: clean(src.location),
    contact: buildContact(src.links),
    skillList: asArray(src.skills).filter(isObject).map(cleanSkill).filter(Boolean),
    projects: sortProjects(asArray(src.projects).map(cleanProject).filter(Boolean)),
    sections: { summary: [], reliability: [], skill: [], education: [], publication: [], interest: [] },
    facts: [],
    index: new Map(),
  };
  const addFact = (kind, text, project = null) => {
    kb.facts.push({
      kind,
      text,
      rank: KIND_RANK[kind],
      project,
      href: project ? project.link : null,
      boost: project ? new Set(tokenize(project.short)) : null,
    });
    if (kb.sections[kind]) kb.sections[kind].push(text);
  };

  // Source order: summary, reliability, skills, projects, education, publication, interests.
  strings(src.summary).forEach((text) => addFact('summary', text));
  strings(src.reliability).forEach((text) => addFact('reliability', text));
  kb.skillList.forEach((skill) => {
    addFact('skill', skill.items.length ? `${skill.name}: ${skill.items.join(', ')}` : skill.name);
  });
  for (const project of kb.projects) {
    addFact('project', project.description ? `${project.title}. ${project.description}` : project.title, project);
    for (const detail of project.details) addFact('project', detail, project);
  }
  asArray(src.education).filter(isObject).map(educationText).filter(Boolean)
    .forEach((text) => addFact('education', text));
  const publication = publicationText(src.publication);
  if (publication) addFact('publication', publication);
  strings(src.interests).forEach((text) => addFact('interest', text));

  buildIndex(kb);
  return kb;
}

/**
 * Runs one command line (or a free-text question). Always returns blocks.
 * @param {unknown} input
 * @param {unknown} kb
 * @returns {object[]} blocks
 */
export function run(input, kb) {
  const line = cleanLine(input);
  if (!line) return [];
  const folded = fold(line);
  if (GREETING_RE.test(folded)) {
    return [textBlock('Hi. Ask a question, or try one of these commands:'), chipsBlock(SUGGESTIONS)];
  }
  if (HELP_RE.test(folded)) return helpBlocks();

  const k = asKb(kb);
  const words = line.toLowerCase().split(' ');
  const commandResult = commandBlocks(words[0], words.slice(1), k);
  if (commandResult) return commandResult;

  if (CONTACT_RE.test(folded)) return contactBlocks(k);
  if (RESUME_RE.test(folded)) return resumeBlocks();
  if (WHOAMI_RE.test(folded)) return whoamiBlocks(k);
  if (PROJECTS_RE.test(folded) || BUILT_RE.test(folded) || WHAT_BUILT_RE.test(folded)) {
    return lsBlocks('projects', k);
  }
  if (LOCATION_RE.test(folded) || ROLE_RE.test(folded) || ROLE_EXACT_RE.test(folded)) return whoamiBlocks(k);
  if (EDUCATION_RE.test(folded)) return catBlocks('education.md', k);
  return answer(line, k);
}

/**
 * Free-text search over the facts, ranked with the frozen scoring.
 * @param {unknown} query
 * @param {unknown} kb
 * @returns {object[]} blocks
 */
export function answer(query, kb) {
  const line = cleanLine(query);
  const k = asKb(kb);
  const typed = tokenize(line).slice(0, MAX_QUERY_TOKENS);
  const ranked = typed.length ? rank(expandTokens(typed), new Set(typed), k) : [];
  if (!ranked.length) return fallbackBlocks();

  const echo = line.slice(0, MAX_ECHO).trim();
  const blocks = [
    textBlock(`Here is what I found about "${echo}":`),
    listBlock(ranked.slice(0, TOP_FACTS).map(({ fact }) => listItem(fact.text, fact.href))),
  ];
  const links = projectLinks(ranked);
  if (links.length) blocks.push(linksBlock(links));
  blocks.push(chipsBlock(['ls projects', 'kubectl get skills']));
  return blocks;
}

/**
 * Completion for the input line. Returns whole lines, sorted and deduplicated.
 * @param {unknown} line
 * @param {unknown} kb
 * @returns {string[]}
 */
export function complete(line, kb) {
  if (typeof line !== 'string') return [];
  const lead = line.slice(0, MAX_INPUT).replace(/\s+/g, ' ').replace(/^ /, '');
  if (!lead.trim()) return [];
  const parts = lead.split(' ');
  if (parts.length === 1) {
    return uniqueSorted(COMMAND_NAMES.filter((name) => name.startsWith(parts[0].toLowerCase())));
  }
  const cmd = parts[0].toLowerCase();
  const spec = completionPhrases(cmd, asKb(kb));
  if (!spec) return [];
  const argText = parts.slice(1).join(' ').toLowerCase();
  const depth = countSpaces(argText);
  const found = spec.phrases
    .filter((phrase) => phrase.startsWith(argText) && (!spec.depth || countSpaces(phrase) === depth))
    .map((phrase) => `${cmd} ${phrase}`);
  return uniqueSorted(found);
}

// ---------------------------------------------------------------- tokens and groups

/** Maps every synonym to the groups it belongs to. Built once at load time. */
const GROUP_OF = (() => {
  const map = new Map();
  for (const group of SYNONYM_GROUPS) {
    for (const member of group) {
      const list = map.get(member) || [];
      list.push(group);
      map.set(member, list);
    }
  }
  return map;
})();

/** Collapses whitespace, trims and cuts to the input limit. */
function cleanLine(input) {
  if (typeof input !== 'string') return '';
  return input.replace(/\s+/g, ' ').trim().slice(0, MAX_INPUT).trim();
}

/** Lowercase, accent-free form used for intent matching. */
function fold(text) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function countSpaces(text) {
  return (text.match(/ /g) || []).length;
}

function uniqueSorted(list) {
  return [...new Set(list)].sort();
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/** Trims and collapses whitespace; non-strings become ''. */
function clean(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function strings(value) {
  return asArray(value).map(clean).filter(Boolean);
}

/** Accepts any kb; anything that is not a built kb is replaced by an empty one. */
function asKb(kb) {
  const valid = isObject(kb) && kb.index instanceof Map && Array.isArray(kb.facts)
    && Array.isArray(kb.projects) && Array.isArray(kb.skillList) && isObject(kb.sections)
    && Array.isArray(kb.contact);
  return valid ? kb : buildKnowledge({});
}

// ---------------------------------------------------------------- knowledge building

function cleanSkill(skill) {
  const name = clean(skill.name);
  return name ? { name, items: strings(skill.items) } : null;
}

function educationText(entry) {
  const school = clean(entry.school);
  if (!school) return '';
  const courses = strings(entry.courses);
  return courses.length ? `${school}. Coursework: ${courses.join(', ')}` : school;
}

function publicationText(entry) {
  if (!isObject(entry)) return '';
  const title = clean(entry.title);
  const text = clean(entry.text);
  if (title && text) return `${title}. ${text}`;
  return title || text;
}

/** Normalises one project. Private projects never carry a link. */
function cleanProject(item) {
  if (!isObject(item)) return null;
  const title = clean(item.title);
  if (!title) return null;
  const cut = title.indexOf(' - ');
  const name = cut > 0 ? title.slice(0, cut).trim() : title;
  const isPrivate = item.private === true;
  const url = safeHref(item.url);
  const repo = safeHref(item.repo);
  return {
    title,
    name,
    short: name.toLowerCase(),
    lower: title.toLowerCase(),
    description: clean(item.description),
    details: strings(item.details),
    url,
    repo,
    private: isPrivate,
    date: typeof item.date === 'string' && DATE_RE.test(item.date) ? item.date : '',
    link: isPrivate ? null : (url || repo),
  };
}

/** Newest first, then title ascending. Undated projects sort last. */
function sortProjects(list) {
  return list.sort((a, b) => {
    const dateA = a.date || NO_DATE_KEY;
    const dateB = b.date || NO_DATE_KEY;
    if (dateA !== dateB) return dateA < dateB ? 1 : -1;
    if (a.title === b.title) return 0;
    return a.title < b.title ? -1 : 1;
  });
}

/** Contact links with derived labels, unsafe hrefs dropped, résumé always present. */
function buildContact(links) {
  const out = [];
  const seenHrefs = new Set();
  const seenLabels = new Set();
  const add = (href, label) => {
    seenHrefs.add(href);
    out.push({ label: uniqueLabel(label, seenLabels), href });
  };
  for (const item of asArray(links)) {
    if (!isObject(item)) continue;
    const href = safeHref(item.href);
    if (!href || seenHrefs.has(href)) continue;
    add(href, contactLabel(href, clean(item.label)));
  }
  if (!seenHrefs.has(RESUME_HREF)) add(RESUME_HREF, RESUME_LABEL);
  return out;
}

/** Labels: GitHub / LinkedIn / Pinterest prefixes, host name for other sites. */
function contactLabel(href, label) {
  if (href === RESUME_HREF) return RESUME_LABEL;
  let url;
  try {
    url = new URL(href);
  } catch {
    return label || href;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return label || href;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const who = label || host;
  if (host === 'github.com') return `GitHub: ${who}`;
  if (host === 'linkedin.com') return `LinkedIn: ${who}`;
  if (host === 'pinterest.com') return `Pinterest: ${who}`;
  return host;
}

/** Appends ' (2)', ' (3)' ... until the label is unused. */
function uniqueLabel(base, seen) {
  let label = base;
  let n = 2;
  while (seen.has(label)) {
    label = `${base} (${n})`;
    n += 1;
  }
  seen.add(label);
  return label;
}

/** Token index over facts. Facts keep their position as their source order. */
function buildIndex(kb) {
  kb.facts.forEach((fact, position) => {
    const tokens = new Set(tokenize(fact.text));
    if (fact.project) tokenize(fact.project.title).forEach((token) => tokens.add(token));
    for (const token of tokens) {
      const list = kb.index.get(token);
      if (list) list.push(position);
      else kb.index.set(token, [position]);
    }
  });
}

// ---------------------------------------------------------------- fact search

/**
 * Scores every fact that shares a term with the query. Direct query words
 * weigh 1, synonyms 0.5. Project facts get a boost when a matched term is in
 * the project's short name.
 */
function rank(terms, typed, kb) {
  const total = kb.facts.length;
  const hits = new Map();
  for (const term of terms) {
    const postings = kb.index.get(term);
    if (!postings) continue;
    const weight = typed.has(term) ? 1 : 0.5;
    const idf = Math.log(1 + total / postings.length);
    for (const position of postings) {
      const entry = hits.get(position) || { score: 0, matched: [] };
      entry.score += weight * idf;
      entry.matched.push(term);
      hits.set(position, entry);
    }
  }
  const out = [];
  for (const [position, entry] of hits) {
    const fact = kb.facts[position];
    let score = entry.score;
    if (fact.project && entry.matched.some((term) => fact.boost.has(term))) score *= PROJECT_BOOST;
    out.push({ fact, score, position });
  }
  out.sort((a, b) => (b.score - a.score) || (a.fact.rank - b.fact.rank) || (a.position - b.position));
  return out;
}

/** Up to three distinct projects, in rank order, that have a safe link. */
function projectLinks(ranked) {
  const seen = new Set();
  const out = [];
  for (const { fact } of ranked) {
    const project = fact.project;
    if (!project || !project.link || seen.has(project)) continue;
    seen.add(project);
    out.push({ label: project.name, href: project.link });
    if (out.length >= TOP_LINKS) break;
  }
  return out;
}

function fallbackBlocks() {
  return [textBlock(FALLBACK_TEXT), chipsBlock(SUGGESTIONS)];
}

// ---------------------------------------------------------------- completion

/** Candidate phrases after a command word. `depth` means the word count must match. */
function completionPhrases(cmd, kb) {
  switch (cmd) {
    case 'ls': return { depth: true, phrases: ['projects', 'skills'] };
    case 'theme': return { depth: true, phrases: ['dark', 'light'] };
    case 'accent': return { depth: true, phrases: ACCENTS.slice() };
    case 'bg': return { depth: true, phrases: ['on', 'off'] };
    case 'kubectl': {
      return {
        depth: true,
        phrases: ['get', 'describe', 'get skills', 'get pods', 'get projects', 'describe skill'],
      };
    }
    case 'cat': return { depth: false, phrases: [...SECTION_FILES.keys(), ...kb.projects.map((p) => p.short)] };
    case 'man': return { depth: false, phrases: kb.projects.map((p) => p.short) };
    default: return null;
  }
}

// ---------------------------------------------------------------- block helpers

function textBlock(text) {
  return { type: 'text', text };
}

function headingBlock(text) {
  return { type: 'heading', text };
}

function errorBlock(text) {
  return { type: 'error', text };
}

function listBlock(items) {
  return { type: 'list', items };
}

function linksBlock(items) {
  return { type: 'links', items };
}

function chipsBlock(items) {
  return { type: 'chips', items: items.slice() };
}

function tableBlock(head, rows) {
  return { type: 'table', head, rows };
}

/** A list item with an href only when the href passes the shared policy. */
function listItem(text, href) {
  return href && safeHref(href) ? { text, href } : { text };
}

// ---------------------------------------------------------------- commands

/** Returns blocks for a known command word, or null when the word is not a command. */
function commandBlocks(cmd, args, kb) {
  const argText = args.join(' ');
  switch (cmd) {
    case 'whoami': return whoamiBlocks(kb);
    case 'contact': return contactBlocks(kb);
    case 'resume': return resumeBlocks();
    case 'ls': return lsBlocks(argText, kb);
    case 'cat': return catBlocks(argText, kb);
    case 'man': return manBlocks(argText, kb);
    case 'kubectl': return kubectlBlocks(args, kb);
    case 'theme': return themeBlocks(argText);
    case 'accent': return accentBlocks(argText);
    case 'bg': return bgBlocks(argText);
    case 'clear': return [{ type: 'clear' }];
    case 'sudo': return [textBlock('visitor is not in the sudoers file. This incident will be reported.')];
    default: return null;
  }
}

function helpBlocks() {
  const lines = [
    'help - show this list',
    'whoami - who I am and how to reach me',
    'contact - email, profiles and resume',
    'resume - the resume (PDF)',
    'ls [projects|skills] - list projects or skills',
    'cat <file.md|project> - read a section or a project',
    'man <project> - project manual page',
    'kubectl get skills|pods|projects, kubectl describe skill <word>',
    'theme dark|light, accent <colour>, bg on|off, clear',
    'Free text works too, for example "What is your eBPF experience?"',
  ];
  return [
    headingBlock('Commands'),
    listBlock(lines.map((text) => ({ text }))),
    chipsBlock(SUGGESTIONS),
  ];
}

function whoamiBlocks(kb) {
  const blocks = [];
  if (kb.name) blocks.push(textBlock(kb.name));
  const role = kb.role ? `${kb.role.replace(/[.!?]+$/, '')}.` : '';
  const where = kb.location ? `Based in ${kb.location}.` : '';
  const detail = [role, where].filter(Boolean).join(' ');
  if (detail) blocks.push(textBlock(detail));
  blocks.push(linksBlock(kb.contact.map((link) => ({ label: link.label, href: link.href }))));
  return blocks;
}

function contactBlocks(kb) {
  return [linksBlock(kb.contact.map((link) => ({ label: link.label, href: link.href })))];
}

function resumeBlocks() {
  return [linksBlock([{ label: RESUME_LABEL, href: RESUME_HREF }])];
}

function lsBlocks(arg, kb) {
  if (arg === '' || arg === 'projects') return lsProjects(kb);
  if (arg === 'skills') {
    return [tableBlock(['NAME', 'ITEMS'], kb.skillList.map((s) => [s.name, s.items.join(', ')]))];
  }
  return [
    errorBlock(`ls: ${arg}: not a listing. Try ls projects or ls skills.`),
    chipsBlock(['ls projects', 'ls skills']),
  ];
}

function lsProjects(kb) {
  if (!kb.projects.length) return [textBlock(UNAVAILABLE)];
  const items = kb.projects.map((p) => {
    const suffix = p.private ? ' - private' : '';
    return listItem(`${p.title} (${p.date || 'n/a'})${suffix}`, p.link);
  });
  return [listBlock(items)];
}

function catBlocks(arg, kb) {
  if (!arg) return [errorBlock('usage: cat <file.md|project>')];
  const kind = SECTION_FILES.get(arg);
  if (kind) {
    const items = kb.sections[kind];
    if (!items.length) return [errorBlock(`${arg} is empty.`)];
    return [listBlock(items.map((text) => listItem(text)))];
  }
  const project = findProject(arg, kb.projects);
  if (project) return manualBlocks(project);
  return [errorBlock(`cat: ${arg}: No such file or directory`)];
}

function manBlocks(arg, kb) {
  if (!arg) return [errorBlock('usage: man <project>')];
  if (!kb.projects.length) return [textBlock(UNAVAILABLE)];
  const project = findProject(arg, kb.projects);
  if (!project) return [errorBlock(`No manual entry for ${arg}`), chipsBlock(['ls projects'])];
  return manualBlocks(project);
}

/** Manual page for one project: heading, description, details and safe links. */
function manualBlocks(project) {
  const blocks = [headingBlock(project.title)];
  if (project.description) blocks.push(textBlock(project.description));
  if (project.details.length) blocks.push(listBlock(project.details.map((text) => ({ text }))));
  if (project.private) {
    blocks.push(textBlock('Private repository'));
    return blocks;
  }
  const links = [];
  if (project.url) links.push({ label: 'Live site', href: project.url });
  if (project.repo) links.push({ label: 'Source code', href: project.repo });
  if (links.length) blocks.push(linksBlock(links));
  return blocks;
}

/** Finds a project by exact title, title prefix, short name, then all-words substring. */
function findProject(query, projects) {
  const needle = query.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!needle) return null;
  const words = needle.split(' ');
  const tiers = [
    (p) => p.lower === needle,
    (p) => p.lower.startsWith(needle),
    (p) => p.short === needle,
    (p) => p.short.startsWith(needle),
    (p) => words.every((word) => p.lower.includes(word)),
  ];
  for (const matches of tiers) {
    const hit = projects.find(matches);
    if (hit) return hit;
  }
  return null;
}

function kubectlBlocks(args, kb) {
  const [verb, what, ...rest] = args;
  if (verb === 'get') {
    if (what === 'skills') {
      return [tableBlock(['NAME', 'READY', 'ITEMS'], kb.skillList.map((s) => [s.name, '1/1', String(s.items.length)]))];
    }
    if (what === 'pods' || what === 'projects') return projectTable(kb);
    return [errorBlock(what ? `unknown resource "${what}"` : 'usage: kubectl get skills|pods|projects')];
  }
  if (verb === 'describe') {
    if (what === 'skill' && rest.length) return describeSkill(rest.join(' '), kb);
    return [errorBlock('usage: kubectl describe skill <word>')];
  }
  if (verb) return [errorBlock('unknown command. Try one of these:'), chipsBlock(SUGGESTIONS)];
  return [errorBlock('usage: kubectl get|describe ...')];
}

function projectTable(kb) {
  if (!kb.projects.length) return [textBlock(UNAVAILABLE)];
  return [tableBlock(['NAME', 'READY', 'AGE'], kb.projects.map((p) => [p.name, '1/1', p.date || 'n/a']))];
}

function describeSkill(word, kb) {
  const needle = word.toLowerCase();
  const hits = kb.skillList.filter((s) => s.name.toLowerCase().includes(needle)
    || s.items.some((item) => item.toLowerCase().includes(needle)));
  if (!hits.length) return [errorBlock(`No skill matches "${word}".`)];
  return [listBlock(hits.map((s) => ({ text: `${s.name}: ${s.items.join(', ')}` })))];
}

function themeBlocks(arg) {
  if (arg === 'dark' || arg === 'light') return [{ type: 'action', action: 'theme', value: arg }];
  return [errorBlock('usage: theme dark|light')];
}

function accentBlocks(arg) {
  if (ACCENTS.includes(arg)) return [{ type: 'action', action: 'accent', value: arg }];
  return [errorBlock(`usage: accent ${ACCENTS.join('|')}`)];
}

function bgBlocks(arg) {
  if (arg === 'on' || arg === 'off') return [{ type: 'action', action: 'bg', value: arg }];
  return [errorBlock('usage: bg on|off')];
}
