import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath, ensureGitExclude } from './git-resolver.mjs';
import {
  GITHUB_ISSUE_KEY_RE,
  LINEAR_ISSUE_KEY_RE,
  parseIssueKey,
  normalizeIssueKey,
  getIssueKey,
  compareIssueKeys,
  extractIssueKeyReferences,
  issueKeyToWorktreeSlugPrefix
} from './issue-keys.mjs';

export {
  GITHUB_ISSUE_KEY_RE,
  LINEAR_ISSUE_KEY_RE,
  parseIssueKey,
  normalizeIssueKey,
  getIssueKey,
  compareIssueKeys,
  extractIssueKeyReferences,
  issueKeyToWorktreeSlugPrefix
};

export const WAVE_VALUE_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

function tokenizeWaveString(waveStr) {
  const tokens = [];
  const tokenRe = /(\d+)|([a-z]+)|([._-]+)/gi;
  let m;
  while ((m = tokenRe.exec(waveStr)) !== null) {
    if (m[1] !== undefined) {
      tokens.push({ kind: 'num', val: Number.parseInt(m[1], 10) });
    } else if (m[2] !== undefined) {
      tokens.push({ kind: 'str', val: m[2].toLowerCase() });
    } else {
      tokens.push({ kind: 'sep', val: m[3] });
    }
  }
  return tokens;
}

function normalizeWaveInput(raw, paramName) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new TypeError(`CRITICAL: ${paramName} must be a string, finite number, null, or undefined.`);
    }
    return String(raw);
  }
  if (typeof raw !== 'string') {
    throw new TypeError(`CRITICAL: ${paramName} must be a string, finite number, null, or undefined.`);
  }
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

/**
 * Natural ordering comparator for execution waves (`wave:<N>`).
 * Orders numeric segments numerically (`1 < 2 < 2.1 < 2.10 < 10`), alphabetic sub-waves
 * lexicographically (`1 < 1a < 1b < 2`), and places `null` / `undefined` / `""` last.
 *
 * @param {string|number|null|undefined} waveA
 * @param {string|number|null|undefined} waveB
 * @returns {number}
 */
export function compareWaveValues(waveA, waveB) {
  const normA = normalizeWaveInput(waveA, 'waveA');
  const normB = normalizeWaveInput(waveB, 'waveB');
  if (normA === null && normB === null) return 0;
  if (normA === null) return 1;
  if (normB === null) return -1;
  if (normA.toLowerCase() === normB.toLowerCase()) return 0;

  const tokA = tokenizeWaveString(normA);
  const tokB = tokenizeWaveString(normB);
  const len = Math.min(tokA.length, tokB.length);
  for (let i = 0; i < len; i += 1) {
    const a = tokA[i];
    const b = tokB[i];
    if (a.kind === b.kind) {
      if (a.kind === 'num' && a.val !== b.val) {
        return a.val - b.val;
      }
      if (a.kind === 'str' && a.val !== b.val) {
        return a.val < b.val ? -1 : 1;
      }
      continue;
    }
    const rank = { str: 0, sep: 1, num: 2 };
    return (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3);
  }
  return tokA.length - tokB.length;
}

const CACHE_TTL_MS = 60_000;
const SEARCH_CACHE_TTL_MS = 30_000;
const RATE_LIMIT_BACKOFF_MS = 5 * 60_000;
export const DEFAULT_OPEN_ISSUES_LIMIT = 300;
export const DEFAULT_CLOSED_ISSUES_LIMIT = 50;
export const MAX_OPEN_ISSUES_LIMIT = 1000;
export const MAX_CLOSED_ISSUES_LIMIT = 500;
export const DEFAULT_ISSUES_PAGE_SIZE = 50;
export const MAX_ISSUES_PAGE_SIZE = 200;
export const MAX_SEARCH_PAGE_SIZE = 100;
const GRAPHQL_PAGE_SIZE = 100;
const remoteCache = new Map();
const issuesCache = new Map();
const issuesEtagCache = new Map();
const inflightRefresh = new Map();
const searchIssuesCache = new Map();
const inflightSearch = new Map();
let rateLimitedUntilMs = 0;

function buildIssueListArgs(state, limit) {
  return ['issue', 'list', '--state', state, '--json', 'number,title,state,stateReason,labels,url,createdAt,updatedAt,closedAt,milestone', '--limit', String(limit)];
}

/**
 * Lean split GitHub GraphQL query for workspace issues.
 * Fetches `OPEN` and `CLOSED` issues in separate aliased connections with `totalCount` and
 * pagination cursor (`pageInfo`) on `OPEN` so older open issues are never silently truncated
 * by closed history. Intentionally omits nested `subIssues(first: 100)` to keep GraphQL point
 * cost low; `parent { number }` is returned on every node and `assembleIssueHierarchy` builds
 * the `subIssues` tree in memory.
 */
export const GH_GRAPHQL_ISSUES_QUERY = [
  'query($owner: String!, $name: String!, $openFirst: Int!, $closedFirst: Int!) {',
  '  repository(owner: $owner, name: $name) {',
  '    openIssues: issues(states: [OPEN], first: $openFirst, orderBy: {field: UPDATED_AT, direction: DESC}) {',
  '      totalCount',
  '      pageInfo { hasNextPage endCursor }',
  '      nodes {',
  '        number',
  '        title',
  '        state',
  '        stateReason',
  '        url',
  '        createdAt',
  '        updatedAt',
  '        labels(first: 20) { nodes { name } }',
  '        milestone { number title dueOn state url }',
  '        parent { number }',
  '        subIssuesSummary { total completed }',
  '      }',
  '    }',
  '    closedIssues: issues(states: [CLOSED], first: $closedFirst, orderBy: {field: UPDATED_AT, direction: DESC}) {',
  '      totalCount',
  '      pageInfo { hasNextPage endCursor }',
  '      nodes {',
  '        number',
  '        title',
  '        state',
  '        stateReason',
  '        url',
  '        createdAt',
  '        updatedAt',
  '        closedAt',
  '        labels(first: 20) { nodes { name } }',
  '        milestone { number title dueOn state url }',
  '        parent { number }',
  '        subIssuesSummary { total completed }',
  '      }',
  '    }',
  '  }',
  '}'
].join(' ');

/**
 * Follow-up GraphQL pagination query for additional pages of `OPEN` issues beyond the first 100.
 */
export const GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY = [
  'query($owner: String!, $name: String!, $first: Int!, $after: String!) {',
  '  repository(owner: $owner, name: $name) {',
  '    openIssues: issues(states: [OPEN], first: $first, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {',
  '      totalCount',
  '      pageInfo { hasNextPage endCursor }',
  '      nodes {',
  '        number',
  '        title',
  '        state',
  '        stateReason',
  '        url',
  '        createdAt',
  '        updatedAt',
  '        labels(first: 20) { nodes { name } }',
  '        milestone { number title dueOn state url }',
  '        parent { number }',
  '        subIssuesSummary { total completed }',
  '      }',
  '    }',
  '  }',
  '}'
].join(' ');

/**
 * Follow-up GraphQL pagination query for additional pages of `CLOSED` issues on demand ("Load more").
 */
export const GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY = [
  'query($owner: String!, $name: String!, $first: Int!, $after: String!) {',
  '  repository(owner: $owner, name: $name) {',
  '    closedIssues: issues(states: [CLOSED], first: $first, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {',
  '      totalCount',
  '      pageInfo { hasNextPage endCursor }',
  '      nodes {',
  '        number',
  '        title',
  '        state',
  '        stateReason',
  '        url',
  '        createdAt',
  '        updatedAt',
  '        closedAt',
  '        labels(first: 20) { nodes { name } }',
  '        milestone { number title dueOn state url }',
  '        parent { number }',
  '        subIssuesSummary { total completed }',
  '      }',
  '    }',
  '  }',
  '}'
].join(' ');

const GITHUB_RATE_LIMIT_PATTERNS = [
  /\bRATE_LIMITED\b/i,
  /API rate limit (?:already )?exceeded/i,
  /secondary rate limit/i,
  /abuse detection mechanism/i,
  /\bHTTP\s+429\b/i,
  /\bToo Many Requests\b/i,
  /\brate limit exceeded\b/i
];

/**
 * Detects whether a `gh` CLI error, stdout payload, or stderr output indicates a GitHub API
 * primary or secondary rate-limit error (GraphQL `RATE_LIMITED`, HTTP 403/429 rate limit).
 * @param {Error|object|string|null|undefined} err
 * @param {string} [stdout='']
 * @param {string} [stderr='']
 * @returns {boolean}
 */
export function isGitHubRateLimitError(err, stdout = '', stderr = '') {
  if (err !== null && err !== undefined) {
    const isValidErr = typeof err === 'string' || (typeof err === 'object' && !Array.isArray(err));
    if (!isValidErr) {
      throw new TypeError('CRITICAL: err must be an Error, plain object, string, or null/undefined.');
    }
  }
  if (typeof stdout !== 'string') {
    throw new TypeError('CRITICAL: stdout must be a string when provided.');
  }
  if (typeof stderr !== 'string') {
    throw new TypeError('CRITICAL: stderr must be a string when provided.');
  }

  const chunks = [];
  if (typeof err === 'string') {
    chunks.push(err);
  } else if (err && typeof err === 'object') {
    if (typeof err.message === 'string') chunks.push(err.message);
    if (typeof err.stderr === 'string') chunks.push(err.stderr);
    if (typeof err.stdout === 'string') chunks.push(err.stdout);
    if (Buffer.isBuffer(err.stderr)) chunks.push(err.stderr.toString('utf8'));
    if (Buffer.isBuffer(err.stdout)) chunks.push(err.stdout.toString('utf8'));
  }
  if (stdout) chunks.push(stdout);
  if (stderr) chunks.push(stderr);

  const combined = chunks.join('\n');
  if (!combined) return false;
  return GITHUB_RATE_LIMIT_PATTERNS.some((re) => re.test(combined));
}

/**
 * Parses `gh api -i` output containing HTTP status line, headers, and body.
 * Returns `{ status: null, headers: {}, etag: null, body: rawOut }` when `rawOut` does not begin
 * with an HTTP status line (e.g. raw JSON from tests or non-`-i` commands).
 * @param {string} rawOut
 * @returns {{ status: number|null, headers: Record<string, string>, etag: string|null, body: string }}
 */
export function parseHttpHeadersAndBody(rawOut) {
  if (typeof rawOut !== 'string') {
    throw new TypeError('CRITICAL: rawOut must be a string.');
  }
  const trimmedStart = rawOut.replace(/^\uFEFF/, '');
  if (!/^HTTP\/\d(?:\.\d)?\s+\d{3}\b/i.test(trimmedStart)) {
    return { status: null, headers: {}, etag: null, body: rawOut };
  }
  const sepMatch = trimmedStart.match(/\r?\n\r?\n/);
  const headerBlock = sepMatch ? trimmedStart.slice(0, sepMatch.index) : trimmedStart;
  const body = sepMatch ? trimmedStart.slice(sepMatch.index + sepMatch[0].length) : '';
  const lines = headerBlock.split(/\r?\n/);
  const statusMatch = lines[0].match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/i);
  const status = statusMatch ? Number.parseInt(statusMatch[1], 10) : null;
  const headers = {};
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (key) headers[key] = val;
  }
  return {
    status,
    headers,
    etag: headers.etag || null,
    body
  };
}

function resolveFetchLimits(options = {}) {
  let openLimit = DEFAULT_OPEN_ISSUES_LIMIT;
  if (options.openLimit !== undefined) {
    if (typeof options.openLimit !== 'number' || !Number.isInteger(options.openLimit) || options.openLimit <= 0 || options.openLimit > MAX_OPEN_ISSUES_LIMIT) {
      throw new TypeError(`CRITICAL: options.openLimit must be a positive integer <= ${MAX_OPEN_ISSUES_LIMIT} when provided.`);
    }
    openLimit = options.openLimit;
  }
  let closedLimit = DEFAULT_CLOSED_ISSUES_LIMIT;
  if (options.closedLimit !== undefined) {
    if (typeof options.closedLimit !== 'number' || !Number.isInteger(options.closedLimit) || options.closedLimit < 0 || options.closedLimit > MAX_CLOSED_ISSUES_LIMIT) {
      throw new TypeError(`CRITICAL: options.closedLimit must be a non-negative integer <= ${MAX_CLOSED_ISSUES_LIMIT} when provided.`);
    }
    closedLimit = options.closedLimit;
  }
  return { openLimit, closedLimit };
}

function applyGraphqlOrderClause(queryStr, orderBy = null) {
  if (orderBy === 'oldest') {
    return queryStr
      .replace(
        'openIssues: issues(states: [OPEN], first: $openFirst, orderBy: {field: UPDATED_AT, direction: DESC})',
        'openIssues: issues(states: [OPEN], first: $openFirst, orderBy: {field: CREATED_AT, direction: ASC})'
      )
      .replace(
        'openIssues: issues(states: [OPEN], first: $first, after: $after, orderBy: {field: UPDATED_AT, direction: DESC})',
        'openIssues: issues(states: [OPEN], first: $first, after: $after, orderBy: {field: CREATED_AT, direction: ASC})'
      );
  }
  if (orderBy === 'newest') {
    return queryStr
      .replace(
        'openIssues: issues(states: [OPEN], first: $openFirst, orderBy: {field: UPDATED_AT, direction: DESC})',
        'openIssues: issues(states: [OPEN], first: $openFirst, orderBy: {field: CREATED_AT, direction: DESC})'
      )
      .replace(
        'openIssues: issues(states: [OPEN], first: $first, after: $after, orderBy: {field: UPDATED_AT, direction: DESC})',
        'openIssues: issues(states: [OPEN], first: $first, after: $after, orderBy: {field: CREATED_AT, direction: DESC})'
      );
  }
  return queryStr;
}

function buildGraphqlIssuesArgs(remoteInfo, openFirst = GRAPHQL_PAGE_SIZE, closedFirst = DEFAULT_CLOSED_ISSUES_LIMIT, orderBy = null) {
  return [
    'api',
    'graphql',
    '-F',
    `owner=${remoteInfo.owner}`,
    '-F',
    `name=${remoteInfo.repo}`,
    '-F',
    `openFirst=${openFirst}`,
    '-F',
    `closedFirst=${closedFirst}`,
    '-f',
    `query=${applyGraphqlOrderClause(GH_GRAPHQL_ISSUES_QUERY, orderBy)}`
  ];
}

function buildGraphqlOpenIssuesPageArgs(remoteInfo, first, after, orderBy = null) {
  return [
    'api',
    'graphql',
    '-F',
    `owner=${remoteInfo.owner}`,
    '-F',
    `name=${remoteInfo.repo}`,
    '-F',
    `first=${first}`,
    '-f',
    `after=${after}`,
    '-f',
    `query=${applyGraphqlOrderClause(GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY, orderBy)}`
  ];
}

function buildGraphqlClosedIssuesPageArgs(remoteInfo, first, after, orderBy = null) {
  return [
    'api',
    'graphql',
    '-F',
    `owner=${remoteInfo.owner}`,
    '-F',
    `name=${remoteInfo.repo}`,
    '-F',
    `first=${first}`,
    '-f',
    `after=${after}`,
    '-f',
    `query=${applyGraphqlOrderClause(GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY, orderBy)}`
  ];
}

function buildRestIssuesEtagProbeArgs(remoteInfo, etag = null) {
  const args = ['api', '-i'];
  if (etag) {
    args.push('-H', `If-None-Match: ${etag}`);
  }
  args.push(`repos/${remoteInfo.owner}/${remoteInfo.repo}/issues?state=all&per_page=1&sort=updated&direction=desc`);
  return args;
}

export const GITHUB_ISSUE_STATE_REASONS = Object.freeze(['COMPLETED', 'NOT_PLANNED', 'REOPENED']);

/**
 * Normalizes a GitHub issue `stateReason` / `state_reason` value (`completed`, `not_planned`,
 * `not planned`, `reopened`, case-insensitive) into canonical uppercase `'COMPLETED' | 'NOT_PLANNED' | 'REOPENED'`,
 * returning `null` for null/undefined/empty or unrecognized values.
 * @param {string|null|undefined} rawReason
 * @returns {'COMPLETED'|'NOT_PLANNED'|'REOPENED'|null}
 */
export function normalizeIssueStateReason(rawReason) {
  if (rawReason === null || rawReason === undefined || rawReason === '') return null;
  if (typeof rawReason !== 'string') {
    throw new TypeError('CRITICAL: stateReason must be a string, null, or undefined.');
  }
  const clean = rawReason.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!clean) return null;
  return GITHUB_ISSUE_STATE_REASONS.includes(clean)
    ? /** @type {'COMPLETED'|'NOT_PLANNED'|'REOPENED'} */ (clean)
    : null;
}

function buildRestIssuePatchStateArgs(remoteInfo, issueNumber, nextState, stateReason = null) {
  const restState = nextState === 'CLOSED' ? 'closed' : 'open';
  const args = [
    'api',
    '-X',
    'PATCH',
    `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}`,
    '-f',
    `state=${restState}`
  ];
  const normalizedReason = normalizeIssueStateReason(stateReason);
  if (normalizedReason) {
    args.push('-f', `state_reason=${normalizedReason.toLowerCase()}`);
  }
  return args;
}

function buildRestIssueCommentArgs(remoteInfo, issueNumber, comment) {
  return [
    'api',
    '-X',
    'POST',
    `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}/comments`,
    '-f',
    `body=${comment}`
  ];
}

function recordRateLimitBackoff(nowMs = Date.now()) {
  rateLimitedUntilMs = Math.max(rateLimitedUntilMs, nowMs + RATE_LIMIT_BACKOFF_MS);
}

function isRateLimitBackoffActive(nowMs = Date.now()) {
  return rateLimitedUntilMs > 0 && nowMs < rateLimitedUntilMs;
}

/**
 * Normalizes a raw GitHub milestone object (from GraphQL `milestone { number title dueOn state url }`,
 * REST `/search/issues` `milestone { number title due_on state html_url }`, `gh issue list --json milestone`,
 * or persisted `.solony/issues.json`) into the shared Solony milestone shape:
 * `{ id, name, sortOrder: null, targetDate, source: 'github', url, number?, state? }`.
 * Returns `null` when `rawMilestone` is `null` or `undefined`.
 *
 * @param {unknown} rawMilestone
 * @returns {{ id: string, name: string, sortOrder: null, targetDate: string|null, source: 'github', url: string|null, number?: number, state?: string }|null}
 */
export function normalizeGitHubMilestone(rawMilestone) {
  if (rawMilestone === null || rawMilestone === undefined) {
    return null;
  }
  if (typeof rawMilestone !== 'object' || Array.isArray(rawMilestone)) {
    throw new TypeError('CRITICAL: rawMilestone must be a plain object, null, or undefined.');
  }
  const rawName = rawMilestone.title !== undefined ? rawMilestone.title : rawMilestone.name;
  if (typeof rawName !== 'string' || !rawName.trim()) {
    throw new TypeError('CRITICAL: rawMilestone.title (or name) must be a non-empty string.');
  }
  const name = rawName.trim();

  let number = null;
  if (typeof rawMilestone.number === 'number' && Number.isInteger(rawMilestone.number) && rawMilestone.number > 0) {
    number = rawMilestone.number;
  } else if (typeof rawMilestone.number === 'string' && /^[1-9]\d*$/.test(rawMilestone.number.trim())) {
    number = Number.parseInt(rawMilestone.number.trim(), 10);
  }

  let id;
  if (typeof rawMilestone.id === 'string' && rawMilestone.id.trim()) {
    id = rawMilestone.id.trim();
  } else if (number !== null) {
    id = `gh-milestone-${number}`;
  } else {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'milestone';
    id = `gh-milestone-${slug}`;
  }

  const rawDue = rawMilestone.dueOn !== undefined
    ? rawMilestone.dueOn
    : (rawMilestone.due_on !== undefined ? rawMilestone.due_on : rawMilestone.targetDate);
  let targetDate = null;
  if (typeof rawDue === 'string' && rawDue.trim()) {
    const trimmedDue = rawDue.trim();
    const isoDateMatch = trimmedDue.match(/^(\d{4}-\d{2}-\d{2})/);
    targetDate = isoDateMatch ? isoDateMatch[1] : trimmedDue;
  }

  const rawUrl = rawMilestone.html_url !== undefined ? rawMilestone.html_url : rawMilestone.url;
  const url = (typeof rawUrl === 'string' && rawUrl.trim()) ? rawUrl.trim() : null;

  const rawState = typeof rawMilestone.state === 'string' && rawMilestone.state.trim()
    ? rawMilestone.state.trim().toUpperCase()
    : null;
  const state = (rawState === 'OPEN' || rawState === 'CLOSED') ? rawState : null;

  return {
    id,
    name,
    sortOrder: null,
    targetDate,
    source: 'github',
    url,
    ...(number !== null ? { number } : {}),
    ...(state ? { state } : {})
  };
}

function normalizeGraphQlIssueNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
  const labels = Array.isArray(node.labels?.nodes)
    ? node.labels.nodes
    : (Array.isArray(node.labels) ? node.labels : []);
  const subIssueNodes = Array.isArray(node.subIssues?.nodes)
    ? node.subIssues.nodes.map(normalizeGraphQlIssueNode)
    : (Array.isArray(node.subIssues) ? node.subIssues.map(normalizeGraphQlIssueNode) : []);
  const parentIssueNumber = node.parentIssueNumber !== undefined
    ? node.parentIssueNumber
    : (node.parent?.number ?? null);

  const createdAtRaw = node.createdAt ?? node.created_at ?? null;
  const createdAt = typeof createdAtRaw === 'string' && createdAtRaw.trim() ? createdAtRaw.trim() : null;
  const updatedAtRaw = node.updatedAt ?? node.updated_at ?? null;
  const updatedAt = typeof updatedAtRaw === 'string' && updatedAtRaw.trim() ? updatedAtRaw.trim() : null;
  const closedAtRaw = node.closedAt ?? node.closed_at ?? null;
  const closedAt = typeof closedAtRaw === 'string' && closedAtRaw.trim() ? closedAtRaw.trim() : null;

  let milestone = null;
  if (node.milestone && typeof node.milestone === 'object' && !Array.isArray(node.milestone)) {
    try {
      milestone = normalizeGitHubMilestone(node.milestone);
    } catch {
      milestone = null;
    }
  }

  return {
    number: node.number,
    title: node.title,
    state: node.state,
    stateReason: normalizeIssueStateReason(node.stateReason ?? node.state_reason),
    url: node.url,
    createdAt,
    updatedAt,
    closedAt,
    labels,
    parentIssueNumber,
    subIssues: subIssueNodes,
    ...(milestone ? { milestone } : {}),
    ...(node.subIssuesSummary ? { subIssuesSummary: node.subIssuesSummary } : {})
  };
}

/**
 * Parses raw `gh` stdout from split GraphQL (`openIssues` / `closedIssues`), legacy GraphQL
 * (`issues`), or `gh issue list --json ...` into normalized issues plus `totalCount` and
 * `pageInfo` pagination metadata.
 * Returns `null` when `rawOut` is empty, malformed, or a GraphQL error without issue nodes.
 * @param {string} rawOut
 * @returns {{ issues: Array<object>, openTotalCount: number|null, closedTotalCount: number|null, openPageInfo: { hasNextPage: boolean, endCursor: string|null }|null }|null}
 */
export function parseGitHubIssuesGraphQlPage(rawOut) {
  if (typeof rawOut !== 'string') {
    throw new TypeError('CRITICAL: rawOut must be a string.');
  }
  if (!rawOut.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawOut);
  } catch {
    return null;
  }
  if (Array.isArray(parsed)) {
    return {
      issues: parsed,
      openTotalCount: null,
      closedTotalCount: null,
      openPageInfo: null
    };
  }
  if (parsed && typeof parsed === 'object') {
    const repo = parsed.data?.repository;
    if (!repo || typeof repo !== 'object') return null;

    const hasOpen = Array.isArray(repo.openIssues?.nodes);
    const hasClosed = Array.isArray(repo.closedIssues?.nodes);
    if (hasOpen || hasClosed) {
      const byNum = new Map();
      const extra = [];
      const addNodes = (rawNodes) => {
        for (const node of rawNodes) {
          const norm = normalizeGraphQlIssueNode(node);
          if (norm && typeof norm.number === 'number') {
            if (!byNum.has(norm.number)) byNum.set(norm.number, norm);
          } else if (norm) {
            extra.push(norm);
          }
        }
      };
      if (hasOpen) addNodes(repo.openIssues.nodes);
      if (hasClosed) addNodes(repo.closedIssues.nodes);

      const rawOpenTotal = repo.openIssues?.totalCount;
      const openTotalCount = (typeof rawOpenTotal === 'number' && Number.isInteger(rawOpenTotal) && rawOpenTotal >= 0)
        ? rawOpenTotal
        : null;
      const rawClosedTotal = repo.closedIssues?.totalCount;
      const closedTotalCount = (typeof rawClosedTotal === 'number' && Number.isInteger(rawClosedTotal) && rawClosedTotal >= 0)
        ? rawClosedTotal
        : null;
      const rawPageInfo = repo.openIssues?.pageInfo;
      const openPageInfo = (rawPageInfo && typeof rawPageInfo === 'object')
        ? {
            hasNextPage: Boolean(rawPageInfo.hasNextPage),
            endCursor: typeof rawPageInfo.endCursor === 'string' && rawPageInfo.endCursor.trim()
              ? rawPageInfo.endCursor
              : null
          }
        : null;
      const rawClosedPageInfo = repo.closedIssues?.pageInfo;
      const closedPageInfo = (rawClosedPageInfo && typeof rawClosedPageInfo === 'object')
        ? {
            hasNextPage: Boolean(rawClosedPageInfo.hasNextPage),
            endCursor: typeof rawClosedPageInfo.endCursor === 'string' && rawClosedPageInfo.endCursor.trim()
              ? rawClosedPageInfo.endCursor
              : null
          }
        : null;

      return {
        issues: [...byNum.values(), ...extra],
        openTotalCount,
        closedTotalCount,
        openPageInfo,
        closedPageInfo
      };
    }

    const legacyNodes = repo.issues?.nodes;
    if (Array.isArray(legacyNodes)) {
      return {
        issues: legacyNodes.map(normalizeGraphQlIssueNode),
        openTotalCount: null,
        closedTotalCount: null,
        openPageInfo: null
      };
    }
  }
  return null;
}

/**
 * Parses raw `gh` stdout from either `gh api graphql` or `gh issue list --json ...`.
 * Returns `null` when `rawOut` is empty, malformed, or a GraphQL error without issue nodes.
 * @param {string} rawOut
 * @returns {Array<object>|null}
 */
export function parseGitHubIssuesPayload(rawOut) {
  const page = parseGitHubIssuesGraphQlPage(rawOut);
  return page ? page.issues : null;
}

/**
 * Assembles a cycle-safe parent/child `subIssues` hierarchy and `subIssuesSummary` rollups
 * across a list of categorized or raw GitHub issues.
 * @param {Array<object>} issues
 * @returns {Array<object>}
 */
export function assembleIssueHierarchy(issues) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  const byKey = new Map();
  const byNumber = new Map();
  for (let i = 0; i < issues.length; i += 1) {
    const item = issues[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new TypeError(`CRITICAL: issues[${i}] must be a non-null plain object.`);
    }
    const cat = categorizeIssue(item);
    byKey.set(cat.key, cat);
    if (cat.key.startsWith('#') && Number.isInteger(cat.number) && cat.number > 0) {
      byNumber.set(cat.number, cat.key);
    }
  }

  const childrenMap = new Map();
  const registerChild = (parentKey, childObj) => {
    if (typeof parentKey !== 'string' || !parentKey || !childObj || childObj.key === parentKey) return;
    if (!childrenMap.has(parentKey)) childrenMap.set(parentKey, new Map());
    const childMap = childrenMap.get(parentKey);
    const parentParsed = parseIssueKey(parentKey);
    const parentNum = parentParsed && parentParsed.provider === 'github' ? parentParsed.number : null;
    const normalizedChild = (childObj.parentIssueKey === parentKey && (parentNum === null || childObj.parentIssueNumber === parentNum))
      ? childObj
      : {
          ...childObj,
          ...(parentNum !== null ? { parentIssueNumber: parentNum } : {}),
          parentIssueKey: parentKey
        };
    childMap.set(normalizedChild.key, normalizedChild);
    const topEntry = byKey.get(normalizedChild.key);
    if (topEntry && !topEntry.parentIssueKey && !topEntry.parentIssueNumber) {
      byKey.set(normalizedChild.key, {
        ...topEntry,
        ...(parentNum !== null ? { parentIssueNumber: parentNum } : {}),
        parentIssueKey: parentKey
      });
    }
  };

  for (const issue of byKey.values()) {
    const resolvedParentKey = (typeof issue.parentIssueKey === 'string' && byKey.has(issue.parentIssueKey))
      ? issue.parentIssueKey
      : (Number.isInteger(issue.parentIssueNumber) && issue.parentIssueNumber > 0 && byNumber.has(issue.parentIssueNumber)
          ? byNumber.get(issue.parentIssueNumber)
          : null);
    if (resolvedParentKey) {
      registerChild(resolvedParentKey, issue);
    }
    if (Array.isArray(issue.subIssues)) {
      for (const sub of issue.subIssues) {
        registerChild(issue.key, sub);
      }
    }
  }

  const buildSubTree = (parentKey, depth, visited) => {
    if (depth >= MAX_SUBISSUE_DEPTH) return [];
    const childMap = childrenMap.get(parentKey);
    if (!childMap || childMap.size === 0) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(parentKey);

    const parentParsed = parseIssueKey(parentKey);
    const parentNum = parentParsed && parentParsed.provider === 'github' ? parentParsed.number : null;

    const children = [];
    const sortedKeys = Array.from(childMap.keys()).sort(compareIssueKeys);
    for (const childKey of sortedKeys) {
      if (nextVisited.has(childKey)) continue;
      const baseChild = byKey.get(childKey) || childMap.get(childKey);
      const nestedSubs = buildSubTree(childKey, depth + 1, nextVisited);
      const subIssuesSummary = nestedSubs.length > 0
        ? {
            total: nestedSubs.length,
            completed: nestedSubs.filter((s) => s.state === 'CLOSED').length,
            percent: Math.round((nestedSubs.filter((s) => s.state === 'CLOSED').length / nestedSubs.length) * 100)
          }
        : baseChild.subIssuesSummary;
      children.push({
        ...baseChild,
        parentIssueNumber: baseChild.parentIssueNumber || parentNum,
        parentIssueKey: baseChild.parentIssueKey || parentKey,
        subIssues: nestedSubs,
        subIssuesSummary
      });
    }
    return children;
  };

  const assembled = [];
  for (const issue of byKey.values()) {
    const subIssues = buildSubTree(issue.key, 0, new Set());
    const subIssuesSummary = subIssues.length > 0
      ? {
          total: subIssues.length,
          completed: subIssues.filter((s) => s.state === 'CLOSED').length,
          percent: Math.round((subIssues.filter((s) => s.state === 'CLOSED').length / subIssues.length) * 100)
        }
      : issue.subIssuesSummary;
    assembled.push({
      ...issue,
      subIssues,
      subIssuesSummary
    });
  }
  return assembled.sort((a, b) => compareIssueKeys(a.key, b.key));
}

export function clearGitHubIssuesCache() {
  remoteCache.clear();
  issuesCache.clear();
  issuesEtagCache.clear();
  inflightRefresh.clear();
  searchIssuesCache.clear();
  inflightSearch.clear();
  rateLimitedUntilMs = 0;
}

/**
 * Invalidates cached `/search/issues` entries for a specific workspace root (e.g. after closing/updating an issue).
 * @param {string} canonicalRoot
 * @returns {number} Number of cached search entries evicted.
 */
export function invalidateGitHubIssuesSearchCache(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const prefix = `${normalizePath(canonicalRoot)}::`;
  let removed = 0;
  for (const key of Array.from(searchIssuesCache.keys())) {
    if (key.startsWith(prefix)) {
      searchIssuesCache.delete(key);
      removed += 1;
    }
  }
  return removed;
}

/**
 * Reports whether an in-memory GitHub issue list (fresh or stale) exists for a workspace, i.e.
 * whether {@link fetchGitHubIssues} can answer without a cold `gh` call.
 * @param {string} canonicalRoot
 * @returns {boolean}
 */
export function hasCachedGitHubIssues(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  return issuesCache.has(normalizePath(canonicalRoot));
}

function buildIssuesMeta(issuesList, openTotalCount = null, closedTotalCount = null) {
  const list = Array.isArray(issuesList) ? issuesList : [];
  let loadedOpenCount = 0;
  let loadedClosedCount = 0;
  for (const iss of list) {
    if (!iss || typeof iss !== 'object') continue;
    if (String(iss.state || 'OPEN').toUpperCase() === 'CLOSED') loadedClosedCount += 1;
    else loadedOpenCount += 1;
  }
  const openCount = (typeof openTotalCount === 'number' && Number.isInteger(openTotalCount) && openTotalCount >= 0)
    ? Math.max(openTotalCount, loadedOpenCount)
    : loadedOpenCount;
  const closedCount = (typeof closedTotalCount === 'number' && Number.isInteger(closedTotalCount) && closedTotalCount >= 0)
    ? Math.max(closedTotalCount, loadedClosedCount)
    : loadedClosedCount;
  return {
    openCount,
    closedCount,
    loadedOpenCount,
    loadedClosedCount,
    openTruncated: openCount > loadedOpenCount,
    closedTruncated: closedCount > loadedClosedCount
  };
}

/**
 * Computes a deterministic, lightweight version fingerprint for a GitHub issues list and its metadata.
 * Used by `/api/state` so the 3-second poll can transmit a ~20-byte version token instead of
 * hundreds/thousands of issue objects, allowing the UI to re-fetch `/api/github-issues` only on changes.
 * @param {Array<object>} issues
 * @param {object|null} [meta=null]
 * @returns {string}
 */
export function computeIssuesVersion(issues, meta = null) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (meta !== null && meta !== undefined && (typeof meta !== 'object' || Array.isArray(meta))) {
    throw new TypeError('CRITICAL: meta must be a plain object, null, or undefined.');
  }
  const hasher = createHash('sha1');
  if (meta) {
    hasher.update(`m:${meta.openCount ?? ''}:${meta.closedCount ?? ''}:${meta.openTruncated ? 1 : 0}:${meta.closedTruncated ? 1 : 0}\n`);
  }
  for (const iss of issues) {
    if (!iss || typeof iss !== 'object') continue;
    const labelStr = Array.isArray(iss.labels)
      ? iss.labels.map((l) => (typeof l === 'string' ? l : (l && typeof l.name === 'string' ? l.name : ''))).join(',')
      : '';
    const subLen = Array.isArray(iss.subIssues) ? iss.subIssues.length : 0;
    const msSig = iss.milestone && typeof iss.milestone === 'object'
      ? `|ms:${iss.milestone.id ?? ''}:${iss.milestone.name ?? ''}:${iss.milestone.targetDate ?? ''}`
      : '';
    hasher.update(`${iss.number ?? ''}|${iss.state ?? ''}|${iss.stateReason ?? ''}|${iss.title ?? ''}|${labelStr}|${iss.parentIssueNumber ?? ''}|${subLen}${msSig}\n`);
  }
  return `v1:${issues.length}:${hasher.digest('hex').slice(0, 12)}`;
}

/**
 * Returns the cached GitHub issues version token for a workspace, or `null` when not cached yet.
 * @param {string} canonicalRoot
 * @returns {string|null}
 */
export function getGitHubIssuesVersion(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const cached = issuesCache.get(normalizePath(canonicalRoot));
  if (!cached) return null;
  if (typeof cached.version === 'string' && cached.version) return cached.version;
  cached.version = computeIssuesVersion(Array.isArray(cached.value) ? cached.value : [], cached.meta || null);
  return cached.version;
}

const ISSUES_CURSOR_RE = /^o:(\d+)$/;

/**
 * Slices a workspace's GitHub issue list into deterministic pages for `open`, `closed`, or `all`
 * sections while preserving parent/child `subIssues` hierarchy and remote truncation totals.
 * Supports either 1-based `page` or opaque `cursor` (`o:<offset>`) pagination, as well as
 * `upToPage: true` (cumulative `0..page*pageSize` slice for smooth UI refreshes).
 *
 * @param {Array<object>} issues
 * @param {{
 *   section?: 'open' | 'closed' | 'completed' | 'all',
 *   page?: number,
 *   openPage?: number,
 *   closedPage?: number,
 *   pageSize?: number,
 *   cursor?: string | null,
 *   upToPage?: boolean,
 *   sort?: 'default' | 'wave',
 *   meta?: object | null,
 *   version?: string | null
 * }} [options={}]
 * @returns {object}
 */
export function paginateGitHubIssues(issues, options = {}) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  let section = 'all';
  if (options.section !== undefined && options.section !== null && options.section !== '') {
    if (typeof options.section !== 'string') {
      throw new TypeError("CRITICAL: options.section must be one of: 'open', 'closed', 'completed', 'all'.");
    }
    const normSec = options.section.trim().toLowerCase();
    if (normSec === 'completed') section = 'closed';
    else if (normSec === 'open' || normSec === 'closed' || normSec === 'all') section = normSec;
    else throw new TypeError("CRITICAL: options.section must be one of: 'open', 'closed', 'completed', 'all'.");
  }

  const parsePositiveInt = (val, name, fallback, maxVal = Infinity) => {
    if (val === undefined || val === null || val === '') return fallback;
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > maxVal) {
      throw new TypeError(`CRITICAL: options.${name} must be a positive integer${Number.isFinite(maxVal) ? ` <= ${maxVal}` : ''}.`);
    }
    return val;
  };

  const page = parsePositiveInt(options.page, 'page', 1);
  const openPage = parsePositiveInt(options.openPage, 'openPage', page);
  const closedPage = parsePositiveInt(options.closedPage, 'closedPage', page);
  const pageSize = parsePositiveInt(options.pageSize, 'pageSize', DEFAULT_ISSUES_PAGE_SIZE, MAX_ISSUES_PAGE_SIZE);

  let cursorOffset = null;
  if (options.cursor !== undefined && options.cursor !== null && options.cursor !== '') {
    if (typeof options.cursor !== 'string') {
      throw new TypeError("CRITICAL: options.cursor must be a valid cursor string (e.g. 'o:50').");
    }
    const m = options.cursor.trim().match(ISSUES_CURSOR_RE);
    if (!m) {
      throw new TypeError("CRITICAL: options.cursor must be a valid cursor string (e.g. 'o:50').");
    }
    cursorOffset = Number.parseInt(m[1], 10);
  }

  if (options.upToPage !== undefined && typeof options.upToPage !== 'boolean') {
    throw new TypeError('CRITICAL: options.upToPage must be a boolean when provided.');
  }
  const upToPage = Boolean(options.upToPage);

  let sortMode = 'default';
  if (options.sort !== undefined && options.sort !== null && options.sort !== '') {
    if (options.sort !== 'default' && options.sort !== 'wave') {
      throw new TypeError("CRITICAL: options.sort must be 'default' or 'wave' when provided.");
    }
    sortMode = options.sort;
  }

  const hasExplicitGroupOrOrder =
    (options.groupBy !== undefined && options.groupBy !== null && options.groupBy !== '') ||
    (options.orderBy !== undefined && options.orderBy !== null && options.orderBy !== '');
  const groupBy = hasExplicitGroupOrOrder
    ? validateIssueGroupByOption(options.groupBy, sortMode === 'wave' ? 'wave' : DEFAULT_ISSUE_GROUP_BY)
    : null;
  const orderBy = hasExplicitGroupOrOrder
    ? validateIssueOrderByOption(options.orderBy, DEFAULT_ISSUE_ORDER_BY)
    : null;
  if (options.nowMs !== undefined && (typeof options.nowMs !== 'number' || !Number.isFinite(options.nowMs))) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }

  if (options.meta !== undefined && options.meta !== null && (typeof options.meta !== 'object' || Array.isArray(options.meta))) {
    throw new TypeError('CRITICAL: options.meta must be a plain object, null, or undefined.');
  }
  const meta = options.meta || buildIssuesMeta(issues);
  const version = (typeof options.version === 'string' && options.version.trim())
    ? options.version.trim()
    : computeIssuesVersion(issues, meta);

  const validIssues = issues.filter((i) => i && typeof i === 'object' && !Array.isArray(i));
  const allNumbersSet = new Set(validIssues.map((i) => Number(i.number)).filter((n) => Number.isInteger(n) && n > 0));
  let topLevel = validIssues.filter((i) => {
    const parentNum = Number(i.parentIssueNumber);
    return !(Number.isInteger(parentNum) && parentNum > 0 && allNumbersSet.has(parentNum));
  });
  if (hasExplicitGroupOrOrder) {
    topLevel = sortIssuesByGroupAndOrder(topLevel, {
      groupBy,
      orderBy,
      ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {})
    });
  } else if (sortMode === 'wave') {
    topLevel = sortIssuesByWave(topLevel);
  }

  const openList = topLevel.filter((i) => String(i.state || 'OPEN').toUpperCase() !== 'CLOSED');
  const closedList = topLevel
    .filter((i) => String(i.state || 'OPEN').toUpperCase() === 'CLOSED')
    .sort(compareClosedIssuesDesc);

  const buildSectionSlice = (secName, list, secPage, useCursorOffset) => {
    const loadedCount = list.length;
    const isRemoteTruncated = secName === 'open' ? Boolean(meta.openTruncated) : Boolean(meta.closedTruncated);
    const metaTotal = secName === 'open' ? meta.openCount : meta.closedCount;
    const totalCount = (isRemoteTruncated && Number.isInteger(metaTotal))
      ? Math.max(metaTotal, loadedCount)
      : loadedCount;

    const start = useCursorOffset !== null
      ? useCursorOffset
      : (upToPage ? 0 : (secPage - 1) * pageSize);
    const end = useCursorOffset !== null
      ? (useCursorOffset + pageSize)
      : (secPage * pageSize);

    const items = list.slice(start, end);
    const consumedEnd = Math.min(end, loadedCount);
    const hasMoreCached = end < loadedCount;
    const hasMoreRemote = isRemoteTruncated && end >= loadedCount;
    const hasMore = hasMoreCached || hasMoreRemote;
    const nextPage = hasMore ? (Math.floor(consumedEnd / pageSize) + 1) : null;
    const nextCursor = hasMore ? `o:${consumedEnd}` : null;

    return {
      section: secName,
      items,
      page: useCursorOffset !== null ? (Math.floor(useCursorOffset / pageSize) + 1) : secPage,
      pageSize,
      offset: start,
      shownCount: consumedEnd,
      loadedCount,
      totalCount,
      hasMore,
      hasMoreRemote,
      nextPage,
      nextCursor
    };
  };

  if (section === 'open') {
    return {
      ...buildSectionSlice('open', openList, page, cursorOffset),
      meta,
      version
    };
  }
  if (section === 'closed') {
    return {
      ...buildSectionSlice('closed', closedList, page, cursorOffset),
      meta,
      version
    };
  }

  const openSlice = buildSectionSlice('open', openList, openPage, null);
  const closedSlice = buildSectionSlice('closed', closedList, closedPage, null);
  return {
    section: 'all',
    open: openSlice,
    closed: closedSlice,
    issues: [...openSlice.items, ...closedSlice.items],
    meta,
    version
  };
}

