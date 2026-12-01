import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { ensureGitExclude, normalizePath, resolveCanonicalRootFast } from './git-resolver.mjs';
import { hasIssueTracker, listIssueTrackers } from './tracker-registry.mjs';

export const ISSUE_VIEW_ID_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
const MAX_ISSUE_VIEW_NAME_LEN = 60;
const MAX_ISSUE_VIEW_QUERY_LEN = 500;
const MAX_CUSTOM_ISSUE_VIEWS = 50;

/**
 * Built-in Linear-style Saved Views for the Workspace Issues tab (#140).
 * Each view maps to a server-side GitHub Search query (`''` = full open/closed workspace view).
 */
export const BUILTIN_ISSUE_VIEWS = Object.freeze([
  Object.freeze({ id: 'all', name: 'All Issues', query: '', builtIn: true }),
  Object.freeze({ id: 'active-waved', name: 'Active / Waved', query: 'is:open wave:*', builtIn: true }),
  Object.freeze({ id: 'high-priority', name: 'High Priority (<=P2)', query: 'is:open priority:<=P2', builtIn: true }),
  Object.freeze({ id: 'assigned-to-me', name: 'Assigned to me', query: 'is:open assignee:@me', builtIn: true }),
  Object.freeze({ id: 'all-open', name: 'All Open', query: 'is:open', builtIn: true })
]);

const BUILTIN_ISSUE_VIEW_IDS = new Set(BUILTIN_ISSUE_VIEWS.map((v) => v.id));

function slugifyIssueViewId(name) {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const candidate = base || 'view';
  return BUILTIN_ISSUE_VIEW_IDS.has(candidate) ? `custom-${candidate}` : candidate;
}

/**
 * Validates and normalizes a single custom Saved View definition (`{ id?, name, query }`).
 * @param {unknown} rawView
 * @param {number} [index=0]
 * @returns {{ id: string, name: string, query: string }}
 */
export function normalizeIssueView(rawView, index = 0) {
  if (!rawView || typeof rawView !== 'object' || Array.isArray(rawView)) {
    throw new TypeError(`CRITICAL: issueViews[${index}] must be a non-null plain object.`);
  }
  const allowedKeys = new Set(['id', 'name', 'query', 'builtIn']);
  const unknownKeys = Object.keys(rawView).filter((k) => !allowedKeys.has(k));
  if (unknownKeys.length > 0) {
    throw new TypeError(`CRITICAL: Unsupported issueViews[${index}] field(s): ${unknownKeys.join(', ')}.`);
  }
  if (typeof rawView.name !== 'string' || !rawView.name.trim() || /[\r\n]/.test(rawView.name)) {
    throw new TypeError(`CRITICAL: issueViews[${index}].name must be a non-empty single-line string.`);
  }
  const cleanName = rawView.name.trim();
  if (cleanName.length > MAX_ISSUE_VIEW_NAME_LEN) {
    throw new TypeError(`CRITICAL: issueViews[${index}].name must be at most ${MAX_ISSUE_VIEW_NAME_LEN} characters.`);
  }
  if (typeof rawView.query !== 'string' || !rawView.query.trim() || /[\r\n]/.test(rawView.query)) {
    throw new TypeError(`CRITICAL: issueViews[${index}].query must be a non-empty single-line string.`);
  }
  const cleanQuery = rawView.query.trim();
  if (cleanQuery.length > MAX_ISSUE_VIEW_QUERY_LEN) {
    throw new TypeError(`CRITICAL: issueViews[${index}].query must be at most ${MAX_ISSUE_VIEW_QUERY_LEN} characters.`);
  }

  let cleanId;
  if (rawView.id !== undefined && rawView.id !== null && String(rawView.id).trim() !== '') {
    if (typeof rawView.id !== 'string' || /[\r\n]/.test(rawView.id)) {
      throw new TypeError(`CRITICAL: issueViews[${index}].id must be a single-line string when provided.`);
    }
    cleanId = rawView.id.trim().toLowerCase();
    if (!ISSUE_VIEW_ID_RE.test(cleanId)) {
      throw new TypeError(`CRITICAL: issueViews[${index}].id '${rawView.id}' has invalid slug syntax.`);
    }
    if (BUILTIN_ISSUE_VIEW_IDS.has(cleanId)) {
      throw new TypeError(`CRITICAL: issueViews[${index}].id '${cleanId}' is reserved by a built-in issue view.`);
    }
  } else {
    cleanId = slugifyIssueViewId(cleanName);
  }

  return {
    id: cleanId,
    name: cleanName,
    query: cleanQuery
  };
}

