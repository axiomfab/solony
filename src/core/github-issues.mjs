import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath, ensureGitExclude } from './git-resolver.mjs';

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
const RATE_LIMIT_BACKOFF_MS = 5 * 60_000;
export const DEFAULT_OPEN_ISSUES_LIMIT = 300;
export const DEFAULT_CLOSED_ISSUES_LIMIT = 50;
export const MAX_OPEN_ISSUES_LIMIT = 1000;
export const MAX_CLOSED_ISSUES_LIMIT = 500;
export const DEFAULT_ISSUES_PAGE_SIZE = 50;
export const MAX_ISSUES_PAGE_SIZE = 200;
const GRAPHQL_PAGE_SIZE = 100;
const remoteCache = new Map();
const issuesCache = new Map();
const issuesEtagCache = new Map();
const inflightRefresh = new Map();
let rateLimitedUntilMs = 0;

function buildIssueListArgs(state, limit) {
  return ['issue', 'list', '--state', state, '--json', 'number,title,state,stateReason,labels,url', '--limit', String(limit)];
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
  '        labels(first: 20) { nodes { name } }',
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
  '        labels(first: 20) { nodes { name } }',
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
  '        labels(first: 20) { nodes { name } }',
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
  '        labels(first: 20) { nodes { name } }',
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

function buildGraphqlIssuesArgs(remoteInfo, openFirst = GRAPHQL_PAGE_SIZE, closedFirst = DEFAULT_CLOSED_ISSUES_LIMIT) {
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
    `query=${GH_GRAPHQL_ISSUES_QUERY}`
  ];
}

function buildGraphqlOpenIssuesPageArgs(remoteInfo, first, after) {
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
    `query=${GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY}`
  ];
}

function buildGraphqlClosedIssuesPageArgs(remoteInfo, first, after) {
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
    `query=${GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY}`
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

  return {
    number: node.number,
    title: node.title,
    state: node.state,
    stateReason: normalizeIssueStateReason(node.stateReason ?? node.state_reason),
    url: node.url,
    labels,
    parentIssueNumber,
    subIssues: subIssueNodes,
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
  const byNumber = new Map();
  for (let i = 0; i < issues.length; i += 1) {
    const item = issues[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new TypeError(`CRITICAL: issues[${i}] must be a non-null plain object.`);
    }
    const cat = categorizeIssue(item);
    byNumber.set(cat.number, cat);
  }

  const childrenMap = new Map();
  const registerChild = (parentNum, childObj) => {
    if (!Number.isInteger(parentNum) || parentNum <= 0 || !childObj || childObj.number === parentNum) return;
    if (!childrenMap.has(parentNum)) childrenMap.set(parentNum, new Map());
    const childMap = childrenMap.get(parentNum);
    const normalizedChild = childObj.parentIssueNumber === parentNum
      ? childObj
      : { ...childObj, parentIssueNumber: parentNum };
    childMap.set(normalizedChild.number, normalizedChild);
    const topEntry = byNumber.get(normalizedChild.number);
    if (topEntry && !topEntry.parentIssueNumber) {
      byNumber.set(normalizedChild.number, { ...topEntry, parentIssueNumber: parentNum });
    }
  };

  for (const issue of byNumber.values()) {
    if (Number.isInteger(issue.parentIssueNumber) && issue.parentIssueNumber > 0 && byNumber.has(issue.parentIssueNumber)) {
      registerChild(issue.parentIssueNumber, issue);
    }
    if (Array.isArray(issue.subIssues)) {
      for (const sub of issue.subIssues) {
        registerChild(issue.number, sub);
      }
    }
  }

  const buildSubTree = (parentNum, depth, visited) => {
    if (depth >= MAX_SUBISSUE_DEPTH) return [];
    const childMap = childrenMap.get(parentNum);
    if (!childMap || childMap.size === 0) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(parentNum);

    const children = [];
    const sortedNums = Array.from(childMap.keys()).sort((a, b) => a - b);
    for (const childNum of sortedNums) {
      if (nextVisited.has(childNum)) continue;
      const baseChild = byNumber.get(childNum) || childMap.get(childNum);
      const nestedSubs = buildSubTree(childNum, depth + 1, nextVisited);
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
        subIssues: nestedSubs,
        subIssuesSummary
      });
    }
    return children;
  };

  const assembled = [];
  for (const issue of byNumber.values()) {
    const subIssues = buildSubTree(issue.number, 0, new Set());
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
  return assembled.sort((a, b) => a.number - b.number);
}

