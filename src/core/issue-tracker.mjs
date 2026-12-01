import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { computeIssuesVersion } from './github-issues.mjs';
import { DEFAULT_ISSUE_TRACKER } from './initializers.mjs';
import { githubTrackerProvider } from './trackers/github-tracker.mjs';
import { linearTrackerProvider } from './trackers/linear-tracker.mjs';

/**
 * Pluggable `IssueTrackerProvider` contract & registry for GitHub, Linear, and future trackers
 * (e.g., Buganizer `b/123456789`, Jira).
 */

export const ISSUE_TRACKER_CAPABILITY_KEYS = Object.freeze([
  'milestones',
  'subIssues',
  'nativePriority',
  'branchName'
]);

export const REQUIRED_TRACKER_METHODS = Object.freeze([
  'parseKey',
  'formatKey',
  'extractKeys',
  'getIssues',
  'refreshInBackground',
  'searchAndPaginate',
  'getStatus',
  'createIssue',
  'updateIssue',
  'closeIssue',
  'reopenIssue'
]);

const TRACKER_ID_RE = /^[a-z][a-z0-9_-]*$/;

/** @type {Map<string, object>} */
const trackerRegistry = new Map();

function normalizeTrackerId(id, paramName = 'id') {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError(`CRITICAL: ${paramName} must be a non-empty string.`);
  }
  const normalized = id.trim().toLowerCase();
  if (!TRACKER_ID_RE.test(normalized)) {
    throw new TypeError(`CRITICAL: ${paramName} '${id}' must be a lowercase alphanumeric slug (e.g. "github", "linear", "buganizer").`);
  }
  return normalized;
}

/**
 * Validates that a candidate provider object strictly implements the `IssueTrackerProvider` contract.
 * Throws `TypeError` with `CRITICAL:` prefix on any violation.
 *
 * @param {object} provider
 * @returns {true}
 */
export function validateIssueTrackerProvider(provider) {
  if (!provider || typeof provider !== 'object' || Array.isArray(provider)) {
    throw new TypeError('CRITICAL: provider must be a non-null plain object.');
  }
  normalizeTrackerId(provider.id, 'provider.id');
  if (typeof provider.displayName !== 'string' || !provider.displayName.trim()) {
    throw new TypeError('CRITICAL: provider.displayName must be a non-empty string.');
  }
  if (!provider.capabilities || typeof provider.capabilities !== 'object' || Array.isArray(provider.capabilities)) {
    throw new TypeError('CRITICAL: provider.capabilities must be a non-null plain object.');
  }
  for (const capKey of ISSUE_TRACKER_CAPABILITY_KEYS) {
    if (typeof provider.capabilities[capKey] !== 'boolean') {
      throw new TypeError(`CRITICAL: provider.capabilities.${capKey} must be a boolean.`);
    }
  }
  for (const method of REQUIRED_TRACKER_METHODS) {
    if (typeof provider[method] !== 'function') {
      throw new TypeError(`CRITICAL: provider.${method} must be a function.`);
    }
  }
  if (provider.clearCache !== undefined && typeof provider.clearCache !== 'function') {
    throw new TypeError('CRITICAL: provider.clearCache must be a function when provided.');
  }
  return true;
}

/**
 * Normalizes any provider issue/pagination result to the strict unified shape:
 * `{ provider, issues, milestones, meta, version, open, closed, items, ... }`.
 *
 * @param {object} result
 * @param {string} providerId
 * @returns {object}
 */
export function normalizeTrackerIssuesResult(result, providerId) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new TypeError('CRITICAL: result must be a non-null plain object.');
  }
  const normalizedId = normalizeTrackerId(providerId, 'providerId');
  const issues = Array.isArray(result.issues)
    ? result.issues
    : (Array.isArray(result.items) ? result.items : []);
  const items = Array.isArray(result.items) ? result.items : issues;
  const milestones = Array.isArray(result.milestones) ? result.milestones : [];
  const meta = (result.meta && typeof result.meta === 'object' && !Array.isArray(result.meta))
    ? result.meta
    : null;
  const version = (typeof result.version === 'string' && result.version.trim())
    ? result.version.trim()
    : computeIssuesVersion(issues, meta);
  const open = (result.open !== undefined && result.open !== null && typeof result.open === 'object')
    ? result.open
    : issues.filter((i) => String(i?.state || 'OPEN').toUpperCase() !== 'CLOSED');
  const closed = (result.closed !== undefined && result.closed !== null && typeof result.closed === 'object')
    ? result.closed
    : issues.filter((i) => String(i?.state || 'OPEN').toUpperCase() === 'CLOSED');

  return {
    ...result,
    provider: normalizedId,
    issues,
    milestones,
    meta,
    version,
    open,
    closed,
    items
  };
}