/**
 * Validates and normalizes optional workspace custom `issueViews` (`null`/`undefined` or Array of views).
 * Deduplicates generated slugs and rejects explicit duplicate `id` values.
 * @param {unknown} issueViews
 * @returns {Array<{ id: string, name: string, query: string }>|null}
 */
export function normalizeIssueViews(issueViews) {
  if (issueViews === undefined || issueViews === null) {
    return null;
  }
  if (!Array.isArray(issueViews)) {
    throw new TypeError('CRITICAL: issueViews must be an Array of view objects or null.');
  }
  if (issueViews.length > MAX_CUSTOM_ISSUE_VIEWS) {
    throw new TypeError(`CRITICAL: issueViews cannot exceed ${MAX_CUSTOM_ISSUE_VIEWS} custom views.`);
  }
  const normalized = [];
  const seenIds = new Set();
  for (let i = 0; i < issueViews.length; i += 1) {
    const raw = issueViews[i];
    const hasExplicitId = Boolean(raw && typeof raw === 'object' && !Array.isArray(raw) && typeof raw.id === 'string' && raw.id.trim());
    const entry = normalizeIssueView(raw, i);
    let finalId = entry.id;
    if (seenIds.has(finalId)) {
      if (hasExplicitId) {
        throw new TypeError(`CRITICAL: Duplicate issueViews id '${finalId}' at index ${i}.`);
      }
      let suffix = 2;
      while (seenIds.has(`${finalId}-${suffix}`)) suffix += 1;
      finalId = `${finalId}-${suffix}`;
    }
    seenIds.add(finalId);
    normalized.push({ ...entry, id: finalId });
  }
  return normalized;
}

/**
 * Safely reads persisted `issueViews` from `.solony/workspace.json`, skipping malformed entries without crashing.
 * @param {unknown} rawIssueViews
 * @returns {Array<{ id: string, name: string, query: string }>}
 */
export function readPersistedIssueViews(rawIssueViews) {
  if (!Array.isArray(rawIssueViews)) return [];
  const valid = [];
  const seen = new Set();
  for (let i = 0; i < rawIssueViews.length && valid.length < MAX_CUSTOM_ISSUE_VIEWS; i += 1) {
    try {
      const norm = normalizeIssueView(rawIssueViews[i], i);
      if (!seen.has(norm.id)) {
        seen.add(norm.id);
        valid.push(norm);
      }
    } catch {
      // Skip malformed legacy/hand-edited entry
    }
  }
  return valid;
}

/**
 * Combines `BUILTIN_ISSUE_VIEWS` with workspace custom `issueViews` into a unified Saved Views list.
 * @param {Array<object>|null|undefined} [customViews=[]]
 * @returns {Array<{ id: string, name: string, query: string, builtIn: boolean }>}
 */
export function resolveWorkspaceIssueViews(customViews = []) {
  if (customViews !== null && customViews !== undefined && !Array.isArray(customViews)) {
    throw new TypeError('CRITICAL: customViews must be an Array, null, or undefined.');
  }
  const safeCustom = Array.isArray(customViews) ? readPersistedIssueViews(customViews) : [];
  return [
    ...BUILTIN_ISSUE_VIEWS.map((v) => ({ ...v })),
    ...safeCustom.map((v) => ({ ...v, builtIn: false }))
  ];
}

/**
 * Validates and normalizes optional Linear workspace binding configuration.
 * Accepts `null`/`undefined` (unbound) or `{ team?, project?, githubSync? }`.
 * @param {unknown} linear
 * @returns {{ team: string|null, project: string|null, githubSync: boolean }|null}
 */