/**
 * Fetches an additional remote GitHub GraphQL page for `open` or `closed` issues when the user
 * paginates past the currently cached window and GitHub reports `hasNextPage: true`.
 * Appends new issues into `issuesCache` and `.solony/issues.json` and updates cached `meta` & `version`.
 *
 * @param {string} canonicalRoot
 * @param {{ section: 'open' | 'closed', count?: number, remoteInfo?: object|null, execFileFn?: Function }} options
 * @returns {Promise<{ fetchedCount: number, issues: Array<object>, meta: object, version: string, hasNextPage: boolean }>}
 */
export async function fetchMoreGitHubIssuesAsync(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object.');
  }
  const section = typeof options.section === 'string' ? options.section.trim().toLowerCase() : '';
  if (section !== 'open' && section !== 'closed') {
    throw new TypeError("CRITICAL: options.section must be 'open' or 'closed'.");
  }
  const count = options.count !== undefined ? options.count : GRAPHQL_PAGE_SIZE;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > GRAPHQL_PAGE_SIZE) {
    throw new TypeError(`CRITICAL: options.count must be a positive integer <= ${GRAPHQL_PAGE_SIZE}.`);
  }
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const cached = issuesCache.get(root);
  if (!cached || !Array.isArray(cached.value)) {
    const list = fetchGitHubIssues(root, { remoteInfo: options.remoteInfo || null });
    const meta = getGitHubIssuesMeta(root) || buildIssuesMeta(list);
    const version = getGitHubIssuesVersion(root) || computeIssuesVersion(list, meta);
    return { fetchedCount: 0, issues: list, meta, version, hasNextPage: false };
  }

  const pageInfo = section === 'open' ? cached.openPageInfo : cached.closedPageInfo;
  if (!pageInfo || !pageInfo.hasNextPage || !pageInfo.endCursor || isRateLimitBackoffActive()) {
    const meta = cached.meta || buildIssuesMeta(cached.value);
    const version = cached.version || computeIssuesVersion(cached.value, meta);
    return { fetchedCount: 0, issues: cached.value, meta, version, hasNextPage: Boolean(pageInfo?.hasNextPage) };
  }

  let remoteInfo = options.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }
  if (!remoteInfo || !remoteInfo.owner || !remoteInfo.repo) {
    const meta = cached.meta || buildIssuesMeta(cached.value);
    const version = cached.version || computeIssuesVersion(cached.value, meta);
    return { fetchedCount: 0, issues: cached.value, meta, version, hasNextPage: false };
  }

  const runner = options.execFileFn || execFile;
  const fetchOrderBy = options.orderBy !== undefined && options.orderBy !== null && options.orderBy !== ''
    ? validateIssueOrderByOption(options.orderBy, DEFAULT_ISSUE_ORDER_BY)
    : null;
  const args = section === 'open'
    ? buildGraphqlOpenIssuesPageArgs(remoteInfo, count, pageInfo.endCursor, fetchOrderBy)
    : buildGraphqlClosedIssuesPageArgs(remoteInfo, count, pageInfo.endCursor, fetchOrderBy);
  const step = await runGhStepAsync(runner, root, args, 5000);
  if (step.rateLimited || step.err) {
    const meta = cached.meta || buildIssuesMeta(cached.value);
    const version = cached.version || computeIssuesVersion(cached.value, meta);
    return { fetchedCount: 0, issues: cached.value, meta, version, hasNextPage: Boolean(pageInfo.hasNextPage) };
  }

  const parsed = parseGitHubIssuesGraphQlPage(step.stdout);
  if (!parsed) {
    const meta = cached.meta || buildIssuesMeta(cached.value);
    const version = cached.version || computeIssuesVersion(cached.value, meta);
    return { fetchedCount: 0, issues: cached.value, meta, version, hasNextPage: Boolean(pageInfo.hasNextPage) };
  }

  const byNumber = new Map();
  for (const existing of cached.value) {
    if (existing && typeof existing.number === 'number') byNumber.set(existing.number, existing);
  }
  let fetchedCount = 0;
  for (const rawNode of parsed.issues) {
    const cat = categorizeIssue(rawNode);
    if (!byNumber.has(cat.number)) {
      fetchedCount += 1;
    }
    byNumber.set(cat.number, cat);
  }

  const nextList = assembleIssueHierarchy(Array.from(byNumber.values()));
  const nextOpenTotal = section === 'open' && parsed.openTotalCount !== null
    ? parsed.openTotalCount
    : (cached.meta ? cached.meta.openCount : null);
  const nextClosedTotal = section === 'closed' && parsed.closedTotalCount !== null
    ? parsed.closedTotalCount
    : (cached.meta ? cached.meta.closedCount : null);
  const nextMeta = buildIssuesMeta(nextList, nextOpenTotal, nextClosedTotal);
  const nextVersion = computeIssuesVersion(nextList, nextMeta);

  if (section === 'open') {
    cached.openPageInfo = parsed.openPageInfo || { hasNextPage: false, endCursor: null };
  } else {
    cached.closedPageInfo = parsed.closedPageInfo || { hasNextPage: false, endCursor: null };
  }
  cached.value = nextList;
  cached.meta = nextMeta;
  cached.version = nextVersion;
  cached.at = Date.now();
  persistIssuesSnapshotIfAppropriate(root, nextList);
  cached.localMtimeMs = getLocalIssuesMtimeMs(root);

  const nextPageInfo = section === 'open' ? cached.openPageInfo : cached.closedPageInfo;
  return {
    fetchedCount,
    issues: nextList,
    meta: nextMeta,
    version: nextVersion,
    hasNextPage: Boolean(nextPageInfo?.hasNextPage)
  };
}

/**
 * Returns cached GitHub issue total/loaded counts and truncation flags for a workspace,
 * or `null` when no live/cached metadata is available yet.
 * @param {string} canonicalRoot
 * @returns {{ openCount: number, closedCount: number, loadedOpenCount: number, loadedClosedCount: number, openTruncated: boolean, closedTruncated: boolean }|null}
 */
export function getGitHubIssuesMeta(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const cached = issuesCache.get(normalizePath(canonicalRoot));
  if (!cached || !cached.meta) return null;
  return { ...cached.meta };
}

/**
 * Builds the sorted issue list from parsed live GitHub issue nodes (or raw `gh` stdout)
 * plus the optional `.solony/issues.json` fallback file.
 * @param {string} root Normalized canonical root.
 * @param {object|null} remoteInfo
 * @param {string|Array<object>|null} livePayload Pre-parsed issue nodes or raw gh stdout.
 * @returns {Array<object>}
 */
function collectIssues(root, remoteInfo, livePayload) {
  const results = [];
  if (Array.isArray(livePayload)) {
    for (const item of livePayload) results.push(categorizeIssue(item));
  } else if (typeof livePayload === 'string' && livePayload.trim()) {
    const parsed = parseGitHubIssuesPayload(livePayload);
    if (Array.isArray(parsed)) {
      for (const item of parsed) results.push(categorizeIssue(item));
    }
  }

  const localFile = join(root, '.solony', 'issues.json');
  if (existsSync(localFile)) {
    const localData = readJsonSafe(localFile, null);
    if (Array.isArray(localData)) {
      const seen = new Set(results.map((r) => r.number));
      for (const item of localData) {
        try {
          const cat = categorizeIssue(item);
          if (cat.state === 'CLOSED' && !cat.closedAt && cat.updatedAt && item && item.closedAt === undefined && item.closed_at === undefined) {
            cat.closedAt = cat.updatedAt;
          }
          if (!seen.has(cat.number)) {
            if (!cat.url && remoteInfo) cat.url = `${remoteInfo.webUrl}/issues/${cat.number}`;
            results.push(cat);
            seen.add(cat.number);
          }
        } catch { /* skip malformed issue entry */ }
      }
    }
  }
  return assembleIssueHierarchy(results);
}

function persistIssuesSnapshotIfAppropriate(root, list) {
  if (!Array.isArray(list)) return;
  if (list.length === 0 && !existsSync(join(root, '.solony'))) return;
  try {
    ensureGitExclude(root);
  } catch { /* optional git exclude */ }
  try {
    writeJsonAtomic(join(root, '.solony', 'issues.json'), list);
  } catch { /* best-effort cache persistence */ }
}

function probeRestIssuesEtagAsync(runner, root, remoteInfo, previousEtag) {
  return new Promise((resolveProbe) => {
    runner(
      'gh',
      buildRestIssuesEtagProbeArgs(remoteInfo, previousEtag),
      { cwd: root, encoding: 'utf8', timeout: 4000, windowsHide: true },
      (err, stdout, stderr) => {
        const outStr = String(stdout || '');
        const errStr = String(stderr || '');
        if (isGitHubRateLimitError(err, outStr, errStr)) {
          recordRateLimitBackoff();
          resolveProbe({ notModified: false, rateLimited: true, etag: previousEtag || null });
          return;
        }
        if (err) {
          // Non-rate-limit probe failure (e.g. offline or mock error): let GraphQL path decide.
          resolveProbe({ notModified: false, rateLimited: false, etag: null });
          return;
        }
        const parsed = parseHttpHeadersAndBody(outStr);
        if (parsed.status === 304 || (previousEtag && parsed.etag && parsed.etag === previousEtag)) {
          resolveProbe({ notModified: true, rateLimited: false, etag: parsed.etag || previousEtag || null });
          return;
        }
        resolveProbe({ notModified: false, rateLimited: false, etag: parsed.etag || null });
      }
    );
  });
}

function mergeIssueNodesByNumber(targetMap, nodes) {
  let addedOpen = 0;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const num = typeof node.number === 'number' ? node.number : null;
    if (num !== null) {
      if (!targetMap.has(num)) {
        targetMap.set(num, node);
        if (String(node.state || 'OPEN').toUpperCase() !== 'CLOSED') addedOpen += 1;
      }
    }
  }
  return addedOpen;
}

function runGhStepAsync(runner, root, args, timeoutMs) {
  return new Promise((resolveStep) => {
    runner('gh', args, { cwd: root, encoding: 'utf8', timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      const outStr = String(stdout || '');
      const errStr = String(stderr || '');
      if (isGitHubRateLimitError(err, outStr, errStr)) {
        recordRateLimitBackoff();
        resolveStep({ err: err || new Error('rate limited'), stdout: outStr, stderr: errStr, rateLimited: true });
        return;
      }
      resolveStep({ err: err || null, stdout: outStr, stderr: errStr, rateLimited: false });
    });
  });
}

async function execGhIssuesAsync(runner, root, remoteInfo, limits = { openLimit: DEFAULT_OPEN_ISSUES_LIMIT, closedLimit: DEFAULT_CLOSED_ISSUES_LIMIT }) {
  const runListFallback = async () => {
    const openStep = await runGhStepAsync(runner, root, buildIssueListArgs('open', limits.openLimit), 3500);
    if (openStep.rateLimited || openStep.err) return null;
    const openNodes = parseGitHubIssuesPayload(openStep.stdout);
    if (!Array.isArray(openNodes)) return null;

    const byNumber = new Map();
    mergeIssueNodesByNumber(byNumber, openNodes);

    if (limits.closedLimit > 0) {
      const closedStep = await runGhStepAsync(runner, root, buildIssueListArgs('closed', limits.closedLimit), 3500);
      if (!closedStep.rateLimited && !closedStep.err) {
        const closedNodes = parseGitHubIssuesPayload(closedStep.stdout);
        if (Array.isArray(closedNodes)) {
          mergeIssueNodesByNumber(byNumber, closedNodes);
        }
      }
    }
    return {
      issues: Array.from(byNumber.values()),
      openTotalCount: null,
      closedTotalCount: null
    };
  };

  if (remoteInfo && remoteInfo.owner && remoteInfo.repo) {
    const openFirst = Math.min(GRAPHQL_PAGE_SIZE, limits.openLimit);
    const closedFirst = Math.min(GRAPHQL_PAGE_SIZE, limits.closedLimit);
    const page1Step = await runGhStepAsync(runner, root, buildGraphqlIssuesArgs(remoteInfo, openFirst, closedFirst), 5000);
    if (page1Step.rateLimited) {
      // Do not fall back to `gh issue list` (which also consumes GraphQL quota); back off and keep cache.
      return null;
    }
    const page1 = !page1Step.err ? parseGitHubIssuesGraphQlPage(page1Step.stdout) : null;
    if (page1) {
      const byNumber = new Map();
      let openCollected = mergeIssueNodesByNumber(byNumber, page1.issues);
      let openTotalCount = page1.openTotalCount;
      const closedTotalCount = page1.closedTotalCount;
      let pageInfo = page1.openPageInfo;
      const visitedCursors = new Set();

      while (
        pageInfo &&
        pageInfo.hasNextPage &&
        pageInfo.endCursor &&
        openCollected < limits.openLimit &&
        !visitedCursors.has(pageInfo.endCursor)
      ) {
        visitedCursors.add(pageInfo.endCursor);
        const remaining = limits.openLimit - openCollected;
        const nextFirst = Math.min(GRAPHQL_PAGE_SIZE, remaining);
        const nextStep = await runGhStepAsync(runner, root, buildGraphqlOpenIssuesPageArgs(remoteInfo, nextFirst, pageInfo.endCursor), 5000);
        if (nextStep.rateLimited || nextStep.err) break;
        const nextPage = parseGitHubIssuesGraphQlPage(nextStep.stdout);
        if (!nextPage) break;
        const addedOpen = mergeIssueNodesByNumber(byNumber, nextPage.issues);
        openCollected += addedOpen;
        if (nextPage.openTotalCount !== null) openTotalCount = nextPage.openTotalCount;
        pageInfo = nextPage.openPageInfo;
        if (addedOpen === 0 && nextPage.issues.length === 0) break;
      }

      return {
        issues: Array.from(byNumber.values()),
        openTotalCount,
        closedTotalCount,
        openPageInfo: pageInfo || null,
        closedPageInfo: page1.closedPageInfo || null
      };
    }
    return runListFallback();
  }
  return runListFallback();
}

function execGhIssuesSync(exec, root, remoteInfo, limits = { openLimit: DEFAULT_OPEN_ISSUES_LIMIT, closedLimit: DEFAULT_CLOSED_ISSUES_LIMIT }) {
  const execOpts = (timeout) => ({
    cwd: root,
    encoding: 'utf8',
    timeout,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  if (remoteInfo && remoteInfo.owner && remoteInfo.repo) {
    try {
      const openFirst = Math.min(GRAPHQL_PAGE_SIZE, limits.openLimit);
      const closedFirst = Math.min(GRAPHQL_PAGE_SIZE, limits.closedLimit);
      const gqlOut = String(exec('gh', buildGraphqlIssuesArgs(remoteInfo, openFirst, closedFirst), execOpts(5000)) || '');
      const page1 = parseGitHubIssuesGraphQlPage(gqlOut);
      if (page1) {
        const byNumber = new Map();
        let openCollected = mergeIssueNodesByNumber(byNumber, page1.issues);
        let openTotalCount = page1.openTotalCount;
        const closedTotalCount = page1.closedTotalCount;
        let pageInfo = page1.openPageInfo;
        const visitedCursors = new Set();

        while (
          pageInfo &&
          pageInfo.hasNextPage &&
          pageInfo.endCursor &&
          openCollected < limits.openLimit &&
          !visitedCursors.has(pageInfo.endCursor)
        ) {
          visitedCursors.add(pageInfo.endCursor);
          const remaining = limits.openLimit - openCollected;
          const nextFirst = Math.min(GRAPHQL_PAGE_SIZE, remaining);
          try {
            const nextOut = String(exec('gh', buildGraphqlOpenIssuesPageArgs(remoteInfo, nextFirst, pageInfo.endCursor), execOpts(5000)) || '');
            if (isGitHubRateLimitError(null, nextOut, '')) {
              recordRateLimitBackoff();
              break;
            }
            const nextPage = parseGitHubIssuesGraphQlPage(nextOut);
            if (!nextPage) break;
            const addedOpen = mergeIssueNodesByNumber(byNumber, nextPage.issues);
            openCollected += addedOpen;
            if (nextPage.openTotalCount !== null) openTotalCount = nextPage.openTotalCount;
            pageInfo = nextPage.openPageInfo;
            if (addedOpen === 0 && nextPage.issues.length === 0) break;
          } catch (pageErr) {
            if (isGitHubRateLimitError(pageErr)) {
              recordRateLimitBackoff();
            }
            break;
          }
        }

        return {
          issues: Array.from(byNumber.values()),
          openTotalCount,
          closedTotalCount,
          openPageInfo: pageInfo || null,
          closedPageInfo: page1.closedPageInfo || null
        };
      }
      if (isGitHubRateLimitError(null, gqlOut, '')) {
        recordRateLimitBackoff();
        return null;
      }
    } catch (err) {
      if (isGitHubRateLimitError(err)) {
        // Do not fall back to `gh issue list` (which also consumes GraphQL quota); back off and keep cache.
        recordRateLimitBackoff();
        return null;
      }
      /* non-rate-limit error: fall back to gh issue list */
    }
  }

  try {
    const openOut = String(exec('gh', buildIssueListArgs('open', limits.openLimit), execOpts(3500)) || '');
    if (isGitHubRateLimitError(null, openOut, '')) {
      recordRateLimitBackoff();
      return null;
    }
    const openNodes = parseGitHubIssuesPayload(openOut);
    if (!Array.isArray(openNodes)) return null;

    const byNumber = new Map();
    mergeIssueNodesByNumber(byNumber, openNodes);

    if (limits.closedLimit > 0) {
      try {
        const closedOut = String(exec('gh', buildIssueListArgs('closed', limits.closedLimit), execOpts(3500)) || '');
        if (isGitHubRateLimitError(null, closedOut, '')) {
          recordRateLimitBackoff();
        } else {
          const closedNodes = parseGitHubIssuesPayload(closedOut);
          if (Array.isArray(closedNodes)) {
            mergeIssueNodesByNumber(byNumber, closedNodes);
          }
        }
      } catch (closedErr) {
        if (isGitHubRateLimitError(closedErr)) {
          recordRateLimitBackoff();
        }
      }
    }

    return {
      issues: Array.from(byNumber.values()),
      openTotalCount: null,
      closedTotalCount: null
    };
  } catch (err) {
    if (isGitHubRateLimitError(err)) {
      recordRateLimitBackoff();
    }
    return null;
  }
}

/**
 * Returns the modification timestamp (ms) of `<root>/.solony/issues.json`, or `0` when absent.
 * @param {string} root
 * @returns {number}
 */
function getLocalIssuesMtimeMs(root) {
  const localFile = join(root, '.solony', 'issues.json');
  if (!existsSync(localFile)) return 0;
  try {
    return statSync(localFile).mtimeMs || 0;
  } catch {
    return 0;
  }
}

/**
 * Overlays `.solony/issues.json` onto an existing cached issue list so cross-process MCP
 * issue mutations (`close`/`reopen`) take effect immediately before `CACHE_TTL_MS` expires.
 * @param {Array<object>} baseList
 * @param {string} root
 * @param {object|null} remoteInfo
 * @returns {Array<object>}
 */
function mergeLocalIssuesSnapshot(baseList, root, remoteInfo) {
  const localFile = join(root, '.solony', 'issues.json');
  if (!existsSync(localFile)) return baseList;
  const localData = readJsonSafe(localFile, null);
  if (!Array.isArray(localData)) return baseList;

  const byNumber = new Map();
  for (const item of baseList) {
    if (item && typeof item.number === 'number') byNumber.set(item.number, item);
  }
  for (const item of localData) {
    try {
      const cat = categorizeIssue(item);
      if (cat.state === 'CLOSED' && !cat.closedAt && cat.updatedAt && item && item.closedAt === undefined && item.closed_at === undefined) {
        cat.closedAt = cat.updatedAt;
      }
      const existing = byNumber.get(cat.number);
      if (!cat.url) {
        if (existing && existing.url) cat.url = existing.url;
        else if (remoteInfo) cat.url = `${remoteInfo.webUrl}/issues/${cat.number}`;
      }
      if (existing && existing.title && (!cat.title || cat.title === `#${cat.number}`)) {
        cat.title = existing.title;
        if (cat.labels.length === 0 && Array.isArray(existing.labels) && existing.labels.length > 0) {
          cat.labels = existing.labels;
          cat.displayLabels = Array.isArray(existing.displayLabels) ? existing.displayLabels : cat.displayLabels;
          cat.type = existing.type || cat.type;
          cat.recommendedModel = cat.recommendedModel || existing.recommendedModel || null;
          cat.wave = cat.wave || existing.wave || null;
          cat.executionMode = cat.executionMode || existing.executionMode || null;
          cat.bundle = cat.bundle || existing.bundle || null;
          cat.priority = cat.priority || existing.priority || null;
        }
      }
      if (!cat.stateReason && existing && existing.stateReason && cat.state === existing.state) {
        cat.stateReason = existing.stateReason;
      }
      if (!cat.parentIssueNumber && existing && Number.isInteger(existing.parentIssueNumber)) {
        cat.parentIssueNumber = existing.parentIssueNumber;
      }
      if (cat.subIssues.length === 0 && existing && Array.isArray(existing.subIssues) && existing.subIssues.length > 0) {
        cat.subIssues = existing.subIssues;
        cat.subIssuesSummary = existing.subIssuesSummary || cat.subIssuesSummary;
      }
      byNumber.set(cat.number, cat);
    } catch { /* skip malformed issue entry */ }
  }
  return assembleIssueHierarchy(Array.from(byNumber.values()));
}

/**
 * Refreshes the cached GitHub issue list asynchronously (non-blocking `gh` call) so sidecar
 * polls never wait on the network. Concurrent calls for the same root share one in-flight refresh.
 * On `gh` failure the previous cached list is kept (and its timestamp bumped to back off).
 * @param {string} canonicalRoot
 * @param {{ remoteInfo?: object|null, execFileFn?: Function }} [options={}]
 *   `execFileFn` follows the `child_process.execFile(file, args, opts, callback)` signature.
 * @returns {Promise<Array<object>>}
 */
export function refreshGitHubIssuesInBackground(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }
  const limits = resolveFetchLimits(options);
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  if (inflightRefresh.has(root)) return inflightRefresh.get(root);

  let remoteInfo = options.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }

  const now = Date.now();
  const previous = issuesCache.get(root);
  if (isRateLimitBackoffActive(now)) {
    const preserved = previous ? previous.value : collectIssues(root, remoteInfo, null);
    const preservedMeta = previous ? previous.meta : buildIssuesMeta(preserved);
    const preservedVersion = previous?.version || computeIssuesVersion(preserved, preservedMeta);
    issuesCache.set(root, {
      at: now,
      value: preserved,
      localMtimeMs: getLocalIssuesMtimeMs(root),
      meta: preservedMeta,
      version: preservedVersion,
      openPageInfo: previous?.openPageInfo || null,
      closedPageInfo: previous?.closedPageInfo || null
    });
    return Promise.resolve(preserved);
  }

  const runner = options.execFileFn || execFile;
  const runRefresh = async () => {
    let pendingEtag = null;
    // Conditional ETag probe on warm refreshes: 304 Not Modified costs 0 REST & 0 GraphQL points.
    if (previous && remoteInfo && remoteInfo.owner && remoteInfo.repo) {
      const previousEtag = issuesEtagCache.get(root) || null;
      const probe = await probeRestIssuesEtagAsync(runner, root, remoteInfo, previousEtag);
      if (probe.rateLimited || probe.notModified) {
        if (probe.etag) issuesEtagCache.set(root, probe.etag);
        const keptMeta = previous.meta || buildIssuesMeta(previous.value);
        issuesCache.set(root, {
          at: Date.now(),
          value: previous.value,
          localMtimeMs: getLocalIssuesMtimeMs(root),
          meta: keptMeta,
          version: previous.version || computeIssuesVersion(previous.value, keptMeta),
          openPageInfo: previous.openPageInfo || null,
          closedPageInfo: previous.closedPageInfo || null
        });
        return previous.value;
      }
      if (probe.etag) pendingEtag = probe.etag;
    }

    const liveResult = await execGhIssuesAsync(runner, root, remoteInfo, limits);
    const latestPrev = issuesCache.get(root) || previous;
    const hasValidLivePayload = Boolean(liveResult && Array.isArray(liveResult.issues));
    const list = (!hasValidLivePayload && latestPrev)
      ? latestPrev.value
      : collectIssues(root, remoteInfo, hasValidLivePayload ? liveResult.issues : null);
    const meta = hasValidLivePayload
      ? buildIssuesMeta(list, liveResult.openTotalCount, liveResult.closedTotalCount)
      : (latestPrev?.meta || buildIssuesMeta(list));
    const version = computeIssuesVersion(list, meta);
    if (hasValidLivePayload) {
      persistIssuesSnapshotIfAppropriate(root, list);
      if (pendingEtag) issuesEtagCache.set(root, pendingEtag);
    }
    issuesCache.set(root, {
      at: Date.now(),
      value: list,
      localMtimeMs: getLocalIssuesMtimeMs(root),
      meta,
      version,
      openPageInfo: hasValidLivePayload ? (liveResult.openPageInfo || null) : (latestPrev?.openPageInfo || null),
      closedPageInfo: hasValidLivePayload ? (liveResult.closedPageInfo || null) : (latestPrev?.closedPageInfo || null)
    });
    return list;
  };

  const refresh = runRefresh().catch(() => {
    const latestPrev = issuesCache.get(root);
    return latestPrev ? latestPrev.value : [];
  }).finally(() => {
    inflightRefresh.delete(root);
  });
  inflightRefresh.set(root, refresh);
  return refresh;
}

