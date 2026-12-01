import { getWorkspaceConfig } from './initializers.mjs';
import { resolveWorkspaceTracker } from './issue-tracker.mjs';
import {
  ISSUE_FILTER_STATES,
  ISSUE_SORT_VALUES,
  ISSUE_TYPES,
  filterAndSummarizeWorkspaceIssues,
  parseIssueListOptions,
  requirePlainObject,
  validateIssueBundle,
  validateIssueModelTag,
  validateIssuePriority,
  validateIssueWave
} from './issue-validation.mjs';

export {
  ISSUE_FILTER_STATES,
  ISSUE_TYPES,
  ISSUE_SORT_VALUES,
  parseIssueListOptions,
  filterAndSummarizeWorkspaceIssues,
  validateIssueModelTag,
  validateIssueWave,
  validateIssueBundle,
  validateIssuePriority
};

/**
 * Resolves the workspace canonical root and active `IssueTrackerProvider`.
 * @param {string} workspacePath
 * @returns {{ canonicalRoot: string, workspace: object, tracker: object }}
 */
function resolveTrackerForWorkspace(workspacePath) {
  const { canonicalRoot, workspace } = getWorkspaceConfig(workspacePath);
  const tracker = resolveWorkspaceTracker(canonicalRoot, { workspace });
  return { canonicalRoot, workspace, tracker };
}

/**
 * Lists issues for the workspace via the active `IssueTrackerProvider`, optionally filtering
 * by state (`OPEN` | `CLOSED` | `ALL`), type (`bug` | `feature` | `task`), `wave`, `bundle`,
 * or `priority`, and optionally sorting naturally by execution wave (`sortBy: "wave"`).
 *
 * @param {string} workspacePath
 * @param {object} [options={}]
 * @returns {object|Promise<object>}
 */
export function listWorkspaceIssues(workspacePath, options = {}) {
  const parsed = parseIssueListOptions(options);
  const { opts } = parsed;
  const { canonicalRoot, workspace, tracker } = resolveTrackerForWorkspace(workspacePath);

  const trackerOpts = {
    workspace,
    ...(workspace?.linear !== undefined ? { linear: workspace.linear } : {}),
    forceRefresh: Boolean(opts.forceRefresh),
    ...(opts.execFn ? { execFn: opts.execFn } : {}),
    ...(Array.isArray(opts.availableModels) ? { availableModels: opts.availableModels } : {}),
    ...(typeof opts.apiKey === 'string' && opts.apiKey.trim() ? { apiKey: opts.apiKey.trim() } : {}),
    ...(typeof opts.linearApiKey === 'string' && opts.linearApiKey.trim() ? { apiKey: opts.linearApiKey.trim() } : {}),
    ...(typeof opts.fetchImpl === 'function' ? { fetchImpl: opts.fetchImpl } : {}),
    ...(typeof opts.endpoint === 'string' && opts.endpoint.trim() ? { endpoint: opts.endpoint.trim() } : {}),
    ...(typeof opts.linearEndpoint === 'string' && opts.linearEndpoint.trim() ? { endpoint: opts.linearEndpoint.trim() } : {})
  };

  const snap = tracker.getIssues(canonicalRoot, trackerOpts);
  if (snap && snap.needsAsyncRefresh) {
    return tracker.refreshInBackground(canonicalRoot, trackerOpts).then((fresh) => {
      const allIssues = Array.isArray(fresh?.issues) ? fresh.issues : [];
      return filterAndSummarizeWorkspaceIssues(canonicalRoot, allIssues, parsed);
    });
  }
  const allIssues = Array.isArray(snap?.issues) ? snap.issues : [];
  return filterAndSummarizeWorkspaceIssues(canonicalRoot, allIssues, parsed);
}

/**
 * Creates a new issue via the workspace's active `IssueTrackerProvider`.
 * @param {string} workspacePath
 * @param {object} params
 * @returns {object|Promise<object>}
 */
export function createWorkspaceIssue(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  if (typeof input.title !== 'string' || !input.title.trim() || /[\r\n]/.test(input.title)) {
    throw new TypeError('CRITICAL: params.title must be a non-empty single-line string.');
  }
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') {
    throw new TypeError('CRITICAL: params.body must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (input.availableModels !== undefined && !Array.isArray(input.availableModels)) {
    throw new TypeError('CRITICAL: params.availableModels must be an Array when provided.');
  }
  const { canonicalRoot, workspace, tracker } = resolveTrackerForWorkspace(workspacePath);
  return tracker.createIssue(canonicalRoot, input, {
    workspace,
    ...(workspace?.linear !== undefined ? { linear: workspace.linear } : {})
  });
}

/**
 * Updates an existing issue via the workspace's active `IssueTrackerProvider`.
 * @param {string} workspacePath
 * @param {object} params
 * @returns {object|Promise<object>}
 */
export function updateWorkspaceIssue(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  const key = input.issueKey !== undefined ? input.issueKey : input.issueNumber;
  if (typeof key !== 'number' && typeof key !== 'string') {
    throw new TypeError('CRITICAL: issueNumber must be a positive integer or issue key string.');
  }
  if (input.title !== undefined && input.title !== null) {
    if (typeof input.title !== 'string' || !input.title.trim() || /[\r\n]/.test(input.title)) {
      throw new TypeError('CRITICAL: params.title must be a non-empty single-line string when provided.');
    }
  }
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') {
    throw new TypeError('CRITICAL: params.body must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (input.availableModels !== undefined && !Array.isArray(input.availableModels)) {
    throw new TypeError('CRITICAL: params.availableModels must be an Array when provided.');
  }
  const { canonicalRoot, workspace, tracker } = resolveTrackerForWorkspace(workspacePath);
  return tracker.updateIssue(canonicalRoot, key, input, {
    workspace,
    ...(workspace?.linear !== undefined ? { linear: workspace.linear } : {})
  });
}

/**
 * Closes an issue via the workspace's active `IssueTrackerProvider`.
 * @param {string} workspacePath
 * @param {object} params
 * @returns {object|Promise<object>}
 */
export function closeWorkspaceIssue(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  const key = input.issueKey !== undefined ? input.issueKey : input.issueNumber;
  if (typeof key !== 'number' && typeof key !== 'string') {
    throw new TypeError('CRITICAL: issueNumber must be a positive integer or issue key string.');
  }
  if (input.comment !== undefined && input.comment !== null && typeof input.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  const { canonicalRoot, workspace, tracker } = resolveTrackerForWorkspace(workspacePath);
  return tracker.closeIssue(canonicalRoot, key, {
    ...input,
    workspace,
    ...(workspace?.linear !== undefined ? { linear: workspace.linear } : {})
  });
}

/**
 * Reopens a closed issue via the workspace's active `IssueTrackerProvider`.
 * @param {string} workspacePath
 * @param {object} params
 * @returns {object|Promise<object>}
 */
export function reopenWorkspaceIssue(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  const key = input.issueKey !== undefined ? input.issueKey : input.issueNumber;
  if (typeof key !== 'number' && typeof key !== 'string') {
    throw new TypeError('CRITICAL: issueNumber must be a positive integer or issue key string.');
  }
  if (input.comment !== undefined && input.comment !== null && typeof input.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  const { canonicalRoot, workspace, tracker } = resolveTrackerForWorkspace(workspacePath);
  return tracker.reopenIssue(canonicalRoot, key, {
    ...input,
    workspace,
    ...(workspace?.linear !== undefined ? { linear: workspace.linear } : {})
  });
}