export function normalizeLinearConfig(linear) {
  if (linear === undefined || linear === null) {
    return null;
  }
  if (typeof linear !== 'object' || Array.isArray(linear)) {
    throw new TypeError('CRITICAL: linear must be a non-null plain object or null.');
  }

  const allowedKeys = new Set(['team', 'project', 'githubSync']);
  const unknownKeys = Object.keys(linear).filter((k) => !allowedKeys.has(k));
  if (unknownKeys.length > 0) {
    throw new TypeError(`CRITICAL: Unsupported linear config field(s): ${unknownKeys.join(', ')}.`);
  }

  let cleanTeam = null;
  if (linear.team !== undefined && linear.team !== null) {
    if (typeof linear.team !== 'string' || /[\r\n]/.test(linear.team)) {
      throw new TypeError('CRITICAL: linear.team must be a single-line string or null.');
    }
    cleanTeam = linear.team.trim() || null;
  }

  let cleanProject = null;
  if (linear.project !== undefined && linear.project !== null) {
    if (typeof linear.project !== 'string' || /[\r\n]/.test(linear.project)) {
      throw new TypeError('CRITICAL: linear.project must be a single-line string or null.');
    }
    cleanProject = linear.project.trim() || null;
  }

  if (!cleanTeam && !cleanProject) {
    throw new TypeError('CRITICAL: linear must specify a non-empty team or project.');
  }

  let githubSync = true;
  if (linear.githubSync !== undefined) {
    if (typeof linear.githubSync !== 'boolean') {
      throw new TypeError('CRITICAL: linear.githubSync must be a boolean.');
    }
    githubSync = linear.githubSync;
  }

  return {
    team: cleanTeam,
    project: cleanProject,
    githubSync
  };
}

/**
 * Safely reads an optional `linear` block from a persisted workspace object without throwing on legacy/malformed data.
 * @param {unknown} rawLinear
 * @returns {{ team: string|null, project: string|null, githubSync: boolean }|null}
 */
function readPersistedLinearConfig(rawLinear) {
  if (rawLinear === undefined || rawLinear === null) return null;
  try {
    return normalizeLinearConfig(rawLinear);
  } catch {
    return null;
  }
}

export const DEFAULT_BRANCH_STRATEGY = 'isolated_worktree';
export const VALID_DEFAULT_BRANCH_STRATEGIES = new Set(['isolated_worktree', 'current_branch']);

/**
 * Validates and normalizes a workspace `defaultBranchStrategy` setting.
 * Accepts `'isolated_worktree'`, `'current_branch'`, or `null`/`undefined` (defaults to `'isolated_worktree'`).
 * @param {unknown} strategy
 * @returns {'isolated_worktree'|'current_branch'}
 */
export function normalizeDefaultBranchStrategy(strategy) {
  if (strategy === undefined || strategy === null) {
    return DEFAULT_BRANCH_STRATEGY;
  }
  if (typeof strategy !== 'string' || !VALID_DEFAULT_BRANCH_STRATEGIES.has(strategy.trim())) {
    throw new TypeError('CRITICAL: defaultBranchStrategy must be "isolated_worktree" or "current_branch".');
  }
  return /** @type {'isolated_worktree'|'current_branch'} */ (strategy.trim());
}

/**
 * Safely reads `defaultBranchStrategy` from a persisted workspace object without throwing on legacy/malformed data.
 * @param {unknown} rawStrategy
 * @returns {'isolated_worktree'|'current_branch'}
 */
export function readPersistedDefaultBranchStrategy(rawStrategy) {
  try {
    return normalizeDefaultBranchStrategy(rawStrategy);
  } catch {
    return DEFAULT_BRANCH_STRATEGY;
  }
}

export const DEFAULT_MILESTONE_SOURCE = 'auto';
export const VALID_MILESTONE_SOURCES = new Set(['auto', 'linear', 'github']);

export const DEFAULT_ISSUE_TRACKER = 'github';
/** Built-in trackers that are always valid, even before `issue-tracker.mjs` populates the registry. */
export const VALID_ISSUE_TRACKERS = new Set(['github', 'linear']);

/**
 * Lists every currently valid `issueTracker` id: built-ins plus any provider registered via
 * `registerIssueTracker` (e.g. a custom Buganizer/Jira provider).
 * @returns {string[]}
 */
export function listValidIssueTrackerIds() {
  const ids = new Set(VALID_ISSUE_TRACKERS);
  for (const tracker of listIssueTrackers()) ids.add(tracker.id);
  return Array.from(ids).sort();
}

function buildInvalidIssueTrackerMessage() {
  return `CRITICAL: issueTracker must be one of: ${listValidIssueTrackerIds().map((id) => `"${id}"`).join(', ')}.`;
}