export function parseGitHubRemote(remoteUrl) {
  if (typeof remoteUrl !== 'string' || !remoteUrl.trim()) {
    throw new TypeError('CRITICAL: remoteUrl must be a non-empty string.');
  }
  const trimmed = remoteUrl.trim().replace(/\/+$/, '');
  const sshMatch = trimmed.match(/^(?:ssh:\/\/)?git@(github\.com)[:/]([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (sshMatch) {
    const host = sshMatch[1].toLowerCase();
    const owner = sshMatch[2];
    const repo = sshMatch[3].replace(/\.git$/i, '');
    return { host, owner, repo, webUrl: `https://${host}/${owner}/${repo}` };
  }
  const httpsMatch = trimmed.match(/^https?:\/\/(?:[^@/]+@)?(github\.com)\/([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (httpsMatch) {
    const host = httpsMatch[1].toLowerCase();
    const owner = httpsMatch[2];
    const repo = httpsMatch[3].replace(/\.git$/i, '');
    return { host, owner, repo, webUrl: `https://${host}/${owner}/${repo}` };
  }
  throw new Error(`CRITICAL: Invalid or unsupported GitHub remote URL: '${remoteUrl}'.`);
}

export function getRepoRemoteInfo(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  const now = Date.now();
  const cached = remoteCache.get(root);
  if (cached && (now - cached.at < CACHE_TTL_MS)) {
    // Negative results are cached too, so repos without a GitHub remote don't spawn git on every poll.
    if (cached.error) throw cached.error;
    return cached.value;
  }

  const fail = (message) => {
    const error = new Error(message);
    remoteCache.set(root, { at: now, error });
    return error;
  };
  let remoteUrl;
  try {
    remoteUrl = execFileSync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    throw fail(`CRITICAL: Failed to retrieve git remote.origin.url at '${root}'.`);
  }
  if (!remoteUrl) {
    throw fail(`CRITICAL: No remote.origin.url configured at '${root}'.`);
  }
  let info;
  try {
    info = parseGitHubRemote(remoteUrl);
  } catch (err) {
    remoteCache.set(root, { at: now, error: err });
    throw err;
  }
  remoteCache.set(root, { at: now, value: info });
  return info;
}

export function extractIssueReferences(text) {
  const keys = extractIssueKeyReferences(text);
  return keys.map((key) => {
    const parsed = parseIssueKey(key);
    return parsed && parsed.provider === 'github' ? parsed.number : key;
  });
}

/**
 * Normalizes single or multiple GitHub (`#33`) or Linear (`AXI-12`) issue references into a
 * deduplicated, naturally sorted array of canonical issue key strings (e.g. `['#33', '#34', 'AXI-12']`).
 *
 * Accepts `null`/`undefined` (returning `[]`), a positive integer (`33`), a comma-,
 * space-, semicolon-, or bracket-separated string (`'#33, #34'`, `'[#33][#34]'`, `'AXI-12, SOL-42'`),
 * or an Array of strings/positive integers. Throws on unsupported types or invalid tokens.
 *
 * @param {string|number|Array<string|number>|null|undefined} input - Raw issue reference(s).
 * @returns {string[]} Deduplicated, naturally sorted canonical issue keys.
 */
export function normalizeSessionIssues(input) {
  if (input === null || input === undefined) {
    return [];
  }

  const keys = new Set();

  if (typeof input === 'number') {
    return [normalizeIssueKey(input)];
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return [];
    }
    const normalizedText = trimmed.replace(/\]\s*\[/g, ' ');
    const tokens = normalizedText.split(/[\s,;]+/).filter(Boolean);
    if (tokens.length === 0) {
      throw new Error(`CRITICAL: Invalid GitHub issue reference '${input}'. Expected '#N' or 'KEY-N' (e.g. AXI-12).`);
    }
    for (const rawToken of tokens) {
      const token = rawToken.replace(/^\[+|\]+$/g, '').trim();
      if (!token) {
        throw new Error(`CRITICAL: Invalid GitHub issue reference '${input}'. Expected '#N' or 'KEY-N' (e.g. AXI-12).`);
      }
      keys.add(normalizeIssueKey(token));
    }
    return Array.from(keys).sort(compareIssueKeys);
  }

  if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i += 1) {
      const item = input[i];
      if (typeof item !== 'string' && typeof item !== 'number') {
        throw new TypeError(`CRITICAL: Issue list element at index ${i} must be a string or positive integer.`);
      }
      if (typeof item === 'string' && !item.trim()) {
        throw new Error(`CRITICAL: Issue list element at index ${i} must not be empty.`);
      }
      for (const ref of normalizeSessionIssues(item)) {
        keys.add(ref);
      }
    }
    return Array.from(keys).sort(compareIssueKeys);
  }

  throw new TypeError('CRITICAL: issues must be a string, positive integer, Array, or null.');
}

const ISSUE_MODEL_TAG_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;
export const ISSUE_BUNDLE_SLUG_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
export const ISSUE_WAVE_INT_RE = /^[1-9]\d*$/;
export const ISSUE_PRIORITY_VALUES = Object.freeze(['P0', 'P1', 'P2', 'P3', 'P4']);
export const ISSUE_PRIORITY_RE = /^P([0-4])$/i;
const ISSUE_PRIORITY_LABEL_RE = /^(?:priority:\s*)?(P[0-4])$/i;
const ISSUE_EXECUTION_MODES = new Set(['standard', 'plan', 'goal', 'boost']);
const MAX_SUBISSUE_DEPTH = 8;

/**
 * Extracts an inline `[bundle:<slug>]` tag from an issue title while ignoring backtick-quoted spans.
 * @param {string} rawText
 * @returns {{ cleanText: string, bundle: string|null }}
 */
export function extractInlineBundleTag(rawText) {
  if (typeof rawText !== 'string') {
    throw new TypeError('CRITICAL: rawText must be a string.');
  }
  let bundle = null;
  const stripped = rawText.replace(
    /(`[^`]*`)|(\[\s*bundle:\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*\])/gi,
    (_full, codeSpan, _bundleToken, slug) => {
      if (codeSpan !== undefined) {
        return codeSpan;
      }
      bundle = slug.trim().toLowerCase();
      return '';
    }
  );
  const cleanText = stripped
    .split(/(`[^`]*`)/g)
    .map((part) => (part.startsWith('`') && part.endsWith('`') ? part : part.replace(/[ \t]{2,}/g, ' ')))
    .join('')
    .trim();
  return { cleanText, bundle };
}

/**
 * Computes a numeric complexity rank for a `model:<tag>` shorthand or full model ID so bundled
 * issues automatically preselect the highest-capability model recommended across their members.
 * @param {string|null|undefined} modelTag
 * @returns {number}
 */
export function rankIssueModelComplexity(modelTag) {
  if (modelTag === null || modelTag === undefined) return 0;
  if (typeof modelTag !== 'string') {
    throw new TypeError('CRITICAL: modelTag must be a string, null, or undefined.');
  }
  const clean = modelTag.trim().toLowerCase().replace(/^model:\s*/i, '').replace(/_/g, '-');
  if (!clean || clean === 'default') return 0;

  let effortBonus = 2; // default medium
  const effortMatch = clean.match(/-(low|medium|high|xhigh|max)$/);
  if (effortMatch) {
    const eff = effortMatch[1];
    effortBonus = eff === 'low' ? 1 : (eff === 'medium' ? 2 : (eff === 'high' ? 3 : (eff === 'xhigh' ? 4 : 5)));
  }

  let familyRank = 25;
  if (clean.includes('orchestrator')) familyRank = 75;
  else if (clean.includes('opus')) familyRank = 65;
  else if (clean.includes('carbon')) familyRank = 60;
  else if (clean.includes('argon')) familyRank = 50;
  else if (clean.includes('sonnet')) familyRank = 45;
  else if (clean.includes('helium')) familyRank = 40;
  else if (clean.includes('neon')) familyRank = 35;
  else if (clean.includes('gpt-oss')) familyRank = 30;
  else if (clean.includes('hydrogen')) familyRank = 20;
  else if (clean.includes('flash')) familyRank = 10;

  return familyRank + effortBonus;
}

/**
 * Parses structured worker configuration labels (`model:<tag>`, `wave:<N>`, `mode:<mode>`, `bundle:<slug>`, `P0`–`P4`)
 * from a GitHub issue's `labels` array and separates non-directive `displayLabels`.
 *
 * @param {Array<string|{ name?: string }>} labels
 * @returns {{ recommendedModel: string|null, wave: string|null, executionMode: 'standard'|'plan'|'goal'|'boost'|null, bundle: string|null, priority: 'P0'|'P1'|'P2'|'P3'|'P4'|null, displayLabels: string[] }}
 */
export function parseIssueWorkerLabels(labels) {
  if (!Array.isArray(labels)) {
    throw new TypeError('CRITICAL: labels must be an Array.');
  }
  let recommendedModel = null;
  let wave = null;
  let executionMode = null;
  let bundle = null;
  let priority = null;
  const displayLabels = [];

  for (let i = 0; i < labels.length; i += 1) {
    const rawEntry = labels[i];
    let rawName = '';
    if (typeof rawEntry === 'string') {
      rawName = rawEntry.trim();
    } else if (rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry) && typeof rawEntry.name === 'string') {
      rawName = rawEntry.name.trim();
    } else if (rawEntry !== null && rawEntry !== undefined) {
      throw new TypeError(`CRITICAL: labels[${i}] must be a string or an object with a string name.`);
    }
    if (!rawName) continue;

    const modelMatch = rawName.match(/^model:\s*(.+)$/i);
    if (modelMatch) {
      const candidate = modelMatch[1].trim().toLowerCase();
      if (ISSUE_MODEL_TAG_RE.test(candidate)) {
        recommendedModel = candidate;
      }
      continue;
    }

    const waveMatch = rawName.match(/^wave:\s*(.+)$/i);
    if (waveMatch) {
      const candidate = waveMatch[1].trim();
      if (WAVE_VALUE_REGEX.test(candidate)) {
        wave = candidate;
      }
      continue;
    }

    const bundleMatch = rawName.match(/^bundle:\s*(.+)$/i);
    if (bundleMatch) {
      const candidate = bundleMatch[1].trim().toLowerCase();
      if (ISSUE_BUNDLE_SLUG_RE.test(candidate)) {
        bundle = candidate;
      }
      continue;
    }

    const modeMatch = rawName.match(/^(?:mode|exec):\s*(.+)$/i);
    if (modeMatch) {
      const candidate = modeMatch[1].trim().toLowerCase().replace(/^\//, '');
      if (ISSUE_EXECUTION_MODES.has(candidate)) {
        executionMode = /** @type {'standard'|'plan'|'goal'|'boost'} */ (candidate);
      }
      continue;
    }

    const priorityMatch = rawName.match(ISSUE_PRIORITY_LABEL_RE);
    if (priorityMatch) {
      const candidate = /** @type {'P0'|'P1'|'P2'|'P3'|'P4'} */ (priorityMatch[1].toUpperCase());
      if (!priority || Number(candidate[1]) < Number(priority[1])) {
        priority = candidate;
      }
      continue;
    }

    displayLabels.push(rawName.toLowerCase());
  }

  return {
    recommendedModel,
    wave,
    executionMode,
    bundle,
    priority,
    displayLabels
  };
}

function parseOptionalPositiveIssueNumber(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isInteger(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const clean = val.trim().replace(/^#/, '');
    if (/^[1-9]\d*$/.test(clean)) return parseInt(clean, 10);
  }
  return null;
}

function parseOptionalIssueKey(val) {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'string' && typeof val !== 'number') return null;
  const parsed = parseIssueKey(val);
  return parsed ? parsed.key : null;
}

function categorizeIssueAtDepth(issue, depth) {
  if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
    throw new TypeError('CRITICAL: issue must be a non-array object.');
  }

  const declaredProvider = (typeof issue.provider === 'string' && issue.provider.trim())
    ? issue.provider.trim().toLowerCase()
    : null;
  const isCustomProvider = Boolean(declaredProvider && declaredProvider !== 'github' && declaredProvider !== 'linear');

  let parsedKey = null;
  if (typeof issue.key === 'string' && issue.key.trim()) {
    parsedKey = parseIssueKey(issue.key);
    if (!parsedKey && isCustomProvider && !/[\r\n\s]/.test(issue.key.trim())) {
      const num = Number.isInteger(issue.number) && issue.number > 0 ? issue.number : 0;
      parsedKey = { provider: declaredProvider, key: issue.key.trim(), number: num, prefix: null };
    }
    if (!parsedKey) {
      throw new TypeError(`CRITICAL: issue.key '${issue.key}' is not a valid issue key.`);
    }
  } else if (typeof issue.identifier === 'string' && issue.identifier.trim()) {
    parsedKey = parseIssueKey(issue.identifier);
    if (!parsedKey && isCustomProvider && !/[\r\n\s]/.test(issue.identifier.trim())) {
      const num = Number.isInteger(issue.number) && issue.number > 0 ? issue.number : 0;
      parsedKey = { provider: declaredProvider, key: issue.identifier.trim(), number: num, prefix: null };
    }
    if (!parsedKey) {
      throw new TypeError(`CRITICAL: issue.identifier '${issue.identifier}' is not a valid issue key.`);
    }
  } else {
    let rawNum = issue.number;
    if (typeof rawNum === 'string') {
      const cleanStr = rawNum.trim().replace(/^#/, '');
      rawNum = /^\d+$/.test(cleanStr) ? parseInt(cleanStr, 10) : NaN;
    }
    if (typeof rawNum !== 'number' || !Number.isInteger(rawNum) || rawNum <= 0) {
      throw new TypeError('CRITICAL: issue must have a positive integer number. Provide issue.number or a valid issue.key/identifier.');
    }
    parsedKey = { provider: 'github', key: `#${rawNum}`, number: rawNum, prefix: null };
  }

  const issueKey = parsedKey.key;
  const rawNum = parsedKey.number;
  const branchName = (typeof issue.branchName === 'string' && issue.branchName.trim())
    ? issue.branchName.trim()
    : null;
  const provider = (typeof issue.provider === 'string' && issue.provider.trim())
    ? issue.provider.trim().toLowerCase()
    : (parsedKey.provider === 'linear' ? 'linear' : null);

  const title = typeof issue.title === 'string' ? issue.title : '';
  const state = String(issue.state || 'OPEN').toUpperCase() === 'CLOSED' ? 'CLOSED' : 'OPEN';
  const rawStateReason = issue.stateReason !== undefined ? issue.stateReason : issue.state_reason;
  const stateReason = typeof rawStateReason === 'string' ? normalizeIssueStateReason(rawStateReason) : null;
  const rawHtmlUrl = typeof issue.html_url === 'string' && issue.html_url.trim() ? issue.html_url.trim() : '';
  const rawUrl = typeof issue.url === 'string' && issue.url.trim() ? issue.url.trim() : '';
  const url = rawHtmlUrl || (
    !/^https?:\/\/api\.github\.com\//i.test(rawUrl)
      ? rawUrl
      : rawUrl.replace(/^https?:\/\/api\.github\.com\/repos\//i, 'https://github.com/')
  );

  const rawAssignees = Array.isArray(issue.assignees)
    ? issue.assignees
    : (issue.assignee ? [issue.assignee] : []);
  const assignees = rawAssignees
    .map((a) => {
      if (typeof a === 'string') return a.trim().toLowerCase();
      if (a && typeof a.login === 'string') return a.login.trim().toLowerCase();
      return '';
    })
    .filter(Boolean);

  const rawLabels = Array.isArray(issue.labels) ? issue.labels : [];
  const labelNames = rawLabels.map((l) => {
    if (typeof l === 'string') return l.trim().toLowerCase();
    if (l && typeof l.name === 'string') return l.name.trim().toLowerCase();
    return '';
  }).filter(Boolean);

  const parsedLabels = parseIssueWorkerLabels(labelNames);
  const inlineBundle = extractInlineBundleTag(title);

  const explicitModel = (typeof issue.recommendedModel === 'string' && ISSUE_MODEL_TAG_RE.test(issue.recommendedModel.trim().toLowerCase()))
    ? issue.recommendedModel.trim().toLowerCase()
    : null;
  const explicitWave = (issue.wave !== undefined && issue.wave !== null && WAVE_VALUE_REGEX.test(String(issue.wave).trim()))
    ? String(issue.wave).trim()
    : null;
  const explicitMode = (typeof issue.executionMode === 'string' && ISSUE_EXECUTION_MODES.has(issue.executionMode.trim().toLowerCase()))
    ? issue.executionMode.trim().toLowerCase()
    : null;
  const explicitBundle = (typeof issue.bundle === 'string' && ISSUE_BUNDLE_SLUG_RE.test(issue.bundle.trim().toLowerCase()))
    ? issue.bundle.trim().toLowerCase()
    : null;
  const explicitPriority = (typeof issue.priority === 'string' && ISSUE_PRIORITY_RE.test(issue.priority.trim()))
    ? issue.priority.trim().toUpperCase()
    : null;

  const recommendedModel = parsedLabels.recommendedModel || explicitModel || null;
  const wave = parsedLabels.wave || explicitWave || null;
  const executionMode = parsedLabels.executionMode || explicitMode || null;
  const bundle = parsedLabels.bundle || explicitBundle || inlineBundle.bundle || null;
  const priority = parsedLabels.priority || explicitPriority || null;

  const titleLower = inlineBundle.cleanText.toLowerCase();
  const hasBugLabel = parsedLabels.displayLabels.some((l) => /bug|defect|regression|error|crash|fix/.test(l));
  const hasFeatLabel = parsedLabels.displayLabels.some((l) => /enhancement|feature|feat|request/.test(l));
  const hasBugTitle = /\[bug\]|\bfix\b|\bbug\b|\berror\b|\bcrash\b/.test(titleLower);
  const hasFeatTitle = /\[feature\]|\[feat\]|\bfeat\b|\bfeature\b|\benhancement\b/.test(titleLower);

  let type = 'task';
  if (hasBugLabel) type = 'bug';
  else if (hasFeatLabel) type = 'feature';
  else if (hasBugTitle) type = 'bug';
  else if (hasFeatTitle) type = 'feature';

  const parentUrlMatch = typeof issue.parent_issue_url === 'string'
    ? issue.parent_issue_url.match(/\/issues\/([1-9]\d*)\/?$/i)
    : null;
  const parentIssueNumber = parseOptionalPositiveIssueNumber(
    issue.parentIssueNumber !== undefined
      ? issue.parentIssueNumber
      : (issue.parent?.number ?? (parentUrlMatch ? parentUrlMatch[1] : null))
  );
  const parentIssueKey = parseOptionalIssueKey(
    issue.parentIssueKey !== undefined
      ? issue.parentIssueKey
      : (issue.parent?.key ?? issue.parent?.identifier ?? (parentIssueNumber ? `#${parentIssueNumber}` : null))
  );

  const subIssues = (depth < MAX_SUBISSUE_DEPTH && Array.isArray(issue.subIssues))
    ? issue.subIssues
        .filter((sub) => sub && typeof sub === 'object' && !Array.isArray(sub))
        .map((sub) => {
          const normalizedSub = categorizeIssueAtDepth(sub, depth + 1);
          const nextParentNum = normalizedSub.parentIssueNumber || (parsedKey.provider === 'github' ? rawNum : null);
          const nextParentKey = normalizedSub.parentIssueKey || issueKey;
          return (normalizedSub.parentIssueNumber === nextParentNum && normalizedSub.parentIssueKey === nextParentKey)
            ? normalizedSub
            : { ...normalizedSub, parentIssueNumber: nextParentNum, parentIssueKey: nextParentKey };
        })
    : [];

  let subIssuesSummary = null;
  const rawSubSummary = issue.subIssuesSummary !== undefined ? issue.subIssuesSummary : issue.sub_issues_summary;
  if (subIssues.length > 0) {
    const completed = subIssues.filter((s) => s.state === 'CLOSED').length;
    const total = subIssues.length;
    subIssuesSummary = {
      total,
      completed,
      percent: Math.round((completed / total) * 100)
    };
  } else if (rawSubSummary && typeof rawSubSummary === 'object' && !Array.isArray(rawSubSummary)) {
    const total = Number(rawSubSummary.total) || 0;
    const completed = Math.min(total, Math.max(0, Number(rawSubSummary.completed) || 0));
    if (total > 0) {
      subIssuesSummary = {
        total,
        completed,
        percent: Math.round((completed / total) * 100)
      };
    }
  }

  const rawCreatedAt = issue.createdAt !== undefined ? issue.createdAt : issue.created_at;
  const createdAt = (typeof rawCreatedAt === 'string' && rawCreatedAt.trim()) ? rawCreatedAt.trim() : null;
  const rawUpdatedAt = issue.updatedAt !== undefined ? issue.updatedAt : issue.updated_at;
  const updatedAt = (typeof rawUpdatedAt === 'string' && rawUpdatedAt.trim()) ? rawUpdatedAt.trim() : null;
  const rawClosedAt = issue.closedAt !== undefined ? issue.closedAt : issue.closed_at;
  const closedAt = (typeof rawClosedAt === 'string' && rawClosedAt.trim()) ? rawClosedAt.trim() : null;

  let milestone = null;
  if (issue.milestone && typeof issue.milestone === 'object' && !Array.isArray(issue.milestone)) {
    if (issue.milestone.source === 'linear' || (typeof issue.milestone.sortOrder === 'number' && Number.isFinite(issue.milestone.sortOrder))) {
      milestone = issue.milestone;
    } else {
      try {
        milestone = normalizeGitHubMilestone(issue.milestone);
      } catch {
        milestone = null;
      }
    }
  }

  return {
    key: issueKey,
    number: rawNum,
    title,
    state,
    stateReason,
    type,
    url,
    createdAt,
    updatedAt,
    closedAt,
    labels: labelNames,
    displayLabels: parsedLabels.displayLabels,
    recommendedModel,
    wave,
    executionMode,
    bundle,
    priority,
    parentIssueNumber,
    ...(parentIssueKey ? { parentIssueKey } : {}),
    subIssues,
    subIssuesSummary,
    ...(branchName ? { branchName } : {}),
    ...(provider ? { provider } : {}),
    ...(milestone ? { milestone } : {}),
    ...(assignees.length > 0 ? { assignees } : {})
  };
}

export function categorizeIssue(issue) {
  return categorizeIssueAtDepth(issue, 0);
}

export const VALID_ISSUE_GROUP_BY = Object.freeze(['wave', 'milestone', 'priority', 'created', 'none']);
export const VALID_ISSUE_ORDER_BY = Object.freeze(['priority', 'newest', 'oldest', 'number']);
export const DEFAULT_ISSUE_GROUP_BY = 'wave';
export const DEFAULT_ISSUE_ORDER_BY = 'number';

const VALID_ISSUE_GROUP_BY_SET = new Set(VALID_ISSUE_GROUP_BY);
const VALID_ISSUE_ORDER_BY_SET = new Set(VALID_ISSUE_ORDER_BY);
const PRIORITY_RANK_MAP = Object.freeze({ P0: 0, P1: 1, P2: 2, P3: 3, P4: 4 });
const CREATED_BUCKET_RANK_MAP = Object.freeze({ today: 0, week: 1, month: 2, older: 3 });
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Returns a numeric priority rank (`0` for `P0` through `4` for `P4`, `5` when unset)
 * for sorting and grouping GitHub issues.
 *
 * @param {string|object|null|undefined} priorityOrIssue
 * @returns {number}
 */
export function getIssuePriorityRank(priorityOrIssue) {
  let raw = null;
  if (typeof priorityOrIssue === 'string') {
    raw = priorityOrIssue;
  } else if (priorityOrIssue && typeof priorityOrIssue === 'object' && !Array.isArray(priorityOrIssue)) {
    if (typeof priorityOrIssue.priority === 'string' && priorityOrIssue.priority.trim()) {
      raw = priorityOrIssue.priority;
    } else if (Array.isArray(priorityOrIssue.labels)) {
      raw = parseIssueWorkerLabels(priorityOrIssue.labels).priority;
    }
  } else if (priorityOrIssue !== null && priorityOrIssue !== undefined) {
    throw new TypeError('CRITICAL: priorityOrIssue must be a string, issue object, null, or undefined.');
  }
  if (!raw) return 5;
  const norm = raw.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(PRIORITY_RANK_MAP, norm) ? PRIORITY_RANK_MAP[norm] : 5;
}

function parseIssueTimestampMs(issueOrTs) {
  const raw = (issueOrTs && typeof issueOrTs === 'object' && !Array.isArray(issueOrTs))
    ? (issueOrTs.createdAt ?? issueOrTs.created_at ?? null)
    : issueOrTs;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw.trim());
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Classifies an issue (or ISO timestamp string) into a recency bucket relative to `nowMs`:
 * `'today'` (≤24h), `'week'` (≤7d), `'month'` (≤30d), or `'older'` (>30d or missing/invalid timestamp).
 *
 * @param {object|string|null|undefined} issueOrTimestamp
 * @param {number} [nowMs=Date.now()]
 * @returns {'today'|'week'|'month'|'older'}
 */
export function getIssueCreatedBucket(issueOrTimestamp, nowMs = Date.now()) {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('CRITICAL: nowMs must be a finite number.');
  }
  if (
    issueOrTimestamp !== null &&
    issueOrTimestamp !== undefined &&
    typeof issueOrTimestamp !== 'string' &&
    (typeof issueOrTimestamp !== 'object' || Array.isArray(issueOrTimestamp))
  ) {
    throw new TypeError('CRITICAL: issueOrTimestamp must be a string, plain object, null, or undefined.');
  }
  const ts = parseIssueTimestampMs(issueOrTimestamp);
  if (ts === null) return 'older';
  const ageMs = nowMs - ts;
  if (ageMs <= MS_PER_DAY) return 'today';
  if (ageMs <= 7 * MS_PER_DAY) return 'week';
  if (ageMs <= 30 * MS_PER_DAY) return 'month';
  return 'older';
}

function validateIssueGroupByOption(rawGroupBy, fallback = DEFAULT_ISSUE_GROUP_BY) {
  if (rawGroupBy === undefined || rawGroupBy === null || rawGroupBy === '') return fallback;
  if (typeof rawGroupBy !== 'string') {
    throw new TypeError(`CRITICAL: options.groupBy must be one of: ${VALID_ISSUE_GROUP_BY.join(', ')}.`);
  }
  const norm = rawGroupBy.trim().toLowerCase();
  if (!VALID_ISSUE_GROUP_BY_SET.has(norm)) {
    throw new TypeError(`CRITICAL: options.groupBy must be one of: ${VALID_ISSUE_GROUP_BY.join(', ')}.`);
  }
  return norm;
}

function validateIssueOrderByOption(rawOrderBy, fallback = DEFAULT_ISSUE_ORDER_BY) {
  if (rawOrderBy === undefined || rawOrderBy === null || rawOrderBy === '') return fallback;
  if (typeof rawOrderBy !== 'string') {
    throw new TypeError(`CRITICAL: options.orderBy must be one of: ${VALID_ISSUE_ORDER_BY.join(', ')}.`);
  }
  const norm = rawOrderBy.trim().toLowerCase();
  if (!VALID_ISSUE_ORDER_BY_SET.has(norm)) {
    throw new TypeError(`CRITICAL: options.orderBy must be one of: ${VALID_ISSUE_ORDER_BY.join(', ')}.`);
  }
  return norm;
}

/**
 * Parses a closed issue's `closedAt` (or `closed_at`) ISO timestamp into epoch milliseconds,
 * returning `null` when missing or invalid.
 * @param {object} issue
 * @returns {number|null}
 */
export function parseIssueClosedAtMs(issue) {
  if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
    throw new TypeError('CRITICAL: issue must be a non-null plain object.');
  }
  const raw = issue.closedAt !== undefined ? issue.closedAt : issue.closed_at;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw.trim());
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Comparator that orders closed issues descending by `closedAt` (most recently closed first),
 * placing issues with valid `closedAt` before issues without `closedAt`, and tie-breaking by
 * issue `number` descending.
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
export function compareClosedIssuesDesc(a, b) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) {
    throw new TypeError('CRITICAL: a must be a non-null plain object.');
  }
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    throw new TypeError('CRITICAL: b must be a non-null plain object.');
  }
  const tsA = parseIssueClosedAtMs(a);
  const tsB = parseIssueClosedAtMs(b);
  if (tsA !== null && tsB !== null) {
    if (tsA !== tsB) return tsB - tsA;
    const numA = Number(a.number) || 0;
    const numB = Number(b.number) || 0;
    return numB - numA;
  }
  if (tsA !== null && tsB === null) return -1;
  if (tsA === null && tsB !== null) return 1;
  return 0;
}