export function clearGitHubIssuesCache() {
  remoteCache.clear();
  issuesCache.clear();
  issuesEtagCache.clear();
  inflightRefresh.clear();
  rateLimitedUntilMs = 0;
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
    hasher.update(`${iss.number ?? ''}|${iss.state ?? ''}|${iss.stateReason ?? ''}|${iss.title ?? ''}|${labelStr}|${iss.parentIssueNumber ?? ''}|${subLen}\n`);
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
  if (sortMode === 'wave') {
    topLevel = sortIssuesByWave(topLevel);
  }

  const openList = topLevel.filter((i) => String(i.state || 'OPEN').toUpperCase() !== 'CLOSED');
  const closedList = topLevel.filter((i) => String(i.state || 'OPEN').toUpperCase() === 'CLOSED');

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
  const args = section === 'open'
    ? buildGraphqlOpenIssuesPageArgs(remoteInfo, count, pageInfo.endCursor)
    : buildGraphqlClosedIssuesPageArgs(remoteInfo, count, pageInfo.endCursor);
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
  if (typeof text !== 'string') {
    throw new TypeError('CRITICAL: text must be a string.');
  }
  if (!text.trim()) return [];

  const issues = new Set();
  const patterns = [
    /(?:^|[^\w])#(\d+)\b/g,
    /(?:^|[^\w])(?:GH|issue)[-_](\d+)\b/gi,
    /https?:\/\/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)\b/gi
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(text)) !== null) {
      const num = parseInt(match[1], 10);
      if (!Number.isNaN(num) && num > 0) issues.add(num);
    }
  }
  return Array.from(issues).sort((a, b) => a - b);
}

/**
 * Normalizes single or multiple GitHub issue references into a deduplicated,
 * numerically sorted array of canonical `#N` strings (e.g. `['#33', '#34']`).
 *
 * Accepts `null`/`undefined` (returning `[]`), a positive integer (`33`), a comma-,
 * space-, semicolon-, or bracket-separated string (`'#33, #34'`, `'[#33][#34]'`),
 * or an Array of strings/positive integers. Throws on unsupported types or invalid tokens.
 *
 * @param {string|number|Array<string|number>|null|undefined} input - Raw issue reference(s).
 * @returns {string[]} Deduplicated, ascending `#N` issue identifiers.
 */
export function normalizeSessionIssues(input) {
  if (input === null || input === undefined) {
    return [];
  }

  const numbers = new Set();
  const addNumber = (num) => {
    if (!Number.isInteger(num) || num <= 0) {
      throw new RangeError(`CRITICAL: Issue number must be a positive integer, received ${num}.`);
    }
    numbers.add(num);
  };

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !Number.isInteger(input) || input <= 0) {
      throw new RangeError(`CRITICAL: Issue number must be a positive integer, received ${input}.`);
    }
    return [`#${input}`];
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return [];
    }
    const normalizedText = trimmed.replace(/\]\s*\[/g, ' ');
    const tokens = normalizedText.split(/[\s,;]+/).filter(Boolean);
    if (tokens.length === 0) {
      throw new Error(`CRITICAL: Invalid GitHub issue reference '${input}'. Expected '#N' or comma-separated positive integers.`);
    }
    for (const rawToken of tokens) {
      const token = rawToken.replace(/^\[+|\]+$/g, '').trim();
      if (!token) {
        throw new Error(`CRITICAL: Invalid GitHub issue reference '${input}'. Expected '#N' or comma-separated positive integers.`);
      }
      const urlMatch = token.match(/^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/([1-9]\d*)\/?$/i);
      const refMatch = token.match(/^(?:#|GH-|issue-)?([1-9]\d*)$/i);
      const numStr = urlMatch ? urlMatch[1] : (refMatch ? refMatch[1] : null);
      if (!numStr) {
        throw new Error(`CRITICAL: Invalid GitHub issue reference '${token}'. Expected '#N' or positive integer.`);
      }
      addNumber(Number.parseInt(numStr, 10));
    }
    return Array.from(numbers).sort((a, b) => a - b).map((n) => `#${n}`);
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
        addNumber(Number.parseInt(ref.slice(1), 10));
      }
    }
    return Array.from(numbers).sort((a, b) => a - b).map((n) => `#${n}`);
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