/**
 * Validates and normalizes a workspace `issueTracker` setting.
 * Accepts built-in (`'github'`, `'linear'`) or registered provider ids, or `null`/`undefined`
 * (defaults to `'github'`).
 * @param {unknown} tracker
 * @returns {string}
 */
export function normalizeIssueTracker(tracker) {
  if (tracker === undefined || tracker === null) {
    return DEFAULT_ISSUE_TRACKER;
  }
  if (typeof tracker !== 'string') {
    throw new TypeError(buildInvalidIssueTrackerMessage());
  }
  const normalized = tracker.trim().toLowerCase();
  if (!normalized || (!VALID_ISSUE_TRACKERS.has(normalized) && !hasIssueTracker(normalized))) {
    throw new TypeError(buildInvalidIssueTrackerMessage());
  }
  return normalized;
}

/**
 * Safely reads `issueTracker` from a persisted workspace object without throwing on legacy/malformed data.
 * Unknown (e.g. unregistered custom) trackers fall back to `'github'`.
 * @param {unknown} rawTracker
 * @returns {string}
 */
export function readPersistedIssueTracker(rawTracker) {
  try {
    return normalizeIssueTracker(rawTracker);
  } catch {
    return DEFAULT_ISSUE_TRACKER;
  }
}

/**
 * Validates and normalizes a workspace `milestoneSource` setting.
 * Accepts `'auto'`, `'linear'`, `'github'`, or `null`/`undefined` (defaults to `'auto'`).
 * @param {unknown} source
 * @returns {'auto'|'linear'|'github'}
 */
export function normalizeMilestoneSource(source) {
  if (source === undefined || source === null) {
    return DEFAULT_MILESTONE_SOURCE;
  }
  if (typeof source !== 'string') {
    throw new TypeError('CRITICAL: milestoneSource must be "auto", "linear", or "github".');
  }
  const normalized = source.trim().toLowerCase();
  if (!VALID_MILESTONE_SOURCES.has(normalized)) {
    throw new TypeError('CRITICAL: milestoneSource must be "auto", "linear", or "github".');
  }
  return /** @type {'auto'|'linear'|'github'} */ (normalized);
}

/**
 * Safely reads `milestoneSource` from a persisted workspace object without throwing on legacy/malformed data.
 * @param {unknown} rawSource
 * @returns {'auto'|'linear'|'github'}
 */
export function readPersistedMilestoneSource(rawSource) {
  try {
    return normalizeMilestoneSource(rawSource);
  } catch {
    return DEFAULT_MILESTONE_SOURCE;
  }
}

/**
 * Resolves the active milestone source (`'linear'` or `'github'`) for a workspace given its
 * configured `milestoneSource` preference (`'auto' | 'linear' | 'github'`) and optional `linear` binding.
 * - `'auto'`: `'linear'` when a Linear project or team is bound, otherwise `'github'`.
 * - `'linear'`: `'linear'`.
 * - `'github'`: `'github'`.
 *
 * @param {unknown} milestoneSource
 * @param {object|null|undefined} linearConfig
 * @returns {'linear'|'github'}
 */
export function resolveEffectiveMilestoneSource(milestoneSource, linearConfig) {
  const normalized = normalizeMilestoneSource(milestoneSource);
  if (linearConfig !== undefined && linearConfig !== null && (typeof linearConfig !== 'object' || Array.isArray(linearConfig))) {
    throw new TypeError('CRITICAL: linearConfig must be a plain object, null, or undefined.');
  }
  if (normalized === 'linear') return 'linear';
  if (normalized === 'github') return 'github';
  const hasLinearBinding = Boolean(
    linearConfig &&
    ((typeof linearConfig.project === 'string' && linearConfig.project.trim()) ||
      (typeof linearConfig.team === 'string' && linearConfig.team.trim()))
  );
  return hasLinearBinding ? 'linear' : 'github';
}

/**
 * Initializes a Solony Workspace (.solony/workspace.json and sessions/).
 * @param {string} canonicalRoot
 * @param {{ workspaceId: string, name: string, description: string, linear?: { team?: string|null, project?: string|null, githubSync?: boolean }|null, issueViews?: Array<{ id?: string, name: string, query: string }>|null }} options
 * @returns {object} The created or updated workspace configuration.
 */