/**
 * Returns a new shallow-copied array of GitHub issues sorted first by `groupBy` bucket
 * (for open issues: `'wave' | 'priority' | 'created' | 'none'`) and then by `orderBy`
 * (`'priority' | 'newest' | 'oldest' | 'number'`) within each open group. Closed issues
 * are always placed after open issues and sorted descending by `closedAt`.
 *
 * @param {Array<object>} issues
 * @param {{ groupBy?: 'wave'|'priority'|'created'|'none', orderBy?: 'priority'|'newest'|'oldest'|'number', nowMs?: number }} [options={}]
 * @returns {Array<object>}
 */
export function sortIssuesByGroupAndOrder(issues, options = {}) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  for (let i = 0; i < issues.length; i += 1) {
    const entry = issues[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError(`CRITICAL: issues[${i}] must be a non-null plain object.`);
    }
  }
  const groupBy = validateIssueGroupByOption(options.groupBy, DEFAULT_ISSUE_GROUP_BY);
  const orderBy = validateIssueOrderByOption(options.orderBy, DEFAULT_ISSUE_ORDER_BY);
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }

  const compareOrder = (a, b) => {
    const compareKeysAsc = () => {
      try {
        return compareIssueKeys(getIssueKey(a), getIssueKey(b));
      } catch {
        return (Number(a.number) || 0) - (Number(b.number) || 0);
      }
    };
    if (orderBy === 'priority') {
      const pDiff = getIssuePriorityRank(a) - getIssuePriorityRank(b);
      if (pDiff !== 0) return pDiff;
      return compareKeysAsc();
    }
    if (orderBy === 'newest') {
      const tsA = parseIssueTimestampMs(a);
      const tsB = parseIssueTimestampMs(b);
      if (tsA !== null && tsB !== null && tsA !== tsB) return tsB - tsA;
      if (tsA !== null && tsB === null) return -1;
      if (tsA === null && tsB !== null) return 1;
      return -compareKeysAsc();
    }
    if (orderBy === 'oldest') {
      const tsA = parseIssueTimestampMs(a);
      const tsB = parseIssueTimestampMs(b);
      if (tsA !== null && tsB !== null && tsA !== tsB) return tsA - tsB;
      if (tsA !== null && tsB === null) return -1;
      if (tsA === null && tsB !== null) return 1;
      return compareKeysAsc();
    }
    return compareKeysAsc();
  };

  return [...issues].sort((a, b) => {
    const aClosed = String(a.state || 'OPEN').toUpperCase() === 'CLOSED';
    const bClosed = String(b.state || 'OPEN').toUpperCase() === 'CLOSED';
    if (aClosed !== bClosed) return aClosed ? 1 : -1;
    if (aClosed && bClosed) return compareClosedIssuesDesc(a, b);

    if (!aClosed && !bClosed && groupBy !== 'none') {
      if (groupBy === 'wave') {
        const waveA = a.wave !== undefined ? a.wave : categorizeIssue(a).wave;
        const waveB = b.wave !== undefined ? b.wave : categorizeIssue(b).wave;
        const waveDiff = compareWaveValues(waveA, waveB);
        if (waveDiff !== 0) return waveDiff;
      } else if (groupBy === 'milestone') {
        const mA = a.milestone && typeof a.milestone === 'object' && typeof a.milestone.name === 'string' && a.milestone.name.trim() ? a.milestone : null;
        const mB = b.milestone && typeof b.milestone === 'object' && typeof b.milestone.name === 'string' && b.milestone.name.trim() ? b.milestone : null;
        if (Boolean(mA) !== Boolean(mB)) return mA ? -1 : 1;
        if (mA && mB) {
          const ordA = typeof mA.sortOrder === 'number' && Number.isFinite(mA.sortOrder) ? mA.sortOrder : Number.POSITIVE_INFINITY;
          const ordB = typeof mB.sortOrder === 'number' && Number.isFinite(mB.sortOrder) ? mB.sortOrder : Number.POSITIVE_INFINITY;
          if (ordA !== ordB) return ordA - ordB;
          const dA = typeof mA.targetDate === 'string' && mA.targetDate.trim() ? mA.targetDate.trim() : null;
          const dB = typeof mB.targetDate === 'string' && mB.targetDate.trim() ? mB.targetDate.trim() : null;
          if (dA !== dB) {
            if (dA && dB) return dA.localeCompare(dB);
            return dA ? -1 : 1;
          }
          const nameDiff = mA.name.trim().localeCompare(mB.name.trim(), undefined, { sensitivity: 'base' });
          if (nameDiff !== 0) return nameDiff;
        }
      } else if (groupBy === 'priority') {
        const pDiff = getIssuePriorityRank(a) - getIssuePriorityRank(b);
        if (pDiff !== 0) return pDiff;
      } else if (groupBy === 'created') {
        const bucketA = CREATED_BUCKET_RANK_MAP[getIssueCreatedBucket(a, nowMs)] ?? 3;
        const bucketB = CREATED_BUCKET_RANK_MAP[getIssueCreatedBucket(b, nowMs)] ?? 3;
        if (bucketA !== bucketB) return bucketA - bucketB;
      }
    }

    return compareOrder(a, b);
  });
}

/**
 * Returns a new shallow-copied array of GitHub issues sorted naturally by execution `wave`
 * (`1 < 1a < 2 < 10`, with un-waved open issues after waved open issues and `CLOSED` issues last).
 *
 * @param {Array<object>} issues
 * @returns {Array<object>}
 */
export function sortIssuesByWave(issues) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  for (let i = 0; i < issues.length; i += 1) {
    const entry = issues[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError(`CRITICAL: issues[${i}] must be a non-null plain object.`);
    }
  }
  return [...issues].sort((a, b) => {
    const aClosed = String(a.state || 'OPEN').toUpperCase() === 'CLOSED';
    const bClosed = String(b.state || 'OPEN').toUpperCase() === 'CLOSED';
    if (aClosed !== bClosed) return aClosed ? 1 : -1;
    if (aClosed && bClosed) return 0;
    const waveA = a.wave !== undefined ? a.wave : categorizeIssue(a).wave;
    const waveB = b.wave !== undefined ? b.wave : categorizeIssue(b).wave;
    return compareWaveValues(waveA, waveB);
  });
}

/**
 * Aggregates workspace GitHub issues carrying `bundle:<slug>` labels into wave-ordered bundle summaries
 * with effective wave (earliest wave across open members) and highest-complexity recommended model.
 *
 * @param {Array<object>} issues
 * @returns {Array<{ bundle: string, wave: string|null, recommendedModel: string|null, executionMode: string|null, openIssueNumbers: number[], closedIssueNumbers: number[], issueNumbers: number[], total: number, completed: number }>}
 */
export function summarizeIssueBundles(issues) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  const buckets = new Map();
  for (let i = 0; i < issues.length; i += 1) {
    const raw = issues[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TypeError(`CRITICAL: issues[${i}] must be a non-null plain object.`);
    }
    const iss = raw.bundle !== undefined ? raw : categorizeIssue(raw);
    const slug = typeof iss.bundle === 'string' && iss.bundle.trim() ? iss.bundle.trim().toLowerCase() : null;
    if (!slug) continue;
    if (!buckets.has(slug)) {
      buckets.set(slug, []);
    }
    buckets.get(slug).push(iss);
  }

  const summaries = [];
  for (const [bundle, members] of buckets.entries()) {
    const sortedMembers = [...members].sort((a, b) => {
      try {
        return compareIssueKeys(getIssueKey(a), getIssueKey(b));
      } catch {
        return (Number(a.number) || 0) - (Number(b.number) || 0);
      }
    });
    const openMembers = sortedMembers.filter((m) => String(m.state || 'OPEN').toUpperCase() !== 'CLOSED');
    const closedMembers = sortedMembers.filter((m) => String(m.state || 'OPEN').toUpperCase() === 'CLOSED');
    const activePool = openMembers.length > 0 ? openMembers : sortedMembers;

    let effectiveWave = null;
    for (const m of activePool) {
      if (m.wave && (effectiveWave === null || compareWaveValues(m.wave, effectiveWave) < 0)) {
        effectiveWave = String(m.wave);
      }
    }

    let bestModel = null;
    let bestModelRank = 0;
    for (const m of activePool) {
      if (typeof m.recommendedModel === 'string' && m.recommendedModel.trim()) {
        const rank = rankIssueModelComplexity(m.recommendedModel);
        if (rank > bestModelRank) {
          bestModelRank = rank;
          bestModel = m.recommendedModel.trim().toLowerCase();
        }
      }
    }

    const modeMember = activePool.find((m) => typeof m.executionMode === 'string' && m.executionMode.trim());
    const memberKey = (m) => {
      try {
        return getIssueKey(m);
      } catch {
        return `#${m.number}`;
      }
    };
    const hasNonGitHub = sortedMembers.some((m) => !memberKey(m).startsWith('#'));
    summaries.push({
      bundle,
      wave: effectiveWave,
      recommendedModel: bestModel,
      executionMode: modeMember ? modeMember.executionMode : null,
      openIssueNumbers: openMembers.map((m) => m.number),
      closedIssueNumbers: closedMembers.map((m) => m.number),
      issueNumbers: sortedMembers.map((m) => m.number),
      ...(hasNonGitHub ? {
        openIssueKeys: openMembers.map(memberKey),
        closedIssueKeys: closedMembers.map(memberKey),
        issueKeys: sortedMembers.map(memberKey)
      } : {}),
      total: sortedMembers.length,
      completed: closedMembers.length
    });
  }

  return summaries.sort((a, b) => {
    const aAllClosed = a.openIssueNumbers.length === 0;
    const bAllClosed = b.openIssueNumbers.length === 0;
    if (aAllClosed !== bAllClosed) return aAllClosed ? 1 : -1;
    const waveCmp = compareWaveValues(a.wave, b.wave);
    if (waveCmp !== 0) return waveCmp;
    return a.bundle.localeCompare(b.bundle);
  });
}