function categorizeIssueAtDepth(issue, depth) {
  if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
    throw new TypeError('CRITICAL: issue must be a non-array object.');
  }
  let rawNum = issue.number;
  if (typeof rawNum === 'string') {
    const cleanStr = rawNum.trim().replace(/^#/, '');
    rawNum = /^\d+$/.test(cleanStr) ? parseInt(cleanStr, 10) : NaN;
  }
  if (typeof rawNum !== 'number' || !Number.isInteger(rawNum) || rawNum <= 0) {
    throw new TypeError('CRITICAL: issue must have a positive integer number.');
  }

  const title = typeof issue.title === 'string' ? issue.title : '';
  const state = String(issue.state || 'OPEN').toUpperCase() === 'CLOSED' ? 'CLOSED' : 'OPEN';
  const rawStateReason = issue.stateReason !== undefined ? issue.stateReason : issue.state_reason;
  const stateReason = typeof rawStateReason === 'string' ? normalizeIssueStateReason(rawStateReason) : null;
  const url = typeof issue.url === 'string' && issue.url.trim() ? issue.url.trim() : '';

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

  const parentIssueNumber = parseOptionalPositiveIssueNumber(
    issue.parentIssueNumber !== undefined ? issue.parentIssueNumber : issue.parent?.number
  );

  const subIssues = (depth < MAX_SUBISSUE_DEPTH && Array.isArray(issue.subIssues))
    ? issue.subIssues
        .filter((sub) => sub && typeof sub === 'object' && !Array.isArray(sub))
        .map((sub) => {
          const normalizedSub = categorizeIssueAtDepth(sub, depth + 1);
          return normalizedSub.parentIssueNumber ? normalizedSub : { ...normalizedSub, parentIssueNumber: rawNum };
        })
    : [];

  let subIssuesSummary = null;
  if (subIssues.length > 0) {
    const completed = subIssues.filter((s) => s.state === 'CLOSED').length;
    const total = subIssues.length;
    subIssuesSummary = {
      total,
      completed,
      percent: Math.round((completed / total) * 100)
    };
  } else if (issue.subIssuesSummary && typeof issue.subIssuesSummary === 'object' && !Array.isArray(issue.subIssuesSummary)) {
    const total = Number(issue.subIssuesSummary.total) || 0;
    const completed = Math.min(total, Math.max(0, Number(issue.subIssuesSummary.completed) || 0));
    if (total > 0) {
      subIssuesSummary = {
        total,
        completed,
        percent: Math.round((completed / total) * 100)
      };
    }
  }

  return {
    number: rawNum,
    title,
    state,
    stateReason,
    type,
    url,
    labels: labelNames,
    displayLabels: parsedLabels.displayLabels,
    recommendedModel,
    wave,
    executionMode,
    bundle,
    priority,
    parentIssueNumber,
    subIssues,
    subIssuesSummary
  };
}

export function categorizeIssue(issue) {
  return categorizeIssueAtDepth(issue, 0);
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
    const sortedMembers = [...members].sort((a, b) => a.number - b.number);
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
    summaries.push({
      bundle,
      wave: effectiveWave,
      recommendedModel: bestModel,
      executionMode: modeMember ? modeMember.executionMode : null,
      openIssueNumbers: openMembers.map((m) => m.number),
      closedIssueNumbers: closedMembers.map((m) => m.number),
      issueNumbers: sortedMembers.map((m) => m.number),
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

  const extractSessionIssueNums = (proj) => {
    const nums = new Set();
    const rawEntries = [
      ...(Array.isArray(proj?.issues) ? proj.issues : []),
      ...(proj?.issue !== undefined && proj?.issue !== null ? [proj.issue] : [])
    ];
    for (const entry of rawEntries) {
      if (typeof entry === 'number' && Number.isInteger(entry) && entry > 0) {
        nums.add(entry);
      } else if (typeof entry === 'string' && entry.trim()) {
        const clean = entry.trim();
        if (/^[1-9]\d*$/.test(clean)) {
          nums.add(parseInt(clean, 10));
        } else {
          for (const n of extractIssueReferences(clean)) nums.add(n);
        }
      }
    }
    return nums;
  };

  const projectsByIssue = new Map();
  for (const proj of atomicProjects) {
    if (!proj || typeof proj !== 'object') continue;
    for (const num of extractSessionIssueNums(proj)) {
      if (!projectsByIssue.has(num)) projectsByIssue.set(num, []);
      projectsByIssue.get(num).push({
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
    const normalized = (typeof iss.number === 'number' && Array.isArray(iss.displayLabels))
      ? iss
      : categorizeIssueAtDepth(iss, depth);
    const linkedAtomics = projectsByIssue.get(normalized.number) || [];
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

  const updateIssueTree = (iss) => {
    if (!iss || typeof iss !== 'object') return iss;
    let updated = iss.number === parsedNum
      ? { ...iss, state: nextState, stateReason: resolvedReason }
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
      nextList.push(categorizeIssue({ number: parsedNum, title: `#${parsedNum}`, state: nextState, stateReason: resolvedReason, url: fallbackUrl }));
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
          return { ...iss, state: nextState, stateReason: resolvedReason };
        }
        return iss;
      });
      if (!foundLocal) {
        updatedLocal.push({ number: parsedNum, title: `#${parsedNum}`, state: nextState, stateReason: resolvedReason, ...(fallbackUrl ? { url: fallbackUrl } : {}) });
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