export function initWorkspace(canonicalRoot, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object') {
    throw new TypeError('CRITICAL: options must be a non-null object.');
  }
  if (typeof options.workspaceId !== 'string' || !options.workspaceId.trim()) {
    throw new TypeError('CRITICAL: options.workspaceId must be a non-empty string.');
  }
  if (typeof options.name !== 'string' || !options.name.trim()) {
    throw new TypeError('CRITICAL: options.name must be a non-empty string.');
  }
  if (typeof options.description !== 'string') {
    throw new TypeError('CRITICAL: options.description must be a string.');
  }

  const normalizedLinear = options.linear !== undefined ? normalizeLinearConfig(options.linear) : undefined;
  const normalizedIssueViews = options.issueViews !== undefined ? normalizeIssueViews(options.issueViews) : undefined;
  const normalizedDefaultBranchStrategy = options.defaultBranchStrategy !== undefined
    ? normalizeDefaultBranchStrategy(options.defaultBranchStrategy)
    : undefined;
  const normalizedMilestoneSource = options.milestoneSource !== undefined
    ? normalizeMilestoneSource(options.milestoneSource)
    : undefined;
  const normalizedIssueTracker = options.issueTracker !== undefined
    ? normalizeIssueTracker(options.issueTracker)
    : undefined;

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const solonyDir = join(root, '.solony');
  const sessionsDir = join(solonyDir, 'sessions');

  mkdirSync(sessionsDir, { recursive: true });

  const workspaceFile = join(solonyDir, 'workspace.json');
  let existingLinear = null;
  let existingIssueViews = [];
  let existingDefaultBranchStrategy = DEFAULT_BRANCH_STRATEGY;
  let existingMilestoneSource = DEFAULT_MILESTONE_SOURCE;
  let existingIssueTracker = DEFAULT_ISSUE_TRACKER;
  if (existsSync(workspaceFile)) {
    const prev = readJsonSafe(workspaceFile, null);
    if (prev && typeof prev === 'object') {
      existingLinear = readPersistedLinearConfig(prev.linear);
      existingIssueViews = readPersistedIssueViews(prev.issueViews);
      existingDefaultBranchStrategy = readPersistedDefaultBranchStrategy(prev.defaultBranchStrategy);
      existingMilestoneSource = readPersistedMilestoneSource(prev.milestoneSource);
      existingIssueTracker = readPersistedIssueTracker(prev.issueTracker);
    }
  }

  const effectiveLinear = normalizedLinear !== undefined ? normalizedLinear : existingLinear;
  const effectiveIssueViews = normalizedIssueViews !== undefined
    ? (normalizedIssueViews || [])
    : existingIssueViews;
  const effectiveDefaultBranchStrategy = normalizedDefaultBranchStrategy !== undefined
    ? normalizedDefaultBranchStrategy
    : existingDefaultBranchStrategy;
  const effectiveMilestoneSource = normalizedMilestoneSource !== undefined
    ? normalizedMilestoneSource
    : existingMilestoneSource;
  const effectiveIssueTracker = normalizedIssueTracker !== undefined
    ? normalizedIssueTracker
    : existingIssueTracker;

  const workspaceData = {
    schemaVersion: '0.2.0',
    workspaceId: options.workspaceId.trim(),
    name: options.name.trim(),
    enabled: true,
    description: options.description.trim(),
    defaultBranchStrategy: effectiveDefaultBranchStrategy,
    milestoneSource: effectiveMilestoneSource,
    issueTracker: effectiveIssueTracker,
    ...(effectiveLinear ? { linear: effectiveLinear } : {}),
    ...(effectiveIssueViews.length > 0 ? { issueViews: effectiveIssueViews } : {})
  };

  writeJsonAtomic(workspaceFile, workspaceData);
  ensureGitExclude(root);

  return workspaceData;
}

/**
 * Reads the persisted Solony workspace configuration from `<canonicalRoot>/.solony/workspace.json`.
 * @param {string} workspacePath
 * @returns {{ canonicalRoot: string, workspaceFile: string, workspace: object }}
 */
