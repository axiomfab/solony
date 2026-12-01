import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { computeIssuesVersion } from './github-issues.mjs';
import { DEFAULT_ISSUE_TRACKER } from './initializers.mjs';
import {
  ISSUE_TRACKER_CAPABILITY_KEYS,
  REQUIRED_TRACKER_METHODS,
  findTrackerForKey,
  getIssueTracker,
  hasIssueTracker,
  listIssueTrackers,
  normalizeTrackerId,
  registerIssueTracker,
  unregisterIssueTracker,
  validateIssueTrackerProvider
} from './tracker-registry.mjs';
import { githubTrackerProvider } from './trackers/github-tracker.mjs';
import { linearTrackerProvider } from './trackers/linear-tracker.mjs';

/**
 * Pluggable `IssueTrackerProvider` contract & registry for GitHub, Linear, and future trackers
 * (e.g., Buganizer `b/123456789`, Jira). Registry primitives live in `tracker-registry.mjs`.
 */

export {
  ISSUE_TRACKER_CAPABILITY_KEYS,
  REQUIRED_TRACKER_METHODS,
  findTrackerForKey,
  getIssueTracker,
  hasIssueTracker,
  listIssueTrackers,
  registerIssueTracker,
  unregisterIssueTracker,
  validateIssueTrackerProvider
};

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
  // Snapshots (no `section`) expose `open`/`closed` as issue arrays. Paginated results keep the
  // existing pagination contract: `section: 'all'` → `{ items, page, hasMore, ... }` objects,
  // single sections → no `open`/`closed` keys (clients read `items`).
  const isPaged = typeof result.section === 'string' && result.section.trim();
  const sectionShape = {};
  if (!isPaged) {
    sectionShape.open = Array.isArray(result.open)
      ? result.open
      : issues.filter((i) => String(i?.state || 'OPEN').toUpperCase() !== 'CLOSED');
    sectionShape.closed = Array.isArray(result.closed)
      ? result.closed
      : issues.filter((i) => String(i?.state || 'OPEN').toUpperCase() === 'CLOSED');
  }

  return {
    ...result,
    provider: normalizedId,
    issues,
    milestones,
    meta,
    version,
    ...sectionShape,
    items
  };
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
  if (hasIssueTracker(rawTracker)) {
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