/**
 * Registers an `IssueTrackerProvider` under `id` in the global tracker registry.
 *
 * @param {string} id
 * @param {object} provider
 * @returns {object}
 */
export function registerIssueTracker(id, provider) {
  const normalizedId = normalizeTrackerId(id, 'id');
  validateIssueTrackerProvider(provider);
  const providerId = provider.id.trim().toLowerCase();
  if (providerId !== normalizedId) {
    throw new TypeError(`CRITICAL: provider.id ('${providerId}') must match registration id ('${normalizedId}').`);
  }
  trackerRegistry.set(normalizedId, provider);
  return provider;
}

/**
 * Unregisters an `IssueTrackerProvider` by `id`. Primarily useful for test cleanup of custom providers.
 *
 * @param {string} id
 * @returns {boolean}
 */
export function unregisterIssueTracker(id) {
  const normalizedId = normalizeTrackerId(id, 'id');
  return trackerRegistry.delete(normalizedId);
}

/**
 * Returns whether an `IssueTrackerProvider` with `id` is currently registered.
 *
 * @param {string} id
 * @returns {boolean}
 */
export function hasIssueTracker(id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError('CRITICAL: id must be a non-empty string.');
  }
  return trackerRegistry.has(id.trim().toLowerCase());
}

/**
 * Retrieves a registered `IssueTrackerProvider` by `id`.
 * Throws `Error` with `CRITICAL:` prefix when `id` is unknown.
 *
 * @param {string} id
 * @returns {object}
 */
export function getIssueTracker(id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError('CRITICAL: id must be a non-empty string.');
  }
  const normalized = id.trim().toLowerCase();
  const provider = trackerRegistry.get(normalized);
  if (!provider) {
    const available = Array.from(trackerRegistry.keys()).sort().join(', ');
    throw new Error(`CRITICAL: Issue tracker provider '${id}' is not registered. Available: ${available || '(none)'}.`);
  }
  return provider;
}

/**
 * Lists metadata descriptors for all registered issue tracker providers.
 *
 * @returns {Array<{ id: string, displayName: string, capabilities: object, keyPlaceholder: string }>}
 */
export function listIssueTrackers() {
  return Array.from(trackerRegistry.values()).map((provider) => ({
    id: provider.id,
    displayName: provider.displayName,
    capabilities: { ...provider.capabilities },
    keyPlaceholder: typeof provider.keyPlaceholder === 'string' && provider.keyPlaceholder.trim()
      ? provider.keyPlaceholder.trim()
      : 'Search issue key or title…'
  }));
}

/**
 * Resolves the active `IssueTrackerProvider` for a Solony workspace root.
 * Checks `options.issueTracker`, `options.workspace.issueTracker`, and `<canonicalRoot>/.solony/workspace.json`,
 * falling back cleanly to the default `'github'` provider unless `options.strict === true`.
 *
 * @param {string} canonicalRoot
 * @param {{ issueTracker?: string|null, workspace?: object|null, strict?: boolean }} [options={}]
 * @returns {object}
 */
export function resolveWorkspaceTracker(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  const opts = options || {};
  const root = normalizePath(canonicalRoot);

  let rawTracker = null;
  if (typeof opts.issueTracker === 'string' && opts.issueTracker.trim()) {
    rawTracker = opts.issueTracker.trim().toLowerCase();
  } else if (opts.workspace && typeof opts.workspace === 'object' && !Array.isArray(opts.workspace) && typeof opts.workspace.issueTracker === 'string' && opts.workspace.issueTracker.trim()) {
    rawTracker = opts.workspace.issueTracker.trim().toLowerCase();
  } else {
    const wsFile = join(root, '.solony', 'workspace.json');
    if (existsSync(wsFile)) {
      const ws = readJsonSafe(wsFile, null);
      if (ws && typeof ws === 'object' && !Array.isArray(ws) && typeof ws.issueTracker === 'string' && ws.issueTracker.trim()) {
        rawTracker = ws.issueTracker.trim().toLowerCase();
      }
    }
  }

  if (!rawTracker) {
    return getIssueTracker(DEFAULT_ISSUE_TRACKER);
  }
  if (trackerRegistry.has(rawTracker)) {
    return getIssueTracker(rawTracker);
  }
  if (opts.strict === true) {
    return getIssueTracker(rawTracker);
  }
  return getIssueTracker(DEFAULT_ISSUE_TRACKER);
}

// Register built-in providers
registerIssueTracker('github', githubTrackerProvider);
registerIssueTracker('linear', linearTrackerProvider);

export { githubTrackerProvider, linearTrackerProvider };