export function getWorkspaceConfig(workspacePath) {
  if (typeof workspacePath !== 'string' || !workspacePath.trim()) {
    throw new TypeError('CRITICAL: workspacePath must be a non-empty string.');
  }
  const { canonicalRoot } = resolveCanonicalRootFast(workspacePath.trim());
  const workspaceFile = join(canonicalRoot, '.solony', 'workspace.json');
  if (!existsSync(workspaceFile)) {
    throw new Error(`CRITICAL: Solony workspace is not initialized at '${canonicalRoot}' (missing .solony/workspace.json).`);
  }
  const raw = readJsonSafe(workspaceFile, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`CRITICAL: Workspace config at '${workspaceFile}' is missing or corrupted.`);
  }
  const { roadmap: _legacyRoadmap, roadmapFile: _legacyRoadmapFile, ...rest } = raw;
  const linear = readPersistedLinearConfig(rest.linear);
  const issueViews = readPersistedIssueViews(rest.issueViews);
  const defaultBranchStrategy = readPersistedDefaultBranchStrategy(rest.defaultBranchStrategy);
  const milestoneSource = readPersistedMilestoneSource(rest.milestoneSource);
  const issueTracker = readPersistedIssueTracker(rest.issueTracker);
  const workspace = {
    ...rest,
    defaultBranchStrategy,
    milestoneSource,
    issueTracker,
    linear,
    issueViews
  };
  return {
    canonicalRoot,
    workspaceFile: normalizePath(workspaceFile),
    workspace
  };
}

/**
 * Updates mutable fields (`name`, `description`, `enabled`, `linear`, `issueViews`) in `<canonicalRoot>/.solony/workspace.json`.
 * Passing `linear: null` removes the Linear binding; passing `issueViews: null` or `[]` clears custom issue views.
 * @param {string} workspacePath
 * @param {{ name?: string, description?: string, enabled?: boolean, linear?: { team?: string|null, project?: string|null, githubSync?: boolean }|null, issueViews?: Array<{ id?: string, name: string, query: string }>|null }} patch
 * @returns {{ canonicalRoot: string, workspaceFile: string, workspace: object }}
 */
export function updateWorkspaceConfig(workspacePath, patch) {
  if (typeof workspacePath !== 'string' || !workspacePath.trim()) {
    throw new TypeError('CRITICAL: workspacePath must be a non-empty string.');
  }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new TypeError('CRITICAL: patch must be a non-null plain object.');
  }

  const allowedKeys = new Set(['name', 'description', 'enabled', 'linear', 'issueViews', 'defaultBranchStrategy', 'milestoneSource', 'issueTracker']);
  const unknownKeys = Object.keys(patch).filter((k) => !allowedKeys.has(k));
  if (unknownKeys.length > 0) {
    throw new TypeError(`CRITICAL: Unsupported workspace config patch field(s): ${unknownKeys.join(', ')}.`);
  }

  const providedKeys = Object.keys(patch).filter((k) => patch[k] !== undefined);
  if (providedKeys.length === 0) {
    throw new TypeError('CRITICAL: patch must specify at least one field to update (name, description, enabled, linear, issueViews, defaultBranchStrategy, milestoneSource, or issueTracker).');
  }

  if (patch.name !== undefined && (typeof patch.name !== 'string' || !patch.name.trim() || /[\r\n]/.test(patch.name))) {
    throw new TypeError('CRITICAL: patch.name must be a non-empty single-line string.');
  }
  if (patch.description !== undefined && typeof patch.description !== 'string') {
    throw new TypeError('CRITICAL: patch.description must be a string.');
  }
  if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') {
    throw new TypeError('CRITICAL: patch.enabled must be a boolean.');
  }
  const normalizedLinear = patch.linear !== undefined ? normalizeLinearConfig(patch.linear) : undefined;
  const normalizedIssueViews = patch.issueViews !== undefined ? normalizeIssueViews(patch.issueViews) : undefined;
  const normalizedDefaultBranchStrategy = patch.defaultBranchStrategy !== undefined
    ? normalizeDefaultBranchStrategy(patch.defaultBranchStrategy)
    : undefined;
  const normalizedMilestoneSource = patch.milestoneSource !== undefined
    ? normalizeMilestoneSource(patch.milestoneSource)
    : undefined;
  const normalizedIssueTracker = patch.issueTracker !== undefined
    ? normalizeIssueTracker(patch.issueTracker)
    : undefined;

  const { canonicalRoot, workspaceFile, workspace: current } = getWorkspaceConfig(workspacePath);
  const next = { ...current };
  if (next.linear === null) {
    delete next.linear;
  }
  if (!Array.isArray(next.issueViews) || next.issueViews.length === 0) {
    delete next.issueViews;
  }

  if (patch.name !== undefined) {
    next.name = patch.name.trim();
  }
  if (patch.description !== undefined) {
    next.description = patch.description.trim();
  }
  if (patch.enabled !== undefined) {
    next.enabled = patch.enabled;
  }
  if (normalizedDefaultBranchStrategy !== undefined) {
    next.defaultBranchStrategy = normalizedDefaultBranchStrategy;
  }
  if (normalizedMilestoneSource !== undefined) {
    next.milestoneSource = normalizedMilestoneSource;
  }
  if (normalizedIssueTracker !== undefined) {
    next.issueTracker = normalizedIssueTracker;
  }
  if (normalizedLinear !== undefined) {
    if (normalizedLinear === null) {
      delete next.linear;
    } else {
      next.linear = normalizedLinear;
    }
  }
  if (normalizedIssueViews !== undefined) {
    if (!normalizedIssueViews || normalizedIssueViews.length === 0) {
      delete next.issueViews;
    } else {
      next.issueViews = normalizedIssueViews;
    }
  }

  writeJsonAtomic(workspaceFile, next);

  return {
    canonicalRoot,
    workspaceFile,
    workspace: {
      ...next,
      defaultBranchStrategy: readPersistedDefaultBranchStrategy(next.defaultBranchStrategy),
      milestoneSource: readPersistedMilestoneSource(next.milestoneSource),
      issueTracker: readPersistedIssueTracker(next.issueTracker),
      linear: readPersistedLinearConfig(next.linear),
      issueViews: readPersistedIssueViews(next.issueViews)
    }
  };
}

