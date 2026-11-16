import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { ensureGitExclude } from './git-resolver.mjs';
import {
  categorizeIssue,
  clearGitHubIssuesCache,
  fetchGitHubIssues,
  getRepoRemoteInfo,
  normalizeSessionIssues
} from './github-issues.mjs';
import { resolveSolonyWorkspace } from './roadmap-mutations.mjs';

/**
 * Validated GitHub Issue reads and close/reopen mutations backing the Solony MCP service.
 * Every state mutation runs `gh issue <close|reopen>` and immediately updates `.solony/issues.json`
 * so the Solony UI and issue caches reflect changes without waiting for the 60s TTL.
 */

/** Allowed issue state filter values for `listWorkspaceIssues`. */
export const ISSUE_FILTER_STATES = Object.freeze(['OPEN', 'CLOSED', 'ALL']);

/** Allowed issue category filter values for `listWorkspaceIssues`. */
export const ISSUE_TYPES = Object.freeze(['bug', 'feature', 'task']);

/**
 * Validates that `obj` is a non-null plain object.
 * @param {unknown} obj
 * @param {string} label
 * @returns {Record<string, unknown>}
 */
function requirePlainObject(obj, label) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new TypeError(`CRITICAL: ${label} must be a non-null plain object.`);
  }
  return /** @type {Record<string, unknown>} */ (obj);
}

/**
 * Parses and validates a single positive GitHub issue number (`56`, `"#56"`, `"GH-56"`).
 * @param {unknown} raw
 * @returns {number}
 */
function parseSingleIssueNumber(raw) {
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw new TypeError('CRITICAL: issueNumber must be a positive integer or "#N" string.');
  }
  const normalized = normalizeSessionIssues(raw);
  if (normalized.length !== 1) {
    throw new TypeError(`CRITICAL: issueNumber must reference exactly one positive issue number, received '${raw}'.`);
  }
  return Number.parseInt(normalized[0].slice(1), 10);
}

/**
 * Reads normalized existing issues from `<canonicalRoot>/.solony/issues.json`.
 * @param {string} canonicalRoot
 * @returns {Array<Record<string, unknown>>}
 */
function readExistingLocalIssues(canonicalRoot) {
  const localFile = join(canonicalRoot, '.solony', 'issues.json');
  if (!existsSync(localFile)) return [];
  const raw = readJsonSafe(localFile, null);
  if (!Array.isArray(raw)) return [];
  const entries = [];
  for (const item of raw) {
    try {
      entries.push(categorizeIssue(item));
    } catch { /* skip malformed entry */ }
  }
  return entries;
}

/**
 * Atomically writes `.solony/issues.json` and ensures `.git/info/exclude` ignores it.
 * @param {string} canonicalRoot
 * @param {Array<Record<string, unknown>>} issues
 * @returns {void}
 */
function persistIssuesSnapshot(canonicalRoot, issues) {
  ensureGitExclude(canonicalRoot);
  writeJsonAtomic(join(canonicalRoot, '.solony', 'issues.json'), issues);
}

/**
 * Lists GitHub issues for the workspace via Solony's GitHub integration, optionally filtering
 * by state (`OPEN` | `CLOSED` | `ALL`) and/or type (`bug` | `feature` | `task`).
 * @param {string} workspacePath
 * @param {{ state?: 'OPEN'|'CLOSED'|'ALL', type?: 'bug'|'feature'|'task', forceRefresh?: boolean, execFn?: Function }} [options={}]
 * @returns {{ canonicalRoot: string, counts: { total: number, open: number, closed: number, bugs: number, features: number, tasks: number }, issues: Array<Record<string, unknown>> }}
 */
export function listWorkspaceIssues(workspacePath, options = {}) {
  const opts = requirePlainObject(options, 'options');
  let filterState = 'ALL';
  if (opts.state !== undefined) {
    if (typeof opts.state !== 'string') {
      throw new TypeError(`CRITICAL: options.state must be one of ${ISSUE_FILTER_STATES.join(', ')}.`);
    }
    const candidate = opts.state.trim().toUpperCase();
    if (!ISSUE_FILTER_STATES.includes(candidate)) {
      throw new TypeError(`CRITICAL: options.state must be one of ${ISSUE_FILTER_STATES.join(', ')}.`);
    }
    filterState = candidate;
  }

  let filterType = null;
  if (opts.type !== undefined) {
    if (typeof opts.type !== 'string') {
      throw new TypeError(`CRITICAL: options.type must be one of ${ISSUE_TYPES.join(', ')}.`);
    }
    const candidate = opts.type.trim().toLowerCase();
    if (!ISSUE_TYPES.includes(candidate)) {
      throw new TypeError(`CRITICAL: options.type must be one of ${ISSUE_TYPES.join(', ')}.`);
    }
    filterType = candidate;
  }

  if (opts.forceRefresh !== undefined && typeof opts.forceRefresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.forceRefresh must be a boolean when provided.');
  }
  if (opts.execFn !== undefined && typeof opts.execFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFn must be a function when provided.');
  }

  const { canonicalRoot } = resolveSolonyWorkspace(workspacePath);
  const fetchOpts = {
    forceRefresh: Boolean(opts.forceRefresh),
    ...(opts.execFn ? { execFn: /** @type {Function} */ (opts.execFn) } : {})
  };
  const allIssues = fetchGitHubIssues(canonicalRoot, fetchOpts);
  if (opts.forceRefresh === true) {
    persistIssuesSnapshot(canonicalRoot, allIssues);
  }

  const counts = {
    total: allIssues.length,
    open: allIssues.filter((i) => i.state === 'OPEN').length,
    closed: allIssues.filter((i) => i.state === 'CLOSED').length,
    bugs: allIssues.filter((i) => i.type === 'bug').length,
    features: allIssues.filter((i) => i.type === 'feature').length,
    tasks: allIssues.filter((i) => i.type === 'task').length
  };

  let filtered = filterState === 'ALL'
    ? allIssues
    : allIssues.filter((i) => i.state === filterState);
  if (filterType) {
    filtered = filtered.filter((i) => i.type === filterType);
  }

  return { canonicalRoot, counts, issues: filtered };
}