export function fetchGitHubIssues(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  if (options.nowMs !== undefined && (typeof options.nowMs !== 'number' || !Number.isFinite(options.nowMs))) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }
  if (options.nonBlocking !== undefined && typeof options.nonBlocking !== 'boolean') {
    throw new TypeError('CRITICAL: options.nonBlocking must be a boolean when provided.');
  }
  const limits = resolveFetchLimits(options);
  const useCache = !options.execFn && !options.forceRefresh;
  const now = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (useCache) {
    const cached = issuesCache.get(root);
    if (cached) {
      const diskMtimeMs = getLocalIssuesMtimeMs(root);
      if (diskMtimeMs > (cached.localMtimeMs || 0)) {
        cached.value = mergeLocalIssuesSnapshot(cached.value, root, options.remoteInfo || null);
        cached.localMtimeMs = diskMtimeMs;
        if (cached.meta) {
          cached.meta = buildIssuesMeta(cached.value, cached.meta.openTruncated ? cached.meta.openCount : null, cached.meta.closedTruncated ? cached.meta.closedCount : null);
        }
        cached.version = computeIssuesVersion(cached.value, cached.meta || null);
      }
      // Stale-while-revalidate: never block a poll on gh once a list exists.
      if (now - cached.at >= CACHE_TTL_MS && !isRateLimitBackoffActive(now)) {
        refreshGitHubIssuesInBackground(root, {
          remoteInfo: options.remoteInfo || null,
          openLimit: limits.openLimit,
          closedLimit: limits.closedLimit,
          ...(options.refreshExecFileFn ? { execFileFn: options.refreshExecFileFn } : {})
        });
      }
      return cached.value;
    }
    if (isRateLimitBackoffActive(now)) {
      let localRemote = options.remoteInfo || null;
      if (!localRemote) {
        try { localRemote = getRepoRemoteInfo(root); } catch { /* optional remote */ }
      }
      return collectIssues(root, localRemote, null);
    }
  }

  const exec = options.execFn || execFileSync;
  let remoteInfo = options.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }

  if (useCache && options.nonBlocking === true) {
    // Cold start (R33): serve `.solony/issues.json` now, hydrate from `gh` in the background.
    refreshGitHubIssuesInBackground(root, {
      remoteInfo,
      openLimit: limits.openLimit,
      closedLimit: limits.closedLimit,
      ...(options.refreshExecFileFn ? { execFileFn: options.refreshExecFileFn } : {})
    });
    return collectIssues(root, remoteInfo, null);
  }

  const liveResult = execGhIssuesSync(exec, root, remoteInfo, limits);
  const hasValidLivePayload = Boolean(liveResult && Array.isArray(liveResult.issues));
  const sorted = collectIssues(root, remoteInfo, hasValidLivePayload ? liveResult.issues : null);
  if (hasValidLivePayload) {
    persistIssuesSnapshotIfAppropriate(root, sorted);
  }
  const meta = buildIssuesMeta(
    sorted,
    hasValidLivePayload ? liveResult.openTotalCount : null,
    hasValidLivePayload ? liveResult.closedTotalCount : null
  );
  const version = computeIssuesVersion(sorted, meta);
  if (useCache) {
    issuesCache.set(root, {
      at: now,
      value: sorted,
      localMtimeMs: getLocalIssuesMtimeMs(root),
      meta,
      version,
      openPageInfo: hasValidLivePayload ? (liveResult.openPageInfo || null) : null,
      closedPageInfo: hasValidLivePayload ? (liveResult.closedPageInfo || null) : null
    });
  }
  return sorted;
}

/**
 * Reverse-indexes active worker sessions (`atomicProjects`) onto workspace GitHub issues
 * (including nested `subIssues` up to 8 levels deep) so the Workspace `Issues` tab can display
 * active worker status and progress rollups.
 *
 * @param {Array<object>} issues
 * @param {Array<object>} [atomicProjects=[]]
 * @returns {Array<object>}
 */
export function enrichIssuesWithSessions(issues, atomicProjects = []) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (!Array.isArray(atomicProjects)) {
    throw new TypeError('CRITICAL: atomicProjects must be an Array.');
  }

  const extractSessionIssueKeys = (proj) => {
    const keys = new Set();
    const rawEntries = [
      ...(Array.isArray(proj?.issues) ? proj.issues : []),
      ...(proj?.issue !== undefined && proj?.issue !== null ? [proj.issue] : [])
    ];
    for (const entry of rawEntries) {
      if (typeof entry === 'number' && Number.isInteger(entry) && entry > 0) {
        keys.add(`#${entry}`);
      } else if (typeof entry === 'string' && entry.trim()) {
        const clean = entry.trim();
        const direct = parseIssueKey(clean);
        if (direct) {
          keys.add(direct.key);
        } else {
          for (const k of extractIssueKeyReferences(clean)) keys.add(k);
        }
      }
    }
    return keys;
  };

  const projectsByIssue = new Map();
  for (const proj of atomicProjects) {
    if (!proj || typeof proj !== 'object') continue;
    for (const key of extractSessionIssueKeys(proj)) {
      if (!projectsByIssue.has(key)) projectsByIssue.set(key, []);
      projectsByIssue.get(key).push({
        conversationId: proj.conversationId,
        title: proj.title || proj.annotationTitle || proj.summary || '',
        isWorking: Boolean(proj.isWorking),
        ...(typeof proj.model === 'string' && proj.model.trim() ? { model: proj.model.trim() } : {}),
        ...(typeof proj.modelLabel === 'string' && proj.modelLabel.trim() ? { modelLabel: proj.modelLabel.trim() } : {}),
        progress: proj.progress || { percent: 0, source: 'DERIVED' }
      });
    }
  }

  const enrichSingleIssue = (iss, depth) => {
    if (!iss || typeof iss !== 'object' || Array.isArray(iss)) {
      throw new TypeError('CRITICAL: issue entry must be a non-null plain object.');
    }
    const normalized = (typeof iss.key === 'string' && iss.key.trim() && Array.isArray(iss.displayLabels))
      ? iss
      : categorizeIssueAtDepth(iss, depth);
    const issueKey = normalized.key || getIssueKey(normalized);
    const linkedAtomics = projectsByIssue.get(issueKey) || [];
    const enrichedSubs = (depth < MAX_SUBISSUE_DEPTH && Array.isArray(normalized.subIssues) && normalized.subIssues.length > 0)
      ? normalized.subIssues.map((sub) => enrichSingleIssue(sub, depth + 1))
      : [];

    const isClosed = normalized.state === 'CLOSED';
    let derivedPercent = isClosed ? 100 : 0;
    let subIssuesSummary = normalized.subIssuesSummary || null;

    if (enrichedSubs.length > 0) {
      const completed = enrichedSubs.filter((s) => s.state === 'CLOSED' || s.progress?.percent === 100).length;
      const total = enrichedSubs.length;
      const weightedSum = enrichedSubs.reduce((sum, s) => sum + (s.progress?.percent || 0), 0);
      derivedPercent = isClosed ? 100 : Math.round(weightedSum / total);
      subIssuesSummary = { total, completed, percent: derivedPercent };
    } else if (!isClosed && linkedAtomics.length > 0) {
      derivedPercent = Math.round(
        linkedAtomics.reduce((sum, a) => sum + (Number(a.progress?.percent) || 0), 0) / linkedAtomics.length
      );
    } else if (!isClosed && subIssuesSummary && typeof subIssuesSummary.percent === 'number') {
      derivedPercent = subIssuesSummary.percent;
    }

    const isAnyWorking = linkedAtomics.some((a) => Boolean(a.isWorking))
      || enrichedSubs.some((s) => Boolean(s.isWorking));
    const effectiveStatus = isClosed
      ? 'CLOSED'
      : ((linkedAtomics.length > 0 || derivedPercent > 0 || isAnyWorking) ? 'IN_PROGRESS' : 'OPEN');

    return {
      ...normalized,
      subIssues: enrichedSubs,
      subIssuesSummary,
      effectiveStatus,
      isWorking: isAnyWorking,
      linkedCount: linkedAtomics.length,
      activeAtomicProjects: linkedAtomics,
      progress: { percent: derivedPercent, source: 'DERIVED' }
    };
  };

  return issues.map((iss) => enrichSingleIssue(iss, 0));
}

function isExecTimeout(err) {
  if (!err || typeof err !== 'object' || Array.isArray(err)) return false;
  if (err.code === 'ABORT_ERR' || err.name === 'AbortError') return false;
  if (err.code === 'ETIMEDOUT' || err.code === 'SUBPROCESS_TIMEOUT') return true;
  if (err.killed === true && (err.signal === 'SIGTERM' || err.signal === 'SIGKILL' || err.code === null || err.code === undefined || typeof err.code === 'number')) {
    return true;
  }
  return typeof err.message === 'string' && /\b(?:ETIMEDOUT|timed?\s*out)\b/i.test(err.message);
}