/**
 * Initializes a Solony Program HQ (.solony/program.json).
 * @param {string} programRoot
 * @param {{ programId: string, name: string, objective: string, workspaces?: Array<object>, crossWorkspaceDependencies?: Array<object> }} options
 * @returns {object} The created or updated program configuration.
 */
export function initProgram(programRoot, options) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object') {
    throw new TypeError('CRITICAL: options must be a non-null object.');
  }
  if (typeof options.programId !== 'string' || !options.programId.trim()) {
    throw new TypeError('CRITICAL: options.programId must be a non-empty string.');
  }
  if (typeof options.name !== 'string' || !options.name.trim()) {
    throw new TypeError('CRITICAL: options.name must be a non-empty string.');
  }
  if (typeof options.objective !== 'string') {
    throw new TypeError('CRITICAL: options.objective must be a string.');
  }

  const root = normalizePath(programRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: programRoot does not exist: '${root}'.`);
  }

  const solonyDir = join(root, '.solony');
  mkdirSync(solonyDir, { recursive: true });

  const programFile = join(solonyDir, 'program.json');
  const programData = {
    schemaVersion: '0.2.0',
    programId: options.programId.trim(),
    name: options.name.trim(),
    objective: options.objective.trim(),
    workspaces: Array.isArray(options.workspaces) ? options.workspaces : [],
    crossWorkspaceDependencies: Array.isArray(options.crossWorkspaceDependencies)
      ? options.crossWorkspaceDependencies
      : []
  };

  writeJsonAtomic(programFile, programData);
  return programData;
}

/**
 * Computes derived completion percentage from a list of items with a boolean completion property.
 * @param {Array<object>} items
 * @param {string} doneField
 * @returns {{ percent: number, source: 'DERIVED' }}
 */
export function computeProgress(items, doneField) {
  if (!Array.isArray(items)) {
    throw new TypeError('CRITICAL: items must be an Array.');
  }
  if (typeof doneField !== 'string' || !doneField.trim()) {
    throw new TypeError('CRITICAL: doneField must be a non-empty string.');
  }

  if (items.length === 0) {
    return { percent: 0, source: 'DERIVED' };
  }

  const key = doneField.trim();
  const completed = items.filter((item) => Boolean(item && item[key] === true)).length;
  const percent = Math.round((completed / items.length) * 100);

  return {
    percent,
    source: 'DERIVED'
  };
}