/**
 * Executes `gh issue <close|reopen>` and immediately updates `.solony/issues.json` and the cache.
 * Fails fast without mutating `.solony/issues.json` if the `gh` CLI invocation fails.
 * @param {string} workspacePath
 * @param {{ issueNumber: number|string, comment?: string|null, execFn?: Function }} params
 * @param {'CLOSED'|'OPEN'} targetState
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, comment: string }}
 */
function mutateWorkspaceIssueState(workspacePath, params, targetState) {
  const input = requirePlainObject(params, 'params');
  const issueNumber = parseSingleIssueNumber(input.issueNumber);

  if (input.comment !== undefined && input.comment !== null && typeof input.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }

  const { canonicalRoot } = resolveSolonyWorkspace(workspacePath);
  const subcmd = targetState === 'CLOSED' ? 'close' : 'reopen';
  const cleanComment = typeof input.comment === 'string' ? input.comment.trim() : '';
  const ghArgs = ['issue', subcmd, String(issueNumber)];
  if (cleanComment) {
    ghArgs.push('--comment', cleanComment);
  }

  const exec = /** @type {Function} */ (input.execFn || execFileSync);
  try {
    exec('gh', ghArgs, {
      cwd: canonicalRoot,
      encoding: 'utf8',
      timeout: 8000,
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (err) {
    const rawDetail = (err && typeof err === 'object' && ('stderr' in err || 'stdout' in err || 'message' in err))
      ? (/** @type {{ stderr?: unknown, stdout?: unknown, message?: unknown }} */ (err).stderr
        || /** @type {{ stdout?: unknown }} */ (err).stdout
        || /** @type {{ message?: unknown }} */ (err).message)
      : err;
    const detail = String(rawDetail || 'gh command failed').trim().split(/\r?\n/)[0];
    throw new Error(`CRITICAL: Failed to ${subcmd} GitHub issue #${issueNumber}: ${detail}`);
  }

  const existingLocal = readExistingLocalIssues(canonicalRoot);
  const fetched = fetchGitHubIssues(canonicalRoot, {
    forceRefresh: true,
    ...(input.execFn ? { execFn: /** @type {Function} */ (input.execFn) } : {})
  });

  const mergedMap = new Map();
  for (const item of existingLocal) mergedMap.set(item.number, item);
  for (const item of fetched) mergedMap.set(item.number, item);

  const existingEntry = mergedMap.get(issueNumber);
  if (existingEntry) {
    mergedMap.set(issueNumber, { ...existingEntry, state: targetState });
  } else {
    let remoteInfo = null;
    try {
      remoteInfo = getRepoRemoteInfo(canonicalRoot);
    } catch { /* optional remote */ }
    const fallbackUrl = remoteInfo ? `${remoteInfo.webUrl}/issues/${issueNumber}` : '';
    mergedMap.set(issueNumber, categorizeIssue({
      number: issueNumber,
      title: `#${issueNumber}`,
      state: targetState,
      url: fallbackUrl,
      labels: []
    }));
  }

  const refreshedList = Array.from(mergedMap.values()).sort((a, b) => a.number - b.number);
  persistIssuesSnapshot(canonicalRoot, refreshedList);
  clearGitHubIssuesCache();

  const updatedIssue = /** @type {Record<string, unknown>} */ (mergedMap.get(issueNumber));
  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: updatedIssue,
    comment: cleanComment
  };
}

/**
 * Closes a GitHub issue via `gh issue close <number>` (with optional `--comment`) and
 * immediately refreshes `.solony/issues.json`.
 * @param {string} workspacePath
 * @param {{ issueNumber: number|string, comment?: string|null, execFn?: Function }} params
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, comment: string }}
 */
export function closeWorkspaceIssue(workspacePath, params) {
  return mutateWorkspaceIssueState(workspacePath, params, 'CLOSED');
}

/**
 * Reopens a closed GitHub issue via `gh issue reopen <number>` (with optional `--comment`) and
 * immediately refreshes `.solony/issues.json`.
 * @param {string} workspacePath
 * @param {{ issueNumber: number|string, comment?: string|null, execFn?: Function }} params
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, comment: string }}
 */
export function reopenWorkspaceIssue(workspacePath, params) {
  return mutateWorkspaceIssueState(workspacePath, params, 'OPEN');
}
