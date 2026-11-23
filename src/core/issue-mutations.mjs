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
import {
  buildCanonicalModelTags,
  discoverAvailableModels,
  resolveModelIdForTag
} from './model-catalog.mjs';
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

const ISSUE_MODEL_LABEL_COLOR = '5319e7';
const ISSUE_MODEL_TAG_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;

/**
 * Extracts a concise single-line error message from a failed `gh` CLI invocation.
 * @param {unknown} err
 * @returns {string}
 */
function extractGhErrorDetail(err) {
  const rawDetail = (err && typeof err === 'object' && ('stderr' in err || 'stdout' in err || 'message' in err))
    ? (/** @type {{ stderr?: unknown, stdout?: unknown, message?: unknown }} */ (err).stderr
      || /** @type {{ stdout?: unknown }} */ (err).stdout
      || /** @type {{ message?: unknown }} */ (err).message)
    : err;
  return String(rawDetail || 'gh command failed').trim().split(/\r?\n/)[0];
}

/**
 * Executes a `gh` CLI command synchronously in `canonicalRoot`.
 * @param {Function} exec
 * @param {string} canonicalRoot
 * @param {string[]} ghArgs
 * @returns {string}
 */
function runGhCommand(exec, canonicalRoot, ghArgs) {
  return String(exec('gh', ghArgs, {
    cwd: canonicalRoot,
    encoding: 'utf8',
    timeout: 8000,
    stdio: ['ignore', 'pipe', 'pipe']
  }) || '');
}

/**
 * Validates and normalizes a `modelTag` (e.g. `"hydrogen"`, `"model:carbon"`, `"gemini-4-neon-medium"`)
 * against the discovered Antigravity model catalog.
 * @param {unknown} rawTag
 * @param {Array<{ id: string, label?: string }>} [availableModels]
 * @returns {{ tag: string, labelName: string, resolvedModelId: string }}
 */
export function validateIssueModelTag(rawTag, availableModels) {
  if (typeof rawTag !== 'string' || !rawTag.trim() || /[\r\n]/.test(rawTag)) {
    throw new TypeError('CRITICAL: modelTag must be a non-empty single-line string.');
  }
  let candidate = rawTag.trim();
  const bracketMatch = candidate.match(/^\[\s*model:\s*([^\]]*?)\s*\]$/i);
  if (bracketMatch) {
    candidate = bracketMatch[1].trim();
  } else if (/^model:\s*/i.test(candidate)) {
    candidate = candidate.replace(/^model:\s*/i, '').trim();
  }
  const cleanTag = candidate.toLowerCase();
  if (!cleanTag || !ISSUE_MODEL_TAG_RE.test(cleanTag)) {
    throw new TypeError(`CRITICAL: modelTag '${rawTag}' has invalid syntax.`);
  }
  if (cleanTag === 'default') {
    throw new TypeError('CRITICAL: modelTag must specify a concrete model tag or id, not "default".');
  }
  const models = Array.isArray(availableModels) ? availableModels : discoverAvailableModels().models;
  const resolvedModelId = resolveModelIdForTag(cleanTag, models);
  if (!resolvedModelId) {
    const canonical = buildCanonicalModelTags(models);
    const primaryTags = Object.keys(canonical).filter((k) => !k.includes('-') || k.startsWith('orchestrator') || k === 'gpt-oss');
    throw new Error(`CRITICAL: Unknown modelTag '${rawTag}'. Call solony_get_available_models or use a canonical tag (${primaryTags.join(', ')}) or valid model id.`);
  }
  return {
    tag: cleanTag,
    labelName: `model:${cleanTag}`,
    resolvedModelId
  };
}

/**
 * Normalizes a label list (`string | string[] | null | undefined`) into unique trimmed label names.
 * @param {unknown} rawLabels
 * @param {string} fieldName
 * @returns {string[]}
 */
function normalizeLabelList(rawLabels, fieldName) {
  if (rawLabels === undefined || rawLabels === null) return [];
  let entries;
  if (typeof rawLabels === 'string') {
    entries = rawLabels.split(',').map((s) => s.trim()).filter(Boolean);
  } else if (Array.isArray(rawLabels)) {
    entries = rawLabels.map((item, idx) => {
      if (typeof item !== 'string' || /[\r\n]/.test(item)) {
        throw new TypeError(`CRITICAL: ${fieldName}[${idx}] must be a single-line string.`);
      }
      return item.trim();
    }).filter(Boolean);
  } else {
    throw new TypeError(`CRITICAL: ${fieldName} must be a string or an array of strings.`);
  }
  return Array.from(new Set(entries));
}