function validateCloseGitHubIssueInput(canonicalRoot, params) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  const rawNum = params.issueNumber;
  const parsedNum = typeof rawNum === 'string'
    ? parseInt(rawNum.trim().replace(/^(?:#|GH-|issue-)/i, ''), 10)
    : rawNum;
  if (typeof parsedNum !== 'number' || !Number.isInteger(parsedNum) || parsedNum <= 0) {
    throw new TypeError('CRITICAL: params.issueNumber must be a positive integer.');
  }
  if (params.comment !== undefined && params.comment !== null && typeof params.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string or null when provided.');
  }
  if (params.execFn !== undefined && typeof params.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (params.execAsyncFn !== undefined && typeof params.execAsyncFn !== 'function') {
    throw new TypeError('CRITICAL: params.execAsyncFn must be a function when provided.');
  }
  let timeoutMs = 5000;
  if (params.timeoutMs !== undefined) {
    if (typeof params.timeoutMs !== 'number' || !Number.isFinite(params.timeoutMs) || params.timeoutMs <= 0) {
      throw new TypeError('CRITICAL: params.timeoutMs must be a positive finite number when provided.');
    }
    timeoutMs = Math.max(1, Math.floor(params.timeoutMs));
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const cleanComment = typeof params.comment === 'string' ? params.comment.trim() : '';
  const args = ['issue', 'close', String(parsedNum)];
  if (cleanComment) {
    args.push('--comment', cleanComment);
  }

  return { root, parsedNum, cleanComment, args, timeoutMs };
}

function applyIssueStateCacheUpdate(root, parsedNum, nextState, nextStateReason = null) {
  let remoteInfo = null;
  try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  const fallbackUrl = remoteInfo ? `${remoteInfo.webUrl}/issues/${parsedNum}` : '';
  const resolvedReason = normalizeIssueStateReason(nextStateReason)
    || (nextState === 'CLOSED' ? 'COMPLETED' : 'REOPENED');
  const nowIso = new Date().toISOString();
  const nextClosedAt = nextState === 'CLOSED' ? nowIso : null;

  const updateIssueTree = (iss) => {
    if (!iss || typeof iss !== 'object') return iss;
    let updated = iss.number === parsedNum
      ? { ...iss, state: nextState, stateReason: resolvedReason, updatedAt: nowIso, closedAt: nextClosedAt }
      : iss;
    if (Array.isArray(updated.subIssues) && updated.subIssues.length > 0) {
      let subChanged = false;
      const nextSubs = updated.subIssues.map((sub) => {
        const nextSub = updateIssueTree(sub);
        if (nextSub !== sub) subChanged = true;
        return nextSub;
      });
      if (subChanged) {
        const completed = nextSubs.filter((s) => s.state === 'CLOSED').length;
        updated = {
          ...updated,
          subIssues: nextSubs,
          subIssuesSummary: {
            total: nextSubs.length,
            completed,
            percent: Math.round((completed / nextSubs.length) * 100)
          }
        };
      }
    }
    return updated;
  };

  const cached = issuesCache.get(root);
  if (cached && Array.isArray(cached.value)) {
    let found = false;
    let prevState = null;
    const nextList = cached.value.map((iss) => {
      if (iss && iss.number === parsedNum) {
        found = true;
        prevState = String(iss.state || 'OPEN').toUpperCase();
      }
      return updateIssueTree(iss);
    });
    if (!found) {
      nextList.push(categorizeIssue({ number: parsedNum, title: `#${parsedNum}`, state: nextState, stateReason: resolvedReason, updatedAt: nowIso, closedAt: nextClosedAt, url: fallbackUrl }));
      nextList.sort((a, b) => a.number - b.number);
    }
    cached.value = nextList;
    cached.at = Date.now();
    if (cached.meta) {
      let nextOpenTotal = cached.meta.openCount;
      let nextClosedTotal = cached.meta.closedCount;
      if (found && prevState && prevState !== nextState) {
        if (nextState === 'CLOSED') {
          nextOpenTotal = Math.max(0, nextOpenTotal - 1);
          nextClosedTotal += 1;
        } else {
          nextOpenTotal += 1;
          nextClosedTotal = Math.max(0, nextClosedTotal - 1);
        }
      } else if (!found) {
        if (nextState === 'CLOSED') nextClosedTotal += 1;
        else nextOpenTotal += 1;
      }
      cached.meta = buildIssuesMeta(nextList, nextOpenTotal, nextClosedTotal);
    }
    cached.version = computeIssuesVersion(nextList, cached.meta || null);
  }

  const localFile = join(root, '.solony', 'issues.json');
  if (existsSync(localFile)) {
    const localData = readJsonSafe(localFile, null);
    if (Array.isArray(localData)) {
      let foundLocal = false;
      const updatedLocal = localData.map((iss) => {
        const num = typeof iss?.number === 'string' ? parseInt(iss.number.replace(/\D/g, ''), 10) : iss?.number;
        if (num === parsedNum) {
          foundLocal = true;
          return { ...iss, state: nextState, stateReason: resolvedReason, updatedAt: nowIso, closedAt: nextClosedAt };
        }
        return iss;
      });
      if (!foundLocal) {
        updatedLocal.push({ number: parsedNum, title: `#${parsedNum}`, state: nextState, stateReason: resolvedReason, updatedAt: nowIso, closedAt: nextClosedAt, ...(fallbackUrl ? { url: fallbackUrl } : {}) });
        updatedLocal.sort((a, b) => {
          const na = typeof a?.number === 'string' ? parseInt(a.number.replace(/\D/g, ''), 10) : Number(a?.number || 0);
          const nb = typeof b?.number === 'string' ? parseInt(b.number.replace(/\D/g, ''), 10) : Number(b?.number || 0);
          return na - nb;
        });
      }
      writeJsonAtomic(localFile, updatedLocal);
    }
  }
  if (cached) {
    cached.localMtimeMs = getLocalIssuesMtimeMs(root);
  }
  invalidateGitHubIssuesSearchCache(root);
}

function applyClosedIssueCacheUpdate(root, parsedNum, stateReason = 'COMPLETED') {
  applyIssueStateCacheUpdate(root, parsedNum, 'CLOSED', stateReason);
}

function extractGhCloseErrorDetail(err) {
  const rawParts = [];
  if (err && typeof err === 'object') {
    for (const field of [err.stderr, err.stdout, err.message]) {
      if (typeof field === 'string' && field.trim()) {
        rawParts.push(field.trim());
      } else if (Buffer.isBuffer(field)) {
        const txt = field.toString('utf8').trim();
        if (txt) rawParts.push(txt);
      }
    }
  } else if (typeof err === 'string' && err.trim()) {
    rawParts.push(err.trim());
  }
  const combined = rawParts[0] || '';
  const firstLine = combined.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return firstLine || 'gh command failed';
}

export const GITHUB_ISSUE_STATES = Object.freeze(['OPEN', 'CLOSED']);

/**
 * Closes or reopens a GitHub issue via REST `PATCH` (when GitHub remote is known) or
 * `gh issue close|reopen <number>` fallback without blocking the event loop. Fails loud:
 * a `gh` failure rejects and leaves the cached/local issue state untouched.
 * Supports optional `stateReason` (`'COMPLETED' | 'NOT_PLANNED' | 'REOPENED'`, case-insensitive).
 * On success, the in-memory `issuesCache` and `.solony/issues.json` (when present) are updated.
 *
 * @param {string} canonicalRoot
 * @param {{ issueNumber: number | string, state: 'OPEN' | 'CLOSED', stateReason?: string | null, execFileFn?: Function, remoteInfo?: object | null }} params
 *   `execFileFn` follows the `child_process.execFile(file, args, opts, callback)` signature.
 * @returns {Promise<{ number: number, state: 'OPEN' | 'CLOSED', stateReason: 'COMPLETED' | 'NOT_PLANNED' | 'REOPENED' }>}
 */
export async function setGitHubIssueStateAsync(canonicalRoot, params) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  const rawNum = params.issueNumber;
  const parsedNum = typeof rawNum === 'string'
    ? (/^(?:#|GH-|issue-)?\d+$/i.test(rawNum.trim()) ? parseInt(rawNum.trim().replace(/^(?:#|GH-|issue-)/i, ''), 10) : NaN)
    : rawNum;
  if (typeof parsedNum !== 'number' || !Number.isInteger(parsedNum) || parsedNum <= 0) {
    throw new TypeError('CRITICAL: params.issueNumber must be a positive integer.');
  }
  const nextState = typeof params.state === 'string' ? params.state.trim().toUpperCase() : '';
  if (!GITHUB_ISSUE_STATES.includes(nextState)) {
    throw new TypeError(`CRITICAL: params.state must be one of: ${GITHUB_ISSUE_STATES.join(', ')}.`);
  }
  let explicitReason = null;
  const rawReason = params.stateReason !== undefined ? params.stateReason : params.state_reason;
  if (rawReason !== undefined && rawReason !== null && rawReason !== '') {
    if (typeof rawReason !== 'string') {
      throw new TypeError(`CRITICAL: params.stateReason must be one of: ${GITHUB_ISSUE_STATE_REASONS.join(', ')}.`);
    }
    explicitReason = normalizeIssueStateReason(rawReason);
    if (!explicitReason) {
      throw new TypeError(`CRITICAL: params.stateReason must be one of: ${GITHUB_ISSUE_STATE_REASONS.join(', ')}.`);
    }
  }
  if (params.execFileFn !== undefined && typeof params.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFileFn must be a function when provided.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  let remoteInfo = params.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }
  const verb = nextState === 'CLOSED' ? 'close' : 'reopen';
  let ghArgs;
  if (remoteInfo && remoteInfo.owner && remoteInfo.repo) {
    ghArgs = buildRestIssuePatchStateArgs(remoteInfo, parsedNum, nextState, explicitReason);
  } else {
    ghArgs = ['issue', verb, String(parsedNum)];
    if (nextState === 'CLOSED' && explicitReason) {
      ghArgs.push('--reason', explicitReason === 'NOT_PLANNED' ? 'not planned' : 'completed');
    }
  }
  const runner = params.execFileFn || execFile;
  await new Promise((resolve, reject) => {
    runner('gh', ghArgs, { cwd: root, encoding: 'utf8', timeout: 10000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const detail = String(stderr || '').trim() || err.message || 'unknown error';
        reject(new Error(`CRITICAL: gh issue ${verb} #${parsedNum} failed: ${detail}`));
        return;
      }
      resolve(stdout);
    });
  });

  const resolvedReason = explicitReason || (nextState === 'CLOSED' ? 'COMPLETED' : 'REOPENED');
  issuesEtagCache.delete(root);
  applyIssueStateCacheUpdate(root, parsedNum, nextState, resolvedReason);
  return explicitReason
    ? { number: parsedNum, state: nextState, stateReason: explicitReason }
    : { number: parsedNum, state: nextState };
}

/**
 * Closes a linked GitHub issue via REST `PATCH` (when GitHub remote is known, consuming 0 GraphQL points)
 * or `gh issue close <number>` fallback (with optional comment), and updates both `issuesCache` and `.solony/issues.json`.
 * Fails loud on GitHub CLI / API errors (throwing `GITHUB_ISSUE_CLOSE_FAILED` or `SUBPROCESS_TIMEOUT`)
 * without mutating local cached issue state.
 * @param {string} canonicalRoot
 * @param {{ issueNumber: number | string, comment?: string | null, timeoutMs?: number, remoteInfo?: object | null, execFn?: Function }} params
 * @returns {{ number: number, state: 'CLOSED', comment: string, ghClosed: boolean }}
 */
export function closeGitHubIssue(canonicalRoot, params) {
  const { root, parsedNum, cleanComment, args, timeoutMs } = validateCloseGitHubIssueInput(canonicalRoot, params);

  let remoteInfo = params.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }
  const useRest = Boolean(remoteInfo && remoteInfo.owner && remoteInfo.repo);

  const exec = params.execFn || execFileSync;
  const execOpts = {
    cwd: root,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  };
  try {
    if (useRest) {
      if (cleanComment) {
        exec('gh', buildRestIssueCommentArgs(remoteInfo, parsedNum, cleanComment), execOpts);
      }
      exec('gh', buildRestIssuePatchStateArgs(remoteInfo, parsedNum, 'CLOSED'), execOpts);
    } else {
      exec('gh', args, execOpts);
    }
  } catch (err) {
    if (isExecTimeout(err)) {
      const timeoutErr = new Error(`CRITICAL: Timed out after ${timeoutMs}ms while closing GitHub issue #${parsedNum}.`);
      timeoutErr.code = 'SUBPROCESS_TIMEOUT';
      throw timeoutErr;
    }
    const detail = extractGhCloseErrorDetail(err);
    const closeErr = new Error(`CRITICAL: Failed to close GitHub issue #${parsedNum}: ${detail}`);
    closeErr.code = 'GITHUB_ISSUE_CLOSE_FAILED';
    throw closeErr;
  }

  issuesEtagCache.delete(root);
  applyClosedIssueCacheUpdate(root, parsedNum);
  return { number: parsedNum, state: 'CLOSED', comment: cleanComment, ghClosed: true };
}

/**
 * Asynchronously closes a linked GitHub issue via REST `PATCH` (when GitHub remote is known,
 * consuming 0 GraphQL points) or `gh issue close <number>` fallback without blocking the event loop,
 * updating both `issuesCache` and `.solony/issues.json`.
 * Fails loud on GitHub CLI / API errors (rejecting with `GITHUB_ISSUE_CLOSE_FAILED` or `SUBPROCESS_TIMEOUT`)
 * without mutating local cached issue state.
 * @param {string} canonicalRoot
 * @param {{ issueNumber: number | string, comment?: string | null, timeoutMs?: number, remoteInfo?: object | null, execAsyncFn?: Function, execFn?: Function }} params
 * @returns {Promise<{ number: number, state: 'CLOSED', comment: string, ghClosed: boolean }>}
 */
export async function closeGitHubIssueAsync(canonicalRoot, params) {
  const { root, parsedNum, cleanComment, args, timeoutMs } = validateCloseGitHubIssueInput(canonicalRoot, params);

  let remoteInfo = params.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }
  const useRest = Boolean(remoteInfo && remoteInfo.owner && remoteInfo.repo);

  const runGhStep = async (stepArgs) => {
    if (params.execAsyncFn) {
      await params.execAsyncFn('gh', stepArgs, { cwd: root, timeout: timeoutMs });
    } else if (params.execFn) {
      await params.execFn('gh', stepArgs, {
        cwd: root,
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } else {
      await new Promise((resolve, reject) => {
        execFile(
          'gh',
          stepArgs,
          { cwd: root, encoding: 'utf8', timeout: timeoutMs, windowsHide: true },
          (err, stdout, stderr) => {
            if (err) {
              if (stderr && !err.stderr) err.stderr = stderr;
              if (stdout && !err.stdout) err.stdout = stdout;
              reject(err);
            } else {
              resolve(stdout);
            }
          }
        );
      });
    }
  };

  try {
    if (useRest) {
      if (cleanComment) {
        await runGhStep(buildRestIssueCommentArgs(remoteInfo, parsedNum, cleanComment));
      }
      await runGhStep(buildRestIssuePatchStateArgs(remoteInfo, parsedNum, 'CLOSED'));
    } else {
      await runGhStep(args);
    }
  } catch (err) {
    if (isExecTimeout(err)) {
      const timeoutErr = new Error(`CRITICAL: Timed out after ${timeoutMs}ms while closing GitHub issue #${parsedNum}.`);
      timeoutErr.code = 'SUBPROCESS_TIMEOUT';
      throw timeoutErr;
    }
    const detail = extractGhCloseErrorDetail(err);
    const closeErr = new Error(`CRITICAL: Failed to close GitHub issue #${parsedNum}: ${detail}`);
    closeErr.code = 'GITHUB_ISSUE_CLOSE_FAILED';
    throw closeErr;
  }

  issuesEtagCache.delete(root);
  applyClosedIssueCacheUpdate(root, parsedNum);
  return { number: parsedNum, state: 'CLOSED', comment: cleanComment, ghClosed: true };
}

const DEFAULT_WILDCARD_WAVES = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);

function expandPriorityComparison(op, rawLevel) {
  const idx = Number.parseInt(rawLevel[1], 10);
  if (!Number.isInteger(idx) || idx < 0 || idx > 4) return [];
  const all = ISSUE_PRIORITY_VALUES;
  switch (op) {
    case '<=':
      return all.slice(0, idx + 1);
    case '<':
      return all.slice(0, idx);
    case '>=':
      return all.slice(idx);
    case '>':
      return all.slice(idx + 1);
    case '=':
    case ':':
    default:
      return [all[idx]];
  }
}

function tokenizeSearchString(normalized) {
  const tokens = [];
  const re = /(-?[A-Za-z_]+\s*:\s*"[^"]*")|("[^"]*")|(\S+)/g;
  let match;
  while ((match = re.exec(normalized)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}

function unquoteSearchValue(val) {
  const trimmed = val.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function splitCommaSearchValues(rawVal) {
  const values = [];
  const re = /"([^"]*)"|([^,]+)/g;
  let m;
  while ((m = re.exec(rawVal)) !== null) {
    const item = (m[1] !== undefined ? m[1] : m[2]).trim();
    if (item) values.push(item);
  }
  return values;
}

function formatGitHubLabelQualifierValue(labelName) {
  const clean = labelName.trim().replace(/"/g, '');
  if (!clean) return '';
  return /[\s,:]/.test(clean) ? `"${clean}"` : clean;
}

/**
 * Parses a user or Saved View search string into structured Solony + GitHub qualifiers (#140).
 * Supports `#number`, title keywords, `priority <= P2` / `priority:<=P2` / `priority:P1`,
 * `wave:*` / `has:wave` / `wave:3` / `wave:<=2`, `bundle:<slug>`, `model:<tag>`, `label:<name>`,
 * `-label:<name>`, `assignee:<login>` / `no:assignee`, and `is:open` / `is:closed` / `state:...`.
 *
 * @param {string} rawQuery
 * @returns {{
 *   raw: string,
 *   isEmpty: boolean,
 *   state: 'open' | 'closed' | 'all' | null,
 *   priorities: string[] | null,
 *   waves: { wildcard: boolean, values: string[], maxWaveInt: number | null, minWaveInt: number | null },
 *   bundles: string[],
 *   models: string[],
 *   labels: string[],
 *   excludedLabels: string[],
 *   assignees: string[],
 *   unassigned: boolean,
 *   issueNumbers: number[],
 *   textTerms: string[]
 * }}
 */
export function parseIssueSearchQuery(rawQuery) {
  if (typeof rawQuery !== 'string') {
    throw new TypeError('CRITICAL: rawQuery must be a string.');
  }
  const trimmed = rawQuery.trim();
  const emptyWaves = { wildcard: false, values: [], maxWaveInt: null, minWaveInt: null };
  if (!trimmed) {
    return {
      raw: '',
      isEmpty: true,
      state: null,
      priorities: null,
      waves: emptyWaves,
      bundles: [],
      models: [],
      labels: [],
      excludedLabels: [],
      assignees: [],
      unassigned: false,
      issueNumbers: [],
      textTerms: []
    };
  }

  // Collapse space-separated comparisons like `priority <= P2` or `wave <= 3` into single tokens
  let collapsed = trimmed.replace(
    /\bpriority\s*(<=|>=|<|>|=|:)\s*(<=|>=|<|>|=)?\s*(P[0-4](?:\s*,\s*P[0-4])*)\b/gi,
    (_m, op1, op2, pVal) => {
      const op = op2 || (op1 === ':' ? '=' : op1);
      return `priority:${op}${pVal.replace(/\s+/g, '')}`;
    }
  );
  collapsed = collapsed.replace(
    /\bwave\s*(<=|>=|<|>|=)\s*(\*|[A-Za-z0-9._-]+)\b/gi,
    (_m, op, wVal) => `wave:${op === '=' ? '' : op}${wVal}`
  );

  const tokens = tokenizeSearchString(collapsed);
  let state = null;
  let prioritiesSet = null;
  let waveWildcard = false;
  const waveValues = new Set();
  let maxWaveInt = null;
  let minWaveInt = null;
  const bundles = new Set();
  const models = new Set();
  const labels = new Set();
  const excludedLabels = new Set();
  const assignees = new Set();
  let unassigned = false;
  const issueNumbers = new Set();
  const textTerms = [];

  for (const rawTok of tokens) {
    const tok = rawTok.trim();
    if (!tok) continue;

    // Strip redundant `is:issue`, `type:issue`, or `repo:owner/name`
    if (/^(?:is|type):issue$/i.test(tok) || /^repo:\S+$/i.test(tok)) {
      continue;
    }

    if (/^(?:is|state):open$/i.test(tok)) {
      state = 'open';
      continue;
    }
    if (/^(?:is|state):closed$/i.test(tok)) {
      state = 'closed';
      continue;
    }
    if (/^state:all$/i.test(tok)) {
      state = 'all';
      continue;
    }
    if (/^has:wave$/i.test(tok)) {
      waveWildcard = true;
      continue;
    }
    if (/^no:assignee$/i.test(tok)) {
      unassigned = true;
      continue;
    }

    const numMatch = tok.match(/^#([1-9]\d*)$/);
    if (numMatch) {
      issueNumbers.add(Number.parseInt(numMatch[1], 10));
      continue;
    }

    const prioMatch = tok.match(/^priority:(<=|>=|<|>|=)?(.+)$/i);
    if (prioMatch) {
      const op = prioMatch[1] || '=';
      const rawVal = unquoteSearchValue(prioMatch[2]).toUpperCase();
      const parts = rawVal.split(',').map((s) => s.trim()).filter(Boolean);
      const matched = [];
      for (const p of parts) {
        if (/^P[0-4]$/.test(p)) {
          matched.push(...expandPriorityComparison(parts.length === 1 ? op : '=', p));
        }
      }
      if (matched.length > 0 || (parts.length === 1 && /^P[0-4]$/.test(parts[0]))) {
        prioritiesSet = prioritiesSet
          ? new Set([...prioritiesSet].filter((x) => matched.includes(x)))
          : new Set(matched);
        continue;
      }
    }

    const waveMatch = tok.match(/^wave:(<=|>=|<|>|=)?(.+)$/i);
    if (waveMatch) {
      const op = waveMatch[1] || '=';
      const rawVal = unquoteSearchValue(waveMatch[2]);
      if (rawVal === '*') {
        waveWildcard = true;
        continue;
      }
      if ((op === '<=' || op === '<' || op === '>=' || op === '>') && /^\d+$/.test(rawVal)) {
        const bound = Number.parseInt(rawVal, 10);
        if (op === '<=') maxWaveInt = maxWaveInt === null ? bound : Math.min(maxWaveInt, bound);
        else if (op === '<') maxWaveInt = maxWaveInt === null ? bound - 1 : Math.min(maxWaveInt, bound - 1);
        else if (op === '>=') minWaveInt = minWaveInt === null ? bound : Math.max(minWaveInt, bound);
        else if (op === '>') minWaveInt = minWaveInt === null ? bound + 1 : Math.max(minWaveInt, bound + 1);
        const hi = maxWaveInt !== null ? Math.min(maxWaveInt, 20) : 12;
        const lo = minWaveInt !== null ? Math.max(1, minWaveInt) : 1;
        for (let w = lo; w <= hi; w += 1) {
          if (w >= 1) waveValues.add(String(w));
        }
        continue;
      }
      for (const part of splitCommaSearchValues(rawVal)) {
        if (part === '*') waveWildcard = true;
        else if (WAVE_VALUE_REGEX.test(part)) waveValues.add(part);
      }
      continue;
    }

    const bundleMatch = tok.match(/^bundle:(.+)$/i);
    if (bundleMatch) {
      for (const part of splitCommaSearchValues(bundleMatch[1])) {
        const clean = part.toLowerCase();
        if (ISSUE_BUNDLE_SLUG_RE.test(clean)) bundles.add(clean);
      }
      continue;
    }

    const modelMatch = tok.match(/^model:(.+)$/i);
    if (modelMatch) {
      for (const part of splitCommaSearchValues(modelMatch[1])) {
        const clean = part.toLowerCase();
        if (ISSUE_MODEL_TAG_RE.test(clean)) models.add(clean);
      }
      continue;
    }

    const negLabelMatch = tok.match(/^-label:(.+)$/i);
    if (negLabelMatch) {
      for (const part of splitCommaSearchValues(negLabelMatch[1])) {
        if (part) excludedLabels.add(part.toLowerCase());
      }
      continue;
    }

    const labelMatch = tok.match(/^label:(.+)$/i);
    if (labelMatch) {
      for (const part of splitCommaSearchValues(labelMatch[1])) {
        if (part) labels.add(part.toLowerCase());
      }
      continue;
    }

    const assigneeMatch = tok.match(/^assignee:(.+)$/i);
    if (assigneeMatch) {
      for (const part of splitCommaSearchValues(assigneeMatch[1])) {
        if (part) assignees.add(part);
      }
      continue;
    }

    textTerms.push(tok);
  }

  return {
    raw: trimmed,
    isEmpty: false,
    state,
    priorities: prioritiesSet ? Array.from(prioritiesSet) : null,
    waves: {
      wildcard: waveWildcard,
      values: Array.from(waveValues),
      maxWaveInt,
      minWaveInt
    },
    bundles: Array.from(bundles),
    models: Array.from(models),
    labels: Array.from(labels),
    excludedLabels: Array.from(excludedLabels),
    assignees: Array.from(assignees),
    unassigned,
    issueNumbers: Array.from(issueNumbers).sort((a, b) => a - b),
    textTerms
  };
}

/**
 * Compiles a user or Saved View search query into a server-side GitHub REST `/search/issues` `q` string
 * (`is:issue repo:owner/name ...`), translating Solony structured filters (`priority:<=P2`, `wave:*`,
 * `wave:3`, `bundle:<slug>`, `model:<tag>`) into native GitHub `label:` OR/AND qualifiers (#140).
 *
 * @param {{ owner: string, repo: string }} remoteInfo
 * @param {string} rawQuery
 * @param {{ state?: 'open' | 'closed' | 'all' | null, knownWaves?: string[] }} [options={}]
 * @returns {string}
 */
export function buildGitHubSearchQuery(remoteInfo, rawQuery, options = {}) {
  if (!remoteInfo || typeof remoteInfo !== 'object' || Array.isArray(remoteInfo) || typeof remoteInfo.owner !== 'string' || !remoteInfo.owner.trim() || typeof remoteInfo.repo !== 'string' || !remoteInfo.repo.trim()) {
    throw new TypeError('CRITICAL: remoteInfo with non-empty owner and repo strings is required.');
  }
  if (typeof rawQuery !== 'string') {
    throw new TypeError('CRITICAL: rawQuery must be a string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  const parsed = parseIssueSearchQuery(rawQuery);
  const parts = [`is:issue`, `repo:${remoteInfo.owner.trim()}/${remoteInfo.repo.trim()}`];

  const effectiveState = options.state !== undefined && options.state !== null
    ? options.state
    : parsed.state;
  if (effectiveState === 'open') {
    parts.push('is:open');
  } else if (effectiveState === 'closed') {
    parts.push('is:closed');
  }

  if (parsed.priorities !== null) {
    if (parsed.priorities.length === 0) {
      parts.push('label:__solony_impossible_priority__');
    } else {
      parts.push(`label:${parsed.priorities.map(formatGitHubLabelQualifierValue).join(',')}`);
    }
  }

  if (parsed.waves.wildcard) {
    const wavePool = new Set(DEFAULT_WILDCARD_WAVES);
    if (Array.isArray(options.knownWaves)) {
      for (const w of options.knownWaves) {
        if (typeof w === 'string' && w.trim() && WAVE_VALUE_REGEX.test(w.trim())) {
          wavePool.add(w.trim());
        }
      }
    }
    const waveLabels = Array.from(wavePool).map((w) => formatGitHubLabelQualifierValue(`wave:${w}`));
    parts.push(`label:${waveLabels.join(',')}`);
  } else if (parsed.waves.values.length > 0) {
    const waveLabels = parsed.waves.values.map((w) => formatGitHubLabelQualifierValue(`wave:${w}`));
    parts.push(`label:${waveLabels.join(',')}`);
  } else if (parsed.waves.maxWaveInt !== null && parsed.waves.maxWaveInt < 1) {
    parts.push('label:__solony_impossible_wave__');
  }

  if (parsed.bundles.length > 0) {
    parts.push(`label:${parsed.bundles.map((b) => formatGitHubLabelQualifierValue(`bundle:${b}`)).join(',')}`);
  }
  if (parsed.models.length > 0) {
    parts.push(`label:${parsed.models.map((m) => formatGitHubLabelQualifierValue(`model:${m}`)).join(',')}`);
  }
  if (parsed.labels.length > 0) {
    parts.push(`label:${parsed.labels.map(formatGitHubLabelQualifierValue).join(',')}`);
  }
  for (const ex of parsed.excludedLabels) {
    parts.push(`-label:${formatGitHubLabelQualifierValue(ex)}`);
  }
  if (parsed.unassigned) {
    parts.push('no:assignee');
  }
  for (const a of parsed.assignees) {
    const cleanA = unquoteSearchValue(a);
    if (cleanA) parts.push(`assignee:${/\s/.test(cleanA) ? `"${cleanA}"` : cleanA}`);
  }
  for (const num of parsed.issueNumbers) {
    parts.push(String(num));
  }
  for (const term of parsed.textTerms) {
    parts.push(term);
  }

  return parts.join(' ');
}

/**
 * Evaluates a parsed Solony/GitHub search query locally against an array of issues (used for offline
 * `.solony/issues.json` fallback, exact `#number` matching, and wildcard/inequality verification).
 *
 * @param {Array<object>} issues
 * @param {string} rawQuery
 * @param {{ stateOverride?: 'open' | 'closed' | 'all' | null, currentViewerLogin?: string | null }} [options={}]
 * @returns {Array<object>}
 */
export function filterIssuesBySearchQuery(issues, rawQuery, options = {}) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (typeof rawQuery !== 'string') {
    throw new TypeError('CRITICAL: rawQuery must be a string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  const parsed = parseIssueSearchQuery(rawQuery);
  const effectiveState = options.stateOverride !== undefined && options.stateOverride !== null
    ? options.stateOverride
    : parsed.state;
  const viewerLogin = typeof options.currentViewerLogin === 'string' && options.currentViewerLogin.trim()
    ? options.currentViewerLogin.trim().toLowerCase()
    : null;

  return issues.filter((rawIss) => {
    if (!rawIss || typeof rawIss !== 'object' || Array.isArray(rawIss)) return false;
    const iss = typeof rawIss.number === 'number' && Array.isArray(rawIss.labels)
      ? rawIss
      : categorizeIssue(rawIss);

    const isClosed = String(iss.state || 'OPEN').toUpperCase() === 'CLOSED';
    if (effectiveState === 'open' && isClosed) return false;
    if (effectiveState === 'closed' && !isClosed) return false;

    if (parsed.priorities !== null) {
      if (!iss.priority || !parsed.priorities.includes(String(iss.priority).toUpperCase())) {
        return false;
      }
    }

    if (parsed.waves.wildcard) {
      if (!iss.wave) return false;
    } else if (parsed.waves.maxWaveInt !== null || parsed.waves.minWaveInt !== null) {
      if (!iss.wave) return false;
      const leadMatch = String(iss.wave).match(/^(\d+)/);
      if (!leadMatch) return false;
      const wNum = Number.parseInt(leadMatch[1], 10);
      if (parsed.waves.maxWaveInt !== null && wNum > parsed.waves.maxWaveInt) return false;
      if (parsed.waves.minWaveInt !== null && wNum < parsed.waves.minWaveInt) return false;
    } else if (parsed.waves.values.length > 0) {
      const lowerWave = iss.wave ? String(iss.wave).toLowerCase() : '';
      if (!lowerWave || !parsed.waves.values.some((v) => v.toLowerCase() === lowerWave)) return false;
    }

    if (parsed.bundles.length > 0) {
      const b = iss.bundle ? String(iss.bundle).toLowerCase() : '';
      if (!b || !parsed.bundles.includes(b)) return false;
    }

    if (parsed.models.length > 0) {
      const m = iss.recommendedModel ? String(iss.recommendedModel).toLowerCase() : '';
      if (!m || !parsed.models.some((cand) => m === cand || m.startsWith(cand))) return false;
    }

    const labelSet = new Set((Array.isArray(iss.labels) ? iss.labels : []).map((l) => String(l).toLowerCase()));
    if (parsed.labels.length > 0) {
      if (!parsed.labels.some((l) => labelSet.has(l))) return false;
    }
    if (parsed.excludedLabels.length > 0) {
      if (parsed.excludedLabels.some((l) => labelSet.has(l))) return false;
    }

    if (parsed.unassigned) {
      if (Array.isArray(iss.assignees) && iss.assignees.length > 0) return false;
    }
    if (parsed.assignees.length > 0) {
      const issAssignees = Array.isArray(iss.assignees) ? iss.assignees.map((a) => String(a).toLowerCase()) : [];
      const wanted = parsed.assignees.map((a) => {
        const lower = a.toLowerCase();
        return (lower === '@me' && viewerLogin) ? viewerLogin : lower;
      });
      if (!wanted.includes('@me') && !wanted.some((w) => issAssignees.includes(w))) {
        return false;
      }
    }

    if (parsed.issueNumbers.length > 0) {
      const hayNum = `${iss.number} ${iss.title || ''}`.toLowerCase();
      const matchesNum = parsed.issueNumbers.some((n) => iss.number === n || hayNum.includes(String(n)));
      if (!matchesNum) return false;
    }

    if (parsed.textTerms.length > 0) {
      const hay = `${iss.key || `#${iss.number}`} #${iss.number} ${iss.title || ''} ${(iss.labels || []).join(' ')}`.toLowerCase();
      for (const rawTerm of parsed.textTerms) {
        if (/^in:/i.test(rawTerm) || /^sort:/i.test(rawTerm)) continue;
        const cleanTerm = unquoteSearchValue(rawTerm).toLowerCase();
        if (cleanTerm && !hay.includes(cleanTerm)) return false;
      }
    }

    return true;
  });
}

/**
 * Parses raw `gh api search/issues` stdout (plain JSON or `-i` with HTTP headers) into normalized
 * categorized issue items and total count metadata (#140).
 * Returns `null` when `rawOut` is empty or malformed.
 *
 * @param {string} rawOut
 * @returns {{ totalCount: number, incompleteResults: boolean, items: Array<object>, etag: string|null }|null}
 */
export function parseGitHubSearchIssuesResponse(rawOut) {
  if (typeof rawOut !== 'string') {
    throw new TypeError('CRITICAL: rawOut must be a string.');
  }
  if (!rawOut.trim()) return null;
  const { etag, body } = parseHttpHeadersAndBody(rawOut);
  if (!body.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.items)) {
    return null;
  }
  const items = [];
  for (const rawItem of parsed.items) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
    if (rawItem.pull_request) continue;
    try {
      items.push(categorizeIssue(rawItem));
    } catch {
      // Skip malformed item
    }
  }
  const rawTotal = parsed.total_count;
  const totalCount = (typeof rawTotal === 'number' && Number.isInteger(rawTotal) && rawTotal >= 0)
    ? Math.max(rawTotal, items.length)
    : items.length;
  return {
    totalCount,
    incompleteResults: Boolean(parsed.incomplete_results),
    items,
    etag: etag || null
  };
}

function buildRestSearchIssuesArgs(ghQuery, perPage, page, orderBy = null) {
  let suffix = '';
  if (orderBy === 'oldest') {
    suffix = '&sort=created&order=asc';
  } else if (orderBy === 'newest') {
    suffix = '&sort=created&order=desc';
  }
  return [
    'api',
    `search/issues?q=${encodeURIComponent(ghQuery)}&per_page=${perPage}&page=${page}${suffix}`
  ];
}

function overlayKnownHierarchyAndLocalState(items, root, remoteInfo) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const cachedEntry = issuesCache.get(root);
  const cachedByNum = new Map();
  if (cachedEntry && Array.isArray(cachedEntry.value)) {
    for (const c of cachedEntry.value) {
      if (c && typeof c.number === 'number') cachedByNum.set(c.number, c);
    }
  }
  const localByNum = new Map();
  const localFile = join(root, '.solony', 'issues.json');
  if (existsSync(localFile)) {
    const localData = readJsonSafe(localFile, null);
    if (Array.isArray(localData)) {
      for (const item of localData) {
        try {
          const cat = categorizeIssue(item);
          if (cat.state === 'CLOSED' && !cat.closedAt && cat.updatedAt && item && item.closedAt === undefined && item.closed_at === undefined) {
            cat.closedAt = cat.updatedAt;
          }
          localByNum.set(cat.number, cat);
        } catch { /* skip malformed */ }
      }
    }
  }

  const merged = items.map((iss) => {
    const cached = cachedByNum.get(iss.number);
    const local = localByNum.get(iss.number);
    const next = { ...iss };
    if (!next.url && remoteInfo?.webUrl) {
      next.url = `${remoteInfo.webUrl}/issues/${next.number}`;
    }
    if (!next.createdAt && cached && typeof cached.createdAt === 'string' && cached.createdAt) {
      next.createdAt = cached.createdAt;
    }
    if (!next.updatedAt && cached && typeof cached.updatedAt === 'string' && cached.updatedAt) {
      next.updatedAt = cached.updatedAt;
    }
    if (!next.closedAt && cached && typeof cached.closedAt === 'string' && cached.closedAt) {
      next.closedAt = cached.closedAt;
    }
    if (!next.parentIssueNumber && cached && Number.isInteger(cached.parentIssueNumber)) {
      next.parentIssueNumber = cached.parentIssueNumber;
    }
    if ((!Array.isArray(next.subIssues) || next.subIssues.length === 0) && cached && Array.isArray(cached.subIssues) && cached.subIssues.length > 0) {
      next.subIssues = cached.subIssues;
      next.subIssuesSummary = cached.subIssuesSummary || next.subIssuesSummary;
    }
    if (local && cachedEntry && getLocalIssuesMtimeMs(root) > (cachedEntry.localMtimeMs || 0)) {
      next.state = local.state || next.state;
      next.stateReason = local.stateReason || next.stateReason;
    }
    return next;
  });

  // Preserve search result ordering while assembling parent/child relationships when both appear
  const orderIndex = new Map(merged.map((it, idx) => [it.number, idx]));
  const assembled = assembleIssueHierarchy(merged);
  return assembled.sort((a, b) => (orderIndex.get(a.number) ?? 0) - (orderIndex.get(b.number) ?? 0));
}

/**
 * Executes a server-side GitHub REST `/search/issues` query for a Solony workspace with a 30s
 * query-keyed cache, in-flight deduplication, direct `#number` lookup augmentation, and graceful
 * local fallback when offline or rate-limited (#140).
 *
 * Returns the exact same paginated section contract as {@link paginateGitHubIssues} (`open`, `closed`,
 * `items`, `meta`, `version`) so the Sidecar UI can render search and Saved Views seamlessly.
 *
 * @param {string} canonicalRoot
 * @param {{
 *   query: string,
 *   section?: 'open' | 'closed' | 'completed' | 'all',
 *   page?: number,
 *   openPage?: number,
 *   closedPage?: number,
 *   pageSize?: number,
 *   cursor?: string | null,
 *   upToPage?: boolean,
 *   sort?: 'default' | 'wave',
 *   forceRefresh?: boolean,
 *   remoteInfo?: object | null,
 *   execFileFn?: Function,
 *   nowMs?: number
 * }} options
 * @returns {Promise<object>}
 */
export async function searchGitHubIssuesAsync(canonicalRoot, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (typeof options.query !== 'string' || !options.query.trim()) {
    throw new TypeError('CRITICAL: options.query must be a non-empty search string.');
  }
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }
  if (options.nowMs !== undefined && (typeof options.nowMs !== 'number' || !Number.isFinite(options.nowMs))) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }

  let section = 'all';
  if (options.section !== undefined && options.section !== null && options.section !== '') {
    if (typeof options.section !== 'string') {
      throw new TypeError("CRITICAL: options.section must be one of: 'open', 'closed', 'completed', 'all'.");
    }
    const normSec = options.section.trim().toLowerCase();
    if (normSec === 'completed') section = 'closed';
    else if (normSec === 'open' || normSec === 'closed' || normSec === 'all') section = normSec;
    else throw new TypeError("CRITICAL: options.section must be one of: 'open', 'closed', 'completed', 'all'.");
  }

  const parsePositiveInt = (val, name, fallback, maxVal = Infinity) => {
    if (val === undefined || val === null || val === '') return fallback;
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > maxVal) {
      throw new TypeError(`CRITICAL: options.${name} must be a positive integer${Number.isFinite(maxVal) ? ` <= ${maxVal}` : ''}.`);
    }
    return val;
  };

  const page = parsePositiveInt(options.page, 'page', 1);
  const openPage = parsePositiveInt(options.openPage, 'openPage', page);
  const closedPage = parsePositiveInt(options.closedPage, 'closedPage', page);
  const pageSize = parsePositiveInt(options.pageSize, 'pageSize', DEFAULT_ISSUES_PAGE_SIZE, MAX_SEARCH_PAGE_SIZE);

  let cursorOffset = null;
  if (options.cursor !== undefined && options.cursor !== null && options.cursor !== '') {
    if (typeof options.cursor !== 'string' || !ISSUES_CURSOR_RE.test(options.cursor.trim())) {
      throw new TypeError("CRITICAL: options.cursor must be a valid cursor string (e.g. 'o:50').");
    }
    cursorOffset = Number.parseInt(options.cursor.trim().slice(2), 10);
  }

  let sortMode = 'default';
  if (options.sort !== undefined && options.sort !== null && options.sort !== '') {
    if (options.sort !== 'default' && options.sort !== 'wave') {
      throw new TypeError("CRITICAL: options.sort must be 'default' or 'wave' when provided.");
    }
    sortMode = options.sort;
  }

  const hasExplicitGroupOrOrder =
    (options.groupBy !== undefined && options.groupBy !== null && options.groupBy !== '') ||
    (options.orderBy !== undefined && options.orderBy !== null && options.orderBy !== '');
  const groupBy = hasExplicitGroupOrOrder
    ? validateIssueGroupByOption(options.groupBy, sortMode === 'wave' ? 'wave' : DEFAULT_ISSUE_GROUP_BY)
    : null;
  const orderBy = hasExplicitGroupOrOrder
    ? validateIssueOrderByOption(options.orderBy, DEFAULT_ISSUE_ORDER_BY)
    : null;

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const cleanQuery = options.query.trim();
  const parsedQuery = parseIssueSearchQuery(cleanQuery);
  const upToPage = Boolean(options.upToPage);
  const forceRefresh = Boolean(options.forceRefresh);
  const now = options.nowMs !== undefined ? options.nowMs : Date.now();
  const runner = options.execFileFn || execFile;

  let remoteInfo = options.remoteInfo || null;
  if (!remoteInfo) {
    try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  }

  const runLocalFallback = () => {
    const cached = issuesCache.get(root);
    const localPool = cached && Array.isArray(cached.value)
      ? cached.value
      : collectIssues(root, remoteInfo, null);
    const matched = filterIssuesBySearchQuery(localPool, cleanQuery);
    const fallbackMeta = buildIssuesMeta(matched);
    const queryTag = createHash('sha1').update(cleanQuery).digest('hex').slice(0, 8);
    const paged = paginateGitHubIssues(matched, {
      section,
      page,
      openPage,
      closedPage,
      pageSize,
      ...(cursorOffset !== null ? { cursor: `o:${cursorOffset}` } : {}),
      upToPage,
      sort: sortMode,
      ...(groupBy ? { groupBy } : {}),
      ...(orderBy ? { orderBy } : {}),
      nowMs: now,
      meta: fallbackMeta,
      version: `${computeIssuesVersion(matched, fallbackMeta)}:q:${queryTag}`
    });
    return {
      ...paged,
      query: cleanQuery,
      isSearch: true,
      searchSource: 'local_fallback'
    };
  };

  if (!remoteInfo || !remoteInfo.owner || !remoteInfo.repo || isRateLimitBackoffActive(now)) {
    return runLocalFallback();
  }

  const knownWaves = [];
  const cachedWorkspaceIssues = issuesCache.get(root);
  if (cachedWorkspaceIssues && Array.isArray(cachedWorkspaceIssues.value)) {
    for (const iss of cachedWorkspaceIssues.value) {
      if (iss && typeof iss.wave === 'string' && iss.wave.trim()) {
        knownWaves.push(iss.wave.trim());
      }
    }
  }

  const fetchDirectIssueByNumber = async (issueNum) => {
    if (cachedWorkspaceIssues && Array.isArray(cachedWorkspaceIssues.value)) {
      const found = cachedWorkspaceIssues.value.find((i) => i && i.number === issueNum);
      if (found) return found;
    }
    const step = await runGhStepAsync(runner, root, ['api', `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNum}`], 4000);
    if (step.err || !step.stdout.trim()) return null;
    try {
      const rawObj = JSON.parse(parseHttpHeadersAndBody(step.stdout).body);
      if (!rawObj || typeof rawObj !== 'object' || rawObj.pull_request) return null;
      return categorizeIssue(rawObj);
    } catch {
      return null;
    }
  };

  const fetchSearchStatePage = async (targetState, pageNum) => {
    const ghQuery = buildGitHubSearchQuery(remoteInfo, cleanQuery, {
      state: targetState,
      knownWaves
    });
    const restSortKey = (orderBy === 'oldest' || orderBy === 'newest') ? `::order=${orderBy}` : '';
    const cacheKey = `${root}::q=${ghQuery}::per_page=${pageSize}::page=${pageNum}${restSortKey}`;
    const diskMtime = getLocalIssuesMtimeMs(root);

    if (!forceRefresh && !options.execFileFn) {
      const hit = searchIssuesCache.get(cacheKey);
      if (hit && (now - hit.at < SEARCH_CACHE_TTL_MS)) {
        const items = hit.localMtimeMs !== diskMtime
          ? overlayKnownHierarchyAndLocalState(hit.items, root, remoteInfo)
          : hit.items;
        return { items, totalCount: hit.totalCount, ghQuery, failed: false };
      }
    } else if (!forceRefresh && options.execFileFn && options.nowMs !== undefined) {
      const hit = searchIssuesCache.get(cacheKey);
      if (hit && (now - hit.at < SEARCH_CACHE_TTL_MS)) {
        return { items: hit.items, totalCount: hit.totalCount, ghQuery, failed: false };
      }
    }

    if (inflightSearch.has(cacheKey) && !forceRefresh) {
      return inflightSearch.get(cacheKey);
    }

    const runPromise = (async () => {
      const step = await runGhStepAsync(runner, root, buildRestSearchIssuesArgs(ghQuery, pageSize, pageNum, orderBy), 6000);
      if (step.rateLimited || step.err) {
        return { items: [], totalCount: 0, ghQuery, failed: true };
      }
      const parsedResp = parseGitHubSearchIssuesResponse(step.stdout);
      if (!parsedResp) {
        return { items: [], totalCount: 0, ghQuery, failed: true };
      }

      let items = overlayKnownHierarchyAndLocalState(parsedResp.items, root, remoteInfo);
      let totalCount = parsedResp.totalCount;

      // Ensure explicit `#number` queries always surface the exact issue on page 1 even if the number isn't in body text
      if (pageNum === 1 && parsedQuery.issueNumbers.length > 0) {
        const seenNums = new Set(items.map((i) => i.number));
        const prepended = [];
        for (const targetNum of parsedQuery.issueNumbers) {
          if (seenNums.has(targetNum)) continue;
          const direct = await fetchDirectIssueByNumber(targetNum);
          if (direct && filterIssuesBySearchQuery([direct], cleanQuery, { stateOverride: targetState }).length > 0) {
            prepended.push(direct);
            seenNums.add(targetNum);
          }
        }
        if (prepended.length > 0) {
          items = [...prepended, ...items];
          totalCount = Math.max(totalCount + prepended.length, items.length);
        }
      }

      searchIssuesCache.set(cacheKey, {
        at: now,
        localMtimeMs: diskMtime,
        items,
        totalCount
      });
      return { items, totalCount, ghQuery, failed: false };
    })().finally(() => {
      inflightSearch.delete(cacheKey);
    });

    inflightSearch.set(cacheKey, runPromise);
    return runPromise;
  };

  const buildEmptySlice = (secName) => ({
    section: secName,
    items: [],
    page: 1,
    pageSize,
    offset: 0,
    shownCount: 0,
    loadedCount: 0,
    totalCount: 0,
    hasMore: false,
    hasMoreRemote: false,
    nextPage: null,
    nextCursor: null
  });

  const buildRemoteSlice = async (secName, secPage, useCursorOffset) => {
    const targetState = secName === 'closed' ? 'closed' : 'open';
    if (parsedQuery.state === 'open' && targetState === 'closed') {
      return { slice: buildEmptySlice(secName), failed: false, ghQuery: '' };
    }
    if (parsedQuery.state === 'closed' && targetState === 'open') {
      return { slice: buildEmptySlice(secName), failed: false, ghQuery: '' };
    }

    const effectivePage = useCursorOffset !== null
      ? (Math.floor(useCursorOffset / pageSize) + 1)
      : secPage;
    const pagesToFetch = upToPage && useCursorOffset === null
      ? Array.from({ length: effectivePage }, (_, idx) => idx + 1)
      : [effectivePage];

    const pageResults = [];
    for (const p of pagesToFetch) {
      const res = await fetchSearchStatePage(targetState, p);
      if (res.failed) {
        return { slice: buildEmptySlice(secName), failed: true, ghQuery: res.ghQuery };
      }
      pageResults.push(res);
    }

    const seen = new Set();
    let mergedItems = [];
    let totalCount = 0;
    const lastGhQuery = pageResults[pageResults.length - 1]?.ghQuery || '';
    for (const pr of pageResults) {
      totalCount = Math.max(totalCount, pr.totalCount);
      for (const it of pr.items) {
        if (it && typeof it.number === 'number' && !seen.has(it.number)) {
          seen.add(it.number);
          mergedItems.push(it);
        }
      }
    }

    if (hasExplicitGroupOrOrder) {
      mergedItems = sortIssuesByGroupAndOrder(mergedItems, { groupBy, orderBy, nowMs: now });
    } else if (sortMode === 'wave') {
      mergedItems = sortIssuesByWave(mergedItems);
    }

    // Filter out sub-issues whose parent is already present in this slice so top-level rows expand cleanly
    const sliceNumSet = new Set(mergedItems.map((i) => i.number));
    const topItems = mergedItems.filter((i) => {
      const pNum = Number(i.parentIssueNumber);
      return !(Number.isInteger(pNum) && pNum > 0 && sliceNumSet.has(pNum));
    });

    const startOffset = useCursorOffset !== null
      ? useCursorOffset
      : (upToPage ? 0 : (effectivePage - 1) * pageSize);
    const shownCount = upToPage ? topItems.length : Math.min(startOffset + topItems.length, Math.max(totalCount, topItems.length));
    const effectiveTotal = Math.max(totalCount, shownCount);
    const hasMore = (effectivePage * pageSize) < effectiveTotal && pageResults[pageResults.length - 1].items.length > 0;
    const nextPage = hasMore ? (effectivePage + 1) : null;
    const nextCursor = hasMore ? `o:${effectivePage * pageSize}` : null;

    return {
      failed: false,
      ghQuery: lastGhQuery,
      slice: {
        section: secName,
        items: topItems,
        page: effectivePage,
        pageSize,
        offset: startOffset,
        shownCount,
        loadedCount: topItems.length,
        totalCount: effectiveTotal,
        hasMore,
        hasMoreRemote: hasMore,
        nextPage,
        nextCursor
      }
    };
  };

  const queryTag = createHash('sha1').update(`${cleanQuery}|${sortMode}|${groupBy || ''}|${orderBy || ''}`).digest('hex').slice(0, 8);

  if (section === 'open' || section === 'closed') {
    const res = await buildRemoteSlice(section, page, cursorOffset);
    if (res.failed) return runLocalFallback();
    const meta = buildIssuesMeta(
      res.slice.items,
      section === 'open' ? res.slice.totalCount : 0,
      section === 'closed' ? res.slice.totalCount : 0
    );
    const version = `${computeIssuesVersion(res.slice.items, meta)}:q:${queryTag}`;
    return {
      ...res.slice,
      meta,
      version,
      query: cleanQuery,
      compiledQuery: res.ghQuery,
      isSearch: true,
      searchSource: 'github_rest'
    };
  }

  const [openRes, closedRes] = await Promise.all([
    buildRemoteSlice('open', openPage, null),
    buildRemoteSlice('closed', closedPage, null)
  ]);
  if (openRes.failed || closedRes.failed) {
    return runLocalFallback();
  }

  const combinedItems = [...openRes.slice.items, ...closedRes.slice.items];
  const meta = buildIssuesMeta(combinedItems, openRes.slice.totalCount, closedRes.slice.totalCount);
  const version = `${computeIssuesVersion(combinedItems, meta)}:q:${queryTag}`;
  return {
    section: 'all',
    open: openRes.slice,
    closed: closedRes.slice,
    issues: combinedItems,
    meta,
    version,
    query: cleanQuery,
    compiledQuery: openRes.ghQuery || closedRes.ghQuery,
    isSearch: true,
    searchSource: 'github_rest'
  };
}