/**
 * Ensures `labelName` (e.g. `model:hydrogen`) exists in the GitHub repository, creating it if missing.
 * Ignores "already exists" responses from `gh label create`.
 * @param {string} canonicalRoot
 * @param {string} labelName
 * @param {string} resolvedModelId
 * @param {Function} exec
 * @returns {void}
 */
function ensureGitHubModelLabel(canonicalRoot, labelName, resolvedModelId, exec) {
  const tag = labelName.replace(/^model:/i, '');
  const description = `Solony execution model recommendation: ${tag} (${resolvedModelId})`;
  try {
    runGhCommand(exec, canonicalRoot, [
      'label',
      'create',
      labelName,
      '--color',
      ISSUE_MODEL_LABEL_COLOR,
      '--description',
      description
    ]);
  } catch (err) {
    const detail = extractGhErrorDetail(err);
    if (/already exists/i.test(detail)) {
      return;
    }
    throw new Error(`CRITICAL: Failed to ensure GitHub label '${labelName}': ${detail}`);
  }
}

/**
 * Refreshes `.solony/issues.json` via `fetchGitHubIssues(..., { forceRefresh: true })`,
 * merges with local issues and `fallbackPatch` (compensating for GitHub read-replica lag),
 * persists atomically, and clears the in-memory cache.
 * @param {string} canonicalRoot
 * @param {number} issueNumber
 * @param {{ title?: string, state?: 'OPEN'|'CLOSED', labels?: string[], url?: string }} fallbackPatch
 * @param {Function} [execFn]
 * @returns {Record<string, unknown>}
 */
function refreshAndMergeIssueSnapshot(canonicalRoot, issueNumber, fallbackPatch, execFn) {
  const existingLocal = readExistingLocalIssues(canonicalRoot);
  const fetched = fetchGitHubIssues(canonicalRoot, {
    forceRefresh: true,
    ...(execFn ? { execFn } : {})
  });

  const mergedMap = new Map();
  for (const item of existingLocal) mergedMap.set(item.number, item);
  for (const item of fetched) mergedMap.set(item.number, item);

  const existingEntry = mergedMap.get(issueNumber);
  if (existingEntry) {
    const nextRaw = {
      ...existingEntry,
      ...(fallbackPatch.title !== undefined ? { title: fallbackPatch.title } : {}),
      ...(fallbackPatch.state !== undefined ? { state: fallbackPatch.state } : {}),
      ...(fallbackPatch.labels !== undefined ? { labels: fallbackPatch.labels } : {}),
      ...(fallbackPatch.url ? { url: fallbackPatch.url } : {})
    };
    mergedMap.set(issueNumber, categorizeIssue(nextRaw));
  } else {
    let remoteInfo = null;
    try {
      remoteInfo = getRepoRemoteInfo(canonicalRoot);
    } catch { /* optional remote */ }
    const fallbackUrl = fallbackPatch.url || (remoteInfo ? `${remoteInfo.webUrl}/issues/${issueNumber}` : '');
    mergedMap.set(issueNumber, categorizeIssue({
      number: issueNumber,
      title: fallbackPatch.title || `#${issueNumber}`,
      state: fallbackPatch.state || 'OPEN',
      url: fallbackUrl,
      labels: fallbackPatch.labels || []
    }));
  }

  const refreshedList = Array.from(mergedMap.values()).sort((a, b) => a.number - b.number);
  persistIssuesSnapshot(canonicalRoot, refreshedList);
  clearGitHubIssuesCache();
  return /** @type {Record<string, unknown>} */ (mergedMap.get(issueNumber));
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
    runGhCommand(exec, canonicalRoot, ghArgs);
  } catch (err) {
    const detail = extractGhErrorDetail(err);
    throw new Error(`CRITICAL: Failed to ${subcmd} GitHub issue #${issueNumber}: ${detail}`);
  }

  const updatedIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    { state: targetState },
    /** @type {Function|undefined} */ (input.execFn)
  );
  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: updatedIssue,
    comment: cleanComment
  };
}

/**
 * Creates a new GitHub issue via `gh issue create`, always validating and attaching a `model:<tag>`
 * label (auto-creating the label in GitHub if missing) and refreshing `.solony/issues.json`.
 * @param {string} workspacePath
 * @param {{ title: string, body?: string|null, modelTag: string, labels?: string|string[]|null, availableModels?: Array<{ id: string, label?: string }>, execFn?: Function }} params
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, modelLabel: string, resolvedModelId: string }}
 */
export function createWorkspaceIssue(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  if (typeof input.title !== 'string' || !input.title.trim() || /[\r\n]/.test(input.title)) {
    throw new TypeError('CRITICAL: params.title must be a non-empty single-line string.');
  }
  const title = input.title.trim();
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') {
    throw new TypeError('CRITICAL: params.body must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (input.availableModels !== undefined && !Array.isArray(input.availableModels)) {
    throw new TypeError('CRITICAL: params.availableModels must be an Array when provided.');
  }

  const { labelName, resolvedModelId } = validateIssueModelTag(input.modelTag, input.availableModels);
  const extraLabels = normalizeLabelList(input.labels, 'params.labels')
    .filter((l) => !/^model:/i.test(l));
  const allLabels = [...extraLabels, labelName];
  const body = typeof input.body === 'string' ? input.body : '';

  const { canonicalRoot } = resolveSolonyWorkspace(workspacePath);
  const exec = /** @type {Function} */ (input.execFn || execFileSync);

  ensureGitHubModelLabel(canonicalRoot, labelName, resolvedModelId, exec);

  const ghArgs = ['issue', 'create', '--title', title, '--body', body];
  for (const lbl of allLabels) {
    ghArgs.push('--label', lbl);
  }

  let stdout = '';
  try {
    stdout = runGhCommand(exec, canonicalRoot, ghArgs);
  } catch (err) {
    const detail = extractGhErrorDetail(err);
    throw new Error(`CRITICAL: Failed to create GitHub issue: ${detail}`);
  }

  const numMatch = stdout.match(/\/issues\/(\d+)\b/) || stdout.match(/^\s*#?(\d+)\s*$/m);
  if (!numMatch) {
    throw new Error(`CRITICAL: Unable to parse created issue number from gh output: '${stdout.trim()}'.`);
  }
  const issueNumber = Number.parseInt(numMatch[1], 10);
  const urlMatch = stdout.match(/https?:\/\/\S+\/issues\/\d+/);
  const createdUrl = urlMatch ? urlMatch[0] : '';

  const createdIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    {
      title,
      state: 'OPEN',
      labels: allLabels,
      ...(createdUrl ? { url: createdUrl } : {})
    },
    /** @type {Function|undefined} */ (input.execFn)
  );

  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: createdIssue,
    modelLabel: labelName,
    resolvedModelId
  };
}

/**
 * Reads current labels for an issue via `gh issue view`, falling back to `.solony/issues.json`.
 * @param {string} canonicalRoot
 * @param {number} issueNumber
 * @param {Function} exec
 * @returns {{ title?: string, state?: 'OPEN'|'CLOSED', labels: string[] }}
 */
function readCurrentIssueSnapshot(canonicalRoot, issueNumber, exec) {
  try {
    const raw = runGhCommand(exec, canonicalRoot, ['issue', 'view', String(issueNumber), '--json', 'number,title,state,labels']);
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const labels = Array.isArray(parsed.labels)
          ? parsed.labels.map((l) => (typeof l === 'string' ? l.trim() : (l && typeof l.name === 'string' ? l.name.trim() : ''))).filter(Boolean)
          : [];
        return {
          ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
          ...(parsed.state === 'CLOSED' || parsed.state === 'OPEN' ? { state: parsed.state } : {}),
          labels
        };
      }
    }
  } catch { /* fallback to local snapshot */ }
  const local = readExistingLocalIssues(canonicalRoot).find((i) => i.number === issueNumber);
  if (local) {
    return {
      ...(typeof local.title === 'string' ? { title: local.title } : {}),
      ...(local.state === 'CLOSED' || local.state === 'OPEN' ? { state: local.state } : {}),
      labels: Array.isArray(local.labels) ? local.labels.map(String) : []
    };
  }
  return { labels: [] };
}

/**
 * Updates an existing GitHub issue via `gh issue edit`, validating any new `modelTag`,
 * auto-creating the `model:<tag>` label if missing, and swapping out old `model:*` labels
 * so at most one `model:*` label remains on the issue.
 * @param {string} workspacePath
 * @param {{ issueNumber: number|string, title?: string|null, body?: string|null, modelTag?: string|null, addLabels?: string|string[]|null, removeLabels?: string|string[]|null, availableModels?: Array<{ id: string, label?: string }>, execFn?: Function }} params
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, modelLabel: string|null, removedModelLabels: string[] }}
 */
export function updateWorkspaceIssue(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  const issueNumber = parseSingleIssueNumber(input.issueNumber);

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

  const hasTitle = typeof input.title === 'string' && input.title.trim().length > 0;
  const hasBody = typeof input.body === 'string';
  const hasModelTag = input.modelTag !== undefined && input.modelTag !== null;
  const extraAddLabels = normalizeLabelList(input.addLabels, 'params.addLabels');
  const extraRemoveLabels = normalizeLabelList(input.removeLabels, 'params.removeLabels');

  if (extraAddLabels.some((l) => /^model:/i.test(l))) {
    throw new TypeError('CRITICAL: Use params.modelTag instead of params.addLabels to set or change model:* labels.');
  }

  if (!hasTitle && !hasBody && !hasModelTag && extraAddLabels.length === 0 && extraRemoveLabels.length === 0) {
    throw new TypeError('CRITICAL: At least one field (title, body, modelTag, addLabels, removeLabels) must be provided.');
  }

  let targetModelInfo = null;
  if (hasModelTag) {
    targetModelInfo = validateIssueModelTag(input.modelTag, input.availableModels);
  }

  const { canonicalRoot } = resolveSolonyWorkspace(workspacePath);
  const exec = /** @type {Function} */ (input.execFn || execFileSync);
  const currentSnapshot = readCurrentIssueSnapshot(canonicalRoot, issueNumber, exec);

  /** @type {string[]} */
  const removedModelLabels = [];
  const addSet = new Set(extraAddLabels);
  const removeSet = new Set(extraRemoveLabels);

  if (targetModelInfo) {
    ensureGitHubModelLabel(canonicalRoot, targetModelInfo.labelName, targetModelInfo.resolvedModelId, exec);
    for (const existingLabel of currentSnapshot.labels) {
      if (/^model:/i.test(existingLabel) && existingLabel.toLowerCase() !== targetModelInfo.labelName.toLowerCase()) {
        removedModelLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    const alreadyHasTarget = currentSnapshot.labels.some(
      (l) => l.toLowerCase() === targetModelInfo.labelName.toLowerCase()
    );
    if (!alreadyHasTarget) {
      addSet.add(targetModelInfo.labelName);
    }
  }

  const ghArgs = ['issue', 'edit', String(issueNumber)];
  if (hasTitle) ghArgs.push('--title', /** @type {string} */ (input.title).trim());
  if (hasBody) ghArgs.push('--body', /** @type {string} */ (input.body));
  for (const lbl of addSet) ghArgs.push('--add-label', lbl);
  for (const lbl of removeSet) ghArgs.push('--remove-label', lbl);

  if (ghArgs.length > 3) {
    try {
      runGhCommand(exec, canonicalRoot, ghArgs);
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to update GitHub issue #${issueNumber}: ${detail}`);
    }
  }

  const removeLower = new Set(Array.from(removeSet).map((l) => l.toLowerCase()));
  const nextLabels = currentSnapshot.labels.filter((l) => !removeLower.has(l.toLowerCase()));
  for (const lbl of addSet) {
    if (!nextLabels.some((existing) => existing.toLowerCase() === lbl.toLowerCase())) {
      nextLabels.push(lbl);
    }
  }

  const updatedIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    {
      ...(hasTitle ? { title: /** @type {string} */ (input.title).trim() } : {}),
      labels: nextLabels
    },
    /** @type {Function|undefined} */ (input.execFn)
  );

  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: updatedIssue,
    modelLabel: targetModelInfo
      ? targetModelInfo.labelName
      : (typeof updatedIssue.recommendedModel === 'string' && updatedIssue.recommendedModel ? `model:${updatedIssue.recommendedModel}` : null),
    removedModelLabels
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
